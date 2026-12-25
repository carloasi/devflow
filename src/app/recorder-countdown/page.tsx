'use client';

// Contagem regressiva da gravação (ver ScreenRecorder.tsx). Janela à parte com
// contentProtected, como a barrinha, pra nunca aparecer no vídeo. Opaca porque, em
// alguns computadores, o Windows não desenha janela transparente com essa proteção.

import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { RecorderCountdownState } from '@/lib/recorderFrame';

export default function RecorderCountdownPage() {
  const [state, setState] = useState<RecorderCountdownState | null>(null);

  useEffect(() => {
    const win = getCurrentWindow();
    const unlisten = win.listen<RecorderCountdownState>('recorder-countdown:state', e => setState(e.payload));
    // Só depois de escutar: o estado mandado antes disso se perderia.
    void unlisten.then(() => win.emit('recorder-countdown:ready'));
    return () => { void unlisten.then(f => f()); };
  }, []);

  return (
    <div className="fixed inset-0 flex select-none flex-col items-center justify-center gap-2 border border-pm-border bg-pm-surface">
      <span className="text-[64px] font-bold leading-none tabular-nums text-pm-text">{state?.countdown}</span>
      <span className="text-[12px] text-pm-text-secondary">{state?.hint}</span>
    </div>
  );
}
