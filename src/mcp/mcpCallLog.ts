// ─────────────────────────────────────────────────────────────────────────
// Registro das chamadas do MCP — pra achar problema sem adivinhar.
//
// Cada chamada (as últimas 300): quem chamou, qual ferramenta, os argumentos
// SEM segredos (resumo + versão completa pra abrir), duração, o que ela
// devolveu (resumo), e o erro com código e dica. Cada uma tem um callId, o
// mesmo que vai na mensagem de erro pro agente — "a chamada #142 falhou" se
// acha aqui. Mais os contadores por ferramenta (chamadas, erros, tempo médio
// e máximo).
//
// Fica guardado entre aberturas do app (localStorage): o "o que o agente fez
// ontem?" não pode depender de o DevFlow não ter sido fechado. Por isso tudo
// que entra aqui passa pela limpeza de segredos ANTES de ser gravado.
// ─────────────────────────────────────────────────────────────────────────

export type CallOutcome = 'running' | 'ok' | 'error' | 'timeout' | 'rejected' | 'interrupted';

export interface McpCallEntry {
  callId: string;
  at: number;
  sessionKey: string;
  client: string;
  tool: string;
  /** Resumo de uma linha dos argumentos (sem segredos). */
  args: string;
  /** Argumentos completos em JSON, com segredos mascarados e textos longos cortados. */
  detail?: string;
  ms?: number;
  outcome: CallOutcome;
  /** Resumo do que a ferramenta devolveu (nomes, contagens), sem segredos. */
  result?: string;
  error?: string;
  code?: ErrorCode;
  hint?: string;
  /** Terminou depois de o Rust ter respondido TIMEOUT ao cliente: o efeito aconteceu. */
  lateAfterTimeout?: boolean;
  /** Chave dos argumentos COMPLETOS (ver argsKey): é o que diz se duas chamadas são iguais. */
  argsKey?: string;
}

export interface ToolStat {
  calls: number;
  errors: number;
  totalMs: number;
  maxMs?: number;
}

export interface McpCallLog {
  entries: McpCallEntry[];
  stats: Record<string, ToolStat>;
}

export const EMPTY_CALL_LOG: McpCallLog = { entries: [], stats: {} };
export const MAX_ENTRIES = 300;
/** Acima disto a chamada aparece como lenta. */
export const SLOW_MS = 10_000;

export type CallLogAction =
  | { type: 'start'; entry: Omit<McpCallEntry, 'outcome'> }
  | {
      type: 'end';
      callId: string;
      at: number;
      ok: boolean;
      error?: string;
      code?: ErrorCode;
      hint?: string;
      result?: string;
      /** Força o resultado (ex.: o usuário negou — não é "error", é "rejected"). */
      outcome?: CallOutcome;
    }
  | { type: 'timeout'; callId: string; at: number }
  | { type: 'rejected'; at: number; client: string; reason: string }
  | { type: 'reset' };

function bump(stats: Record<string, ToolStat>, tool: string, ms: number, failed: boolean): Record<string, ToolStat> {
  const current = stats[tool] ?? { calls: 0, errors: 0, totalMs: 0, maxMs: 0 };
  return {
    ...stats,
    [tool]: {
      calls: current.calls + 1,
      errors: current.errors + (failed ? 1 : 0),
      totalMs: current.totalMs + ms,
      maxMs: Math.max(current.maxMs ?? 0, ms),
    },
  };
}

export function callLogReducer(state: McpCallLog, action: CallLogAction): McpCallLog {
  switch (action.type) {
    case 'reset':
      return EMPTY_CALL_LOG;
    case 'start':
      return { ...state, entries: [{ ...action.entry, outcome: 'running' as const }, ...state.entries].slice(0, MAX_ENTRIES) };
    case 'end': {
      // Só a que está rodando: um número igual de uma abertura anterior do
      // app era sobrescrito com o resultado da nova (e o erro antigo sumia).
      const running = state.entries.find(e => e.callId === action.callId && e.outcome === 'running');
      // A janela terminou depois do TIMEOUT: antes o fim era descartado e a entrada
      // ficava "timeout" para sempre, mesmo com a request criada ou o flow rodado.
      const late = running ? undefined : state.entries.find(e => e.callId === action.callId && e.outcome === 'timeout');
      const entry = running ?? late;
      if (!entry) return state;
      const ms = action.at - entry.at;
      const done: McpCallEntry = {
        ...entry,
        // O erro era o do TIMEOUT; o resultado real o substitui.
        ...(late ? { error: undefined, code: undefined, hint: undefined } : {}),
        ms,
        outcome: action.outcome ?? (action.ok ? 'ok' : 'error'),
        ...(late ? { lateAfterTimeout: true } : {}),
        ...(action.result ? { result: action.result } : {}),
        ...(action.ok ? {} : { error: action.error, code: action.code, hint: action.hint }),
      };
      const stats = late
        ? // O timeout já contou a chamada (como erro): só corrige o erro e o tempo.
          (() => {
            const current = state.stats[entry.tool];
            if (!current) return state.stats;
            return {
              ...state.stats,
              [entry.tool]: {
                ...current,
                errors: Math.max(0, current.errors - (action.ok ? 1 : 0)),
                totalMs: current.totalMs + (ms - (entry.ms ?? 0)),
                maxMs: Math.max(current.maxMs ?? 0, ms),
              },
            };
          })()
        : bump(state.stats, entry.tool, ms, !action.ok);
      return { entries: state.entries.map(e => (e === entry ? done : e)), stats };
    }
    case 'timeout': {
      const entry = state.entries.find(e => e.callId === action.callId && e.outcome === 'running');
      if (!entry || entry.outcome !== 'running') return state;
      const ms = action.at - entry.at;
      return {
        entries: state.entries.map(e =>
          e === entry
            ? {
                ...e,
                ms,
                outcome: 'timeout' as const,
                code: 'TIMEOUT' as const,
                error: 'The app window stopped answering (120 s without sign of life).',
                hint: classifyError('timeout').hint,
              }
            : e
        ),
        stats: bump(state.stats, entry.tool, ms, true),
      };
    }
    case 'rejected': {
      // Duas recusas no mesmo milissegundo (cliente reconectando) ganhavam o
      // mesmo id: uma escondia a outra na lista.
      const base = `r${action.at}`;
      const same = state.entries.filter(e => e.callId === base || e.callId.startsWith(`${base}-`)).length;
      return {
        ...state,
        entries: [
          {
            callId: same ? `${base}-${same + 1}` : base,
            at: action.at,
            sessionKey: '',
            client: action.client,
            tool: '(refused)',
            args: '',
            outcome: 'rejected' as const,
            code: 'STALE_TOKEN' as const,
            error: `Refused: ${action.reason} token`,
            hint: STALE_TOKEN_HINT,
          },
          ...state.entries,
        ].slice(0, MAX_ENTRIES),
      };
    }
  }
}

// ── Limpeza de segredos ──
//
// Duas camadas: pelo NOME (campo "token", "password"… vira •••) e pelo
// CONTEÚDO (um "Bearer eyJ…" dentro de um header ou de um body, um
// "?api_key=…" numa URL). Referência a variável ({{token}}) não é segredo
// e fica — é o que diz de onde o valor sai.

// Nome de CAMPO dos argumentos que guarda credencial. Inclui as chaves de
// assinatura (Ocp-Apim-Subscription-Key, accessKey, privateKey) e sessão —
// antes escapavam e iam pro disco em texto puro.
const SECRET_KEY = /token|secret|password|passwd|pwd|passphrase|credential|cvv|cvc|security[-_]?code|card[-_]?number|account[-_]?number|senha|authorization|cookie|session|signature|api[-_]?key|private[-_]?key|access[-_]?key|subscription[-_]?key|client[-_]?secret/i;
// Nome de header/variável num par {key, value}: a mesma regra do resto do
// MCP (redactSecrets) — "key", "auth", "session" no nome já bastam.
const PAIR_SECRET = /auth|token|key|secret|password|passwd|pwd|passphrase|credential|cvv|cvc|security[-_]?code|card[-_]?number|account[-_]?number|senha|cookie|session|signature/i;
const BULKY_KEY = /^(body|code|preRequestScript|postResponseScript|script|scripts|preRequest|postResponse)$/;
const MASK = '•••';

// Campo JSON de credencial ou de cartão: pelo FIM do nome ("userPassword",
// "creditCardNumber"), pra "tokenType" e "passwordPolicy" continuarem visíveis.
// O "{{nome}}" fica: é ele que diz de onde vem o valor.
const SECRET_FIELD =
  '[\\w.-]{0,60}(?:password|passwd|pwd|passphrase|senha|secret|credential|token|authorization|(?:api|subscription|access|private)[-_]?key|cvv2?|cvc2?|security[-_]?code|(?:card|account)[-_]?number)|(?:user|card)?[-_]?pin';

const SCRUBS: Array<[RegExp, string]> = [
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, MASK],
  [/([?&;](?:access_?token|id_?token|token|api[_-]?key|apikey|key|secret|client_?secret|password|pwd|sig|signature|subscription[-_]?key|access[-_]?key)=)(?!\{\{)[^&\s"'#]+/gi, `$1${MASK}`],
  // Também sem a aspa do fim: um corpo cortado no meio do token (os runs guardam
  // só o começo da resposta) deixava o pedaço à mostra.
  [new RegExp(`("(?:${SECRET_FIELD})"\\s*:\\s*")(?!\\{\\{)(?:[^"\\\\]|\\\\.)+("|\\\\?$)`, 'gi'), `$1${MASK}$2`],
  // O mesmo campo com número ("cvv": 123). Entre aspas, pro JSON continuar válido.
  [new RegExp(`("(?:${SECRET_FIELD})"\\s*:\\s*)-?\\d[\\d.]*`, 'gi'), `$1"${MASK}"`],
  // "Ocp-Apim-Subscription-Key: abc" / "x-api-key=abc" em texto livre (cURL, log).
  [/(\b(?:ocp-apim-)?(?:subscription|access|api)[-_]?key\s*[:=]\s*)(?!\{\{)["']?[^\s"',&]+/gi, `$1${MASK}`],
];

/** Tira segredo reconhecível de um texto livre (URL, header, body). */
export function scrubText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SCRUBS) out = out.replace(pattern, replacement);
  return out;
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function shortValue(key: string, value: unknown): string {
  if (SECRET_KEY.test(key)) return MASK;
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') {
    if (BULKY_KEY.test(key)) return `<${value.length} chars>`;
    return JSON.stringify(cut(value, 60));
  }
  if (Array.isArray(value)) return `[${value.length}]`;
  if (typeof value === 'object') return `{${Object.keys(value as object).slice(0, 4).join(', ')}${Object.keys(value as object).length > 4 ? ', …' : ''}}`;
  return String(value);
}

/** "requestId: "abc…", url: "{{base}}/x", body: <120 chars>, headers: [2]" — nunca valores de segredo. */
export function summarizeArgs(args: unknown): string {
  if (!args || typeof args !== 'object') return '';
  return scrubText(
    Object.entries(args as Record<string, unknown>)
      .map(([key, value]) => `${key}: ${shortValue(key, value)}`)
      .join(', ')
  ).slice(0, 300);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object)
      .sort()
      .map(k => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

/**
 * Chave dos argumentos completos (FNV-1a do JSON em ordem estável, sem o confirmRerun):
 * o resumo da tela corta textos em 60 caracteres e listas viram "[n]" — dois flows
 * passados pelo caminho davam o mesmo resumo e o segundo era recusado como repetição.
 * Só o hash fica guardado, nunca os valores.
 */
export function argsKey(args: unknown): string {
  const plain = args && typeof args === 'object' && !Array.isArray(args) ? { ...(args as Record<string, unknown>) } : args;
  if (plain && typeof plain === 'object' && !Array.isArray(plain)) delete (plain as Record<string, unknown>).confirmRerun;
  const text = stableJson(plain ?? {});
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16)}:${text.length}`;
}

function maskDeep(value: unknown, key: string, depth: number): unknown {
  if (SECRET_KEY.test(key) && value !== '' && value != null) {
    return typeof value === 'string' && /^\s*\{\{[^{}]+\}\}\s*$/.test(value) ? value : MASK;
  }
  if (typeof value === 'string') {
    const limit = BULKY_KEY.test(key) ? 300 : 500;
    return scrubText(value.length > limit ? `${value.slice(0, limit)}… <${value.length} chars>` : value);
  }
  if (Array.isArray(value)) {
    if (depth > 4) return `[${value.length}]`;
    const shown = value.slice(0, 25).map(v => maskDeep(v, '', depth + 1));
    return value.length > 25 ? [...shown, `… ${value.length - 25} more`] : shown;
  }
  if (value && typeof value === 'object') {
    if (depth > 4) return '{…}';
    const obj = value as Record<string, unknown>;
    // Par {key, value} (header, variável): quem diz se é segredo é o "key".
    const pairSecret = typeof obj.key === 'string' && PAIR_SECRET.test(obj.key);
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, pairSecret && k === 'value' ? maskDeep(v, 'token', depth + 1) : maskDeep(v, k, depth + 1)])
    );
  }
  return value;
}

/** Argumentos completos pra abrir no painel: JSON legível, sem segredos, com textos longos cortados. */
export function detailArgs(args: unknown): string {
  if (!args || typeof args !== 'object' || Object.keys(args as object).length === 0) return '';
  return cut(JSON.stringify(maskDeep(args, '', 0), null, 2), 4000);
}

const NAME_KEYS = ['name', 'folderName', 'requestName', 'folder', 'path', 'workspace', 'environment'];
const LABEL_KEYS = /^(status|action|outcome|method|state|code)$/;

/**
 * Resumo do que voltou: nome do que foi criado/mexido, números e tamanhos de
 * lista ("folderName: "Flow 12", steps: [6], completed: 6, failed: 0").
 * Nada de corpo de resposta — só o que diz se deu certo.
 */
export function summarizeResult(result: unknown): string {
  if (result === null || result === undefined) return '';
  if (typeof result !== 'object') return scrubText(cut(String(result), 160));
  if (Array.isArray(result)) return `${result.length} items`;
  const r = result as Record<string, unknown>;
  const parts: string[] = [];
  const name = NAME_KEYS.find(k => typeof r[k] === 'string' && r[k]);
  if (name) parts.push(`${name}: ${JSON.stringify(cut(String(r[name]), 60))}`);
  for (const [key, value] of Object.entries(r)) {
    if (parts.length >= 7) break;
    if (key === name || SECRET_KEY.test(key)) continue;
    if (typeof value === 'number' || typeof value === 'boolean') parts.push(`${key}: ${value}`);
    else if (Array.isArray(value)) parts.push(`${key}: [${value.length}]`);
    else if (typeof value === 'string' && LABEL_KEYS.test(key) && value.length <= 40) parts.push(`${key}: ${JSON.stringify(value)}`);
  }
  return scrubText(parts.join(', ')).slice(0, 240);
}

// ── Guardado entre aberturas ──

const STORAGE_KEY = 'devflow_mcp_call_log';
/** Só as mais recentes levam os argumentos completos pro disco — o resto fica com o resumo. */
const DETAIL_KEPT = 100;
export const INTERRUPTED_ERROR = 'DevFlow was closed while this call was running.';

export function loadCallLog(): McpCallLog {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_CALL_LOG;
    const parsed = JSON.parse(raw) as Partial<McpCallLog>;
    if (!Array.isArray(parsed.entries)) return EMPTY_CALL_LOG;
    const entries = parsed.entries
      .filter(e => e && typeof e.callId === 'string' && typeof e.tool === 'string' && typeof e.at === 'number')
      .slice(0, MAX_ENTRIES)
      // Rodando quando o app fechou: nunca vai terminar.
      .map(e => (e.outcome === 'running' ? { ...e, outcome: 'interrupted' as const, error: INTERRUPTED_ERROR } : e));
    // Contador estragado (arquivo mexido, versão antiga) mostraria "NaN ms".
    const isStat = (s: unknown): s is ToolStat => {
      const v = s as ToolStat;
      return !!v && [v.calls, v.errors, v.totalMs].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0);
    };
    const stats = Object.fromEntries(
      Object.entries(parsed.stats && typeof parsed.stats === 'object' ? parsed.stats : {}).filter(([, s]) => isStat(s))
    ) as Record<string, ToolStat>;
    return { entries, stats };
  } catch {
    return EMPTY_CALL_LOG;
  }
}

export function saveCallLog(log: McpCallLog) {
  try {
    const entries = log.entries.map((e, i) => (i < DETAIL_KEPT || !e.detail ? e : { ...e, detail: undefined }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ entries, stats: log.stats }));
  } catch {
    // Sem storage (ou cheio): o registro vale até fechar o app.
  }
}

export function clearSavedCallLog() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nada a fazer
  }
}

// ── Texto pra colar num chat / bug ──

export function formatCall(e: McpCallEntry, extra?: { changed?: number }): string {
  const when = new Date(e.at).toISOString().replace('T', ' ').slice(0, 19);
  const lines = [
    `#${e.callId} ${when} ${e.tool} (${e.client}) — ${e.outcome}${e.code && e.outcome !== 'ok' ? ` [${e.code}]` : ''}${e.ms !== undefined ? ` · ${e.ms} ms` : ''}`,
  ];
  if (e.args) lines.push(`  args: ${e.args}`);
  if (e.result) lines.push(`  result: ${e.result}`);
  if (extra?.changed) lines.push(`  changed: ${extra.changed} item(s)`);
  if (e.error) lines.push(`  error: ${e.error}`);
  if (e.hint) lines.push(`  hint: ${e.hint}`);
  return lines.join('\n');
}

// ── Código e dica de cada erro de ferramenta ──

/** Todos os códigos que uma ferramenta pode devolver — as instructions do servidor listam estes. */
export const ERROR_CODES = ['NOT_FOUND', 'AMBIGUOUS', 'WRONG_WORKSPACE', 'VALIDATION', 'TIMEOUT', 'STALE_TOKEN', 'NOT_ALLOWED', 'RUNTIME'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

// Vale pros dois clientes: antes mandava o Azul EngAI abrir "sessão nova do Claude Code".
const STALE_TOKEN_HINT =
  'Ask the user to start a new session of their AI client (Claude Code: open a NEW session, not /mcp reconnect; Azul EngAI: restart it or reload its devflow MCP server). Never regenerate the token for this.';

const RULES: Array<[RegExp, ErrorCode, string]> = [
  // Cancelado pelo cliente (Esc): quem parou foi o usuário — não tentar de novo sozinho.
  // Login não concluído / campo do token que o usuário precisa ajustar: também é com ele.
  [
    /^NOT_APPROVED|turned off|looks like production|confirmProduction|confirmRerun|Cancelled by the client|Sign-in was not completed|is not a variable\. Ask the user/i,
    'NOT_ALLOWED',
    'Ask the user explicitly; do not work around it.',
  ],
  [/open workspace|workspace ".*" is open|for the workspace/i, 'WRONG_WORKSPACE', 'Ask the user to open the right workspace in DevFlow, then call again.'],
  [/matches \d+ (requests|folders)|ambiguous/i, 'AMBIGUOUS', 'Pick one of the listed ids (or ask the user) and call again with that id.'],
  [/matches no step/i, 'NOT_FOUND', 'Use one of the step names listed in the message (exactly as written) and call again.'],
  // Dica de onde procurar, por tipo (antes era sempre list_folders/list_requests — o
  // agente procurava um environment nas pastas e entrava em laço).
  // Não há o que ler ainda (nenhum run, nenhuma aba com resposta): a mensagem diz o que fazer.
  [
    /No stored run|No request tab is open|has no response in this tab/i,
    'NOT_FOUND',
    'Nothing to read yet: do what the message says (get_last_run, or ask the user to run it). Do not call get_mcp_status for this.',
  ],
  [/^Environment ".*" not found/i, 'NOT_FOUND', 'Call list_environments and use one of the names it returns (or omit environment to use the one selected in DevFlow).'],
  [/^Recipe ".*" not found/i, 'NOT_FOUND', 'Use one of the recipe ids listed in the message (or call list_flow_recipes).'],
  [/^Example ".*" not found/i, 'NOT_FOUND', 'Call list_examples with the requestId and use the example id it returns.'],
  [/not found|no folder matches|does not exist/i, 'NOT_FOUND', 'Look the item up first (list_folders / list_requests / search_requests) and use the id it returns.'],
  // Antes: "retry once". A janela termina o trabalho quando volta a responder, então um
  // create_request repetido deixava o passo duas vezes no flow (e o run criava duas reservas).
  // Só a janela que parou de responder (e o teste de carga sem resultado). Antes era
  // /timed out|timeout/: uma recusa que só CITAVA "timeout", ou o login OAuth com o
  // servidor remoto lento, virava TIMEOUT com a dica de conferir a janela do DevFlow.
  [
    /stopped answering|^timeout$|Load test timed out/i,
    'TIMEOUT',
    'The DevFlow window may be busy or frozen: ask the user to check it. If the call was a change (create_*, duplicate_*, update_*, set_request_script, delete_item), it may still have been applied — look it up (list_requests / list_folders) before calling again.',
  ],
  // Só o token DA SESSÃO MCP. Antes era /token/i: qualquer erro que citasse
  // um passo "01 - Token v1" ou "Token URL" do OAuth virava STALE_TOKEN, e a
  // dica mandava o agente pedir uma sessão nova por um argumento errado.
  // (A recusa do token na conexão já sai marcada direto — ver 'rejected'.)
  [/^Refused: |\b(MCP|session) token\b/i, 'STALE_TOKEN', STALE_TOKEN_HINT],
  // Erro de argumento. Antes "out of range", "too many", "is not a folder"… caíam em
  // RUNTIME, cuja dica manda ao get_mcp_status — o agente ia diagnosticar a conexão
  // em vez de corrigir o argumento.
  [
    /^compareWithLastRun|invalid|required|must |cannot|not a request|is a folder|is not a folder|only folders|missing|nothing was|nothing to change|out of range|comes before|too many|empty URL|has no requests|only has token steps|does not use|unknown tool|is a gRPC request|is not one of|at most \d+|is a Saved Example|no current value to keep|empty request reference/i,
    'VALIDATION',
    'Fix the arguments as the message says and call again.',
  ],
];

export function classifyError(message: string): { code: ErrorCode; hint: string } {
  for (const [pattern, code, hint] of RULES) if (pattern.test(message)) return { code, hint };
  return { code: 'RUNTIME', hint: 'Read the message; if it repeats, call get_mcp_status and tell the user what failed.' };
}

/**
 * Quantas chamadas seguidas a `tool` esta sessão fez antes de `currentCallId`
 * (o registro vem do mais novo pro mais velho; as de outras sessões não
 * interrompem a contagem). Serve pro get_mcp_status dizer "você está em laço".
 */
export function callsInARow(entries: McpCallEntry[], sessionKey: string, tool: string, currentCallId?: string): number {
  let n = 0;
  for (const e of entries) {
    if (e.sessionKey !== sessionKey || e.callId === currentCallId) continue;
    if (e.tool !== tool) break;
    n++;
  }
  return n;
}

/**
 * Como callsInARow, mas só conta as chamadas com os MESMOS argumentos — o
 * laço de verdade ("list_flow_recipes" 7 vezes com {}). get_request de ids
 * diferentes, um atrás do outro, é trabalho normal e não conta.
 */
/** Mesmos argumentos: pela chave completa quando os dois lados a têm; senão, pelo resumo. */
function sameArgs(e: McpCallEntry, args: string, key: string | undefined): boolean {
  return key !== undefined && e.argsKey !== undefined ? e.argsKey === key : e.args === args;
}

export function identicalCallsInARow(
  entries: McpCallEntry[],
  sessionKey: string,
  tool: string,
  args: string,
  currentCallId?: string,
  key?: string
): number {
  let n = 0;
  for (const e of entries) {
    if (e.sessionKey !== sessionKey || e.callId === currentCallId) continue;
    if (e.tool !== tool || !sameArgs(e, args, key) || e.outcome !== 'ok') break;
    n++;
  }
  return n;
}

/**
 * Quando esta sessão fez por último a MESMA chamada (ferramenta e
 * argumentos), mesmo com outras no meio — o run_collection repetido por um
 * modelo em laço cria o dado de novo a cada vez. undefined = nunca.
 */
export function lastIdenticalCallAt(
  entries: McpCallEntry[],
  sessionKey: string,
  tool: string,
  args: string,
  currentCallId?: string,
  now: number = Date.now(),
  /** argsKey dos argumentos completos; entradas antigas (sem chave) caem no resumo. */
  key?: string,
  /** Nome do cliente desta chamada: uma sessão nova do mesmo cliente (reconexão) conta. */
  client?: string
): number | undefined {
  // Referência = o FIM da chamada (antes o início: um run de 3 min já saía da janela
  // de 120 s ao terminar). Ainda rodando, ou TIMEOUT sem fim (a janela segue rodando
  // o flow), conta como agora — por até 15 min, pra um timeout antigo não travar sempre.
  // Em andamento vale de QUALQUER sessão: dois runs iguais ao mesmo tempo (reconexão
  // depois de TIMEOUT, ou outro agente) nunca é o que se quer. Terminada: a mesma
  // sessão ou o mesmo cliente. (Antes só a sessão atual.)
  const inFlight = (e: McpCallEntry) => (e.outcome === 'running' || e.outcome === 'timeout') && now - e.at < IN_FLIGHT_MAX_MS;
  const mine = (e: McpCallEntry) => e.sessionKey === sessionKey || (!!client && e.client === client);
  const same = entries.find(
    e =>
      e.callId !== currentCallId &&
      e.tool === tool &&
      sameArgs(e, args, key) &&
      (inFlight(e) || (e.outcome === 'ok' && mine(e)))
  );
  if (!same) return undefined;
  return same.outcome === 'ok' ? same.at + (same.ms ?? 0) : now;
}

/** Até quando uma chamada sem fim (rodando ou TIMEOUT) ainda conta como em andamento. */
const IN_FLIGHT_MAX_MS = 15 * 60_000;

/**
 * De onde a numeração das chamadas continua nesta abertura do app. O número
 * vem do contador do servidor (Rust), que recomeça em 1 a cada abertura,
 * mas o registro fica guardado: o #31 de hoje caía em cima do #31 de ontem.
 * Somar o maior número já registrado mantém o "#31" curto e único.
 */
export function callIdBase(log: McpCallLog): number {
  let max = 0;
  for (const e of log.entries) {
    const n = Number.parseInt(e.callId, 10);
    if (Number.isFinite(n) && String(n) === e.callId.split('.')[0]) max = Math.max(max, n);
  }
  return max;
}

export function averageMs(stat: ToolStat): number {
  return stat.calls ? Math.round(stat.totalMs / stat.calls) : 0;
}
