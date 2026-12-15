// ─────────────────────────────────────────────────────────────────────────
// Clientes do MCP mantidos em dia sozinhos.
//
// Cada troca de porta ou de token quebrava os clientes já configurados, e só
// dava pra descobrir quando o agente não achava as ferramentas. Agora, quando
// o usuário conecta um cliente pelo botão (Claude Code ou Azul EngAI), o
// DevFlow lembra disso e, sempre que o servidor sobe com outra porta ou outro
// token, regrava a configuração daquele cliente. A conversa que já estava
// aberta ainda precisa ser trocada por uma nova — mas ninguém precisa mais
// copiar comando nem token.
//
// O token nunca vai pro localStorage: só uma impressão (SHA-256, 12 hex) pra
// saber se mudou.
// ─────────────────────────────────────────────────────────────────────────

import { scrubText } from './mcpCallLog';
export type SyncedClient = 'claude' | 'azul';

const CLIENTS_KEY = 'devflow_mcp_synced_clients';
const LAST_KEY = 'devflow_mcp_last_synced';

export interface LastSynced {
  port: number;
  fingerprint: string;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sem storage: a sincronização automática só não acontece.
  }
}

export function syncedClients(): SyncedClient[] {
  const list = readJson<SyncedClient[]>(CLIENTS_KEY);
  return Array.isArray(list) ? list.filter(c => c === 'claude' || c === 'azul') : [];
}

export async function tokenFingerprint(token: string): Promise<string> {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

/**
 * O Azul EngAI recebe um token derivado, não o principal (ver azul_token no Rust). Com
 * outra impressão, quem conectou antes disso é regravado sozinho — e uma versão antiga
 * do DevFlow aberta depois também regrava, com o token que ela entende.
 */
const clientFingerprint = (client: SyncedClient, token: string) =>
  tokenFingerprint(client === 'azul' ? `azul-engai:${token}` : token);

// Por CLIENTE: antes era um registro só pra todos. Se regravar o Claude Code
// falhava (CLI fora do PATH) e depois a pessoa conectava o Azul EngAI pelo
// botão, o estado atual virava "sincronizado" pros dois — e o Claude nunca era
// tentado de novo, ficando com o token antigo.
type SyncState = Partial<Record<SyncedClient, LastSynced>>;

function readState(): SyncState {
  const raw = readJson<unknown>(LAST_KEY);
  if (!raw || typeof raw !== 'object') return {};
  // Formato antigo ({port, fingerprint}): valia pra todos os clientes de então.
  if ('fingerprint' in raw) {
    const old = raw as LastSynced;
    return Object.fromEntries(syncedClients().map(client => [client, old])) as SyncState;
  }
  return raw as SyncState;
}

const FAILURES_KEY = 'devflow_mcp_sync_failures';

export interface ClientSyncFailure {
  client: SyncedClient;
  error: string;
  /** ms */
  at: number;
}

/**
 * A mensagem de falha de um cliente, sem o token do MCP. O erro da CLI costuma repetir
 * o comando (--header "Authorization: Bearer <token>"), e ele era guardado assim e
 * repetido ao agente pelo get_mcp_status.
 */
export function withoutToken(message: string, token?: string): string {
  const cut = token && token.length >= 8 ? message.split(token).join('•••') : message;
  // Qualquer "Bearer <x>" que sobrou (o scrubText só pega token de 8+ caracteres); o
  // próprio ••• não é trocado de novo.
  return scrubText(cut).replace(/(Bearer\s+)(?!•••)[^\s"']+/gi, '$1•••');
}

/** Clientes cuja configuração NÃO pôde ser atualizada na última tentativa (o get_mcp_status e o diagnóstico mostram). */
export function clientSyncFailures(): ClientSyncFailure[] {
  const list = readJson<ClientSyncFailure[]>(FAILURES_KEY);
  // Mascara de novo na leitura: cobre falha guardada antes desta correção.
  return Array.isArray(list)
    ? list.filter(f => f && (f.client === 'claude' || f.client === 'azul')).map(f => ({ ...f, error: withoutToken(String(f.error ?? '')) }))
    : [];
}

function writeFailures(update: (current: ClientSyncFailure[]) => ClientSyncFailure[]) {
  writeJson(FAILURES_KEY, update(clientSyncFailures()));
}

/** O usuário conectou um cliente pelo botão: passa a ser mantido em dia. */
export async function rememberSynced(client: SyncedClient, port: number, token: string) {
  // O estado antes de incluir o cliente: o formato antigo vale pros de antes.
  const state = readState();
  const clients = new Set(syncedClients());
  clients.add(client);
  writeJson(CLIENTS_KEY, [...clients]);
  state[client] = { port, fingerprint: await clientFingerprint(client, token) };
  writeJson(LAST_KEY, state);
  writeFailures(list => list.filter(f => f.client !== client));
}

/** O usuário desconectou o cliente: sem isto, a próxima troca de porta ou token o registraria de novo. */
export function forgetSynced(client: SyncedClient) {
  // O estado antes de tirar o cliente: o formato antigo vale pros de antes.
  const state = readState();
  delete state[client];
  writeJson(CLIENTS_KEY, syncedClients().filter(c => c !== client));
  writeJson(LAST_KEY, state);
  writeFailures(list => list.filter(f => f.client !== client));
}

/** Algum cliente precisa ser regravado? (Porta ou token diferentes do último registro.) */
export function needsSync(last: LastSynced | null, port: number, fingerprint: string, clients: SyncedClient[]): boolean {
  if (clients.length === 0) return false;
  return !last || last.port !== port || last.fingerprint !== fingerprint;
}

export interface SyncResult {
  updated: SyncedClient[];
  failed: { client: SyncedClient; error: string }[];
}

/**
 * Regrava os clientes conectados pelo botão, se a porta ou o token mudaram.
 * `writers` faz o trabalho de cada um (o hook passa o invoke do Rust/CLI).
 */
export async function syncClientsIfNeeded(
  port: number,
  token: string,
  writers: Record<SyncedClient, (port: number, token: string) => Promise<void>>
): Promise<SyncResult | null> {
  const fingerprint = { claude: await clientFingerprint('claude', token), azul: await clientFingerprint('azul', token) };
  const state = readState();
  // Só os que estão atrás: cada cliente tem o próprio registro.
  const pending = syncedClients().filter(client => needsSync(state[client] ?? null, port, fingerprint[client], [client]));
  if (pending.length === 0) return null;
  const result: SyncResult = { updated: [], failed: [] };
  for (const client of pending) {
    try {
      await writers[client](port, token);
      result.updated.push(client);
      state[client] = { port, fingerprint: fingerprint[client] };
    } catch (e) {
      result.failed.push({ client, error: withoutToken((e as Error)?.message ?? String(e), token) });
    }
  }
  writeJson(LAST_KEY, state);
  const now = Date.now();
  writeFailures(list => [
    ...list.filter(f => !pending.includes(f.client)),
    ...result.failed.map(f => ({ ...f, at: now })),
  ]);
  return result;
}
