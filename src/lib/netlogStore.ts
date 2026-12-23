import { useSyncExternalStore } from 'react';

// Últimas requests enviadas (Send, Runner e MCP), só em memória — alimenta o
// NETLOG do skin Cyberpunk. Detalhes e erros completos ficam no Console.

const MAX_ENTRIES = 15;

export interface NetlogEntry {
  id: number;
  at: number;
  itemId: string;
  name: string;
  method: string;
  /** Sem query, fragmento e usuário:senha — é onde costumam ir tokens. */
  url: string;
  /** Código exibido: status HTTP, nome do status gRPC, ou ERR sem resposta. */
  status: string;
  failed: boolean;
  timeMs: number;
}

interface NetlogSnapshot {
  entries: NetlogEntry[];
  /** Total de falhas na sessão, inclusive as que já saíram da lista. */
  failures: number;
}

const EMPTY: NetlogSnapshot = { entries: [], failures: 0 };
let snapshot = EMPTY;
let nextId = 1;
const listeners = new Set<() => void>();

export function safeNetlogUrl(url: string): string {
  return url.replace(/[?#][\s\S]*$/, '').replace(/^([a-z][\w+.-]*:\/\/)?[^/]*@/i, '$1');
}

export function recordNetlog(entry: Omit<NetlogEntry, 'id' | 'at'>): void {
  snapshot = {
    entries: [...snapshot.entries, { ...entry, url: safeNetlogUrl(entry.url), id: nextId++, at: Date.now() }].slice(-MAX_ENTRIES),
    failures: snapshot.failures + (entry.failed ? 1 : 0),
  };
  for (const listener of listeners) listener();
}

export const getNetlog = () => snapshot;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNetlog(): NetlogSnapshot {
  return useSyncExternalStore(subscribe, getNetlog, () => EMPTY);
}
