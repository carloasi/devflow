// Histórico local das últimas 5 respostas recebidas por request (chave =
// id da request/aba, estável mesmo fechando e reabrindo a aba).
//
// Fica num arquivo cifrado (local-history.devflow, ver localHistoryFile), e
// não mais no localStorage: uma resposta de login traz o token, e o snapshot
// da request traz os headers. As telas leem da memória, que é carregada uma
// vez na partida (loadResponseHistory).
//
// Respostas binárias (isBinary) não entram: o corpo vem em base64 e pode ser
// enorme.
//
// Cada entrada também guarda um snapshot do REQUEST que gerou aquela
// resposta (método, URL, body, headers, auth, params) — igual ao Postman,
// que salva o request no histórico independente da resposta. Isso permite
// restaurar não só a resposta, mas o estado do editor de request também,
// ao selecionar uma entrada do histórico.

import { ApiResponse } from '@/app/types/DataResponse';
import { entryBytes, planEviction } from '@/lib/safeStorage';
import { historyFile, legacyKeys, removeLegacy } from './localHistoryFile';
import { AuthorizationDetails } from '@/app/types/AuthorizationDetails';
import type { Tab } from '@/app/types/Tab';
import { responseText } from '@/lib/responseText';
import { QueryParam } from '@/app/types/QueryParam';

// Prefixo no localStorage (versões até a 1.5.4) e no arquivo.
const LEGACY_PREFIX = 'devflow_response_history_';
const FILE_PREFIX = 'response:';
const MAX_ENTRIES = 5;

// Teto do corpo guardado por entrada. O que está na tela nunca passa por
// aqui — isto é só a cópia que sobrevive ao restart, e uma resposta de
// megabytes no histórico tira o espaço de dezenas de outras.
const MAX_BODY_BYTES = 256 * 1024;

// Orçamento de TODO o histórico de respostas: o arquivo é regravado inteiro a
// cada resposta, então não pode crescer sem limite.
const HISTORY_BUDGET_BYTES = 1.5 * 1024 * 1024;

export interface RequestSnapshot {
  method: string;
  urlInput: string;
  requestBodyValue: string;
  bodyType: 'none' | 'raw' | 'graphql';
  requestHeadersValue: QueryParam[];
  auth: AuthorizationDetails;
  queryParams: QueryParam[];
  params: QueryParam[];
  /** Ausente nas entradas gravadas antes deste campo. */
  disabledDefaultHeaders?: string[];
}

export interface ResponseHistoryEntry {
  savedAt: number;
  status: number;
  headers: Record<string, string>;
  parsedBody: any;
  /** O texto que o servidor mandou, só quando o parsedBody o altera (número grande, 99.90). */
  rawBody?: string;
  isBinary: boolean;
  responseTime?: number;
  request?: RequestSnapshot;
}

// id da request → entradas, com o tamanho já medido.
const memory = new Map<string, { entries: ResponseHistoryEntry[]; bytes: number }>();

function remember(requestId: string, entries: ResponseHistoryEntry[]) {
  memory.set(requestId, { entries, bytes: entryBytes(requestId, JSON.stringify(entries)) });
}

/** Marca que ocupa o lugar de um corpo grande demais para o histórico. */
export interface OmittedBody {
  __devflowOmitted: true;
  reason: string;
}

export function isOmittedBody(value: unknown): value is OmittedBody {
  return !!value && typeof value === 'object' && (value as OmittedBody).__devflowOmitted === true;
}

/**
 * Corpo que não cabe no histórico vira uma marca, não um texto cortado.
 *
 * Cortar produziria um JSON inválido que o viewer tentaria interpretar; a
 * marca diz o que aconteceu e não finge ser a resposta.
 */
export function capBody(body: any, maxBytes: number = MAX_BODY_BYTES): any {
  let serialized: string;
  try {
    serialized = JSON.stringify(body) ?? '';
  } catch {
    // Referência circular ou algo que não serializa: nem chegaria ao disco.
    return { __devflowOmitted: true, reason: 'Response could not be stored in history' };
  }

  if (serialized.length * 2 <= maxBytes) return body;
  return {
    __devflowOmitted: true,
    reason: `Response too large for history (${Math.round((serialized.length * 2) / 1024)} KB)`,
  };
}

/** Derruba o histórico das requests menos recentes até caber no orçamento. Devolve os ids que saíram. */
export function enforceHistoryBudget(budget: number = HISTORY_BUDGET_BYTES): string[] {
  const doomed = planEviction(
    [...memory].map(([key, { entries, bytes }]) => ({ key, bytes, touchedAt: entries[0]?.savedAt ?? 0 })),
    budget
  );
  for (const id of doomed) memory.delete(id);
  return doomed;
}

// requestHeadersValue mudou de Record<string,string> pra QueryParam[] (ver
// Tab.ts) — entradas de histórico salvas ANTES dessa mudança ainda têm o
// formato antigo. Sem essa normalização, "load from history" numa entrada
// velha injetava um objeto onde o resto do app espera array, quebrando
// buildFinalHeaders/HeadersManager com "forEach is not a function".
function normalizeRequestSnapshot(request: any): RequestSnapshot | undefined {
  if (!request) return undefined;
  if (Array.isArray(request.requestHeadersValue)) return request as RequestSnapshot;

  const record = (request.requestHeadersValue && typeof request.requestHeadersValue === 'object')
    ? request.requestHeadersValue as Record<string, string>
    : {};

  return {
    ...request,
    requestHeadersValue: Object.entries(record).map(([key, value]) => ({
      id: crypto.randomUUID(),
      key,
      value,
      enabled: true,
    })),
  };
}

function parseEntries(value: unknown): ResponseHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((e): e is ResponseHistoryEntry => e && typeof e.savedAt === 'number' && typeof e.status === 'number')
    .map(e => ({ ...e, request: normalizeRequestSnapshot(e.request) }));
}

/** Mais recente primeiro, sem repetir, no limite. */
function merge(...lists: ResponseHistoryEntry[][]): ResponseHistoryEntry[] {
  const byTime = new Map<number, ResponseHistoryEntry>();
  for (const entry of lists.flat()) if (!byTime.has(entry.savedAt)) byTime.set(entry.savedAt, entry);
  return [...byTime.values()].sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_ENTRIES);
}

let loading: Promise<void> | null = null;

/**
 * Carrega o arquivo pra memória, uma vez. O que ainda estiver no localStorage
 * (versão antiga) entra junto, e só sai de lá depois de gravado no arquivo.
 */
export function loadResponseHistory(): Promise<void> {
  return (loading ??= (async () => {
    const legacy = legacyKeys(LEGACY_PREFIX);
    for (const key of legacy) {
      try {
        const id = key.slice(LEGACY_PREFIX.length);
        remember(id, merge(getResponseHistory(id), parseEntries(JSON.parse(localStorage.getItem(key) ?? '[]'))));
      } catch {
        // Ilegível: não há o que aproveitar.
      }
    }
    try {
      const saved = new Set<string>();
      for (const [key, value] of await historyFile.entries<unknown>()) {
        if (!key.startsWith(FILE_PREFIX)) continue;
        const id = key.slice(FILE_PREFIX.length);
        saved.add(id);
        remember(id, merge(getResponseHistory(id), parseEntries(value)));
      }
      const evicted = enforceHistoryBudget();
      for (const id of evicted) if (saved.has(id)) await historyFile.delete(FILE_PREFIX + id);
      if (legacy.length === 0) return;
      for (const key of legacy) {
        const id = key.slice(LEGACY_PREFIX.length);
        const kept = memory.get(id);
        if (kept) await historyFile.set(FILE_PREFIX + id, kept.entries);
      }
      await historyFile.save();
      removeLegacy(legacy);
    } catch (e) {
      // Fora do app, ou o disco recusou: segue só na memória, sem apagar nada.
      console.log('Could not open the response history file:', e);
    }
  })());
}

export function getResponseHistory(requestId: string): ResponseHistoryEntry[] {
  return memory.get(requestId)?.entries ?? [];
}

/** Guardar sempre dobraria o arquivo; quase toda resposta volta igual sem ele. */
function rawBodyToKeep(response: { parsedBody: unknown; rawBody?: string }): string | undefined {
  const { parsedBody, rawBody } = response;
  if (rawBody === undefined || rawBody.length * 2 > MAX_BODY_BYTES || isOmittedBody(capBody(parsedBody))) return undefined;
  return responseText(response) === responseText({ parsedBody }) ? undefined : rawBody;
}

export function pushResponseHistory(
  requestId: string,
  response: { status: number; headers: Record<string, string>; parsedBody: any; rawBody?: string; isBinary: boolean },
  responseTime?: number,
  request?: RequestSnapshot
): void {
  if (!requestId || response.isBinary) return;
  const rawBody = rawBodyToKeep(response);

  remember(requestId, [
    {
      savedAt: Date.now(),
      status: response.status,
      headers: response.headers ?? {},
      parsedBody: capBody(response.parsedBody),
      ...(rawBody !== undefined ? { rawBody } : {}),
      isBinary: false,
      responseTime,
      request,
    },
    ...getResponseHistory(requestId),
  ].slice(0, MAX_ENTRIES));
  const evicted = enforceHistoryBudget();

  // Depois de carregado: gravar antes cortaria o que o arquivo já tem desta request.
  void loadResponseHistory()
    .then(async () => {
      const kept = memory.get(requestId);
      if (kept) await historyFile.set(FILE_PREFIX + requestId, kept.entries);
      for (const id of evicted) if (!memory.has(id)) await historyFile.delete(FILE_PREFIX + id);
    })
    // Perder histórico é aceitável, atrapalhar quem está trabalhando não é.
    .catch(e => console.log('Could not store the response history:', e));
}

// Limpa o histórico de resposta de TODAS as requests ("Clear all history").
export async function clearAllResponseHistory(): Promise<void> {
  await loadResponseHistory();
  memory.clear();
  removeLegacy(legacyKeys(LEGACY_PREFIX));
  for (const key of await historyFile.keys()) if (key.startsWith(FILE_PREFIX)) await historyFile.delete(key);
  await historyFile.save();
}

/**
 * O que muda na aba ao abrir uma resposta do histórico: a resposta e a request
 * que a gerou (entradas antigas não têm a request — aí só a resposta). Os
 * testes são do último envio, não desta resposta: saem.
 */
export function historyEntryUpdates(entry: ResponseHistoryEntry): Partial<Tab> {
  const { request } = entry;
  return {
    response: toApiResponse(entry),
    responseTime: entry.responseTime ?? 0,
    testResults: [],
    ...(request
      ? {
          method: request.method,
          urlInput: request.urlInput,
          requestBodyValue: request.requestBodyValue,
          bodyType: request.bodyType,
          requestHeadersValue: request.requestHeadersValue,
          auth: request.auth,
          queryParams: request.queryParams,
          params: request.params,
          ...(request.disabledDefaultHeaders ? { disabledDefaultHeaders: request.disabledDefaultHeaders } : {}),
        }
      : {}),
  };
}

// Reconstrói um ApiResponse "de mentira" a partir de uma entrada do
// histórico, no formato que o painel de response já sabe renderizar.
export function toApiResponse(entry: ResponseHistoryEntry): ApiResponse {
  const fake = Object.create(ApiResponse.prototype) as ApiResponse;
  fake.status = entry.status;
  fake.headers = entry.headers;
  fake.parsedBody = entry.parsedBody;
  if (entry.rawBody !== undefined) fake.rawBody = entry.rawBody;
  fake.isBinary = false;
  return fake;
}
