import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { invoke } from "@tauri-apps/api/core";
import { throwIfSyncCancelled } from "@/lib/sync/syncCenterStore";
import { encryptData, decryptData, isV2, WrongPassphraseError } from "@/lib/syncCrypto";
import { diffCollection, diffEnvironment, fileTitle, prettySides, type FileChange } from "@/lib/commitDiff";
import { loadSyncedShas, recordSyncedShas, repoKeyOf, type FileShas } from "@/lib/remoteVersions";
import { MARKERS_FILE } from "@/lib/sync/pushPlan";

// ─────────────────────────────────────────────────────────────────────────
// Cliente da API do GitHub do sync (leitura, escrita em um commit só, versão
// vista de cada arquivo). Separado do componente (GitHubStorageClient.tsx)
// pra poder ser testado sem React nem Tauri — ver githubStorage.test.ts.
// ─────────────────────────────────────────────────────────────────────────

// Mesma chave/comando que o UserBadge.tsx usa pro nome exibido no canto
// superior direito ("CarlosSilva" / "Windows account") — reaproveitado aqui
// pra atribuir os commits do GitHub Sync à pessoa que realmente rodou a
// ação no Windows, em vez de só à conta/token compartilhado configurado no
// Settings. Útil quando várias pessoas do time usam o mesmo repositório.
const WIN_USERNAME_STORAGE_KEY = "app_win_username";
let cachedCommitterName: string | null = null;

async function getCommitterName(): Promise<string | null> {
  if (cachedCommitterName) return cachedCommitterName;
  try {
    const cached = localStorage.getItem(WIN_USERNAME_STORAGE_KEY);
    if (cached) {
      cachedCommitterName = cached;
      return cached;
    }
    const winUser = await invoke<string>("get_windows_username");
    if (winUser) {
      localStorage.setItem(WIN_USERNAME_STORAGE_KEY, winUser);
      cachedCommitterName = winUser;
      return winUser;
    }
  } catch (e) {
    console.error("Não foi possível obter o usuário do Windows para o commit:", e);
  }
  return null;
}

// Git exige author/committer.email, mas não existe um e-mail real do
// Windows — gera um sintético a partir do nome. De propósito não bate com
// nenhuma conta do GitHub (não deveria linkar avatar/perfil), só carrega o
// nome mesmo pra aparecer no histórico de commits.
function committerEmailFor(name: string): string {
  const local = name.toLowerCase().replace(/[^a-z0-9._-]/g, ".") || "user";
  return `${local}@devflow.local`;
}

export async function buildCommitIdentity(): Promise<{ name: string; email: string } | null> {
  const name = await getCommitterName();
  if (!name) return null;
  return { name, email: committerEmailFor(name) };
}

export interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  branch: string;
}

export interface RepoItem {
  name: string;
  path: string;
  type: "dir" | "file" | string;
  /** sha do blob — a Contents API manda em toda entrada da listagem. */
  sha?: string;
}

// Um commit do histórico da pasta de um workspace — ver listCommits.
export interface CommitInfo {
  sha: string;
  message: string;
  authorName: string;
  date: string;
  /**
   * Quando o commit entrou no GitHub (committer). A data do autor (`date`) é
   * a do relógio de quem criou o commit; pra decidir qual de dois arquivos é
   * o mais novo, vale esta.
   */
  committedAt?: string;
}

export class GitHubConflictError extends Error {
  constructor(public path: string) {
    super(`Conflict: "${path}" was changed by someone else since your last pull.`);
    this.name = "GitHubConflictError";
  }
}

export class GitHubRateLimitError extends Error {
  constructor(public retryAfterMs: number | null) {
    super(
      retryAfterMs
        ? `GitHub rate limit reached — try again in about ${Math.max(1, Math.ceil(retryAfterMs / 60000))} minute(s).`
        : "GitHub rate limit reached — try again later."
    );
    this.name = "GitHubRateLimitError";
  }
}

export class GitHubTimeoutError extends Error {
  constructor(isRead: boolean) {
    super(
      isRead
        ? "GitHub did not answer in time — check your connection and try again."
        : "GitHub did not answer in time, so this may or may not have been saved there — sync again to check."
    );
    this.name = "GitHubTimeoutError";
  }
}

/**
 * 403/429 por limite de taxa caía no "HTTP 403" genérico, indistinguível de
 * um 403 de permissão de verdade (token sem escopo, repo privado sem
 * acesso). O GitHub manda `Retry-After` (segundos) ou, quando o limite é o
 * de requisições por hora, `X-RateLimit-Remaining: 0` + `X-RateLimit-Reset`
 * (epoch) — detecta os dois e já devolve quanto falta esperar, em vez de
 * deixar quem vê o toast adivinhar. `null` quando não é isso.
 */
export function rateLimitErrorFrom(res: Response): GitHubRateLimitError | null {
  if (res.status !== 403 && res.status !== 429) return null;
  // 403 de limite: o por hora (Remaining: 0) ou o "secundário" (muitas
  // requisições seguidas), que vem com Retry-After. Sem nenhum dos dois, é
  // um 403 de permissão de verdade.
  if (res.status === 403 && res.headers.get("X-RateLimit-Remaining") !== "0" && !res.headers.get("Retry-After")) return null;

  const retryAfter = res.headers.get("Retry-After");
  if (retryAfter && !Number.isNaN(Number(retryAfter))) {
    return new GitHubRateLimitError(Number(retryAfter) * 1000);
  }

  const reset = res.headers.get("X-RateLimit-Reset");
  if (reset && !Number.isNaN(Number(reset))) {
    const resetMs = Number(reset) * 1000 - Date.now();
    return new GitHubRateLimitError(resetMs > 0 ? resetMs : null);
  }

  return new GitHubRateLimitError(null);
}

// ─── Toda chamada ao GitHub passa por aqui ───────────────────────────────
//
// 1. Limite de requisições: em vez de falhar na hora ("try again later"),
//    espera o que o GitHub pede (Retry-After / X-RateLimit-Reset) e tenta de
//    novo — se a espera for curta. Espera longa (o limite por hora) continua
//    sendo erro, com quanto falta: ninguém fica olhando o app parado.
// 2. Erro temporário do GitHub (502/503/504) numa LEITURA: tenta de novo,
//    com espera crescente. Escrita não: se a primeira chegou e só a resposta
//    se perdeu, repetir duplicaria (o commit fica com a checagem de versão).
// 3. Leitura repetida do que não mudou: pergunta "mudou desde esta versão?"
//    (If-None-Match com o ETag da última resposta). A resposta "não mudou"
//    (304) não gasta a cota do GitHub — e é o caso comum da checagem de
//    fundo a cada 3 minutos e de reler um arquivo que já se leu.
// 4. Conexão pendurada: desiste depois de um tempo SEM NADA chegar. Sem isto
//    a chamada nunca voltava, e a trava do sync ficava presa com ela.

/** Espera mais longa que vale aguardar sozinho, antes de desistir. */
/** Quantos arquivos sobem ao mesmo tempo num push. */
export const BLOB_UPLOAD_CONCURRENCY = 4;

export const MAX_RATE_LIMIT_WAIT_MS = 60_000;
const MAX_ATTEMPTS = 4;
const TRANSIENT = new Set([502, 503, 504]);

/** Sem resposta, ou sem mais nenhum pedaço dela, por este tempo: desiste. */
export const SILENCE_LIMIT_MS = 60_000;
/** Um envio não mostra progresso: soma o tempo de subir o corpo a 20 KB/s. */
const SLOWEST_UPLOAD_BYTES_PER_MS = 20;

/** Trocável nos testes (sem esperar de verdade). */
export const requestTiming = {
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};

// Última resposta de cada leitura com ETag: o corpo, pra devolver quando o
// GitHub responder 304. E a de cada blob, que nunca muda: essa volta daqui sem
// pedido nenhum. Só em memória, e só as mais recentes.
const ETAG_CACHE_MAX = 400;
const etagCache = new Map<string, { etag: string; body: unknown; headers: [string, string][] }>();

/** Esquece as respostas guardadas (troca de token/repositório, testes). */
export function clearRequestCache(): void {
  etagCache.clear();
}

interface GitHubResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

function cachedResponse(entry: { body: unknown; headers: [string, string][] }): GitHubResponse {
  const headers = new Map(entry.headers.map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    // Cópia: quem lê pode mexer no objeto, e o guardado tem que continuar igual.
    json: async () => structuredClone(entry.body),
  };
}

// ─── Quantas requisições ainda restam nesta hora ─────────────────────────
//
// Toda resposta da API traz o limite (X-RateLimit-*). Guardado aqui, o painel
// mostra "4.812 de 5.000 · volta às 14:30" — ninguém é pego de surpresa pelo
// limite no meio de um push. Só o limite principal ("core"): a busca e o
// GraphQL têm os deles.
export interface RateLimitInfo {
  remaining: number;
  limit: number;
  /** Quando o limite volta (ms desde a época). */
  resetAt: number;
}

let rateLimitInfo: RateLimitInfo | null = null;
const rateLimitListeners = new Set<() => void>();

export function noteRateLimit(res: { headers: { get(name: string): string | null } }) {
  const remaining = Number(res.headers.get("X-RateLimit-Remaining"));
  const limit = Number(res.headers.get("X-RateLimit-Limit"));
  const reset = Number(res.headers.get("X-RateLimit-Reset"));
  const resource = res.headers.get("X-RateLimit-Resource");
  if (!res.headers.get("X-RateLimit-Limit") || !Number.isFinite(remaining) || !Number.isFinite(limit) || limit <= 0) return;
  if (resource && resource !== "core") return;
  const next = { remaining, limit, resetAt: Number.isFinite(reset) ? reset * 1000 : 0 };
  if (rateLimitInfo && rateLimitInfo.remaining === next.remaining && rateLimitInfo.limit === next.limit && rateLimitInfo.resetAt === next.resetAt) return;
  rateLimitInfo = next;
  for (const listener of rateLimitListeners) listener();
}

/** O último limite visto (`null` = nenhuma resposta ainda). */
export function currentRateLimit(): RateLimitInfo | null {
  return rateLimitInfo;
}

/** Pro useSyncExternalStore do painel. */
export function subscribeRateLimit(listener: () => void): () => void {
  rateLimitListeners.add(listener);
  return () => void rateLimitListeners.delete(listener);
}

/** Pros testes. */
export function resetRateLimitInfo() {
  rateLimitInfo = null;
}

/** Pouco sobrando: o painel destaca (menos de 5%, ou de 100). */
export function rateLimitIsLow(info: RateLimitInfo): boolean {
  return info.remaining <= Math.min(100, info.limit * 0.05);
}

/**
 * Uma chamada com limite de silêncio. O corpo é lido aqui dentro: a conexão
 * também pode travar no meio dele, depois de os cabeçalhos chegarem. Conta a
 * partir do último pedaço, então um download lento mas vivo não é cortado.
 */
async function fetchOrGiveUp(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string }
): Promise<GitHubResponse> {
  const aborter = new AbortController();
  let release = () => aborter.abort();
  let expire!: () => void;
  const expired = new Promise<never>((_, reject) => {
    expire = () => {
      reject(new GitHubTimeoutError(init.method === "GET"));
      release();
    };
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const allow = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(expire, ms);
  };
  const answer = async (): Promise<GitHubResponse> => {
    allow(SILENCE_LIMIT_MS + (init.body?.length ?? 0) / SLOWEST_UPLOAD_BYTES_PER_MS);
    const res = await tauriFetch(url, { ...init, signal: aborter.signal });
    const reader = res.body?.getReader();
    if (!reader) return res; // 304, 204
    // Daqui em diante o pedido já terminou no Rust: solta só o corpo.
    release = () => void reader.cancel().catch(() => undefined);
    const chunks: BlobPart[] = [];
    for (;;) {
      allow(SILENCE_LIMIT_MS);
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const text = await new Blob(chunks).text();
    return { ok: res.ok, status: res.status, headers: res.headers, json: async () => JSON.parse(text) };
  };
  try {
    return await Promise.race([answer(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

export async function githubRequest(
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: string }
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const isRead = method === "GET";
  const cacheKey = `${init.headers.Authorization ?? ""}|${url}`;
  const immutable = isRead && /\/git\/blobs\/[^/]+$/.test(url);
  for (let attempt = 1; ; attempt++) {
    const cached = isRead ? etagCache.get(cacheKey) : undefined;
    if (cached && immutable) {
      etagCache.delete(cacheKey);
      etagCache.set(cacheKey, cached);
      return cachedResponse(cached) as unknown as Response;
    }
    const headers = cached ? { ...init.headers, "If-None-Match": cached.etag } : init.headers;
    let res: Response;
    try {
      res = (await fetchOrGiveUp(url, { ...init, method, headers })) as unknown as Response;
    } catch (e) {
      // Uma leitura tenta só mais uma vez (a conexão pode ter morrido com o PC
      // suspenso ou a VPN trocada). Escrita não: pode ter chegado lá.
      if (isRead && attempt === 1 && e instanceof GitHubTimeoutError) continue;
      throw e;
    }
    noteRateLimit(res);

    if (res.status === 304 && cached) {
      // Volta pro fim (mais recente) da fila do cache.
      etagCache.delete(cacheKey);
      etagCache.set(cacheKey, cached);
      return cachedResponse(cached) as unknown as Response;
    }

    const limited = rateLimitErrorFrom(res);
    if (limited && attempt < MAX_ATTEMPTS) {
      const wait = limited.retryAfterMs ?? 2 ** attempt * 1000;
      if (wait <= MAX_RATE_LIMIT_WAIT_MS) {
        await requestTiming.sleep(Math.max(wait, 250));
        continue;
      }
    }
    if (isRead && TRANSIENT.has(res.status) && attempt < MAX_ATTEMPTS) {
      await requestTiming.sleep(2 ** (attempt - 1) * 1000);
      continue;
    }

    const etag = res.headers.get("ETag");
    if (isRead && res.status === 200 && (etag || immutable)) {
      const body = await res.json();
      const entries = typeof res.headers.entries === "function" ? ([...res.headers.entries()] as [string, string][]) : [];
      const entry = { etag: etag ?? "", body, headers: entries };
      etagCache.delete(cacheKey);
      etagCache.set(cacheKey, entry);
      while (etagCache.size > ETAG_CACHE_MAX) etagCache.delete(etagCache.keys().next().value as string);
      return cachedResponse(entry) as unknown as Response;
    }
    return res;
  }
}

// ─── Versão de cada arquivo que este app viu por último ──────────────────
//
// O GitHub só recusa uma gravação (409) quando o `sha` enviado não é o atual.
// O putFile buscava o sha atual logo antes de gravar — então o 409 nunca
// acontecia de verdade: quem enviasse entre a comparação (a checagem antes do
// push, ou a tela de revisão) e a gravação era sobrescrito sem aviso.
//
// Aqui fica o sha da versão que foi LIDA (comparada, revisada ou baixada).
// Gravar com ele é o equivalente ao `git push` sem `--force`: se o arquivo
// mudou desde então, o GitHub recusa e a revisão abre de novo.
//
// Salvo entre aberturas do app. Só em memória, fechar o app esquecia a versão
// vista: na abertura seguinte, um arquivo que alguém mudou enquanto o app
// estava fechado era gravado com o sha ATUAL (ou visto como "criado por
// outro") — a mudança dele não era reconhecida como conflito com a sua.
// O dado local e a base da sincronização já sobrevivem ao fechamento; a
// versão vista é a terceira peça do mesmo estado.
//
// Chave: owner/repo@branch:caminho → sha. Nada de token. Limite de entradas
// (as mais antigas saem) pra não crescer sem fim na cota do localStorage.
export const SEEN_SHAS_STORAGE_KEY = "devflow.github.seenShas.v1";
export const SEEN_SHAS_MAX_ENTRIES = 5000;

class PersistedShaMap {
  private map: Map<string, string> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  private load(): Map<string, string> {
    if (this.map) return this.map;
    this.map = new Map();
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(SEEN_SHAS_STORAGE_KEY) : null;
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        for (const e of parsed) {
          if (Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string") this.map.set(e[0], e[1]);
        }
      }
    } catch {
      // Ilegível: começa vazio — cai no comportamento de antes (sha atual).
    }
    return this.map;
  }

  /** Grava agora o que estiver pendente. */
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.map) return;
    try {
      localStorage.setItem(SEEN_SHAS_STORAGE_KEY, JSON.stringify([...this.map]));
    } catch {
      // Sem espaço / sem storage: segue em memória nesta sessão.
    }
  }

  // Uma listagem lembra centenas de arquivos de uma vez: junta numa gravação só.
  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 0);
  }

  get(key: string): string | undefined {
    return this.load().get(key);
  }

  has(key: string): boolean {
    return this.load().has(key);
  }

  set(key: string, sha: string): this {
    const map = this.load();
    if (map.get(key) === sha) return this;
    map.delete(key); // vai pro fim: as menos recentes saem primeiro
    map.set(key, sha);
    while (map.size > SEEN_SHAS_MAX_ENTRIES) map.delete(map.keys().next().value as string);
    this.scheduleSave();
    return this;
  }

  delete(key: string): boolean {
    const removed = this.load().delete(key);
    if (removed) this.scheduleSave();
    return removed;
  }

  keys(): string[] {
    return [...this.load().keys()];
  }

  clear(): void {
    this.load().clear();
    this.scheduleSave();
  }

  get size(): number {
    return this.load().size;
  }

  /** Esquece o que está em memória; o próximo acesso relê do storage (abertura do app; testes). */
  reload(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.map = null;
  }
}

export const seenShas = new PersistedShaMap();

// O app pode fechar antes da gravação agendada.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => seenShas.flush());
  window.addEventListener("pagehide", () => seenShas.flush());
}

/** Um item do "Check setup" (GitHubStorageClient.diagnose). */
export interface SyncCheck {
  id: "token" | "repository" | "branch" | "passphrase" | "rateLimit";
  /** null = não deu pra conferir (depende de um item anterior). */
  ok: boolean | null;
  detail: string;
}

// Árvores por sha (imutáveis): poucas, porque uma árvore de repositório
// grande pesa. Ver repoTree.
const TREE_CACHE_MAX = 4;
const treeBySha = new Map<string, TreeEntry[]>();

/** Uma entrada da árvore do repositório (git/trees). */
export interface TreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  sha: string;
}

/** Os filhos diretos de uma pasta, no formato da listagem por pasta. */
export function childrenOf(tree: TreeEntry[], dir: string): RepoItem[] {
  const prefix = dir ? `${dir.replace(/\/+$/, "")}/` : "";
  return tree
    .filter((e) => e.path.startsWith(prefix) && e.path.length > prefix.length && !e.path.slice(prefix.length).includes("/"))
    .filter((e) => e.type === "blob" || e.type === "tree")
    .map((e) => ({ name: e.path.slice(prefix.length), path: e.path, type: e.type === "blob" ? "file" : "dir", sha: e.sha }));
}

/** Como Promise.allSettled(items.map(run)), poucos de cada vez: o GitHub recusa rajadas. */
export async function settledInPool<T, R>(
  items: T[],
  run: (item: T) => Promise<R>,
  concurrency: number
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const at = next++;
        [results[at]] = await Promise.allSettled([run(items[at])]);
      }
    })
  );
  return results;
}

export class GitHubStorageClient {
  private baseUrl = "https://api.github.com";
  /**
   * `force`: ignora a versão vista e grava por cima do que estiver lá. Só pra
   * ação explícita "Overwrite GitHub with mine".
   */
  constructor(
    private config: GitHubConfig,
    private passphrase: string | null,
    private options: { force?: boolean } = {}
  ) {}

  get repoKey(): string {
    return repoKeyOf(this.config);
  }

  private seenKey(path: string) {
    return `${this.config.owner}/${this.config.repo}@${this.config.branch}:${path}`;
  }

  private rememberSha(path: string, sha: string | undefined) {
    if (sha) seenShas.set(this.seenKey(path), sha);
    else seenShas.delete(this.seenKey(path));
  }

  /**
   * Lembra, de uma listagem (workspaceListing), o sha de cada arquivo como
   * visto agora. Sem isto, um arquivo "sobrado" (que o push decide apagar
   * por nunca mais existir aqui) nunca passava por getFile — não tinha sha
   * visto, e a checagem de conflito do commitFiles não tinha com o que
   * comparar: a exclusão passava direto, mesmo que alguém tivesse mudado o
   * arquivo entre a listagem e o push.
   *
   * Um que já foi lido fica com a versão lida: se a da listagem é outra,
   * alguém mudou no meio, e isso tem que dar conflito.
   */
  rememberListedShas(shas: FileShas): void {
    for (const [path, sha] of Object.entries(shas)) if (sha && !seenShas.has(this.seenKey(path))) this.rememberSha(path, sha);
  }

  /**
   * Esquece a versão vista do que não está mais na pasta (alguém apagou lá):
   * a leitura acabou de ver que não existe. Sem isto, gravar de novo um
   * desses arquivos dava conflito pra sempre — o sha visto nunca batia com
   * "não existe", e reler não mudava nada.
   */
  forgetUnlisted(folder: string, listed: string[]): void {
    const prefix = this.seenKey(`${folder}/`);
    const there = new Set(listed.map((path) => this.seenKey(path)));
    for (const key of seenShas.keys()) if (key.startsWith(prefix) && !there.has(key)) seenShas.delete(key);
  }

  /** sha com que gravar: o visto por último, ou o atual se nunca foi lido. */
  private async shaForWrite(path: string, force?: boolean): Promise<{ sha: string | undefined; expected: boolean }> {
    if (!this.options.force && !force) {
      const seen = seenShas.get(this.seenKey(path));
      if (seen) return { sha: seen, expected: true };
    }
    return { sha: await this.getFileSha(path), expected: false };
  }

  private headers() {
    return {
      Authorization: `Bearer ${this.config.token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
  }

  private repoUrl(path: string = "") {
    const cleanPath = path
      .split("/")
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join("/");

    return `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/contents${
      cleanPath ? `/${cleanPath}` : ""
    }`;
  }

  async listFolders(basePath: string = ""): Promise<RepoItem[]> {
    // Estrita: com o token vencido (ou sem acesso), a listagem que engolia o
    // erro dizia "nenhum workspace no repositório" em vez de "token inválido".
    const tree = await this.repoTree();
    const items = tree ? childrenOf(tree, basePath) : await this.listDirectoryStrict(basePath);
    return items.filter((item) => item.type === "dir");
  }

  private branchNotFound(status = 404): Error {
    return new Error(
      `HTTP ${status}: branch "${this.config.branch}" not found in ${this.config.owner}/${this.config.repo} (or this token has no access to it).`
    );
  }

  /**
   * Todos os arquivos e pastas do repositório num `ref` (branch, commit ou
   * árvore), numa chamada SÓ (git/trees, recursivo) — no lugar de uma
   * listagem por pasta, e sem o limite de 1.000 itens por pasta da Contents
   * API. `null` = não deu pra usar: a árvore veio cortada (grande demais) ou
   * a branch tem "/" (a rota não a distingue de um caminho). Quem chama cai
   * na listagem por pasta, como antes.
   */
  async repoTree(ref?: string): Promise<TreeEntry[] | null> {
    let target = ref || this.config.branch;
    // Branch com "/" ("feature/x") não cabe na rota da árvore: resolve antes
    // o commit do topo dela (a rota da ref aceita os segmentos) e lista a
    // árvore desse commit. Antes caía na listagem pasta por pasta, com o
    // limite de 1.000 arquivos por pasta.
    if (target.includes("/")) {
      const segments = target.split("/").map(encodeURIComponent).join("/");
      const head = await this.gitJson<{ object: { sha: string } }>(`/ref/heads/${segments}`);
      if (!head.data) {
        if (head.status === 404 && !ref) throw this.branchNotFound();
        if (head.status === 404 || head.status === 409) return [];
        throw new Error(`HTTP ${head.status} while reading branch "${target}" on GitHub`);
      }
      target = head.data.object.sha;
    }
    // A árvore de um sha (commit ou árvore) nunca muda: lida uma vez, fica.
    // A da branch pelo nome vai sempre ao GitHub — com "mudou desde a última
    // vez?" (ETag), e um 304 não conta no limite nem traz corpo.
    const immutable = /^[0-9a-f]{40}$/i.test(target);
    const cacheKey = `${this.repoKey}|${target}`;
    if (immutable) {
      const known = treeBySha.get(cacheKey);
      if (known) return known;
    }
    const res = await githubRequest(this.gitUrl(`/trees/${encodeURIComponent(target)}?recursive=1`), {
      method: "GET",
      headers: this.headers(),
    });
    // A branch da configuração não existe, ou o token não vê o repositório: não
    // é "nada lá". Lido como vazio, o push tirava daqui tudo o que "sumiu".
    if (res.status === 404 && !ref) throw rateLimitErrorFrom(res) ?? this.branchNotFound();
    // Repositório ainda sem nenhum commit (409), ou commit que não existe.
    if (res.status === 404 || res.status === 409) return [];
    if (!res.ok) throw rateLimitErrorFrom(res) ?? new Error(`HTTP ${res.status} while listing the repository on GitHub`);
    const data = (await res.json()) as { tree?: TreeEntry[]; truncated?: boolean };
    if (data.truncated || !Array.isArray(data.tree)) return null;
    if (immutable) {
      treeBySha.delete(cacheKey);
      treeBySha.set(cacheKey, data.tree);
      while (treeBySha.size > TREE_CACHE_MAX) treeBySha.delete(treeBySha.keys().next().value as string);
    }
    return data.tree;
  }

  /**
   * Os arquivos de um workspace — collections na pasta dele, environments na
   * subpasta "environments" —, com o sha de cada um. Numa chamada só
   * (repoTree); `exists` = a pasta do workspace existe lá, `markersSha` = o do
   * catálogo de marcadores, se houver.
   */
  async workspaceListing(
    remotePathForWs: string,
    ref?: string
  ): Promise<{ exists: boolean; collectionPaths: string[]; envPaths: string[]; shas: FileShas; markersSha?: string }> {
    // Strict: daqui saem as decisões de sync — falha não pode parecer "vazio".
    const tree = await this.repoTree(ref);
    const list = async (dir: string) => (tree ? childrenOf(tree, dir) : await this.listDirectoryStrict(dir, ref));
    const rootFiles = await list(remotePathForWs);
    const collectionFiles = rootFiles.filter(
      (f) => f.type === "file" && /(\.postman_collection\.json|collection.*\.json)$/i.test(f.name)
    );
    const envDirItem = rootFiles.find((f) => f.type === "dir" && f.name.toLowerCase() === "environments");
    const envFiles = envDirItem
      ? (await list(envDirItem.path)).filter((f) => f.type === "file" && /(\.postman_environment\.json|\.json)$/i.test(f.name))
      : [];
    const shas: FileShas = {};
    for (const f of [...collectionFiles, ...envFiles]) if (f.sha) shas[f.path] = f.sha;
    return {
      exists: rootFiles.length > 0,
      collectionPaths: collectionFiles.map((f) => f.path),
      envPaths: envFiles.map((f) => f.path),
      shas,
      markersSha: rootFiles.find((f) => f.name === MARKERS_FILE)?.sha,
    };
  }

// Lista recursivamente todos os arquivos (não diretórios) dentro de um path,
// descendo em subpastas. Usado para descobrir tudo que precisa ser apagado
// ao excluir um workspace remoto inteiro.
async listAllFilesRecursive(path: string, ref?: string): Promise<RepoItem[]> {
  // Strict: rename e exclusão decidem o que mover/apagar por esta lista — uma
  // falha de rede não pode parecer "a pasta está vazia" (rename que não faz
  // nada sem avisar, exclusão que apaga só parte e diz que terminou).
  // A árvore inteira numa chamada; sem ela, pasta por pasta.
  const tree = await this.repoTree(ref);
  if (tree) {
    const prefix = `${path.replace(/\/+$/, "")}/`;
    return tree
      .filter((e) => e.type === "blob" && e.path.startsWith(prefix))
      .map((e) => ({ name: e.path.split("/").pop() ?? e.path, path: e.path, type: "file", sha: e.sha }));
  }
  const items = await this.listDirectoryStrict(path, ref);
  const files: RepoItem[] = [];

  for (const item of items) {
    if (item.type === "file") {
      files.push(item);
    } else if (item.type === "dir") {
      const nested = await this.listAllFilesRecursive(item.path, ref);
      files.push(...nested);
    }
  }

  return files;
}

  /**
   * Igual ao listDirectory, mas FALHA quando a leitura falha — só "não
   * existe" (404) vira lista vazia. É a que as decisões de sincronização
   * usam: com o listDirectory, um erro de rede ou de rate limit parecia "o
   * GitHub não tem nada", e o merge do push/pull apagava daqui tudo o que
   * "tinha sumido de lá".
   */
  async listDirectoryStrict(path: string = "", ref?: string): Promise<RepoItem[]> {
    const targetUrl = `${this.repoUrl(path)}?ref=${encodeURIComponent(ref || this.config.branch)}`;
    const res = await githubRequest(targetUrl, { method: "GET", headers: this.headers() });
    if (res.status === 404) return [];
    if (!res.ok) throw rateLimitErrorFrom(res) ?? new Error(`HTTP ${res.status} while listing ${path || "/"} on GitHub`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error(`Unexpected answer while listing ${path || "/"} on GitHub`);
    return data as RepoItem[];
  }

  // A API de Contents do GitHub só devolve o campo "content" inline pra
  // arquivos até 1MB. Pra arquivos maiores ela devolve "content": "" com
  // "encoding": "none" (mas mantém o "sha"), e o pull descartava esse
  // arquivo em silêncio — colections grandes simplesmente não baixavam.
  // Usamos a API de Git Blobs (que aceita até 100MB) como fallback.
  private async fetchBlobContent(sha: string): Promise<string> {
    const targetUrl = `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/git/blobs/${sha}`;
    const res = await githubRequest(targetUrl, { method: "GET", headers: this.headers() });
    if (!res.ok) throw rateLimitErrorFrom(res) ?? new Error(`HTTP ${res.status} while downloading blob ${sha}`);
    const data = (await res.json()) as any;
    if (!data.content || data.encoding !== "base64") return "";
    return data.content as string;
  }

  /**
   * Conteúdo (decifrado) de uma versão de arquivo pelo sha do blob — é como
   * se lê "o arquivo como estava na última sincronização", que pode já não
   * existir no topo da branch.
   */
  async readBlob(sha: string): Promise<unknown> {
    const base64 = await this.fetchBlobContent(sha);
    if (!base64) throw new Error(`Empty blob ${sha}`);
    const raw = this.decodeBase64ToUtf8(base64);
    try {
      return await decryptData(raw, this.passphrase);
    } catch (e) {
      try {
        return JSON.parse(raw);
      } catch {
        throw e;
      }
    }
  }

  private decodeBase64ToUtf8(base64: string): string {
    const cleanBase64 = base64.replace(/\s/g, "");
    const binary = atob(cleanBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8").decode(bytes);
  }

  // Só busca o "sha" atual de um arquivo (sem baixar/descriptografar o
  // conteúdo) — usado pelo putFile só pra saber se é create ou update.
  // Silencioso de propósito (sem console.error/warn): qualquer falha aqui
  // (404, 401, rede) é tratada como "não existe ainda" e o próprio PUT vai
  // reportar o erro de verdade (ex: token inválido) se for o caso. Antes
  // isso reusava getFile() só pelo sha, o que já logava um console.error
  // "fantasma" (relatado como bug) mesmo quando o erro era esperado/inofensivo.
  private async getFileSha(path: string): Promise<string | undefined> {
    const targetUrl = `${this.repoUrl(path)}?ref=${encodeURIComponent(this.config.branch)}`;
    try {
      const metaRes = await githubRequest(targetUrl, { method: "GET", headers: this.headers() });
      if (!metaRes.ok) return undefined;
      const metaData = (await metaRes.json()) as any;
      return metaData?.sha;
    } catch {
      return undefined;
    }
  }

  // `ref` opcional: SHA de commit pra ler a versão do arquivo naquele ponto
  // do histórico em vez do topo da branch.
  // `peek`: só olhar (prévias, avisos). Não conta como "visto": a versão
  // vista é a que a checagem do push compara, e uma prévia que a
  // atualizasse deixava passar por cima uma mudança que ninguém revisou.
  // `sha`: a versão que a listagem acabou de mostrar. Lida direto pelo blob,
  // que fica guardado: enquanto o arquivo não muda, não custa pedido nenhum.
  async getFile(path: string, ref?: string, opts?: { peek?: boolean; sha?: string }): Promise<{ content: any; sha: string } | null> {
    const targetUrl = `${this.repoUrl(path)}?ref=${encodeURIComponent(ref || this.config.branch)}`;
    const remember = !ref && !opts?.peek;

    try {
      // Logo depois de um commit nosso, a Contents API ainda pode devolver a
      // versão anterior por alguns segundos — ou 404, num arquivo que o envio
      // acabou de criar. Numa prévia (Central, aviso de fundo) isso fazia o
      // que acabou de subir aparecer de novo em "Para enviar". Se este
      // arquivo foi gravado daqui há pouco, lê direto a versão gravada (pelo
      // sha do blob, que não muda), sem passar pela Contents API.
      const recent = ref ? undefined : recentWriteOf(this.repoKey, path);
      // Fora da prévia, um arquivo gravado há pouco é lido pela Contents API: a
      // listagem pode estar atrasada, e o sha dela seria o de antes do envio.
      let known = opts?.peek && typeof recent === "string" ? recent : recent === undefined ? opts?.sha : undefined;
      let metaRes = known ? null : await githubRequest(targetUrl, { method: "GET", headers: this.headers() });
      let metaData = metaRes?.ok ? ((await metaRes.json()) as any) : undefined;
      // Atrasada também: receber logo depois de enviar aplicava a versão de
      // antes do envio por cima da sua.
      if (typeof recent === "string" && metaRes && (metaRes.status === 404 || isVersionBeforeWrite(this.repoKey, path, metaData?.sha))) {
        known = recent;
        metaRes = null;
      }

      if (metaRes && metaRes.status === 404) {
        console.warn(`⚠️ Arquivo não encontrado (404): ${path}`);
        // Sumiu do remoto: a próxima gravação é uma criação, não uma
        // atualização da versão que se tinha visto antes.
        if (remember) this.rememberSha(path, undefined);
        return null;
      }

      if (metaRes && !metaRes.ok) throw rateLimitErrorFrom(metaRes) ?? new Error(`HTTP ${metaRes.status}`);

      if (!metaRes) metaData = { sha: known };
      // Só a versão do topo da branch conta como "vista": ler um commit
      // antigo (histórico) não diz nada sobre o que está lá agora.
      if (remember) this.rememberSha(path, metaData?.sha);
      let rawStringContent = "";

      if (metaData.content && metaData.encoding === "base64") {
        rawStringContent = this.decodeBase64ToUtf8(metaData.content);
      } else if (metaData.sha) {
        // Arquivo grande (>1MB) — a Contents API não trouxe o conteúdo inline.
        const blobBase64 = await this.fetchBlobContent(metaData.sha);
        if (blobBase64) rawStringContent = this.decodeBase64ToUtf8(blobBase64);
      }

      if (!rawStringContent) {
        console.warn(`⚠️ Não foi possível ler o conteúdo de: ${path}`);
        return null;
      }

      try {
        const decryptedContent = await decryptData(rawStringContent, this.passphrase);
        // Só o que veio cifrado com a senha: um arquivo do formato antigo (a
        // chave dele está no código do app) ou em texto puro (abaixo) tem que
        // ser regravado, cifrado, mesmo sem mudança.
        if (isV2(rawStringContent)) rememberContent(metaData.sha, decryptedContent);
        return { content: decryptedContent, sha: metaData.sha };
      } catch (decErr: any) {
        try {
          const parsed = JSON.parse(rawStringContent);
          return { content: parsed, sha: metaData.sha };
        } catch (e) {
          throw new Error(`Failed to read ${path}: ${decErr.message}`);
        }
      }
    } catch (err: any) {
      console.error(`❌ Erro ao baixar ${path}:`, err);
      // Como veio: é por ele que o envio se agenda pra quando o limite acabar.
      if (err instanceof GitHubRateLimitError) throw err;
      throw new Error(`Error downloading ${path}: ${err.message}`);
    }
  }

  /**
   * Confere a configuração do sync de uma vez (botão "Check setup"): token,
   * acesso ao repositório (e permissão de gravar), branch, senha e quantas
   * requisições ainda restam. Cada item vem com o que fazer quando falha —
   * antes cada problema só aparecia quando um push ou pull falhava.
   * `ok: null` = não deu pra conferir (depende de um item anterior).
   */
  async diagnose(root: string): Promise<SyncCheck[]> {
    const checks: SyncCheck[] = [];
    const get = async (url: string) => {
      try {
        return await githubRequest(url, { method: "GET", headers: this.headers() });
      } catch {
        return null;
      }
    };
    const { owner, repo, branch } = this.config;

    const user = await get(`${this.baseUrl}/user`);
    const tokenOk = !!user?.ok;
    checks.push(
      tokenOk
        ? { id: "token", ok: true, detail: `Signed in as ${((await user!.json().catch(() => ({}))) as { login?: string }).login ?? "?"}.` }
        : {
            id: "token",
            ok: false,
            detail: user
              ? user.status === 401
                ? "The token is invalid or has expired. Create a new one and paste it in the settings."
                : `GitHub answered HTTP ${user.status}.`
              : "Could not reach GitHub. Check the connection.",
          }
    );

    const repoRes = tokenOk ? await get(`${this.baseUrl}/repos/${owner}/${repo}`) : null;
    let repoOk = false;
    let defaultBranch = "";
    if (!tokenOk) checks.push({ id: "repository", ok: null, detail: "Depends on a valid token." });
    else if (repoRes?.ok) {
      repoOk = true;
      const info = (await repoRes.json().catch(() => ({}))) as { permissions?: { push?: boolean }; default_branch?: string };
      defaultBranch = info.default_branch ?? "";
      const canPush = info.permissions?.push;
      checks.push(
        canPush === false
          ? { id: "repository", ok: false, detail: `${owner}/${repo} is readable, but this token cannot write to it — pushes will fail. Give the token write access (Contents: read and write).` }
          : { id: "repository", ok: true, detail: `${owner}/${repo} found${canPush ? ", with write access" : ""}.` }
      );
    } else {
      checks.push({
        id: "repository",
        ok: false,
        detail: repoRes?.status === 404
          ? `${owner}/${repo} does not exist, or this token has no access to it. Check owner and repository, and the token's repository access.`
          : `Could not read ${owner}/${repo}${repoRes ? ` (HTTP ${repoRes.status})` : ""}.`,
      });
    }

    if (!repoOk) checks.push({ id: "branch", ok: null, detail: "Depends on the repository." });
    else {
      const ref = await this.gitJson<{ object: { sha: string } }>(`/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`).catch(() => null);
      checks.push(
        ref?.data
          ? { id: "branch", ok: true, detail: `Branch "${branch}" found.` }
          : ref?.status === 409
            ? { id: "branch", ok: true, detail: "The repository is empty — the first push creates it." }
            : { id: "branch", ok: false, detail: `Branch "${branch}" not found. ${defaultBranch && defaultBranch !== branch ? `The main one of this repository is "${defaultBranch}".` : "Create it on GitHub or pick an existing one."}` }
      );
    }

    if (!this.passphrase) checks.push({ id: "passphrase", ok: false, detail: "No sync passphrase set — pushes are blocked until you set the team's passphrase." });
    else if (!repoOk) checks.push({ id: "passphrase", ok: null, detail: "Depends on the repository." });
    else {
      const opens = await this.passphraseOpensRepo(root);
      checks.push(
        opens === true
          ? { id: "passphrase", ok: true, detail: "The passphrase opens the files in this repository." }
          : opens === false
            ? { id: "passphrase", ok: false, detail: "This passphrase does not open the files in this repository. Use the team's passphrase." }
            : { id: "passphrase", ok: null, detail: "Nothing encrypted with a passphrase in the repository yet to check against." }
      );
    }

    // /rate_limit não conta no limite.
    const rate = tokenOk ? await get(`${this.baseUrl}/rate_limit`) : null;
    if (rate?.ok) {
      const data = (await rate.json().catch(() => ({}))) as { resources?: { core?: { remaining?: number; limit?: number; reset?: number } } };
      const core = data.resources?.core;
      if (core && typeof core.remaining === "number" && typeof core.limit === "number") {
        const resetAt = core.reset ? new Date(core.reset * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "?";
        checks.push({
          id: "rateLimit",
          ok: core.remaining > Math.min(100, core.limit * 0.05),
          detail: `${core.remaining} of ${core.limit} GitHub requests left this hour (resets at ${resetAt}).`,
        });
      }
    } else if (tokenOk) {
      checks.push({ id: "rateLimit", ok: null, detail: "Could not read the request limit." });
    }
    return checks;
  }

  /**
   * A senha de criptografia deste cliente abre os arquivos do repositório?
   * Tenta o primeiro .json cifrado COM SENHA sob `root`: os do formato antigo
   * e os em texto puro abrem com qualquer uma. `true` = abre; `false` = não
   * abre (a senha é outra); `null` = não deu pra dizer (nada cifrado com
   * senha lá ainda, ou falha de rede). Só olha: não conta como versão vista.
   */
  async passphraseOpensRepo(root: string): Promise<boolean | null> {
    try {
      const tree = await this.repoTree();
      const prefix = `${root.replace(/\/+$/, "")}/`;
      for (const e of tree ?? []) {
        if (e.type !== "blob" || !e.path.startsWith(prefix) || !/\.json$/i.test(e.path)) continue;
        const raw = this.decodeBase64ToUtf8(await this.fetchBlobContent(e.sha));
        if (!raw || !isV2(raw)) continue;
        return await decryptData(raw, this.passphrase).then(() => true, () => false);
      }
      return null;
    } catch {
      return null;
    }
  }

  // Histórico de commits que tocaram um path específico (a pasta do
  // workspace) — usado pela janela "Commit history" do menu de workspaces,
  // onde dá pra escolher qual versão baixar.
  async listCommits(path: string, perPage = 30, page = 1): Promise<CommitInfo[]> {
    const url =
      `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/commits` +
      `?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(this.config.branch)}&per_page=${perPage}${page > 1 ? `&page=${page}` : ""}`;

    const res = await githubRequest(url, { method: "GET", headers: this.headers() });

    if (res.status === 404) return [];
    if (!res.ok) {
      const rateLimit = rateLimitErrorFrom(res);
      if (rateLimit) throw rateLimit;
      const errBody = await res.json().catch(() => ({} as any));
      throw new Error(`HTTP ${res.status}${errBody?.message ? `: ${errBody.message}` : ""}`);
    }

    const data = (await res.json()) as any[];
    if (!Array.isArray(data)) return [];

    return data.map((c) => ({
      sha: c?.sha ?? "",
      message: c?.commit?.message ?? "",
      // `commit.author.name` é o nome gravado no git (é o que o DevFlow
      // preenche com o usuário do Windows — ver buildCommitIdentity); o
      // `author.login` só existe quando o e-mail bate com uma conta GitHub.
      authorName: c?.commit?.author?.name ?? c?.author?.login ?? "unknown",
      date: c?.commit?.author?.date ?? "",
      committedAt: c?.commit?.committer?.date ?? c?.commit?.author?.date ?? "",
    }));
  }

  /** Um commit com TODOS os arquivos que mudou: o GitHub os devolve em páginas. */
  private async commitWithFiles(sha: string): Promise<any> {
    const url = `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/commits/${encodeURIComponent(sha)}`;
    let commit: any;
    const files: any[] = [];
    for (let page = 1; ; page++) {
      const res = await githubRequest(page === 1 ? url : `${url}?page=${page}`, { method: "GET", headers: this.headers() });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({} as any));
        throw new Error(`HTTP ${res.status}${errBody?.message ? `: ${errBody.message}` : ""}`);
      }
      const data = (await res.json()) as any;
      commit ??= data;
      if (Array.isArray(data?.files)) files.push(...data.files);
      if (!/rel="next"/.test(res.headers.get("Link") ?? "")) return { ...commit, files };
    }
  }

  // O que um commit mudou dentro da pasta de um workspace. O patch do GitHub
  // não serve (o conteúdo é cifrado), então baixa a versão de cada arquivo
  // no commit e no pai dele, descriptografa as duas e compara a estrutura
  // (ver lib/commitDiff).
  async getCommitChanges(sha: string, workspacePath: string): Promise<FileChange[]> {
    const data = await this.commitWithFiles(sha);
    const parentSha: string | undefined = data?.parents?.[0]?.sha;
    const prefix = `${workspacePath.replace(/\/+$/, "")}/`;
    const files = (Array.isArray(data?.files) ? data.files : []).filter(
      (f: any) => String(f?.filename ?? "").startsWith(prefix) || String(f?.previous_filename ?? "").startsWith(prefix)
    );

    // getFile devolve null pra 404 e lança pra erro de rede/senha.
    const read = async (path: string | undefined, ref: string | undefined) =>
      path && ref ? (await this.getFile(path, ref))?.content ?? null : null;

    return Promise.all(
      files.map(async (f: any): Promise<FileChange> => {
        const filename = String(f.filename);
        const status: FileChange["status"] =
          f.status === "added" || f.status === "removed" || f.status === "renamed" ? f.status : "modified";
        // O catálogo de marcadores também é .json, mas não é collection:
        // comparado como uma, o histórico mostrava um diff sem sentido.
        const kind: FileChange["kind"] = /\/environments\//i.test(filename)
          ? "environment"
          : filename.endsWith(`/${MARKERS_FILE}`)
            ? "other"
            : /\.json$/i.test(filename)
              ? "collection"
              : "other";

        if (kind === "other") {
          return { file: filename, status, kind, title: filename.split("/").pop() ?? filename, changes: [] };
        }

        try {
          const [before, after] = await Promise.all([
            status === "added" ? null : read(f.previous_filename ?? filename, parentSha),
            status === "removed" ? null : read(filename, sha),
          ]);
          return {
            file: filename,
            status,
            kind,
            title: fileTitle(filename, after ?? before),
            changes: kind === "environment" ? diffEnvironment(before, after) : diffCollection(before, after),
            ...prettySides(before, after),
          };
        } catch (e: any) {
          return {
            file: filename,
            status,
            kind,
            title: fileTitle(filename, null),
            changes: [],
            error: e?.message ?? String(e),
          };
        }
      })
    );
  }

  /**
   * Desfaz só o que ESTE commit mudou dentro do workspace, num commit novo —
   * os outros arquivos ficam como estão. Pros arquivos tocados, volta o
   * conteúdo pro que tinham no commit pai: criado por este commit → apaga;
   * apagado por ele → recria; renomeado → apaga o caminho novo e recria no
   * antigo com o conteúdo de antes. Não é um merge de 3 vias, e não checa
   * conflito (como pullWorkspaceAtCommit, outra operação que "volta no
   * tempo"): se outro commit depois também mexeu no MESMO arquivo, o revert
   * sobrescreve sem avisar — quem chama mostra o aviso antes de confirmar.
   */
  async revertCommit(
    sha: string,
    workspacePath: string
  ): Promise<{ ok: true; written: FileShas } | { ok: false; conflicts: string[] }> {
    const data = await this.commitWithFiles(sha);
    if (data.files.length >= COMMIT_FILES_MAX) {
      throw new Error(`This commit changed ${COMMIT_FILES_MAX} files or more, and GitHub does not list the rest. Nothing was reverted.`);
    }
    const parentSha: string | undefined = data?.parents?.[0]?.sha;
    if (!parentSha) throw new Error("This is the first commit — there is nothing before it to revert to.");

    const prefix = `${workspacePath.replace(/\/+$/, "")}/`;
    const inWorkspace = (p: string) => p.startsWith(prefix);
    const files = (Array.isArray(data?.files) ? data.files : []).filter(
      (f: any) => inWorkspace(String(f?.filename ?? "")) || inWorkspace(String(f?.previous_filename ?? ""))
    );
    if (files.length === 0) throw new Error("This commit didn't change any file in this workspace.");

    const read = async (path: string, ref: string) => (await this.getFile(path, ref))?.content ?? null;

    // A pasta do workspace nasceu de uma renomeação neste commit: apagar "o que
    // entrou" apagava o workspace inteiro do GitHub.
    const movedFrom = files.find((f: any) => f.status === "renamed" && inWorkspace(String(f.filename)) && !inWorkspace(String(f.previous_filename)));
    if (movedFrom && !(await this.workspaceListing(workspacePath, parentSha)).exists) {
      const oldName = String(movedFrom.previous_filename).split("/")[prefix.split("/").length - 2];
      throw new Error(`This commit renamed the workspace (it was "${oldName}"), so undoing it would delete every file here from GitHub. Nothing was reverted — to go back, rename the workspace.`);
    }

    const changes: { path: string; content?: unknown; delete?: boolean; noCheck?: boolean }[] = [];
    for (const f of files) {
      const filename = String(f.filename);
      const status: FileChange["status"] =
        f.status === "added" || f.status === "removed" || f.status === "renamed" ? f.status : "modified";
      const previous = status === "renamed" ? String(f.previous_filename ?? filename) : filename;
      const filenameIn = inWorkspace(filename);
      const previousIn = inWorkspace(previous);

      // Rename que atravessa a borda do workspace: só o lado de DENTRO é
      // nosso. O outro lado é de outro workspace (ou de fora de qualquer
      // um) — mexer nele apagaria/recriaria arquivo fora do que foi pedido.
      if (filenameIn && !previousIn) {
        // Visto de dentro do workspace, o arquivo só passou a existir.
        changes.push({ path: filename, delete: true, noCheck: true });
        continue;
      }
      if (previousIn && !filenameIn) {
        // Visto de dentro do workspace, o arquivo só deixou de existir.
        const before = await read(previous, parentSha);
        if (before !== null) changes.push({ path: previous, content: before, noCheck: true });
        continue;
      }

      // Os dois lados estão dentro (ou não é rename, e só existe um lado).
      const before = status === "added" ? null : await read(previous, parentSha);
      if (status === "renamed") changes.push({ path: filename, delete: true, noCheck: true });
      if (before === null) changes.push({ path: filename, delete: true, noCheck: true });
      else changes.push({ path: previous, content: before, noCheck: true });
    }

    const firstLine = String(data?.commit?.message ?? "").split("\n")[0];
    return this.commitFiles(changes, `Revert "${firstLine}" (${sha.slice(0, 7)})`, { remoteOnly: true });
  }

  async putFile(path: string, content: any, message: string, opts?: { force?: boolean }): Promise<void> {
    const targetUrl = this.repoUrl(path);
    try {
      const { sha, expected } = await this.shaForWrite(path, opts?.force);

      const encryptedString = await encryptData(content, this.passphrase ?? '');

      const encoded = btoa(
        encodeURIComponent(encryptedString).replace(/%([0-9A-F]{2})/g, (_, p1) =>
          String.fromCharCode(parseInt(p1, 16))
        )
      );

      const body: Record<string, unknown> = {
        message,
        content: encoded,
        branch: this.config.branch,
      };
      if (sha) body.sha = sha;

      const identity = await buildCommitIdentity();
      if (identity) {
        // GitHub aceita author/committer separados, mas aqui os dois são a
        // mesma pessoa — quem de fato clicou em Save/Push nesta máquina.
        body.author = identity;
        body.committer = identity;
      }

      const res = await githubRequest(targetUrl, {
        method: "PUT",
        headers: this.headers(),
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        // 409 = o sha não é mais o atual. 422 com um sha esperado é a mesma
        // coisa por outro caminho (o arquivo foi apagado ou recriado lá).
        if (res.status === 409 || (res.status === 422 && expected)) {
          throw new GitHubConflictError(path);
        }
        const rateLimit = rateLimitErrorFrom(res);
        if (rateLimit) throw rateLimit;
        const errBody = await res.json().catch(() => ({}));
        throw new Error(`HTTP ${res.status}${errBody.message ? `: ${errBody.message}` : ''}`);
      }

      // A versão que acabou de ser gravada é a nova "vista" — senão uma
      // segunda gravação do mesmo arquivo nesta sessão esbarraria no sha
      // antigo e acusaria conflito consigo mesma.
      const written = (await res.json().catch(() => null)) as any;
      // Sem o sha novo na resposta, o "visto" não é apagado: apagado, a
      // próxima gravação usava o sha ATUAL (getFileSha) e sobrescrevia sem
      // checar nada. Mantendo o antigo, no pior caso dá um conflito falso.
      if (written?.content?.sha) this.rememberSha(path, written.content.sha);
      // Gravado = local e remoto iguais neste arquivo (ver lib/remoteVersions).
      void recordSyncedShas(this.repoKey, { [path]: written?.content?.sha ?? null });
    } catch (err: any) {
      throw err;
    }
  }

  // ─── Vários arquivos num commit só (Git Data API) ────────────────────────
  //
  // A Contents API (putFile/deleteFile) cria UM commit por arquivo: um push
  // de 12 collections virava 12 commits, o histórico ficava ilegível, e uma
  // falha no meio deixava o GitHub com metade do push — cada laço de envio
  // carregava código só pra lembrar o que já tinha subido.
  //
  // Aqui o push inteiro vira uma árvore nova sobre o topo da branch e um
  // commit só. A ref só avança se ninguém tiver enviado no meio (sem force):
  // se alguém enviou, refaz em cima do novo topo — e se mexeram justamente
  // num arquivo deste push, para e devolve o conflito sem gravar NADA.

  private gitUrl(path: string) {
    return `${this.baseUrl}/repos/${this.config.owner}/${this.config.repo}/git${path}`;
  }

  private async gitJson<T>(path: string, init?: { method: string; body: unknown }): Promise<{ status: number; data: T | null; message?: string }> {
    const res = await githubRequest(this.gitUrl(path), {
      method: init?.method ?? "GET",
      headers: this.headers(),
      ...(init ? { body: JSON.stringify(init.body) } : {}),
    });
    if (!res.ok) {
      const rateLimit = rateLimitErrorFrom(res);
      if (rateLimit) throw rateLimit;
      const errBody = (await res.json().catch(() => ({}))) as any;
      // Quem chama decide o que fazer com 404/409/422 (branch vazia, ref
      // que andou); o resto vira erro com o status no texto (isAuthError).
      if ([404, 409, 422].includes(res.status)) return { status: res.status, data: null, message: errBody?.message };
      throw new Error(`HTTP ${res.status}${errBody?.message ? `: ${errBody.message}` : ""}`);
    }
    return { status: res.status, data: (await res.json()) as T };
  }

  /**
   * Grava e apaga arquivos num commit só.
   *
   * `noCheck`: o arquivo não passa pela checagem de versão (o catálogo de
   * marcadores, que o pull mescla em vez de revisar). Com `force` no
   * cliente, nada passa.
   *
   * `remoteOnly`: o que é gravado NÃO está aqui (reverter um commit). O arquivo
   * não conta como sincronizado, e o aviso de novidade no GitHub aparece.
   *
   * Devolve os paths em conflito sem gravar nada, ou o sha de cada arquivo
   * gravado. Repositório sem nenhum commit ainda: cai na Contents API, um
   * arquivo por vez, que é a única que cria o primeiro commit.
   */
  async commitFiles(
    changes: { path: string; content?: unknown; delete?: boolean; noCheck?: boolean }[],
    message: string,
    options: { remoteOnly?: boolean } = {}
  ): Promise<{ ok: true; written: FileShas } | { ok: false; conflicts: string[] }> {
    const writes = changes.filter((c) => !c.delete);
    const deletes = changes.filter((c) => c.delete);

    // "Cancelar" da Central: antes de mandar qualquer coisa.
    throwIfSyncCancelled();
    const head0 = await this.readHead();
    if (!head0.data) {
      // 409 = repositório ainda sem nenhum commit: só a Contents API cria o
      // primeiro. Qualquer outra resposta (404: branch que não existe, ou
      // token sem acesso ao repositório) é erro — cair no envio arquivo por
      // arquivo aqui fazia um commit por arquivo, sem a garantia de tudo ou
      // nada, e no fim falhava do mesmo jeito.
      if (head0.status === 409) return this.commitFilesOneByOne(changes, message);
      throw this.branchNotFound(head0.status);
    }

    // Cifra e cria cada blob UMA vez (o retry reaproveita) — e só dos
    // arquivos que mudaram de verdade (ver contentBySha).
    const blobs = new Map<string, string>();
    const prints = new Map(writes.map((w) => [w.path, contentPrint(w.content)]));
    const blobFor = async (w: { path: string; content?: unknown }) => {
      const known = blobs.get(w.path);
      if (known) return known;
      const encrypted = await encryptData(w.content, this.passphrase ?? "");
      const blob = await this.gitJson<{ sha: string }>("/blobs", {
        method: "POST",
        body: { content: encrypted, encoding: "utf-8" },
      });
      if (!blob.data) throw new Error(`HTTP ${blob.status} while uploading ${w.path}`);
      blobs.set(w.path, blob.data.sha);
      return blob.data.sha;
    };

    let headSha = head0.data.object.sha;

    for (let attempt = 0; attempt < 3; attempt++) {
      const commit = await this.gitJson<{ tree: { sha: string } }>(`/commits/${headSha}`);
      if (!commit.data) throw new Error(`HTTP ${commit.status} while reading ${this.config.branch}`);
      const baseTree = commit.data.tree.sha;

      // Versão de cada arquivo NESTE topo — a árvore dele numa chamada só
      // (sem ela, uma listagem por pasta).
      const current: FileShas = {};
      const headTree = await this.repoTree(baseTree);
      if (headTree) {
        for (const e of headTree) if (e.type === "blob") current[e.path] = e.sha;
      }
      const dirs = headTree ? new Set<string>() : new Set(changes.map((c) => c.path.slice(0, c.path.lastIndexOf("/"))));
      for (const dir of dirs) {
        // Strict: com a listagem falhando, todo arquivo parecia "mudado lá"
        // (conflito falso) e as exclusões eram puladas em silêncio.
        for (const item of await this.listDirectoryStrict(dir, headSha)) {
          if (item.type === "file" && item.sha) current[item.path] = item.sha;
        }
      }

      const conflicts: string[] = [];
      if (!this.options.force) {
        for (const c of changes) {
          if (c.noCheck) continue;
          const seen = seenShas.get(this.seenKey(c.path));
          if (seen !== undefined) {
            const remote = current[c.path];
            // Apagar um arquivo que o outro lado já apagou não é conflito —
            // os dois concordam no resultado (o arquivo não existir mais).
            // Sem este caso, remote fica undefined !== seen (sha antigo) e
            // virava conflito falso, obrigando a resolver manualmente algo
            // que já estava resolvido.
            if (remote !== seen && !(c.delete && remote === undefined)) conflicts.push(c.path);
          } else if (!c.delete && current[c.path] !== undefined) {
            // Nunca lido por este app, mas existe lá: alguém o criou depois
            // da última leitura (ex.: duas pessoas criando a mesma collection).
            // Gravar por cima apagaria o dele — vira conflito, e o merge do
            // push relê e decide (na segunda volta ele já foi lido).
            conflicts.push(c.path);
          }
        }
      }
      if (conflicts.length > 0) return { ok: false, conflicts };

      // O que já está lá com este mesmo conteúdo não entra no commit: fica a
      // versão de lá, e ela conta como gravada (é o que o GitHub tem).
      const unchanged = new Map<string, string>();
      for (const w of writes) {
        const there = current[w.path];
        if (there && contentBySha.get(there) === prints.get(w.path)) unchanged.set(w.path, there);
      }
      const toWrite = writes.filter((w) => !unchanged.has(w.path));
      // Em paralelo, poucos de cada vez: um workspace grande subia um arquivo
      // por vez. Um que falhe derruba o envio (os blobs soltos não aparecem
      // em lugar nenhum até o commit).
      const pending = [...toWrite];
      await Promise.all(
        Array.from({ length: Math.min(BLOB_UPLOAD_CONCURRENCY, pending.length) }, async () => {
          for (let next = pending.shift(); next; next = pending.shift()) await blobFor(next);
        })
      );
      const finish = async (extra: Record<string, string | null>) => {
        const written: FileShas = {};
        const recorded: Record<string, string | null> = { ...extra };
        for (const w of writes) {
          const sha = unchanged.get(w.path) ?? blobs.get(w.path)!;
          written[w.path] = sha;
          recorded[w.path] = sha;
          this.rememberSha(w.path, sha);
          rememberContent(sha, w.content);
          if (!unchanged.has(w.path)) rememberRecentWrite(this.repoKey, w.path, sha, current[w.path]);
        }
        if (!options.remoteOnly) await recordSyncedShas(this.repoKey, recorded);
        return { ok: true as const, written };
      };

      const tree = [
        ...toWrite.map((w) => ({ path: w.path, mode: "100644", type: "blob", sha: blobs.get(w.path)! })),
        // Apagar o que já não existe lá daria erro na árvore — e o efeito
        // desejado já está feito.
        ...deletes
          .filter((d) => current[d.path])
          .map((d) => ({ path: d.path, mode: "100644", type: "blob", sha: null })),
      ];
      // Nada mudou de verdade: sem commit vazio.
      // As exclusões já estavam feitas lá: registra, senão continuariam
      // contando como "removido no GitHub".
      if (tree.length === 0) return finish(Object.fromEntries(deletes.map((d) => [d.path, null])));
      const movedTo = await this.commitTree(headSha, baseTree, tree, message);
      if (movedTo === null) {
        const gone: Record<string, null> = {};
        for (const d of deletes) {
          gone[d.path] = null;
          this.rememberSha(d.path, undefined);
          rememberRecentWrite(this.repoKey, d.path, null, current[d.path]);
        }
        return finish(gone);
      }
      // Alguém enviou no meio: de novo em cima do novo topo — a checagem acima
      // pega o caso em que essa pessoa mexeu num arquivo deste push.
      headSha = movedTo;
    }

    throw new Error("GitHub kept changing while pushing — try again in a moment.");
  }

  /**
   * Muda uma pasta de nome num commit só, sem baixar nada: os mesmos blobs, em
   * outro caminho, a partir do topo DAQUELE commit. Relendo e regravando cada
   * arquivo, o que alguém enviasse no meio ficava pra trás na pasta antiga ou
   * era trocado pela versão lida antes.
   */
  async moveFolder(from: string, to: string, message: string): Promise<"moved" | "nothing" | "exists"> {
    const head = await this.readHead();
    if (head.status === 409) return "nothing"; // repositório sem nenhum commit
    if (!head.data) throw this.branchNotFound(head.status);
    let headSha = head.data.object.sha;

    for (let attempt = 0; attempt < 3; attempt++) {
      const files = await this.listAllFilesRecursive(from, headSha);
      if (files.length === 0) return "nothing";
      if ((await this.listAllFilesRecursive(to, headSha)).length > 0) return "exists";
      const commit = await this.gitJson<{ tree: { sha: string } }>(`/commits/${headSha}`);
      if (!commit.data) throw new Error(`HTTP ${commit.status} while reading ${this.config.branch}`);

      const moves = files.map((f) => ({ old: f.path, path: `${to}${f.path.slice(from.length)}`, sha: f.sha! }));
      const movedTo = await this.commitTree(
        headSha,
        commit.data.tree.sha,
        moves.flatMap((m) => [
          { path: m.path, mode: "100644", type: "blob", sha: m.sha },
          { path: m.old, mode: "100644", type: "blob", sha: null },
        ]),
        message
      );
      if (movedTo !== null) {
        headSha = movedTo;
        continue;
      }
      // A versão vista e a sincronizada vão junto como estavam: o que um colega
      // tinha enviado e ainda não chegou aqui continua sendo novidade.
      const synced = await loadSyncedShas(this.repoKey);
      const changes: Record<string, string | null> = {};
      for (const m of moves) {
        this.rememberSha(m.path, seenShas.get(this.seenKey(m.old)));
        this.rememberSha(m.old, undefined);
        rememberRecentWrite(this.repoKey, m.path, m.sha);
        rememberRecentWrite(this.repoKey, m.old, null, m.sha);
        if (synced[m.old]) changes[m.path] = synced[m.old];
        changes[m.old] = null;
      }
      await recordSyncedShas(this.repoKey, changes, { remoteToo: false });
      return "moved";
    }

    throw new Error("GitHub kept changing while renaming — try again in a moment.");
  }

  /**
   * Troca a senha do time: regrava com `next` tudo o que está cifrado sob
   * `root` (todos os workspaces), num commit só. Um arquivo que a senha atual
   * não abre cancela tudo: ele ficaria ilegível pra quem só tem a nova. O que
   * não foi cifrado pelo app (texto puro) não é tocado.
   *
   * Só a cifra muda: o que um colega enviou e ainda não chegou aqui continua
   * sendo novidade. Devolve quantos arquivos foram regravados.
   */
  async changePassphrase(root: string, next: string, message: string): Promise<number> {
    const head = await this.readHead();
    if (head.status === 409) return 0; // repositório sem nenhum commit
    if (!head.data) throw this.branchNotFound(head.status);
    let headSha = head.data.object.sha;
    // sha de antes → conteúdo e sha novo; null = não é cifrado pelo app.
    const recoded = new Map<string, { content: unknown; sha: string } | null>();

    for (let attempt = 0; attempt < 3; attempt++) {
      const commit = await this.gitJson<{ tree: { sha: string } }>(`/commits/${headSha}`);
      if (!commit.data) throw new Error(`HTTP ${commit.status} while reading ${this.config.branch}`);
      const tree = await this.repoTree(commit.data.tree.sha);
      if (!tree) throw new Error("The repository is too large to list at once. Nothing was changed.");
      const files = tree.filter((e) => e.type === "blob" && e.path.startsWith(`${root}/`) && /\.json$/i.test(e.path));

      // Tudo lido antes de gravar qualquer coisa.
      const fresh = files.filter((f) => !recoded.has(f.sha));
      const opened = await settledInPool(fresh, (f) => this.openEncrypted(f.sha), BLOB_UPLOAD_CONCURRENCY);
      const locked: string[] = [];
      opened.forEach((o, i) => {
        if (o.status === "fulfilled") return;
        if (!(o.reason instanceof WrongPassphraseError)) throw o.reason;
        locked.push(fresh[i].path);
      });
      if (locked.length > 0) {
        throw new Error(`The current passphrase does not open ${locked.length} file(s): ${locked.join(", ")}. Nothing was changed.`);
      }
      const saved = await settledInPool(
        fresh,
        async (f) => {
          const o = opened[fresh.indexOf(f)];
          const file = o.status === "fulfilled" ? o.value : null;
          if (!file) return void recoded.set(f.sha, null);
          const blob = await this.gitJson<{ sha: string }>("/blobs", {
            method: "POST",
            body: { content: await encryptData(file.content, next), encoding: "utf-8" },
          });
          if (!blob.data) throw new Error(`HTTP ${blob.status} while uploading ${f.path}`);
          recoded.set(f.sha, { content: file.content, sha: blob.data.sha });
        },
        BLOB_UPLOAD_CONCURRENCY
      );
      for (const s of saved) if (s.status === "rejected") throw s.reason;

      const changes = files.flatMap((f) => {
        const to = recoded.get(f.sha);
        return to ? [{ path: f.path, old: f.sha, ...to }] : [];
      });
      if (changes.length === 0) return 0;
      const movedTo = await this.commitTree(
        headSha,
        commit.data.tree.sha,
        changes.map((c) => ({ path: c.path, mode: "100644", type: "blob", sha: c.sha })),
        message
      );
      if (movedTo !== null) {
        headSha = movedTo;
        continue;
      }
      const synced = await loadSyncedShas(this.repoKey);
      const same: Record<string, string> = {};
      for (const c of changes) {
        if (seenShas.get(this.seenKey(c.path)) === c.old) this.rememberSha(c.path, c.sha);
        if (synced[c.path] === c.old) same[c.path] = c.sha;
        rememberRecentWrite(this.repoKey, c.path, c.sha, c.old);
      }
      await recordSyncedShas(this.repoKey, same);
      return changes.length;
    }

    throw new Error("GitHub kept changing while changing the passphrase — nothing was changed. Try again in a moment.");
  }

  /** O conteúdo de um blob cifrado pelo app; `null` = não é (texto puro, arquivo de outra coisa). */
  private async openEncrypted(sha: string): Promise<{ content: unknown } | null> {
    const raw = this.decodeBase64ToUtf8(await this.fetchBlobContent(sha));
    if (isV2(raw)) return { content: await decryptData(raw, this.passphrase) };
    // Formato antigo: a chave é fixa. Se não abre com ela, não é nosso.
    return decryptData(raw, this.passphrase).then((content) => ({ content }), () => null);
  }

  // Segmento a segmento: uma branch "feature/x" é o caminho heads/feature/x na
  // rota da ref. Codificada inteira ("feature%2Fx"), a rota não acha a branch.
  private get branchPath(): string {
    return this.config.branch.split("/").map(encodeURIComponent).join("/");
  }

  private readHead() {
    return this.gitJson<{ object: { sha: string } }>(`/ref/heads/${this.branchPath}`);
  }

  /**
   * Cria o commit em cima de `headSha` e avança a branch, sem force. `null` =
   * feito; um sha = alguém enviou no meio, e este é o topo de agora.
   */
  private async commitTree(
    headSha: string,
    baseTree: string,
    tree: { path: string; mode: string; type: string; sha: string | null }[],
    message: string
  ): Promise<string | null> {
    // Último ponto seguro: até aqui nada mudou no GitHub (os blobs soltos não
    // aparecem em lugar nenhum). Depois do commit, o envio está feito.
    throwIfSyncCancelled();
    const identity = await buildCommitIdentity();

    const newTree = await this.gitJson<{ sha: string }>("/trees", {
      method: "POST",
      body: { base_tree: baseTree, tree },
    });
    if (!newTree.data) throw new Error(`HTTP ${newTree.status} while building the commit`);

    const newCommit = await this.gitJson<{ sha: string }>("/commits", {
      method: "POST",
      body: {
        message,
        tree: newTree.data.sha,
        parents: [headSha],
        ...(identity ? { author: identity, committer: identity } : {}),
      },
    });
    if (!newCommit.data) throw new Error(`HTTP ${newCommit.status} while creating the commit`);
    const newSha = newCommit.data.sha;

    const moved = await this.gitJson<unknown>(`/refs/heads/${this.branchPath}`, {
      method: "PATCH",
      body: { sha: newSha, force: false },
    }).catch(async (e) => {
      // A resposta se perdeu, mas a branch pode ter andado. Dado como falha,
      // o que subiu voltaria no próximo sync como mudança de outra pessoa.
      const now = await this.readHead().catch(() => null);
      if (now?.data?.object.sha !== newSha) throw e;
      return { status: 200, data: {}, message: undefined };
    });
    if (moved.data) return null;

    const head = await this.readHead();
    if (!head.data) throw new Error(`HTTP ${head.status} while reading ${this.config.branch}`);
    const now = head.data.object.sha;
    // O 422 é o mesmo pra "alguém enviou no meio" e pra uma regra do repositório
    // (branch protegida). Na regra a branch não andou, e tentar de novo não adianta.
    if (now === headSha && moved.message && !/fast.?forward/i.test(moved.message)) {
      throw new Error(
        `GitHub refused to update the branch "${this.config.branch}" (HTTP ${moved.status}): ${moved.message.replace(/\s+/g, " ").trim()}`
      );
    }
    return now;
  }

  /** Caminho antigo, arquivo por arquivo — só pra repositório sem commit. */
  private async commitFilesOneByOne(
    changes: { path: string; content?: unknown; delete?: boolean; noCheck?: boolean }[],
    message: string
  ): Promise<{ ok: true; written: FileShas } | { ok: false; conflicts: string[] }> {
    const conflicts: string[] = [];
    for (const c of changes) {
      throwIfSyncCancelled();
      try {
        if (c.delete) await this.deleteFile(c.path, message);
        else await this.putFile(c.path, c.content, message, { force: c.noCheck });
      } catch (e) {
        if (e instanceof GitHubConflictError) conflicts.push(c.path);
        else throw e;
      }
    }
    return conflicts.length > 0 ? { ok: false, conflicts } : { ok: true, written: {} };
  }

  async deleteFile(path: string, message: string): Promise<void> {
    const targetUrl = this.repoUrl(path);
    try {
      const metaRes = await githubRequest(
        `${targetUrl}?ref=${encodeURIComponent(this.config.branch)}`,
        { method: "GET", headers: this.headers() }
      );

      if (metaRes.status === 404) {
        // Já não existia: o efeito é o mesmo de ter apagado.
        void recordSyncedShas(this.repoKey, { [path]: null });
        return;
      }

      if (!metaRes.ok) throw rateLimitErrorFrom(metaRes) ?? new Error(`HTTP ${metaRes.status}`);

      const metaData = (await metaRes.json()) as any;
      const sha = metaData.sha;
      if (!sha) return;

      const deleteBody: Record<string, unknown> = { message, sha, branch: this.config.branch };
      const identity = await buildCommitIdentity();
      if (identity) {
        deleteBody.author = identity;
        deleteBody.committer = identity;
      }

      const res = await githubRequest(targetUrl, {
        method: "DELETE",
        headers: this.headers(),
        body: JSON.stringify(deleteBody),
      });

      if (!res.ok) {
        const rateLimit = rateLimitErrorFrom(res);
        if (rateLimit) throw rateLimit;
        const errJson = (await res.json().catch(() => ({}))) as any;
        // Com o status no texto: é por ele que o aviso de token inválido
        // (HTTP 401) é reconhecido — só "Bad credentials" passava batido.
        throw new Error(`HTTP ${res.status}${errJson.message ? `: ${errJson.message}` : ""}`);
      }
      this.rememberSha(path, undefined);
      void recordSyncedShas(this.repoKey, { [path]: null });
    } catch (err: any) {
      throw err;
    }
  }
  
}

// O que esta máquina gravou há pouco, por arquivo (ver getFile, modo prévia).
// 2 minutos: bem mais que o atraso da API, e curto o bastante pra não
// esconder por muito tempo a mudança de um colega que viesse logo depois.
export const RECENT_WRITE_MS = 120_000;
// A API do GitHub não lista mais que isto num commit.
const COMMIT_FILES_MAX = 3000;
// sha = gravado; null = apagado.
// ─── Conteúdo de cada versão de arquivo (pelo sha do blob) ──────────────
//
// A cifra sorteia o IV a cada gravação: o MESMO conteúdo vira outro texto e
// outro blob. Todo push do workspace inteiro regravava TODOS os arquivos —
// o "quem mudou" (último commit do arquivo) passava a ser quem enviou por
// último qualquer coisa, o histórico de cada collection enchia de commits
// que não a mudaram, e cada arquivo custava um upload.
//
// Aqui fica, por sha, a impressão do conteúdo já decifrado (lido ou
// gravado daqui). Um arquivo cujo conteúdo é o mesmo da versão que está lá
// não é regravado. Sha de blob nunca muda de conteúdo, então não há o que
// invalidar; o limite é só pra não crescer sem fim.
const CONTENT_BY_SHA_MAX = 2000;
const contentBySha = new Map<string, string>();

/** JSON com as chaves em ordem: a mesma impressão pro mesmo conteúdo. */
export function contentPrint(value: unknown): string {
  const seen = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(seen);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        const inner = (v as Record<string, unknown>)[key];
        if (inner !== undefined) out[key] = seen(inner);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(seen(value) ?? null);
}

export function rememberContent(sha: string | undefined, content: unknown) {
  if (!sha) return;
  contentBySha.delete(sha);
  contentBySha.set(sha, contentPrint(content));
  while (contentBySha.size > CONTENT_BY_SHA_MAX) contentBySha.delete(contentBySha.keys().next().value as string);
}

/** Pros testes. */
export function clearContentCache() {
  contentBySha.clear();
}

// before = as versões de antes dela, que uma leitura atrasada ainda pode trazer.
export const recentWrites = new Map<string, { sha: string | null; at: number; before: (string | null)[] }>();
export function rememberRecentWrite(repoKey: string, path: string, sha: string | null, replaced?: string) {
  const key = `${repoKey}|${path}`;
  const last = recentWrites.get(key);
  const recent = last && Date.now() - last.at < RECENT_WRITE_MS ? [...last.before, last.sha] : [];
  recentWrites.set(key, { sha, at: Date.now(), before: [...recent, replaced ?? null] });
}
/**
 * A listagem traz uma versão que não é a gravada daqui nem uma de antes dela:
 * um colega enviou depois. A prévia volta a ler o que está lá — antes, a
 * mudança dele ficava escondida por 2 minutos.
 */
export function forgetSupersededWrites(repoKey: string, listed: FileShas) {
  for (const [path, sha] of Object.entries(listed)) {
    const entry = recentWrites.get(`${repoKey}|${path}`);
    if (entry && entry.sha !== sha && !entry.before.includes(sha)) recentWrites.delete(`${repoKey}|${path}`);
  }
}
/** `sha` é uma versão que a gravação recente daqui substituiu? (leitura atrasada) */
function isVersionBeforeWrite(repoKey: string, path: string, sha: string | undefined): boolean {
  return !!sha && !!recentWrites.get(`${repoKey}|${path}`)?.before.includes(sha);
}
export function recentWriteOf(repoKey: string, path: string): string | null | undefined {
  const entry = recentWrites.get(`${repoKey}|${path}`);
  return entry && Date.now() - entry.at < RECENT_WRITE_MS ? entry.sha : undefined;
}
