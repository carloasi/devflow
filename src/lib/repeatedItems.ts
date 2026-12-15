import type { CollectionItem } from '@/app/types/CollectionItem';
import { sameContent } from './canonicalCompare';

/** O item e tudo abaixo dele têm os mesmos ids, na mesma ordem. */
function sameIds(a: CollectionItem, b: CollectionItem): boolean {
  const left = a.item ?? [];
  const right = b.item ?? [];
  return a.id === b.id && left.length === right.length && left.every((child, i) => sameIds(child, right[i]));
}

/**
 * Tira as cópias que um bug antigo da mescla deixou nos dados: o MESMO item
 * (mesmo id, mesmo conteúdo) repetido na mesma pasta. Fica a primeira. Ver
 * dropMovedCopies em lib/sync/rebase.
 *
 * Só o que é idêntico sai. Mesmo id com conteúdo diferente, ou em outra
 * pasta, fica: ali só a pessoa sabe qual vale. Sem cópias, devolve a mesma
 * lista recebida.
 */
export function dropRepeatedItems(items: CollectionItem[]): CollectionItem[] {
  const kept = new Map<string, CollectionItem[]>();
  const out: CollectionItem[] = [];
  let changed = false;
  for (const original of items) {
    const children = original?.item?.length ? dropRepeatedItems(original.item) : original?.item;
    const item = children === original?.item ? original : { ...original, item: children };
    if (item !== original) changed = true;
    if (item?.id) {
      const twins = kept.get(item.id) ?? [];
      if (twins.some(twin => sameIds(twin, item) && sameContent(twin, item))) {
        changed = true;
        continue;
      }
      kept.set(item.id, [...twins, item]);
    }
    out.push(item);
  }
  return changed ? out : items;
}
