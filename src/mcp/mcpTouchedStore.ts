'use client';

import { useSyncExternalStore } from 'react';

// Itens da árvore que o agente criou ou mudou nesta sessão do app (e que não
// foram desfeitos). Store global, sem Provider: a árvore lê com
// useMcpTouched(id) e só o nó que mudou de estado re-renderiza. Fica só em
// memória — nada disso vai pra collection nem pro GitHub.

let touched: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setMcpTouched(ids: ReadonlySet<string>) {
  touched = ids;
  listeners.forEach(fn => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useMcpTouched(id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => touched.has(id),
    () => false
  );
}
