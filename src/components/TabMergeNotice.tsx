'use client';

import { GitMerge, Info, X } from 'lucide-react';

// Aviso de "chegou versão nova de uma aba que você está editando" (depois de
// um pull/merge). Antes era um toast de texto corrido, espremido ao lado do
// botão, que misturava o que aconteceu, por quê e o que vem depois numa
// frase só. Aqui: título (o quê), motivo (por que a aba não mudou), o que
// acontece ao salvar, e as duas saídas com nome claro.

export interface TabMergeNoticeText {
  title: string;
  why: string;
  next: string;
  keep: string;
  reload: string;
  close: string;
}

export function TabMergeNotice({
  text,
  onKeep,
  onReload,
}: {
  text: TabMergeNoticeText;
  onKeep: () => void;
  onReload: () => void;
}) {
  return (
    <div
      role="alert"
      className="relative w-[380px] max-w-[calc(100vw-32px)] rounded-xl border border-pm-border bg-pm-surface p-3.5 font-sans text-pm-text shadow-[0_16px_40px_-12px_rgba(0,0,0,0.55),0_4px_12px_-4px_rgba(0,0,0,0.3)]"
    >
      <button
        type="button"
        onClick={onKeep}
        aria-label={text.close}
        title={text.close}
        className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
      >
        <X size={13} />
      </button>

      <div className="flex gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
          <GitMerge size={16} />
        </span>
        <div className="min-w-0 flex-1 pr-5">
          <p className="break-words text-[13px] font-semibold leading-snug">{text.title}</p>
          <p className="mt-1 text-[12px] leading-snug text-pm-text-secondary">{text.why}</p>
        </div>
      </div>

      <div className="ml-11 mt-2.5 flex gap-1.5 rounded-md bg-pm-hover/70 px-2.5 py-2 text-[11.5px] leading-snug text-pm-text-muted">
        <Info size={13} className="mt-px shrink-0" />
        <span>{text.next}</span>
      </div>

      <div className="ml-11 mt-3 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={onKeep}
          className="h-7 rounded-md border border-pm-border bg-pm-surface px-3 text-[12px] font-medium text-pm-text-secondary hover:bg-pm-hover hover:text-pm-text cursor-pointer"
        >
          {text.keep}
        </button>
        <button
          type="button"
          onClick={onReload}
          className="h-7 rounded-md bg-amber-500 px-3 text-[12px] font-semibold text-black hover:bg-amber-400 cursor-pointer"
        >
          {text.reload}
        </button>
      </div>
    </div>
  );
}
