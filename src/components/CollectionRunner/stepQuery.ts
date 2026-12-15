import type { RunEntry } from './runCollectionRequest';

/**
 * A busca da lista de resultados: nome, flow, caso, método, status e URL. Cada
 * palavra tem que casar com algum deles ("pay 422"). Um status ("422", "4xx")
 * olha só o status e os nomes — na URL ele acharia o 422 de um id qualquer.
 */
export function matchesStepQuery(entry: RunEntry, query: string, flowName?: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const o = entry.outcome;
  const status = o?.httpStatus !== undefined ? String(o.httpStatus) : '';
  const names = `${entry.name} ${entry.rowLabel ?? ''} ${flowName ?? ''}`.toLowerCase();
  const rest = `${o?.sentMethod ?? entry.method ?? ''} ${o?.resolvedUrl ?? ''}`.toLowerCase();
  return words.every(word => {
    if (names.includes(word)) return true;
    if (/^[1-5]xx$/.test(word)) return status.startsWith(word[0]);
    if (/^[1-5]\d\d$/.test(word)) return status === word;
    return rest.includes(word);
  });
}
