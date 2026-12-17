import { parse } from 'acorn';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { DYNAMIC_VARIABLES } from '@/lib/resolveVariables';

// ─────────────────────────────────────────────────────────────────────────
// Validação estática de um flow (validate_flow / create_flow do MCP).
//
// Um flow é uma pasta: os passos rodam na ordem e passam dados gravando
// variáveis no post-response (`pm.environment.set`). O erro mais comum de
// quem monta um flow — sobretudo uma IA menor — é um passo consumir
// `{{x}}` que ninguém produz, ou que só é produzido DEPOIS. Hoje isso só
// aparece executando (e executar cria dados reais). Aqui aparece antes, sem
// rodar nada e sem ler valor de variável nenhuma: só nomes.
//
// Sem Tauri de propósito: testável fora do app.
// ─────────────────────────────────────────────────────────────────────────

export type ProblemLevel = 'error' | 'warning';

export interface FlowProblem {
  level: ProblemLevel;
  code:
    | 'missing-variable'
    | 'produced-later'
    | 'empty-url'
    | 'grpc-not-runnable'
    | 'json-body-without-content-type'
    | 'script-syntax'
    | 'literal-secret'
    | 'next-request-target'
    | 'next-request-ambiguous'
    | 'script-reads-missing'
    | 'masked-value'
    | 'empty-variable';
  message: string;
  variable?: string;
}

export interface FlowStepReport {
  position: number;
  id: string;
  name: string;
  method: string;
  tokenStep: boolean;
  /** {{variáveis}} que o passo usa (URL, headers, path params, body, auth). */
  consumes: string[];
  /** Variáveis que os scripts do passo gravam (pre-request valem no próprio passo). */
  produces: string[];
  problems: FlowProblem[];
}

export interface FlowReport {
  ok: boolean;
  steps: FlowStepReport[];
  errors: number;
  warnings: number;
  /** Consumidas por algum passo, sem produtor e sem existir no environment. */
  missingVariables: string[];
  /** Consumidas, sem produtor, e VAZIAS no environment (só os nomes): o usuário preenche. */
  emptyVariables: string[];
}

const VAR_RE = /\{\{\s*([^{}\s]+?)\s*\}\}/g;
// Também a API antiga (postman.setEnvironmentVariable / setGlobalVariable), que o runtime
// aceita: sem ela, o que um script importado do Postman grava aparecia como
// "missing-variable" — e a entrega mandava o usuário criar variáveis que o flow produz.
const SET_RE = /(?:pm\.(?:environment|variables|globals|collectionVariables)\.set|postman\.set(?:Environment|Global)Variable)\(\s*(['"`])([^'"`]+)\1/g;
// pm.environment.get("x") (ou postman.getEnvironmentVariable) num script: a variável é usada, mesmo fora de {{...}}.
const GET_RE = /(?:pm\.(?:environment|variables|globals|collectionVariables)\.get|postman\.get(?:Environment|Global)Variable)\(\s*(['"`])([^'"`]+)\1/g;
// pm.execution.setNextRequest("Nome") / pm.setNextRequest("Nome"): o nome tem que ser de um passo.
// postman.setNextRequest é a API antiga, que o runtime também aceita: sem ela aqui, um
// salto quebrado passava no validate e no aviso do rename.
// Grupos: 1 = a chamada, 2 = a aspa, 3 = o nome do passo.
export const NEXT_REQUEST_RE = /(pm\.(?:execution\.)?setNextRequest|postman\.setNextRequest)\(\s*(['"`])([^'"`]+)\2\s*\)/g;

/** Campos da request com a máscara "•••" salva no lugar de um valor. */
function maskedFields(item: CollectionItem): string[] {
  const req = item.request;
  if (!req) return [];
  const has = (value: unknown) => typeof value === 'string' && value.includes('•••');
  const out: string[] = [];
  if (has(req.url)) out.push('url');
  if ((req.headers ?? []).some(h => h.enabled !== false && has(h.value))) out.push('headers');
  if (has(req.body)) out.push('body');
  const auth = req.auth;
  if (auth && [auth.token, auth.username, auth.password, auth.key, auth.value, ...(auth.oauth2 ?? []).map(e => e.value)].some(has)) out.push('auth');
  if (has(req.scripts?.preRequest) || has(req.scripts?.postResponse)) out.push('scripts');
  return out;
}

/** Variáveis que os scripts do passo LEEM (pm.environment.get…). */
export function scriptReadVariables(item: CollectionItem): string[] {
  const out = new Set<string>();
  for (const code of [item.request?.scripts?.preRequest, item.request?.scripts?.postResponse]) {
    for (const match of String(code ?? '').matchAll(GET_RE)) out.add(match[2]);
  }
  return [...out];
}

/** Nomes que os scripts do passo passam pro setNextRequest. */
export function nextRequestTargets(item: CollectionItem): string[] {
  const out = new Set<string>();
  for (const code of [item.request?.scripts?.preRequest, item.request?.scripts?.postResponse]) {
    for (const match of String(code ?? '').matchAll(NEXT_REQUEST_RE)) out.add(match[3]);
  }
  return [...out];
}

// Mesma regra de nome da redação de segredos (redactSecrets).
const SECRET_NAME_RE = /auth|token|key|secret|password|senha|cookie|session/i;

function varsIn(text: string | undefined | null, out: Set<string>) {
  for (const match of String(text ?? '').matchAll(VAR_RE)) {
    // {{$guid}}, {{$timestamp}}… o envio resolve sozinho. Uma dinâmica que o
    // DevFlow NÃO conhece ({{$randomFirstName}}) iria literal — então conta
    // como variável faltando, em vez de passar calada.
    if (!DYNAMIC_VARIABLES.has(match[1])) out.add(match[1]);
  }
}

// set("x", "") é reset antes de criar, não produção: contar como produtor
// escondia a falta do produtor de verdade (ex. post-response com caminho
// errado) e o validate passava.
const RESET_RE = /^\s*,\s*(?:""|''|``)\s*\)/;

function setsIn(script: string | undefined | null): string[] {
  const text = String(script ?? '');
  return [...text.matchAll(SET_RE)]
    .filter(m => !RESET_RE.test(text.slice((m.index ?? 0) + m[0].length)))
    .map(m => m[2]);
}

function isTokenStep(item: CollectionItem): boolean {
  return item.request?.auth?.type === 'oauth2' && !item.request?.url?.trim();
}

/** Variável que um passo de token grava (o campo Access Token = {{x}}). */
function tokenVariable(item: CollectionItem): string | null {
  const field = item.request?.auth?.oauth2?.find(e => e.key === 'accessToken' && e.enabled !== false)?.value ?? '';
  return field.trim().match(/^\{\{\s*([\w.-]+)\s*\}\}$/)?.[1] ?? null;
}

function hasBody(item: CollectionItem): boolean {
  const req = item.request;
  return !!req && req.bodyType !== 'none' && !!req.body?.trim();
}

/** O que o passo consome: tudo que vai na request (não o que os scripts leem). */
export function consumedVariables(item: CollectionItem): string[] {
  const out = new Set<string>();
  const req = item.request;
  if (!req) return [];
  varsIn(req.url, out);
  for (const h of req.headers ?? []) {
    if (h.enabled === false) continue;
    varsIn(h.key, out);
    varsIn(h.value, out);
  }
  for (const v of req.urlexport?.variable ?? []) if (v.enabled !== false) varsIn(v.value, out);
  if (hasBody(item)) varsIn(req.body, out);
  const auth = req.auth;
  if (auth && auth.type !== 'none') {
    varsIn(auth.token, out);
    varsIn(auth.username, out);
    varsIn(auth.password, out);
    varsIn(auth.key, out);
    varsIn(auth.value, out);
    for (const e of auth.oauth2 ?? []) {
      // O Access Token de um passo de token é o que ele PRODUZ, não consome.
      if (e.enabled === false || (isTokenStep(item) && e.key === 'accessToken')) continue;
      varsIn(e.value, out);
    }
  }
  return [...out];
}

/** Mensagem de erro de sintaxe do script (null = compila, ou vazio). O set_request_script usa ao gravar. */
export function scriptSyntaxError(phase: string, code: string | undefined): string | null {
  return syntaxProblem(phase, code)?.message ?? null;
}

function syntaxProblem(phase: string, code: string | undefined): FlowProblem | null {
  if (!code?.trim()) return null;
  try {
    // Só lê (não executa). Com new Function a CSP da janela barrava, e todo script "compilava".
    parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
    return null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) return null;
    return { level: 'error', code: 'script-syntax', message: `${phase} script does not compile: ${e.message}` };
  }
}

function literalSecretProblems(item: CollectionItem): FlowProblem[] {
  const req = item.request;
  if (!req) return [];
  const literal = (value: string | undefined) => !!value?.trim() && !value.includes('{{');
  const problems: FlowProblem[] = [];
  for (const h of req.headers ?? []) {
    if (h.enabled !== false && SECRET_NAME_RE.test(h.key) && literal(h.value)) {
      problems.push({
        level: 'warning',
        code: 'literal-secret',
        message: `Header "${h.key}" has a literal value — use a {{variable}}: the collection is synced to GitHub.`,
      });
    }
  }
  const auth = req.auth;
  if (auth && auth.type !== 'none' && auth.type !== 'oauth2') {
    for (const [field, value] of [['token', auth.token], ['password', auth.password], ['value', auth.value]] as const) {
      if (literal(value)) {
        problems.push({
          level: 'warning',
          code: 'literal-secret',
          message: `Auth ${field} is a literal value — use a {{variable}}: the collection is synced to GitHub.`,
        });
      }
    }
  }
  return problems;
}

/**
 * Valida os passos de um flow, na ordem em que rodam.
 * `environmentNames`: nomes das variáveis do environment (null = sem environment pra conferir).
 */
export function validateFlow(
  steps: CollectionItem[],
  environmentNames: Iterable<string> | null,
  options: {
    /** Flow (subpasta) de cada passo numa pasta com vários flows; '' = solto na raiz. */
    flowOf?: (item: CollectionItem) => string;
    flowName?: (item: CollectionItem) => string | undefined;
    /** Nomes de variáveis do environment que estão vazias (o app sabe; o agente nunca vê o valor). */
    emptyEnvNames?: Iterable<string>;
    /** Variáveis secretas do environment (nome + valor): o valor escrito literal na request é acusado pelo nome. */
    secretValues?: { key: string; value: string }[];
  } = {}
): FlowReport {
  const env = new Set(environmentNames ?? []);
  const emptyInEnv = new Set(options.emptyEnvNames ?? []);
  const flowOf = options.flowOf ?? (() => '');
  const producedBy = new Map<string, number>(); // variável → 1º passo que a produz
  const plan = steps.map((item, index) => {
    const pre = setsIn(item.request?.scripts?.preRequest);
    const post = setsIn(item.request?.scripts?.postResponse);
    const token = isTokenStep(item) ? tokenVariable(item) : null;
    const produces = [...new Set([...pre, ...post, ...(token ? [token] : [])])];
    for (const name of produces) if (!producedBy.has(name)) producedBy.set(name, index);
    return { item, index, pre: new Set(pre), produces };
  });

  const missing = new Set<string>();
  const empty = new Set<string>();
  const reports: FlowStepReport[] = plan.map(({ item, index, pre, produces }) => {
    const problems: FlowProblem[] = [];
    const consumes = consumedVariables(item);
    for (const name of consumes) {
      const first = producedBy.get(name);
      if (pre.has(name) || (first !== undefined && first < index)) continue;
      // Vazia no environment não é "disponível": um produtor mais à frente
      // deste MESMO flow continua um erro de ordem (antes o env.has sozinho
      // fazia o check sair calado — e só falhava no run, muito depois).
      const emptyNow = env.has(name) && emptyInEnv.has(name);
      if (env.has(name) && !emptyNow) continue;
      if (first !== undefined && first >= index) {
        problems.push({
          level: 'error',
          code: 'produced-later',
          variable: name,
          message: `{{${name}}} is only produced by step ${first + 1} ("${steps[first].name}"), after this one.`,
        });
        continue;
      }
      if (emptyNow) {
        // Existe no environment, mas vazia (credencial, URL não preenchida) e
        // nenhum passo a produz: só falhava no run ("Invalid URL", 401). Só o
        // nome, nunca o valor.
        empty.add(name);
        problems.push({
          level: 'warning',
          code: 'empty-variable',
          variable: name,
          message: `{{${name}}} exists in the environment but is empty, and no step sets it — the user has to fill it in DevFlow.`,
        });
        continue;
      }
      missing.add(name);
      problems.push({
        level: 'error',
        code: 'missing-variable',
        variable: name,
        message: `{{${name}}} is not produced by an earlier step and is not in the environment.`,
      });
    }

    if (item.protocol === 'grpc') {
      problems.push({ level: 'warning', code: 'grpc-not-runnable', message: 'gRPC steps are not run by run_collection.' });
    } else if (!item.request?.url?.trim() && !isTokenStep(item)) {
      problems.push({ level: 'error', code: 'empty-url', message: 'The URL is empty (and this is not an OAuth 2.0 token step).' });
    }

    // O app põe Content-type: application/json sozinho quando há body — só
    // falta se esse header automático foi desligado e não há um do usuário.
    const req = item.request;
    if (req && hasBody(item) && /^\s*[[{]/.test(req.body ?? '')) {
      const userHeader = (req.headers ?? []).some(h => h.enabled !== false && h.key?.toLowerCase() === 'content-type');
      const defaultOff = (req.disabledDefaultHeaders ?? []).some(k => k.toLowerCase() === 'content-type');
      if (!userHeader && defaultOff) {
        problems.push({
          level: 'warning',
          code: 'json-body-without-content-type',
          message: 'JSON body without Content-Type (the automatic header is turned off).',
        });
      }
    }

    for (const p of [syntaxProblem('Pre-request', req?.scripts?.preRequest), syntaxProblem('Post-response', req?.scripts?.postResponse)]) {
      if (p) problems.push(p);
    }
    problems.push(...literalSecretProblems(item));
    // O valor real de uma variável secreta escrito na request (só o nome sai na mensagem).
    const req2 = item.request;
    if (req2 && options.secretValues?.length) {
      const texts = [req2.url, req2.body, req2.scripts?.preRequest, req2.scripts?.postResponse, ...(req2.headers ?? []).map(h => h.value), req2.auth?.token, req2.auth?.password, req2.auth?.value, ...(req2.auth?.oauth2 ?? []).map(e => e.value)];
      const hit = options.secretValues.find(s => texts.some(x => typeof x === 'string' && x.includes(s.value)));
      if (hit) {
        problems.push({
          level: 'error',
          code: 'literal-secret',
          message: `The request has the real value of the secret variable {{${hit.key}}} written in it — use {{${hit.key}}}: the collection is synced to GitHub.`,
        });
      }
    }

    // "•••" salvo na request: é a máscara de segredo das leituras do MCP,
    // gravada de volta (antes da trava no update_request) no lugar do valor
    // real. A request vai sair com ele e o servidor recusar.
    const maskedIn = maskedFields(item);
    if (maskedIn.length > 0) {
      problems.push({
        level: 'error',
        code: 'masked-value',
        message: `${maskedIn.join(', ')} contains "•••" — a masked value saved in place of the real one. Ask the user to put the real value back in DevFlow.`,
      });
    }

    // Salto pra um nome que não é de passo nenhum: só aparecia no meio do run
    // ("no step with that exact name") — um rename, ou a numeração do
    // create_flow ("Checkout" → "07 - Checkout"), quebrava calado.
    // Com vários flows (subpastas), o run só resolve o salto dentro do flow do passo;
    // passo solto na raiz (flow '') salta para qualquer um; um passo de flow, só dentro
    // dele (nem para a raiz). Mesma regra do makeSameUnit/nextRequestTarget do runFlowRules.
    const myFlow = flowOf(item);
    const reachable = (other: CollectionItem) => myFlow === '' || flowOf(other) === myFlow;
    for (const target of nextRequestTargets(item)) {
      const named = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.name === target);
      const inReach = named.filter(({ s }) => reachable(s));
      if (inReach.length === 0) {
        const elsewhere = named[0] ? options.flowName?.(named[0].s) : undefined;
        problems.push({
          level: 'error',
          code: 'next-request-target',
          message: named.length
            ? `setNextRequest("${target}"): "${target}" is a step of ${elsewhere ? `"${elsewhere}"` : 'another flow'}, not of this flow — a jump only goes to a step of the same flow.`
            : `setNextRequest("${target}") points to no step of this flow — the name must match a step exactly (e.g. "${steps[0]?.name ?? ''}").`,
        });
      } else if (inReach.length > 1) {
        problems.push({
          level: 'warning',
          code: 'next-request-ambiguous',
          message: `setNextRequest("${target}"): ${inReach.length} steps have this name — the jump always goes to the first (step ${inReach[0].i + 1}). Rename one of them.`,
        });
      }
    }
    // Lida por script sem ninguém gravar: aviso, não erro — um contador
    // (pm.environment.get("attempt") || 0) é lido sem existir de propósito.
    for (const name of scriptReadVariables(item)) {
      if (produces.includes(name) || env.has(name) || consumes.includes(name)) continue;
      const first = producedBy.get(name);
      if (first !== undefined && first < index) continue;
      problems.push({
        level: 'warning',
        code: 'script-reads-missing',
        variable: name,
        message:
          first !== undefined
            ? `A script reads "${name}", but only step ${first + 1} ("${steps[first].name}") sets it, after this one.`
            : `A script reads "${name}", but no step sets it and the environment does not have it — fine only if the script handles it missing.`,
      });
    }

    return {
      position: index + 1,
      id: item.id,
      name: item.name,
      method: item.protocol === 'grpc' ? 'gRPC' : item.method ?? 'GET',
      tokenStep: isTokenStep(item),
      consumes,
      produces,
      problems,
    };
  });

  const errors = reports.reduce((n, r) => n + r.problems.filter(p => p.level === 'error').length, 0);
  const warnings = reports.reduce((n, r) => n + r.problems.filter(p => p.level === 'warning').length, 0);
  return { ok: errors === 0, steps: reports, errors, warnings, missingVariables: [...missing], emptyVariables: [...empty] };
}
