import type { CollectionItem } from '@/app/types/CollectionItem';
import { DYNAMIC_VARIABLES } from '@/lib/resolveVariables';

// ─────────────────────────────────────────────────────────────────────────
// Antes de rodar: quais variáveis as requests usam e o environment escolhido
// NÃO tem. Olha o `{{nome}}` da URL, headers, body, auth e path params, e os
// `pm.environment.get("nome")` (e afins) dos scripts.
//
// Segue a ordem das requests, como o Runner: uma variável que um script de
// passo anterior grava (pm.environment.set) não falta — ela existe quando o
// passo que a usa roda. Se só um passo POSTERIOR a grava, falta, e o
// resultado diz quem grava (quase sempre é passo fora de ordem ou desmarcado).
//
// Variável habilitada mas vazia aparece à parte: existe, mas manda "" — o
// mesmo sintoma de quem esqueceu de preencher o environment novo.
// ─────────────────────────────────────────────────────────────────────────

export type VariableLocation =
  | 'url'
  | 'headers'
  | 'body'
  | 'auth'
  | 'params'
  | 'preRequest'
  | 'postResponse';

export interface VariableProblem {
  key: string;
  /** missing: não existe (ou está desabilitada); empty: existe com valor vazio. */
  kind: 'missing' | 'empty';
  where: VariableLocation[];
  /** Passos DEPOIS deste que gravam a variável num script. */
  setLaterBy: string[];
}

export interface RequestVariableReport {
  requestId: string;
  name: string;
  method?: string;
  problems: VariableProblem[];
}

export interface MissingVariablesReport {
  /** Só as requests com algum problema, na ordem de execução. */
  requests: RequestVariableReport[];
  checkedRequests: number;
  missingCount: number;
  emptyCount: number;
  /** Nomes distintos que faltam, em ordem alfabética. */
  missingKeys: string[];
}

const TEMPLATE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const PM_SCOPES = '(?:environment|variables|globals|collectionVariables)';
const QUOTED_NAME = `\\(\\s*(['"\`])([^'"\`\\n]+)\\1`;
const PM_GET = new RegExp(`\\bpm\\.${PM_SCOPES}\\.get${QUOTED_NAME}`, 'g');
const PM_SET = new RegExp(`\\bpm\\.${PM_SCOPES}\\.set${QUOTED_NAME}`, 'g');
const LEGACY_GET = new RegExp(`\\bpostman\\.get(?:Environment|Global)Variable${QUOTED_NAME}`, 'g');
const LEGACY_SET = new RegExp(`\\bpostman\\.set(?:Environment|Global)Variable${QUOTED_NAME}`, 'g');

/** Sem comentários: `// pm.environment.get("antigo")` não é uso. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Nome montado em tempo de execução (`${prefix}Token`) não dá pra conferir. */
const isStaticName = (name: string) => !name.includes('${');

export function templateNames(text: string | undefined | null): string[] {
  const out: string[] = [];
  for (const m of String(text ?? '').matchAll(TEMPLATE)) out.push(m[1].trim());
  return out;
}

function scriptNames(code: string, patterns: RegExp[]): string[] {
  const out: string[] = [];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) if (isStaticName(m[2])) out.push(m[2].trim());
  }
  return out;
}

export interface ScriptVariables {
  reads: string[];
  writes: string[];
}

/** Variáveis lidas e gravadas por um script (pm.* e o postman.* antigo). */
export function scriptVariables(code: string | undefined | null): ScriptVariables {
  const clean = stripComments(String(code ?? ''));
  return {
    // `{{nome}}` dentro do script também é leitura (pm.variables.replaceIn).
    reads: [...scriptNames(clean, [PM_GET, LEGACY_GET]), ...templateNames(clean)],
    writes: scriptNames(clean, [PM_SET, LEGACY_SET]),
  };
}

/**
 * Por request: as variáveis que um passo ANTERIOR (ou o Pre-request dela)
 * grava, e o nome de quem grava primeiro. É o que o checklist do Runner usa
 * pra não pintar de vermelho o {{orderId}} que o Order cria — a mesma regra do
 * Check variables do Run.
 */
export function variablesSetBefore(requests: CollectionItem[]): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  const earlier: Record<string, string> = {};
  for (const r of requests) {
    const own: Record<string, string> = { ...earlier };
    for (const key of scriptVariables(r.request?.scripts?.preRequest).writes) own[key] ??= `${r.name} (Pre-request)`;
    out.set(r.id, own);
    for (const key of [
      ...scriptVariables(r.request?.scripts?.preRequest).writes,
      ...scriptVariables(r.request?.scripts?.postResponse).writes,
    ]) earlier[key] ??= r.name;
  }
  return out;
}

/** Onde cada variável é usada nesta request — campos e scripts. */
export function requestVariableUses(item: CollectionItem): Map<string, Set<VariableLocation>> {
  const uses = new Map<string, Set<VariableLocation>>();
  const add = (where: VariableLocation, names: string[]) => {
    for (const name of names) {
      if (!name) continue;
      let set = uses.get(name);
      if (!set) uses.set(name, (set = new Set()));
      set.add(where);
    }
  };

  if (item.protocol === 'grpc' && item.grpc) {
    const g = item.grpc;
    add('url', templateNames(g.target));
    add('body', templateNames(g.message));
    for (const m of g.metadata ?? []) {
      if (m.enabled === false) continue;
      add('headers', [...templateNames(m.key), ...templateNames(m.value)]);
    }
  } else if (item.request) {
    const req = item.request;
    add('url', templateNames(req.url));
    add('body', templateNames(req.body));
    for (const h of req.headers ?? []) {
      if (h.enabled === false) continue;
      add('headers', [...templateNames(h.key), ...templateNames(h.value)]);
    }
    for (const p of req.urlexport?.variable ?? []) add('params', templateNames(p.value));
    const auth = req.auth;
    // Só os campos do tipo escolhido: trocar Bearer por "No auth" deixa o
    // {{token}} guardado, mas ele não vai na request.
    const authFields: Record<string, Array<string | undefined>> = {
      bearer: [auth?.token],
      basic: [auth?.username, auth?.password],
      apikey: [auth?.key, auth?.value],
      oauth2: (auth?.oauth2 ?? []).filter(e => e.enabled !== false).map(e => e.value),
    };
    add('auth', (authFields[auth?.type ?? 'none'] ?? []).flatMap(templateNames));
  }

  const scripts = item.request?.scripts;
  add('preRequest', scriptVariables(scripts?.preRequest).reads);
  add('postResponse', scriptVariables(scripts?.postResponse).reads);
  return uses;
}

/**
 * Variáveis que só os scripts da request leem (pm.environment.get), menos as
 * que ela mesma grava — o que falta mostrar além dos {{campos}}.
 */
export function scriptOnlyReads(item: CollectionItem): string[] {
  const scripts = item.request?.scripts;
  const own = new Set([...scriptVariables(scripts?.preRequest).writes, ...scriptVariables(scripts?.postResponse).writes]);
  return [...requestVariableUses(item)]
    .filter(([name, where]) => !name.startsWith('$') && !own.has(name) && [...where].every(w => w === 'preRequest' || w === 'postResponse'))
    .map(([name]) => name);
}

const LOCATION_ORDER: VariableLocation[] = ['url', 'params', 'headers', 'auth', 'body', 'preRequest', 'postResponse'];

export interface CheckOptions {
  /** Nomes que existem no run sem estar no environment (colunas da tabela de dados). */
  extraAvailable?: Iterable<string>;
}

/**
 * Confere as requests (na ordem em que rodam) contra o mapa do environment
 * (o de `buildEnvMap`: só as habilitadas).
 */
export function checkMissingVariables(
  requests: CollectionItem[],
  envMap: Record<string, string>,
  options: CheckOptions = {}
): MissingVariablesReport {
  const extra = new Set(options.extraAvailable ?? []);
  const writesByIndex = requests.map(r => ({
    pre: scriptVariables(r.request?.scripts?.preRequest).writes,
    post: scriptVariables(r.request?.scripts?.postResponse).writes,
  }));

  const setByEarlier = new Set<string>();
  const reports: RequestVariableReport[] = [];
  let missingCount = 0;
  let emptyCount = 0;
  const missingKeys = new Set<string>();

  requests.forEach((req, index) => {
    const { pre, post } = writesByIndex[index];
    // O pre-request roda antes de montar a request: o que ele grava vale pra
    // URL, body e scripts deste passo. O post-response só pro próprio
    // post-response (e os passos seguintes).
    const availableBeforeSend = new Set([...setByEarlier, ...pre]);
    const problems: VariableProblem[] = [];

    for (const [key, locations] of requestVariableUses(req)) {
      if (key.startsWith('$') && DYNAMIC_VARIABLES.has(key)) continue;
      if (extra.has(key)) continue;
      const where = LOCATION_ORDER.filter(l => locations.has(l));
      const onlyPost = where.every(l => l === 'postResponse');
      if (availableBeforeSend.has(key) || (onlyPost && post.includes(key))) continue;

      if (key in envMap) {
        if (envMap[key] !== '') continue;
        problems.push({ key, kind: 'empty', where, setLaterBy: [] });
        emptyCount++;
        continue;
      }

      const setLaterBy = requests
        .slice(index + 1)
        .filter((_, i) => {
          const w = writesByIndex[index + 1 + i];
          return w.pre.includes(key) || w.post.includes(key);
        })
        .map(r => r.name);
      if (post.includes(key)) setLaterBy.unshift(`${req.name} (post-response)`);
      problems.push({ key, kind: 'missing', where, setLaterBy });
      missingCount++;
      missingKeys.add(key);
    }

    for (const key of [...pre, ...post]) setByEarlier.add(key);

    if (problems.length) {
      problems.sort((a, b) => (a.kind === b.kind ? a.key.localeCompare(b.key) : a.kind === 'missing' ? -1 : 1));
      reports.push({ requestId: req.id, name: req.name, method: req.protocol === 'grpc' ? 'gRPC' : req.method, problems });
    }
  });

  return {
    requests: reports,
    checkedRequests: requests.length,
    missingCount,
    emptyCount,
    missingKeys: [...missingKeys].sort((a, b) => a.localeCompare(b)),
  };
}

export const LOCATION_LABEL: Record<VariableLocation, string> = {
  url: 'URL',
  params: 'Path params',
  headers: 'Headers',
  auth: 'Auth',
  body: 'Body',
  preRequest: 'Pre-request script',
  postResponse: 'Post-response script',
};
