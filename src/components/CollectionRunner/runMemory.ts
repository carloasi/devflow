import type { RunEntry } from './runCollectionRequest';

// Cada passo guarda uma cópia do environment e até 200 mil caracteres de
// resposta: num run de centenas de passos a memória só crescia.

/**
 * O environment que voltou do script, usando os textos que o anterior já tem
 * onde o valor é o mesmo: a resposta do Rust cria uma cópia nova de cada um.
 */
export function shareValues(previous: Record<string, string>, next: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(next).map(([key, value]) => [key, previous[key] === value ? previous[key] : value]));
}

/** Quanto de resposta inteira um run mantém na memória. */
export const MAX_BODIES_IN_MEMORY = 50_000_000;

/**
 * Passou do teto: os passos mais antigos perdem a resposta inteira (o começo
 * dela fica no snippet, e a linha diz que está cortada). Muda `finalized` e
 * devolve as linhas mudadas. Nunca mexe no passo `keepId`, o que acabou de rodar.
 */
export function dropOldBodies(finalized: Map<string, RunEntry>, keepId: string, max = MAX_BODIES_IN_MEMORY): Map<string, RunEntry> {
  const lengthOf = (e: RunEntry) => e.outcome?.fullResponseBody?.length ?? 0;
  let total = [...finalized.values()].reduce((sum, e) => sum + lengthOf(e), 0);
  const changed = new Map<string, RunEntry>();
  for (const [id, entry] of finalized) {
    if (total <= max) break;
    if (id === keepId || !entry.outcome?.fullResponseBody) continue;
    total -= lengthOf(entry);
    changed.set(id, { ...entry, outcome: { ...entry.outcome, fullResponseBody: undefined } });
  }
  for (const [id, entry] of changed) finalized.set(id, entry);
  return changed;
}
