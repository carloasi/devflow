import { recordNetlog } from '@/lib/netlogStore';
import { invoke } from '@tauri-apps/api/core';
import { CollectionItem, RequestDetails } from '@/app/types/CollectionItem';
import { TestResult } from '@/app/types/TestResult';
import { DataResponse } from '@/app/types/DataResponse';
import { sanitizeJsonBodyForSend } from '@/lib/sanitizeJsonBody';
import { buildRequestHeaders, requestHasBody } from '@/lib/defaultHeaders';
import { resolveAfterPreRequest } from '@/lib/preRequestResolution';
import { resolveVariables } from '@/lib/resolveVariables';
import { outcomeFailed } from './runVerdict';
import { shareValues } from './runMemory';
import { tryBuildGraphQLRequestBody } from '@/lib/graphqlBody';
import { buildRequestUrl } from '@/components/helper/buildFinalUrl';
import { requestVariableUses, templateNames } from '@/lib/missingVariables';
import { applyBodyOverride } from './payloadOverride';
import {
  describeToken,
  isTokenStep,
  readOAuth2Config,
  requestOAuth2AccessToken,
  tokenVariableName,
} from '@/lib/oauth2Token';

// ─────────────────────────────────────────────────────────────────────────────
// Execução headless de um item de collection (fora do sistema de tabs) — usado
// pelo Collection Runner. Reimplementa em miniatura a mesma lógica de resolução
// de URL/headers/body/scripts que handleSendRequest usa em AppLayout.tsx,
// mas operando direto sobre um CollectionItem em vez de uma Tab aberta.
// ─────────────────────────────────────────────────────────────────────────────


interface ScriptRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

// Uma linha de console.log/info/warn/error emitida pelo script (pré-request
// ou pós-resposta) durante a execução — ver ScriptLogEntry no lado Rust
// (execute_script_backend), que agora devolve isso no retorno do invoke em
// vez de só emitir via evento "script-log" (que só é útil pro Console global
// ao vivo, não pro Runner headless).
export interface ScriptLogEntry {
  level: 'log' | 'info' | 'warn' | 'error' | string;
  message: string;
  // Adicionado aqui no frontend (não vem do Rust) pra diferenciar de qual
  // fase do script o log veio, já que uma request pode ter os dois.
  phase: 'pre-request' | 'post-response';
}

interface ScriptContext {
  env: Record<string, string>;
  response?: any;
  responseBody?: string;
  request?: ScriptRequest;
  responseTime?: number;
  tests?: TestResult[];
  scriptError?: string;
  logs?: { level: string; message: string }[];
  setVariables?: { key: string; value: string; removed?: boolean }[];
  // pm.execution (ver pm-bootstrap.js / execute_script_backend)
  skipRequest?: boolean;
  nextRequest?: string | null;
  nextRequestSet?: boolean;
}

// Uma chamada de pm.environment.set(key, value) (ou pm.globals/variables/
// collectionVariables.set — todas caem no mesmo mapa de env nesse app)
// capturada NO MOMENTO EM QUE ACONTECEU no lado Rust (ver
// ScriptContext.set_variables/VariableSetEntry em execute_script_backend).
//
// Importante: isso NÃO é um diff do env antes/depois — a primeira versão
// era baseada em diff e tinha um bug real: se o script atribuísse um valor
// IGUAL ao que a variável já tinha (ex: um endpoint de sandbox que sempre
// devolve o mesmo token/id em requests subsequentes), o diff não via
// nenhuma mudança e a atribuição sumia do relatório do Runner, mesmo tendo
// rodado de verdade. Registrar a chamada em si resolve isso.
export interface VariableChange {
  key: string;
  // No unset, o valor que a variável tinha antes de sumir.
  value: string;
  phase: 'pre-request' | 'post-response';
  /** true = foi um pm.environment.unset, não um set. */
  removed?: boolean;
}

export interface RunItemOutcome {
  itemId: string;
  status: 'success' | 'error';
  httpStatus?: number;
  responseTime: number;
  responseSize?: number;
  errorMessage?: string;
  tests: TestResult[];
  envAfter: Record<string, string>;
  scriptError?: string;
  // URL já resolvida (com {{vars}}/:pathParams substituídos) que foi
  // efetivamente chamada — ajuda a diagnosticar falha por variável não
  // resolvida sem precisar abrir a request original.
  resolvedUrl?: string;
  // Primeiros ~2000 caracteres do corpo da resposta — sempre que a request
  // chegou a responder (mesmo com status de erro), pra dar contexto real do
  // motivo da falha em vez de só o código HTTP.
  // O que foi efetivamente enviado, já com variáveis resolvidas e o que os
  // scripts alteraram. Sem isto só dava pra ver a resposta: quando ela vem
  // errada, a primeira pergunta é o que entrou.
  sentMethod?: string;
  sentHeaders?: Record<string, string>;
  sentBody?: string;
  /** Variáveis que esta request referencia (nomes, do texto cru). */
  usedVariables?: string[];
  /**
   * O valor de cada uma delas no momento do envio (depois do Pre-request);
   * ausente = não definida. É o que os chips da linha mostram: o environment
   * salvo não serve — no Isolated ele não tem o que o run gravou, e com
   * tabela de dados tem o que a ÚLTIMA linha deixou.
   */
  usedValues?: Record<string, string>;
  responseBodySnippet?: string;
  /**
   * Resposta binária (PDF, ZIP, imagem): o corpo chega em base64, e mostrá-lo
   * como texto não dizia nada. O snippet e o corpo viram "binary, 34 KB".
   */
  binaryBody?: { contentType?: string; bytes: number };
  /**
   * Passo de token (login OAuth2): o tempo dele é a pessoa entrando na conta
   * ou o token reaproveitado, não a API — fica fora do "mais lento que antes".
   */
  tokenStep?: boolean;
  /**
   * Headers da resposta (nomes em minúsculas). O set-cookie entra só como
   * presente: o valor é a sessão, e ninguém aqui precisa dele. Ausente em runs
   * antigos e em passo que não respondeu.
   */
  responseHeaders?: Record<string, string>;
  // Corpo completo (limitado a FULL_BODY_MAX). O painel do Runner mostra só
  // o snippet, mas o servidor MCP precisa do corpo inteiro pro agente
  // escrever assertion contra o shape real da resposta.
  fullResponseBody?: string;
  // Console.log/info/warn/error dos scripts (pré-request + pós-resposta),
  // na ordem em que rodaram — permite recuperar o que os scripts logaram
  // depois que o Run já terminou, sem precisar abrir o Console global (que
  // fica cheio de entradas de todas as requests misturadas).
  logs: ScriptLogEntry[];
  // Variáveis criadas/alteradas por pm.environment.set(...) (ou
  // globals/variables.set) nos scripts — permite ver "bearerToken: valor"
  // depois que o Run terminou, sem precisar abrir o painel de Environment.
  variablesSet: VariableChange[];
  /** Tentativas que o passo levou, quando foi refeito por falha de infraestrutura (ver runRetry). */
  attempts?: number;
  /** A request não foi enviada: pm.execution.skipRequest() no Pre-request, ou um setNextRequest pulou por cima dela. */
  skipped?: boolean;
  skipReason?: 'skipRequest' | 'setNextRequest';
  /**
   * pm.execution.setNextRequest(...) no Post-response: o nome da próxima
   * request do Runner, ou null pra encerrar a iteração. Ausente = seguir a ordem.
   */
  nextRequest?: string | null;
}

/// Uma linha do Runner: a request dentro de uma iteração, com o resultado
/// quando já rodou. Mora aqui, e não no painel, porque o histórico do último
/// run (runHistory.ts) também precisa do tipo — tê-lo no componente criaria
/// um ciclo de import entre os dois.
export interface RunEntry {
  id: string;
  itemId: string;
  iteration: number;
  /** Rótulo da linha da tabela de dados, quando o run usou uma. */
  rowLabel?: string;
  /**
   * Índice da linha NO ARQUIVO de dados (0-based). Com linhas escolhidas
   * ("só a 3 e a 7"), a iteração 2 é a linha 7 — e não a 2.
   */
  rowIndex?: number;
  /** Passo de limpeza ("Always run") que rodou depois de o run parar numa falha. */
  cleanup?: boolean;
  name: string;
  method?: string;
  state: 'pending' | 'running' | 'success' | 'error';
  outcome?: RunItemOutcome;
  /** ISO — quando o passo saiu. Ausente em run antigo ou passo que não rodou. */
  startedAt?: string;
  /** ISO — quando a resposta (ou o erro) voltou. */
  finishedAt?: string;
  /**
   * Environment (id) em que ESTE passo rodou; null = nenhum. Por passo, e não
   * só no run: um "Run from here" com outro environment escolhido deixa passos
   * de dois deles na mesma lista. Ausente em runs antigos.
   */
  environmentId?: string | null;
  /** Reenviado sozinho (Send) depois do run: o horário dele não é do run. */
  resent?: boolean;
  /** Voltas anteriores deste passo no mesmo run (setNextRequest em laço). */
  earlier?: { passes: number; failed: number };
}

const RESPONSE_SNIPPET_MAX = 2000;
// O corpo enviado é guardado junto do run; 10k cobre o payload típico sem
// inflar o histórico, que compete pela mesma cota do localStorage.
export const SENT_BODY_MAX = 10_000;

/**
 * Nomes de variáveis que a request referencia, do texto cru — URL, headers,
 * body e os campos de auth.
 *
 * Lê o cru de propósito: depois da substituição os `{{nome}}` já viraram
 * valores, e o que se quer aqui é justamente saber QUAIS variáveis entraram
 * naquela chamada, pra poder corrigi-las sem sair do Runner.
 *
 * A regra é a do Check variables (requestVariableUses): com uma cópia própria
 * aqui, o checklist pedia o token de uma auth desligada e não mostrava o nome
 * do header da API key, e as duas telas se contradiziam.
 */
export function collectVariableNames(req: RequestDetails, method?: string): string[] {
  const names = new Set(templateNames(method));
  for (const [name, where] of requestVariableUses({ id: '', name: '', type: 'request', request: req } as CollectionItem)) {
    const inFields = [...where].some(w => w !== 'preRequest' && w !== 'postResponse');
    // {{$guid}} e afins são gerados no envio.
    if (inFields && !name.startsWith('$')) names.add(name);
  }
  return [...names];
}

const FULL_BODY_MAX = 200_000;

// Mensagem do make_http_request quando cancel_http_request interrompe o envio
// (REQUEST_CANCELLED em lib.rs).
export const REQUEST_CANCELLED = 'Request cancelled by user';

// Mesma resolução do Send (várias passadas + {{$guid}} e afins): antes esta
// era uma cópia de uma passada só, e variável dentro de variável ia literal.
export function replaceWithEnv(text: string, env: Record<string, string>): string {
  return resolveVariables(text, env);
}

// Mesma regra do envio normal (lib/defaultHeaders.ts).
export function buildHeaders(req: RequestDetails, env: Record<string, string>): Record<string, string> {
  return buildRequestHeaders({
    userHeaders: (req.headers || []).map(h => ({ key: h.key ?? '', value: h.value ?? '', enabled: h.enabled })),
    disabledDefaults: req.disabledDefaultHeaders,
    hasBody: requestHasBody(req.bodyType, req.body),
    auth: req.auth,
    resolve: value => replaceWithEnv(value, env),
  });
}

// Quanto de validade ainda sobrando conta como "token bom". Abaixo disso o
// passo renova, pra não começar um fluxo de dez minutos com um token que
// expira no meio dele.
const TOKEN_MIN_VALIDITY_SECONDS = 300;
const TOKEN_SIGN_IN_TIMEOUT_MS = 180_000;

/**
 * Obtém (ou reaproveita) o token de um passo OAuth2 e o devolve no ambiente,
 * para os passos seguintes usarem — o mesmo efeito de um post-response script
 * que faz `pm.environment.set`.
 *
 * Reaproveitar enquanto vale é o que torna isto viável dentro de um run: o
 * fluxo de autorização abre uma janela de login, e fazer isso a cada execução
 * seria pior que a falha que esta função veio substituir.
 */
async function runTokenStep(
  item: CollectionItem,
  envMap: Record<string, string>,
  // Stop do Runner (ou o painel fechado): cancela o login em andamento. Antes
  // o passo só terminava com o login ou com o tempo limite (3 min), e o run
  // ficava "rodando" com o Stop apertado.
  stopSignal?: AbortSignal,
  minValiditySeconds = TOKEN_MIN_VALIDITY_SECONDS,
  approveUrl?: ApproveUrl
): Promise<RunItemOutcome> {
  const started = performance.now();
  const base = {
    itemId: item.id,
    tests: [] as TestResult[],
    logs: [] as ScriptLogEntry[],
    variablesSet: [] as VariableChange[],
    envAfter: envMap,
  };
  const fail = (message: string): RunItemOutcome => ({
    ...base,
    status: 'error',
    responseTime: Math.round(performance.now() - started),
    errorMessage: message,
  });

  const variable = tokenVariableName(item.request);
  if (!variable) {
    // Campo com o token colado direto é o que o botão "Get new access token"
    // produz quando não há variável — e é um beco sem saída aqui: um token
    // novo não teria onde ser gravado pros passos seguintes lerem, e gravá-lo
    // na request o mandaria pra collection e, no push, pro GitHub.
    return fail(
      'The Access Token field holds a token pasted directly, not a {{variable}} — so a new token would have nowhere to go, ' +
        'and the next requests would keep using the old one. In the Authorization tab of this request, set Access Token to ' +
        '{{msal}}, and set the Bearer token of the request that consumes it to {{msal}} as well. After that this step renews ' +
        'by itself on every run.'
    );
  }

  const resolve = (text: string) => replaceWithEnv(text, envMap);
  const { config, missing } = readOAuth2Config(item.request!.auth, resolve);
  if (missing.length > 0) {
    return fail(`Missing OAuth 2.0 settings: ${missing.join(', ')}.`);
  }

  const current = envMap[variable];
  if (current) {
    const info = describeToken(current);
    if ((info.expiresInSeconds ?? 0) > minValiditySeconds) {
      return {
        ...base,
        status: 'success',
        responseTime: Math.round(performance.now() - started),
        responseBodySnippet: `Reused the token already in {{${variable}}} — valid for ${Math.round((info.expiresInSeconds ?? 0) / 60)} more minute(s).`,
      };
    }
  }

  if (stopSignal?.aborted) return fail(REQUEST_CANCELLED);
  // O login manda o client secret pra estes dois endereços.
  if (approveUrl) {
    try {
      if (config.authUrl) await approveUrl(config.authUrl, item.name);
      await approveUrl(config.accessTokenUrl, item.name);
    } catch (e) {
      return fail((e as Error)?.message ?? String(e));
    }
    // Parado enquanto a pergunta estava na tela.
    if (stopSignal?.aborted) return fail(REQUEST_CANCELLED);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOKEN_SIGN_IN_TIMEOUT_MS);
  const onStop = () => controller.abort();
  stopSignal?.addEventListener('abort', onStop);
  try {
    const token = await requestOAuth2AccessToken(config, controller.signal);
    const info = describeToken(token);
    return {
      ...base,
      status: 'success',
      responseTime: Math.round(performance.now() - started),
      // No ambiente DESTE run: os passos seguintes leem daqui, e o Runner
      // propaga pro environment real pelo mesmo caminho dos scripts.
      envAfter: { ...envMap, [variable]: token },
      variablesSet: [{ key: variable, value: token, phase: 'post-response' }],
      responseBodySnippet: `New token stored in {{${variable}}}${
        info.expiresInSeconds ? ` — valid for ${Math.round(info.expiresInSeconds / 60)} minute(s).` : '.'
      }`,
    };
  } catch (e) {
    // Parado de fora: a mesma mensagem de uma request cancelada, pra o Runner
    // tratar igual (linha "Cancelled (Stop)", nada aplicado no environment).
    if (stopSignal?.aborted) return fail(REQUEST_CANCELLED);
    return fail(
      controller.signal.aborted
        ? `Sign-in was not completed within ${TOKEN_SIGN_IN_TIMEOUT_MS / 1000}s — finish the Microsoft login window and run again.`
        : `Could not get the token: ${(e as Error)?.message ?? String(e)}`
    );
  } finally {
    clearTimeout(timer);
    stopSignal?.removeEventListener('abort', onStop);
  }
}

/**
 * Execução pedida por um agente (MCP): libera o endereço ou lança, e devolve
 * os endereços entre os quais um redirect pode seguir (ver mcp/agentApprovals).
 */
export type ApproveUrl = (url: string, requestName: string) => Promise<string[]>;

export async function runCollectionRequest(
  item: CollectionItem,
  envMap: Record<string, string>,
  // requestId: permite interromper o envio com cancel_http_request (Stop do Runner).
  // bodyOverride: body (template, com {{vars}}) editado no Runner só para esta
  // execução — resolvido e passado aos scripts igual ao da request salva, que
  // não é alterada (ver payloadOverride.ts).
  // signal: o Stop — hoje só o passo de token (login) o usa; o envio HTTP é
  // interrompido pelo requestId.
  // minTokenValiditySeconds: passo de token — reaproveita o token só se ele
  // ainda vale isso (padrão 5 min, bom pro Runner). O teste de carga pede a
  // duração do teste: o token é usado por todos os VUs até o fim.
  // cookieJar: id de um run com cookies só dele ("Run again in…"). Ausente = o
  // pote comum do app, como o Send. cookieJarFromApp: esse pote parte dos cookies
  // que o app já tem (linha da tabela de dados), sem gravar neles.
  options: { requestId?: string; bodyOverride?: string; signal?: AbortSignal; minTokenValiditySeconds?: number; approveUrl?: ApproveUrl; cookieJar?: string; cookieJarFromApp?: boolean } = {}
): Promise<RunItemOutcome> {
  const req = applyBodyOverride(item, options.bodyOverride).request;

  if (item.protocol === 'grpc') {
    return {
      itemId: item.id,
      status: 'error',
      responseTime: 0,
      tests: [],
      errorMessage: 'gRPC requests are not supported in the Collection Runner yet — invoke them from their tab.',
      envAfter: envMap,
      logs: [],
      variablesSet: [],
    };
  }

  if (!req) {
    return {
      itemId: item.id,
      status: 'error',
      responseTime: 0,
      tests: [],
      errorMessage: 'Request has no definition.',
      envAfter: envMap,
      logs: [],
      variablesSet: [],
    };
  }

  // Passo de token (OAuth2 sem URL) não é um envio: antes o Runner tentava
  // mandá-lo e todo fluxo com MSAL começava com uma falha vermelha, mesmo
  // quando o token estava válido e o resto rodava.
  if (isTokenStep(req)) {
    return { ...(await runTokenStep(item, envMap, options.signal, options.minTokenValiditySeconds, options.approveUrl)), tokenStep: true };
  }

  let currentEnv = { ...envMap };
  let scriptError: string | undefined;
  const scriptLogs: ScriptLogEntry[] = [];
  const variablesSet: VariableChange[] = [];

  // A query como o Send manda (cada valor codificado): antes ia crua, e um
  // "+" na URL (fuso de uma data, um email "a+b@") chegava como espaço.
  const resolvedUrl = buildRequestUrl(req.url || '', req.urlexport?.variable || []);
  let finalMethod: string = item.method || 'GET';
  let finalUrl = replaceWithEnv(resolvedUrl, currentEnv);
  let finalHeaders = buildHeaders(req, currentEnv);
  // Tira comentários "//"/"/* */" e vírgula sobrando que o editor tolera mas
  // que quebram tanto o servidor de destino quanto
  // JSON.parse(pm.request.body.raw) nos scripts (ver sanitizeJsonBody.ts).
  // bodyType 'none' não manda body — igual o envio normal (antes o Runner
  // mandava o texto guardado no editor mesmo assim).
  // GraphQL: o editor guarda {query, variables em TEXTO}; na rede vai como no
  // Send, com variables virando objeto (ver lib/graphqlBody). Antes ia o texto
  // guardado, e o servidor recusava a request que no Send passava.
  // undefined: variables com JSON inválido naquele environment.
  const buildBody = (env: Record<string, string>): string | undefined =>
    !requestHasBody(req.bodyType, req.body)
      ? ''
      : req.bodyType === 'graphql'
        ? tryBuildGraphQLRequestBody(req.body!, env)
        : sanitizeJsonBodyForSend(replaceWithEnv(req.body!, env));
  const builtBody = buildBody(currentEnv);
  const bodyError = builtBody === undefined ? 'GraphQL Variables contains invalid JSON.' : undefined;
  // Sem como montar (ex.: {{variavel}} que o Pre-request ainda vai gravar), o
  // script recebe o texto cru, com o que já dá resolvido, pra poder
  // inspecionar ou corrigir o que falta.
  const bodyForScript = builtBody ?? replaceWithEnv(req.body!, currentEnv);
  let finalBody = bodyForScript;

  // pm.test do Pre-request também conta: antes só os do Post-response
  // entravam no resultado, e um teste que falhava no Pre-request (ex. "o
  // localizador do crédito existe") sumia sem deixar rastro.
  let preTests: TestResult[] = [];
  // Variáveis que a request lê: vão também nos resultados de erro — é
  // justamente quando a request não chega a responder (um {{baseUrl}}
  // errado) que a linha do Runner precisa oferecer onde corrigi-las.
  const usedVariables = collectVariableNames(req, item.method);
  // O valor com que cada uma saiu (ver usedValues em RunItemOutcome).
  const valuesUsed = (env: Record<string, string>) =>
    Object.fromEntries(usedVariables.filter(key => env[key] !== undefined).map(key => [key, env[key]]));
  // Variables do GraphQL com JSON inválido: o passo para, como o Send (que
  // avisa e não envia) — mandar mesmo assim só traria um erro do servidor.
  // Com Pre-request, só depois dele: {"n": {{pageSize}}} é inválido até o
  // script gravar pageSize, e antes o passo falhava sem nem rodá-lo.
  const bodyErrorOutcome = (message: string, tests: TestResult[]): RunItemOutcome => ({
    itemId: item.id,
    status: 'error',
    responseTime: 0,
    tests,
    errorMessage: message,
    envAfter: currentEnv,
    logs: scriptLogs,
    variablesSet,
    usedVariables, usedValues: valuesUsed(currentEnv),
  });
  if (bodyError && !req.scripts?.preRequest?.trim()) return bodyErrorOutcome(bodyError, []);
  // Stop fora do envio (script rodando, aprovação da URL): o cancelamento do
  // Rust só alcança uma request já no ar. Nada do passo vale, nem o que o
  // Pre-request gravou.
  const cancelledOutcome = (): RunItemOutcome => ({
    ...bodyErrorOutcome(REQUEST_CANCELLED, []), envAfter: envMap, variablesSet: [],
  });
  // pm.execution.setNextRequest: vale no Pre-request também (como no
  // Postman); o do Post-response, quando houver, manda.
  let nextRequest: string | null | undefined;
  if (req.scripts?.preRequest?.trim()) {
    try {
      const passedToScript = { url: finalUrl, headers: finalHeaders, body: finalBody };
      const envBefore = currentEnv;
      const preResult = await invoke<ScriptContext>('execute_script_backend', {
        script: req.scripts.preRequest,
        context: {
          env: currentEnv,
          response: null,
          request: { method: finalMethod, ...passedToScript },
        },
      });
      if (options.signal?.aborted) return cancelledOutcome();
      if (preResult?.env) currentEnv = shareValues(envMap, preResult.env);
      if (preResult?.tests?.length) preTests = preResult.tests.map(t => ({ ...t, phase: 'pre-request' as const }));
      // pm.execution.skipRequest(): não envia — e o que o script gravou vale
      // pros passos seguintes, como no Postman.
      if (preResult?.skipRequest && !preResult?.scriptError) {
        if (preResult?.logs?.length) scriptLogs.push(...preResult.logs.map(l => ({ ...l, phase: 'pre-request' as const })));
        // O que o script gravou antes de pular também aparece na linha (antes
        // valia pros passos seguintes, mas a tabela dizia "from environment").
        if (preResult?.setVariables?.length) {
          variablesSet.push(...preResult.setVariables.map(v => ({ ...v, phase: 'pre-request' as const })));
        }
        return {
          itemId: item.id,
          status: 'success',
          responseTime: 0,
          tests: preTests,
          envAfter: currentEnv,
          logs: scriptLogs,
          variablesSet,
          skipped: true,
          skipReason: 'skipRequest',
          ...(preResult.nextRequestSet ? { nextRequest: preResult.nextRequest ?? null } : {}),
        };
      }
      if (preResult?.setVariables?.length) {
        variablesSet.push(...preResult.setVariables.map(v => ({ ...v, phase: 'pre-request' as const })));
      }
      if (preResult?.nextRequestSet) nextRequest = preResult.nextRequest ?? null;
      finalMethod = preResult?.request?.method || finalMethod;
      // Variáveis do pre-request valem nesta mesma request (como no Postman).
      ({ url: finalUrl, headers: finalHeaders, body: finalBody } = resolveAfterPreRequest({
        before: passedToScript,
        after: preResult?.request,
        rebuild: env => ({
          url: replaceWithEnv(resolvedUrl, env),
          headers: buildHeaders(req, env),
          body: buildBody(env),
        }),
        env: currentEnv,
        envBefore,
        resolve: replaceWithEnv,
      }));
      if (preResult?.logs?.length) {
        scriptLogs.push(...preResult.logs.map(l => ({ ...l, phase: 'pre-request' as const })));
      }
      // Script que lançou aborta o passo, como no Postman e como no botão
      // Send. Seguir enviaria justamente o que a guarda tentou impedir, e o
      // passo apareceria verde no relatório.
      if (preResult?.scriptError) {
        return {
          itemId: item.id,
          status: 'error',
          responseTime: 0,
          tests: preTests,
          errorMessage: `Pre-request script error: ${preResult.scriptError}`,
          envAfter: currentEnv,
          logs: scriptLogs,
          variablesSet,
          usedVariables, usedValues: valuesUsed(currentEnv),
        };
      }
    } catch (e) {
      // O próprio sandbox falhou (não compilou, travou): o script nem chegou
      // a rodar, então nada garante que a request esteja no estado que ele
      // deixaria. Aborta, como quando o script lança.
      console.log('Runner: erro no pre-request script:', e);
      return {
        itemId: item.id,
        status: 'error',
        responseTime: 0,
        tests: [],
        errorMessage: `Pre-request script error: ${e}`,
        envAfter: currentEnv,
        logs: scriptLogs,
        variablesSet,
        usedVariables, usedValues: valuesUsed(currentEnv),
      };
    }
  }

  // Nem o script trocou o body, nem o que ele gravou o tornou válido.
  if (bodyError && finalBody === bodyForScript) return bodyErrorOutcome(bodyError, preTests);

  // O environment com que a request sai: o Post-response ainda vai mexer nele.
  const sentEnv = currentEnv;
  // Com a URL FINAL: o pre-request pode ter trocado o endereço. Fora do tempo
  // da request — a espera aqui é o usuário respondendo.
  let allowedOrigins: string[] | undefined;
  if (options.approveUrl) {
    try {
      allowedOrigins = await options.approveUrl(finalUrl, item.name);
    } catch (e) {
      return {
        itemId: item.id,
        status: 'error',
        responseTime: 0,
        tests: preTests,
        errorMessage: (e as Error)?.message ?? String(e),
        envAfter: currentEnv,
        resolvedUrl: finalUrl,
        usedVariables, usedValues: valuesUsed(sentEnv),
        logs: scriptLogs,
        variablesSet,
      };
    }
  }
  if (options.signal?.aborted) return cancelledOutcome();
  const reqStart = performance.now();
  let result: DataResponse;
  try {
    result = await invoke<DataResponse>('make_http_request', {
      method: finalMethod, url: finalUrl, body: finalBody || null, headersInput: finalHeaders,
      requestId: options.requestId ?? null,
      ...(allowedOrigins ? { allowedOrigins } : {}),
      ...(options.cookieJar ? { cookieJar: options.cookieJar, cookieJarFromApp: !!options.cookieJarFromApp } : {}),
    });
  } catch (err: any) {
    const msg = typeof err === 'string' ? err : err?.message || 'Failed to fetch';
    // Stop não é falha da API (o Send também não registra).
    if (msg !== REQUEST_CANCELLED) recordNetlog({
      itemId: item.id, name: item.name, method: finalMethod, url: finalUrl,
      status: 'ERR', failed: true, timeMs: Math.round(performance.now() - reqStart),
    });
    return {
      itemId: item.id,
      status: 'error',
      responseTime: Math.round(performance.now() - reqStart),
      tests: preTests,
      errorMessage: msg,
      envAfter: currentEnv,
      resolvedUrl: finalUrl,
      // O que tentou sair: sem isto a linha não mostrava método, headers nem
      // body de uma request que não respondeu.
      sentMethod: finalMethod,
      sentHeaders: finalHeaders,
      sentBody: finalBody ? finalBody.slice(0, SENT_BODY_MAX) : '',
      usedVariables, usedValues: valuesUsed(sentEnv),
      scriptError,
      logs: scriptLogs,
      variablesSet,
      ...(nextRequest !== undefined ? { nextRequest } : {}),
    };
  }
  const responseTime = Math.round(performance.now() - reqStart);
  const isBinary = (result as any)?.is_binary === true || (result as any)?.isBinary === true;

  const responseBody = (() => {
    const b = (result as any)?.body ?? (result as any)?.Body;
    return typeof b === 'string' ? b : JSON.stringify(b || {}, null, 2);
  })();

  // Na ordem em que rodaram: Pre-request, depois Post-response.
  let tests: TestResult[] = [...preTests];
  if (req.scripts?.postResponse?.trim()) {
    try {
      const postResult = await invoke<ScriptContext>('execute_script_backend', {
        script: req.scripts.postResponse,
        context: {
          env: currentEnv,
          // Sem o corpo: ele já vai em responseBody.
          response: { status: result.status, headers: result.headers },
          responseBody,
          request: { method: finalMethod, url: finalUrl, headers: finalHeaders, body: finalBody },
          responseTime,
        },
      });
      if (postResult?.env) currentEnv = shareValues(currentEnv, postResult.env);
      if (postResult?.setVariables?.length) {
        variablesSet.push(...postResult.setVariables.map(v => ({ ...v, phase: 'post-response' as const })));
      }
      if (postResult?.tests) tests = [...preTests, ...postResult.tests.map(t => ({ ...t, phase: 'post-response' as const }))];
      if (postResult?.nextRequestSet) nextRequest = postResult.nextRequest ?? null;
      if (postResult?.scriptError) scriptError = `Post-response script error: ${postResult.scriptError}`;
      if (postResult?.logs?.length) {
        scriptLogs.push(...postResult.logs.map(l => ({ ...l, phase: 'post-response' as const })));
      }
    } catch (e) {
      console.log('Runner: erro no post-response script:', e);
      scriptError = `Post-response script error: ${e}`;
    }
  }

  // Binário: o script recebe o base64 de sempre; a linha e a comparação, um resumo.
  const binaryBody = isBinary ? binarySummary(responseBody, result.headers) : undefined;
  const shownBody = binaryBody ? describeBinary(binaryBody) : responseBody;

  const outcome: RunItemOutcome = {
    itemId: item.id,
    status: 'success',
    httpStatus: result.status,
    ...(binaryBody ? { binaryBody } : {}),
    responseTime,
    responseHeaders: Object.fromEntries(
      Object.entries(result.headers ?? {}).map(([k, v]) => [k.toLowerCase(), k.toLowerCase() === 'set-cookie' ? '•••' : String(v)])
    ),
    responseSize: binaryBody ? binaryBody.bytes : typeof responseBody === 'string' ? new TextEncoder().encode(responseBody).length : undefined,
    tests,
    envAfter: currentEnv,
    scriptError,
    resolvedUrl: finalUrl,
    sentMethod: finalMethod,
    sentHeaders: finalHeaders,
    sentBody: finalBody ? finalBody.slice(0, SENT_BODY_MAX) : '',
    // Nomes das variáveis que ESTA request referencia, lidos do texto cru
    // (antes da substituição). É o que permite editá-las a partir da linha do
    // Runner: as que o passo GRAVOU já apareciam, as que ele LÊ não.
    usedVariables, usedValues: valuesUsed(sentEnv),
    responseBodySnippet:
      typeof shownBody === 'string' ? shownBody.slice(0, RESPONSE_SNIPPET_MAX) : undefined,
    fullResponseBody:
      typeof shownBody === 'string' ? shownBody.slice(0, FULL_BODY_MAX) : undefined,
    logs: scriptLogs,
    variablesSet,
    ...(nextRequest !== undefined ? { nextRequest } : {}),
  };
  // Depois dos testes: um 4xx que eles esperavam não é falha.
  recordNetlog({
    itemId: item.id, name: item.name, method: finalMethod, url: finalUrl,
    status: String(result.status), failed: result.status >= 400 && outcomeFailed(outcome), timeMs: responseTime,
  });
  return outcome;
}

/** Tamanho de verdade (o base64 tem 4/3 disso) e o tipo, dos headers. */
export function binarySummary(base64: string, headers?: Record<string, unknown>): { contentType?: string; bytes: number } {
  const clean = base64.replace(/\s/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const bytes = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const type = Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1];
  const contentType = typeof type === 'string' ? type.split(';')[0].trim() || undefined : undefined;
  return { ...(contentType ? { contentType } : {}), bytes };
}

export function describeBinary(b: { contentType?: string; bytes: number }): string {
  const size = b.bytes >= 1024 * 1024 ? `${(b.bytes / 1024 / 1024).toFixed(1)} MB` : b.bytes >= 1024 ? `${Math.round(b.bytes / 1024)} KB` : `${b.bytes} bytes`;
  return `[binary${b.contentType ? ` — ${b.contentType}` : ''}, ${size}]`;
}

// Achata recursivamente uma árvore de CollectionItem, retornando só os
// itens do tipo 'request', na ordem em que aparecem (mesma ordem visual da árvore).
export function flattenRequests(items: CollectionItem[]): CollectionItem[] {
  const out: CollectionItem[] = [];
  const walk = (list: CollectionItem[]) => {
    for (const it of list) {
      if (it.type === 'request') out.push(it);
      else if (it.type === 'folder' && it.item?.length) walk(it.item);
    }
  };
  walk(items);
  return out;
}
