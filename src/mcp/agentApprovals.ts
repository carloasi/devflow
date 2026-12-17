// ─────────────────────────────────────────────────────────────────────────
// O que um agente só faz com o "sim" do usuário, dado numa janela do DevFlow.
//
// Um texto malicioso (na resposta de uma API, na doc de uma request, numa
// collection vinda do GitHub) pode convencer o agente a mandar credencial pra
// fora. A confirmação não pode ser um argumento da chamada — quem foi
// enganado a preencheria. Por isso ela acontece AQUI, fora do alcance dele:
//
//   • ENDEREÇO: a primeira vez que um agente envia pra um endereço (origem:
//     https://host:porta). Conferido com a URL final, depois do pre-request.
//   • PRODUÇÃO: toda execução num environment com cara de produção. E, pra um
//     cliente com "perguntar antes de executar" (agentControl), toda execução.
//   • SCRIPT: antes de rodar um script que um agente escreveu e que faz mais
//     do que asserções (ver assertionOnlyScript). Um script lê os segredos do
//     environment e consegue devolvê-los codificados, e máscara nenhuma pega
//     todas as codificações.
//
// A lista de endereços NÃO sai da árvore nem do environment: o agente grava
// nos dois, e se aprovaria sozinho.
// ─────────────────────────────────────────────────────────────────────────

import { useSyncExternalStore } from 'react';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { hashText } from '@/lib/contentHash';
import { isAssertionOnlyScript } from './assertionOnlyScript';
import { redactRequestDetails, REDACTED } from './redactSecrets';

// ── O que fica guardado ──

interface Saved {
  /** Endereços que o usuário liberou pra sempre. */
  origins: string[];
  /** Scripts escritos por agente que o usuário ainda não liberou (hash). */
  pendingScripts: string[];
}

const STORAGE_KEY = 'devflow_mcp_approvals';
const MAX_PENDING = 10_000;

function read(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Saved>;
    const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
    return { origins: list(raw.origins), pendingScripts: list(raw.pendingScripts) };
  } catch {
    return { origins: [], pendingScripts: [] };
  }
}

let saved: Saved | null = null;
const current = (): Saved => (saved ??= read());

function update(next: Saved) {
  saved = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Sem storage: vale até fechar o app.
  }
  emit();
}

export function forgetOrigin(origin: string) {
  update({ ...current(), origins: current().origins.filter(o => o !== origin) });
}

/** Identifica a fonte de uma conexão: mesmo cliente e User-Agent — não a
 *  sessão (que muda a cada conexão nova, mesmo do mesmo app). */
function connectionKey(client: string, userAgent?: string): string {
  return `${client}|${userAgent ?? ''}`;
}

/** Fontes já aprovadas NESTA sessão do DevFlow (não sobrevive a fechar o
 *  app — diferente dos endereços liberados "para sempre", que são visíveis
 *  e removíveis em Settings; aqui não tem como desfazer, então fica só até
 *  fechar). */
const approvedConnections = new Set<string>();
/** Uma pergunta de conexão em voo por fonte: enquanto o usuário não
 *  respondeu, clientes MCP tentam de novo (retry do `initialize`, `claude mcp
 *  list`, várias sessões abertas ao mesmo tempo) — sem isto, cada tentativa
 *  abria o próprio cartão, e aprovar o primeiro não fechava os outros. */
const askingConnection = new Map<string, Promise<ApprovalAnswer>>();
/** O id do cartão em aberto de cada fonte — pra anexar o callId de quem
 *  chegou depois (ver approveConnection). */
const askingConnectionPromptId = new Map<string, number>();

/** Só pra testes: relê o storage. */
export function resetApprovals() {
  saved = null;
  queue = [];
  approvedConnections.clear();
  askingConnection.clear();
  askingConnectionPromptId.clear();
  emit();
}

// ── A pergunta ──

export interface ScriptToApprove {
  request: string;
  phase: 'preRequest' | 'postResponse';
  code: string;
}

export type ApprovalAnswer = 'once' | 'always' | 'deny';

export interface ApprovalPrompt {
  id: number;
  client: string;
  tool: string;
  kind: 'origin' | 'scripts' | 'run' | 'connect';
  /** kind 'origin' */
  origin?: string;
  /** Nada no endereço diz que é de teste: a janela avisa que pode ser produção. */
  maybeProduction?: boolean;
  /** kind 'origin' e 'run': a request ou pasta. */
  request?: string;
  /** kind 'run' */
  environment?: string;
  production?: boolean;
  /** kind 'scripts' */
  scripts?: ScriptToApprove[];
  /** kind 'connect': o User-Agent que o cliente mandou. */
  userAgent?: string;
  /** kind 'connect': o mesmo número que vai pro registro de Atividade (ver McpActivityLog). */
  callId?: string;
  /** kind 'connect': outras chamadas da MESMA fonte que chegaram enquanto esta
   *  ainda esperava resposta (ver approveConnection) — a resposta vale pra
   *  todas, não só pra `callId`. */
  extraCallIds?: string[];
}

type Pending = ApprovalPrompt & { answer: (answer: ApprovalAnswer) => void };

let queue: Pending[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
function emit() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const currentPrompt = (): ApprovalPrompt | null => queue[0] ?? null;
export function useApprovalPrompt(): ApprovalPrompt | null {
  return useSyncExternalStore(subscribe, currentPrompt, () => null);
}
const NO_ORIGINS: string[] = [];
export function useApprovedOrigins(): string[] {
  return useSyncExternalStore(subscribe, () => current().origins, () => NO_ORIGINS);
}

export function answerPrompt(id: number, answer: ApprovalAnswer) {
  queue.find(p => p.id === id)?.answer(answer);
}

// Ninguém respondeu: é não. O agente recebe a recusa e pode pedir de novo.
const ANSWER_TIMEOUT_MS = 3 * 60_000;

function ask(prompt: Omit<ApprovalPrompt, 'id'>, signal?: AbortSignal): Promise<ApprovalAnswer> {
  if (signal?.aborted) return Promise.resolve('deny');
  return new Promise(resolve => {
    const id = nextId++;
    const finish = (answer: ApprovalAnswer) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      queue = queue.filter(p => p.id !== id);
      emit();
      resolve(answer);
    };
    const cancel = () => finish('deny');
    const timer = setTimeout(cancel, ANSWER_TIMEOUT_MS);
    signal?.addEventListener('abort', cancel, { once: true });
    queue = [...queue, { ...prompt, id, answer: finish }];
    emit();
  });
}

// ── Endereços ──

export function originOf(url: string): string | null {
  try {
    const { protocol, origin } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? origin : null;
  } catch {
    return null;
  }
}

const TEST_HOST =
  /(^|[^a-z])(tst|tests?|testes?|hml|hom|homolog(acao)?|dev|qa|stg|staging|sandbox|uat|mock|local|localhost)([^a-z]|$)|^(127\.|\[::1\])/i;
export function looksLikeTestAddress(origin: string): boolean {
  try {
    return TEST_HOST.test(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** Origem escrita direto no texto; null quando o host é (ou tem) uma {{variável}}. */
function literalOrigin(url: string | undefined): string | null {
  const start = url?.trim().match(/^https?:[\\/]+[^\\/?#]+/i)?.[0];
  return start && !start.includes('{{') ? originOf(start) : null;
}

const scriptKey = (code: string) => `${hashText(code)}:${code.length}`;
const scriptsOf = (item: CollectionItem): ScriptToApprove[] =>
  (['preRequest', 'postResponse'] as const)
    .map(phase => ({ request: item.name, phase, code: item.request?.scripts?.[phase] ?? '' }))
    .filter(s => s.code.trim() !== '');

function walk(items: CollectionItem[], visit: (item: CollectionItem) => void) {
  for (const item of items) {
    visit(item);
    if (item.item?.length) walk(item.item, visit);
  }
}

// ── Conexões ──

/**
 * Um agente (Claude Code, Codex, Azul EngAI…) chegou no `initialize` do
 * servidor MCP: pergunta antes de aceitar. Quem recusa não chega a ver
 * nenhuma ferramenta — o chamador encerra a sessão (mcp_end_session), e as
 * próximas chamadas dela recebem 404 do Rust.
 */
export function approveConnection(
  who: { client: string; userAgent?: string; callId?: string },
  signal?: AbortSignal
): Promise<ApprovalAnswer> {
  const key = connectionKey(who.client, who.userAgent);
  // Já aprovada antes (nesta sessão do DevFlow): a próxima conexão da MESMA
  // fonte (cliente + User-Agent) não pergunta de novo — só uma sessão nova
  // mesmo, sem relação com a de agora (ver sessionKey, que já troca a cada
  // "initialize").
  if (approvedConnections.has(key)) return Promise.resolve('once');
  // Uma só pergunta por fonte: uma segunda conexão chegando enquanto a
  // primeira ainda está no ar espera a MESMA resposta, em vez de abrir outro
  // cartão igual — mas o callId dela entra no cartão (extraCallIds), pra
  // Activity mostrar que esse "sim" também valeu pra ela.
  const asking = askingConnection.get(key);
  if (asking) {
    const promptId = askingConnectionPromptId.get(key);
    if (promptId !== undefined && who.callId) {
      queue = queue.map(p => (p.id === promptId ? { ...p, extraCallIds: [...(p.extraCallIds ?? []), who.callId!] } : p));
      emit();
    }
    return asking;
  }
  const basePromise = ask({ kind: 'connect', client: who.client, tool: 'connect', userAgent: who.userAgent, callId: who.callId }, signal);
  // ask() grava na queue de forma síncrona antes de devolver a promise.
  const promptId = queue[queue.length - 1]?.id;
  if (promptId !== undefined) askingConnectionPromptId.set(key, promptId);
  const promise = basePromise.then(answer => {
    if (answer !== 'deny') approvedConnections.add(key);
    return answer;
  });
  askingConnection.set(key, promise);
  promise.finally(() => {
    askingConnection.delete(key);
    askingConnectionPromptId.delete(key);
  });
  return promise;
}

// ── Escritas do agente ──

/** Marca como "do agente" o script que ainda não existe em lugar nenhum da árvore. */
function markScripts(codes: string[], tree: CollectionItem[]) {
  const existing = new Set<string>();
  walk(tree, item => scriptsOf(item).forEach(s => existing.add(s.code)));
  const pending = new Set(current().pendingScripts);
  const before = pending.size;
  for (const code of codes) if (code.trim() && !existing.has(code)) pending.add(scriptKey(code));
  if (pending.size !== before) update({ ...current(), pendingScripts: [...pending].slice(-MAX_PENDING) });
}

const MIN_SECRET = 6;
/** Credenciais escritas direto na request (header, auth, OAuth2) — não {{variáveis}}. */
function literalSecrets(item: CollectionItem): string[] {
  const real = item.request;
  if (!real) return [];
  const shown = redactRequestDetails(real);
  const out: string[] = [];
  const add = (value: string | undefined, masked: string | undefined) => {
    if (masked === REDACTED && value && value.length >= MIN_SECRET) out.push(value);
  };
  real.headers?.forEach((h, i) => add(h.value, shown?.headers?.[i]?.value));
  add(real.auth?.token, shown?.auth?.token);
  add(real.auth?.password, shown?.auth?.password);
  add(real.auth?.value, shown?.auth?.value);
  real.auth?.oauth2?.forEach((e, i) => add(e.value, shown?.auth?.oauth2?.[i]?.value));
  return out;
}

function literalOrigins(item: CollectionItem): string[] {
  const oauth = (key: string) => item.request?.auth?.oauth2?.find(e => e.key === key)?.value;
  return [item.request?.url, oauth('accessTokenUrl'), oauth('authUrl')]
    .map(literalOrigin)
    .filter((o): o is string => !!o);
}

/**
 * O agente lê a credencial como "[redacted]" e pode mantê-la ao editar ou
 * copiar a request. Mantê-la E apontar pra outro endereço é recusado: mesmo
 * que o agente não rode, o próximo Send do usuário a entregaria lá.
 */
function refuseSecretToNewHost(node: CollectionItem, tree: CollectionItem[]) {
  walk([node], item => {
    const origins = literalOrigins(item).filter(o => !current().origins.includes(o));
    if (origins.length === 0) return;
    const secrets = literalSecrets(item);
    if (secrets.length === 0) return;
    const known = new Set<string>();
    let carried = false;
    walk(tree, other => {
      if (!literalSecrets(other).some(s => secrets.includes(s))) return;
      carried = true;
      literalOrigins(other).forEach(o => known.add(o));
    });
    const moved = origins.find(o => !known.has(o));
    if (!carried || !moved) return;
    throw new Error(
      `NOT_APPROVED: "${item.name}" keeps a credential saved in DevFlow and would now point to ${moved}. ` +
        'Nothing was changed. Ask the user to change the address in the app, or remove the credential from the request.'
    );
  });
}

interface WritableContext {
  collections: CollectionItem[];
  addCollectionItem: (parentId: string | null, node: CollectionItem) => Promise<void>;
  updateCollectionItem: (id: string, item: CollectionItem) => Promise<void>;
  setRequestScript: (requestId: string, phase: 'preRequest' | 'postResponse', code: string) => Promise<void>;
}

/**
 * O contexto que as ferramentas do MCP recebem: as três portas por onde um
 * script ou uma URL entra na árvore passam por aqui ANTES de gravar.
 */
export function guardWrites<T extends WritableContext>(ctx: T): T {
  const check = (node: CollectionItem) => {
    refuseSecretToNewHost(node, ctx.collections);
    const codes: string[] = [];
    walk([node], item => scriptsOf(item).forEach(s => codes.push(s.code)));
    markScripts(codes, ctx.collections);
  };
  return {
    ...ctx,
    addCollectionItem: async (parentId: string | null, node: CollectionItem) => {
      check(node);
      await ctx.addCollectionItem(parentId, node);
    },
    updateCollectionItem: async (id: string, item: CollectionItem) => {
      check(item);
      await ctx.updateCollectionItem(id, item);
    },
    setRequestScript: async (requestId: string, phase: 'preRequest' | 'postResponse', code: string) => {
      markScripts([code], ctx.collections);
      await ctx.setRequestScript(requestId, phase, code);
    },
  };
}

// ── Execuções do agente ──

export interface RunGuard {
  /** Pergunta antes de executar: em produção sempre; nos outros, se o cliente está em "perguntar". Lança se recusado. */
  approveRun: (run: { name: string; environment?: string; production: boolean }) => Promise<void>;
  /** Pergunta, de uma vez, pelos scripts do agente que estas requests rodariam. Lança se recusado. */
  approveScripts: (items: CollectionItem[]) => Promise<void>;
  /** Libera o endereço desta URL (lança se recusado) e devolve os liberados — os redirects só seguem entre eles. */
  approveUrl: (url: string, request: string) => Promise<string[]>;
}

/** Um por chamada de ferramenta: "só desta vez" (e o "não") valem até ela terminar. */
export function createRunGuard(who: { client: string; tool: string; signal?: AbortSignal; askRun?: boolean }): RunGuard {
  const once = new Set<string>();
  const denied = new Set<string>();
  const allowed = () => [...new Set([...current().origins, ...once])];
  const refused = (what: string) =>
    new Error(`NOT_APPROVED: ${what} Nothing was sent. Tell the user what you need and why; do not try another way around it.`);

  return {
    async approveRun({ name, environment, production }) {
      if (!production && !who.askRun) return;
      const answer = await ask({ kind: 'run', client: who.client, tool: who.tool, request: name, environment, production }, who.signal);
      if (answer === 'deny') throw refused(`the user did not approve, in DevFlow, running "${name}"${environment ? ` on "${environment}"` : ''}.`);
    },
    async approveScripts(items) {
      const pending = new Set(current().pendingScripts);
      const scripts = items.flatMap(scriptsOf).filter(s => pending.has(scriptKey(s.code)) && !isAssertionOnlyScript(s.code));
      if (scripts.length === 0) return;
      const answer = await ask({ kind: 'scripts', client: who.client, tool: who.tool, scripts }, who.signal);
      if (answer === 'deny') {
        throw refused(`the user did not approve, in DevFlow, running ${scripts.length} script(s) written by an agent (${[...new Set(scripts.map(s => `"${s.request}"`))].slice(0, 5).join(', ')}).`);
      }
      // Só os que apareceram na janela: um escrito enquanto ela estava aberta continua pendente.
      const shown = new Set(scripts.map(s => scriptKey(s.code)));
      update({ ...current(), pendingScripts: current().pendingScripts.filter(key => !shown.has(key)) });
    },
    async approveUrl(url, request) {
      const origin = originOf(url);
      // Sem origem legível não há o que conferir: não envia.
      if (!origin) throw new Error(`Invalid URL after resolving the variables ("${request}"): it must start with http:// or https://. Nothing was sent.`);
      if (allowed().includes(origin)) return allowed();
      if (!denied.has(origin)) {
        const answer = await ask({ kind: 'origin', client: who.client, tool: who.tool, origin, request, maybeProduction: !looksLikeTestAddress(origin) }, who.signal);
        if (answer === 'always') update({ ...current(), origins: [...current().origins, origin] });
        else if (answer === 'once') once.add(origin);
        else denied.add(origin);
      }
      if (denied.has(origin)) throw refused(`the user did not approve, in DevFlow, sending "${request}" to ${origin}.`);
      return allowed();
    },
  };
}
