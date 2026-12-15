import type { Tab } from '@/app/types/Tab';

// Os passos do undo/redo (Ctrl+Z) de uma aba de request. O AppLayout guarda
// as duas pilhas por aba; aqui ficam as regras, testáveis sem ele.

// Campos "editáveis" de uma request que participam do undo/redo (Ctrl+Z).
// Deliberadamente excluímos response/testResults/isDirty/activeRequestTab —
// undo deve mexer só no conteúdo da request, não em navegação/resultados.
//
// 'requestBodyValue' e 'scripts' ficam de FORA: os dois só são editados
// dentro do Monaco, que já tem seu próprio undo/redo nativo (ver o motivo
// completo em getHistoryKeys/tabHistoryKeys.ts — a mesma dupla fica fora de
// lá também, e por aquele lado é o que faz essas chaves nem chegarem a
// empurrar um passo de histórico).
const SNAPSHOT_KEYS = [
  'name', 'method', 'urlInput', 'bodyType',
  'requestHeadersValue', 'auth', 'queryParams', 'params', 'disabledDefaultHeaders',
  'exampleDraft', 'grpc',
] as const satisfies readonly (keyof Tab)[];

export type TabSnapshot = Pick<Tab, (typeof SNAPSHOT_KEYS)[number]> & Partial<Pick<Tab, 'requestBodyValue'>>;

/**
 * `withBody`: só para o passo que troca o body por fora do editor (abrir uma
 * resposta do histórico, ver changesBody). Sem ele, o undo trazia de volta a
 * URL e os headers, mas o body digitado se perdia.
 */
export function extractSnapshot(tab: Tab, withBody = false): TabSnapshot {
  const keys: (keyof Tab)[] = withBody ? [...SNAPSHOT_KEYS, 'requestBodyValue'] : [...SNAPSHOT_KEYS];
  // Clona para não guardar referência que pode ser mutada depois.
  return JSON.parse(JSON.stringify(Object.fromEntries(keys.map(key => [key, tab[key]]))));
}

type History = Map<string, TabSnapshot[]>;

/**
 * Tira o último passo de `from` e guarda em `to` o estado de agora — com os
 * mesmos campos, pra ida e volta serem iguais. `null` = não há passo.
 */
export function stepHistory(from: History, to: History, current: Tab): TabSnapshot | null {
  const step = from.get(current.id)?.pop();
  if (!step) return null;
  to.set(current.id, [...(to.get(current.id) ?? []), extractSnapshot(current, 'requestBodyValue' in step)]);
  return step;
}

/**
 * Abas recarregadas por fora (sync, agente): os passos são da versão antiga
 * da request. Um Ctrl+Z a trazia inteira de volta, e o Save seguinte apagava
 * a mudança que tinha acabado de chegar, sem conflito.
 */
export function forgetHistory(histories: Map<string, unknown>[], tabIds: Iterable<string>): void {
  for (const id of tabIds) for (const history of histories) history.delete(id);
}
