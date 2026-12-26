// ─────────────────────────────────────────────────────────────────────────
// Controle sobre o agente: permissões e o diário do que ele mudou.
//
// Permissões: "editar a árvore" e "executar requests" (o que chama API de
// verdade) podem ser desligadas no painel. Hoje isso dependia do cliente — o
// Claude Code pergunta, outros agentes não.
//
// Diário: cada ferramenta que grava na árvore guarda a árvore de antes e a de
// depois (referências imutáveis do estado do React, sem cópia). "Desfazer"
// volta cada item que ela mexeu para como estava antes — usando o mesmo
// descarte por item do Sync Center — e pula o item que alguém mudou DEPOIS
// (desfazer ali apagaria a mudança de outra pessoa).
// ─────────────────────────────────────────────────────────────────────────

import type { CollectionItem } from '@/app/types/CollectionItem';
import { discardLocalChange } from '@/lib/sync/discardChange';
import { THEME_WRITE_TOOLS } from './themeTools';
import { TREE_WRITE_TOOLS } from './writeQueue';

// ── Permissões ──

export const RUN_TOOLS = new Set(['run_request', 'run_collection', 'run_load_test', 'get_oauth2_token']);

export type ToolCategory = 'read' | 'edit' | 'run';

export function toolCategory(name: string): ToolCategory {
  if (TREE_WRITE_TOOLS.has(name) || THEME_WRITE_TOOLS.has(name)) return 'edit';
  if (RUN_TOOLS.has(name)) return 'run';
  return 'read';
}

export interface AgentPermissions {
  edit: boolean;
  run: boolean;
  /** Pergunta no DevFlow antes de cada execução. */
  askRun?: boolean;
  /** Pergunta antes de aceitar a conexão (o "initialize"). Desligado = entra direto. Ligado se ausente. */
  askConnect?: boolean;
  /** Troca dado pessoal das respostas por "•••(email 1)" (ver personalData). Ligado se ausente. */
  hidePersonal?: boolean;
}

/**
 * O Azul EngAI tem as dele: é um modelo mais fraco, que já repetiu chamadas em
 * laço, e não pergunta antes de agir como o Claude Code. Quem é quem vem do
 * token: o DevFlow dá ao Azul EngAI um só dele (azul_token, no Rust).
 */
export interface ClientPermissions {
  others: AgentPermissions;
  azul: AgentPermissions;
}

const PERMISSIONS_KEY = 'devflow_mcp_permissions';
export const DEFAULT_PERMISSIONS: ClientPermissions = {
  others: { edit: true, run: true, askRun: false, askConnect: true, hidePersonal: true },
  azul: { edit: true, run: true, askRun: true, askConnect: true, hidePersonal: true },
};

export function loadPermissions(): ClientPermissions {
  try {
    // Formato antigo: um {edit, run} só, que valia pra todos — o que estava desligado continua.
    const parsed = JSON.parse(localStorage.getItem(PERMISSIONS_KEY) ?? '{}') as Partial<AgentPermissions & ClientPermissions>;
    const read = (value: Partial<AgentPermissions> | undefined, askRun: boolean): AgentPermissions => ({
      edit: (value ?? parsed).edit !== false,
      run: (value ?? parsed).run !== false,
      askRun: typeof value?.askRun === 'boolean' ? value.askRun : askRun,
      askConnect: value?.askConnect !== false,
      hidePersonal: value?.hidePersonal !== false,
    });
    return { others: read(parsed.others, false), azul: read(parsed.azul, true) };
  } catch {
    return DEFAULT_PERMISSIONS;
  }
}

export function savePermissions(value: ClientPermissions) {
  try {
    localStorage.setItem(PERMISSIONS_KEY, JSON.stringify(value));
  } catch {
    // Sem storage: vale até fechar o app.
  }
}

/** Mensagem do erro NOT_ALLOWED, ou null se a ferramenta pode rodar. */
export function permissionDenial(name: string, permissions: AgentPermissions, args?: Record<string, unknown>): string | null {
  const category = toolCategory(name);
  // O dryRun da receita só mostra o plano, não grava: com a edição desligada, é o que
  // o agente precisa pra mostrar ao usuário antes de pedir a liberação.
  const simulation = name === 'create_flow_from_recipe' && args?.dryRun === true;
  if (category === 'edit' && !permissions.edit && !simulation) {
    return `"${name}" changes ${THEME_WRITE_TOOLS.has(name) ? 'the DevFlow themes' : 'the DevFlow tree'}, and the user turned off "Edit the tree" for agents in DevFlow → Settings → Claude Code (MCP). Ask the user to allow it, or only read and suggest the change.`;
  }
  if (category === 'run' && !permissions.run) {
    return `"${name}" sends real requests, and the user turned off "Run requests" for agents in DevFlow → Settings → Claude Code (MCP). Ask the user to allow it, or create/validate without running.`;
  }
  return null;
}

// ── Diário ──

export interface JournalEntry {
  callId: string;
  tool: string;
  client: string;
  at: number;
  before: CollectionItem[];
  after: CollectionItem[];
  /** Ids que a ferramenta criou, mudou, moveu ou apagou. */
  affected: string[];
  undone?: boolean;
}

export const MAX_JOURNAL = 30;

/** Assinatura de cada nó: conteúdo próprio (sem filhos), pai e ordem dos filhos. */
function signatures(tree: CollectionItem[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (items: CollectionItem[], parentId: string) => {
    for (const item of items) {
      if (!item?.id) continue;
      const own = { ...item } as Partial<CollectionItem>;
      delete own.item;
      delete own.starred;
      delete own.starredAfterId;
      out.set(item.id, JSON.stringify([own, parentId, (item.item ?? []).map(c => c.id)]));
      if (item.item?.length) walk(item.item, item.id);
    }
  };
  walk(tree, '');
  return out;
}

export function affectedIds(before: CollectionItem[], after: CollectionItem[]): string[] {
  const a = signatures(before);
  const b = signatures(after);
  const ids = new Set([...a.keys(), ...b.keys()]);
  return [...ids].filter(id => a.get(id) !== b.get(id));
}

export interface UndoResult {
  tree: CollectionItem[];
  reverted: string[];
  /** Mudados por outra pessoa/ferramenta depois desta: ficaram como estão. */
  skipped: string[];
}

function findNode(tree: CollectionItem[], id: string): CollectionItem | undefined {
  for (const item of tree) {
    if (item.id === id) return item;
    const inside = item.item?.length ? findNode(item.item, id) : undefined;
    if (inside) return inside;
  }
  return undefined;
}

function descendantIds(node: CollectionItem | undefined): string[] {
  const out: string[] = [];
  const walk = (items: CollectionItem[] | undefined) => {
    for (const item of items ?? []) {
      out.push(item.id);
      walk(item.item);
    }
  };
  walk(node?.item);
  return out;
}

/** Nível de `id` na árvore (raiz = 0), ou -1 se não está nela. */
function depthOf(tree: CollectionItem[], id: string, depth = 0): number {
  for (const item of tree) {
    if (item.id === id) return depth;
    const inside = item.item?.length ? depthOf(item.item, id, depth + 1) : -1;
    if (inside !== -1) return inside;
  }
  return -1;
}

/** Volta os itens da entrada para como estavam antes dela, sobre a árvore atual. */
export function undoEntry(current: CollectionItem[], entry: JournalEntry): UndoResult {
  const now = signatures(current);
  const afterSig = signatures(entry.after);
  const beforeSig = signatures(entry.before);
  let tree = current;
  const reverted: string[] = [];
  const skipped: string[] = [];
  const isFolder = (id: string) => (findNode(entry.after, id) ?? findNode(entry.before, id))?.type === 'folder';
  // Requests primeiro; pastas depois, das mais fundas pras de cima — pelo
  // nível (não pela quantidade de descendentes: uma pasta movida pode ter
  // poucos descendentes e ainda assim precisar sair antes dos dois pais,
  // senão o pai que a recebeu é visto com "algo mudou dentro" e pulado à
  // toa). Nível maior entre antes e depois: uma pasta movida pra mais raso
  // ainda sai antes de onde ela estava.
  const depth = (id: string) => Math.max(depthOf(entry.before, id), depthOf(entry.after, id));
  const ordered = [
    ...entry.affected.filter(id => !isFolder(id)),
    ...entry.affected.filter(isFolder).sort((a, b) => depth(b) - depth(a)),
  ];
  for (const id of ordered) {
    if (now.get(id) !== afterSig.get(id)) {
      skipped.push(id);
      continue;
    }
    if (isFolder(id)) {
      // Restaurar a pasta traz os filhos da versão de antes: só se, AGORA,
      // tudo dentro dela já está como antes (ou é algo que esta chamada criou).
      const here = findNode(tree, id);
      const sigNow = signatures(tree);
      const changedInside = descendantIds(here).some(
        child => beforeSig.has(child) ? sigNow.get(child) !== beforeSig.get(child) : !afterSig.has(child)
      );
      if (changedInside) {
        skipped.push(id);
        continue;
      }
    }
    try {
      const result = discardLocalChange(tree, entry.before, id);
      if (result.action !== 'none') {
        tree = result.tree;
        reverted.push(id);
      }
    } catch {
      skipped.push(id);
    }
  }
  return { tree, reverted, skipped };
}

/** Ids mexidos pelo agente que ainda não foram desfeitos (pro selo "IA" na árvore). */
export function touchedIds(journal: JournalEntry[]): Set<string> {
  const ids = new Set<string>();
  for (const entry of journal) if (!entry.undone) entry.affected.forEach(id => ids.add(id));
  return ids;
}
