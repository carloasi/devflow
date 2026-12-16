import { diffJson, parseJsonExact, type JsonDiff } from '@/lib/jsonDiff';
import { looksLikeJwt } from '@/lib/jwt';
import { makeRunRedactor, type RunRedactor } from '@/lib/runRedaction';
import { isHiddenVariable } from '@/mcp/redactSecrets';
import { isTokenStep, stepKey, timeChange, type TimeChange } from './runCompare';
import { SENT_BODY_MAX, type RunEntry, type RunItemOutcome } from './runCollectionRequest';
import type { IgnoredFields } from './runnerOptions';
import { hasFailureReason } from './runVerdict';

// ─────────────────────────────────────────────────────────────────────────
// O mesmo flow em dois environments: o que ficou diferente em cada passo.
// A = o run de referência, B = o que rodou depois ("Run again in…").
//
// Diferente do runCompare (o chip "regression/fixed", entre dois runs do
// mesmo environment), aqui entram o status, cada teste e o corpo campo a campo.
//
// Duas regras que valem pra tudo:
// - "não deu pra comparar" nunca vira "igual": passo que não rodou e corpo
//   guardado pela metade têm situação própria;
// - a comparação usa os valores de verdade, mas o que sai daqui pra tela já
//   vem com os segredos escondidos.
// ─────────────────────────────────────────────────────────────────────────

/** Por que uma diferença é esperada (muda a cada run ou a cada environment). */
export type NoiseReason = 'id' | 'date' | 'secret' | 'variable' | 'address';

export const NOISE_LABEL: Record<NoiseReason, string> = {
  id: 'generated id',
  date: 'date and time',
  secret: 'secret',
  variable: 'id created in the run',
  address: 'environment address or id',
};

export interface BodyDiff {
  path: string;
  /** Como este campo é ignorado ("data[*].createdAt"); ausente = não dá pra ignorar. */
  ignoreKey?: string;
  kind: JsonDiff['kind'];
  /** Texto pronto pra tela, já sem segredo. Ausente = o campo não existe nesse lado. */
  a?: string;
  b?: string;
  noise?: NoiseReason;
}

export interface BodyComparison {
  /** json: campo a campo · text: não é JSON dos dois lados · none: nenhum dos dois tem corpo. */
  kind: 'json' | 'text' | 'none';
  /** Diferenças que importam / esperadas (só em 'json'). */
  diffs: BodyDiff[];
  noise: BodyDiff[];
  /** As que a pessoa mandou ignorar. */
  ignored: BodyDiff[];
  /** Os textos diferem, sem contar segredo (só em 'text'). */
  textDiffers: boolean;
  /** Um dos lados foi guardado pela metade (ou não foi guardado). */
  partial: boolean;
}

/** Os headers da resposta que importam; undefined = um dos runs não os guardou. */
export type HeaderComparison = Pick<BodyComparison, 'diffs' | 'noise' | 'ignored'>;

/**
 * O que foi ENVIADO em cada lado. Não decide se o passo é igual ou diferente:
 * serve pra explicar por que a resposta mudou.
 */
export interface SentComparison {
  url?: BodyDiff;
  method?: BodyDiff;
  body: BodyComparison;
}

export type TestState = 'passed' | 'failed';
export interface TestDiff {
  name: string;
  /** Ausente = o teste não rodou nesse lado. */
  a?: TestState;
  b?: TestState;
  message?: string;
}

/**
 * equal/different: rodou nos dois · partial: sem diferença no que deu pra
 * comparar · failedBoth: falhou nos dois do mesmo jeito (não é um "igual" bom).
 */
export type StepResult = 'equal' | 'different' | 'partial' | 'failedBoth' | 'onlyA' | 'onlyB' | 'notRun';

export interface StepComparison {
  key: string;
  name: string;
  method?: string;
  iteration: number;
  rowLabel?: string;
  a?: RunEntry;
  b?: RunEntry;
  result: StepResult;
  /** Passou/falhou mudou de um pro outro. */
  verdictDiffers: boolean;
  statusDiffers: boolean;
  tests: TestDiff[];
  /** Sem resposta ou script quebrado em algum lado: a mensagem de cada um, sem segredo. */
  error?: { a?: string; b?: string; differs: boolean };
  body: BodyComparison;
  headers?: HeaderComparison;
  sent?: SentComparison;
  time?: TimeChange;
}

export interface PairSummary {
  total: number;
  equal: number;
  different: number;
  partial: number;
  failedBoth: number;
  onlyA: number;
  onlyB: number;
  notRun: number;
}

const MASK = '•••';

/** Rodou de verdade: enviado (ou tentado), não pulado nem pendente. */
export const stepRan = (e: RunEntry | undefined): e is RunEntry & { outcome: RunItemOutcome } =>
  !!e?.outcome && !e.outcome.skipped && (e.state === 'success' || e.state === 'error');

// ── Valores que sempre mudam ──

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Só com hora: "2026-03-01" e a meia-noite exata são data de negócio (partida,
// vencimento), e essa diferença interessa.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})?$/;
const MIDNIGHT = /[T ]00:00(:00(\.0+)?)?\s?(Z|[+-]\d{2}:?\d{2})?$/;

/** "recordLocator", "order_id", "orderID" → as palavras, em minúsculas. */
const wordsOf = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// Variável que guarda um identificador criado no run (orderId, recordLocator).
// Pelo nome: um script também guarda "status" e "totalPrice", e a diferença
// desses é justamente o que se procura. Pela PALAVRA: pelo fim do texto, "paid"
// e "valid" passavam por id. "number" só com o que o run cria: flightNumber é
// o voo escolhido, e voo diferente interessa.
const ID_WORDS = new Set(['id', 'guid', 'uuid', 'locator', 'recordlocator', 'pnr', 'protocol', 'reference', 'ref']);
const NUMBERED_BY_RUN = new Set(['order', 'booking', 'reservation', 'quote', 'ticket', 'payment', 'transaction', 'confirmation', 'protocol', 'invoice']);
function isIdName(name: string): boolean {
  const words = wordsOf(name);
  const last = words[words.length - 1];
  return ID_WORDS.has(last) || (last === 'number' && NUMBERED_BY_RUN.has(words[words.length - 2]));
}

const idLike = (v: string) => v.length >= 4 && !/\s/.test(v) && !/^-?\d+[.,]\d+$/.test(v);
const isIdVariable = (v: EnvPair) => isIdName(v.key) && idLike(v.a) && idLike(v.b);

/** O instante de um campo de data e hora (texto ou epoch em ms/s); undefined = não é um. */
function instantOf(value: unknown, field: string): number | undefined {
  if (typeof value === 'string') {
    if (!DATE_TIME.test(value) || MIDNIGHT.test(value)) return undefined;
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : at;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  // Só em campo com nome de data: um id de 10 ou 13 dígitos não é um horário.
  const last = wordsOf(field).pop() ?? '';
  if (!/^(at|on|time|timestamp|date|exp|iat|nbf|expir\w*|createdat|updatedat)$/.test(last)) return undefined;
  return value >= 1e12 && value < 1e13 ? value : value >= 1e9 && value < 1e10 ? value * 1000 : undefined;
}

/**
 * Horário que só muda porque os runs foram em momentos diferentes (createdAt,
 * expiresAt): a distância entre os dois é a mesma que entre os envios de algum
 * passo. Fora disso é dado — dois voos com partida diferente não são "iguais".
 */
const CLOCK_TOLERANCE_MS = 60_000;
function followsTheRun(d: JsonDiff, offsets: number[]): boolean {
  const a = instantOf(d.a, d.field);
  const b = instantOf(d.b, d.field);
  return a !== undefined && b !== undefined && offsets.some(offset => Math.abs(b - a - offset) <= CLOCK_TOLERANCE_MS);
}
const asText = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined);

interface EnvPair {
  key: string;
  a: string;
  b: string;
}

/** Variáveis que os dois lados têm, com valor diferente, no momento do passo. */
function differingVariables(a: RunItemOutcome, b: RunItemOutcome): EnvPair[] {
  const out: EnvPair[] = [];
  for (const [key, value] of Object.entries(a.envAfter ?? {})) {
    const other = b.envAfter?.[key];
    if (value && other && value !== other) out.push({ key, a: String(value), b: String(other) });
  }
  return out;
}

const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// "/orders/ORD-1" → "/orders/{{orderId}}". Só como pedaço inteiro do endereço:
// trocar em qualquer lugar casaria "1001" dentro de "21001".
const withoutId = (url: string, key: string, value: string) =>
  url.split(/([/?&=#])/).map(part => (part === value || part === encodeURIComponent(value) ? `{{${key}}}` : part)).join('');

/**
 * Os dois endereços ficam iguais trocando o do environment, os ids criados no
 * run e os UUIDs? Só vale pra texto que tem endereço: "Order X" não é um.
 */
function sameButAddress(a: string, b: string, variables: EnvPair[]): boolean {
  if (!/^(https?:\/)?\//i.test(a) || !/^(https?:\/)?\//i.test(b)) return false;
  let left = a;
  let right = b;
  for (const v of variables) {
    if (!/^https?:\/\/.{4,}/i.test(v.a) || !/^https?:\/\/.{4,}/i.test(v.b)) continue;
    left = left.split(v.a.replace(/\/+$/, '')).join(`{{${v.key}}}`);
    right = right.split(v.b.replace(/\/+$/, '')).join(`{{${v.key}}}`);
  }
  for (const v of variables) {
    if (!isIdVariable(v)) continue;
    left = withoutId(left, v.key, v.a);
    right = withoutId(right, v.key, v.b);
  }
  return left.replace(ANY_UUID, '#') === right.replace(ANY_UUID, '#');
}

// "key" sozinho é quase sempre o nome num par chave/valor ("key": "currency"),
// não credencial — a não ser que o valor tenha cara de uma.
function isSecretField(field: string, value: unknown): boolean {
  const text = asText(value);
  if (text === undefined) return false;
  if (looksLikeJwt(text)) return true;
  if (/^keys?$/i.test(field)) return text.length >= 16 && /\d/.test(text) && !/\s/.test(text);
  // "authorizationStatus": "APPROVED" (ou "DECLINED_51") fala SOBRE a
  // autorização, não é uma — mesmo com dígito, que um código de status real
  // costuma ter NO FIM, como um sufixo separado ("_51", " 51"). Dígito
  // misturado letra a letra ("Zx81kQ0pLm22") continua tendo cara de token.
  if (
    /^(status|state|type|result|method|required)$/.test(wordsOf(field).pop() ?? '') &&
    text.length <= 31 &&
    /^[A-Za-z]+(?:[ _-][A-Za-z0-9]+)*$/.test(text)
  )
    return false;
  return isHiddenVariable(field, text);
}

function noiseOf(d: JsonDiff, { variables, offsets }: StepContext): NoiseReason | undefined {
  // Campo que sumiu, virou null ou mudou de tipo é sempre diferença de verdade.
  if (d.kind !== 'changed') return undefined;
  const a = asText(d.a);
  const b = asText(d.b);
  if (!a || !b) return undefined;
  if (isSecretField(d.field, d.a) && isSecretField(d.field, d.b)) return 'secret';
  if (UUID.test(a) && UUID.test(b)) return 'id';
  if (followsTheRun(d, offsets)) return 'date';
  if (variables.some(v => isIdVariable(v) && v.a === a && v.b === b)) return 'variable';
  if (sameButAddress(a, b, variables)) return 'address';
  return undefined;
}

// ── Texto pra tela ──

/** O mesmo JSON, com todo valor secreto trocado por ••• e as chaves em ordem. */
function maskJson(value: unknown, field: string): unknown {
  if (Array.isArray(value)) return value.map(v => maskJson(v, field));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as object).sort().map(key => [key, maskJson((value as Record<string, unknown>)[key], key)])
    );
  }
  return isSecretField(field, value) ? MASK : value;
}

const show = (value: unknown, field: string, redact: RunRedactor): string => {
  const masked = maskJson(value, field);
  return redact.text(typeof masked === 'string' ? masked : JSON.stringify(masked, null, 2));
};

// XML: o scrubText conhece campo de JSON, não <Password>…</Password>.
const maskXml = (text: string) =>
  text.replace(/<((?:[\w.-]+:)?([\w.-]+))((?:\s[^<>]*)?)>([^<>]+)<\/\1>/g, (all, tag, name, attrs, value) =>
    isHiddenVariable(name, value) ? `<${tag}${attrs}>${MASK}</${tag}>` : all
  );

/** Corpo inteiro legível e sem segredo — pro diff de texto e pro lado a lado. */
export function displayBody(entry: RunEntry | undefined, redact: RunRedactor, which: 'response' | 'sent' = 'response'): string {
  return displayText((which === 'sent' ? sentBody(entry?.outcome) : storedBody(entry?.outcome)).text, redact);
}

function displayText(body: string, redact: RunRedactor): string {
  const parsed = parseJsonExact(body);
  if (parsed.ok && parsed.value !== null && typeof parsed.value === 'object') return show(parsed.value, '', redact);
  return redact.text(maskXml(body));
}

interface StoredText {
  text: string;
  partial: boolean;
}

function sentBody(o: RunItemOutcome | undefined): StoredText {
  const text = o?.sentBody ?? '';
  return { text, partial: text.length >= SENT_BODY_MAX };
}

function storedBody(o: RunItemOutcome | undefined): StoredText {
  // Passo de token: não é uma resposta HTTP, o texto é um aviso do próprio app.
  if (!o || o.httpStatus === undefined) return { text: '', partial: false };
  const text = o.fullResponseBody || o.responseBodySnippet || '';
  // Binário: o texto é só um resumo ("[binary — …, 34 KB]"), nunca o corpo —
  // comparar o tamanho dele com o byte count real sempre dava "parcial".
  if (o.binaryBody) return { text, partial: false };
  const bytes = new TextEncoder().encode(text).length;
  return { text, partial: (o.responseSize ?? 0) > bytes };
}

/** O que os dois lados de um passo precisam pra comparar qualquer parte dele. */
interface StepContext {
  variables: EnvPair[];
  /** Quanto tempo depois B mandou cada passo, em relação a A (ms). */
  offsets: number[];
  ignored: string[];
  redactA: RunRedactor;
  redactB: RunRedactor;
}

/**
 * O campo foi ignorado? Vale pra ele e pro que há dentro dele — menos quando o
 * ignorado é o próprio item de uma lista ("items[*]", item a mais ou a menos):
 * ali, ignorar o que há dentro esconderia a lista inteira.
 */
function isIgnored(pattern: string, ignored: string[]): boolean {
  return ignored.some(
    rule => pattern === rule || (!rule.endsWith('[*]') && (pattern.startsWith(`${rule}.`) || pattern.startsWith(`${rule}[`)))
  );
}

/** Uma diferença pronta pra tela, no grupo dela. ignoreKey vazio = não dá pra ignorar. */
function classify(d: JsonDiff, ignoreKey: string, ctx: StepContext): { group: 'diffs' | 'noise' | 'ignored'; diff: BodyDiff } {
  const a = d.kind === 'onlyB' ? undefined : show(d.a, d.field, ctx.redactA);
  const b = d.kind === 'onlyA' ? undefined : show(d.b, d.field, ctx.redactB);
  // Iguais depois de esconder os segredos: o que muda é só um deles.
  const noise = noiseOf(d, ctx) ?? (d.kind === 'changed' && a === b ? ('secret' as const) : undefined);
  const diff: BodyDiff = {
    // O caminho leva o valor que identifica o item da lista.
    path: ctx.redactA.text(ctx.redactB.text(d.path)) || '(body)',
    kind: d.kind,
    ...(ignoreKey ? { ignoreKey } : {}),
    ...(a !== undefined ? { a } : {}),
    ...(b !== undefined ? { b } : {}),
    ...(noise ? { noise } : {}),
  };
  return { group: ignoreKey && isIgnored(ignoreKey, ctx.ignored) ? 'ignored' : noise ? 'noise' : 'diffs', diff };
}

function compareBodies(left: StoredText, right: StoredText, ctx: StepContext): BodyComparison {
  const result: BodyComparison = { kind: 'none', diffs: [], noise: [], ignored: [], textDiffers: false, partial: left.partial || right.partial };
  if (!left.text && !right.text) return result;

  const jsonA = parseJsonExact(left.text);
  const jsonB = parseJsonExact(right.text);
  if (!jsonA.ok || !jsonB.ok) {
    result.kind = 'text';
    result.textDiffers = left.text !== right.text && displayText(left.text, ctx.redactA) !== displayText(right.text, ctx.redactB);
    return result;
  }
  result.kind = 'json';
  if (left.text === right.text) return result;
  for (const d of diffJson(jsonA.value, jsonB.value, { canIdentify: (field, value) => !isSecretField(field, value) })) {
    const { group, diff } = classify(d, d.pattern, ctx);
    result[group].push(diff);
  }
  return result;
}

// Os que dizem algo sobre a resposta. Os outros (date, x-request-id, via, age)
// mudam a cada envio, e encheriam a tela em todo passo.
const COMPARED_HEADERS = ['content-type', 'cache-control', 'location'];

/** Um valor simples (header, URL, método) comparado como se fosse um campo. */
function valueDiff(path: string, a: string | undefined, b: string | undefined): JsonDiff | undefined {
  if (a === b) return undefined;
  const kind = a === undefined ? 'onlyB' : b === undefined ? 'onlyA' : 'changed';
  return { path, pattern: path, field: path, kind, a, b };
}

// "application/json; charset=UTF-8" e "application/json;charset=utf-8" são o mesmo.
const sameMediaType = (d: JsonDiff) => {
  const plain = (v: unknown) => String(v).toLowerCase().replace(/\s/g, '');
  return d.path === 'content-type' && d.kind === 'changed' && plain(d.a) === plain(d.b);
};

function compareHeaders(a: RunItemOutcome, b: RunItemOutcome, ctx: StepContext): HeaderComparison | undefined {
  if (!a.responseHeaders || !b.responseHeaders) return undefined;
  const result: HeaderComparison = { diffs: [], noise: [], ignored: [] };
  for (const name of COMPARED_HEADERS) {
    const d = valueDiff(name, a.responseHeaders[name], b.responseHeaders[name]);
    if (!d || sameMediaType(d)) continue;
    const { group, diff } = classify(d, `header:${name}`, ctx);
    result[group].push(diff);
  }
  return result;
}

function compareSent(a: RunItemOutcome, b: RunItemOutcome, ctx: StepContext): SentComparison | undefined {
  // Passo de token (ou run antigo): não há envio guardado.
  if (!a.resolvedUrl || !b.resolvedUrl) return undefined;
  const simple = (path: string, x: string | undefined, y: string | undefined) => {
    const d = valueDiff(path, x, y);
    return d ? classify(d, '', ctx).diff : undefined;
  };
  // Os campos ignorados são da RESPOSTA: o mesmo nome no envio é outro campo.
  const body = compareBodies(sentBody(a), sentBody(b), { ...ctx, ignored: [] });
  const plain = (diffs: BodyDiff[]) => diffs.map(d => ({ ...d, ignoreKey: undefined }));
  return {
    url: simple('url', a.resolvedUrl, b.resolvedUrl),
    method: simple('method', a.sentMethod, b.sentMethod),
    body: { ...body, diffs: plain(body.diffs), noise: plain(body.noise) },
  };
}

// ── Erros ──

// "timeout em https://dev…/orders/1" e "timeout em https://qa…/orders/2" são o mesmo erro.
const looseError = (text: string) => text.replace(/https?:\/\/[^\s"')]+/gi, '#').replace(ANY_UUID, '#').replace(/\d+/g, '#');

function compareErrors(a: RunItemOutcome, b: RunItemOutcome, redactA: RunRedactor, redactB: RunRedactor): StepComparison['error'] {
  const textOf = (o: RunItemOutcome) => [o.errorMessage, o.scriptError].filter(Boolean).join(' · ');
  const left = textOf(a);
  const right = textOf(b);
  if (!left && !right) return undefined;
  return {
    ...(left ? { a: redactA.text(left) } : {}),
    ...(right ? { b: redactB.text(right) } : {}),
    differs: looseError(left) !== looseError(right),
  };
}

// ── Testes ──

// "Order 123 created" e "Order 456 created" são o mesmo teste.
const looseName = (name: string) => name.replace(/[\w-]*\d[\w-]*/g, '#');

function compareTests(a: RunItemOutcome, b: RunItemOutcome, redactA: RunRedactor, redactB: RunRedactor): TestDiff[] {
  const rest = [...b.tests];
  const take = (match: (t: RunItemOutcome['tests'][number]) => boolean) => {
    const i = rest.findIndex(match);
    return i === -1 ? undefined : rest.splice(i, 1)[0];
  };
  const phase = (t: RunItemOutcome['tests'][number]) => t.phase ?? 'post-response';
  const exact = a.tests.map(t => ({ t, other: take(o => o.name === t.name && phase(o) === phase(t)) }));
  const out: TestDiff[] = [];
  for (const pair of exact) {
    const { t } = pair;
    const other = pair.other ?? take(o => looseName(o.name) === looseName(t.name) && phase(o) === phase(t));
    if (other && other.passed === t.passed) continue;
    const failed = !t.passed ? redactA.text(t.message) : other && !other.passed ? redactB.text(other.message) : '';
    out.push({
      name: redactA.text(t.name),
      a: t.passed ? 'passed' : 'failed',
      ...(other ? { b: other.passed ? ('passed' as const) : ('failed' as const) } : {}),
      ...(failed ? { message: failed } : {}),
    });
  }
  for (const t of rest) {
    out.push({
      name: redactB.text(t.name),
      b: t.passed ? 'passed' : 'failed',
      ...(!t.passed && t.message ? { message: redactB.text(t.message) } : {}),
    });
  }
  return out;
}

const NO_BODY: BodyComparison = { kind: 'none', diffs: [], noise: [], ignored: [], textDiffers: false, partial: false };

function compareStepPair(key: string, a: RunEntry | undefined, b: RunEntry | undefined, shared: Omit<StepContext, 'variables'>): StepComparison {
  const { redactA, redactB } = shared;
  const any = (a ?? b)!;
  const base = {
    key, name: any.name, method: any.method, iteration: any.iteration, a, b,
    rowLabel: any.rowLabel === undefined ? undefined : redactB.text(redactA.text(any.rowLabel)),
    verdictDiffers: false, statusDiffers: false, tests: [], body: NO_BODY,
  };
  if (!stepRan(a) || !stepRan(b)) {
    return { ...base, result: stepRan(a) ? 'onlyA' : stepRan(b) ? 'onlyB' : 'notRun' };
  }
  const verdictDiffers = hasFailureReason(a) !== hasFailureReason(b);
  const statusDiffers = a.outcome.httpStatus !== b.outcome.httpStatus || a.outcome.status !== b.outcome.status;
  const tests = compareTests(a.outcome, b.outcome, redactA, redactB);
  const error = compareErrors(a.outcome, b.outcome, redactA, redactB);
  const ctx: StepContext = { ...shared, variables: differingVariables(a.outcome, b.outcome) };
  const body = compareBodies(storedBody(a.outcome), storedBody(b.outcome), ctx);
  const headers = compareHeaders(a.outcome, b.outcome, ctx);
  const different =
    verdictDiffers || statusDiffers || !!error?.differs || tests.length > 0 || body.diffs.length > 0 || body.textDiffers || !!headers?.diffs.length;
  return {
    ...base,
    verdictDiffers,
    statusDiffers,
    tests,
    error,
    body,
    headers,
    sent: compareSent(a.outcome, b.outcome, ctx),
    // Passo de token: reaproveitar (2 ms) num lado e entrar na conta (5 s) no
    // outro não é a API mais lenta.
    time: isTokenStep(a.outcome) || isTokenStep(b.outcome) ? undefined : timeChange(a.outcome.responseTime, b.outcome.responseTime),
    result: different ? 'different' : hasFailureReason(a) ? 'failedBoth' : body.partial ? 'partial' : 'equal',
  };
}

export interface PairComparison {
  steps: StepComparison[];
  summary: PairSummary;
  redactA: RunRedactor;
  redactB: RunRedactor;
}

/** Na ordem do run B; o que só A tem fica logo depois do passo que o antecede em A. */
export function compareRuns(entriesA: RunEntry[], entriesB: RunEntry[], ignored: IgnoredFields = {}): PairComparison {
  const redactA = makeRunRedactor(entriesA);
  const redactB = makeRunRedactor(entriesB);
  // O último de cada passo: um setNextRequest que volta repete o passo.
  const left = new Map(entriesA.map(e => [stepKey(e), e]));
  const right = new Map(entriesB.map(e => [stepKey(e), e]));
  const keys = [...right.keys()];
  let before = -1;
  for (const key of left.keys()) {
    const at = keys.indexOf(key);
    if (at === -1) keys.splice(++before, 0, key);
    else before = at;
  }
  const offsets = keys.flatMap(key => {
    const offset = Date.parse(right.get(key)?.startedAt ?? '') - Date.parse(left.get(key)?.startedAt ?? '');
    return Number.isNaN(offset) ? [] : [offset];
  });
  const steps = keys.map(key => {
    const a = left.get(key);
    const b = right.get(key);
    return compareStepPair(key, a, b, { offsets, ignored: ignored[(a ?? b)!.itemId] ?? [], redactA, redactB });
  });
  const summary: PairSummary = { total: steps.length, equal: 0, different: 0, partial: 0, failedBoth: 0, onlyA: 0, onlyB: 0, notRun: 0 };
  for (const s of steps) summary[s.result]++;
  return { steps, summary, redactA, redactB };
}

/** Passos de mais de um environment na mesma lista: não há "o environment A" pra comparar. */
export function isMixedRun(entries: RunEntry[]): boolean {
  return new Set(entries.filter(e => e.outcome && e.environmentId !== undefined).map(e => e.environmentId)).size > 1;
}
