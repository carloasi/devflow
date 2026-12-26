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

import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { clampPoint, MIN_VIDEO_SIZE, normalizeRect } from '@/components/ScreenshotScrim';
import { SelectionSize } from '@/components/SelectionSize';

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
    setCurrent(clampPoint({ x: e.clientX, y: e.clientY }, window.innerWidth, window.innerHeight));
  };

  const handleMouseUp = async () => {
    if (!rect || rect.w < MIN_VIDEO_SIZE || rect.h < MIN_VIDEO_SIZE) {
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

  // Na window, não num onKeyDown da div: ela não nasce com foco (o React ignora
  // autoFocus em div), e o Esc só funcionava depois do primeiro clique.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void getCurrentWindow().emit('recorder-region:cancel');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <style>{'html,body,.bg-background{background:transparent!important}'}</style>
      <div
        className="fixed inset-0 select-none"
        style={{ cursor: 'crosshair' }}
        onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={() => void handleMouseUp()}
      >
        <div
          className="absolute border border-pm-accent"
          style={
            rect
              ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h, boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)' }
              : { inset: 0, boxShadow: 'none', background: 'rgba(0,0,0,0.25)' }
          }
        />
        {rect && <SelectionSize rect={rect} />}
        <p className="absolute left-1/2 top-4 -translate-x-1/2 rounded-md border border-pm-border bg-pm-surface px-3 py-2 text-[12px] text-pm-text-secondary shadow-lg">
          Arraste pra escolher a área a gravar... Esc cancela.
        </p>
      </div>
    </>
  );
}
