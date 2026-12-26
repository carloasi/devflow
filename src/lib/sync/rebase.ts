import type { CollectionItem } from '@/app/types/CollectionItem';
import { applySelectedChanges } from '@/lib/applyDiff';
import { sameContent } from '@/lib/canonicalCompare';
import { diffTrees, fieldDiffs, matchChildren, treeIds, type DiffNode, type FieldDiff } from '@/lib/collectionDiff';
import { classifyNode } from '@/lib/diffOrigin';
import { conflictingIds } from '@/lib/diffSelection';
import { applyOverrides, type OverrideMap } from '@/lib/diffFields';
import { changedSinceBase, type NodeHashes } from '@/lib/syncBase';
import { fieldHashKey, fieldMergePlan, HERE_FIELD, ORDER_FIELD, PARENT_FIELD, ROOT_FIELD } from './fieldMerge';

// ─────────────────────────────────────────────────────────────────────────
// "Rebase" das collections na hora do push: leva só o que VOCÊ mudou.
//
// O arquivo no GitHub é um por collection, então duas pessoas mexendo em
// requests diferentes da mesma collection batiam no mesmo arquivo — e o push
// abria a revisão inteira, mesmo sem nada se sobrepor. Com a base (o estado
// da última sincronização, ver syncBase) dá pra decidir item a item, sem
// perguntar nada:
//
//   mudou só lá           → entra a versão do GitHub;
//   mudou só aqui         → fica a sua (é o que o push leva);
//   mudou dos dois lados  → junta campo a campo (fieldMerge) quando cada
//                           lado mexeu em campos DIFERENTES — senão, CONFLITO,
//                           e só isso vai pra revisão;
//   sem base pra decidir  → também conflito (melhor perguntar que adivinhar).
//
// Ordem dos filhos e mudança de pasta seguem a mesma regra, com o pai e a
// ordem guardados na base: vale o lado que mexeu; os dois reordenando a
// mesma pasta de jeitos diferentes é conflito.
//
// É a mesma conta da tela de revisão com "Safe defaults" (conflictingIds +
// classifyNode + applySelectedChanges), só que sem a tela quando não sobra
// nada pra decidir. Função pura: as duas árvores e a base entram, a árvore
// mesclada sai.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Uma mudança, em linguagem de gente: qual item, que tipo, quais campos. É o
 * que o relatório do merge, a prévia do push e o histórico mostram.
 */
export interface ChangeDetail {
  id: string;
  /** Caminho do item, da collection até ele. */
  path: string[];
  change: 'new' | 'deleted' | 'changed' | 'moved' | 'reordered';
  /** Campos (só em 'changed'). */
  fields: string[];
}

export interface RebaseResult {
  /** Árvore a enviar: a do GitHub com as suas mudanças por cima. */
  merged: CollectionItem[];
  /** O GitHub e a base com os ids daqui, e as ligações entre eles (alignIds). */
  remote: CollectionItem[];
  base: NodeHashes | null;
  links: NodeHashes;
  /** O diff completo entre local e GitHub (pra abrir a revisão, se precisar). */
  nodes: DiffNode[];
  /** Itens que mudaram dos dois lados (ou sem base) — pedem decisão humana. */
  conflicts: string[];
  /** Itens do GitHub incorporados sozinhos (conteúdo, ordem ou pasta). */
  incoming: number;
  /** Itens seus que seguem no push por cima do GitHub. */
  outgoing: number;
  /** Itens mudados dos dois lados, juntados campo a campo. */
  fieldMerged: number;
  /**
   * Itens movidos que diferem dos dois lados em algo que a revisão não tem
   * como mostrar (nenhum campo dela): fica a versão daqui.
   */
  keptMine: number;
  /** Nomes desses itens — pra dizer na mensagem do push o que ficou como está aqui. */
  keptMineNames: string[];
  /** O que veio do GitHub, item a item. */
  incomingDetails: ChangeDetail[];
  /** O que é seu e segue no push, item a item. */
  outgoingDetails: ChangeDetail[];
  /** O que pede decisão, item a item. */
  conflictDetails: ChangeDetail[];
}

const ownFields = (node: DiffNode) => node.fields.map(f => f.field).filter(f => f !== 'order');

/** Detalhe de um nó do diff, visto pelo lado que MUDOU (`side`). */
function detailOf(node: DiffNode, side: 'github' | 'here'): ChangeDetail {
  const base = { id: node.id, path: node.path, fields: [] as string[] };
  // 'added' = só existe lá; 'removed' = só existe aqui.
  if (node.change === 'added') return { ...base, change: side === 'github' ? 'new' : 'deleted' };
  if (node.change === 'removed') return { ...base, change: side === 'github' ? 'deleted' : 'new' };
  const fields = ownFields(node);
  return fields.length === 0 ? { ...base, change: 'reordered' } : { ...base, change: 'changed', fields };
}

export type OrderDecision = 'local' | 'remote' | 'conflict';

/**
 * Quem reordenou os filhos de uma pasta desde a base. Compara só os filhos
 * que existem nos três (base, aqui e lá): criar ou apagar um item não é
 * reordenar. `null` = a base não guarda a ordem dessa pasta.
 */
export function orderDecision(
  base: NodeHashes | null,
  folderId: string,
  localChildren: CollectionItem[] | undefined,
  remoteChildren: CollectionItem[] | undefined
): OrderDecision | null {
  const recorded = base?.[fieldHashKey(folderId, ORDER_FIELD)];
  if (recorded === undefined) return null;
  let baseIds: string[];
  try {
    // Sem repetição: a base pode ter sido gravada com itens duplicados, e a
    // pasta já limpa pareceria reordenada dos dois lados.
    baseIds = [...new Set<string>(JSON.parse(recorded))];
  } catch {
    return null;
  }
  const localIds = (localChildren ?? []).map(c => c.id);
  const remoteIds = (remoteChildren ?? []).map(c => c.id);
  const common = new Set(baseIds.filter(id => localIds.includes(id) && remoteIds.includes(id)));
  const seq = (ids: string[]) => ids.filter(id => common.has(id));
  const b = seq(baseIds);
  const l = seq(localIds);
  const r = seq(remoteIds);
  if (sameContent(l, r)) return 'remote';
  const changedHere = !sameContent(l, b);
  const changedThere = !sameContent(r, b);
  if (changedHere && changedThere) return 'conflict';
  return changedHere ? 'local' : 'remote';
}

/** Os dois lados reordenaram os filhos desta pasta, de jeitos diferentes? */
export function hasOrderConflict(node: DiffNode, base: NodeHashes | null): boolean {
  return (
    node.fields.some(f => f.field === 'order') &&
    orderDecision(base, node.id, node.local?.item, node.remote?.item) === 'conflict'
  );
}

/**
 * Reordena `items` pela sequência de `order`, deixando nos mesmos lugares os
 * que não estão nela (criados de um lado só) — só quem tem posição troca.
 */
function sortLike(items: CollectionItem[], order: string[]): CollectionItem[] {
  const position = new Map(order.map((id, i) => [id, i]));
  const slots = items.map((item, i) => (position.has(item.id) ? i : -1)).filter(i => i >= 0);
  const sorted = slots.map(i => items[i]).sort((a, b) => position.get(a.id)! - position.get(b.id)!);
  const out = [...items];
  slots.forEach((slot, k) => {
    out[slot] = sorted[k];
  });
  return out;
}

interface Located {
  node: CollectionItem;
  parentId: string;
  index: number;
}

function indexTree(roots: CollectionItem[]): Map<string, Located> {
  const out = new Map<string, Located>();
  const walk = (items: CollectionItem[], parentId: string) => {
    items.forEach((node, index) => {
      if (!node?.id) return;
      out.set(node.id, { node, parentId, index });
      if (node.item?.length) walk(node.item, node.id);
    });
  };
  walk(roots, '');
  return out;
}

/**
 * Conteúdo próprio de `source` com os filhos e as marcas locais de `target`.
 *
 * `source` é sempre um nó de uma das árvores de ENTRADA (local ou remota),
 * nunca de uma cópia — devolver um spread raso dele deixaria o resultado
 * (que vira parte da árvore final, sem outro clone depois) com `request`
 * (headers, body, auth, scripts…) apontando pro MESMO objeto da árvore de
 * entrada. `item` fica de fora do clone: é sempre sobrescrito (ou apagado)
 * logo abaixo, clonar e jogar fora seria trabalho à toa num nó que pode ter
 * uma subárvore grande.
 */
function withOwnContentOf(target: CollectionItem, source: CollectionItem): CollectionItem {
  const { item: _dropped, ...own } = source;
  const next: CollectionItem = { ...structuredClone(own), id: target.id };
  if (target.item) next.item = target.item;
  else delete next.item;
  if (target.starred !== undefined) next.starred = target.starred;
  if (target.starredAfterId !== undefined) next.starredAfterId = target.starredAfterId;
  return next;
}

export interface AlignedIds {
  remote: CollectionItem[];
  base: NodeHashes | null;
  /** As ligações id do GitHub → id daqui, no formato da base (HERE_FIELD). */
  links: NodeHashes;
}

/**
 * O GitHub e a base com os ids DAQUI nos itens casados só pelo nome (apagado
 * e recriado, ou criado em duas máquinas: um id em cada lado).
 *
 * A mescla mantém o id daqui e procura tudo pelo id. Com o de lá, a base
 * parecia não conhecer o item, e qualquer mudança nele — sua ou do colega —
 * virava conflito falso.
 *
 * Quem grava a base com isto grava também as `links` (alignedBaseUpdate).
 */
export function alignIds(
  local: CollectionItem[],
  remote: CollectionItem[],
  base: NodeHashes | null
): AlignedIds {
  // 1. Os já ligados numa sincronização anterior.
  const present = treeIds({ local, remote });
  const known = new Map<string, string>();
  const suffix = `#${HERE_FIELD}`;
  for (const [key, here] of Object.entries(base ?? {})) {
    if (!key.endsWith(suffix)) continue;
    const there = key.slice(0, -suffix.length);
    if (!present.local.has(there) && !present.remote.has(here)) known.set(there, here);
  }
  const linked = known.size > 0 ? remote.map(item => withIds(item, known)) : remote;

  // 2. Os que casam pelo nome agora.
  const whole = treeIds({ local, remote: linked });
  const named = new Map<string, string>();
  const pairUp = (mine: CollectionItem[], theirs: CollectionItem[]) => {
    for (const pair of matchChildren(mine, theirs, whole)) {
      if (!pair.local?.id || !pair.remote?.id || pair.local.id === pair.remote.id) continue;
      named.set(pair.remote.id, pair.local.id);
      pairUp(pair.local.item ?? [], pair.remote.item ?? []);
    }
  };
  pairUp(local, linked);
  // Dentro dos que têm o mesmo id, mesmo que estejam em pastas diferentes.
  const remoteIndex = indexTree(linked);
  for (const [id, { node }] of indexTree(local)) pairUp(node.item ?? [], remoteIndex.get(id)?.node.item ?? []);
  if (known.size === 0 && named.size === 0) return { remote, base, links: {} };

  const toLocal = new Map([...known].map(([there, here]) => [there, named.get(here) ?? here]));
  for (const [there, here] of named) toLocal.set(there, here);
  const links: NodeHashes = {};
  for (const id of present.remote) {
    const here = toLocal.get(id);
    if (here) links[fieldHashKey(id, HERE_FIELD)] = here;
  }
  return { remote: remote.map(item => withIds(item, toLocal)), base: base && withRenamedIds(base, toLocal), links };
}

function withIds(item: CollectionItem, ids: ReadonlyMap<string, string>): CollectionItem {
  return {
    ...item,
    id: ids.get(item.id) ?? item.id,
    ...(item.item ? { item: item.item.map(child => withIds(child, ids)) } : {}),
  };
}

/**
 * O que gravar na base (`stored`) junto com `adopted`, calculado sobre as
 * árvores alinhadas: ela passa inteira pros ids daqui, com as ligações.
 */
export function alignedBaseUpdate(
  adopted: { hashes: NodeHashes; dropKeys?: string[] },
  links: NodeHashes,
  stored: NodeHashes | null
): { hashes: NodeHashes; dropKeys: string[] } {
  const gone = new Set(adopted.dropKeys);
  const toLocal = new Map(Object.entries(links).map(([key, here]) => [key.split('#')[0], here]));
  if (toLocal.size === 0) return { hashes: adopted.hashes, dropKeys: [...gone] };
  const hashes: NodeHashes = {};
  for (const [key, value] of Object.entries(withRenamedIds(stored ?? {}, toLocal))) {
    if (stored?.[key] !== value && !gone.has(key)) hashes[key] = value;
  }
  // As chaves com o id de lá já foram pro daqui.
  for (const key of Object.keys(stored ?? {})) {
    if (toLocal.has(key.split('#')[0])) gone.add(key);
  }
  return { hashes: { ...hashes, ...links, ...adopted.hashes }, dropKeys: [...gone] };
}

/** A base com outros ids. A do próprio id novo, se já existir, é a que vale. */
function withRenamedIds(base: NodeHashes, ids: ReadonlyMap<string, string>): NodeHashes {
  const idOf = (id: string) => ids.get(id) ?? id;
  const out: NodeHashes = {};
  for (const [key, value] of Object.entries(base)) {
    const at = key.indexOf('#');
    const id = at < 0 ? key : key.slice(0, at);
    const field = at < 0 ? '' : key.slice(at + 1);
    if (field === HERE_FIELD) continue;
    const next = idOf(id);
    if (next !== id && base[next] !== undefined) continue;
    // Pai, raiz e ordem guardam ids, não hashes.
    out[next + key.slice(id.length)] =
      field === PARENT_FIELD || field === ROOT_FIELD
        ? idOf(value)
        : field === ORDER_FIELD
          ? value.replace(/"([^"\\]*)"/g, (_all, child: string) => JSON.stringify(idOf(child)))
          : value;
  }
  return out;
}

export function rebaseCollections(
  local: CollectionItem[] | null | undefined,
  remote: CollectionItem[] | null | undefined,
  originalBase: NodeHashes | null,
  pendingCollectionIds: ReadonlySet<string>
): RebaseResult {
  const localTree = local ?? [];
  const { remote: remoteTree, base, links } = alignIds(localTree, remote ?? [], originalBase);
  const result = mergeTrees(localTree, remoteTree, base, pendingCollectionIds);

  // ── Itens movidos de pasta (applyRemoteMoves) ─────────────────────────
  const moves = applyRemoteMoves(result.merged, localTree, remoteTree, base);
  reorderAfterMoves(result.merged, localTree, remoteTree, base);
  result.base = base;
  result.links = links;
  result.incoming += moves.incoming;
  result.keptMine += moves.keptMine;
  result.keptMineNames.push(...moves.keptMineNames);
  result.incomingDetails.push(...moves.incomingDetails);
  result.outgoingDetails.push(...moves.outgoingDetails);
  // O que conflitou nos movidos vai pra revisão como qualquer outro conflito.
  for (const node of moves.conflictNodes) {
    result.nodes.push(node);
    result.conflicts.push(node.id);
    result.conflictDetails.push(conflictDetail(node));
  }
  return result;
}

/**
 * O que a revisão mostra — o diff e os conflitos de itens movidos —, com o
 * GitHub e a base que ela usa daí em diante (ver alignIds).
 */
export function reviewInput(
  local: CollectionItem[],
  remote: CollectionItem[],
  base: NodeHashes | null
): AlignedIds & { nodes: DiffNode[] } {
  const aligned = alignIds(local, remote, base);
  const nodes = [...diffTrees(local, aligned.remote), ...movedConflicts(local, aligned.remote, aligned.base)];
  return { ...aligned, nodes };
}

/** Os conflitos de itens movidos, pra somar aos nós do diff que a revisão mostra. */
export function movedConflicts(
  local: CollectionItem[],
  remote: CollectionItem[],
  base: NodeHashes | null
): DiffNode[] {
  return rebaseCollections(local, remote, base, new Set()).nodes.filter(node => node.moved);
}

/** O que foi escolhido na revisão: marcado = GitHub, com os campos editados por cima. */
export interface ReviewChoice {
  selected: ReadonlySet<string>;
  overrides: OverrideMap;
}

/**
 * A árvore daqui com o que foi decidido na revisão — e com o que o colega
 * moveu de pasta, que o diff não lista.
 *
 * Os conflitos de movidos ficam fora do applySelectedChanges: pra ele, um
 * item que está em pastas diferentes é um apagado e um criado.
 */
export function applyReview(
  local: CollectionItem[],
  remote: CollectionItem[],
  base: NodeHashes | null,
  nodes: DiffNode[],
  choice: ReviewChoice
): CollectionItem[] {
  const moved = new Set(nodes.filter(n => n.moved).map(n => n.id));
  const listed = new Set([...choice.selected].filter(id => !moved.has(id)));
  const merged = structuredClone(applySelectedChanges(local, remote, listed, choice.overrides));
  applyRemoteMoves(merged, local, remote, base, {
    selected: new Set([...choice.selected].filter(id => moved.has(id))),
    overrides: choice.overrides,
  });
  // Conteúdo mudado de um lado só e ordem do outro, sem escolha da pessoa (que
  // chega em `overrides`): aplicar o lado inteiro desfazia a ordem do outro.
  const index = indexTree(merged);
  for (const node of nodes) {
    if (node.moved || node.change !== 'modified' || !node.fields.some(f => f.field === 'order') || choice.overrides[node.id]?.order) continue;
    const origin = node.fields.some(f => f.field !== 'order') ? classifyNode(node, base).origin : null;
    const picked = choice.selected.has(node.id);
    const decision = orderDecision(base, node.id, node.local?.item, node.remote?.item);
    const order =
      origin === 'here' && !picked && decision === 'remote' ? node.remote?.item
        : origin === 'github' && picked && decision === 'local' ? node.local?.item
          : null;
    const folder = index.get(node.id)?.node;
    if (order && folder?.item) folder.item = sortLike(folder.item, order.map(c => c.id));
  }
  return merged;
}

function conflictDetail(node: DiffNode): ChangeDetail {
  const detail = detailOf(node, 'here');
  return { ...detail, change: node.change === 'modified' ? 'changed' : detail.change };
}

/**
 * A mescla sem os itens movidos de pasta. `within`: as duas árvores são o
 * recorte de uma pasta movida, e estas são as inteiras (pra saber o que só
 * mudou de lugar). `choice`: o que a revisão já decidiu nos conflitos dele.
 */
function mergeTrees(
  localTree: CollectionItem[],
  remoteTree: CollectionItem[],
  base: NodeHashes | null,
  pendingCollectionIds: ReadonlySet<string>,
  within?: { local: CollectionItem[]; remote: CollectionItem[]; choice?: ReviewChoice }
): RebaseResult {
  const nodes = diffTrees(localTree, remoteTree, within);

  // Ficam em "Mine" por padrão: o que você mudou e o que pede decisão.
  const keepMine = conflictingIds(nodes, pendingCollectionIds, base);

  const accepted = new Set<string>();
  const overrides: OverrideMap = {};
  const conflicts: string[] = [];
  const orders = new Map<string, { decision: 'local' | 'remote'; local: string[]; remote: string[] }>();
  let incoming = 0;
  let outgoing = 0;
  let fieldMerged = 0;
  const incomingDetails: ChangeDetail[] = [];
  const outgoingDetails: ChangeDetail[] = [];
  const conflictDetails: ChangeDetail[] = [];
  const conflict = (node: DiffNode) => {
    if (within?.choice?.selected.has(node.id)) {
      accepted.add(node.id);
      const edited = within.choice.overrides[node.id];
      if (edited) overrides[node.id] = edited;
    }
    conflicts.push(node.id);
    conflictDetails.push(conflictDetail(node));
  };

  /**
   * Conteúdo de um lado e ordem do outro, na mesma pasta: os dois contam. Sem
   * somar a ordem que veio de lá, a mescla não era aplicada aqui, a base a dava
   * como vista e o envio seguinte desfazia a ordem do colega.
   */
  const countOrder = (node: DiffNode, side: 'local' | 'remote') => {
    if (orders.get(node.id)?.decision !== side) return;
    if (side === 'remote') incoming++;
    else outgoing++;
    (side === 'remote' ? incomingDetails : outgoingDetails).push({ id: node.id, path: node.path, change: 'reordered', fields: [] });
  };

  for (const node of nodes) {
    // Ordem dos filhos: decidida à parte, pela base (o hash do item não
    // inclui a ordem). Aplicada no fim, sobre a árvore já mesclada.
    const hasOrder = node.change === 'modified' && node.fields.some(f => f.field === 'order');
    if (hasOrder && node.local && node.remote) {
      const decision = orderDecision(base, node.id, node.local.item, node.remote.item);
      if (decision === 'conflict') {
        conflict(node);
        continue;
      }
      if (decision) {
        orders.set(node.id, {
          decision,
          local: (node.local.item ?? []).map(c => c.id),
          remote: (node.remote.item ?? []).map(c => c.id),
        });
        // Só a ordem mudou: nada mais a decidir neste item — e só aqui ele
        // conta. Com outros campos mudados, quem conta é a decisão do
        // conteúdo, abaixo (antes contava duas vezes no relatório).
        if (node.fields.every(f => f.field === 'order')) {
          countOrder(node, decision);
          continue;
        }
      }
    }

    if (!keepMine.has(node.id)) {
      accepted.add(node.id);
      incoming++;
      incomingDetails.push(detailOf(node, 'github'));
      countOrder(node, 'local');
      continue;
    }
    // Sem base, "só existe aqui" é o caso de todo workspace que ainda não
    // subiu (ou que foi importado): fica e vai no push. Não é exclusão — que
    // apagaria a collection daqui — nem conflito pra revisar.
    if (node.change === 'removed' && !base) {
      outgoing++;
      outgoingDetails.push(detailOf(node, 'here'));
      continue;
    }
    // Só a SUA mudança (origem "here") segue sem perguntar.
    const origin = classifyNode(node, base).origin;
    if (origin === 'here') {
      outgoing++;
      outgoingDetails.push(detailOf(node, 'here'));
      countOrder(node, 'remote');
      continue;
    }
    // Mudou dos dois lados: se cada um mexeu em campos diferentes, fica a
    // versão do GitHub com os campos daqui por cima — o mesmo "Merge" da
    // tela de revisão, só que sem precisar dela.
    if (origin === 'both' && node.change === 'modified' && node.local && node.remote) {
      const plan = fieldMergePlan(node.local, node.remote, base);
      if (plan) {
        accepted.add(node.id);
        if (Object.keys(plan).length > 0) overrides[node.id] = plan;
        fieldMerged++;
        // Os campos daqui vão no push; os outros vieram de lá.
        const mineFields = Object.keys(plan).filter(f => f !== 'urlexport');
        const theirFields = ownFields(node).filter(f => !mineFields.includes(f));
        if (theirFields.length) incomingDetails.push({ id: node.id, path: node.path, change: 'changed', fields: theirFields });
        if (mineFields.length) outgoingDetails.push({ id: node.id, path: node.path, change: 'changed', fields: mineFields });
        continue;
      }
    }
    conflict(node);
  }

  // Cópia própria: os ajustes abaixo mexem na árvore no lugar.
  const merged: CollectionItem[] = structuredClone(applySelectedChanges(localTree, remoteTree, accepted, overrides, within));

  // ── Ordem ────────────────────────────────────────────────────────────
  const placeOf = (tree: CollectionItem[]) => indexTree(tree);
  const mergedIndex = placeOf(merged);
  for (const [folderId, order] of orders) {
    const folder = mergedIndex.get(folderId)?.node;
    if (!folder?.item) continue;
    folder.item = sortLike(folder.item, order.decision === 'remote' ? order.remote : order.local);
  }

  return {
    merged, remote: remoteTree, base, links: {}, nodes, conflicts, incoming, outgoing, fieldMerged, keptMine: 0, keptMineNames: [],
    incomingDetails, outgoingDetails, conflictDetails,
  };
}

interface Placed {
  node: CollectionItem;
  parentId: string;
  siblings: CollectionItem[];
}

function placesOf(tree: CollectionItem[]): Map<string, Placed[]> {
  const out = new Map<string, Placed[]>();
  const walk = (siblings: CollectionItem[], parentId: string) => {
    for (const node of siblings) {
      const places = out.get(node.id);
      if (places) places.push({ node, parentId, siblings });
      else out.set(node.id, [{ node, parentId, siblings }]);
      if (node.item) walk(node.item, node.id);
    }
  };
  walk(tree, '');
  return out;
}

/**
 * Mescla o que há DENTRO das pastas movidas (de qualquer lado) — em
 * `merged`, no lugar. O diff não desce nelas, e sem isto a edição, a criação
 * e a exclusão que o colega fez lá dentro sumiam daqui, e o push seguinte as
 * desfazia no GitHub.
 *
 * Mudou dos dois lados: conflito, que vai pra revisão (`conflictNodes`); sem
 * decisão, fica a versão daqui.
 */
function mergeInsideMoved(
  merged: CollectionItem[],
  localTree: CollectionItem[],
  remoteTree: CollectionItem[],
  localIndex: Map<string, Located>,
  remoteIndex: Map<string, Located>,
  base: NodeHashes | null,
  result: MovesResult,
  choice?: ReviewChoice
): void {
  for (const [id, mine] of localIndex) {
    const theirs = remoteIndex.get(id);
    if (!theirs || theirs.parentId === mine.parentId) continue;
    if (!mine.node.item?.length && !theirs.node.item?.length) continue;
    const here = placesOf(merged).get(id)?.find(place => place.parentId === mine.parentId);
    if (!here) continue;
    // Só o que está dentro: o conteúdo da própria pasta é com applyRemoteMoves.
    const inside = mergeTrees([mine.node], [withOwnContentOf(theirs.node, mine.node)], base, new Set([id]), {
      local: localTree,
      remote: remoteTree,
      choice,
    });
    const children = inside.merged[0]?.item;
    if (children) here.node.item = children;
    result.incoming += inside.incoming + inside.fieldMerged;
    // O recorte começa na pasta movida: o caminho até ela vem da árvore daqui.
    const above = trailOf(localIndex, id);
    const conflicting = new Set(inside.conflicts);
    for (const node of inside.nodes) {
      if (!conflicting.has(node.id)) continue;
      result.conflictNodes.push({
        ...node,
        path: [...above.path.slice(0, -1), ...node.path],
        ancestorIds: [...above.ancestorIds, ...node.ancestorIds],
        rootId: above.rootId,
        // O conteúdo da própria pasta é comparado à parte, com o de lá de verdade.
        ...(node.id === id ? { remote: theirs.node } : {}),
        moved: true,
      });
    }
    result.incomingDetails.push(...inside.incomingDetails);
    result.outgoingDetails.push(...inside.outgoingDetails);
  }
}

/** Nomes até o item (inclusive), ids das pastas acima e a collection raiz. */
function trailOf(index: Map<string, Located>, id: string): { path: string[]; ancestorIds: string[]; rootId: string } {
  const path: string[] = [];
  const ids: string[] = [];
  for (let at = index.get(id); at; at = index.get(at.parentId)) {
    path.unshift(at.node.name);
    ids.unshift(at.node.id);
  }
  return { path, ancestorIds: ids.slice(0, -1), rootId: ids[0] };
}

/**
 * Deixa uma cópia só de cada item movido — em `merged`, no lugar.
 *
 * Uma pasta NOVA no GitHub entra na mescla inteira, com os itens que o
 * colega moveu pra dentro dela — e eles ainda estão na pasta antiga daqui.
 * Mover a cópia antiga depois deixava a pasta com [a b c a b c] (mesmos
 * ids), e quem recebia esse push ficava com três de cada.
 *
 * Fica a cópia daqui (já mesclada por dentro, ver mergeInsideMoved), e o
 * applyRemoteMoves decide o lugar e o conteúdo.
 */
function dropMovedCopies(
  merged: CollectionItem[],
  localIndex: Map<string, Located>,
  remoteIndex: Map<string, Located>
): void {
  const dropOne = (): boolean => {
    const places = placesOf(merged);
    for (const [id, mine] of localIndex) {
      const copies = places.get(id);
      const theirs = remoteIndex.get(id);
      if (!copies || copies.length < 2 || !theirs || theirs.parentId === mine.parentId) continue;
      const keep = copies.find(c => c.parentId === mine.parentId) ?? copies[0];
      const drop = copies.find(c => c !== keep)!;
      drop.siblings.splice(drop.siblings.indexOf(drop.node), 1);
      return true;
    }
    return false;
  };
  // Uma por vez: tirar uma pasta muda o lugar do que estava dentro dela.
  while (dropOne());
}

/**
 * Ordem das pastas de onde algo saiu ou onde algo entrou: a posição de cada
 * item foi calculada com os movidos ainda no lugar antigo. A ordem é a de
 * execução no Runner, e o push levaria a errada pro GitHub.
 */
function reorderAfterMoves(
  merged: CollectionItem[],
  localTree: CollectionItem[],
  remoteTree: CollectionItem[],
  base: NodeHashes | null
): void {
  const localIndex = indexTree(localTree);
  const remoteIndex = indexTree(remoteTree);
  const touched = new Set<string>();
  for (const [id, mine] of localIndex) {
    const theirs = remoteIndex.get(id);
    if (theirs && theirs.parentId !== mine.parentId) touched.add(mine.parentId).add(theirs.parentId);
  }
  const mergedIndex = indexTree(merged);
  for (const id of touched) {
    const folder = mergedIndex.get(id)?.node;
    const mine = localIndex.get(id)?.node;
    const theirs = remoteIndex.get(id)?.node;
    if (!folder?.item || !theirs?.item) continue;
    // Pasta que só existe lá: a ordem é a de lá.
    if (mine && orderDecision(base, id, mine.item, theirs.item) !== 'remote') continue;
    folder.item = sortLike(folder.item, theirs.item.map(c => c.id));
  }
}

export interface MovesResult {
  incoming: number;
  keptMine: number;
  keptMineNames: string[];
  incomingDetails: ChangeDetail[];
  outgoingDetails: ChangeDetail[];
  /** Conflitos (um nó por item), no formato da revisão e com `moved`. */
  conflictNodes: DiffNode[];
}

/**
 * Itens que mudaram de pasta — aplicados em `merged` (no lugar).
 *
 * O diff não os mostra (ver diffTrees: mudar de pasta não é apagar e
 * criar), então a mescla os deixa onde estão AQUI, com o conteúdo daqui.
 * Exportada porque a REVISÃO (applySelectedChanges) tem o mesmo ponto cego:
 * sem isto, o que o colega moveu (e editou) ficava aqui no lugar antigo, a
 * base passava a dizer "está na pasta nova", e o push seguinte lia o lugar
 * antigo como mudança SUA — e desfazia a mudança dele no GitHub.
 *
 * Sem base, não move nada (não há como saber quem moveu): é conflito.
 *
 * `choice`: os conflitos marcados (GitHub) na revisão. O resto fica como aqui.
 */
export function applyRemoteMoves(
  merged: CollectionItem[],
  localTree: CollectionItem[],
  remoteTree: CollectionItem[],
  base: NodeHashes | null,
  choice?: ReviewChoice
): MovesResult {
  let incoming = 0;
  let keptMine = 0;
  const keptMineNames: string[] = [];
  const incomingDetails: ChangeDetail[] = [];
  const outgoingDetails: ChangeDetail[] = [];
  // O diff não os mostra (ver diffTrees: mudar de pasta não é apagar e
  // criar), então o merge acima manteve cada um onde está AQUI, com o
  // conteúdo daqui. Sem isto, mover uma request enquanto alguém a editava
  // descartava a edição de lá, e o que outra pessoa moveu voltava pro lugar.
  const placeOf = (tree: CollectionItem[]) => indexTree(tree);
  const localIndex = indexTree(localTree);
  const remoteIndex = indexTree(remoteTree);
  const conflictNodes: DiffNode[] = [];
  const inside: MovesResult = { incoming: 0, keptMine: 0, keptMineNames, incomingDetails, outgoingDetails, conflictNodes };
  mergeInsideMoved(merged, localTree, remoteTree, localIndex, remoteIndex, base, inside, choice);
  /** Registra o conflito (um nó por item, mesmo com conteúdo E pasta). Devolve se a revisão escolheu o GitHub. */
  const conflict = (id: string, fields: FieldDiff[]): boolean => {
    const mine = localIndex.get(id)!.node;
    if (fields.length === 0) {
      keptMine++;
      keptMineNames.push(mine.name);
      return false;
    }
    const listed = conflictNodes.find(n => n.id === id);
    if (listed) listed.fields = [...fields, ...listed.fields];
    else {
      const theirs = remoteIndex.get(id)!.node;
      conflictNodes.push({ id, ...trailOf(localIndex, id), kind: mine.type, change: 'modified', local: mine, remote: theirs, fields, moved: true });
    }
    return !!choice?.selected.has(id);
  };
  /** Conteúdo de um item mudado dos dois lados, em cima de `target`; null = fica o daqui. */
  const mergeOwn = (id: string, target: CollectionItem): CollectionItem | null => {
    const mine = localIndex.get(id)!.node;
    const theirs = remoteIndex.get(id)!.node;
    const plan = fieldMergePlan(mine, theirs, base);
    if (plan) return applyOverrides(withOwnContentOf(target, theirs), plan);
    return conflict(id, fieldDiffs(mine, theirs)) ? applyOverrides(withOwnContentOf(target, theirs), choice?.overrides[id]) : null;
  };
  /** Põe o item na pasta que ele tem no GitHub. `false` = não dá (sem a pasta aqui, ou ela está dentro dele). */
  const moveToRemote = (id: string): boolean => {
    const index = indexTree(merged);
    const located = index.get(id);
    const there = remoteIndex.get(id)!;
    const target = there.parentId ? index.get(there.parentId)?.node : null;
    if (!located || (there.parentId && !target)) return false;
    if (target && indexTree([located.node]).has(target.id)) return false;
    const from = located.parentId ? index.get(located.parentId)!.node.item! : merged;
    from.splice(located.index, 1);
    const into = target ? (target.item ??= []) : merged;
    into.splice(Math.min(there.index, into.length), 0, located.node);
    return true;
  };
  incoming += inside.incoming;
  keptMine += inside.keptMine;
  dropMovedCopies(merged, localIndex, remoteIndex);
  let mergedIndex = placeOf(merged);
  for (const [id, mine] of localIndex) {
    const theirs = remoteIndex.get(id);
    if (!theirs || theirs.parentId === mine.parentId) continue;
    mergedIndex = placeOf(merged);
    const current = mergedIndex.get(id);
    if (!current) {
      // Saiu da mescla junto com a pasta antiga daqui: o colega o tirou da
      // pasta e APAGOU a pasta, e aceitar a exclusão levava o item junto —
      // ele sumia daqui, e o push seguinte o apagava do GitHub. Volta, no
      // lugar novo, com o conteúdo pela mesma regra de quem mexeu.
      const target = theirs.parentId ? mergedIndex.get(theirs.parentId)?.node : null;
      if (theirs.parentId && !target) continue;
      const changedHere = changedSinceBase(base, id, mine.node) === true;
      const changedThere = changedSinceBase(base, id, theirs.node) === true;
      let node: CollectionItem = structuredClone(theirs.node);
      if (changedHere && !changedThere) node = withOwnContentOf(node, mine.node);
      else if (changedHere && changedThere) {
        node = mergeOwn(id, node) ?? withOwnContentOf(node, mine.node);
      }
      const into = target ? (target.item ??= []) : merged;
      into.splice(Math.min(theirs.index, into.length), 0, node);
      // A pasta volta com o que tinha lá, e parte disso pode estar aqui em outro lugar.
      dropMovedCopies(merged, localIndex, remoteIndex);
      incoming++;
      incomingDetails.push({ id, path: [mine.node.name], change: 'moved', fields: [] });
      continue;
    }

    // Conteúdo próprio: vale quem mexeu; dos dois lados, campo a campo.
    const ownLocal = { ...mine.node, item: undefined };
    const ownRemote = { ...theirs.node, item: undefined };
    if (!sameContent(ownLocal, ownRemote)) {
      const changedHere = changedSinceBase(base, id, mine.node);
      const changedThere = changedSinceBase(base, id, theirs.node);
      let next: CollectionItem | null = null;
      if (changedThere === true && changedHere === false) {
        next = withOwnContentOf(current.node, theirs.node);
      } else if (changedThere !== false && changedHere !== false) {
        // Dos dois lados, ou sem base pra saber (null).
        next = mergeOwn(id, current.node);
      }
      if (next) {
        const siblings = current.parentId ? mergedIndex.get(current.parentId)?.node.item : merged;
        if (siblings) siblings[current.index] = next;
        incoming++;
        incomingDetails.push({ id, path: [mine.node.name], change: 'changed', fields: [] });
      }
    }

    // Pasta: só sai daqui se quem moveu foi o OUTRO lado.
    const recordedParent = base?.[fieldHashKey(id, PARENT_FIELD)];
    if (recordedParent !== undefined && mine.parentId !== recordedParent) {
      outgoingDetails.push({ id, path: [mine.node.name], change: 'moved', fields: [] });
    }
    const folderOf = (index: Map<string, Located>) => trailOf(index, id).path.slice(0, -1).join(' / ') || '/';
    const folders: FieldDiff = { field: 'folder', local: folderOf(localIndex), remote: folderOf(remoteIndex) };
    if (recordedParent === undefined || (mine.parentId !== recordedParent && theirs.parentId !== recordedParent)) {
      // Os dois moveram, pra pastas diferentes (ou não há como saber quem moveu).
      if (!conflict(id, [folders])) continue;
    } else if (theirs.parentId === recordedParent) continue;
    if (!moveToRemote(id)) {
      const index = indexTree(merged);
      const located = index.get(id);
      const target = index.get(theirs.parentId);
      if (!located || !target) continue; // a pasta de destino não existe aqui
      // A foi movida pra dentro de B aqui, e B pra dentro de A lá: mover
      // tiraria as duas da árvore. É um ou outro — conflito. Com o GitHub
      // escolhido, o que está no caminho vai antes pro lugar que tem lá.
      const between: string[] = [];
      for (let at: Located | undefined = target; at && at.node.id !== id; at = index.get(at.parentId)) between.unshift(at.node.id);
      const alreadyChosen = conflictNodes.some(n => n.id === id && n.fields.some(f => f.field === 'folder'));
      if (!alreadyChosen && !conflict(id, [folders])) continue;
      for (const step of between) {
        const there = remoteIndex.get(step);
        if (there && there.parentId !== index.get(step)!.parentId) moveToRemote(step);
      }
      if (!moveToRemote(id)) continue;
    }
    incoming++;
    incomingDetails.push({ id, path: [mine.node.name], change: 'moved', fields: [] });
  }

  return { incoming, keptMine, keptMineNames, incomingDetails, outgoingDetails, conflictNodes };
}
