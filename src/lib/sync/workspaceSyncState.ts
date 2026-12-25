import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { diffEnvironments } from '@/lib/environmentDiff';
import { withoutSessionTokens } from '@/lib/jwt';
import { compareWorkspaces } from '@/lib/remoteComparison';
import { matchesSyncBase, type NodeHashes } from '@/lib/syncBase';
import { ENV_BASE_PREFIX, environmentHashes, envVarsPrefix, hiddenDifferences, rebaseEnvironments } from './envMerge';
import { ROOT_FIELD } from './fieldMerge';
import { rebaseCollections } from './rebase';

// ─────────────────────────────────────────────────────────────────────────
// As decisões do estado de sync de um workspace que antes moravam dentro do
// AppLayout e do GitHubSync, sem teste: Desfazer, Descartar, apagar e
// renomear a pasta no GitHub. Funções puras — quem chama aplica o resultado
// (grava, marca pendência, mostra o aviso).
// ─────────────────────────────────────────────────────────────────────────

/** Por quanto tempo o Desfazer de um pull vale. */
export const UNDO_WINDOW_MS = 10 * 60_000;

export interface UndoSnapshotInfo {
  workspace: string;
  /** Quando o snapshot foi tirado. */
  at: number;
}

export type UndoDecision =
  /** Sem snapshot e nada a dizer. */
  | { kind: 'nothing' }
  /** Um push depois do pull anulou o Desfazer. */
  | { kind: 'voided' }
  /** Passou do prazo, ou o workspace aberto é outro. */
  | { kind: 'expired' }
  /** Houve edição depois do pull: perguntar antes (ela seria descartada). */
  | { kind: 'confirmEdits' }
  | { kind: 'run' };

/**
 * O que o Desfazer de um pull deve fazer agora. `lastLocalEdit`: a última
 * edição local de verdade; `force`: a pessoa já confirmou descartar as
 * edições feitas depois do pull.
 */
export function undoDecision(input: {
  snapshot: UndoSnapshotInfo | null;
  voidedByPush: boolean;
  now: number;
  currentWorkspace: string;
  lastLocalEdit: number;
  force: boolean;
}): UndoDecision {
  const { snapshot } = input;
  if (!snapshot) return input.voidedByPush ? { kind: 'voided' } : { kind: 'nothing' };
  if (input.now - snapshot.at > UNDO_WINDOW_MS || snapshot.workspace !== input.currentWorkspace) return { kind: 'expired' };
  if (!input.force && input.lastLocalEdit > snapshot.at) return { kind: 'confirmEdits' };
  return { kind: 'run' };
}

/**
 * Um push que deu certo anula o Desfazer do pull DESTE workspace: voltar ao
 * de antes do pull deixaria a base de antes, com o GitHub já tendo o que
 * veio e o que subiu — o sync seguinte traria tudo de volta.
 */
export function pushVoidsUndo(snapshot: UndoSnapshotInfo | null, pushedWorkspace: string): boolean {
  return !!snapshot && snapshot.workspace === pushedWorkspace;
}

/**
 * Esquecer a base mantendo o daqui (a pasta no GitHub foi apagada, ou o
 * renomear não a moveu): os ids a marcar como "para enviar", pro próximo
 * push recriar o workspace inteiro lá.
 */
export function pendingIdsToKeepLocal(
  collections: unknown,
  environments: unknown
): { collectionIds: string[]; environmentIds: string[] } {
  const idsOf = (list: unknown) =>
    (Array.isArray(list) ? (list as { id?: unknown }[]) : [])
      .map(x => x?.id)
      .filter((id): id is string => typeof id === 'string' && id !== '');
  return { collectionIds: idsOf(collections), environmentIds: idsOf(environments) };
}

/**
 * Voltou a um repositório/branch em que já tinha sincronizado: o que daqui
 * difere da base DELE (enviado só pro outro) espera push. A pendência tinha
 * sido zerada no envio pro outro. `deleted`: algo que a base tem não existe
 * mais aqui.
 */
export function pendingSinceBase(
  base: NodeHashes,
  collections: CollectionItem[],
  environments: Environment[]
): { collectionIds: string[]; environmentIds: string[]; deleted: boolean } {
  const baseKeys = Object.keys(base);
  const envMatches = (env: Environment) => {
    const mine = environmentHashes(withoutSessionTokens([env]));
    const prefix = envVarsPrefix(env.id);
    return (
      Object.entries(mine).every(([key, value]) => base[key] === value) &&
      baseKeys.every(key => !key.startsWith(prefix) || key in mine)
    );
  };
  const roots = new Set(collections.map(c => c.id));
  const envIds = new Set(environments.map(e => `${ENV_BASE_PREFIX}${e.id}`));
  return {
    collectionIds: collections.filter(c => c.id && !matchesSyncBase(base, c)).map(c => c.id),
    environmentIds: environments.filter(e => e.id && !envMatches(e)).map(e => e.id),
    // O environment em si é a chave que vale '1' (environmentHashes).
    deleted: baseKeys.some(key =>
      key.endsWith(`#${ROOT_FIELD}`) ? !roots.has(base[key]) : key.startsWith(ENV_BASE_PREFIX) && base[key] === '1' && !envIds.has(key)
    ),
  };
}

/**
 * Apagada a pasta de um workspace no GitHub: os arquivos dele que saem do
 * registro de sincronizados (null = não existe mais lá). `remotePath` sem a
 * barra final; a barra no prefixo evita pegar "W2" ao apagar "W".
 */
export function syncedPathsToForget(synced: Record<string, string>, remotePath: string): Record<string, null> {
  const prefix = `${remotePath.replace(/\/+$/, '')}/`;
  const out: Record<string, null> = {};
  for (const path of Object.keys(synced)) if (path.startsWith(prefix)) out[path] = null;
  return out;
}

/**
 * A base da última sincronização fala DESTE GitHub? Com a pasta vazia lá (repositório novo, ou apagada por
 * alguém) ou num repositório/branch em que ele nunca foi sincronizado
 * (`synced`: os arquivos dele registrados neste), tudo o que falta lá
 * parecia "apagado no GitHub" — e a mescla apagava daqui.
 */
export function baseIsFromRemote(
  remote: { collectionPaths: string[]; envPaths: string[] },
  synced: Record<string, string>
): boolean {
  return remote.collectionPaths.length + remote.envPaths.length > 0 && Object.keys(synced).length > 0;
}

/**
 * A pasta deste workspace sumiu do GitHub: foi renomeada por alguém? Renomear
 * leva os mesmos arquivos (mesmo sha), então é a pasta com mais arquivos
 * iguais aos sincronizados aqui. `null` = nenhuma (apagada de verdade).
 * shortcut: não acha se todos os arquivos mudaram depois de renomeados; comparar os ids das collections se acontecer.
 */
export function renamedWorkspaceFolder(
  files: { path: string; sha?: string }[],
  synced: Record<string, string>,
  root: string,
  workspaceName: string
): string | null {
  const known = new Set(Object.values(synced));
  const matches = new Map<string, number>();
  for (const { path, sha } of files) {
    const folder = path.startsWith(`${root}/`) ? path.slice(root.length + 1).split('/')[0] : '';
    if (folder && folder !== workspaceName && sha && known.has(sha)) matches.set(folder, (matches.get(folder) ?? 0) + 1);
  }
  return [...matches].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export type RemoteRenameOutcome = 'renamed' | 'nothing' | 'failed';

/**
 * Por que a pasta no GitHub não foi renomeada — `null` = foi (ou não havia o
 * que mover). Com motivo, o nome novo esquece a base (pendingIdsToKeepLocal)
 * e a pessoa é avisada.
 */
export function remoteRenameFailure(outcome: RemoteRenameOutcome | undefined, error?: unknown, busy = 'Another sync was running.'): string | null {
  if (error !== undefined) return error instanceof Error ? error.message : String(error);
  if (outcome === 'failed') return busy;
  return null;
}

export type PendingChange = 'mark' | 'clear' | 'keep';

/**
 * Depois de Descartar um item: a collection dele ainda tem algo a enviar?
 * `mark` = sim; `clear` = ficou igual ao GitHub (ou sumiu dos dois lados);
 * `keep` = não dá pra dizer (só existe de um lado), a pendência fica.
 */
export function pendingAfterDiscard(
  tree: CollectionItem[],
  remoteTree: CollectionItem[],
  rootId: string | undefined
): PendingChange {
  if (!rootId) return 'keep';
  const mine = tree.find(c => c.id === rootId);
  const theirs = remoteTree.find(c => c.id === rootId);
  if (mine && theirs) {
    const still = compareWorkspaces([mine], [theirs]);
    return still.modified.length + still.onlyLocal.length > 0 ? 'mark' : 'clear';
  }
  if (!mine && !theirs) return 'clear';
  return 'keep';
}

/**
 * Depois de Descartar um item: o GitHub ainda tem, nesta collection, algo a
 * receber ou em conflito? Com isso, o arquivo dela NÃO conta como visto — o
 * "mudou no GitHub" sumia, e a revisão usava a versão do colega como base e
 * ficava com a daqui sem perguntar.
 */
export function collectionStillIncoming(
  tree: CollectionItem[],
  remoteTree: CollectionItem[],
  base: NodeHashes | null,
  pending: ReadonlySet<string>,
  rootId: string
): boolean {
  const result = rebaseCollections(tree, remoteTree, base, pending);
  if (result.incoming + result.fieldMerged + result.conflicts.length === 0) return false;
  const inRoot = new Set<string>();
  const collect = (item: CollectionItem) => {
    inRoot.add(item.id);
    item.item?.forEach(collect);
  };
  [...tree, ...remoteTree].filter(root => root.id === rootId).forEach(collect);
  return [...result.incomingDetails.map(d => d.id), ...result.conflicts].some(id => inRoot.has(id));
}

/**
 * O mesmo pros environments, na forma do que marcar como visto: nada mais a
 * receber em nenhum = todos (é o que esquece também o arquivo que o colega
 * apagou lá); senão só o `name` (daqui), se nele não sobrou nada.
 */
export function environmentsSeenAfterDiscard(
  local: Environment[],
  remote: Environment[],
  base: NodeHashes | null,
  name: string
): 'environments' | { rootIds: string[] } | null {
  const { incomingNames, keptMineNames } = rebaseEnvironments(local, remote, base);
  const waiting = [...incomingNames, ...keptMineNames];
  if (waiting.length === 0) return 'environments';
  // Pelo id: renomeado aqui, o nome de lá é outro.
  const mine = local.find(e => e.name === name);
  const theirs = remote.find(e => e.id === mine?.id) ?? remote.find(e => e.name === name);
  if (!theirs || waiting.some(label => label === name || label.startsWith(`${name} › `))) return null;
  return { rootIds: [theirs.id] };
}

/**
 * O mesmo pra um environment descartado: ainda difere do GitHub? Tokens de
 * sessão não contam (não sobem, lib/jwt).
 */
export function envPendingAfterDiscard(env: Environment, theirs: Environment | undefined): 'mark' | 'clear' {
  if (!theirs) return 'mark';
  const differs = diffEnvironments(withoutSessionTokens([env]), withoutSessionTokens([theirs])).length + hiddenDifferences([env], [theirs]).length > 0;
  return differs ? 'mark' : 'clear';
}
