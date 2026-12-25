import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { applyEnvironmentChanges, diffEnvironments } from '@/lib/environmentDiff';
import { withoutSessionTokens } from '@/lib/jwt';
import { discardHiddenDifference } from './envMerge';
import { withLocalOnlyValues } from './pulledEnvironments';
import { prettyJsonText } from '@/lib/prettyJson';
import { isLikelySecretValue, maskValueAgainst } from '@/lib/secretScan';

// ─────────────────────────────────────────────────────────────────────────
// "Descartar" da Central de Sincronização: um item daqui volta a ser como
// está no GitHub. Novo aqui → some; apagado aqui → volta; alterado ou movido
// → fica igual ao de lá (conteúdo E lugar). Só a árvore local muda: nada é
// enviado.
//
// E o conteúdo de um item como texto, pra Central mostrar o que é um item
// novo ou apagado (que não tem diff de campo — antes a linha nem abria).
// ─────────────────────────────────────────────────────────────────────────

export type DiscardAction = 'deleted' | 'restored' | 'reverted' | 'none';

interface Location {
  parentId: string | null;
  index: number;
}

function locate(tree: CollectionItem[], id: string, parentId: string | null = null): Location | null {
  for (let i = 0; i < tree.length; i++) {
    const item = tree[i];
    if (item.id === id) return { parentId, index: i };
    const below = item.item ? locate(item.item, id, item.id) : null;
    if (below) return below;
  }
  return null;
}

export function findItem(tree: CollectionItem[], id: string): CollectionItem | undefined {
  for (const item of tree) {
    if (item.id === id) return item;
    const below = item.item ? findItem(item.item, id) : undefined;
    if (below) return below;
  }
  return undefined;
}

function removeIds(tree: CollectionItem[], ids: Set<string>): CollectionItem[] {
  return tree
    .filter(item => !ids.has(item.id))
    .map(item => (item.item ? { ...item, item: removeIds(item.item, ids) } : item));
}

function insertAt(tree: CollectionItem[], parentId: string | null, index: number, node: CollectionItem): CollectionItem[] {
  if (parentId === null) {
    const next = [...tree];
    next.splice(Math.min(Math.max(index, 0), next.length), 0, node);
    return next;
  }
  return tree.map(item => {
    if (item.id === parentId) {
      const children = [...(item.item ?? [])];
      children.splice(Math.min(Math.max(index, 0), children.length), 0, node);
      return { ...item, item: children };
    }
    return item.item ? { ...item, item: insertAt(item.item, parentId, index, node) } : item;
  });
}

function idsOf(node: CollectionItem, out = new Set<string>()): Set<string> {
  out.add(node.id);
  for (const child of node.item ?? []) idsOf(child, out);
  return out;
}

/** Caminho de nomes até o item numa árvore (da collection até ele), ou null. */
export function namePathIn(tree: CollectionItem[], id: string): string[] | null {
  for (const item of tree) {
    if (item.id === id) return [item.name];
    const below = item.item ? namePathIn(item.item, id) : null;
    if (below) return [item.name, ...below];
  }
  return null;
}

/**
 * O item `id` daqui volta a ser o do GitHub. Pasta volta com o que tinha
 * dentro lá — e o que estava dentro dela lá mas foi movido pra outro lugar
 * aqui volta pra dentro dela (senão ficaria duplicado). O que foi CRIADO aqui
 * dentro dela, e o que lá está em outra pasta, continua (ver withoutLosses).
 */
export function discardLocalChange(
  local: CollectionItem[],
  remote: CollectionItem[],
  id: string
): { tree: CollectionItem[]; action: DiscardAction } {
  const result = replaceWithRemote(local, remote, id);
  if (result.action === 'none') return result;
  const created = result.action === 'deleted';
  return { ...result, tree: withoutLosses(result.tree, local, remote, created ? null : id, !created) };
}

function replaceWithRemote(
  local: CollectionItem[],
  remote: CollectionItem[],
  id: string
): { tree: CollectionItem[]; action: DiscardAction } {
  const mine = findItem(local, id);
  const theirs = findItem(remote, id);
  if (!mine && !theirs) return { tree: local, action: 'none' };
  // Só existe aqui: criado aqui, descartar é apagar.
  if (!theirs) return { tree: removeIds(local, new Set([id])), action: 'deleted' };

  const clone = withLocalStars(local)(structuredClone(theirs));
  // Tudo que a versão de lá traz sai de onde estiver aqui (o próprio item, e
  // filhos que aqui foram movidos pra fora dele).
  const base = removeIds(local, idsOf(clone));
  const there = locate(remote, id)!;
  const parentHere = there.parentId === null || !!findItem(base, there.parentId);
  if (parentHere) {
    return { tree: insertAt(base, there.parentId, there.index, clone), action: mine ? 'reverted' : 'restored' };
  }
  // Apagado aqui junto com a pasta onde ficava: as pastas do caminho voltam
  // VAZIAS (só a casca, com nome e configuração de lá) e o item entra nelas.
  // Antes não acontecia nada, e a Central dizia "já está igual ao GitHub".
  // Os outros itens dessas pastas continuam apagados aqui — só este volta.
  if (!mine) {
    let tree = base;
    for (const ancestor of ancestorsIn(remote, id)) {
      if (findItem(tree, ancestor.id)) continue;
      const at = locate(remote, ancestor.id)!;
      tree = insertAt(tree, at.parentId, at.index, { ...structuredClone(ancestor), item: [] });
    }
    return { tree: insertAt(tree, there.parentId, there.index, clone), action: 'restored' };
  }
  // A pasta de lá não existe mais aqui: volta o conteúdo no lugar de agora.
  const here = locate(local, id);
  if (!here) return { tree: local, action: 'none' };
  return { tree: insertAt(base, here.parentId, here.index, clone), action: 'reverted' };
}

/**
 * Descartar uma pasta não pode apagar o que é de outro lugar. Devolve a
 * `tree` o que havia em `local` e se perdeu na troca: o que existe no
 * GitHub vai pro lugar que tem lá (antes sumia daqui, e o push seguinte o
 * apagava de lá); o que foi CRIADO aqui fica no mesmo pai e posição — menos
 * quando é justamente ele que se descarta (`keepCreated` falso).
 *
 * Um nó por vez, do pai pros filhos: assim nada entra repetido.
 */
function withoutLosses(
  tree: CollectionItem[],
  local: CollectionItem[],
  remote: CollectionItem[],
  fallbackId: string | null,
  keepCreated: boolean
): CollectionItem[] {
  let out = tree;
  const usable = (parentId: string | null) => parentId === null || !!findItem(out, parentId);
  const walk = (siblings: CollectionItem[], parentId: string | null) => {
    siblings.forEach((node, index) => {
      const there = locate(remote, node.id);
      if (!findItem(out, node.id) && (there || keepCreated)) {
        const shell = structuredClone(node.item ? { ...node, item: [] } : node);
        const here: Location = { parentId, index };
        const place = [there, here].find(p => p && usable(p.parentId)) ?? { parentId: fallbackId, index: Infinity };
        out = insertAt(out, place.parentId, place.index, shell);
      }
      if (node.item) walk(node.item, node.id);
    });
  };
  walk(local, null);
  return out;
}

/** As pastas acima do item, da collection até o pai direto. */
function ancestorsIn(tree: CollectionItem[], id: string): CollectionItem[] {
  for (const item of tree) {
    if (item.id === id) return [];
    if (!item.item) continue;
    const below = ancestorsIn(item.item, id);
    if (below.length > 0 || item.item.some(child => child.id === id)) return [item, ...below];
  }
  return [];
}

/**
 * A variável (ou o environment inteiro) `label` — "environment › variável",
 * como a Central mostra — volta a ser a do GitHub. Tokens de sessão ficam
 * os daqui: não são do GitHub.
 */
export function discardEnvironmentChange(local: Environment[], remote: Environment[], label: string): Environment[] {
  const theirs = withLocalOnlyValues(withoutSessionTokens(remote), local);
  const node = diffEnvironments(local, theirs).find(n => n.path.join(' › ') === label);
  // A mesma linha pode ser também o nome, ou a entrada desligada, que o diff não vê.
  return discardHiddenDifference(node ? applyEnvironmentChanges(local, theirs, new Set([node.id])) : local, theirs, label);
}

/** Favorito é só desta máquina: o item que volta do GitHub mantém o daqui. */
function withLocalStars(local: CollectionItem[]): (item: CollectionItem) => CollectionItem {
  const mine = new Map<string, CollectionItem>();
  const index = (items: CollectionItem[]) => items.forEach(i => { mine.set(i.id, i); index(i.item ?? []); });
  index(local);
  const withStars = (item: CollectionItem): CollectionItem => {
    const here = mine.get(item.id);
    return {
      ...item,
      ...(here?.starred !== undefined ? { starred: here.starred } : {}),
      ...(here?.starredAfterId !== undefined ? { starredAfterId: here.starredAfterId } : {}),
      ...(item.item ? { item: item.item.map(withStars) } : {}),
    };
  };
  return withStars;
}

/**
 * "Descartar tudo": o workspace daqui fica igual ao do GitHub. O que é só
 * desta máquina continua: favoritos, ordem das collections e dos
 * environments, cor e token de sessão.
 */
export function discardEverything(
  local: { collections: CollectionItem[]; environments: Environment[] },
  remote: { collections: CollectionItem[]; environments: Environment[] }
): { collections: CollectionItem[]; environments: Environment[] } {
  // Na ordem daqui; o que só existe lá vai pro fim.
  const likeHere = <T extends { id: string }>(items: T[], order: { id: string }[]) => {
    const at = new Map(order.map((x, i) => [x.id, i]));
    return [...items].sort((a, b) => (at.get(a.id) ?? order.length) - (at.get(b.id) ?? order.length));
  };
  return {
    collections: likeHere(structuredClone(remote.collections).map(withLocalStars(local.collections)), local.collections),
    environments: likeHere(
      withLocalOnlyValues(withoutSessionTokens(structuredClone(remote.environments)), local.environments),
      local.environments
    ).map(env => ({ ...env, isDirty: false })),
  };
}

// ── Conteúdo como texto ──────────────────────────────────────────────────

/**
 * JSON indentado (uma linha por campo), pra o diff mostrar o campo que
 * mudou e não a linha inteira do payload. O resto vai como está (inclusive
 * JSON com {{variáveis}} fora de aspas, que não parseia).
 */
function prettyBody(body: string): string {
  // prettyJsonText (não JSON.stringify(JSON.parse(...))): esse round-trip
  // arredondava um id grande e trocava 99.90 por 99.9 no texto que a Sync
  // Center mostra antes de descartar — exatamente o que o valor real não fez.
  return prettyJsonText(body);
}

// A doc (aba Docs) no fim do texto do item: uma request nova (ou apagada)
// mostrava tudo menos ela na Central.
const docsBlock = (item: CollectionItem) => (item.description?.trim() ? `\n\nDocs:\n${item.description.trim()}` : '');

function requestText(item: CollectionItem, against?: CollectionItem): string {
  if (item.protocol === 'grpc' && item.grpc) {
    return [`gRPC ${item.grpc.target ?? ''} ${item.grpc.method ?? ''}`.trim(), item.grpc.message ? `\n${item.grpc.message}` : '']
      .filter(Boolean)
      .join('\n') + docsBlock(item);
  }
  const req = item.request;
  const lines = [`${item.method ?? 'GET'} ${req?.url ?? ''}`.trim()];
  const pathParams = (req?.urlexport?.variable ?? []).filter(v => v.enabled !== false && v.key);
  if (pathParams.length) lines.push('', 'Path params:', ...pathParams.map(v => `  ${v.key} = ${v.value ?? ''}`));
  const headers = (req?.headers ?? []).filter(h => h.enabled !== false && h.key);
  // Credencial não aparece inteira (mesma regra do diff de headers).
  const headerText = (h: { key: string; value?: string }) => {
    if (!isLikelySecretValue(h.key, h.value)) return h.value ?? '';
    const others = (against?.request?.headers ?? []).filter(o => o.key === h.key).map(o => o.value ?? '');
    return maskValueAgainst(h.value ?? '', others);
  };
  if (headers.length) lines.push('', 'Headers:', ...headers.map(h => `  ${h.key}: ${headerText(h)}`));
  if (req?.auth?.type && req.auth.type !== 'none') lines.push('', `Auth: ${req.auth.type}`);
  // O payload aparece sempre que existe — inclusive com o tipo "none", que
  // guarda o texto mas não o envia (e isso é dito, pra não confundir).
  if (req?.body?.trim()) {
    const type = req.bodyType ?? 'raw';
    lines.push('', type === 'none' ? 'Body (type "none" — kept, not sent):' : `Body (${type}):`, prettyBody(req.body));
  }
  if (req?.scripts?.preRequest?.trim()) lines.push('', 'Pre-request script:', req.scripts.preRequest);
  if (req?.scripts?.postResponse?.trim()) lines.push('', 'Post-response script:', req.scripts.postResponse);
  return lines.join('\n') + docsBlock(item);
}

function treeLines(items: CollectionItem[], depth: number, out: string[]) {
  for (const child of items) {
    const kind = child.type === 'request' ? `${child.method ?? 'GET'} ` : child.type === 'example' ? 'example · ' : '📁 ';
    out.push(`${'  '.repeat(depth)}${kind}${child.name}`);
    if (child.item?.length && child.type !== 'request') treeLines(child.item, depth + 1, out);
  }
}

/**
 * O item inteiro como texto: a request (método, URL, headers, body, scripts) ou
 * o que há na pasta. `against`: a versão do outro lado, pra um segredo que
 * mudou não ficar com a mesma máscara.
 */
export function itemText(item: CollectionItem, against?: CollectionItem): string {
  if (item.type === 'request') return requestText(item, against);
  if (item.type === 'example') {
    const ex = item.example;
    return [
      `Example: ${ex?.code ?? ''} ${ex?.status ?? ''}`.trim(),
      // A request que o exemplo documenta (com o payload, quando houver).
      item.request?.url ? `\nRequest:\n${requestText(item, against)}` : '',
      ex?.body ? `\nResponse:\n${prettyBody(ex.body)}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  const out: string[] = [];
  treeLines(item.item ?? [], 0, out);
  return (out.length ? out.join('\n') : '(empty folder)') + docsBlock(item);
}
