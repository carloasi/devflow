'use client';

// Janela separada (só criada enquanto grava, ver ScreenRecorder.tsx) pra
// mostrar a barrinha de controle (tempo, pausar, parar) SEM que ela apareça
// no vídeo: a janela principal tem contentProtected:true (Windows exclui ela
// de qualquer captura de tela, igual um conteúdo de DRM), então um pill de
// DOM desenhado DENTRO da janela principal sempre apareceria gravado — tem
// que estar numa janela à parte. Também dá pra arrastar, já que é uma janela
// de verdade (startDragging), diferente do overlay fixed/absolute de antes.
//
// Sem estado próprio: só repete o que a janela principal manda pelo evento
// 'recorder-bar:state' e devolve clique de pausar/parar pelos eventos
// 'recorder-bar:pause'/'recorder-bar:stop' — a janela principal continua
// sendo a dona de tudo (chama os comandos Rust, decide quando fechar essa
// janela).

import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { MousePointerClick, Pause, Play, Square } from 'lucide-react';

interface BarState {
  phase: 'recording' | 'paused';
  mm: string;
  ss: string;
  pauseHint: string;
  stopHint: string;
  clickHighlight: boolean;
  clickHighlightHint: string;
}

export default function RecorderBarPage() {
  const [state, setState] = useState<BarState | null>(null);

  useEffect(() => {
    const win = getCurrentWindow();
    const unlisten = win.listen<BarState>('recorder-bar:state', (e) => setState(e.payload));
    // Pausada antes da barrinha abrir, ela ficava vazia: não havia estado novo a mandar.
    void unlisten.then(() => win.emit('recorder-bar:ready'));
    return () => { void unlisten.then(f => f()); };
  }, []);

  if (!state) return null;

  const startDrag = () => { void getCurrentWindow().startDragging(); };
  const emit = (event: 'recorder-bar:pause' | 'recorder-bar:stop' | 'recorder-bar:toggle-click-highlight') => {
    void getCurrentWindow().emit(event);
  };

  return (
    <div
      onMouseDown={startDrag}
      className="flex h-screen w-screen cursor-move select-none items-center justify-center gap-2 rounded-md border border-pm-border bg-pm-surface px-3 py-2 shadow-lg"
    >
      <span className={`h-2 w-2 rounded-full ${state.phase === 'recording' ? 'animate-pulse bg-red-500' : 'bg-pm-text-muted'}`} />
      <span className="text-[12px] tabular-nums text-pm-text-secondary">{state.mm}:{state.ss}</span>
      <button
        onMouseDown={e => e.stopPropagation()}
        onClick={() => emit('recorder-bar:toggle-click-highlight')}
        title={state.clickHighlightHint}
        className={`rounded p-1 hover:bg-pm-hover ${state.clickHighlight ? 'text-pm-accent' : 'text-pm-text-muted'}`}
      >
        <MousePointerClick size={14} />
      </button>
      <button
        onMouseDown={e => e.stopPropagation()}
        onClick={() => emit('recorder-bar:pause')}
        title={state.pauseHint}
        className="rounded p-1 hover:bg-pm-hover"
      >
        {state.phase === 'recording' ? <Pause size={14} /> : <Play size={14} />}
      </button>
      <button
        onMouseDown={e => e.stopPropagation()}
        onClick={() => emit('recorder-bar:stop')}
        title={state.stopHint}
        className="rounded p-1 text-red-400 hover:bg-pm-hover"
      >
        <Square size={14} />
      </button>
    </div>
  );
}
