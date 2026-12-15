'use client';

import { useSyncExternalStore } from 'react';
import type { ScriptPhase } from '@/lib/testLocation';

// Pedido de "mostre esta linha do script" — quem pede é a aba Tests (no
// AppLayout), quem atende é o editor de Scripts (RequestEditor), que pode
// nem estar montado ainda (a aba Scripts não estava aberta). O pedido fica
// guardado até o editor pegar.

export interface ScriptRevealRequest {
  tabId: string;
  phase: ScriptPhase;
  /** null = só abrir o script (o teste não foi achado no código). */
  line: number | null;
  /** Muda a cada pedido: clicar duas vezes no mesmo teste mostra de novo. */
  nonce: number;
}

let current: ScriptRevealRequest | null = null;
const listeners = new Set<() => void>();
let counter = 0;

export function requestScriptReveal(tabId: string, phase: ScriptPhase, line: number | null) {
  current = { tabId, phase, line, nonce: ++counter };
  listeners.forEach(l => l());
}

/** O editor já mostrou a linha: tira o pedido (só se ainda for o mesmo). */
export function clearScriptReveal(nonce: number) {
  if (current?.nonce !== nonce) return;
  current = null;
  listeners.forEach(l => l());
}

export function useScriptReveal(): ScriptRevealRequest | null {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null
  );
}
