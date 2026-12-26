import type { CollectionItem } from '@/app/types/CollectionItem';
import { alignIds } from './rebase';

/**
 * A árvore de um commit antigo com cada item na pasta em que ele está AGORA.
 *
 * Restaurar não move nada de pasta, e o diff não lista o que está em pastas
 * diferentes: o conteúdo antigo de uma request movida não aparecia ("already
 * matches that commit"), e trazer de volta a pasta antiga trazia outra cópia
 * da request, com o mesmo id.
 *
 * Pasta criada depois do commit que hoje guarda algo dele entra só com isso
 * dentro: senão restaurar proporia apagá-la, com o que foi movido pra lá.
 */
export function snapshotInPlace(local: CollectionItem[], snapshot: CollectionItem[]): CollectionItem[] {
  const then = alignIds(local, snapshot, null).remote;
  const old = new Map<string, CollectionItem>();
  const now = new Map<string, { node: CollectionItem; parent: string | null }>();
  const walk = (items: CollectionItem[] | undefined, visit: (item: CollectionItem, parent: string | null) => void, parent: string | null = null) => {
    for (const item of items ?? []) {
      visit(item, parent);
      walk(item.item, visit, item.id);
    }
  };
  walk(then, item => old.set(item.id, item));
  walk(local, (node, parent) => now.set(node.id, { node, parent }));

  const holdsOld = (item: CollectionItem): boolean => old.has(item.id) || !!item.item?.some(holdsOld);
  const childrenOf = (id: string | null, was: CollectionItem[] | undefined, here: CollectionItem[] | undefined): CollectionItem[] => {
    const out = (was ?? []).filter(child => !now.has(child.id) || now.get(child.id)!.parent === id);
    const present = new Set(out.map(child => child.id));
    (here ?? []).forEach((child, index) => {
      if (present.has(child.id) || now.get(child.id)!.parent !== id || !holdsOld(child)) return;
      // Logo depois do vizinho de cima daqui: a ordem não vira diferença.
      const above = new Set(here!.slice(0, index).map(sibling => sibling.id));
      out.splice(out.findLastIndex(item => above.has(item.id)) + 1, 0, old.get(child.id) ?? child);
      present.add(child.id);
    });
    return out.map(child => {
      const item = childrenOf(child.id, old.has(child.id) ? child.item : undefined, now.get(child.id)?.node.item);
      return child.item || item.length > 0 ? { ...child, item } : child;
    });
  };
  return childrenOf(null, then, local);
}
