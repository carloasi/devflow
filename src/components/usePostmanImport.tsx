'use client';

/**
 * usePostmanImport
 * ─────────────────────────────────────────────────────────────────────────────
 * Normaliza qualquer payload vindo do GitHub para o formato interno
 * CollectionItem[] / EnvironmentItem[].
 *
 * Suporta:
 *   • Postman Collection v2.0 e v2.1  ({ info: { schema }, item: [...] })
 *   • Postman Environment Export       ({ id, name, values: [...] })
 *   • Array puro de CollectionItem[]   (formato interno do app)
 *   • Array puro de EnvironmentItem[]  (formato interno do app)
 *   • Wrapper { collections, environments } salvo pelo GitHubSync
 */

import { useCallback, useState } from 'react';
import { CollectionItem }        from '@/app/types/CollectionItem';
import { QueryParam }            from '@/app/types/QueryParam';
import { normalizeAuthType }     from '@/app/types/AuthorizationDetails';
import { normalizeExampleLanguage } from '@/lib/exampleLanguage';
import { parseQueryString, safeDecodeURIComponent } from '@/components/helper/buildFinalUrl';

// ─── Tipos auxiliares ─────────────────────────────────────────────────────────

export interface EnvVariable {
  key:     string;
  value:   string;
  enabled: boolean;
  type:    'default' | 'secret';
  // O export sempre gravou a descrição; era o import que a descartava, aqui
  // na leitura — então ela sumia já na entrada, e os quatro lugares que
  // remontam a lista depois disso nunca tiveram o que passar adiante.
  description?: string;
}

export interface EnvironmentItem {
  id:     string;
  name:   string;
  values: EnvVariable[];
}

export interface ImportResult {
  collections:  CollectionItem[] | null;
  environments: EnvironmentItem[] | null;
  summary:      string;
  warnings:     string[];
  // Collection do Postman (formato com `info`): nome, descrição e as
  // variáveis dela. O DevFlow não tem variável de collection — quem importa
  // decide o que fazer (o botão de Import cria um environment com elas).
  // Antes iam pro lixo e todo {{baseUrl}} parava de resolver.
  collectionName?:        string;
  collectionDescription?: string;
  collectionVariables?:   EnvVariable[];
}

// ─── Tipo local para o campo request (evita depender de RequestDetails) ───────
// Espelha o que CollectionItem.request precisa ter — ajuste se seu tipo divergir.

interface NormalizedRequest {
  url:       string;
  urlexport: {
    raw:      string;
    host:     string[];
    path:     string[];
    variable: QueryParam[];
  };
  headers:  Array<{ key: string; value: string; enabled: boolean }>;
  disabledQueryParams?: Array<{ key: string; value: string }>;
  body:     string;
  bodyType: 'none' | 'raw' | 'graphql';
  auth:     {
    type:     'none' | 'bearer' | 'basic' | 'oauth2' | 'apikey';
    token?:   string;
    username?: string;
    password?: string;
    key?:     string;
    value?:   string;
    oauth2?:  Array<{ key: string; value: string; enabled: boolean }>;
  };
  scripts: {
    preRequest:   string;
    postResponse: string;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function uid(): string {
  return typeof crypto !== 'undefined'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

function isPostmanSchema(schema: string): boolean {
  return (
    schema.includes('schema.getpostman.com') ||
    schema.includes('v2.0.0') ||
    schema.includes('v2.1.0')
  );
}

function normalizeUrl(urlField: unknown): string {
  if (!urlField) return '';
  if (typeof urlField === 'string') return urlField;
  const u = urlField as Record<string, unknown>;
  if (typeof u['raw'] === 'string') return u['raw'];
  // Sem `raw`, monta pelas partes. Antes saía sempre https://host/path:
  // protocolo, porta e query sumiam ("http://localhost:8080/x?a=1" virava
  // "https://localhost/x"), e um host {{baseUrl}} ganhava https:// na frente.
  const host = Array.isArray(u['host']) ? (u['host'] as string[]).join('.') : String(u['host'] ?? '');
  const path = Array.isArray(u['path'])
    ? '/' + (u['path'] as string[]).join('/')
    : typeof u['path'] === 'string' ? '/' + String(u['path']).replace(/^\//, '') : '';
  const port = u['port'] !== undefined && u['port'] !== '' ? `:${u['port']}` : '';
  const query = Array.isArray(u['query'])
    ? (u['query'] as any[])
        .filter(q => q && q.disabled !== true && q.key)
        .map(q => (q.value === undefined || q.value === null ? String(q.key) : `${q.key}=${q.value}`))
        .join('&')
    : '';
  const protocol = typeof u['protocol'] === 'string' && u['protocol']
    ? `${u['protocol']}://`
    : host.startsWith('{{') ? '' : 'https://';
  const base = host ? `${protocol}${host}${port}${path}` : path;
  return query ? `${base}?${query}` : base;
}

/**
 * Os parâmetros de query desmarcados e a URL sem eles. Há export que os repete
 * no `raw`: lá iam ligados na request. Só sai do `raw` o que sobra além dos
 * marcados — o mesmo par pode estar nas duas situações.
 */
function splitDisabledQuery(urlField: unknown, url: string): {
  url: string;
  disabled: Array<{ key: string; value: string }>;
} {
  const query = (urlField as { query?: unknown } | null | undefined)?.query;
  if (!Array.isArray(query)) return { url, disabled: [] };

  const entries = query
    .filter(q => q && (q.key || q.value))
    .map(q => ({
      // Decodificado como os da URL (ver parseQueryString).
      key: safeDecodeURIComponent(String(q.key ?? '')),
      value: safeDecodeURIComponent(String(q.value ?? '')),
      off: q.disabled === true,
    }));
  const disabled = entries.filter(q => q.off).map(({ key, value }) => ({ key, value }));
  if (disabled.length === 0) return { url, disabled };

  const [, base, queryText, hash] = url.match(/^([^?#]*)(?:\?([^#]*))?([\s\S]*)$/) ?? [];
  if (!queryText) return { url, disabled };

  const same = (a: { key: string; value: string }, b: { key: string; value: string }) =>
    a.key === b.key && a.value === b.value;
  const pairs = queryText.split('&').filter(Boolean).map(text => ({ text, ...parseQueryString(`?${text}`)[0] }));
  for (const off of disabled) {
    const inUrl = pairs.filter(p => same(p, off)).length;
    const on = entries.filter(q => !q.off && same(q, off)).length;
    if (inUrl > on) pairs.splice(pairs.findLastIndex(p => same(p, off)), 1);
  }
  const rest = pairs.map(p => p.text).join('&');
  return { url: `${base}${rest ? `?${rest}` : ''}${hash}`, disabled };
}

function normalizeHeaders(
  headersField: unknown
): Array<{ key: string; value: string; enabled: boolean }> {
  // Exports antigos guardam os headers de resposta como texto cru
  // ("Content-Type: application/json\nX-Id: 1").
  if (typeof headersField === 'string') {
    return headersField
      .split(/\r?\n/)
      .map(line => line.match(/^([^:]+):\s*(.*)$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map(m => ({ key: m[1].trim(), value: m[2].trim(), enabled: true }));
  }
  if (!Array.isArray(headersField)) return [];
  return headersField.map((h: any) => ({
    key:     String(h.key   ?? h.name  ?? ''),
    value:   String(h.value ?? ''),
    enabled: h.disabled !== true && h.enabled !== false,
  }));
}

function normalizePathParams(urlField: unknown): QueryParam[] {
  if (!urlField || typeof urlField === 'string') return [];
  const u    = urlField as Record<string, unknown>;
  const vars = Array.isArray(u['variable']) ? (u['variable'] as any[]) : [];

  // Algumas collections trazem a chave com ":" grudado (typo de quem criou
  // a request original, ex: "journeyKey:"), o que cria uma segunda linha
  // duplicada pro mesmo path variable ("journeyKey:" vs "journeyKey").
  // Limpa e deduplica por chave normalizada aqui, na origem do import.
  const seen = new Map<string, QueryParam>();
  const order: string[] = [];

  for (const v of vars) {
    const key = String(v.key ?? v.id ?? '').replace(/^:+|:+$/g, '').trim();
    const value = String(v.value ?? '');
    const enabled = v.disabled !== true;

    const existing = seen.get(key);
    if (!existing) {
      order.push(key);
      seen.set(key, { id: uid(), key, value, enabled });
    } else if (!existing.value && value) {
      seen.set(key, { ...existing, value });
    }
  }

  return order.map((k) => seen.get(k)!);
}

const OAUTH2_KEY_ALIASES: Record<string, string> = {
  redirect_uri: 'callbackUrl',
  grant_type: 'grantType',
  client_authentication: 'clientAuthentication',
  addTokenTo: 'addTokenTo',
};

// Tipos de auth do Postman que o DevFlow tem; os outros (digest, awsv4,
// ntlm...) entram sem auth, com aviso.
const SUPPORTED_AUTH = new Set(['none', 'bearer', 'basic', 'oauth2', 'apikey']);

function normalizeAuth(authField: unknown, notes?: string[]): NormalizedRequest['auth'] {
  if (!authField || typeof authField !== 'object') return { type: 'none' };
  const a    = authField as Record<string, unknown>;
  // O Postman usa 'noauth'; o app usa 'none' — sem essa normalização o valor
  // 'noauth' vazava pro seletor de Auth da UI, que não reconhece esse tipo.
  const type = normalizeAuthType(a['type']) as NormalizedRequest['auth']['type'];

  if (type === 'bearer') {
    const bearerArr = Array.isArray(a['bearer']) ? (a['bearer'] as any[]) : [];
    const token     = bearerArr.find((b: any) => b.key === 'token')?.value
                    ?? String(a['token'] ?? '');
    return { type: 'bearer', token };
  }

  if (type === 'oauth2') {
    const raw  = a['oauth2'];
    const list: Array<{ key: string; value: string; enabled: boolean }> = Array.isArray(raw)
      ? (raw as any[]).map((item: any) => ({
          key:     OAUTH2_KEY_ALIASES[String(item.key ?? '')] ?? String(item.key ?? ''),
          value:   String(item.value ?? ''),
          enabled: item.disabled !== true,
        }))
      : raw && typeof raw === 'object'
        ? Object.entries(raw as Record<string, unknown>).map(([key, value]) => ({
            key: OAUTH2_KEY_ALIASES[key] ?? key,
            value: String(value ?? ''),
            enabled: true,
          }))
        : [];
    return { type: 'oauth2', oauth2: list };
  }

  if (type === 'basic') {
    const basicArr  = Array.isArray(a['basic']) ? (a['basic'] as any[]) : [];
    const findVal   = (k: string) => basicArr.find((i: any) => i.key === k)?.value ?? '';
    return {
      type:     'basic',
      username: findVal('username') || String(a['username'] ?? ''),
      password: findVal('password') || String(a['password'] ?? ''),
    };
  }

  if (type === 'apikey') {
    // O Postman guarda key/value dentro do array `apikey` (mesmo padrão de
    // basic/bearer) — key/value soltos em `a` não existem no formato real,
    // então a leitura direta sempre voltava vazia.
    const apikeyArr = Array.isArray(a['apikey']) ? (a['apikey'] as any[]) : [];
    const findVal    = (k: string) => apikeyArr.find((i: any) => i.key === k)?.value ?? '';
    return {
      type:  'apikey',
      key:   findVal('key')   || String(a['key']   ?? ''),
      value: findVal('value') || String(a['value'] ?? ''),
    };
  }

  if (!SUPPORTED_AUTH.has(type)) notes?.push(`uses "${type}" auth, which DevFlow doesn't support — imported without auth`);
  return { type: 'none' };
}

function normalizeBody(
  bodyField: unknown,
  notes?: string[]
): { body: string; bodyType: 'none' | 'raw' | 'graphql'; contentType?: string } {
  if (!bodyField || typeof bodyField !== 'object') return { body: '', bodyType: 'none' };
  const b    = bodyField as Record<string, unknown>;
  const mode = String(b['mode'] ?? 'none');

  if (mode === 'raw') {
    return { body: String(b['raw'] ?? ''), bodyType: 'raw' };
  }

  // Remonta no MESMO formato JSON.stringify({query, variables}) que o
  // RequestBodySelector grava (ver serializeGraphQLBody), pra reabrir a
  // request já preenchida na aba GraphQL em vez de cair em "raw".
  if (mode === 'graphql') {
    const gql = (b['graphql'] ?? {}) as Record<string, unknown>;
    const query = String(gql['query'] ?? '');
    const rawVariables = gql['variables'];
    const variables = typeof rawVariables === 'string'
      ? rawVariables
      : JSON.stringify(rawVariables ?? {}, null, 2);
    return { body: JSON.stringify({ query, variables }), bodyType: 'graphql' };
  }

  // Formulário urlencoded vira o texto que ele de fato envia (a=1&b=2), com
  // o Content-Type dele. Antes virava o JSON da lista de campos — que ia
  // como corpo da request, e a API recebia um array em vez do formulário.
  if (mode === 'urlencoded' && Array.isArray(b['urlencoded'])) {
    const body = (b['urlencoded'] as any[])
      .filter(f => f && f.disabled !== true && f.key)
      .map(f => `${encodeURIComponent(String(f.key))}=${encodeURIComponent(String(f.value ?? ''))}`)
      .join('&');
    return { body, bodyType: body ? 'raw' : 'none', contentType: 'application/x-www-form-urlencoded' };
  }

  if (mode === 'formdata' || mode === 'urlencoded') {
    // form-data (multipart, com arquivo) o DevFlow não envia: fica o JSON
    // dos campos pra não perder a informação, e o aviso diz que precisa
    // ser refeito.
    if (mode === 'formdata') notes?.push(`has a form-data body, which DevFlow doesn't send — kept as text, redo it as raw`);
    const fields = b[mode];
    try {
      return { body: JSON.stringify(fields, null, 2), bodyType: 'raw' };
    } catch {
      return { body: '', bodyType: 'none' };
    }
  }

  return { body: '', bodyType: 'none' };
}

function normalizeScripts(
  eventField: unknown,
  fallbackEvents?: unknown
): NormalizedRequest['scripts'] {
  const result = { preRequest: '', postResponse: '' };
  const events: any[] = Array.isArray(eventField)
    ? (eventField as any[])
    : Array.isArray(fallbackEvents) ? (fallbackEvents as any[]) : [];

  for (const evt of events) {
    const exec = Array.isArray(evt.script?.exec)
      ? (evt.script.exec as string[]).join('\n')
      : String(evt.script?.exec ?? '');

    if (evt.listen === 'prerequest') result.preRequest  = exec;
    if (evt.listen === 'test')       result.postResponse = exec;
  }

  return result;
}

// Monta o NormalizedRequest a partir de um objeto `request` (ou
// `originalRequest`, mesmo formato) do Postman — reaproveitado tanto pela
// request "de verdade" de um item quanto pelo `originalRequest` de cada
// Saved Example dela (ambos guardam o snapshot no mesmo formato).
function normalizeRequestObject(
  req: Record<string, unknown>,
  eventField?: unknown,
  fallbackEvents?: unknown,
  // Auth da pasta/collection mais próxima — usada quando a request não tem
  // a sua (no Postman, "Inherit auth from parent" = sem campo auth).
  inheritedAuth?: unknown,
  // O que não deu pra trazer como está (vira aviso no import).
  notes?: string[]
): NormalizedRequest {
  const rawUrl             = req['url']
  const { url, disabled }  = splitDisabledQuery(rawUrl, normalizeUrl(rawUrl))
  const { body, bodyType, contentType } = normalizeBody(req['body'], notes)
  const headers = normalizeHeaders(req['header'] ?? req['headers'])
  if (contentType && !headers.some(h => h.key.toLowerCase() === 'content-type')) {
    headers.push({ key: 'Content-Type', value: contentType, enabled: true })
  }
  const authSource = ownAuth(req['auth']) ?? inheritedAuth
  const apikey = (authSource as any)?.type === 'apikey' ? (authSource as any).apikey : undefined
  const apikeyIn = Array.isArray(apikey) ? apikey.find((i: any) => i?.key === 'in')?.value : undefined
  if (apikeyIn === 'query') notes?.push('sends its API key in the query string; DevFlow sends API keys as a header')
  const scripts             = normalizeScripts(eventField ?? req['event'], fallbackEvents)

  return {
    url,
    urlexport: {
      raw:      url,
      host:     Array.isArray((rawUrl as any)?.host) ? (rawUrl as any).host : [],
      path:     Array.isArray((rawUrl as any)?.path) ? (rawUrl as any).path : [],
      variable: normalizePathParams(rawUrl),
    },
    headers,
    ...(disabled.length > 0 ? { disabledQueryParams: disabled } : {}),
    body,
    bodyType,
    auth:     normalizeAuth(authSource, notes),
    scripts,
  }
}

// Auth definida no próprio nível, ou undefined se ele herda do pai.
// "noauth" é explícito (sem auth, sem herdar); "inherit" e ausência herdam.
/** Lista de `event` do Postman com algum script de verdade. */
function hasScripts(eventField: unknown): boolean {
  if (!Array.isArray(eventField)) return false;
  return eventField.some((evt: any) => {
    const exec = evt?.script?.exec;
    const text = Array.isArray(exec) ? exec.join('\n') : String(exec ?? '');
    return text.trim() !== '';
  });
}

function ownAuth(authField: unknown): unknown {
  if (!authField || typeof authField !== 'object') return undefined;
  const type = String((authField as Record<string, unknown>)['type'] ?? '').toLowerCase();
  return type === '' || type === 'inherit' ? undefined : authField;
}

function normalizeMethod(req: Record<string, unknown>): string {
  return typeof req['method'] === 'string' ? (req['method'] as string).toUpperCase() : 'GET'
}

// ─── Conversor: response[] do Postman (Saved Examples) → CollectionItem[] ─────
// item.response[] no schema Postman: { id, name, originalRequest, status,
// code, header: [{key,value}], cookie, body, _postman_previewlanguage }.
// Viram filhos type:'example' do request, pra aparecer na árvore igual ao
// Postman de verdade (request > exemplos nomeados). `originalRequest` é o
// snapshot completo da request (method/url/headers/body/auth) — sem
// convertê-lo, o body/URL da request não carregava ao abrir o example.
function convertPostmanExample(
  raw: any,
  parent: { method: string; request: NormalizedRequest; auth: unknown }
): CollectionItem {
  const bodyField = raw?.body;
  const body = typeof bodyField === 'string'
    ? bodyField
    : bodyField !== undefined && bodyField !== null
      ? JSON.stringify(bodyField, null, 2)
      : '';

  const original = raw?.originalRequest;
  const hasOriginal = original && typeof original === 'object' && Object.keys(original).length > 0;
  const headers = normalizeHeaders(raw?.header ?? raw?.headers);
  const code = Number(raw?.code) || 200;

  // Sem originalRequest (exports antigos/feitos à mão) o example documenta a
  // própria request dona — antes virava um GET com URL vazia. O snapshot não
  // costuma trazer auth: herda a da request (que já resolveu a herança da
  // pasta/collection), igual o Postman faz no Try.
  const request = hasOriginal
    ? normalizeRequestObject(original as Record<string, unknown>, undefined, undefined, parent.auth)
    : { ...parent.request, headers: parent.request.headers.map(h => ({ ...h })) };

  return {
    id:      raw?.id ?? uid(),
    name:    raw?.name ?? 'Example',
    type:    'example',
    method:  hasOriginal ? normalizeMethod(original as Record<string, unknown>) : parent.method,
    request,
    example: {
      status:          String(raw?.status ?? '') || 'OK',
      code,
      headers,
      body,
      previewLanguage: normalizeExampleLanguage(raw?._postman_previewlanguage, headers, body),
    },
  } as unknown as CollectionItem;
}

// ─────────────────────────────────────────────────────────────────────────────
// Conversor: item Postman raw → CollectionItem interno
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A doc no formato Postman: texto, ou o objeto {content, type, version} que o
 * schema v2.1 também aceita (e que sumia no import).
 */
function postmanDescription(value: unknown): string | undefined {
  const raw =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && typeof (value as { content?: unknown }).content === 'string'
        ? (value as { content: string }).content
        : '';
  const clean = raw.trim();
  return clean || undefined;
}

// O arquivo é editável à mão no repositório (ver comentário logo abaixo em
// convertPostmanItem sobre markers/markerNotes) — um "null" perdido numa
// lista de itens não pode derrubar o import inteiro com uma exceção; pula só
// esse item, com aviso.
function convertPostmanItems(list: any[], warnings: string[], inheritedAuth?: unknown): CollectionItem[] {
  const items: CollectionItem[] = [];
  list.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') {
      warnings.push(`Item ${index + 1} is empty or malformed and was skipped.`);
      return;
    }
    items.push(convertPostmanItem(raw, warnings, inheritedAuth));
  });
  return items;
}

function convertPostmanItem(raw: any, warnings: string[], inheritedAuth?: unknown): CollectionItem {
  // Pasta = tem "item" (mesmo vazio) e não tem "request". Antes só contava
  // como pasta se tivesse filhos, e uma pasta vazia virava request sem URL.
  // O Postman guarda a descrição da pasta/collection no próprio item e a da
  // request dentro de `request`. Lê as duas formas, porque o mesmo arquivo
  // traz as duas — e aqui ambas viram CollectionItem.description.
  const text = postmanDescription;
  // Postman v2.0 aceita "request": "https://..." (só a URL, GET).
  if (typeof raw.request === 'string') raw = { ...raw, request: { method: 'GET', url: raw.request } };
  const rawRequest = (raw.request ?? {}) as Record<string, unknown>;
  const description = text(raw.description) ?? text(rawRequest.description);

  // Marcadores (ver lib/markers.ts) sao do time e viajam DENTRO do no. Este
  // conversor e o caminho do pull do GitHub, nao so do import de arquivo
  // Postman: sem copiar aqui, baixar atualizacoes apagaria silenciosamente
  // a marcacao de todo mundo. So ids, so strings.
  const markers = Array.isArray(raw.markers)
    ? (raw.markers as unknown[]).filter((id): id is string => typeof id === 'string' && !!id)
    : [];

  // Notas por marca: so as que tem marca correspondente e texto de verdade.
  // O arquivo e editavel a mao no repositorio, entao nada aqui pode confiar
  // no formato.
  const noteEntries = Object.entries(
    (raw.markerNotes ?? {}) as Record<string, unknown>
  ).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === 'string' && !!entry[1].trim() && markers.includes(entry[0])
  );
  const markerNotes = Object.fromEntries(noteEntries.map(([k, v]) => [k, v.trim()]));

  const isFolder = Array.isArray(raw.item) && !raw.request;

  if (isFolder) {
    const folderAuth = ownAuth(raw.auth) ?? inheritedAuth;
    if (hasScripts(raw.event)) {
      warnings.push(`Folder "${raw.name ?? '?'}" has scripts; DevFlow only runs request scripts — they were left out.`);
    }
    return {
      id:      raw.id   ?? uid(),
      name:    raw.name ?? 'Unnamed Folder',
      type:    'folder',
      ...(description ? { description } : {}),
      ...(markers.length ? { markers } : {}),
      ...(noteEntries.length ? { markerNotes } : {}),
      item:    convertPostmanItems(raw.item as any[], warnings, folderAuth),
      method:  undefined,
      request: undefined,
    } as unknown as CollectionItem;
  }

  const req              = (raw.request ?? {}) as Record<string, unknown>;
  // Auth efetiva da request: a própria, senão a da pasta/collection.
  const effectiveAuth     = ownAuth(req['auth']) ?? inheritedAuth;
  const notes: string[]   = [];
  const normalizedRequest = normalizeRequestObject(req, raw.event, raw.events, effectiveAuth, notes);
  for (const note of notes) warnings.push(`"${raw.name ?? '?'}" ${note}.`);
  const method            = normalizeMethod(req);

  if (!normalizedRequest.url) warnings.push(`Item "${raw.name ?? '?'}" has no URL defined.`);

  const examples = Array.isArray(raw.response)
    ? (raw.response as any[]).map(example =>
        convertPostmanExample(example, { method, request: normalizedRequest, auth: effectiveAuth })
      )
    : [];

  return {
    id:      raw.id   ?? uid(),
    name:    raw.name ?? 'Unnamed Request',
    type:    'request',
    ...(description ? { description } : {}),
    ...(markers.length ? { markers } : {}),
    ...(noteEntries.length ? { markerNotes } : {}),
    method,
    request: normalizedRequest,
    item:    examples.length ? examples : undefined,
  } as unknown as CollectionItem;
}

// ─── Conversor: ambiente Postman → EnvironmentItem ────────────────────────────

function convertPostmanEnvironment(raw: any): EnvironmentItem {
  // Mesma razão do guard em parseCollectionsArray: arquivo editável à mão,
  // um "null" aqui (environment ou variável) não pode quebrar o import.
  raw = raw && typeof raw === 'object' ? raw : {};
  const values: EnvVariable[] = ((raw.values ?? raw.variables ?? []) as any[])
    .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
    .map(
    (v: any) => ({
      key:     String(v.key   ?? v.name  ?? ''),
      value:   String(v.value ?? ''),
      enabled: v.enabled !== false && v.disabled !== true,
      type:    v.type === 'secret' ? 'secret' : 'default',
      // Ausente fica ausente, em vez de virar string vazia: assim reimportar
      // um arquivo sem descrições não apaga as que já existem por aqui.
      ...(typeof v.description === 'string' && v.description !== ''
        ? { description: v.description }
        : {}),
    })
  );
  return {
    id:     raw.id ?? raw._postman_id ?? uid(),
    name:   raw.name ?? 'Unnamed Environment',
    values,
  };
}

// ─── Decide se o item já é CollectionItem interno ou precisa conversão ─────────

function parseCollectionsArray(arr: any[], warnings: string[]): CollectionItem[] {
  // O arquivo é editável à mão no repositório (ver comentário em
  // convertPostmanItem) — um "null" perdido no array não pode derrubar o
  // import inteiro com uma exceção; pula só esse item, com aviso.
  const items: CollectionItem[] = [];
  arr.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      warnings.push(`Item ${index + 1} is empty or malformed and was skipped.`);
      return;
    }
    items.push(
      item.type === 'folder' || item.type === 'request'
        ? (item as CollectionItem)
        : convertPostmanItem(item, warnings)
    );
  });
  return items;
}

// ─────────────────────────────────────────────────────────────────────────────
// Parser principal — detecta formato e roteia
// ─────────────────────────────────────────────────────────────────────────────

export function parsePostmanImport(raw: unknown): ImportResult {
  const warnings: string[]                   = [];
  let collections:  CollectionItem[]  | null = null;
  let environments: EnvironmentItem[] | null = null;
  let summary                                = '';

  try {
    if (raw === null || raw === undefined) {
      return { collections: null, environments: null, summary: 'Empty payload.', warnings: ['No data received.'] };
    }

    // ── 1. Wrapper { collections?, environments? } (GitHubSync) ───────────────
    if (
      !Array.isArray(raw) &&
      typeof raw === 'object' &&
      ('collections' in (raw as object) || 'environments' in (raw as object))
    ) {
      const w = raw as Record<string, unknown>;
      if (Array.isArray(w['collections'])) {
        collections = parseCollectionsArray(w['collections'] as any[], warnings);
      }
      if (Array.isArray(w['environments'])) {
        environments = (w['environments'] as any[]).map(convertPostmanEnvironment);
      }
      const parts: string[] = [];
      if (collections)  parts.push(`${collections.length} collection(s)`);
      if (environments) parts.push(`${environments.length} environment(s)`);
      summary = parts.length ? `Imported: ${parts.join(' and ')}.` : 'No data found in the wrapper.';
      return { collections, environments, summary, warnings };
    }

    // ── 2. Postman Collection Export { info: { schema }, item: [...] } ─────────
    if (
      !Array.isArray(raw) &&
      typeof raw === 'object' &&
      (raw as Record<string, unknown>)['info'] !== undefined
    ) {
      const col    = raw as Record<string, unknown>;
      const info   = col['info'] as Record<string, unknown>;
      const schema = String(info['schema'] ?? '');

      if (schema && !isPostmanSchema(schema)) {
        warnings.push(`Unknown schema: ${schema}. Trying to import anyway.`);
      }

      const items = Array.isArray(col['item']) ? (col['item'] as any[]) : [];
      if (hasScripts(col['event'])) {
        warnings.push('The collection has collection-level scripts; DevFlow only runs request scripts — they were left out.');
      }
      const collectionVariables: EnvVariable[] = Array.isArray(col['variable'])
        ? (col['variable'] as any[])
            .filter(v => v && (v.key ?? v.id))
            .map(v => ({
              key:     String(v.key ?? v.id),
              value:   typeof v.value === 'string' ? v.value : JSON.stringify(v.value ?? ''),
              enabled: v.disabled !== true,
              type:    v.type === 'secret' ? 'secret' as const : 'default' as const,
            }))
        : [];
      const infoName = typeof info['name'] === 'string' && info['name'].trim() ? info['name'].trim() : undefined;
      const infoDescription = postmanDescription(info['description']);
      // Auth definida na collection vale pra toda request que herda.
      const collectionAuth = ownAuth(col['auth']);
      collections = convertPostmanItems(items, warnings, collectionAuth);
      summary     = `Collection "${String(info['name'] ?? 'unnamed')}" — ${collections.length} item(s).`;
      return {
        collections, environments: null, summary, warnings,
        ...(infoName ? { collectionName: infoName } : {}),
        ...(infoDescription ? { collectionDescription: infoDescription } : {}),
        ...(collectionVariables.length ? { collectionVariables } : {}),
      };
    }

    // ── 3. Postman Environment Export { name, values } ────────────────────────
    if (
      !Array.isArray(raw) &&
      typeof raw === 'object' &&
      'values' in (raw as object) &&
      'name'   in (raw as object)
    ) {
      environments = [convertPostmanEnvironment(raw)];
      summary = `Environment "${(raw as any).name}" — ${environments[0].values.length} variable(s).`;
      return { collections: null, environments, summary, warnings };
    }

    // ── 4. Array puro ─────────────────────────────────────────────────────────
    if (Array.isArray(raw)) {
      const first = (raw as any[])[0];
      if (first && typeof first === 'object' && 'values' in first && 'name' in first) {
        environments = (raw as any[]).map(convertPostmanEnvironment);
        summary      = `${environments.length} environment(s) imported.`;
      } else {
        collections = parseCollectionsArray(raw as any[], warnings);
        summary     = `${collections.length} item(s) imported.`;
      }
      return { collections, environments, summary, warnings };
    }

    // ── 5. Unrecognized format ─────────────────────────────────────────────
    warnings.push('Unrecognized JSON structure.');
    return { collections: null, environments: null, summary: 'No data imported.', warnings };

  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      collections:  null,
      environments: null,
      summary:      'Error processing the file.',
      warnings:     [`Internal error: ${msg}`],
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Hook React
// ─────────────────────────────────────────────────────────────────────────────

export interface UsePostmanImportReturn {
  importData: (raw: unknown) => ImportResult;
  lastResult: ImportResult | null;
  reset:      () => void;
}

export function usePostmanImport(): UsePostmanImportReturn {
  const [lastResult, setLastResult] = useState<ImportResult | null>(null);

  const importData = useCallback((raw: unknown): ImportResult => {
    const result = parsePostmanImport(raw);
    setLastResult(result);
    return result;
  }, []);

  const reset = useCallback(() => setLastResult(null), []);

  return { importData, lastResult, reset };
}