import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { withoutSessionTokens } from '@/lib/jwt';
import { adoptedRemoteBase, nodeHashes, type NodeHashes } from '@/lib/syncBase';
import { adoptedRemoteEnvBase, ENV_BASE_PREFIX, environmentHashes, envVarsPrefix, rebaseEnvironments, type EnvRebaseResult } from './envMerge';
import { alignedBaseUpdate, rebaseCollections, type RebaseResult } from './rebase';
import { pushedChanges, type PushedChange } from './pushPlan';
import { isInSubtree, linkedRoots, movedAcrossCollections, withSubtreeFrom } from './subtreePush';

// ─────────────────────────────────────────────────────────────────────────
// O push, num fluxo só — a parte que DECIDE, sem rede.
//
// Antes eram cinco caminhos (workspace aberto, workspace pelo menu, uma
// collection, um item, um environment), cada um com a sua versão de "lê o
// GitHub → mescla → aplica aqui → grava a base → envia → registra". Quase
// todo bug de sync achado nasceu de um caminho fazer um passo diferente dos
// outros. Aqui a decisão é uma só, por alcance:
//
//   workspace   → tudo (collections e environments);
//   collection  → só ela;
//   item        → a collection de lá com só o item trocado (subtreePush);
//   environment → só ele;
//   items       → os itens e environments marcados na Central, num commit só.
//
// Quem executa (ler o GitHub, aplicar aqui, gravar o commit) é o executor
// (AppLayout.runPush + GitHubSync.commitPush). Função pura: testável.
// ─────────────────────────────────────────────────────────────────────────

export type PushScope =
  | { kind: 'workspace' }
  | { kind: 'collection'; rootId: string }
  | { kind: 'item'; rootId: string; itemId: string }
  | { kind: 'environment'; envId: string }
  // Uma collection inteira: `itemId` igual ao `rootId`.
  | { kind: 'items'; picks: { rootId: string; itemId: string }[]; envIds: string[] };

/**
 * normal → mescla com o GitHub (o que mudou só lá entra; conflito → revisão).
 *          Também o envio logo depois de uma revisão: a base gravada nela já
 *          faz o que foi decidido subir sem perguntar de novo, e o que um
 *          colega enviou com ela aberta entra em vez de ser sobrescrito;
 * force  → "sobrescrever o GitHub com o meu": nada é mesclado.
 */
export type PushMode = 'normal' | 'force';

export interface PushRequest {
  workspace: string;
  scope: PushScope;
  mode: PushMode;
  /** Mensagem do commit escrita pela pessoa (sem ela, a automática). */
  message?: string;
  /**
   * Trava de uma operação já em andamento (lib/sync/syncLock) que dispara
   * este envio — o Aplicar da revisão. Sem ela o envio esbarraria na trava
   * de quem o chamou.
   */
  lockToken?: string | null;
}

/**
 * O envio que parou no limite da hora do GitHub, agendado pra quando ele
 * liberar: `retry` leva a mensagem que a pessoa escreveu; `notice` é só o
 * aviso na tela. (Sem a trava: até lá ela já é de outro.)
 */
export function rateLimitRetry(request: PushRequest, error: { message: string; retryAfterMs: number }, label: string) {
  const { workspace, scope, mode, message } = request;
  const delay = error.retryAfterMs + 5_000;
  const when = new Date(Date.now() + delay).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const scheduled = `"${label}" will be pushed again automatically at ${when}.`;
  return { retry: { workspace, scope, mode, message } satisfies PushRequest, delay, scheduled, notice: `${error.message} ${scheduled}` };
}

export interface PreparePushInput {
  scope: PushScope;
  mode: PushMode;
  local: { collections: CollectionItem[]; environments: Environment[] };
  /** O GitHub de agora, já como árvore (importData). */
  remote: { collections: CollectionItem[]; environments: Environment[] };
  base: NodeHashes | null;
  pendingCollectionIds: ReadonlySet<string>;
}

export interface PushReport {
  /** Mudanças de lá que entraram aqui (itens, campos, variáveis). */
  incoming: number;
  /** Mudou dos dois lados e ficou a versão daqui, sem perguntar. */
  keptMine: string[];
  rebase: RebaseResult | null;
  envResult: EnvRebaseResult | null;
  /** O que é seu e sobe neste envio — a mensagem do commit. */
  changes: PushedChange[];
}

export type PreparedPush =
  | {
      status: 'review';
      /** Itens em conflito dentro do alcance (vazio: a collection sumiu lá). */
      conflicts: string[];
      report: PushReport;
      /** A mescla dos environments vale mesmo com a revisão aberta. */
      environments: Environment[] | null;
    }
  | { status: 'nothing'; message: string }
  | {
      status: 'ready';
      /** O que fica aqui (com o que veio de lá). `null` = sem mudança. */
      localNext: { collections: CollectionItem[] | null; environments: Environment[] | null };
      /** A base do que entrou aqui (já igual ao GitHub), gravada ANTES do commit. */
      baseAdopt: { hashes: NodeHashes; dropKeys: string[] };
      /** O que sobe. */
      send: { collections: CollectionItem[]; environments: Environment[] };
      report: PushReport;
    };

const crossedMessage = (name: string) =>
  `"${name}" was moved to another collection, so both have to go together. Push the whole workspace — nothing was sent.`;

const EMPTY_REPORT: PushReport = { incoming: 0, keptMine: [], rebase: null, envResult: null, changes: [] };

function replaceRoot(tree: CollectionItem[], root: CollectionItem): CollectionItem[] {
  return tree.some(c => c.id === root.id) ? tree.map(c => (c.id === root.id ? root : c)) : [...tree, root];
}

function findById<T extends { id: string }>(list: T[], id: string): T | undefined {
  return list.find(x => x.id === id);
}

function containsItem(root: CollectionItem, id: string): boolean {
  if (root.id === id) return true;
  return (root.item ?? []).some(child => containsItem(child, id));
}

/** O par de lá de um environment daqui: pelo id e, sem ele, pelo nome. */
function remoteEnvOf(env: Environment, remote: Environment[]): Environment | undefined {
  return findById(remote, env.id) ?? remote.find(e => e.name === env.name);
}

function mergeBases(a: { hashes: NodeHashes; dropKeys: string[] }, b: { hashes: NodeHashes; dropKeys: string[] }) {
  return { hashes: { ...a.hashes, ...b.hashes }, dropKeys: [...a.dropKeys, ...b.dropKeys] };
}

const NO_BASE = { hashes: {}, dropKeys: [] as string[] };

export function preparePush(input: PreparePushInput): PreparedPush {
  const { scope, mode, local, remote, base } = input;

  // ── Environment ────────────────────────────────────────────────────────
  if (scope.kind === 'environment') {
    const env = findById(local.environments, scope.envId);
    if (!env) return { status: 'nothing', message: 'This environment no longer exists here — nothing was sent.' };
    if (mode === 'force') {
      return { status: 'ready', localNext: { collections: null, environments: null }, baseAdopt: NO_BASE, send: { collections: [], environments: [env] }, report: EMPTY_REPORT };
    }
    const remoteEnv = remoteEnvOf(env, remote.environments);
    const envResult = rebaseEnvironments([env], remoteEnv ? [remoteEnv] : [], base);
    const merged = findById(envResult.merged, env.id) ?? env;
    const changed = envResult.incoming > 0;
    return {
      status: 'ready',
      localNext: { collections: null, environments: changed ? local.environments.map(e => (e.id === env.id ? merged : e)) : null },
      baseAdopt: changed ? adoptedRemoteEnvBase([merged], remoteEnv ? [remoteEnv] : [], base) : NO_BASE,
      send: { collections: [], environments: [merged] },
      report: {
        incoming: envResult.incoming,
        keptMine: envResult.keptMineNames,
        rebase: null,
        envResult,
        changes: pushedChanges([], [...envResult.outgoingNames, ...envResult.keptMineNames], envResult.values),
      },
    };
  }

  // ── Force: o daqui, sem mesclar ───────────────────────────────────────
  // Os marcados sempre mesclam: "sobrescrever" é por collection ou workspace.
  if (mode === 'force' && scope.kind !== 'items') {
    if (scope.kind === 'workspace') {
      return { status: 'ready', localNext: { collections: null, environments: null }, baseAdopt: NO_BASE, send: { collections: local.collections, environments: local.environments }, report: EMPTY_REPORT };
    }
    const localRoot = findById(local.collections, scope.rootId);
    if (!localRoot) return { status: 'nothing', message: 'This collection no longer exists here — nothing was sent.' };
    const crossed = movedAcrossCollections(local.collections, remote.collections, scope.kind === 'item' ? scope.itemId : scope.rootId);
    if (crossed) return { status: 'nothing', message: crossedMessage(crossed) };
    const remoteRoot = findById(remote.collections, scope.rootId);
    const sent = scope.kind === 'item' && remoteRoot ? withSubtreeFrom(remoteRoot, localRoot, scope.itemId) : localRoot;
    if (!sent) return { status: 'nothing', message: 'This item no longer exists here — nothing was sent.' };
    return { status: 'ready', localNext: { collections: null, environments: null }, baseAdopt: NO_BASE, send: { collections: [sent], environments: [] }, report: EMPTY_REPORT };
  }

  // ── Collections (mescla) ─────
  const rebase = rebaseCollections(local.collections, remote.collections, base, input.pendingCollectionIds);
  // Com os ids daqui: casada só pelo nome, a collection de lá parecia outra.
  const remoteCollections = rebase.remote;
  // Os environments só entram no push do workspace inteiro, ou os marcados.
  const envs =
    scope.kind === 'workspace'
      ? { mine: local.environments, theirs: remote.environments }
      : scope.kind === 'items' && scope.envIds.length > 0
        ? (() => {
            const mine = local.environments.filter(e => scope.envIds.includes(e.id));
            return { mine, theirs: mine.map(e => remoteEnvOf(e, remote.environments)).filter(e => !!e) };
          })()
        : null;
  if (scope.kind === 'items' && envs && envs.mine.length < scope.envIds.length) {
    return { status: 'nothing', message: 'A selected environment no longer exists here — nothing was sent.' };
  }
  const envResult = envs ? rebaseEnvironments(envs.mine, envs.theirs, base) : null;
  const envChanged = !!envResult && envResult.incoming > 0;
  const envAdopt = envChanged ? adoptedRemoteEnvBase(envResult!.merged, envs!.theirs, base) : NO_BASE;

  // O que sobe: de cada collection, ela inteira ou só estes itens.
  const targets =
    scope.kind === 'workspace'
      ? []
      : scope.kind === 'items'
        ? scope.picks
        : [{ rootId: scope.rootId, itemId: scope.kind === 'item' ? scope.itemId : scope.rootId }];

  const inScope = (nodeId: string): boolean => {
    if (scope.kind === 'workspace') return true;
    const node = rebase.nodes.find(n => n.id === nodeId);
    if (!node) return false;
    return targets.some(t => (t.itemId === t.rootId && node.rootId === t.rootId) || isInSubtree(node, t.itemId));
  };
  const conflicts = rebase.conflicts.filter(inScope);
  const report: PushReport = {
    incoming: rebase.incoming + rebase.fieldMerged + (envResult?.incoming ?? 0),
    keptMine: [...rebase.keptMineNames, ...(envResult?.keptMineNames ?? [])],
    rebase,
    envResult,
    changes: pushedChanges(
      rebase.outgoingDetails.filter(d => inScope(d.id)),
      [...(envResult?.outgoingNames ?? []), ...(envResult?.keptMineNames ?? [])],
      envResult?.values
    ),
  };
  if (conflicts.length > 0) {
    return { status: 'review', conflicts, report, environments: envChanged ? envResult!.merged : null };
  }

  const mergedTree = rebase.merged;
  const collectionsChanged = rebase.incoming + rebase.fieldMerged > 0;

  if (scope.kind === 'workspace') {
    const environments = envResult?.merged ?? local.environments;
    return {
      status: 'ready',
      localNext: { collections: collectionsChanged ? mergedTree : null, environments: envChanged ? environments : null },
      baseAdopt: mergeBases(collectionsChanged ? alignedBaseUpdate(adoptedRemoteBase(mergedTree, remoteCollections, rebase.base), rebase.links, base) : NO_BASE, envAdopt),
      send: { collections: mergedTree, environments },
      report,
    };
  }

  // Movido AQUI pra outra collection (o que o colega moveu já está na mescla).
  for (const { itemId } of targets) {
    const crossed = movedAcrossCollections(mergedTree, remoteCollections, itemId);
    if (crossed) return { status: 'nothing', message: crossedMessage(crossed) };
  }

  // Só as collections do alcance mudam aqui — e as ligadas a elas por algo
  // que o colega moveu de uma pra outra (senão o item ficaria aqui nas duas).
  const linked = new Set<string>();
  const send: CollectionItem[] = [];
  for (const rootId of new Set(targets.map(t => t.rootId))) {
    const localRoot = findById(local.collections, rootId);
    const mergedRoot = findById(mergedTree, rootId);
    const remoteRoot = findById(remoteCollections, rootId);
    if (!localRoot) return { status: 'nothing', message: 'This collection no longer exists here — nothing was sent.' };
    // Apagada lá e intocada aqui: a mescla a tirou — é decisão pra revisão,
    // não pra um envio que a recriaria.
    if (!mergedRoot) return { status: 'review', conflicts: [], report, environments: null };
    const picked = targets.filter(t => t.rootId === rootId).map(t => t.itemId);
    if (!picked.every(id => containsItem(mergedRoot, id))) {
      return { status: 'nothing', message: 'This item no longer exists here — nothing was sent.' };
    }

    if (collectionsChanged && JSON.stringify(mergedRoot) !== JSON.stringify(localRoot)) {
      linkedRoots(local.collections, mergedTree, rootId).forEach(id => linked.add(id));
    }
    // Marcados numa collection que o GitHub ainda não tem: ela sobe só com
    // eles. (O envio de um item só a leva inteira, como sempre.)
    const from = remoteRoot ?? (scope.kind === 'items' ? { ...mergedRoot, item: [] } : null);
    send.push(
      !from || picked.includes(rootId)
        ? mergedRoot
        : inTreeOrder(mergedRoot, picked).reduce((tree, id) => withSubtreeFrom(tree, mergedRoot, id) ?? tree, from)
    );
  }
  const inLinked = (c: CollectionItem) => linked.has(c.id);
  const mergedLinked = mergedTree.filter(inLinked);
  const nextLocal = mergedLinked.reduce(
    replaceRoot,
    local.collections.filter(c => !inLinked(c) || mergedLinked.some(m => m.id === c.id))
  );
  return {
    status: 'ready',
    localNext: {
      collections: linked.size > 0 ? nextLocal : null,
      environments: envChanged ? local.environments.map(e => findById(envResult!.merged, e.id) ?? e) : null,
    },
    baseAdopt: mergeBases(
      linked.size > 0 ? alignedBaseUpdate(adoptedRemoteBase(mergedLinked, remoteCollections.filter(inLinked), rebase.base), rebase.links, base) : NO_BASE,
      envAdopt
    ),
    send: { collections: send, environments: envResult?.merged ?? [] },
    // Só o que entrou aqui: o resto do que mudou lá continua a receber.
    report: { ...report, incoming: countIn([...local.collections, ...mergedTree].filter(inLinked), rebase.incomingDetails) + (envResult?.incoming ?? 0) },
  };
}

/** Quantos destes itens estão (ou estavam) nestas collections. */
function countIn(roots: CollectionItem[], details: { id: string }[]): number {
  return new Set(details.map(d => d.id).filter(id => roots.some(root => containsItem(root, id)))).size;
}

/** Os ids na ordem em que aparecem na árvore: cada um entra no lugar certo entre os outros. */
function inTreeOrder(root: CollectionItem, ids: string[]): string[] {
  const out: string[] = [];
  const walk = (node: CollectionItem) => {
    if (ids.includes(node.id)) out.push(node.id);
    node.item?.forEach(walk);
  };
  walk(root);
  return out;
}

/**
 * O que gravar na base depois de um push que DEU CERTO (o GitHub agora tem
 * `sent`). `local` = a árvore daqui que foi enviada (localNext, ou a de
 * antes se nada mudou). Os mesmos argumentos de recordSyncBase.
 */
export function baseAfterPush(input: {
  scope: PushScope;
  local: { collections: CollectionItem[]; environments: Environment[] };
  sent: { collections: CollectionItem[]; environments: Environment[] };
  base: NodeHashes | null;
  /** A mescla que montou este envio (o relatório do preparePush). */
  rebase?: RebaseResult | null;
  /** Arquivos apagados aqui que a pessoa manteve no GitHub. */
  keptStale?: boolean;
}): { hashes: NodeHashes; replacePrefixes: string[]; replaceRoots: 'all' | string[]; dropKeys: string[] } {
  const { scope, sent } = input;
  const envs = withoutSessionTokens(sent.environments);
  const adoptedFrom = (roots: CollectionItem[]) =>
    alignedBaseUpdate(
      adoptedRemoteBase(input.local.collections.filter(c => roots.some(r => r.id === c.id)), roots, input.rebase?.base ?? input.base),
      input.rebase?.links ?? {},
      input.base
    );
  switch (scope.kind) {
    case 'workspace':
      // O push leva o workspace inteiro: o que subiu SUBSTITUI a base. Com
      // arquivos mantidos lá (keptStale), só a base do que subiu é trocada —
      // a do que ficou lá não pode sair (o pull o leria como "novo lá").
      return {
        hashes: { ...nodeHashes(sent.collections), ...environmentHashes(envs) },
        replacePrefixes: input.keptStale ? [] : [ENV_BASE_PREFIX],
        replaceRoots: input.keptStale ? sent.collections.map(c => c.id) : 'all',
        dropKeys: [],
      };
    case 'collection':
      return { hashes: nodeHashes(sent.collections), replacePrefixes: [], replaceRoots: sent.collections.map(c => c.id), dropKeys: [] };
    case 'items': {
      const whole = new Set(scope.picks.filter(p => p.itemId === p.rootId).map(p => p.rootId));
      const all = sent.collections.filter(c => whole.has(c.id));
      const partial = sent.collections.filter(c => !whole.has(c.id));
      const adopted = adoptedFrom(partial);
      return {
        hashes: { ...adopted.hashes, ...nodeHashes(all), ...environmentHashes(envs) },
        replacePrefixes: envs.map(e => envVarsPrefix(e.id)),
        replaceRoots: all.map(c => c.id),
        dropKeys: adopted.dropKeys,
      };
    }
    case 'item': {
      // Vira base só o que ficou igual dos dois lados: um conflito FORA do
      // item (ignorado por este envio) não pode passar por sincronizado.
      const adopted = adoptedFrom(sent.collections);
      return { hashes: adopted.hashes, replacePrefixes: [], replaceRoots: [], dropKeys: adopted.dropKeys };
    }
    case 'environment':
      return { hashes: environmentHashes(envs), replacePrefixes: envs.map(e => envVarsPrefix(e.id)), replaceRoots: [], dropKeys: [] };
  }
}
