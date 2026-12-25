'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';
import { Pause, Play, Redo2, RotateCcw, Undo2, X } from 'lucide-react';
import { keptRanges, moveBoundary, nextPlayable, partIndexAt, removeSide, splitAt, toggleRemoved, type VideoPart } from '@/lib/videoParts';

// Corta um vídeo (recém-gravado ou já salvo) em quantas partes quiser e exporta o que sobrou em
// MP4 ou GIF (video_edit.rs no backend). O original nunca muda: cada exportação é
// um arquivo novo ao lado dele. A prévia toca o próprio original, pulando as
// partes removidas; `open_video` libera só este arquivo pro WebView.

export interface VideoEditorProps {
  path: string;
  onClose: () => void;
  onError?: (message: string) => void;
}

// Mais que isso vira um GIF pesado demais pra anexar.
const MAX_GIF_SECONDS = 60;
const STEP = 0.1;

const buttonClass = 'flex items-center gap-1 rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover disabled:opacity-50';
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** `12,3 s`; passando de um minuto, `1:05,3`. */
const seconds = (value: number) => {
  const tenths = Math.round(value * 10);
  const text = tenths <= 600
    ? `${(tenths / 10).toFixed(1)} s`
    : `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
  return text.replace('.', ',');
};

const fileSize = (bytes: number) => (bytes < 1024 * 1024
  ? `${Math.ceil(bytes / 1024)} KB`
  : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

export function RevealButton({ path }: { path: string }) {
  return (
    <button
      onClick={() => {
        void import('@tauri-apps/plugin-opener')
          .then(({ revealItemInDir }) => revealItemInDir(path))
          .catch(e => console.error('Gravação de tela: falha ao abrir a pasta', e));
      }}
      className={buttonClass}
    >
      Abrir pasta
    </button>
  );
}

function CopyFileButton({ path, onError }: { path: string; onError: (message: string) => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        invoke('copy_exported_file', { path })
          .then(() => setCopied(true))
          .catch(e => onError(`Não deu pra copiar o arquivo: ${messageOf(e)}`));
      }}
      title="Copia o arquivo, pra colar no bug, no chat ou numa pasta"
      className={buttonClass}
    >
      {copied ? 'Copiado! Cole com Ctrl+V' : 'Copiar arquivo'}
    </button>
  );
}

export function VideoEditor({ path, onClose, onError }: VideoEditorProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [parts, setParts] = useState<VideoPart[]>([]);
  const [history, setHistory] = useState<VideoPart[][]>([]);
  const [undone, setUndone] = useState<VideoPart[][]>([]);
  // Cortes do último arquivo exportado: fechar com outros pergunta antes.
  const [exported, setExported] = useState<VideoPart[] | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<'mp4' | 'gif' | null>(null);
  const [progress, setProgress] = useState(0);
  const [canceling, setCanceling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  // Divisa sendo arrastada, e as partes de antes: o arrasto inteiro é um "Desfazer" só.
  const dragRef = useRef<{ index: number; before: VideoPart[]; latest: VideoPart[]; fromX: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ path: string; bytes: number } | null>(null);

  const ranges = useMemo(() => keptRanges(parts), [parts]);
  const current = partIndexAt(parts, time);
  const ready = !!duration && !busy;
  const edited = parts.length > 1 || !!parts[0]?.removed;

  useEffect(() => {
    let stale = false;
    invoke<number>('open_video', { path })
      .then(total => {
        if (stale) return;
        setDuration(total);
        setParts([{ start: 0, end: total, removed: false }]);
      })
      .catch(e => { if (!stale) setError(`Não deu pra abrir o vídeo: ${messageOf(e)}`); });
    return () => { stale = true; };
  }, [path]);

  // A linha do tempo perde o foco do teclado ao exportar (fica desabilitada) e na
  // pergunta de fechar.
  useEffect(() => {
    if (!busy && !confirmingClose) timelineRef.current?.querySelector('input')?.focus();
  }, [busy, confirmingClose]);

  const seek = (value: number) => {
    const next = Math.max(0, Math.min(value, duration));
    setTime(next);
    if (videoRef.current) videoRef.current.currentTime = next;
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video || !ranges.length) return;
    if (playing) { video.pause(); return; }
    seek(nextPlayable(ranges, time) ?? ranges[0][0]);
    video.play().catch(e => console.error('Editor de vídeo: falha ao tocar', e));
  };

  // Por quadro da tela, e não no `timeupdate`: ele só avisa umas 4 vezes por
  // segundo, e um pedaço do que foi removido aparecia.
  useEffect(() => {
    if (!playing) return;
    let id = requestAnimationFrame(function tick() {
      const video = videoRef.current;
      if (!video) return;
      const next = nextPlayable(ranges, video.currentTime);
      if (next === null) {
        // Fica no último quadro mantido, e não no primeiro do que foi removido.
        const last = ranges.at(-1);
        if (last) video.currentTime = last[1] - 0.01;
        video.pause();
        return;
      }
      if (next !== video.currentTime) video.currentTime = next;
      setTime(next);
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, ranges]);

  const apply = (next: VideoPart[]) => {
    if (next === parts) return;
    setHistory([...history, parts]);
    setUndone([]);
    setParts(next);
    setConfirmingClose(false);
  };
  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory(history.slice(0, -1));
    setUndone([...undone, parts]);
    setParts(previous);
  };
  const redo = () => {
    const next = undone.at(-1);
    if (!next) return;
    setUndone(undone.slice(0, -1));
    setHistory([...history, parts]);
    setParts(next);
  };
  const cutAfter = () => {
    apply(removeSide(parts, time, 'after'));
    // A divisa já é da parte removida: volta um tiquinho pra ficar no que sobrou.
    seek(time - 0.01);
  };
  // Mostra o quadro do lado que fica: em cima da divisa já é o da parte seguinte.
  const seekBoundary = (all: VideoPart[], index: number) => seek(all[index].end - (all[index + 1].removed ? 0.01 : 0));
  const adjustBoundary = (index: number, value: number, repeat: boolean) => {
    const next = moveBoundary(parts, index, value);
    // Segurar a seta é um "Desfazer" só, guardado no primeiro toque.
    if (repeat) setParts(next);
    else apply(next);
    seekBoundary(next, index);
  };
  const dragBoundary = (clientX: number) => {
    const drag = dragRef.current;
    const bar = timelineRef.current?.getBoundingClientRect();
    if (!drag || !bar) return;
    const next = moveBoundary(drag.before, drag.index, drag.before[drag.index].end + ((clientX - drag.fromX) / bar.width) * duration);
    drag.latest = next; // soltar pode vir antes de a tela redesenhar
    setParts(next);
    seekBoundary(next, drag.index);
  };
  const endDrag = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.latest === drag.before) return;
    setHistory([...history, drag.before]);
    setUndone([]);
    setConfirmingClose(false);
  };
  // Sem perguntar, um Esc sem querer perdia todos os cortes.
  const requestClose = () => {
    if (edited && parts !== exported) setConfirmingClose(true);
    else onClose();
  };

  // Refeito a cada render (como o `togglePause` do ScreenRecorder), pra tecla
  // sempre ver o estado atual. Devolve se a tecla era daqui.
  const onKeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  onKeyRef.current = e => {
    if (e.key === 'Tab') {
      // Sem isto o Tab ia pros botões do app, escondidos atrás do editor.
      const area = dialogRef.current?.querySelector('[role=alertdialog]') ?? dialogRef.current;
      const items = [...(area?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [data-boundary]') ?? [])];
      const index = items.indexOf(document.activeElement as HTMLElement);
      items.at((index + (e.shiftKey ? -1 : 1)) % items.length)?.focus();
      return true;
    }
    if (confirmingClose) {
      if (e.key === 'Escape') setConfirmingClose(false);
      // Só Enter e espaço num botão da pergunta seguem; o resto chegaria ao app.
      return !(e.target instanceof HTMLButtonElement && ['Enter', ' '].includes(e.key) && !e.ctrlKey && !e.metaKey);
    }
    // Antes do `busy`: passando daqui, o app salvava a request atrás do editor.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (canExport && !e.repeat && !dragRef.current) void run('mp4');
      return true;
    }
    if (busy) return false;
    if (dragRef.current) return true; // no meio do arrasto, uma tecla bagunçava o "Desfazer"
    const arrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    // Tecla segurada só vale pra andar: Delete ficava removendo e restaurando.
    if (e.repeat && !arrow) return true;
    if (e.key === 'Escape') {
      requestClose();
      return true;
    }
    if (!duration) return false;
    const letter = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (letter === 'z' || letter === 'y')) {
      if (letter === 'y' || e.shiftKey) redo();
      else undo();
      return true;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const step = e.shiftKey ? 1 : STEP;
    const boundary = e.target instanceof HTMLElement ? e.target.dataset.boundary : undefined;
    if (arrow && boundary) {
      const index = Number(boundary);
      adjustBoundary(index, parts[index].end + (e.key === 'ArrowLeft' ? -step : step), e.repeat);
      return true;
    }
    // Num botão focado pelo teclado, espaço continua sendo "apertar o botão".
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) togglePlay();
    else if (e.key === 'ArrowLeft') seek(time - step);
    else if (e.key === 'ArrowRight') seek(time + step);
    else if (letter === 's') apply(splitAt(parts, time));
    else if (e.key === 'Delete') apply(toggleRemoved(parts, current));
    else return false;
    return true;
  };
  useEffect(() => {
    // Na captura: o Monaco e os atalhos do app, atrás do editor, não recebem a tecla.
    const onKey = (e: KeyboardEvent) => {
      if (!onKeyRef.current(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const run = async (kind: 'mp4' | 'gif') => {
    videoRef.current?.pause();
    setBusy(kind);
    setProgress(0);
    setError(null);
    setNotice(null);
    setSaved(null);
    const channel = new Channel<number>();
    channel.onmessage = setProgress;
    try {
      const file = await invoke<{ path: string; bytes: number } | null>(
        kind === 'gif' ? 'export_gif' : 'trim_video',
        { path, parts: ranges, progress: channel },
      );
      if (file) {
        setSaved(file);
        setExported(parts);
        setConfirmingClose(false);
      } else {
        setNotice('Exportação cancelada. Nenhum arquivo foi criado.');
      }
    } catch (e) {
      const message = `Não deu pra ${kind === 'gif' ? 'gerar o GIF' : 'cortar o vídeo'}: ${messageOf(e)}`;
      setError(message);
      onError?.(message);
    } finally {
      setBusy(null);
      setCanceling(false);
    }
  };
  const cancelExport = () => {
    setCanceling(true);
    invoke('cancel_export').catch(e => { setCanceling(false); setError(`Não deu pra cancelar: ${messageOf(e)}`); });
  };

  const length = ranges.reduce((total, [start, end]) => total + end - start, 0);
  // Meio passo de folga: "60,0 s" na tela tem que poder virar GIF.
  const tooLong = length > MAX_GIF_SECONDS + STEP / 2;
  const canExport = ready && ranges.length > 0;
  const summary = !ranges.length
    ? 'Todas as partes foram removidas. Restaure ao menos uma.'
    : `Resultado: ${seconds(length)}${ranges.length > 1 ? `, ${ranges.length} trechos emendados` : ''}. ${
      tooLong ? `Pro GIF, deixe até ${MAX_GIF_SECONDS} s.` : 'O vídeo original não muda.'}`;

  return (
    <div data-blocking-overlay className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/60">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Cortar vídeo"
        // Clicar num botão não tira o foco da linha do tempo: senão espaço
        // repetia o botão em vez de tocar a prévia.
        onMouseDown={e => { if ((e.target as Element).closest('button')) e.preventDefault(); }}
        className="relative flex max-h-[96vh] w-[min(860px,94vw)] flex-col gap-3 rounded-md border border-pm-border bg-pm-surface p-4 shadow-xl"
      >
        <div className="flex shrink-0 items-center gap-2">
          <span className="min-w-0 truncate text-[13px] font-medium text-pm-text" title={path}>Cortar vídeo · {path.split(/[\\/]/).pop()}</span>
          <button onClick={requestClose} disabled={!!busy} aria-label="Fechar" title="Fechar (Esc)" className={`${buttonClass} ml-auto`}>
            <X size={16} />
          </button>
        </div>
        <div className="relative flex h-[min(480px,55vh)] min-h-0 items-center justify-center rounded bg-black">
          {duration > 0
            ? (
              <video
                ref={videoRef}
                src={convertFileSrc(path)}
                playsInline
                preload="auto"
                aria-label="Prévia do vídeo"
                onClick={() => { if (ready) togglePlay(); }}
                onPlay={() => setPlaying(true)}
                onPause={e => { setPlaying(false); setTime(e.currentTarget.currentTime); }}
                onError={() => setError('Não deu pra tocar a prévia. Exportar ainda funciona.')}
                className="absolute inset-0 h-full w-full object-contain"
              />
            )
            : <span className="text-[12px] text-pm-text-muted">{error ? 'Sem prévia' : 'Carregando...'}</span>}
          {!playing && parts[current]?.removed && (
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[12px] text-white">Parte removida</span>
          )}
        </div>

        {duration > 0 && (
          <div ref={timelineRef} className="relative mb-3 h-9 shrink-0">
            {parts.map((part, i) => (
              <div
                key={part.start}
                data-part={part.removed ? 'removed' : 'kept'}
                className={`absolute inset-y-1 rounded-sm border ${part.removed ? 'border-dashed border-pm-text-muted' : 'border-pm-surface bg-pm-accent'} ${i === current ? '' : 'opacity-60'}`}
                style={{ left: `${(part.start / duration) * 100}%`, width: `${((part.end - part.start) / duration) * 100}%` }}
              />
            ))}
            {/* A bolinha do range é o cursor: com 2px ela cai no mesmo lugar das partes. */}
            <input
              type="range"
              aria-label="Posição no vídeo"
              aria-valuetext={seconds(time)}
              min={0}
              max={duration}
              step="any"
              value={time}
              disabled={!ready}
              autoFocus
              onChange={e => seek(Number(e.target.value))}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:h-9 [&::-webkit-slider-thumb]:w-0.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:bg-pm-text"
            />
            {/* Pegadores embaixo da barra: em cima dela disputariam o clique com o
                cursor, que fica bem na divisa logo depois de dividir. */}
            {ready && parts.slice(0, -1).map((part, i) => (
              <div
                key={i}
                data-boundary={i}
                role="slider"
                tabIndex={0}
                aria-label={`Divisa ${i + 1}`}
                aria-valuemin={part.start}
                aria-valuemax={parts[i + 1].end}
                aria-valuenow={part.end}
                aria-valuetext={seconds(part.end)}
                title="Arraste pra ajustar o corte (ou use ← →)"
                onPointerDown={e => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  videoRef.current?.pause();
                  dragRef.current = { index: i, before: parts, latest: parts, fromX: e.clientX };
                }}
                onPointerMove={e => dragBoundary(e.clientX)}
                onLostPointerCapture={endDrag}
                className="absolute top-full h-3 w-3 -translate-x-1/2 cursor-col-resize touch-none rounded-sm border border-pm-surface bg-pm-text-secondary hover:bg-pm-text"
                style={{ left: `${(part.end / duration) * 100}%` }}
              />
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1">
          <button onClick={togglePlay} disabled={!canExport} title="Tocar o resultado (Espaço)" className={buttonClass}>
            {playing ? <Pause size={13} /> : <Play size={13} />}
            {playing ? 'Pausar' : 'Tocar'}
          </button>
          <span className="mr-2 text-[12px] tabular-nums text-pm-text-muted">{seconds(time)} de {seconds(duration)}</span>
          <button onClick={() => apply(splitAt(parts, time))} disabled={!ready || splitAt(parts, time) === parts} title="Dividir na posição atual (S)" className={buttonClass}>Dividir</button>
          <button onClick={() => apply(toggleRemoved(parts, current))} disabled={!ready} title="Remove ou restaura a parte onde está o cursor (Delete)" className={buttonClass}>
            {parts[current]?.removed ? 'Restaurar parte' : 'Remover parte'}
          </button>
          <button onClick={() => apply(removeSide(parts, time, 'before'))} disabled={!ready || removeSide(parts, time, 'before') === parts} title="Remove tudo antes da posição atual" className={buttonClass}>Cortar antes</button>
          <button onClick={cutAfter} disabled={!ready || removeSide(parts, time, 'after') === parts} title="Remove tudo depois da posição atual" className={buttonClass}>Cortar depois</button>
          <span className="mx-1 h-4 w-px bg-pm-border" />
          <button onClick={undo} disabled={!ready || !history.length} title="Desfaz a última alteração (Ctrl+Z)" className={buttonClass}>
            <Undo2 size={13} />Desfazer
          </button>
          <button onClick={redo} disabled={!ready || !undone.length} title="Refaz o que foi desfeito (Ctrl+Y)" className={buttonClass}>
            <Redo2 size={13} />Refazer
          </button>
          <button
            onClick={() => apply([{ start: 0, end: duration, removed: false }])}
            disabled={!ready || !edited}
            title="Volta ao vídeo inteiro. Dá pra desfazer."
            className={buttonClass}
          >
            <RotateCcw size={13} />Recomeçar
          </button>
        </div>

        <p className="text-[11px] text-pm-text-muted">
          Espaço toca · S divide · Delete remove ou restaura · ← → andam 0,1 s (com Shift, 1 s) · arraste o pegador embaixo da divisa pra ajustar · Ctrl+Z desfaz · Ctrl+Y refaz
        </p>
        <div aria-live="polite" className="text-[12px] text-pm-text-secondary">
          {busy && (
            <div className="flex items-center gap-2">
              <span>{canceling ? 'Cancelando...' : busy === 'gif' ? 'Gerando o GIF...' : 'Cortando o vídeo...'}</span>
              <progress max={100} value={progress} aria-label="Progresso da exportação" className="h-1.5 flex-1 appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-pm-border [&::-webkit-progress-value]:bg-pm-accent" />
              <span aria-hidden="true" className="w-9 text-right tabular-nums">{progress}%</span>
              <button onClick={cancelExport} disabled={canceling} className={buttonClass}>Cancelar</button>
            </div>
          )}
          {ready && summary}
          {!busy && notice && <p>{notice}</p>}
          {!busy && error && <p className="break-words text-red-400">{error}</p>}
          {!busy && saved && (
            <p className="flex items-center gap-2">
              Salvo: {saved.path.split(/[\\/]/).pop()} ({fileSize(saved.bytes)})
              <CopyFileButton key={saved.path} path={saved.path} onError={setError} />
              <RevealButton path={saved.path} />
            </p>
          )}
        </div>
        {confirmingClose && (
          <div className="absolute inset-0 z-10 flex items-center justify-center rounded-md bg-black/60">
            <div role="alertdialog" aria-modal="true" aria-label="Fechar sem exportar?" className="max-w-[90%] rounded-md border border-pm-border bg-pm-surface p-4 text-pm-text shadow-xl">
              <p className="text-[13px] font-medium">Fechar sem exportar?</p>
              <p className="mt-1 text-[12px] text-pm-text-secondary">Os cortes serão perdidos; o vídeo original continua salvo.</p>
              <div className="mt-3 flex justify-end gap-2">
                <button autoFocus onClick={() => setConfirmingClose(false)} className={buttonClass}>Continuar editando</button>
                <button onClick={onClose} className={`${buttonClass} text-red-400`}>Descartar cortes</button>
              </div>
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button onClick={requestClose} disabled={!!busy} className={buttonClass}>Fechar</button>
          <button onClick={() => void run('mp4')} disabled={!canExport} title="Salva um MP4 novo ao lado do original (Ctrl+S)" className={buttonClass}>Salvar corte (MP4)</button>
          <button
            onClick={() => void run('gif')}
            disabled={!canExport || tooLong}
            className="rounded bg-pm-accent px-2 py-1 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            Exportar GIF
          </button>
        </div>
      </div>
    </div>
  );
}
