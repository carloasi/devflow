import type { CollectionItem } from '@/app/types/CollectionItem';
import type { DiffNode } from '@/lib/collectionDiff';

// ─────────────────────────────────────────────────────────────────────────
// "Push deste item": enviar UMA pasta ou request, e não a collection toda.
//
// O GitHub guarda um arquivo por collection, então o que sobe continua
// sendo o arquivo inteiro — mas montado a partir da versão que JÁ ESTÁ lá,
// com só o item escolhido trocado pela versão daqui (já mesclada com o
// GitHub, ver rebase). Assim as suas outras mudanças na mesma collection
// ficam aqui, esperando, e o que os colegas enviaram continua intacto.
// ─────────────────────────────────────────────────────────────────────────

/** O nó está dentro do item escolhido (ou é ele)? */
export function isInSubtree(node: DiffNode, itemId: string): boolean {
  return node.id === itemId || node.ancestorIds.includes(itemId);
}

function findNode(items: CollectionItem[], id: string): CollectionItem | undefined {
  for (const item of items) {
    if (item.id === id) return item;
    const found = item.item ? findNode(item.item, id) : undefined;
    if (found) return found;
  }
  return undefined;
}

/** Pai e posição de um nó, ou undefined. A raiz tem pai `null`. */
function locate(
  root: CollectionItem,
  id: string
): { parent: CollectionItem | null; index: number; node: CollectionItem } | undefined {
  if (root.id === id) return { parent: null, index: 0, node: root };
  const walk = (parent: CollectionItem): ReturnType<typeof locate> => {
    const children = parent.item ?? [];
    for (let i = 0; i < children.length; i++) {
      if (children[i].id === id) return { parent, index: i, node: children[i] };
      const inner = walk(children[i]);
      if (inner) return inner;
    }
    return undefined;
  };
  return walk(root);
}

/**
 * A collection a enviar: `remoteRoot` (o GitHub de agora) com o item
 * `itemId` trocado pelo de `mergedRoot` (o daqui, já mesclado). Se o item não
 * existe lá, entra no mesmo lugar em que está aqui — com as pastas acima dele
 * criadas como pastas vazias quando também forem novas, pra não levar junto
 * outros itens novos que não foram escolhidos.
 *
 * `null` quando o item não existe aqui (não há o que enviar).
 */
export function withSubtreeFrom(
  remoteRoot: CollectionItem,
  mergedRoot: CollectionItem,
  itemId: string
): CollectionItem | null {
  if (itemId === mergedRoot.id) return structuredClone(mergedRoot);

  const mine = locate(mergedRoot, itemId);
  if (!mine) return null;

  const out: CollectionItem = structuredClone(remoteRoot);

  // O que foi movido daqui de fora pra DENTRO dele: continuava também na
  // pasta antiga de lá, e o GitHub ficava com o mesmo item duas vezes.
  const inside = (node: CollectionItem): void => {
    for (const child of node.item ?? []) {
      const old = locate(out, child.id);
      if (old?.parent) old.parent.item!.splice(old.index, 1);
      inside(child);
    }
  };
  inside(mine.node);

  // E a cópia de lá (o item pode até ter mudado de pasta aqui). Na mesma pasta
  // dos dois lados, troca no lugar que ele tem lá: a ordem da pasta é mudança
  // dela, não do item, e mexida aqui o próximo sync a lia como ordem nova do
  // GitHub (ou como conflito).
  const theirs = locate(out, itemId);
  if (theirs?.parent && theirs.parent.id === mine.parent?.id) {
    theirs.parent.item!.splice(theirs.index, 1, structuredClone(mine.node));
  } else {
    if (theirs?.parent) theirs.parent.item!.splice(theirs.index, 1);
    place(out, mergedRoot, mine, structuredClone(mine.node));
  }

  // O que saiu de lá com as remoções acima mas aqui só mudou de pasta: vai
  // pro lugar novo, com o conteúdo de lá (a edição dele não foi escolhida).
  // Sem isto o envio apagava do GitHub um item que continua existindo aqui.
  const restoreMoved = (node: CollectionItem): void => {
    for (const child of node.item ?? []) {
      const there = findNode([remoteRoot], child.id);
      if (there && !findNode([out], child.id)) {
        place(out, mergedRoot, locate(mergedRoot, child.id)!, structuredClone(there.item ? { ...there, item: [] } : there));
      }
      restoreMoved(child);
    }
  };
  restoreMoved(mergedRoot);
  return out;
}

/**
 * Põe `node` em `out` no lugar que ele tem em `mergedRoot` (`mine`), criando
 * vazias as pastas do caminho que ainda não existem em `out`.
 */
function place(
  out: CollectionItem,
  mergedRoot: CollectionItem,
  mine: { parent: CollectionItem | null; index: number },
  node: CollectionItem
): void {
  // Cadeia de pastas, da raiz até o pai do item, do lado daqui.
  const chain: CollectionItem[] = [];
  for (let at = mine.parent; at && at.id !== mergedRoot.id; at = locate(mergedRoot, at.id)?.parent ?? null) {
    chain.unshift(at);
  }

  let parent: CollectionItem = out;
  for (const ancestor of chain) {
    const existing = findNode(out.item ?? [], ancestor.id);
    if (existing) {
      parent = existing;
      continue;
    }
    // Pasta nova aqui: entra vazia, só com o caminho até o item.
    const shell: CollectionItem = { ...structuredClone({ ...ancestor, item: undefined }), item: [] };
    insertLikeHere((parent.item ??= []), locate(mergedRoot, ancestor.id)?.parent?.item ?? [], shell);
    parent = shell;
  }

  insertLikeHere((parent.item ??= []), mine.parent?.item ?? [], node);
}

/**
 * Insere entre os irmãos de lá na posição que `node` tem entre os daqui
 * (`here`): depois do vizinho de cima mais próximo que existe lá. Pelo índice
 * daqui, os irmãos que ainda não subiram o empurravam pro lugar errado.
 */
function insertLikeHere(siblings: CollectionItem[], here: CollectionItem[], node: CollectionItem): void {
  const index = here.findIndex(c => c.id === node.id);
  const indexThere = (c: CollectionItem) => siblings.findIndex(s => s.id === c.id);
  const above = here.slice(0, Math.max(index, 0)).reverse().map(indexThere).find(i => i >= 0);
  const below = here.slice(index + 1).map(indexThere).find(i => i >= 0);
  siblings.splice(above !== undefined ? above + 1 : below ?? siblings.length, 0, node);
}

/** Cada id e a collection (raiz) em que ele está. */
function rootsById(tree: CollectionItem[]): Map<string, CollectionItem> {
  const out = new Map<string, CollectionItem>();
  const walk = (node: CollectionItem, root: CollectionItem) => {
    out.set(node.id, root);
    node.item?.forEach(child => walk(child, root));
  };
  tree.forEach(root => walk(root, root));
  return out;
}

/** Ids das collections entre as quais algo mudou de lugar, de `a` pra `b`, a partir de `rootId` (incluída). */
export function linkedRoots(a: CollectionItem[], b: CollectionItem[], rootId: string): Set<string> {
  const inB = rootsById(b);
  const pairs = [...rootsById(a)]
    .map(([id, root]) => [root.id, inB.get(id)?.id] as const)
    .filter((pair): pair is readonly [string, string] => !!pair[1] && pair[0] !== pair[1]);
  const out = new Set([rootId]);
  for (let size = 0; size !== out.size; ) {
    size = out.size;
    for (const [x, y] of pairs) if (out.has(x) || out.has(y)) out.add(x).add(y);
  }
  return out;
}

/**
 * Algo do item `itemId` (uma collection, pasta ou request) está em OUTRA
 * collection no outro lado? Devolve o nome do primeiro, ou null.
 *
 * Cada collection é um arquivo no GitHub: passar só um dos dois deixava o
 * item nos dois arquivos, ou em nenhum. Quem sincroniza só um pedaço tem que
 * recusar — só o workspace inteiro leva os dois juntos.
 */
export function movedAcrossCollections(a: CollectionItem[], b: CollectionItem[], itemId: string): string | null {
  const inA = rootsById(a);
  const inB = rootsById(b);
  const crossed = (node: CollectionItem) => {
    const [x, y] = [inA.get(node.id), inB.get(node.id)];
    return !!x && !!y && x.id !== y.id;
  };
  const search = (node: CollectionItem): string | null => {
    if (crossed(node)) return node.name;
    for (const child of node.item ?? []) {
      const found = search(child);
      if (found) return found;
    }
    return null;
  };
  for (const root of [inA.get(itemId), inB.get(itemId)]) {
    const at = root && locate(root, itemId);
    if (!at) continue;
    const found = search(at.node);
    if (found) return found;
    // As pastas acima também: o item vai junto com elas.
    for (let up = at.parent; up; up = locate(root, up.id)?.parent ?? null) if (crossed(up)) return up.name;
  }
  return null;
}
