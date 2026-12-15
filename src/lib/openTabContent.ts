import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Tab } from '@/app/types/Tab';
import { findNodeById } from '@/components/collection-tree/utils/tree.utils';
import { sameContent } from './canonicalCompare';
import { reloadedTab } from './sync/openTabsRefresh';
import { isContentUpdate } from './tabHistoryKeys';

// ─────────────────────────────────────────────────────────────────────────
// A aba é uma CÓPIA da request. Aqui ficam as decisões sobre uma cópia que
// pode ter ficado para trás: a guardada numa sessão (grupo salvo) e a editada
// enquanto o Save gravava.
// ─────────────────────────────────────────────────────────────────────────

const withoutChildren = (item: CollectionItem): CollectionItem => {
  const copy = { ...item };
  delete copy.item;
  return copy;
};

/**
 * A request de que cada aba editada é cópia, para guardar junto da sessão: sem
 * ela não há como saber, ao reabrir, o que foi edição e o que é versão velha.
 * `known`: bases já conhecidas (a request mudou embaixo da aba num sync).
 */
export function sessionBases(
  tabs: Tab[],
  known: ReadonlyMap<string, CollectionItem>,
  tree: CollectionItem[]
): Record<string, CollectionItem> {
  const out: Record<string, CollectionItem> = {};
  for (const tab of tabs) {
    if (!tab.isDirty) continue;
    const base = known.get(tab.id) ?? findNodeById(tree, tab.id);
    if (base) out[tab.id] = withoutChildren(base);
  }
  return out;
}

/**
 * As abas de uma sessão diante da árvore de agora. Sem edição: conteúdo atual
 * da request (a cópia guardada é de quando a sessão foi salva, e o Save
 * seguinte a gravaria por cima). Com edição: fica como está e, se a request
 * mudou desde então, a base volta em `bases` para o Save juntar as duas.
 */
export function sessionTabsOnTree(
  tabs: Tab[],
  savedBases: Record<string, CollectionItem> | undefined,
  tree: CollectionItem[],
  apply: (item: CollectionItem, tab: Tab) => CollectionItem,
  build: (item: CollectionItem) => Tab
): { tabs: Tab[]; bases: Map<string, CollectionItem> } {
  const bases = new Map<string, CollectionItem>();
  const out = tabs.map(tab => {
    const item = findNodeById(tree, tab.id);
    if (!item) return tab;
    if (tab.isDirty) {
      const base = savedBases?.[tab.id];
      if (base && !sameContent(base, withoutChildren(item))) bases.set(tab.id, base);
      return tab;
    }
    // Passar os dois lados pela mesma conversão: só diferença real recarrega.
    return sameContent(apply(item, tab), apply(item, build(item))) ? tab : reloadedTab(tab, item, build);
  });
  return { tabs: out, bases };
}

/** A request da aba mudou entre `saved` (o que foi gravado) e `now`? */
export function editedSince(saved: Tab, now: Tab): boolean {
  if (saved === now) return false;
  const a = saved as unknown as Record<string, unknown>;
  const b = now as unknown as Record<string, unknown>;
  const changed: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key === 'isDirty' || key === 'groupId' || a[key] === b[key]) continue;
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changed[key] = true;
  }
  return isContentUpdate(changed);
}
