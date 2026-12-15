import type { DiffNode } from './collectionDiff';
import { changedInSubtree, changedSinceBase, type NodeHashes } from './syncBase';
import { fieldHashKey, PARENT_FIELD } from './sync/fieldMerge';

// ─────────────────────────────────────────────────────────────────────────
// Estado das caixinhas da tela de comparação.
//
// Separado da UI porque a parte que importa não é desenho: é saber quais
// escolhas descartam trabalho local. Um nó pode estar alterado no GitHub E
// ter alteração sua não enviada — aceitar o remoto ali apaga a sua versão, e
// isso não pode parecer uma atualização qualquer no meio da lista.
// ─────────────────────────────────────────────────────────────────────────

export type RootState = 'all' | 'none' | 'partial';

export function toggleNode(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function nodesOfRoot(nodes: DiffNode[], rootId: string): DiffNode[] {
  return nodes.filter(n => n.rootId === rootId);
}

/** Marca ou desmarca a collection inteira — o atalho para "aceitar tudo daqui". */
export function toggleRoot(
  selected: ReadonlySet<string>,
  nodes: DiffNode[],
  rootId: string
): Set<string> {
  const ids = nodesOfRoot(nodes, rootId).map(n => n.id);
  const next = new Set(selected);
  // Parcial conta como "não está tudo", então o clique completa a seleção em
  // vez de esvaziá-la: é o que se espera de uma caixa em estado intermediário.
  if (ids.every(id => next.has(id))) {
    for (const id of ids) next.delete(id);
  } else {
    for (const id of ids) next.add(id);
  }
  return next;
}

export function rootState(
  selected: ReadonlySet<string>,
  nodes: DiffNode[],
  rootId: string
): RootState {
  const ids = nodesOfRoot(nodes, rootId).map(n => n.id);
  if (ids.length === 0) return 'none';
  const count = ids.filter(id => selected.has(id)).length;
  if (count === 0) return 'none';
  return count === ids.length ? 'all' : 'partial';
}

/**
 * Nós em que aceitar o remoto descarta trabalho local.
 *
 * É o caso de uma collection que está marcada como pendente de push (você
 * editou e ainda não enviou) e que também mudou no GitHub. Aceitar sobrescreve
 * a sua versão, e sem destacar isso a linha fica igual a qualquer outra
 * atualização — a perda só apareceria depois, sem explicação.
 *
 * Nós `added` ficam de fora: não existe versão local para perder.
 */
export function conflictingIds(
  nodes: DiffNode[],
  pendingCollectionIds: ReadonlySet<string>,
  base: NodeHashes | null = null
): Set<string> {
  const out = new Set<string>();

  for (const node of nodes) {
    if (node.moved) {
      out.add(node.id);
      continue;
    }

    // `added` só existe do lado remoto — exceto quando a base o conhece:
    // então ele já existiu aqui e foi APAGADO aqui. Aceitar o traria de
    // volta, desfazendo a exclusão; por isso fica desmarcado por padrão.
    if (node.change === 'added') {
      if (base && base[node.id] !== undefined) out.add(node.id);
      continue;
    }

    // `removed` = só existe AQUI; aceitar é APAGAR daqui, com tudo o que está
    // dentro. Só é seguro quando a base conhece o item E nada nele — nem
    // abaixo dele — mudou aqui. Sem base não há como saber se foi apagado lá
    // ou se é novo aqui: fica, em vez de apostar na exclusão.
    if (node.change === 'removed') {
      if (
        !base ||
        changedSinceBase(base, node.id, node.local) !== false ||
        changedInSubtree(base, node.local) ||
        movedSinceBase(base, node)
      ) {
        out.add(node.id);
      }
      continue;
    }

    const changedHere = changedSinceBase(base, node.id, node.local);

    // Sem base — primeira sincronização depois desta mudança, ou workspace
    // nunca enviado — não há como saber quem mexeu. Recai no critério
    // antigo, que erra para o lado de avisar demais em vez de calar.
    if (changedHere === null) {
      if (pendingCollectionIds.has(node.rootId)) out.add(node.id);
      continue;
    }

    // Mudou dos DOIS lados. Se mudou só lá, aceitar não descarta nada seu.
    if (changedHere) {
      out.add(node.id);
      continue;
    }

    // A base guarda só o conteúdo PRÓPRIO do item, sem a ordem dos filhos:
    // uma pasta que só mudou de ordem não diz quem reordenou. Com pendência
    // nesta collection pode ter sido você — fica em Mine e pede decisão, em
    // vez de trocar pela ordem do GitHub sem avisar (o push faz o merge
    // sozinho com esta mesma regra, ver lib/sync/rebase).
    const orderOnly =
      node.change === 'modified' && node.fields.length > 0 && node.fields.every(f => f.field === 'order');
    if (orderOnly && pendingCollectionIds.has(node.rootId)) out.add(node.id);
  }

  return out;
}

/**
 * O item mudou de pasta AQUI desde a base? O hash do item não inclui a
 * pasta: sem olhar o pai, "você tirou a request da pasta que o colega
 * apagou" passava por "intocado aqui", e aceitar a exclusão apagava a
 * request que você tinha salvado de lá.
 */
function movedSinceBase(base: NodeHashes, node: DiffNode): boolean {
  const recorded = base[fieldHashKey(node.id, PARENT_FIELD)];
  if (recorded === undefined) return false;
  const parent = node.ancestorIds.length > 0 ? node.ancestorIds[node.ancestorIds.length - 1] : '';
  return recorded !== parent;
}

export interface SelectionSummary {
  total: number;
  selected: number;
  added: number;
  removed: number;
  modified: number;
  /** Selecionados que descartam alteração local não enviada. */
  conflicts: number;
}

export function summarize(
  nodes: DiffNode[],
  selected: ReadonlySet<string>,
  conflicts: ReadonlySet<string>
): SelectionSummary {
  const chosen = nodes.filter(n => selected.has(n.id));
  return {
    total: nodes.length,
    selected: chosen.length,
    added: chosen.filter(n => n.change === 'added').length,
    removed: chosen.filter(n => n.change === 'removed').length,
    modified: chosen.filter(n => n.change === 'modified').length,
    conflicts: chosen.filter(n => conflicts.has(n.id)).length,
  };
}

/**
 * Seleção inicial: tudo que NÃO conflita.
 *
 * Deixar tudo marcado faria o caminho de menor esforço descartar trabalho
 * local em silêncio; deixar tudo desmarcado obrigaria a clicar item a item no
 * caso comum, que é não haver conflito nenhum.
 */
export function defaultSelection(
  nodes: DiffNode[],
  conflicts: ReadonlySet<string>
): Set<string> {
  return safeSelection(nodes, conflicts);
}

/**
 * Tudo que pode ser aceito sem descartar trabalho local.
 *
 * É o atalho que torna a tela usável em volume: depois da comparação de três
 * vias a maioria das mudanças só aconteceu do outro lado, e revisar uma a uma
 * não acrescenta nada. O que sobra marcado é exatamente o que precisa de
 * decisão humana.
 */
export function safeSelection(
  nodes: DiffNode[],
  conflicts: ReadonlySet<string>
): Set<string> {
  return selectWithin(new Set(), nodes, 'safe', conflicts);
}

export type ScopeMode = 'all' | 'none' | 'safe';

/**
 * Aplica um recorte APENAS aos nós do escopo, preservando o resto da seleção.
 *
 * O escopo é o que está visível. Com um filtro ativo, um "All" que marcasse a
 * lista inteira seria a pior armadilha da tela: você filtra para ver os três
 * conflitos, clica em "All" achando que marca três, e marca oitenta — e o
 * que foi marcado sem você ver não cabe mais na tela pra ser conferido.
 *
 * Preservar o de fora é o outro lado disso: trocar o filtro não pode desfazer
 * escolha já feita, senão revisar por partes seria impossível.
 */
export function selectWithin(
  selected: ReadonlySet<string>,
  scope: DiffNode[],
  mode: ScopeMode,
  conflicts: ReadonlySet<string> = new Set()
): Set<string> {
  const next = new Set(selected);
  for (const node of scope) {
    const on = mode === 'all' ? true : mode === 'none' ? false : !conflicts.has(node.id);
    if (on) next.add(node.id);
    else next.delete(node.id);
  }
  return next;
}

export interface SelectionCounts {
  /** Aceitáveis sem perder nada. */
  safe: number;
  /** Precisam de decisão: mudaram dos dois lados. */
  conflicting: number;
}

export function countByRisk(
  nodes: DiffNode[],
  conflicts: ReadonlySet<string>
): SelectionCounts {
  const conflicting = nodes.filter(n => conflicts.has(n.id)).length;
  return { safe: nodes.length - conflicting, conflicting };
}
