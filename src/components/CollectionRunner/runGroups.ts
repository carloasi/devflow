import type { CollectionItem } from '@/app/types/CollectionItem';

// ─────────────────────────────────────────────────────────────────────────
// Runner aberto numa pasta que tem flows dentro (ex.: a pasta da User Story
// com "Cenário 01" … "Cenário 05"): cada subpasta do primeiro nível é um
// flow. Serve pra agrupar o resultado por flow e pra que o "Stop on
// failure" pare só o flow que falhou e siga pro próximo — eles são
// independentes.
// ─────────────────────────────────────────────────────────────────────────

export interface FlowGroup {
  id: string;
  name: string;
}

/** request id → flow (subpasta do primeiro nível). Requests soltas na raiz ficam de fora. */
export function flowGroupsOf(folder: CollectionItem | null): Map<string, FlowGroup> {
  const out = new Map<string, FlowGroup>();
  if (!folder) return out;
  const walk = (items: CollectionItem[] | undefined, group: FlowGroup) => {
    for (const child of items ?? []) {
      if (child.type === 'request') out.set(child.id, group);
      else if (child.type === 'folder') walk(child.item, group);
    }
  };
  for (const child of folder.item ?? []) {
    if (child.type === 'folder') walk(child.item, { id: child.id, name: child.name });
  }
  return out;
}

/** Mais de um flow? Só aí vale agrupar. */
export function distinctFlows(groups: Map<string, FlowGroup>): number {
  return new Set([...groups.values()].map(g => g.id)).size;
}

/** "Pay (×3), Order and 2 more": nomes repetidos contados, os `max` primeiros. */
export function countedLabels(labels: string[], max = 3): string {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const all = [...counts].map(([label, n]) => (n > 1 ? `${label} (×${n})` : label));
  const rest = all.length - max;
  return all.slice(0, max).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}
