'use client';

// Overlay transparente cobrindo o monitor inteiro (posição/tamanho vêm da
// janela principal — ver ScreenRecorder.tsx), pra arrastar e escolher a área
// a gravar no modo "Tela toda". Sem isso, a seleção por arraste só enxergaria
// dentro da própria janela do DevFlow (é um overlay de DOM), não dava pra
// marcar uma área que inclua outros apps na frente do DevFlow.
//
// `html,body,.bg-background` ficam transparentes aqui (layout.tsx raiz é
// opaco pelo tema) só NESTA página — via <style> inline, sem mexer no layout
// compartilhado. Devolve a seleção (ou o cancelamento) por evento pra janela
// principal, que é quem decide tudo (abre/fecha essa janela, começa a
// gravação) — essa página não fecha a si mesma.

import { useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { normalizeRect } from '@/components/ScreenshotScrim';

interface Point { x: number; y: number; }

export default function RecorderRegionPage() {
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const rect = start && current ? normalizeRect(start, current) : null;

  const handleMouseDown = (e: ReactMouseEvent) => {
    setStart({ x: e.clientX, y: e.clientY });
    setCurrent({ x: e.clientX, y: e.clientY });
  };

  const handleMouseMove = (e: ReactMouseEvent) => {
    if (!start) return;
    setCurrent({ x: e.clientX, y: e.clientY });
  };

  const handleMouseUp = async () => {
    if (!rect || rect.w < 8 || rect.h < 8) {
      setStart(null);
      setCurrent(null);
      return;
    }
    // Em posição física (innerPosition, não a lógica passada na criação da
    // janela) + a seleção * devicePixelRatio: a janela principal faz a conta
    // final subtraindo a posição do monitor, então não importa se essa
    // janela ficou alguns px fora do canto do monitor (DPI misto).
    const origin = await getCurrentWindow().innerPosition();
    const scale = window.devicePixelRatio || 1;
    await getCurrentWindow().emit('recorder-region:selected', {
      x: Math.round(origin.x + rect.x * scale),
      y: Math.round(origin.y + rect.y * scale),
      width: Math.round(rect.w * scale),
      height: Math.round(rect.h * scale),
    });
  };

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') void getCurrentWindow().emit('recorder-region:cancel');
  };

  return (
    <>
      <style>{'html,body,.bg-background{background:transparent!important}'}</style>
      <div
        tabIndex={-1}
        autoFocus
        className="fixed inset-0 select-none outline-none"
        style={{ cursor: 'crosshair' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={() => void handleMouseUp()}
        onKeyDown={handleKeyDown}
      >
        <div
          className="absolute border border-pm-accent"
          style={
            rect
              ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h, boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)' }
              : { inset: 0, boxShadow: 'none', background: 'rgba(0,0,0,0.25)' }
          }
        />
        <p className="absolute left-1/2 top-4 -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-2 text-[12px] text-pm-text-secondary shadow-lg">
          Arraste pra escolher a área a gravar... Esc cancela.
        </p>
      </div>
    </>
  );
}
