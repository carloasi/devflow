'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { Pause, Play } from 'lucide-react';
import { keptRanges, nextPlayable, partIndexAt, removeSide, splitAt, toggleRemoved, type VideoPart } from '@/lib/videoParts';

// Corta o vídeo recém-gravado em quantas partes quiser e exporta o que sobrou em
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
const seconds = (value: number) => `${value.toFixed(1).replace('.', ',')} s`;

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

export function VideoEditor({ path, onClose, onError }: VideoEditorProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [parts, setParts] = useState<VideoPart[]>([]);
  const [history, setHistory] = useState<VideoPart[][]>([]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<'mp4' | 'gif' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ path: string; bytes: number } | null>(null);

  const ranges = useMemo(() => keptRanges(parts), [parts]);
  const current = partIndexAt(parts, time);
  const ready = !!duration && !busy;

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
    setHistory(old => [...old, parts]);
    setParts(next);
  };
  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory(history.slice(0, -1));
    setParts(previous);
  };

  // Refeito a cada render (como o `togglePause` do ScreenRecorder), pra tecla
  // sempre ver o estado atual. Devolve se a tecla era daqui.
  const onKeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  onKeyRef.current = e => {
    if (busy) return false;
    if (e.key === 'Escape') { onClose(); return true; }
    if (!duration) return false;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { undo(); return true; }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const step = e.shiftKey ? 1 : STEP;
    // Num botão focado pelo teclado, espaço continua sendo "apertar o botão".
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) togglePlay();
    else if (e.key === 'ArrowLeft') seek(time - step);
    else if (e.key === 'ArrowRight') seek(time + step);
    else if (e.key.toLowerCase() === 's') apply(splitAt(parts, time));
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
    setError(null);
    setSaved(null);
    try {
      setSaved(await invoke(kind === 'gif' ? 'export_gif' : 'trim_video', { path, parts: ranges }));
    } catch (e) {
      const message = `Não deu pra ${kind === 'gif' ? 'gerar o GIF' : 'cortar o vídeo'}: ${messageOf(e)}`;
      setError(message);
      onError?.(message);
    } finally {
      setBusy(null);
    }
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
      <div role="dialog" aria-modal="true" aria-label="Cortar vídeo" className="flex w-[min(860px,94vw)] flex-col gap-3 rounded-md border border-pm-border bg-pm-surface p-4 shadow-xl">
        <div className="relative flex h-[min(480px,55vh)] items-center justify-center rounded bg-black">
          {duration > 0
            ? (
              <video
                ref={videoRef}
                src={convertFileSrc(path)}
                muted
                playsInline
                preload="auto"
                aria-label="Prévia do vídeo"
                onClick={() => { if (ready) togglePlay(); }}
                onPlay={() => setPlaying(true)}
                onPause={e => { setPlaying(false); setTime(e.currentTarget.currentTime); }}
                onError={() => setError('Não deu pra tocar a prévia. Exportar ainda funciona.')}
                className="max-h-full max-w-full"
              />
            )
            : <span className="text-[12px] text-pm-text-muted">{error ? 'Sem prévia' : 'Carregando...'}</span>}
          {!playing && parts[current]?.removed && (
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[12px] text-white">Parte removida</span>
          )}
        </div>

        {duration > 0 && (
          <div className="relative h-9">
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
          </div>
        )}

        {/* mousedown: clicar num botão não tira o foco da linha do tempo, e espaço
            continua tocando em vez de repetir o botão. */}
        <div onMouseDown={e => e.preventDefault()} className="flex flex-wrap items-center gap-1">
          <button onClick={togglePlay} disabled={!canExport} title="Tocar o resultado (Espaço)" className={buttonClass}>
            {playing ? <Pause size={13} /> : <Play size={13} />}
            {playing ? 'Pausar' : 'Tocar'}
          </button>
          <span className="mr-2 text-[12px] tabular-nums text-pm-text-muted">{seconds(time)} de {seconds(duration)}</span>
          <button onClick={() => apply(splitAt(parts, time))} disabled={!ready} title="Dividir na posição atual (S)" className={buttonClass}>Dividir</button>
          <button onClick={() => apply(toggleRemoved(parts, current))} disabled={!ready} title="Remove ou restaura a parte onde está o cursor (Delete)" className={buttonClass}>
            {parts[current]?.removed ? 'Restaurar parte' : 'Remover parte'}
          </button>
          <button onClick={() => apply(removeSide(parts, time, 'before'))} disabled={!ready} title="Remove tudo antes da posição atual" className={buttonClass}>Cortar antes</button>
          <button onClick={() => apply(removeSide(parts, time, 'after'))} disabled={!ready} title="Remove tudo depois da posição atual" className={buttonClass}>Cortar depois</button>
          <button onClick={undo} disabled={!ready || !history.length} title="Desfazer (Ctrl+Z)" className={buttonClass}>Desfazer</button>
        </div>

        <div aria-live="polite" className="text-[12px] text-pm-text-secondary">
          {busy === 'gif' && 'Gerando o GIF... pode levar alguns segundos.'}
          {busy === 'mp4' && 'Cortando o vídeo...'}
          {ready && summary}
          {!busy && error && <p className="break-words text-red-400">{error}</p>}
          {!busy && saved && (
            <p className="flex items-center gap-2">
              Salvo: {saved.path.split(/[\\/]/).pop()} ({(saved.bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB)
              <RevealButton path={saved.path} />
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={!!busy} className={buttonClass}>Fechar</button>
          <button onClick={() => void run('mp4')} disabled={!canExport} className={buttonClass}>Salvar corte (MP4)</button>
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
