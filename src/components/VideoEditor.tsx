'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

// Corta o vídeo recém-gravado ou exporta em GIF (video_edit.rs no backend). O
// original nunca muda: cada exportação é um arquivo novo ao lado dele. A prévia
// é um quadro por vez, vindo do backend — <video> exigiria liberar o arquivo pro
// WebView (asset protocol + media-src na CSP).

export interface VideoEditorProps {
  path: string;
  onClose: () => void;
  onError?: (message: string) => void;
}

// Mais que isso vira um GIF pesado demais pra anexar.
const MAX_GIF_SECONDS = 60;
const MIN_SECONDS = 0.5;

const buttonClass = 'rounded px-2 py-1 text-[12px] text-pm-text-secondary hover:bg-pm-hover disabled:opacity-50';
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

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
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  // Instante mostrado na prévia: o da ponta que a pessoa mexeu por último.
  const [at, setAt] = useState(0);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<'mp4' | 'gif' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ path: string; bytes: number } | null>(null);

  useEffect(() => {
    let stale = false;
    invoke<number>('video_duration', { path })
      .then(seconds => { if (!stale) { setDuration(seconds); setEnd(seconds); } })
      .catch(e => { if (!stale) setError(`Não deu pra abrir o vídeo: ${messageOf(e)}`); });
    return () => { stale = true; };
  }, [path]);

  useEffect(() => {
    if (!duration) return;
    let stale = false;
    const id = setTimeout(() => {
      invoke<ArrayBuffer>('video_frame', { path, at })
        .then(jpeg => { if (!stale) setFrameUrl(URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }))); })
        .catch(e => console.error('Editor de vídeo: falha ao carregar a prévia', e));
    }, 120);
    return () => { stale = true; clearTimeout(id); };
  }, [path, at, duration]);

  useEffect(() => () => { if (frameUrl) URL.revokeObjectURL(frameUrl); }, [frameUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const moveStart = (value: number) => {
    const next = Math.max(0, Math.min(value, end - MIN_SECONDS));
    setStart(next);
    setAt(next);
  };
  const moveEnd = (value: number) => {
    const next = Math.min(duration, Math.max(value, start + MIN_SECONDS));
    setEnd(next);
    setAt(next);
  };

  const run = async (kind: 'mp4' | 'gif') => {
    setBusy(kind);
    setError(null);
    setSaved(null);
    try {
      setSaved(await invoke(kind === 'gif' ? 'export_gif' : 'trim_video', { path, start, end }));
    } catch (e) {
      const message = `Não deu pra ${kind === 'gif' ? 'gerar o GIF' : 'cortar o vídeo'}: ${messageOf(e)}`;
      setError(message);
      onError?.(message);
    } finally {
      setBusy(null);
    }
  };

  const length = end - start;
  const tooLong = length > MAX_GIF_SECONDS;
  const seconds = (value: number) => `${value.toFixed(1).replace('.', ',')} s`;
  const slider = (label: string, value: number, onChange: (value: number) => void) => (
    <label className="flex items-center gap-2 text-[12px] text-pm-text-secondary">
      <span className="w-10">{label}</span>
      <input
        type="range"
        min={0}
        max={duration}
        step={0.1}
        value={value}
        disabled={!duration || !!busy}
        onChange={e => onChange(Number(e.target.value))}
        className="flex-1 accent-pm-accent"
      />
      <span className="w-14 text-right tabular-nums">{seconds(value)}</span>
    </label>
  );

  return (
    <div data-blocking-overlay className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/60">
      <div role="dialog" aria-label="Cortar vídeo" className="flex w-[min(720px,92vw)] flex-col gap-3 rounded-md border border-pm-border bg-pm-surface p-4 shadow-xl">
        <div className="flex h-[min(400px,50vh)] items-center justify-center rounded bg-black">
          {frameUrl
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={frameUrl} alt={`Quadro em ${seconds(at)}`} className="max-h-full max-w-full object-contain" />
            : <span className="text-[12px] text-pm-text-muted">{error ? 'Sem prévia' : 'Carregando...'}</span>}
        </div>
        {slider('Início', start, moveStart)}
        {slider('Fim', end, moveEnd)}
        <div aria-live="polite" className="text-[12px] text-pm-text-secondary">
          {busy === 'gif' && 'Gerando o GIF... pode levar alguns segundos.'}
          {busy === 'mp4' && 'Cortando o vídeo...'}
          {!busy && error && <p className="break-words text-red-400">{error}</p>}
          {!busy && saved && (
            <p className="flex items-center gap-2">
              Salvo: {saved.path.split(/[\\/]/).pop()} ({(saved.bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB)
              <RevealButton path={saved.path} />
            </p>
          )}
          {!busy && !error && !saved && (tooLong ? `Pro GIF, escolha até ${MAX_GIF_SECONDS} s.` : `Trecho de ${seconds(length)}. O vídeo original não muda.`)}
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={!!busy} className={buttonClass}>Fechar</button>
          <button onClick={() => void run('mp4')} disabled={!duration || !!busy} className={buttonClass}>Salvar corte (MP4)</button>
          <button
            onClick={() => void run('gif')}
            disabled={!duration || !!busy || tooLong}
            className="rounded bg-pm-accent px-2 py-1 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            Exportar GIF
          </button>
        </div>
      </div>
    </div>
  );
}
