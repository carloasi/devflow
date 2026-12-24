'use client';

// Janela transparente em volta da área gravada: a borda e a contagem regressiva
// (ver ScreenRecorder.tsx). Separada e com contentProtected, como a barrinha, pra
// nada disso aparecer no vídeo. Os cliques passam direto por ela.

import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { RecorderFrameState } from '@/lib/recorderFrame';

export default function RecorderFramePage() {
  const [state, setState] = useState<RecorderFrameState | null>(null);

  useEffect(() => {
    const win = getCurrentWindow();
    const unlisten = win.listen<RecorderFrameState>('recorder-frame:state', e => setState(e.payload));
    // Só depois de escutar: o estado mandado antes disso se perderia.
    void unlisten.then(() => win.emit('recorder-frame:ready'));
    return () => { void unlisten.then(f => f()); };
  }, []);

  return (
    <>
      <style>{'html,body,.bg-background{background:transparent!important}'}</style>
      <div className={`fixed inset-0 flex select-none items-center justify-center overflow-hidden ${state?.border ? 'border-[3px] border-red-500' : ''}`}>
        {!!state?.countdown && (
          <div className="flex flex-col items-center rounded-md bg-black/70 px-4 py-2 text-white">
            <span className="text-[clamp(14px,40vmin,64px)] font-bold leading-none tabular-nums">{state.countdown}</span>
            <span className="mt-2 hidden whitespace-nowrap text-[12px] [@media(min-width:270px)_and_(min-height:150px)]:block">{state.hint}</span>
          </div>
        )}
      </div>
    </>
  );
}
