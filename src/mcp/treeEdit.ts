import type { CollectionItem } from '@/app/types/CollectionItem';
import { REDACTED } from './redactSecrets';
import { scrubText } from './mcpCallLog';

// ─────────────────────────────────────────────────────────────────────────
// Edições da árvore pelo MCP: update_request, move_item (delete_item usa o
// removeNode da árvore). Sem Tauri, testável fora do app.
//
// Antes o agente não conseguia corrigir URL, header nem body: tinha de criar
// outra request e pedir ao usuário para apagar a antiga — e uma IA menor se
// perdia nisso. A armadilha de editar é o segredo: o `get_request` devolve
// credencial como "[redacted — set in DevFlow]", e o agente tende a devolver
// esse texto de volta. Aqui ele vale como "mantenha o que estava".
// ─────────────────────────────────────────────────────────────────────────

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
const AUTH_TYPES = ['none', 'bearer', 'basic', 'apikey', 'oauth2'] as const;

type Header = { key: string; value: string; enabled: boolean };

export interface RequestPatch {
  method?: string;
  url?: string;
  pathParams?: Record<string, string>;
  headers?: { key: string; value?: string; enabled?: boolean }[];
  body?: string;
  bodyType?: 'none' | 'raw' | 'graphql';
  auth?: {
    type?: string;
    token?: string;
    username?: string;
    password?: string;
    key?: string;
    value?: string;
    oauth2?: { key: string; value?: string; enabled?: boolean }[];
  };
  preRequestScript?: string;
  postResponseScript?: string;
  /** Documentação da request (aba Docs), em Markdown. "" apaga. */
  description?: string;
}

const PATCH_FIELDS: (keyof RequestPatch)[] = [
  'method', 'url', 'pathParams', 'headers', 'body', 'bodyType', 'auth', 'preRequestScript', 'postResponseScript', 'description',
];

/** A máscara de segredo das leituras do MCP (ver scrubText em mcpCallLog). */
export const MASKED_VALUE = '•••';

/**
 * `?api_key=•••` numa URL nova: o valor real do mesmo parâmetro na URL atual
 * volta pro lugar. Parâmetro mascarado que não existe na atual fica como veio
 * (e o assertNoMaskedValues recusa).
 */
export function restoreMaskedQuery(nextUrl: string, currentUrl: string): string {
  if (!nextUrl.includes(MASKED_VALUE)) return nextUrl;
  const current = new Map<string, string>();
  const query = currentUrl.split('?').slice(1).join('?').split('#')[0];
  for (const pair of query.split(/[&;]/)) {
    const eq = pair.indexOf('=');
    if (eq > 0) current.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return nextUrl.replace(/([?&;])([^=&;#?]+)=•••(?=[&;#]|$)/g, (match, sep: string, key: string) =>
    current.has(key) && !current.get(key)!.includes(MASKED_VALUE) ? `${sep}${key}=${current.get(key)}` : match
  );
}

/**
 * Texto (body, script) que o agente leu mascarado e devolveu com "•••": o valor
 * real volta pro lugar. Sem mudança no texto, fica o atual inteiro; num campo
 * JSON ("clientSecret": "•••"), o valor do mesmo campo no atual. O "•••" que
 * sobrar é recusado na escrita (assertNoMaskedValues).
 */
export function restoreMaskedText(next: string, current: string | undefined): string {
  if (!next.includes(MASKED_VALUE) || !current) return next;
  if (scrubText(current) === next) return current;
  // Dois campos com o mesmo nome (a senha de cada passageiro): cada um volta
  // pro seu, pela ordem. Se a quantidade mudou, só dá pra saber quando todos
  // têm o mesmo valor — senão fica "•••", e a escrita é recusada.
  const valuesOf = (text: string, key: string) => {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [...text.matchAll(new RegExp(`"${escaped}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|-?\\d[\\d.]*)`, 'g'))];
  };
  return next.replace(/("([^"\\]+)"\s*:\s*)"•••"/g, (match, open: string, key: string, at: number) => {
    const before = valuesOf(current, key).map(m => m[1]);
    const after = valuesOf(next, key);
    const value =
      before.length === after.length
        ? before[after.findIndex(m => m.index === at)]
        : new Set(before).size === 1 ? before[0] : undefined;
    return value !== undefined && !value.includes(MASKED_VALUE) ? open + value : match;
  });
}

/** Recusa a escrita que carrega "•••" — um valor mascarado, não o real. */
export function assertNoMaskedValues(fields: Record<string, unknown>) {
  const found = Object.entries(fields).filter(
    ([, value]) => value !== undefined && JSON.stringify(value)?.includes(MASKED_VALUE)
  ).map(([key]) => key);
  if (found.length === 0) return;
  throw new Error(
    `${found.map(key => `"${key}"`).join(', ')} contains "${MASKED_VALUE}" — a value masked by list_requests / search_requests / get_response, not the real one. ` +
      'Writing it would replace the real secret. Send the field without the masked part (for a header or auth value, send "[redacted — set in DevFlow]" to keep the current one). Nothing was changed.'
  );
}

/** Campo que o agente costuma mandar no lugar errado → onde ele vai. */
const FIELD_HINTS: Record<string, string> = {
  script: 'use preRequestScript / postResponseScript, or set_request_script',
  scripts: 'use preRequestScript / postResponseScript, or set_request_script',
  tests: 'pm.test goes in postResponseScript',
  test: 'pm.test goes in postResponseScript',
  query: 'put the query string in url',
  queryParams: 'put the query string in url',
  params: 'path params go in pathParams; the query string goes in url',
  title: 'use name',
  requestName: 'use name',
  folderId: 'use move_item to move it',
  parentFolderId: 'use move_item to move it',
  docs: 'use description',
  documentation: 'use description',
};

/** "[redacted — set in DevFlow]" devolvido pelo agente = mantenha o valor atual. */
function keepIfRedacted(incoming: string | undefined, current: string | undefined, what: string): string | undefined {
  if (incoming === undefined) return current;
  if (incoming.trim() !== REDACTED) return incoming;
  if (current === undefined) {
    throw new Error(`${what} is "${REDACTED}" but there is no current value to keep. Use a {{variable}}.`);
  }
  return current;
}

/**
 * A request com os campos do patch aplicados. Só os campos enviados mudam;
 * `headers`, `pathParams` e `auth.oauth2`, quando enviados, são a lista
 * inteira (o que ficar de fora sai).
 */
/**
 * Lista chave/valor (headers) no formato que um modelo mais fraco manda: a lista,
 * o texto JSON dela, ou um objeto {"Nome": "valor"}. Antes só a lista de verdade
 * valia: o create_request descartava os outros em silêncio (a request saía sem
 * o header da chave da API, 401 depois) e o update_request quebrava com
 * "patch.headers.filter is not a function".
 */
export function keyValueListArg(value: unknown, name: string): { key: string; value?: string; enabled?: boolean }[] | undefined {
  if (value === undefined || value === null) return undefined;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return [];
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  }
  if (Array.isArray(parsed)) {
    if (parsed.every(entry => entry && typeof entry === 'object' && 'key' in entry)) return parsed as { key: string; value?: string }[];
  } else if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed as Record<string, unknown>).map(([key, v]) => ({ key, value: v === undefined || v === null ? '' : String(v) }));
  }
  throw new Error(`${name} must be a list like [{"key": "Content-Type", "value": "application/json"}] or an object {"Content-Type": "application/json"} (got ${JSON.stringify(value).slice(0, 80)}).`);
}

/** Path params: objeto, texto JSON dele, ou lista [{key, value}]. Antes um texto virava um parâmetro por caractere. */
export function pathParamsArg(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' || Array.isArray(value)) {
    const list = keyValueListArg(value, 'pathParams') ?? [];
    return Object.fromEntries(list.map(entry => [entry.key, entry.value ?? '']));
  }
  if (typeof value === 'object') return value as Record<string, string>;
  throw new Error(`pathParams must be an object like {"id": "{{bookingId}}"} (got ${JSON.stringify(value).slice(0, 80)}).`);
}

export function applyRequestPatch(item: CollectionItem, patch: RequestPatch): { item: CollectionItem; changed: string[] } {
  if (item.type !== 'request') throw new Error(`"${item.name}" is a ${item.type}, not a request.`);
  if (item.protocol === 'grpc') throw new Error(`"${item.name}" is a gRPC request: edit it in the app.`);
  // Campo que não existe era ignorado calado: o agente achava que tinha
  // mudado (ou recebia "Nothing to change" sem saber por quê).
  const unknown = Object.keys(patch).filter(
    key => (patch as Record<string, unknown>)[key] !== undefined && !(PATCH_FIELDS as string[]).includes(key) && key !== 'name'
  );
  if (unknown.length > 0) {
    throw new Error(
      `Unknown field(s): ${unknown.map(key => `"${key}"${FIELD_HINTS[key] ? ` (${FIELD_HINTS[key]})` : ''}`).join(', ')}. ` +
        `The fields are: name, ${PATCH_FIELDS.join(', ')}. Nothing was changed.`
    );
  }
  const changed = PATCH_FIELDS.filter(field => patch[field] !== undefined);
  if (changed.length === 0) {
    throw new Error(`Nothing to change. Send at least one of: ${PATCH_FIELDS.join(', ')}.`);
  }

  // "•••" é a máscara que list_requests / search_requests / get_response
  // mostram no lugar de um segredo. Gravado de volta, apagava a chave real.
  // Na URL, o parâmetro mascarado volta pro valor que já estava lá; em
  // qualquer outro campo, a escrita é recusada.
  if (patch.url !== undefined) patch = { ...patch, url: restoreMaskedQuery(String(patch.url), item.request?.url ?? '') };
  // Body e scripts lidos mascarados pelo get_request: o valor real volta pro lugar.
  if (typeof patch.body === 'string') patch = { ...patch, body: restoreMaskedText(patch.body, item.request?.body) };
  if (typeof patch.preRequestScript === 'string') {
    patch = { ...patch, preRequestScript: restoreMaskedText(patch.preRequestScript, item.request?.scripts?.preRequest) };
  }
  if (typeof patch.postResponseScript === 'string') {
    patch = { ...patch, postResponseScript: restoreMaskedText(patch.postResponseScript, item.request?.scripts?.postResponse) };
  }
  assertNoMaskedValues(patch as Record<string, unknown>);

  const req = structuredClone(item.request ?? { url: '', urlexport: { host: [], path: [], raw: '' }, headers: [] });
  let method = item.method;

  if (patch.method !== undefined) {
    const upper = String(patch.method).toUpperCase();
    if (!(HTTP_METHODS as readonly string[]).includes(upper)) {
      throw new Error(`Invalid method "${patch.method}". Use one of ${HTTP_METHODS.join(', ')}.`);
    }
    method = upper as CollectionItem['method'];
  }

  if (patch.url !== undefined) {
    req.url = String(patch.url).trim();
    req.urlexport = { ...(req.urlexport ?? { host: [], path: [] }), raw: req.url };
  }

  // Formatos tolerantes (ver keyValueListArg / pathParamsArg).
  patch = {
    ...patch,
    ...(patch.headers !== undefined ? { headers: keyValueListArg(patch.headers, 'headers') } : {}),
    ...(patch.pathParams !== undefined ? { pathParams: pathParamsArg(patch.pathParams) } : {}),
  };
  if (patch.pathParams !== undefined) {
    const current = req.urlexport?.variable ?? [];
    req.urlexport = {
      ...(req.urlexport ?? { host: [], path: [], raw: req.url }),
      variable: Object.entries(patch.pathParams).map(([key, value]) => {
        const existing = current.find(v => v.key === key);
        return { id: existing?.id ?? crypto.randomUUID(), key, value: String(value ?? ''), enabled: true };
      }),
    };
  }

  if (patch.headers !== undefined) {
    const current = req.headers ?? [];
    req.headers = patch.headers
      .filter(h => h?.key)
      .map((h): Header => {
        const existing = current.find(c => c.key.toLowerCase() === String(h.key).toLowerCase());
        return {
          key: String(h.key),
          value: keepIfRedacted(h.value === undefined ? undefined : String(h.value), existing?.value, `Header "${h.key}"`) ?? '',
          enabled: h.enabled !== false,
        };
      });
  }

  if (patch.body !== undefined) req.body = String(patch.body);
  if (patch.bodyType !== undefined) {
    if (!['none', 'raw', 'graphql'].includes(patch.bodyType)) {
      throw new Error(`Invalid bodyType "${patch.bodyType}". Use none, raw or graphql.`);
    }
    req.bodyType = patch.bodyType;
  }

  if (patch.auth !== undefined) {
    const current = req.auth ?? { type: 'none' };
    const type = patch.auth.type ?? current.type ?? 'none';
    if (!(AUTH_TYPES as readonly string[]).includes(type)) {
      throw new Error(`Invalid auth type "${type}". Use one of ${AUTH_TYPES.join(', ')}.`);
    }
    // Trocar o tipo começa do zero (um token de bearer não vira senha de basic).
    const base = type === current.type ? current : { type };
    const next = { ...base, type } as NonNullable<typeof req.auth>;
    for (const field of ['token', 'username', 'password', 'key', 'value'] as const) {
      if (patch.auth[field] !== undefined) {
        next[field] = keepIfRedacted(String(patch.auth[field]), base[field as keyof typeof base] as string | undefined, `Auth ${field}`);
      }
    }
    if (patch.auth.oauth2 !== undefined) {
      const currentEntries = type === current.type ? current.oauth2 ?? [] : [];
      next.oauth2 = patch.auth.oauth2
        .filter(e => e?.key)
        .map(e => ({
          key: String(e.key),
          value: keepIfRedacted(e.value === undefined ? undefined : String(e.value), currentEntries.find(c => c.key === e.key)?.value, `OAuth2 "${e.key}"`) ?? '',
          enabled: e.enabled !== false,
        }));
    }
    req.auth = next;
  }

  if (patch.preRequestScript !== undefined || patch.postResponseScript !== undefined) {
    req.scripts = {
      preRequest: patch.preRequestScript !== undefined ? String(patch.preRequestScript) : req.scripts?.preRequest ?? '',
      postResponse: patch.postResponseScript !== undefined ? String(patch.postResponseScript) : req.scripts?.postResponse ?? '',
    };
  }

  // URL vazia só num passo de token (OAuth 2.0): em qualquer outra request
  // o envio falharia.
  if (!req.url?.trim() && req.auth?.type !== 'oauth2') {
    throw new Error('url cannot be empty (only an OAuth 2.0 token step has no URL).');
  }

  const next: CollectionItem = { ...item, method, request: req };
  // Docs: texto vazio tira a documentação, em vez de gravar "".
  if (patch.description !== undefined) {
    if (String(patch.description).trim()) next.description = String(patch.description);
    else delete next.description;
  }
  return { item: next, changed };
}

// ── Mover ────────────────────────────────────────────────────────────────

function find(tree: CollectionItem[], id: string): CollectionItem | undefined {
  for (const item of tree) {
    if (item.id === id) return item;
    const below = item.item ? find(item.item, id) : undefined;
    if (below) return below;
  }
  return undefined;
}

function without(tree: CollectionItem[], id: string): CollectionItem[] {
  return tree.filter(item => item.id !== id).map(item => (item.item ? { ...item, item: without(item.item, id) } : item));
}

function insertInto(tree: CollectionItem[], parentId: string | null, index: number, node: CollectionItem): CollectionItem[] {
  const place = (list: CollectionItem[]) => {
    const next = [...list];
    next.splice(Math.min(Math.max(index, 0), next.length), 0, node);
    return next;
  };
  if (parentId === null) return place(tree);
  return tree.map(item => {
    if (item.id === parentId) return { ...item, item: place(item.item ?? []) };
    return item.item ? { ...item, item: insertInto(item.item, parentId, index, node) } : item;
  });
}

/**
 * Move `id` para dentro de `targetFolderId` (null = raiz, só pra pasta), na
 * posição `position` (1 = primeiro; ausente = último). Dentro da mesma pasta,
 * é reordenar — é assim que se insere um passo no meio de um flow.
 */
/**
 * Grava no item `id` os campos de `next` (o item editado por uma ferramenta
 * do MCP), trocando-o de verdade: campo que não veio em `next` SAI — juntar
 * por cima (patchNode) deixava a doc "removida" lá.
 *
 * Os filhos (passos da pasta, examples da request) ficam os da árvore de
 * AGORA: a ferramenta edita o item em si, e a cópia dela pode ser de antes de
 * uma edição feita no app nesse meio tempo.
 */
export function replaceNodeFields(items: CollectionItem[], id: string, next: CollectionItem): CollectionItem[] {
  return items.map(node => {
    if (node.id === id) {
      const out: CollectionItem = { ...next, id: node.id };
      if (node.item) out.item = node.item;
      else delete out.item;
      return out;
    }
    return node.item ? { ...node, item: replaceNodeFields(node.item, id, next) } : node;
  });
}

export function moveItem(
  tree: CollectionItem[],
  id: string,
  targetFolderId: string | null,
  position?: number
): { tree: CollectionItem[]; from: string | null; index: number } {
  const node = find(tree, id);
  if (!node) throw new Error(`Item "${id}" not found.`);
  if (node.type === 'example') throw new Error(`"${node.name}" is a Saved Example: it moves with its request.`);
  if (targetFolderId === null && node.type !== 'folder') {
    throw new Error(`"${node.name}" is a request: only folders can be at the top level. Pass targetFolderId.`);
  }
  if (targetFolderId !== null) {
    const target = find(tree, targetFolderId);
    if (!target) throw new Error(`Folder "${targetFolderId}" not found.`);
    if (target.type !== 'folder') throw new Error(`"${target.name}" is not a folder.`);
    if (target.id === id || find([node], target.id)) {
      throw new Error(`"${node.name}" cannot be moved into itself.`);
    }
  }
  const fromParent = (function parentOf(list: CollectionItem[], parent: string | null): string | null | undefined {
    for (const item of list) {
      if (item.id === id) return parent;
      const below = item.item ? parentOf(item.item, item.id) : undefined;
      if (below !== undefined) return below;
    }
    return undefined;
  })(tree, null) ?? null;

  const base = without(tree, id);
  const siblings = targetFolderId === null ? base : find(base, targetFolderId)?.item ?? [];
  const index = position === undefined || !Number.isFinite(Number(position)) ? siblings.length : Math.max(1, Math.floor(Number(position))) - 1;
  const clamped = Math.min(index, siblings.length);
  return { tree: insertInto(base, targetFolderId, clamped, node), from: fromParent, index: clamped };
}
