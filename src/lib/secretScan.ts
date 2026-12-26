import type { CollectionItem } from '@/app/types/CollectionItem';

// ─────────────────────────────────────────────────────────────────────────
// Credenciais escritas direto nas requests, em vez de {{variavel}}.
//
// Num perfil real: 409 tokens JWT literais em 332 requests — e **361 deles já
// tinham expirado**, mediana de 328 dias, o mais antigo de 775. Nenhum ainda
// valia. Quem abre uma dessas e aperta Send leva 401 e vai investigar um
// token que morreu há um ano.
//
// Por isso isto classifica em vez de só apontar: token morto se apaga, token
// vivo se extrai para uma variável. Tratar os dois igual transformaria uma
// limpeza de cinco minutos numa revisão de 332 itens.
//
// A detecção segue a mesma regra do mcp/redactSecrets.ts — nome de campo que
// sugere credencial —, e referência a variável nunca conta: `{{token}}` é
// exatamente o que se quer ver no lugar.
// ─────────────────────────────────────────────────────────────────────────

/** Campos cujo NOME sugere credencial. Mesma regra da redação do MCP. */
const SECRET_KEY_REGEX = /auth|token|key|secret|password|senha|cookie|session/i;

const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.([A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]*/;

/**
 * Campos do OAuth2 que são de fato credencial.
 *
 * Lista fechada, e não a regra por nome: o conjunto de campos do OAuth2 é
 * fixo, e três dos que casam com `/token|auth/` não são segredo nenhum —
 * `tokenName` é rótulo, `authUrl` e `accessTokenUrl` são endereços. Numa base
 * real eram 249 achados falsos de 332, o bastante para a lista virar ruído.
 *
 * `clientId` fica de fora de propósito: identifica a aplicação, não autoriza.
 */
const OAUTH2_SECRET_FIELDS: ReadonlySet<string> = new Set([
  'clientSecret',
  'accessToken',
  'refreshToken',
  'password',
]);

export type SecretKind = 'jwt' | 'bearer' | 'basic' | 'apikey' | 'header' | 'oauth2';

export interface SecretFinding {
  requestId: string;
  requestName: string;
  /** Nomes dos ancestrais até a request, para localizar na árvore. */
  path: string[];
  kind: SecretKind;
  /** Onde o valor mora, para quem for aplicar a correção. */
  location:
    | { type: 'auth'; field: 'token' | 'password' | 'value' }
    | { type: 'oauth2'; key: string }
    // index: a ocorrência entre os headers com esse NOME (0, 1, 2...) — dois
    // headers podem ter o mesmo nome (um novo, um antigo desabilitado) com
    // valores diferentes; achar só pelo nome misturava os dois.
    | { type: 'header'; key: string; index: number }
    // Header da RESPOSTA salva num Example — diferente de `header` (que é da
    // request): mora em `item.example.headers`, não em `item.request.headers`.
    | { type: 'exampleHeader'; key: string; index: number };
  /** O valor mascarado — o original nunca sai daqui. */
  preview: string;
  /** Só para JWT: expirou? `null` quando não dá pra ler o `exp`. */
  expired: boolean | null;
  /** Há quantos dias expirou. */
  expiredDaysAgo?: number;
  /** Nome de variável sugerido, derivado do campo. */
  suggestedVariable: string;
  /**
   * O valor mora na CÓPIA da request guardada num example salvo
   * (`requestId` é o do example), não na request em si. Só aparece quando a
   * request já não tem o mesmo valor — ver scanTree.
   */
  inExampleRequest?: true;
}

/**
 * Identidade estável de um achado: request + onde o valor mora. Várias
 * requests têm o mesmo nome ("01 - Token v1"), então o nome não serve —
 * e o índice na lista muda quando um achado some depois de corrigido.
 */
export function findingKey(f: Pick<SecretFinding, 'requestId' | 'location'>): string {
  const loc = f.location;
  const where = loc.type === 'auth' ? loc.field : loc.type === 'oauth2' ? loc.key : `${loc.key}#${loc.index}`;
  return `${f.requestId}::${loc.type}::${where}`;
}

export function isVarReference(value: string): boolean {
  return /^\s*\{\{[^{}]+\}\}\s*$/.test(value);
}

/** Comprimento abaixo do qual não vale chamar de credencial. */
const MIN_SECRET_LENGTH = 8;

/**
 * Vale investigar?
 *
 * Qualquer  no valor já basta para NÃO ser achado. A primeira
 * versão exigia que o valor inteiro fosse a referência, e  * — a forma correta de escrever o header — caía como segredo literal: 2.352
 * falsos positivos numa base real, o bastante para a lista virar ruído e
 * ninguém olhar. Se a pessoa parametrizou, ela já fez o certo.
 *
 * O piso de tamanho tira o resto do ruído: , ,  em campo
 * cujo nome por acaso casa com a regra.
 */
function isLiteral(value: string | undefined): value is string {
  if (!value) return false;
  const text = value.trim();
  return text.length >= MIN_SECRET_LENGTH && !text.includes('{{');
}

/**
 * Mesma regra do scanner (nome do campo sugere credencial, valor literal e
 * comprido o bastante) — mas sem exigir uma `CollectionItem` inteira, pra
 * dar pra usar linha a linha em qualquer tela que mostre headers/variáveis,
 * como a de comparação com o GitHub (ver SyncDiff/EntryDiffTable.tsx).
 */
export function isLikelySecretValue(key: string | undefined, value: string | undefined): boolean {
  return !!key && SECRET_KEY_REGEX.test(key) && isLiteral(value);
}

/**
 * Mascara os campos sensíveis de um `auth` (bearer/basic/apikey/oauth2)
 * antes de mostrar em texto puro — mesma ideia do header, só que pro objeto
 * inteiro, pra telas que exibem o JSON cru em vez de campo a campo.
 */
export function redactAuthForDisplay(auth: unknown): unknown {
  if (!auth || typeof auth !== 'object') return auth;
  const copy: Record<string, unknown> = { ...(auth as Record<string, unknown>) };

  for (const field of ['token', 'password', 'value'] as const) {
    const v = copy[field];
    if (typeof v === 'string' && isLiteral(v)) copy[field] = maskValue(v);
  }

  if (Array.isArray(copy.oauth2)) {
    // Lista fechada, não a regra genérica por nome: `tokenName` casa com
    // /token/ mas é rótulo, não credencial (mesmo motivo do scanRequest).
    copy.oauth2 = (copy.oauth2 as { key: string; value: string }[]).map((entry) =>
      entry && OAUTH2_SECRET_FIELDS.has(entry.key) && isLiteral(entry.value)
        ? { ...entry, value: maskValue(entry.value) }
        : entry
    );
  }

  return copy;
}

export function maskValue(value: string): string {
  const text = value.trim();
  if (text.length <= 12) return '•'.repeat(text.length);
  return `${text.slice(0, 6)}…${text.slice(-4)} (${text.length} chars)`;
}

/**
 * Máscara de um valor mostrado ao lado do outro: dois segredos diferentes podem
 * ter a mesma máscara, e aí a mudança sumiria do diff.
 */
export function maskValueAgainst(value: string, others: string[]): string {
  const masked = maskValue(value);
  const hidesChange = !others.includes(value) && others.some(other => maskValue(other) === masked);
  return hidesChange ? `${masked} (different)` : masked;
}

/**
 * O JWT já expirou?
 *
 * Decodifica só o payload — nada de validar assinatura, que exigiria a chave
 * e não é a pergunta. `null` quando não há `exp` legível: dizer "não expirou"
 * nesse caso seria afirmar o que não se sabe.
 */
export function jwtExpiry(value: string): { expired: boolean; daysAgo: number } | null {
  const match = value.match(JWT_REGEX);
  if (!match) return null;

  try {
    const base64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('utf8');
    const payload = JSON.parse(json) as { exp?: number };
    if (typeof payload.exp !== 'number') return null;

    const secondsPast = Math.floor(Date.now() / 1000) - payload.exp;
    return { expired: secondsPast > 0, daysAgo: Math.max(0, Math.floor(secondsPast / 86400)) };
  } catch {
    return null;
  }
}

/** Nome de variável a partir do campo: `X-Api-Key` → `xApiKey`. */
export function suggestVariableName(label: string): string {
  const parts = label
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) return 'secret';

  // Já em camelCase e sem separador (`clientSecret`): só a inicial desce.
  // Passar pelo caminho de baixo achataria tudo em `clientsecret`.
  if (parts.length === 1 && /[a-z][A-Z]/.test(parts[0])) {
    return parts[0].charAt(0).toLowerCase() + parts[0].slice(1);
  }

  return parts
    .map((part, i) =>
      i === 0
        ? part.toLowerCase()
        : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
    )
    .join('');
}

function buildFinding(
  item: CollectionItem,
  path: string[],
  kind: SecretKind,
  location: SecretFinding['location'],
  value: string,
  label: string
): SecretFinding {
  const expiry = jwtExpiry(value);
  return {
    requestId: item.id,
    requestName: item.name,
    path,
    kind: expiry ? 'jwt' : kind,
    location,
    preview: maskValue(value),
    expired: expiry ? expiry.expired : null,
    ...(expiry?.expired ? { expiredDaysAgo: expiry.daysAgo } : {}),
    suggestedVariable: suggestVariableName(label),
  };
}

function scanRequest(item: CollectionItem, path: string[]): SecretFinding[] {
  const out: SecretFinding[] = [];
  const req = item.request;
  if (!req) return out;

  const auth = req.auth;
  if (auth) {
    if (auth.type === 'bearer' && isLiteral(auth.token)) {
      out.push(buildFinding(item, path, 'bearer', { type: 'auth', field: 'token' }, auth.token, 'token'));
    }
    if (auth.type === 'basic' && isLiteral(auth.password)) {
      out.push(buildFinding(item, path, 'basic', { type: 'auth', field: 'password' }, auth.password, 'password'));
    }
    if (auth.type === 'apikey' && isLiteral(auth.value)) {
      out.push(
        buildFinding(item, path, 'apikey', { type: 'auth', field: 'value' }, auth.value, auth.key || 'apiKey')
      );
    }
    for (const entry of auth.oauth2 ?? []) {
      if (OAUTH2_SECRET_FIELDS.has(entry.key) && isLiteral(entry.value)) {
        out.push(
          buildFinding(item, path, 'oauth2', { type: 'oauth2', key: entry.key }, entry.value, entry.key)
        );
      }
    }
  }

  const seen = new Map<string, number>();
  for (const header of req.headers ?? []) {
    const index = seen.get(header.key) ?? 0;
    seen.set(header.key, index + 1);
    if (!SECRET_KEY_REGEX.test(header.key) || !isLiteral(header.value)) continue;
    out.push(
      buildFinding(item, path, 'header', { type: 'header', key: header.key, index }, header.value, header.key)
    );
  }

  return out;
}

/**
 * Headers da RESPOSTA salva (`item.example`), não da request.
 *
 * Diferente de `item.request` dentro de um example (cópia da request que o
 * gerou, por isso ignorada acima): isto é um dado PRÓPRIO do example — uma
 * API que ecoa o Authorization de volta na resposta vaza o segredo só aqui,
 * nunca na request. Sem isto o export deixava passar esse caso inteiro.
 */
function scanExampleHeaders(item: CollectionItem, path: string[]): SecretFinding[] {
  const out: SecretFinding[] = [];
  const seen = new Map<string, number>();
  for (const header of item.example?.headers ?? []) {
    const index = seen.get(header.key) ?? 0;
    seen.set(header.key, index + 1);
    if (!SECRET_KEY_REGEX.test(header.key) || !isLiteral(header.value)) continue;
    out.push(
      buildFinding(
        item,
        path,
        'header',
        { type: 'exampleHeader', key: header.key, index },
        header.value,
        header.key
      )
    );
  }
  return out;
}

/**
 * A cópia da request dentro de um example (vai pro export como
 * `originalRequest`). Normalmente repete o que a request de origem tem —
 * listar os dois dobraria a lista sem acrescentar um lugar pra corrigir.
 * Mas corrigir a request NÃO mexe nas cópias: o token antigo continuava no
 * example, a lista zerava e o arquivo saía com ele. Por isso o achado da
 * cópia entra só quando a request de origem não tem mais o mesmo valor.
 *
 * "Tem o mesmo valor" = a request está ELA MESMA na lista por ele. Comparar
 * só o campo não basta: trocar a auth da request de Bearer para No Auth deixa
 * o token velho guardado em `auth.token` (fora do export, fora da lista), e a
 * cópia no example era calada por bater com esse resto — e saía no arquivo.
 */
function scanExampleRequest(item: CollectionItem, parent: CollectionItem | null, path: string[]): SecretFinding[] {
  const coveredByParent = new Set(
    parent ? scanRequest(parent, []).map(f => `${findingKey({ ...f, requestId: '' })}=${readAt(parent, f.location)}`) : []
  );
  return scanRequest(item, path)
    .filter(f => !coveredByParent.has(`${findingKey({ ...f, requestId: '' })}=${readAt(item, f.location)}`))
    .map(f => ({ ...f, inExampleRequest: true as const }));
}

export function scanTree(roots: CollectionItem[] | undefined | null): SecretFinding[] {
  const out: SecretFinding[] = [];

  const walk = (items: CollectionItem[], path: string[], parent: CollectionItem | null) => {
    for (const item of items) {
      const here = [...path, item.name];
      if (item.type === 'example') {
        out.push(...scanExampleRequest(item, parent, here));
        // Os headers da RESPOSTA salva são outra coisa (ver scanExampleHeaders).
        out.push(...scanExampleHeaders(item, here));
      } else {
        out.push(...scanRequest(item, here));
      }
      if (item.item?.length) walk(item.item, here, item.type === 'request' ? item : null);
    }
  };

  walk(roots ?? [], [], null);
  return out;
}

/** Token de acesso, que vence e é de uma pessoa — não senha nem chave fixa. */
const isAccessToken = ({ kind, location }: SecretFinding) =>
  kind === 'jwt' ||
  kind === 'bearer' ||
  (location.type === 'oauth2' && (location.key === 'accessToken' || location.key === 'refreshToken')) ||
  (location.type === 'header' && location.key.toLowerCase() === 'authorization');

/**
 * As requests de `sent` com um token que `there` (o GitHub) ainda não tem, pra
 * avisar antes do envio. Vencido não conta: não serve mais pra ninguém.
 */
export function requestsWithNewTokens(sent: CollectionItem[], there: CollectionItem[]): string[] {
  const tokensOf = (roots: CollectionItem[]) => {
    const byId = new Map<string, CollectionItem>();
    const index = (items: CollectionItem[]) => items.forEach(i => { byId.set(i.id, i); index(i.item ?? []); });
    index(roots);
    return scanTree(roots)
      .filter(f => f.expired !== true && isAccessToken(f))
      .map(f => ({ name: f.path.join(' / '), value: readAt(byId.get(f.requestId)!, f.location) }));
  };
  const known = new Set(tokensOf(there).map(t => t.value));
  return [...new Set(tokensOf(sent).filter(t => !known.has(t.value)).map(t => t.name))];
}

export interface ScanSummary {
  total: number;
  /** JWT com `exp` no passado: não funcionam mais, só confundem. */
  expired: number;
  /** Credencial que ainda pode valer — essas precisam virar variável. */
  live: number;
}

export function summarizeFindings(findings: SecretFinding[]): ScanSummary {
  const expired = findings.filter(f => f.expired === true).length;
  return { total: findings.length, expired, live: findings.length - expired };
}

// ─────────────────────────────────────────────────────────────────────────
// Aplicar a correção.
//
// O valor real é lido da ÁRVORE na hora de aplicar, nunca do achado — que só
// carrega a máscara. Assim o segredo não passa pelo relatório nem por nada
// que seja exibido, e extrair continua funcionando com o valor verdadeiro.
// ─────────────────────────────────────────────────────────────────────────

export type SecretAction =
  /** Vira {{variavel}}, e o valor original vai para o environment. */
  | { type: 'extract'; variable: string }
  /** Esvazia o campo. Para token expirado, que não serve mais para nada. */
  | { type: 'clear' };

export interface AppliedSecrets {
  roots: CollectionItem[];
  /** Variáveis a criar no environment, na ordem em que foram extraídas. */
  variables: { key: string; value: string }[];
  /** Nome que cada extração usou de fato (pode ter ganhado sufixo). */
  assigned: { finding: SecretFinding; variable: string }[];
}

/**
 * Nome livre para a variável: o sugerido, se ninguém usa; o mesmo, se quem
 * usa tem o MESMO valor (reaproveita); senão `token2`, `token3`...
 *
 * Sem isto a request virava `{{token}}` apontando para o valor de OUTRA
 * credencial já guardada com esse nome (o environment não sobrescreve
 * variável existente), e o valor original, já apagado da request, sumia.
 */
function pickVariableName(base: string, value: string, taken: Map<string, string>): { name: string; isNew: boolean } {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    const current = taken.get(name);
    if (current === undefined) {
      taken.set(name, value);
      return { name, isNew: true };
    }
    if (current === value) return { name, isNew: false };
  }
}

/** A ocorrência `index` (0-based) entre os itens com esse `key`, ou -1. */
function nthWithKey<T extends { key: string }>(list: T[], key: string, index: number): number {
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i].key === key) {
      if (count === index) return i;
      count++;
    }
  }
  return -1;
}

function readAt(item: CollectionItem, location: SecretFinding['location']): string {
  if (location.type === 'exampleHeader') {
    const headers = item.example?.headers ?? [];
    const i = nthWithKey(headers, location.key, location.index);
    return i === -1 ? '' : headers[i].value;
  }

  const req = item.request;
  if (!req) return '';
  if (location.type === 'auth') return req.auth?.[location.field] ?? '';
  if (location.type === 'oauth2') {
    return req.auth?.oauth2?.find(e => e.key === location.key)?.value ?? '';
  }
  const headers = req.headers ?? [];
  const i = nthWithKey(headers, location.key, location.index);
  return i === -1 ? '' : headers[i].value;
}

function writeAt(
  item: CollectionItem,
  location: SecretFinding['location'],
  next: string
): CollectionItem {
  if (location.type === 'exampleHeader') {
    if (!item.example) return item;
    const i = nthWithKey(item.example.headers, location.key, location.index);
    if (i === -1) return item;
    return {
      ...item,
      example: {
        ...item.example,
        headers: item.example.headers.map((h, idx) => (idx === i ? { ...h, value: next } : h)),
      },
    };
  }

  const req = item.request;
  if (!req) return item;

  if (location.type === 'auth') {
    return { ...item, request: { ...req, auth: { ...req.auth!, [location.field]: next } } };
  }

  if (location.type === 'oauth2') {
    return {
      ...item,
      request: {
        ...req,
        auth: {
          ...req.auth!,
          oauth2: (req.auth?.oauth2 ?? []).map(e =>
            e.key === location.key ? { ...e, value: next } : e
          ),
        },
      },
    };
  }

  const headers = req.headers ?? [];
  const i = nthWithKey(headers, location.key, location.index);
  if (i === -1) return item;
  return {
    ...item,
    request: {
      ...req,
      headers: headers.map((h, idx) => (idx === i ? { ...h, value: next } : h)),
    },
  };
}

/**
 * Esvazia o `clientId` do OAuth2 em toda a árvore — só para o "Export without
 * secrets" (ver ExportSecretsDialog). Não entra em OAUTH2_SECRET_FIELDS nem
 * vira SecretFinding: continua não sendo credencial de verdade e não deve
 * contar no aviso nem na sugestão de extrair variável (ver comentário ali
 * em cima) — mas o Postman, ao importar, trava o arquivo inteiro pedindo a
 * vault key só por achar esse campo "parecido com segredo" (confirmado na
 * prática), e sem a vault key o import nem completa. Export-only.
 */
export function clearOAuth2ClientIds(roots: CollectionItem[]): CollectionItem[] {
  const clear = (items: CollectionItem[]): CollectionItem[] =>
    items.map(item => {
      const oauth2 = item.request?.auth?.oauth2;
      const next = oauth2?.some(e => e.key === 'clientId' && e.value)
        ? {
            ...item,
            request: {
              ...item.request!,
              auth: { ...item.request!.auth!, oauth2: oauth2.map(e => (e.key === 'clientId' ? { ...e, value: '' } : e)) },
            },
          }
        : item;
      return next.item?.length ? { ...next, item: clear(next.item) } : next;
    });
  return clear(roots);
}

export function applySecretActions(
  roots: CollectionItem[],
  decisions: { finding: SecretFinding; action: SecretAction }[],
  /** Variáveis que já existem no environment de destino (nome → valor). */
  existing: { key: string; value: string }[] = []
): AppliedSecrets {
  // Agrupa por request: uma request pode ter vários achados, e aplicar um de
  // cada vez sobre a árvore inteira reescreveria o nó N vezes.
  const byRequest = new Map<string, { finding: SecretFinding; action: SecretAction }[]>();
  for (const d of decisions) {
    const list = byRequest.get(d.finding.requestId);
    if (list) list.push(d);
    else byRequest.set(d.finding.requestId, [d]);
  }

  const variables: { key: string; value: string }[] = [];
  const assigned: AppliedSecrets['assigned'] = [];
  const taken = new Map(existing.map(v => [v.key, v.value] as const));

  // O que mudou numa request e precisa ir também para as CÓPIAS dela nos
  // examples salvos (vão pro export como `originalRequest`). Sem isto,
  // extrair o token da request deixava o mesmo token nos examples — e a
  // varredura, que só cala a cópia quando ela bate com a request, passava a
  // listá-los um a um.
  type Copy = { location: SecretFinding['location']; from: string; to: string };

  const walk = (items: CollectionItem[], inherited: Copy[]): CollectionItem[] =>
    items.map(item => {
      const decisionsHere = byRequest.get(item.id);
      let next = item;

      if (item.type === 'example') {
        for (const c of inherited) {
          if (readAt(next, c.location) === c.from) next = writeAt(next, c.location, c.to);
        }
      }

      const copies: Copy[] = [];
      for (const { finding, action } of decisionsHere ?? []) {
        const value = readAt(next, finding.location);
        if (action.type === 'extract') {
          // Campo já esvaziado por outra decisão, ou valor sumiu: não cria
          // variável vazia nem reescreve por cima.
          if (!value || isVarReference(value)) continue;
          const { name, isNew } = pickVariableName(action.variable, value, taken);
          if (isNew) variables.push({ key: name, value });
          assigned.push({ finding, variable: name });
          next = writeAt(next, finding.location, `{{${name}}}`);
          copies.push({ location: finding.location, from: value, to: `{{${name}}}` });
        } else {
          next = writeAt(next, finding.location, '');
          if (value) copies.push({ location: finding.location, from: value, to: '' });
        }
      }

      // Header da resposta salva não tem cópia em lugar nenhum.
      const toChildren = item.type === 'request'
        ? copies.filter(c => c.location.type !== 'exampleHeader')
        : [];
      return next.item?.length ? { ...next, item: walk(next.item, toChildren) } : next;
    });

  return { roots: walk(roots, []), variables, assigned };
}
