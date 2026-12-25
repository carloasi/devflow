import { useSyncExternalStore } from 'react';
import { safeSetItem } from '@/lib/safeStorage';

// Quanto do fundo (arte do tema, imagem, luta do Gamer) aparece atrás do body da
// request e do response, em %. null = o normal do skin. O CSS lê do <html>, que o
// layout.tsx já preenche antes do React; aqui só muda quando a pessoa mexe.

const KEY = 'devflow_body_transparency';
let value: number | null | undefined;
const listeners = new Set<() => void>();

function read(): number | null {
  if (value === undefined) {
    let stored: string | null = null;
    try { stored = localStorage.getItem(KEY); } catch { /* sem storage, vale o normal do skin */ }
    value = stored && /^\d+$/.test(stored) && Number(stored) <= 100 ? Number(stored) : null;
  }
  return value;
}

export function setBodyTransparency(next: number | null): void {
  value = next;
  const html = document.documentElement;
  html.toggleAttribute('data-body-veil', next !== null);
  if (next === null) {
    html.style.removeProperty('--body-veil');
    try { localStorage.removeItem(KEY); } catch { /* sem storage, vale até fechar */ }
  } else {
    html.style.setProperty('--body-veil', `${100 - next}%`);
    safeSetItem(KEY, String(next));
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBodyTransparency(): number | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
