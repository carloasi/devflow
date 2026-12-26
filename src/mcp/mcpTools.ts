'use client';

import { CollectionItem } from '@/app/types/CollectionItem';
import {
  createSecretRedactor,
  HIDDEN_VALUE,
  isHiddenVariable,
  isSecretVariable,
  redactHeaders,
  redactRequestDetails,
  SecretRedactor,
} from './redactSecrets';
import { Environment } from '@/app/types/Environment';
import { Tab } from '@/app/types/Tab';
import { PM_API_TYPES } from '@/lib/pmApiTypes';
import { invoke } from '@tauri-apps/api/core';
import { defaultBodyChars, defaultFolderLimit, LEAN_BODY_CHARS, LEAN_TOOL_NAMES, longFlowSteps, noteHiddenTools } from './leanMode';
import { listen } from '@tauri-apps/api/event';
import { buildFlowSteps } from '@/components/LoadTest/buildFlowSteps';
import { flowVusError, flowVusInUse, grpcStepError, loadTestLimitsError, loadTestTokenValidity, resolveTokenSteps } from '@/components/LoadTest/resolveTokenSteps';
import { appendLoadTestHistory, loadLoadTestHistory, scrubSummaryTexts, withoutEnvironmentValues } from '@/components/LoadTest/loadTestHistory';
import { LoadTestConfig, LoadTestSnapshot } from '@/components/LoadTest/types';
import {
  flattenRequests,
  replaceWithEnv,
  runCollectionRequest,
  RunItemOutcome,
  type RunEntry,
  VariableChange,
} from '@/components/CollectionRunner/runCollectionRequest';
import { outcomeFailed } from '@/components/CollectionRunner/runVerdict';
import { runWithRetry } from '@/components/CollectionRunner/runRetry';
import { cleanupBelongs, endOfUnit, makeSameUnit, MAX_NEXT_REQUEST_JUMPS, nextRequestTarget, jumpLoopError, jumpTargetError, withJumpError } from '@/components/CollectionRunner/runFlowRules';
import { flowGroupsOf } from '@/components/CollectionRunner/runGroups';
import { copyRunnerMarks, loadAlwaysRun, loadRunnerOptions, loadStepDelays, MAX_RETRIES } from '@/components/CollectionRunner/runnerOptions';
import { findNodeById } from '@/components/collection-tree/utils/tree.utils';
import { cloneRequestNode, copyName } from './duplicateRequest';
import { consumedVariables, NEXT_REQUEST_RE, nextRequestTargets, scriptReadVariables, scriptSyntaxError, validateFlow } from './flowValidation';
import { applyRequestPatch, assertNoMaskedValues, keyValueListArg, MASKED_VALUE, moveItem, pathParamsArg, restoreMaskedText } from './treeEdit';
import { TREE_WRITE_TOOLS } from './writeQueue';
import { runThemeTool, THEME_TOOLS } from './themeTools';
import type { RunGuard } from './agentApprovals';
import { AUTH_BLOCKS, getFlowRecipe, getRawRecipe, listFlowRecipes, RECIPE_RULES } from './flowRecipes';
import { numberedFlowName, planRecipe } from './flowRecipes/applyRecipe';
import { buildFlowStep, findSourceRequest, type BuiltStep } from './flowSources';
import { caseIdOf } from './suiteCase';
import { scrubText } from './mcpCallLog';
import { clientSyncFailures } from './clientSync';
import { formattedJsonBody } from '@/lib/responseText';
import { loadCompareBase, loadLastRun, loadLatestRun, saveCompareBase, saveLastRun, type StoredRun } from '@/components/CollectionRunner/runHistory';
import { isMixedRun } from '@/components/CollectionRunner/runPairCompare';
import { describeComparison } from './runComparison';
import { looksLikeProduction } from '@/lib/productionEnv';
import { buildEnvMap } from '@/lib/envMap';
import { describeToken, isTokenStep, readOAuth2Config, requestOAuth2AccessToken } from '@/lib/oauth2Token';

// ─────────────────────────────────────────────────────────────────────────
// Ferramentas expostas pelo servidor MCP (ver mcp_server.rs pro transporte).
//
// Tudo aqui roda no frontend de propósito: executar uma request reaproveita
// exatamente o mesmo caminho do Collection Runner (runCollectionRequest),
// então o que o Claude Code dispara passa pela mesma resolução de variáveis,
// auth, sanitização de body e scripts que o botão Send usa.
// ─────────────────────────────────────────────────────────────────────────

// Dados que o app injeta a cada chamada — sempre lidos na hora, pra refletir
// o estado atual (workspace, collections e environments podem ter mudado).
/** Estado do servidor MCP visto pela chamada (preenchido pelo useMcpServer). */
export interface McpRuntimeInfo {
  appVersion: string;
  port: number | null;
  /** O token que ESTA sessão usou: o atual ou o anterior (ainda no prazo). */
  token: 'current' | 'previous';
  previousTokenAcceptedUntil: number | null;
  otherInstancePort: number | null;
  sessions: number;
  recentErrors: { callId: string; tool: string; code?: string; error?: string }[];
  /** Quantos get_mcp_status seguidos esta sessão fez ANTES desta chamada. */
  statusCallsInARow?: number;
  /** Há quantos segundos esta sessão fez a MESMA chamada (ferramenta e argumentos); ausente = nunca. */
  sameCallSecondsAgo?: number;
  /** Cliente desta sessão (ex. "Claude Code", "Azul EngAI"): textos e modo enxuto. */
  client?: string;
  /** Modo enxuto (ver leanClient): menos ferramentas e respostas menores. */
  lean?: boolean;
}

export interface McpContext {
  /** Estado do servidor MCP (versão, porta, token desta sessão…). Só nas chamadas via MCP. */
  mcp?: McpRuntimeInfo;
  /** Abortado quando o cliente cancela a chamada (notifications/cancelled). */
  signal?: AbortSignal;
  /** Aprovação do usuário pra endereço novo e script de agente. O useMcpServer sempre manda. */
  guard?: RunGuard;
  /** Aviso de progresso pro cliente (notifications/progress), quando ele pediu. */
  reportProgress?: (progress: number, total: number, message: string) => void;
  workspace: string;
  collections: CollectionItem[];
  environments: Environment[];
  activeEnvironmentName?: string;
  // Abas abertas e qual está em foco — é o que permite responder sobre "a
  // resposta que está na tela" sem precisar reexecutar a request.
  tabs: Tab[];
  activeTabId: string | null;
  // Console do app (response/script/system) — o mesmo painel que o botão
  // "Console" abre no rodapé.
  consoleLogs: {
    level: string;
    message: string;
    timestamp: number;
    source?: string;
    requestName?: string;
    status?: number;
    detail?: string;
  }[];
  // Grava um script numa request. Só local — o push segue sendo explícito
  // (ver pendingPushStore); um agente iterando não deve gerar commits.
  setRequestScript: (requestId: string, phase: 'preRequest' | 'postResponse', code: string) => Promise<void>;
  // Insere um nó na árvore (no fim da pasta `parentId`, ou como collection
  // nova na raiz quando `parentId` é null). Mesma regra do script: só local.
  addCollectionItem: (parentId: string | null, node: CollectionItem) => Promise<void>;
  // Renomeia um nó da árvore (e a aba aberta dele). Só local, como o resto.
  renameCollectionItem: (id: string, name: string) => Promise<void>;
  // Grava uma variável num environment (token OAuth do get_oauth2_token).
  // Só local, e sem marcar o environment pra push: token não vai pro GitHub.
  setEnvironmentVariable: (environmentName: string, key: string, value: string) => Promise<void>;
  // update_request / move_item / delete_item. Só local, como o resto: o push
  // continua manual. As mudanças passam por updater (setCollections(prev => …)),
  // nunca por um snapshot da árvore — duas chamadas seguidas não se atropelam.
  updateCollectionItem: (id: string, item: CollectionItem) => Promise<void>;
  moveCollectionItem: (id: string, targetFolderId: string | null, position?: number) => Promise<void>;
  removeCollectionItem: (id: string) => Promise<void>;
  // Leva pro environment o que os scripts de uma execução gravaram — o mesmo
  // que o botão Send e o Collection Runner fazem. `before` é o mapa com que a
  // execução começou; só as keys que mudaram em relação a ele são escritas.
  applyEnvironmentChanges: (
    environmentId: string,
    before: Record<string, string>,
    after: Record<string, string>,
    requestName: string
  ) => Promise<void>;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * Dicas do protocolo MCP: só leitura, destrutiva, idempotente, fala com
   * sistemas de fora. Um cliente pode, por exemplo, liberar sem perguntar só as
   * de leitura pra uma IA menos confiável.
   */
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}


// Doc da pasta (flow/suíte) aceita por create_folder, create_flow e a receita.
const FOLDER_DOCS_HELP =
  'Folder docs (Markdown): goal of the flow, prerequisites, what each step does and passes on, expected result. Never token/password/key values — use the {{variable}} name.';

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_requests',
    description:
      'List the saved requests in the current DevFlow workspace, with id, method, URL and folder path. Workspaces can be large: call list_folders first and pass folderId to list only one folder, instead of listing everything.',
    inputSchema: {
      type: 'object',
      properties: {
        search: {
          type: 'string',
          description: 'Optional case-insensitive filter applied to the request name and URL.',
        },
        folderId: {
          type: 'string',
          description:
            'Only requests inside this folder (subfolders included), in flow order. Folder id or full path, as in list_folders.',
        },
        limit: { type: 'number', description: 'Max requests returned. Default 100 (300 with folderId), at most 500.' },
        offset: { type: 'number', description: 'Skip this many (for the next page). Default 0.' },
      },
    },
  },
  {
    name: 'list_folders',
    description:
      'List the folders in the current workspace with their ids, full path and how many requests each contains. Use this to get the folderId that run_collection needs.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional case-insensitive filter on the folder path.' },
        limit: { type: 'number', description: 'Folders per page (1-500). Default 100 (50 in the reduced tool list).' },
        offset: { type: 'number', description: 'Skip this many (for the next page). Default 0.' },
      },
    },
  },
  {
    name: 'get_request',
    description:
      'Get the full definition of one request: method, URL, headers, auth type, body and the pre-request / post-response scripts. Credentials are hidden: auth secrets and the value of headers that look credential-bearing come back as "[redacted — set in DevFlow]". A "{{variable}}" reference is shown as-is, since it is a pointer and not the secret itself. Never present a redacted placeholder as if it were the real value, and ask the user to edit it in the app when it needs changing.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Request id from list_requests, or its path "Folder / Request name".' },
      },
      required: ['requestId'],
    },
  },
  {
    name: 'list_examples',
    description:
      'List Saved Examples: documented request/response pairs stored under a request (like Postman examples). Each one shows the status code it documents. Use them to learn the expected response shape — including error responses — without calling the API. Pass requestId to list the examples of one request, or search to filter by name.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Only examples of this request (id from list_requests).' },
        search: { type: 'string', description: 'Optional case-insensitive filter on the example or request name.' },
      },
    },
  },
  {
    name: 'get_example',
    description:
      'Get one Saved Example: the request snapshot it documents (credentials hidden, same as get_request) and the saved response — status, headers and body. The saved response is written by hand or saved from a real call, so it shows the documented shape, not necessarily what the API returns today; use run_request when the live answer matters.',
    inputSchema: {
      type: 'object',
      properties: {
        exampleId: { type: 'string', description: 'Example id from list_examples or get_request.' },
        maxBytes: { type: 'number', description: 'Truncate the body at this many characters. Default 100000.' },
      },
      required: ['exampleId'],
    },
  },
  {
    name: 'search_requests',
    description:
      'Search INSIDE saved requests and examples — body, URL, headers, query/path params and scripts — for a text (case-insensitive). Use it to find a JSON field or value you need to reuse (e.g. a "contact" object in some request body), a header, or which requests call an endpoint. list_requests only matches names and URLs. Returns each match with the field it was found in and a snippet around it; credential-like header values and auth secrets are never searched or shown. Narrow it with folderId on large workspaces.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text to look for, e.g. "contact" or "\"type\": \"Mobile\"".' },
        folderId: { type: 'string', description: 'Only search inside this folder (id or full path, as in list_folders).' },
        fields: {
          type: 'array',
          items: { type: 'string', enum: ['body', 'url', 'headers', 'params', 'scripts', 'name'] },
          description: 'Where to look. Default: all of them.',
        },
        includeExamples: {
          type: 'boolean',
          description: 'Also search the request and saved response of Saved Examples. Default true.',
        },
        maxResults: { type: 'number', description: 'Maximum matches to return. Default 30.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'set_folder_docs',
    description:
      'Write the documentation (Markdown) of a folder — a flow or a suite: its goal, prerequisites (environment, test data), what each step does and passes on, the expected result, how to re-run/clean up. It is what the user sees in the folder Docs dialog. Replaces the whole text; "" removes it. list_folders returns the current docs. Never put token, password or key values in it — use the {{variable}} name. Saves locally only.',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Folder id or full path (as in list_folders).' },
        description: { type: 'string', description: 'The whole Markdown text. "" removes the docs.' },
      },
      required: ['folderId', 'description'],
    },
  },
  {
    name: 'rename_item',
    description:
      'Rename a folder, request or Saved Example. Saves locally only — push to GitHub stays a manual action in the app. Renaming does not change the order of a flow.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Id of the folder, request or example (from list_folders, list_requests or list_examples), or the path of a request ("Folder / Request name") or folder.' },
        name: { type: 'string', description: 'New name.' },
      },
      required: ['itemId', 'name'],
    },
  },
  {
    name: 'get_oauth2_token',
    description:
      'Get an OAuth 2.0 / MSAL access token for a token step (a request with OAuth 2.0 auth and NO URL — the empty URL is correct, never "fix" it) and store it in the variable its Access Token field names. Never send a token step with run_request. Reuses a token still valid for minValiditySeconds; otherwise signs in like "Get New Access Token" (a Microsoft login may open in DevFlow: ask the user to finish it). The token is NEVER returned — only expiry, the account domain (user as "•••@domain"), audience and scopes. run_collection/run_request/run_load_test already do this for token steps; call it only to check validity or force a new one.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: {
          type: 'string',
          description: 'Request with the OAuth 2.0 settings (auth URL, client id, scope...): id or path "Folder / Request name". Use list_requests/get_request to find it.',
        },
        environment: { type: 'string', description: 'Environment to store the token in. Defaults to the one selected in the app.' },
        forceNew: { type: 'boolean', description: 'Always sign in again, even if the stored token is still valid. Default false.' },
        minValiditySeconds: {
          type: 'number',
          description: 'Reuse the stored token only if it is valid for at least this long. Default 300 (5 minutes).',
        },
      },
      required: ['requestId'],
    },
  },
  {
    name: 'get_active_request',
    description:
      'What the user is looking at right now: the request open in the focused tab, and whether it already has a response. Start here when the user says "this request" or "the response on screen".',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_response',
    description:
      'Read the response body already on screen, without re-running anything. Returns the full body (up to maxBytes), plus status, headers and timing. Use this instead of trying to read files — you have no filesystem access here.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: {
          type: 'string',
          description: 'Tab/request id. Defaults to the focused tab.',
        },
        maxBytes: {
          type: 'number',
          description: 'Truncate the body at this many characters. Default 100000.',
        },
      },
    },
  },
  {
    name: 'run_request',
    description:
      'Run one SAVED request with the app\'s engine, exactly like Send (variables, auth, scripts). Variables the scripts set are saved to the environment (savedToEnvironment), so step 1 then step 2 of a flow works. Returns status, timing, response body, pm.test results, console.log and variables set. Secrets (by variable name, or JWT-shaped) never come back: they show as "{{variable}}" — on purpose; do not ask the user for them.',
    inputSchema: {
      type: 'object',
      properties: {
        confirmProduction: {
          type: 'boolean',
          description: 'Not needed: DevFlow asks the user in its own window.',
        },
        confirmRerun: {
          type: 'boolean',
          description: 'Required (true) to run the SAME call again within 2 minutes — each run creates the data again. Only when the user explicitly asked for another run.',
        },
        requestId: { type: 'string', description: 'Request id from list_requests, or its path "Folder / Request name".' },
        environment: {
          type: 'string',
          description: 'Environment name to run with. Defaults to the one selected in the app.',
        },
        maxBodyBytes: {
          type: 'number',
          description: 'Truncate the returned body at this many characters. Default 100000 (4000 in the reduced tool list).',
        },
      },
      required: ['requestId'],
    },
  },
  {
    name: 'run_collection',
    description:
      'Run every request in a folder (subfolders included), in order, carrying environment variables from step to step. Verdict per step: a failing pm.test fails it; Post-response pm.test assertions decide over the HTTP status (an expected 400 passes); without them a 4xx/5xx fails. Judge by the top-level "tests", "failedSteps" and "nextStep", not by HTTP statuses. For a test suite, run the suite folder ONCE with detail: "failures" (adds "groups" and a case "matrix"). Secret values come back as "{{variable}}".',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: {
          type: 'string',
          description:
            'Folder id or full path (as in list_folders), e.g. "Barramento B2B - Dev / Flows / Booking Flow".',
        },
        environment: { type: 'string', description: 'Environment name. Defaults to the app selection.' },
        confirmProduction: {
          type: 'boolean',
          description: 'Not needed: DevFlow asks the user in its own window.',
        },
        confirmRerun: {
          type: 'boolean',
          description: 'Required (true) to run the SAME call again within 2 minutes — each run creates the data again. Only when the user explicitly asked for another run.',
        },
        startAt: {
          description: 'Run from this step on: 1-based position or a name (contains, case-insensitive). The environment keeps what earlier steps saved, so re-running from the failing step works.',
        },
        stopAfter: { description: 'Stop after this step: 1-based position or a name (contains, case-insensitive).' },
        compareWithLastRun: {
          type: 'boolean',
          description:
            'Compare two environments: run the steps that ran in the last run of this folder in the OTHER environment given in "environment" (isolated, starting with no cookies) and return "comparison" with what differs. Sends everything again, so data is created there too. To read a comparison already made, use get_last_run with comparison: true.',
        },
        stopOnFailure: {
          type: 'boolean',
          description: 'Stop the flow at the first failed step (default false). Its cleanup steps (alwaysRun) still run; with several flows (subfolders), only the failing one stops (all, with "Stop entire run" on in the Runner).',
        },
        isolated: {
          type: 'boolean',
          description: 'What the scripts set, and new cookies, live only during this run (the environment keeps only a new sign-in token). Default: the Isolated option of the DevFlow Runner.',
        },
        alwaysRun: {
          type: 'array',
          items: {},
          description: 'Cleanup steps (number or exact name) that run even when stopOnFailure stops the flow before them — e.g. cancel the booking, delete the journey. Defaults to the steps marked "Always run" in the DevFlow Runner.',
        },
        retries: {
          type: 'number',
          description: `Redo a step up to N times (0-${MAX_RETRIES}) on a network/gateway failure (timeout, connection error, 502/503/504) or a 429 (waits its Retry-After, up to 30 s) — never a 4xx, 500 or failed test; a POST/PATCH only if it never reached the server, and a PUT likewise when "PUT too" is off in the DevFlow Runner. Default: the Retry of the DevFlow Runner.`,
        },
        detail: {
          type: 'string',
          enum: ['full', 'failures'],
          description: '"failures": full detail only for failed steps, one line for the rest, plus "groups" and "matrix". "full": every step with tests, logs and body. Default: "full" up to 10 steps (3 in the reduced tool list), "failures" above that.',
        },
      },
      required: ['folderId'],
    },
  },
  {
    name: 'list_environments',
    description:
      'List the environments and the variable names each one defines. Values are masked on purpose — use run_request if you need the value to actually reach an API.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_script_api',
    description:
      'Return the TypeScript declarations of the pm.* API available inside DevFlow scripts. Read this BEFORE writing any pre-request or post-response script: the runtime is a sandboxed QuickJS with a hand-written pm object, not Node and not the full Postman API (there is no pm.sendRequest, no setTimeout, no fetch, and require() only accepts "moment").',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_load_test',
    description:
      'Run a load test against a request or a whole folder (flow), using the same Rust engine as the Load Test panel. Blocks until the run finishes and returns the final metrics: RPS, latency percentiles, error rate, status code breakdown, script errors and threshold results. OAuth 2.0 token steps (no URL) are handled before the load starts: the token is obtained once (or reused while valid), stored in the environment, and shared by every virtual user — the token step itself is not put under load. Each iteration of each virtual user sends every request for real: a flow that creates orders/payments creates them hundreds of times. Only run it when the user asked for a load test, preferably on read-only requests.',
    inputSchema: {
      type: 'object',
      properties: {
        confirmProduction: {
          type: 'boolean',
          description: 'Not needed: DevFlow asks the user in its own window.',
        },
        confirmRerun: {
          type: 'boolean',
          description: 'Required (true) to run the SAME load test again within 2 minutes — each run sends every request again. Only when the user explicitly asked for another run.',
        },
        itemId: { type: 'string', description: 'Request or folder: id or path ("Folder / Request name", "Folder / Subfolder"). A folder runs as a sequential flow per virtual user.' },
        environment: { type: 'string', description: 'Environment name. Defaults to the app selection.' },
        vus: { type: 'number', description: 'Virtual users. Default 5. Up to 2000 for a single request without scripts; up to 500 when the flow has scripts or more than one request.' },
        durationSecs: { type: 'number', description: 'How long to run. Default 15. Ignored when iterationsPerVu is set.' },
        iterationsPerVu: { type: 'number', description: 'Run a fixed number of iterations per VU instead of a duration.' },
        thresholds: {
          type: 'array',
          description: 'Pass/fail criteria, e.g. [{"metric":"p95","operator":"<","value":800}]. Units: p50/p90/p95/p99/avg/min/max in milliseconds; errorRate in PERCENT 0–100 (1 = 1% — not a 0–1 fraction as in k6, so k6 "rate<0.01" is errorRate < 1); rps in requests per second; checks = PERCENT 0–100 of pm.test assertions that passed (e.g. {"metric":"checks","operator":">=","value":99}) — summary.checksPassed/checksFailed/checkFailureSamples show them. A run stopped early (or cancelled) has summary.stopped = true and every threshold fails with a "stopped early" note.',
          items: {
            type: 'object',
            properties: {
              metric: { type: 'string', enum: ['p50', 'p90', 'p95', 'p99', 'avg', 'min', 'max', 'errorRate', 'rps', 'checks'] },
              operator: { type: 'string', enum: ['<', '<=', '>', '>='] },
              value: { type: 'number' },
            },
            required: ['metric', 'operator', 'value'],
          },
        },
      },
      required: ['itemId'],
    },
  },
  {
    name: 'list_load_tests',
    description:
      'Past load test runs recorded for a request or folder, most recent first — use it to analyse or compare runs without executing anything.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Request or folder: id, or a folder path or name (as in list_folders).' },
      },
      required: ['itemId'],
    },
  },
  {
    name: 'get_console_logs',
    description:
      "Read the app's console: request/response entries, script console.log output and system messages, newest last — from what the USER ran in the app (Send, the Runner panel). Runs made through the MCP (run_collection, run_request) do not write here: for those use explain_failure (logs of the failed step) or get_last_run.",
    inputSchema: {
      type: 'object',
      properties: {
        level: { type: 'string', enum: ['log', 'info', 'warn', 'error'], description: 'Filter by level.' },
        search: { type: 'string', description: 'Case-insensitive text filter.' },
        limit: { type: 'number', description: 'How many entries to return. Default 50.' },
      },
    },
  },
  {
    name: 'set_request_script',
    description:
      'Write the pre-request or post-response script of a request. Saves locally only — it never pushes to GitHub, so iterating on a script does not create commits. Call get_script_api first, and prefer running the request once before writing assertions so you know the real response shape.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Request id, or its path "Folder / Request name".' },
        phase: { type: 'string', enum: ['preRequest', 'postResponse'] },
        code: { type: 'string', description: 'Full script body. Replaces whatever was there.' },
      },
      required: ['requestId', 'phase', 'code'],
    },
  },
  {
    name: 'create_folder',
    description:
      'Create a folder. Without parentFolderId it becomes a new top-level collection. A folder is also a flow: run_collection and run_load_test run its requests in tree order. ' +
      'name may be a "/"-separated path ("Sub A / Sub B") to create nested folders in one call: every segment except the last is reused if it already exists there (only the last must be new, like mkdir -p). ' +
      'Saves locally only — push to GitHub stays a manual action in the app. Returns the new folder id.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Folder name, e.g. "Booking Flow". Use "/" to nest several levels at once, e.g. "Booking Flow / Payments".',
        },
        parentFolderId: {
          type: 'string',
          description: 'Parent folder id or full path (as in list_folders). Omit to create a top-level collection.',
        },
        description: { type: 'string', description: `${FOLDER_DOCS_HELP} Applies only to the last folder of a nested "name" path.` },
      },
      required: ['name'],
    },
  },
  {
    name: 'get_last_run',
    description:
      'Result of the most recent Collection Runner execution: for every request, the HTTP status, timing, the assertions that ran and the RESPONSE BODY — including the ones that failed. Use this before asking the user to run anything: a run they already did is usually sitting here, and it is the fastest way to learn what an endpoint actually returns. Unlike get_response, it does not need a tab open, and it covers the whole flow rather than one request. Long bodies come cut (see maxBodyChars) so a big flow still fits.',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: {
          type: 'string',
          description: 'Folder of the run: id, full path or name (as in list_folders). Omit to get the most recent run of any folder.',
        },
        onlyFailures: {
          type: 'boolean',
          description: 'Return only the requests that failed. Useful when the flow is long.',
        },
        newerThan: {
          type: 'string',
          description: 'The finishedAt of the run you already read. If no newer run exists yet, returns newRun: false instead of the same run again.',
        },
        comparison: {
          type: 'boolean',
          description: 'Return only what differs between the last run and the run in another environment it was compared with ("Run again in…" / "Run and compare…" in the Runner, or run_collection with compareWithLastRun).',
        },
        full: {
          type: 'boolean',
          description: 'Every step in full (body, tests, URL). By default, runs over 10 steps show passed steps in one line.',
        },
        maxBodyChars: {
          type: 'number',
          description: 'Characters of each response body to return. Default: 3000 for steps that passed, 20000 for steps that failed (1000 / 4000 in the reduced tool list of limited clients). Ask for more only when you need a specific body.',
        },
      },
    },
  },
  {
    name: 'duplicate_request',
    description:
      'Copy a saved request, with its auth, headers, body, scripts and saved examples intact. Prefer this over reading a request and recreating it: get_request redacts secrets (OAuth2 client secret, passwords, token headers), so a rebuilt copy would silently lose them — duplicating happens inside the app, where the real values are. The copy goes to the end of the folder. Saves locally only. Returns the new request id.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Id of the request to copy (as in list_requests), or its path "Folder / Request name".' },
        name: { type: 'string', description: 'Name for the copy. Defaults to "<original> copy".' },
        folderId: {
          type: 'string',
          description: 'Folder id or full path to put the copy in. Defaults to the folder the original is in.',
        },
        allowDuplicate: {
          type: 'boolean',
          description: 'With "name": allow a copy with the same name, method and URL as a request already in the folder (refused by default: it is usually a repeated call).',
        },
      },
      required: ['requestId'],
    },
  },
  {
    name: 'create_request',
    description:
      'Create a saved request at the end of a folder, so requests created one after another keep that order when the folder runs as a flow. Saves locally only — push to GitHub stays a manual action in the app. Never put real secrets in headers, body or auth: reference environment variables like "{{token}}" instead (see list_environments), since the collection is synced to GitHub. Call get_script_api before passing scripts. Returns the new request id.',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Folder id or full path (as in list_folders).' },
        name: { type: 'string', description: 'Request name, e.g. "1 - Login".' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'], description: 'Default GET.' },
        url: {
          type: 'string',
          description: 'Full URL, may use {{variables}}, query string and :pathParams, e.g. "{{baseUrl}}/bookings/:id?lang=pt".',
        },
        pathParams: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Values for :pathParams in the URL, e.g. {"id": "{{bookingId}}"}.',
        },
        headers: {
          type: 'array',
          items: {
            type: 'object',
            properties: { key: { type: 'string' }, value: { type: 'string' } },
            required: ['key', 'value'],
          },
        },
        body: { type: 'string', description: 'Raw body (usually JSON text). For GraphQL, set bodyType to "graphql".' },
        bodyType: { type: 'string', enum: ['none', 'raw', 'graphql'], description: 'Default "raw" when body is given, otherwise "none".' },
        auth: {
          type: 'object',
          description:
            'e.g. {"type":"bearer","token":"{{token}}"}, {"type":"basic","username":"...","password":"{{pwd}}"}, {"type":"apikey","key":"x-api-key","value":"{{apiKey}}"}. For "oauth2", prefer duplicate_request of an existing OAuth2 request (its secrets come along).',
          properties: {
            type: { type: 'string', enum: ['none', 'bearer', 'basic', 'apikey', 'oauth2'] },
            token: { type: 'string' },
            username: { type: 'string' },
            password: { type: 'string' },
            key: { type: 'string' },
            value: { type: 'string' },
            oauth2: {
              type: 'array',
              description:
                // As chaves que o app lê (readOAuth2Config): antes o exemplo trazia
                // tokenUrl, que ele ignora — o passo criado assim falhava
                // com "Missing OAuth 2.0 settings: Auth URL, Access Token URL…".
                'Authorization-code sign-in, as key/value: authUrl, accessTokenUrl, clientId, clientSecret, callbackUrl, scope, and accessToken = "{{variable}}" where the token is stored, e.g. [{"key":"accessToken","value":"{{msal}}"},{"key":"clientId","value":"{{clientId}}"}]. Use {{variables}} for the secrets. For a token without sign-in add grantType = "client_credentials" (no authUrl or callbackUrl).',
              items: {
                type: 'object',
                properties: { key: { type: 'string' }, value: { type: 'string' } },
                required: ['key', 'value'],
              },
            },
          },
          required: ['type'],
        },
        preRequestScript: { type: 'string' },
        postResponseScript: {
          type: 'string',
          description: 'Runs after the response — use it to pass data to the next step, e.g. pm.environment.set("token", pm.response.json().token).',
        },
        description: {
          type: 'string',
          description: 'Docs of the request (the Docs tab), in Markdown: what it does, what it needs from earlier steps, the main fields, the responses/error codes and what its scripts set. Variables as {{name}}, never secret values. "" removes it.',
        },
        allowDuplicate: {
          type: 'boolean',
          description: 'Allow a request with the same name, method and URL as one already in the folder (refused by default: it is usually a repeated call, e.g. after a timeout, and would run twice in the flow).',
        },
      },
      required: ['folderId', 'name', 'url'],
    },
  },
];

// Os campos de um passo do create_flow (e do update_request) são os do
// create_request, menos a pasta. Mesmas chaves e tipos, tirados da própria
// definição pra nunca divergirem — mas SEM as descrições longas, que já estão
// no create_request: repetidas em três ferramentas eram ~7 KB a mais em todo
// tools/list, e modelo pequeno paga isso em todo passo.
const KEY_VALUE_LIST = {
  type: 'array',
  items: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string' } }, required: ['key', 'value'] },
};
const REQUEST_STEP_PROPERTIES = (() => {
  const full = (MCP_TOOLS.find(t => t.name === 'create_request')!.inputSchema.properties ?? {}) as Record<string, any>;
  const compact: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(full)) {
    // allowDuplicate é do create_request (passo idêntico na pasta), não um campo da
    // request: anunciado no update_request/create_flow, era recusado como desconhecido.
    if (key === 'folderId' || key === 'allowDuplicate') continue;
    if (key === 'auth') {
      compact.auth = {
        type: 'object',
        description: 'As in create_request, e.g. {"type": "bearer", "token": "{{bearerToken}}"}.',
        properties: {
          type: { type: 'string', enum: ['none', 'bearer', 'basic', 'apikey', 'oauth2'] },
          token: { type: 'string' }, username: { type: 'string' }, password: { type: 'string' },
          key: { type: 'string' }, value: { type: 'string' }, oauth2: KEY_VALUE_LIST,
        },
      };
      continue;
    }
    if (key === 'headers') {
      compact.headers = { ...KEY_VALUE_LIST, description: 'The WHOLE header list.' };
      continue;
    }
    const { description: _description, ...rest } = value;
    compact[key] = rest;
  }
  return compact;
})();

MCP_TOOLS.push(
  {
    name: 'validate_flow',
    description:
      'Check a flow (a folder) WITHOUT running it: per step, the {{variables}} it uses and sets, and problems — missing-variable, produced-later, empty URL (outside a token step), script syntax, literal secret, JSON body without Content-Type. Only variable NAMES are read. create_flow already returns this as "check"; call it after editing a flow and fix every error before delivering. Example: {"folderId": "Method Flows Barramento B2B - Claude / Flow 08 - Reserva partida < 24h", "environment": "5by5"}',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Folder id or full path (as in list_folders).' },
        environment: {
          type: 'string',
          description: 'Environment whose variable NAMES count as available. Defaults to the one selected in the app.',
        },
      },
      required: ['folderId'],
    },
  },
  {
    name: 'create_flow',
    description:
      'Create a flow or a test suite in ONE call: a new folder with all its steps, in run order, plus the validate_flow check ("check"). Nothing is created if any step is invalid. With a recipe, prefer create_flow_from_recipe. A step is: (a) {"copyFrom": <id, path or recipe object>} — the app copies method, url, headers, auth and body (secrets included) without the source scripts; do NOT get_request just to retype it; fields you add replace the copied ones; (b) {"duplicateFrom": <id or path>} — faithful copy with scripts (OAuth 2.0 token step); (c) a new request (create_request fields). "scriptsFrom" copies a reference step\'s scripts. TEST CASE: copy the base request and send only what changes — "bodyPatch" {"path": value}, "bodyRemove" ["path"] — and "expect" {"status", "codes", "fields"}: the app generates the pm.test asserts. Steps are numbered "01 - "… unless the name starts with a number. Saves locally only. Example: {"name": "Flow 08 - Reserva", "parentFolderId": "<parent folder>", "steps": [{"duplicateFrom": "Portal De Grupos - APIs / Gerar token MSAL"}, {"copyFrom": "<request id or path>", "postResponseScript": "pm.environment.set(\\"orderId\\", pm.response.json().data.id);"}]}',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Folder name, e.g. "Flow 08 - Reserva partida < 24h".' },
        parentFolderId: {
          type: 'string',
          description: 'Parent folder id or full path (as in list_folders). Omit to create a top-level collection.',
        },
        environment: {
          type: 'string',
          description: 'Environment used by the check (variable names only). Defaults to the one selected in the app.',
        },
        numberSteps: {
          type: 'boolean',
          description: 'Number the steps by position ("01 - ", "02 - "…), replacing a number the name already has (a step copied from "05 - Order v1" becomes "01 - Order v1"). Default true; false keeps the names exactly as sent.',
        },
        description: { type: 'string', description: FOLDER_DOCS_HELP },
        steps: {
          type: 'array',
          description: 'The steps, in run order (1 to 60).',
          items: {
            type: 'object',
            properties: {
              copyFrom: {
                description:
                  'Copy this source request (id, path "Collection / Folder / Request", or {"collection", "folder", "request", "version", "search"} as in a recipe) without its scripts. Fields you send replace the copied ones.',
              },
              duplicateFrom: {
                description: 'Faithful copy of this request (id or path), scripts and examples included. Fields you send replace the copied ones.',
              },
              scriptsFrom: {
                description:
                  'Copy the scripts of a reference flow step: {"folder": "<flow folder path>", "step": "<step name, without the number>"} or a request id. Scripts you send win.',
              },
              bodyPatch: {
                type: 'object',
                description: 'Test case: fields to set in the copied JSON body, by path — {"eventName": "Comemora-ção", "contact.phones[0].number": null}. Values are literal JSON (null = null).',
              },
              bodyRemove: {
                type: 'array',
                items: { type: 'string' },
                description: 'Test case: paths to delete from the body ("field absent"), e.g. ["contact.email"].',
              },
              expect: {
                type: 'object',
                description:
                  'Test case: the asserts to generate — {"status": 400, "codes": ["EventName.Invalid"], "notificationsPath": "notifications", "fields": {"data.status": "Confirmed"}}. Test names start with the case id (the name prefix, e.g. "C-11"; or "caseId").',
              },
              caseId: { type: 'string', description: 'Case id for the test names. Default: the name prefix ("C-11 - Hífen" → "C-11").' },
              ...REQUEST_STEP_PROPERTIES,
            },
          },
        },
      },
      required: ['name', 'steps'],
    },
  }
);

MCP_TOOLS.push(
  {
    name: 'duplicate_folder',
    description:
      'Copy a whole folder — a flow or a suite — with every request, script, secret and example, new ids everywhere. Use it for "do the same as Flow 01 but with X": copy, then change only the steps that differ (update_requests). Goes next to the source unless parentFolderId is given. Saves locally only. Example: {"folderId": "<id of Flow 01>", "name": "Flow 12 - Reserva com bagagem"}',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Folder id or full path to copy.' },
        name: { type: 'string', description: 'Name of the copy. Default: "<name> copy".' },
        parentFolderId: { type: 'string', description: 'Where to put the copy. Default: same parent as the source.' },
      },
      required: ['folderId'],
    },
  },
  {
    name: 'explain_failure',
    description:
      'Why did the last Collection Runner run of a folder fail? In ONE call: the first failed step (position, status, failing tests, error), its request as sent (secrets hidden), the response body, its scripts, the {{variables}} it needed and which earlier step should have produced each, and the console lines of that request. Use it before re-running anything. For a run_collection you just made, its own result already lists failedSteps. Example: {"folderId": "<flow folder id>"}',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Folder of the run: id, full path or name (as in list_folders). Omit for the most recent run of any folder.' },
        maxBodyChars: { type: 'number', description: 'Characters of the failed response body to return. Default 20000 (4000 in the reduced tool list).' },
      },
    },
  },
  {
    name: 'update_requests',
    description:
      'Change several requests in ONE call — e.g. the same header in 6 steps after create_flow. Each item is {"requestId", ...fields} with the same fields as update_request. All are checked first: if one is invalid, nothing changes. Saves locally only. Example: {"updates": [{"requestId": "<id 1>", "headers": [{"key": "Ocp-Apim-Subscription-Key", "value": "{{apiKey}}"}]}, {"requestId": "<id 2>", "url": "{{urlOrder}}/api/v2/order"}]}',
    inputSchema: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          description: 'One entry per request: {"requestId": "...", plus the fields to change}.',
          // Os mesmos campos do update_request: antes só "requestId" — quem monta a chamada
          // pelo schema não sabia que podia mandar headers/url/name e caía no 1 por 1.
          items: {
            type: 'object',
            properties: { requestId: { type: 'string', description: 'Request id (from list_requests or create_flow), or its path "Folder / Request name".' }, ...REQUEST_STEP_PROPERTIES },
            required: ['requestId'],
          },
        },
      },
      required: ['updates'],
    },
  },
  {
    name: 'get_mcp_status',
    description:
      'Diagnostic, not a step of the task: call it ONCE, only after another DevFlow call failed or returned something unexpected — never before every tool, never twice in a row (it returns the same thing and tells you to go on). Returns the DevFlow app version, the workspace open, the selected environment, how many collections/requests and recipes are loaded, the MCP port, whether THIS session uses the current token or the previous one (and until when it is accepted), another DevFlow window holding the port, and this session\'s last errors with their callId. Reads no variable values. Example: {}',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_flow_recipes',
    description:
      'List the ready-made flow recipes this DevFlow ships: id, title, context (b2b, grupos), status (confirmed, or partial = some steps still need their details confirmed) and the words in a request that point to each. Start here when asked to create a flow; then call get_flow_recipe. Example: {}',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_flow_recipe',
    description:
      'One flow recipe, complete: the questions to ask the user ("ask"), the authentication block already as create_flow steps ("include"), the steps in order (where to copy each request from, what it consumes and produces, the exact scripts) and the rules to apply it ("rules"). Follow the rules, then create everything with one create_flow call. Example: {"id": "b2b-reserva-partida-24h"}',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Recipe id from list_flow_recipes.' } },
      required: ['id'],
    },
  },
  {
    name: 'create_flow_from_recipe',
    description:
      'The fastest way to build a flow from a recipe: send the recipe id and the user\'s answers to its "ask" questions; the app picks the auth block, drops the steps whose "when" does not match, fills route/pax/etc. in the scripts, copies every source request ("copyFrom") and the reference scripts ("scriptsFrom"), names the folder "Flow NN - …" with the next free number, creates everything and validates it. Nothing is created if a step cannot be resolved, an answer is missing, or a step has an unconfirmed CONFIRMAR block — the error says what to send. dryRun: true returns the plan (each step with its source) without creating. The result has a ready delivery table. Saves locally only, does not run. Example: {"id": "b2b-reserva-paga", "answers": {"route": "VCP → SDU", "pax": "1"}}',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Recipe id from list_flow_recipes.' },
        answers: {
          type: 'object',
          description: 'Answer to each "ask" question, by its id — the option text or the user\'s words, e.g. {"payment": "hold", "route": "VCP → SDU", "pax": "1"}.',
        },
        overrides: {
          type: 'object',
          description:
            'Per step — by its name (auth-block steps included) or its "position" in the dryRun plan: fields that replace the recipe ones — copyFrom/duplicateFrom (id/path, when the source is ambiguous or missing), body, url, headers, preRequestScript, postResponseScript, scriptsFrom (null = none) or {"skip": true}. A key that is not a step of the plan is refused.',
        },
        confirmed: {
          type: 'array',
          items: { type: 'string' },
          description: 'Recipe step names whose CONFIRMAR block (JSON paths) you have checked (get_example, get_last_run or the reference flow) and that are right as written.',
        },
        name: { type: 'string', description: 'Folder name. Default: the recipe folderName with the next free "Flow NN".' },
        description: { type: 'string', description: FOLDER_DOCS_HELP },
        parentFolderId: { type: 'string', description: 'Where to create it. Default: the recipe parentFolder.' },
        environment: { type: 'string', description: 'Environment for the check (names only). Default: the recipe one.' },
        dryRun: { type: 'boolean', description: 'Only show the plan; create nothing.' },
      },
      required: ['id', 'answers'],
    },
  },
  {
    name: 'update_request',
    description:
      'Change fields of an existing request: name (renames it), method, url, pathParams, headers, body, bodyType, auth, preRequestScript, postResponseScript, description (its Docs, in Markdown). Only the fields you send change; headers, pathParams and auth.oauth2, when sent, are the WHOLE list. A value equal to "[redacted — set in DevFlow]" (what get_request shows for a secret) KEEPS the real secret — so you can send back what you read. Changing auth.type starts that auth from scratch. Saves locally only — push to GitHub stays a manual action. Only edit requests you created in this task unless the user asks. Example: {"requestId": "<id>", "url": "{{urlOrderGroups}}/api/v1/order", "headers": [{"key": "Ocp-Apim-Subscription-Key", "value": "[redacted — set in DevFlow]"}, {"key": "Content-Type", "value": "application/json"}]}',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Request id (from list_requests or create_flow), or its path "Folder / Request name".' },
        ...REQUEST_STEP_PROPERTIES,
      },
      required: ['requestId'],
    },
  },
  {
    name: 'move_item',
    description:
      'Move a request or folder into a folder, at a position — inside the same folder this reorders it, which is how you insert a step in the middle of a flow. position 1 = first; omit to put it last. Only folders can go to the top level (targetFolderId omitted). Saved Examples move with their request. Saves locally only. Example: {"itemId": "<id of the new step>", "targetFolderId": "<flow folder id>", "position": 3}',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Request or folder: id or path ("Folder / Request name", "Folder / Subfolder").' },
        targetFolderId: {
          type: 'string',
          description: 'Destination folder id or full path (as in list_folders). Omit to move a folder to the top level.',
        },
        position: { type: 'number', description: '1 = first. Omit to put it last.' },
      },
      required: ['itemId'],
    },
  },
  {
    name: 'delete_item',
    description:
      'Delete a request or folder (with everything inside it) from the local tree. To avoid deleting the wrong thing, confirmName must be EXACTLY the item name. It disappears from GitHub only on the next push of the workspace (manual). Only delete what you created in this task, or what the user explicitly asked to delete. Example: {"itemId": "<id>", "confirmName": "04 - POST Quote"}',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Request or folder: id or path ("Folder / Request name", "Folder / Subfolder").' },
        confirmName: { type: 'string', description: 'The exact current name of the item.' },
      },
      required: ['itemId', 'confirmName'],
    },
  }
);

// Exemplos de chamada nas ferramentas mais usadas: modelos menores acertam
// muito mais os parâmetros com um exemplo do que só com o schema.
const TOOL_EXAMPLES: Record<string, string> = {
  list_requests: '{"folderId": "Method Flows Grupos - Claude / Flow 07 - Cotação até checkout", "search": "Quote"}',
  list_folders: '{"search": "Method Flows"}',
  get_request: '{"requestId": "<id from list_requests>"}',
  search_requests: '{"query": "\\"contact\\"", "folderId": "Portal De Grupos - APIs / Quote.Groups / v1", "fields": ["body"]}',
  run_request: '{"requestId": "<id>", "environment": "5by5"}',
  run_collection: '{"folderId": "<flow folder id>", "environment": "5by5", "stopOnFailure": true}',
  set_request_script: '{"requestId": "<id>", "phase": "postResponse", "code": "var data = pm.response.json().data;\\npm.environment.set(\\"quoteNumber\\", data.number);"}',
  create_folder: '{"name": "Flow 08 - Reserva", "parentFolderId": "Method Flows Barramento B2B - Claude"}',
  duplicate_request: '{"requestId": "<id of Gerar token MSAL>", "folderId": "<flow folder id>", "name": "01 - Gerar token MSAL"}',
  create_request: '{"folderId": "<flow folder id>", "name": "04 - POST Quote", "method": "POST", "url": "{{urlGroupsQuoteApi}}/api/v1/quote", "auth": {"type": "bearer", "token": "{{bearerToken}}"}, "body": "{\\"paxCount\\": 10}", "postResponseScript": "pm.environment.set(\\"quoteNumber\\", pm.response.json().data.number);"}',
  rename_item: '{"itemId": "<id>", "name": "05 - GET Quote"}',
  set_folder_docs: '{"folderId": "Method Flows Barramento B2B - Claude / Flow 05", "description": "## Objetivo\\nReserva paga com 1 passageiro."}',
  get_oauth2_token: '{"requestId": "<id of Gerar token MSAL>", "environment": "5by5"}',
  get_last_run: '{"folderId": "<flow folder id>", "onlyFailures": true}',
  get_example: '{"exampleId": "<example id from list_examples>"}',
  run_load_test: '{"itemId": "<flow folder id>", "environment": "5by5", "vus": 2, "iterationsPerVu": 3}',
  list_load_tests: '{"itemId": "<flow folder id>"}',
};

// Anotações MCP de cada ferramenta.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const LOCAL_WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const TOOL_ANNOTATIONS: Record<string, McpToolDefinition['annotations']> = {
  list_requests: READ_ONLY, list_folders: READ_ONLY, get_request: READ_ONLY, list_examples: READ_ONLY,
  get_example: READ_ONLY, search_requests: READ_ONLY, get_active_request: READ_ONLY, get_response: READ_ONLY,
  list_environments: READ_ONLY, get_script_api: READ_ONLY, list_load_tests: READ_ONLY, get_console_logs: READ_ONLY,
  get_last_run: READ_ONLY, validate_flow: READ_ONLY, get_mcp_status: READ_ONLY, explain_failure: READ_ONLY,
  duplicate_folder: LOCAL_WRITE, update_requests: { ...LOCAL_WRITE, destructiveHint: true, idempotentHint: true }, list_flow_recipes: READ_ONLY, get_flow_recipe: READ_ONLY,
  create_flow_from_recipe: LOCAL_WRITE,
  // Chamam APIs de verdade, com as credenciais do usuário (e criam dados lá).
  run_request: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  run_collection: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  run_load_test: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  get_oauth2_token: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  // Mexem só na árvore local.
  create_folder: LOCAL_WRITE, create_request: LOCAL_WRITE, create_flow: LOCAL_WRITE, duplicate_request: LOCAL_WRITE,
  move_item: LOCAL_WRITE,
  rename_item: { ...LOCAL_WRITE, idempotentHint: true },
  set_folder_docs: { ...LOCAL_WRITE, idempotentHint: true },
  set_request_script: { ...LOCAL_WRITE, destructiveHint: true, idempotentHint: true },
  update_request: { ...LOCAL_WRITE, destructiveHint: true, idempotentHint: true },
  delete_item: { ...LOCAL_WRITE, destructiveHint: true },
};
MCP_TOOLS.push(...THEME_TOOLS);
for (const tool of MCP_TOOLS) {
  tool.annotations ??= TOOL_ANNOTATIONS[tool.name];
  const example = TOOL_EXAMPLES[tool.name];
  // "Example: {" — não basta "Example:" (a descrição do get_example fala em "Saved Example: …").
  if (example && !/Example: \{/.test(tool.description)) tool.description += ` Example: ${example}`;
}

// ── Helpers ──────────────────────────────────────────────────────────────

// Envelope sobre o buildEnvMap compartilhado (lib/envMap): o que o agente
// dispara precisa resolver variável exatamente como o botão Send.
function envMapOf(env: Environment | undefined): Record<string, string> {
  return buildEnvMap(env?.values);
}

/**
 * O environment em que um run guardado RODOU (o "último run" guarda o nome). Antes o
 * get_last_run e o explain_failure usavam o selecionado agora: trocado o environment,
 * um segredo do run (presente só no environment dele) chegava ao agente sem máscara, e
 * o "refazer" sugerido rodava no environment errado. Run antigo sem o nome, ou
 * environment que não existe mais: o selecionado.
 */
function runEnvironment(ctx: McpContext, environmentName?: string): Environment | undefined {
  if (environmentName) {
    try {
      const env = resolveEnvironment(ctx, environmentName);
      if (env) return env;
    } catch {
      // Nome ambíguo: cai no selecionado.
    }
  }
  return resolveEnvironment(ctx);
}

function resolveEnvironment(ctx: McpContext, name?: string): Environment | undefined {
  const target = name ?? ctx.activeEnvironmentName;
  if (!target) return undefined;
  const exact = ctx.environments.find(e => e.name === target);
  if (exact) return exact;
  // O usuário escreve "5BY5", o environment é "5by5": antes era "not found". Só um com
  // o mesmo nome sem diferenciar maiúsculas vale; dois (Dev e dev) é ambíguo.
  const folded = target.trim().toLowerCase();
  const similar = ctx.environments.filter(e => e.name.trim().toLowerCase() === folded);
  if (similar.length > 1) {
    throw new Error(`Environment "${target}" is ambiguous: ${similar.map(e => `"${e.name}"`).join(', ')}. Send the exact name.`);
  }
  return similar[0];
}

// Caminho da pasta até cada request, pra dar contexto ao agente ("Booking
// Flow / 3 - AirSearch v1" é bem mais útil que só o nome solto). Carrega o
// id das pastas junto: sem isso o agente via o folderPath em texto mas não
// tinha como descobrir o folderId que o run_collection exige.
type FolderRef = { id: string; name: string };

function walkWithPath(
  items: CollectionItem[],
  parents: FolderRef[],
  out: { item: CollectionItem; path: FolderRef[] }[]
) {
  for (const item of items) {
    if (item.type === 'request') {
      out.push({ item, path: parents });
    } else if (item.item?.length) {
      walkWithPath(item.item, [...parents, { id: item.id, name: item.name }], out);
    }
  }
}

// Todas as pastas com caminho completo e quantas requests têm dentro
// (contando subpastas).
// Doc da pasta (flow/suíte) nas ferramentas que criam pasta: só entra com texto.
function folderDocs(value: unknown): { description?: string } {
  return typeof value === 'string' && value.trim() ? { description: value.trim() } : {};
}

// Documentação de pasta mostrada no list_folders (o resto: "…").
const FOLDER_DOC_PREVIEW = 200;

function collectFolders(
  items: CollectionItem[],
  parents: string[],
  out: { id: string; name: string; path: string; requestCount: number; description?: string }[]
) {
  for (const item of items) {
    if (item.type === 'request' || !item.item) continue;
    const path = [...parents, item.name];
    out.push({
      id: item.id,
      name: item.name,
      path: path.join(' / '),
      requestCount: flattenRequests(item.item).length,
      // Doc antiga com segredo literal (de antes da trava do set_folder_docs): •••.
      ...(item.description?.trim() ? { description: scrubText(item.description) } : {}),
    });
    collectFolders(item.item, path, out);
  }
}

// Aceita id, caminho completo ("A / B / C"), final do caminho ou só o nome
// da pasta — o agente costuma ter em mãos o que veio no folderPath, não o id.
function resolveFolder(ctx: McpContext, reference: string): CollectionItem {
  const wanted = reference.trim();
  const byId = findNodeById(ctx.collections, wanted);
  if (byId && byId.type !== 'request') return byId;

  const folders: { id: string; name: string; path: string; requestCount: number }[] = [];
  collectFolders(ctx.collections, [], folders);

  // Final do caminho só vale em fronteira de segmento: "Flow" é a pasta
  // "Flow", não "Booking Flow". Sem isso a referência casava com a pasta
  // errada e o run_collection a executava sem avisar.
  const normalized = wanted.toLowerCase().replace(/\s*\/\s*/g, ' / ');
  const exact = folders.filter(f => f.path.toLowerCase() === normalized);
  const matches =
    exact.length > 0
      ? exact
      : folders.filter(
          f =>
            f.path.toLowerCase().endsWith(` / ${normalized}`) ||
            f.name.toLowerCase() === normalized
        );

  if (matches.length === 1) {
    const found = findNodeById(ctx.collections, matches[0].id);
    if (found) return found;
  }

  if (matches.length > 1) {
    throw new Error(
      `"${wanted}" matches ${matches.length} folders. Use the folderId of the one you want: ` +
        matches.map(m => `${m.path} (id: ${m.id})`).join('; ')
    );
  }

  throw new Error(
    `Folder "${wanted}" not found. Call list_folders to see the available folders and their ids.`
  );
}

/**
 * Recusa criar uma pasta com o nome de outra no mesmo pai. Uma chamada repetida (depois
 * de um TIMEOUT em que o app já tinha criado, ou um "tente de novo") deixava duas pastas
 * iguais, e todo uso por caminho falhava com "matches 2 folders".
 */
function assertFreeFolderName(ctx: McpContext, parent: CollectionItem | null, name: string, selfId?: string): void {
  const wanted = name.trim().toLowerCase();
  const siblings = parent ? parent.item ?? [] : ctx.collections;
  const taken = siblings.find(i => i.type === 'folder' && i.id !== selfId && i.name.trim().toLowerCase() === wanted);
  if (!taken) return;
  const count = flattenRequests(taken.item ?? []).length;
  throw new Error(
    `A folder named "${taken.name}" already exists ${parent ? `in "${parent.name}"` : 'at the top level'} (id: ${taken.id}, ${count} request${count === 1 ? '' : 's'}). ` +
      'Use it — it may be the one a timed-out call created — or pick another name. Nothing was created.'
  );
}

/**
 * Request idêntica (nome, método e URL) já na pasta: quase sempre é a que uma chamada
 * anterior criou (retry depois de TIMEOUT), e no flow ela rodaria duas vezes — duas
 * reservas. Mesmo nome com outro método (Token v1 POST/GET) ou outra URL é legítimo.
 */
function assertNoIdenticalStep(folder: CollectionItem | null, node: CollectionItem): void {
  const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();
  const twin = (folder?.item ?? []).find(
    i =>
      i.type === 'request' &&
      norm(i.name) === norm(node.name) &&
      (i.method ?? 'GET').toUpperCase() === (node.method ?? 'GET').toUpperCase() &&
      (i.request?.url ?? '').trim() === (node.request?.url ?? '').trim()
  );
  if (!twin) return;
  throw new Error(
    `"${folder?.name}" already has "${twin.name}" (id: ${twin.id}) with the same method and URL — probably what an earlier call created (e.g. before a timeout). ` +
      'Use it; to add the same step twice on purpose, send allowDuplicate: true. Nothing was created.'
  );
}

/** Pasta que contém o nó (request OU pasta); null = raiz. */
function parentOfNode(items: CollectionItem[], id: string, parent: CollectionItem | null = null): CollectionItem | null | undefined {
  for (const item of items) {
    if (item.id === id) return parent;
    if (item.item?.length) {
      const found = parentOfNode(item.item, id, item);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Renomear para um nome que já existe no mesmo lugar. Pasta: recusa (todo uso por
 * caminho passaria a falhar com "matches 2 folders"), como na criação. Request:
 * renomeia (há repetição legítima, ex. Token v1 POST/GET), mas devolve o aviso — um
 * setNextRequest ou startAt por esse nome fica ambíguo. Antes: nada.
 */
function renameCheck(ctx: McpContext, item: CollectionItem, newName: string): string | undefined {
  const parent = parentOfNode(ctx.collections, item.id) ?? null;
  if (item.type === 'folder') {
    assertFreeFolderName(ctx, parent, newName, item.id);
    return undefined;
  }
  if (!parent) return undefined;
  const wanted = newName.trim().toLowerCase();
  const twin = flattenRequests(parent.item ?? []).find(r => r.id !== item.id && r.name.trim().toLowerCase() === wanted);
  return twin
    ? `Another step of "${parent.name}" is already named "${twin.name}" (id: ${twin.id}): a setNextRequest or startAt by this name is now ambiguous (it goes to the first). Pick a distinct name unless that is intended.`
    : undefined;
}

/** Junta dois avisos opcionais num campo "warning". */
function joinWarnings(...warnings: (string | undefined)[]): { warning: string } | Record<string, never> {
  const text = warnings.filter(Boolean).join(' ');
  return text ? { warning: text } : {};
}

/**
 * Chave do run guardado de uma pasta: o id dela, aceitando caminho ou nome como as outras
 * ferramentas (antes só o id — com o caminho, "No stored run" e o agente pedia pra rodar
 * de novo). Pasta que não existe mais: o valor como veio (o run dela continua guardado).
 */
function runKeyOf(ctx: McpContext, reference: string): string {
  try {
    return resolveFolder(ctx, reference).id;
  } catch (e) {
    if (/matches \d+ folders/.test((e as Error).message)) throw e;
    return reference;
  }
}

/**
 * Request pelo id OU pelo caminho ("Flow 09 / Order v1", "Flows / Flow 09 / Order v1"),
 * como o copyFrom do create_flow. Antes só o id: com o caminho que o list_requests mostra,
 * "not found" — e o agente gastava chamadas (ou entrava em laço) atrás do id. Caminho que
 * bate com duas requests (Token v1 POST/GET) continua recusado, com os ids.
 */
/**
 * Request pelo nome só, sem caminho e sem diferenciar maiúsculas. Antes o nome
 * sem caminho não era aceito ("login" dava not found, "Root / Flow / login" achava):
 * um modelo mais fraco manda o nome que leu. Mais de uma com o nome: diz os caminhos.
 */
function requestByName(collections: CollectionItem[], name: string): CollectionItem | undefined {
  const wanted = name.trim().toLowerCase();
  const found: { item: CollectionItem; path: string }[] = [];
  const walk = (items: CollectionItem[], path: string[]) => {
    for (const it of items) {
      if (it.type === 'request' && it.name.trim().toLowerCase() === wanted) found.push({ item: it, path: [...path, it.name].join(' / ') });
      if (it.type === 'folder' && it.item) walk(it.item, [...path, it.name]);
    }
  };
  walk(collections, []);
  if (found.length === 1) return found[0].item;
  if (found.length > 1) {
    const shown = found.slice(0, 5).map(f => `"${f.path}" (${f.item.id})`).join(', ');
    throw new Error(`"${name}" matches ${found.length} requests: ${shown}${found.length > 5 ? ', …' : ''}. Pass the id or the full path.`);
  }
  return undefined;
}

function lookupRequest(ctx: McpContext, reference: unknown): CollectionItem | undefined {
  const text = String(reference ?? '').trim();
  if (!text) return undefined;
  const byId = findNodeById(ctx.collections, text);
  if (byId) return byId;
  if (!text.includes('/')) return requestByName(ctx.collections, text);
  try {
    return findSourceRequest(ctx.collections, text).item;
  } catch (e) {
    if (/ambiguous|matches \d+/i.test((e as Error).message)) throw e;
    return undefined;
  }
}

/** Request ou pasta: id, caminho de request ou caminho/nome de pasta. */
function lookupItem(ctx: McpContext, reference: unknown): CollectionItem | undefined {
  const text = String(reference ?? '').trim();
  if (!text) return undefined;
  // Nome só (sem "/" e sem ser id): a pasta com esse nome vem antes da request,
  // como antes do nome de request ser aceito — run_load_test numa pasta continua igual.
  const bareName = !text.includes('/') && !findNodeById(ctx.collections, text);
  const request = bareName ? undefined : lookupRequest(ctx, text);
  if (request) return request;
  try {
    return resolveFolder(ctx, text);
  } catch (e) {
    if (/matches \d+ folders/.test((e as Error).message)) throw e;
    return bareName ? lookupRequest(ctx, text) : undefined;
  }
}

// Destino de uma criação: tem que ser pasta de verdade — resolveFolder por id
// também devolveria um example, e pendurar nó embaixo dele quebra a árvore.
function resolveTargetFolder(ctx: McpContext, reference: string): CollectionItem {
  const folder = resolveFolder(ctx, reference);
  if (folder.type !== 'folder') {
    throw new Error(`"${folder.name}" is not a folder. Call list_folders to pick one.`);
  }
  return folder;
}

// Pasta que contém a request, ou null quando ela está direto na raiz. É o
// destino padrão de uma cópia: duplicar quase sempre quer dizer "ao lado".
/**
 * Envia a request de um jeito que o cancelamento do cliente interrompe: com id
 * (cancel_http_request corta o envio no ar) e o sinal (corta o login de um
 * passo de token).
 */
/**
 * Os passos são renumerados pela posição ("05 - Order v1" → "01 - Order v1"), mas os
 * scripts copiados saltam pelo nome da origem: troca cada setNextRequest que aponta para
 * a origem (ou o passo de referência) de um passo DESTE flow pelo nome novo dele. Salto
 * para passo que não veio junto fica como está — o check acusa.
 */
function retargetCopiedJumps(built: BuiltStep[]): void {
  const renamed = new Map<string, string>();
  for (const step of built) {
    for (const old of [step.sourceName, step.scriptsSourceName]) {
      if (old && old !== step.node.name && !renamed.has(old)) renamed.set(old, step.node.name);
    }
  }
  if (renamed.size === 0) return;
  const current = new Set(built.map(step => step.node.name));
  for (const step of built) {
    const scripts = step.node.request?.scripts;
    if (!step.node.request || !scripts) continue;
    // A própria origem DESTE passo: um salto pra ela é o passo saltando pra si mesmo (ex.
    // "Insert Passenger" copiada 3x pra 3 passageiros, cada cópia com
    // setNextRequest("Insert Passenger")) — vale ANTES do mapa global, que (a mesma origem
    // usada em vários passos) só guarda o 1º copiado e mandaria as outras cópias de volta
    // pra ele, virando um loop pro passo 1 em vez de cada uma manter o próprio salto.
    const ownOld = new Set([step.sourceName, step.scriptsSourceName].filter((n): n is string => !!n));
    const fix = (code: string) =>
      code.replace(NEXT_REQUEST_RE, (whole, fn: string, quote: string, target: string) => {
        if (current.has(target)) return whole;
        if (ownOld.has(target)) return `${fn}(${quote}${step.node.name}${quote})`;
        return renamed.has(target) ? `${fn}(${quote}${renamed.get(target)}${quote})` : whole;
      });
    step.node.request = {
      ...step.node.request,
      scripts: { preRequest: fix(scripts.preRequest ?? ''), postResponse: fix(scripts.postResponse ?? '') },
    };
  }
}

/**
 * Pede ao Rust que corte o envio. Roda dentro do listener de abort: não pode lançar
 * (nem se o invoke lançar na hora ou não devolver Promise), senão vira exceção solta.
 */
export function cancelHttpRequest(requestId: string): void {
  invokeQuietly('cancel_http_request', { requestId });
}

/** Para o teste de carga pelo listener de abort: mesma regra, nunca lança. */
export function stopLoadTest(testId: string): void {
  invokeQuietly('stop_load_test', { testId });
}

function invokeQuietly(command: string, args: Record<string, unknown>): void {
  try {
    Promise.resolve(invoke(command, args)).catch(() => {});
  } catch {
    // Fora do Tauri ou já encerrado: não há o que parar.
  }
}

async function sendCancellable(ctx: McpContext, item: CollectionItem, env: Record<string, string>, cookies: { cookieJar?: string; cookieJarFromApp?: boolean } = {}): Promise<RunItemOutcome> {
  const signal = ctx.signal;
  // De novo aqui (já perguntado no começo do run): pega o script trocado no meio dele.
  await ctx.guard?.approveScripts([item]);
  const approveUrl = ctx.guard?.approveUrl;
  if (!signal) return runCollectionRequest(item, env, { approveUrl, ...cookies });
  const requestId = crypto.randomUUID();
  const cancel = () => cancelHttpRequest(requestId);
  signal.addEventListener('abort', cancel);
  try {
    return await runCollectionRequest(item, env, { requestId, signal, approveUrl, ...cookies });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function findParentFolder(ctx: McpContext, requestId: string): CollectionItem | null {
  const found: { item: CollectionItem; path: FolderRef[] }[] = [];
  walkWithPath(ctx.collections, [], found);
  const entry = found.find(f => f.item.id === requestId);
  const parentId = entry?.path[entry.path.length - 1]?.id;
  return parentId ? findNodeById(ctx.collections, parentId) ?? null : null;
}

/**
 * Passos da mesma pasta que chamam setNextRequest("<nome antigo>") — um
 * rename quebrava esse salto calado (só falhava no meio do run). Só a pasta
 * do passo: outros flows têm os próprios "Checkout".
 */
function jumpsTo(ctx: McpContext, item: CollectionItem, oldName: string): string[] {
  if (item.type !== 'request') return [];
  const parent = findParentFolder(ctx, item.id);
  if (!parent) return [];
  return flattenRequests(parent.item ?? []).filter(r => nextRequestTargets(r).includes(oldName)).map(r => r.name);
}

/** Apagar ou tirar um passo do flow: quem saltava pra ele fica sem destino. */
function lostJumpWarning(callers: string[], name: string, what: string): { warning: string } | Record<string, never> {
  if (callers.length === 0) return {};
  return {
    warning:
      'Step(s) ' + callers.map(n => JSON.stringify(n)).join(', ') + ' call setNextRequest(' + JSON.stringify(name) + '): ' +
      `${what}, that jump now points to no step of the flow. Point it to another step or remove it (set_request_script).`,
  };
}

function jumpWarning(callers: string[], oldName: string, newName: string): { warning: string } | Record<string, never> {
  if (callers.length === 0) return {};
  return {
    warning: 'Step(s) ' + callers.map(n => JSON.stringify(n)).join(', ') + ' call setNextRequest(' + JSON.stringify(oldName) + '): that jump now points to no step. Update them to ' + JSON.stringify(newName) + ' (set_request_script / update_request).',
  };
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
const AUTH_TYPES = ['none', 'bearer', 'basic', 'apikey', 'oauth2'] as const;

// Mesmo formato que o "New Request" da árvore (useCollectionTree) grava, já
// preenchido com o que o agente mandou.
function buildRequestNode(args: Record<string, any>): CollectionItem {
  // Valor mascarado ("•••") de uma leitura copiado pra uma request nova: não é
  // o real, e ela sairia quebrada.
  assertNoMaskedValues({
    url: args.url, body: args.body, headers: args.headers, auth: args.auth, pathParams: args.pathParams,
    preRequestScript: args.preRequestScript, postResponseScript: args.postResponseScript,
  });
  const method = String(args.method ?? 'GET').toUpperCase();
  if (!(HTTP_METHODS as readonly string[]).includes(method)) {
    throw new Error(`Invalid method "${args.method}". Use one of ${HTTP_METHODS.join(', ')}.`);
  }

  const auth = args.auth ?? { type: 'none' };
  if (!(AUTH_TYPES as readonly string[]).includes(auth.type)) {
    throw new Error(`Invalid auth type "${auth.type}". Use one of ${AUTH_TYPES.join(', ')}.`);
  }

  const url = String(args.url ?? '').trim();
  if (!url) throw new Error('url is required.');

  const body = args.body == null ? '' : String(args.body);
  // Texto JSON ou objeto também (antes: descartados em silêncio — ver keyValueListArg).
  const pathParams = pathParamsArg(args.pathParams) ?? {};
  const headers = keyValueListArg(args.headers, 'headers') ?? [];

  return {
    id: crypto.randomUUID(),
    name: String(args.name ?? '').trim() || 'New Request',
    type: 'request',
    method: method as CollectionItem['method'],
    request: {
      url,
      urlexport: {
        host: [],
        path: [],
        raw: url,
        variable: Object.entries(pathParams).map(([key, value]) => ({
          id: crypto.randomUUID(),
          key,
          value: String(value ?? ''),
          enabled: true,
        })),
      },
      headers: headers
        .filter((h: any) => h?.key)
        .map((h: any) => ({ key: String(h.key), value: String(h.value ?? ''), enabled: true })),
      body,
      bodyType: args.bodyType ?? (body ? 'raw' : 'none'),
      auth: {
        type: auth.type,
        token: auth.token ?? '',
        ...(auth.username !== undefined ? { username: String(auth.username) } : {}),
        ...(auth.password !== undefined ? { password: String(auth.password) } : {}),
        ...(auth.key !== undefined ? { key: String(auth.key) } : {}),
        ...(auth.value !== undefined ? { value: String(auth.value) } : {}),
        // `enabled` não vem do agente: o schema expõe só key/value, porque um
        // campo desligado numa request recém-criada seria sempre engano.
        ...(Array.isArray(auth.oauth2)
          ? {
              oauth2: auth.oauth2
                .filter((e: any) => e?.key)
                .map((e: any) => ({ key: String(e.key), value: String(e.value ?? ''), enabled: true })),
            }
          : {}),
      },
      scripts: {
        preRequest: String(args.preRequestScript ?? ''),
        postResponse: String(args.postResponseScript ?? ''),
      },
    },
    // Docs (aba Docs): quando o agente já documenta o passo ao criar.
    ...(typeof args.description === 'string' && args.description.trim() ? { description: args.description } : {}),
  };
}

// Textos pesquisáveis de uma request/example, por campo. Valores de header
// que parecem credencial e segredos de auth ficam de fora — pela mesma regra
// do get_request (redactSecrets): a busca não pode virar um jeito de ler token.
function searchableTexts(item: CollectionItem, wanted: Set<string>): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const add = (field: string, text: string | undefined | null) => {
    if (wanted.has(field.split(':')[0]) && text) out.push({ field, text });
  };

  add('name', item.name);

  if (item.protocol === 'grpc' && item.grpc) {
    add('url', `${item.grpc.target} ${item.grpc.method}`);
    add('body', item.grpc.message);
    for (const m of redactHeaders(item.grpc.metadata) ?? []) add(`headers:${m.key}`, `${m.key}: ${m.value}`);
  }

  const req = item.request;
  if (req) {
    add('url', req.url);
    add('body', req.body);
    for (const h of redactHeaders(req.headers) ?? []) add(`headers:${h.key}`, `${h.key}: ${h.value}`);
    for (const p of req.urlexport?.variable ?? []) add(`params:${p.key}`, `${p.key}=${p.value ?? ''}`);
    add('scripts:preRequest', req.scripts?.preRequest);
    add('scripts:postResponse', req.scripts?.postResponse);
  }

  // Resposta salva de um Saved Example: conta como body.
  if (item.type === 'example' && item.example) add('body:savedResponse', item.example.body);

  return out;
}

// Trecho em volta da ocorrência — o suficiente pra ver a estrutura (ex. o
// objeto "contact" inteiro) sem despejar o body todo.
const SNIPPET_BEFORE = 120;
const SNIPPET_AFTER = 400;

function snippetAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - SNIPPET_BEFORE);
  const end = Math.min(text.length, index + length + SNIPPET_AFTER);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

// Tempo pra concluir o login da Microsoft (janela do DevFlow) — com SSO
// costuma ser instantâneo; o resto é o usuário digitando/aprovando o MFA.
const OAUTH_SIGN_IN_TIMEOUT_MS = 120_000;

// Saved Examples ficam como filhos type 'example' da própria request.
/**
 * Marca as requests que são "passo de token" — auth OAuth 2.0 e URL vazia.
 *
 * Elas não são requests quebradas, e sim o jeito como o app guarda uma
 * configuração OAuth2: o token vem do fluxo de autorização (botão "Get new
 * access token", ou get_oauth2_token aqui), nunca de um Send. A URL fica
 * vazia justamente porque não há o que enviar.
 *
 * Sem esta dica o agente lê "URL vazia" e conclui que a request está
 * defeituosa — chegou a sugerir preencher a URL ou apagar o passo, que é o
 * oposto do certo. No Collection Runner elas aparecem como falha pelo mesmo
 * motivo: o runner tenta enviá-las.
 */
function tokenStepHint(item: CollectionItem): Record<string, unknown> {
  if (!isTokenStep(item.request)) return {};

  const target = item.request?.auth?.oauth2?.find(e => e.key === 'accessToken')?.value?.trim();
  return {
    tokenStep: true,
    tokenStepHint:
      'This request holds an OAuth 2.0 configuration; it is not meant to be sent, which is why it has no URL. ' +
      'The Collection Runner and run_request handle it automatically (reusing the current token while it is still valid); call get_oauth2_token when you want the details — expiry, audience, scopes — or to force a new one. The token is stored' +
      (target ? ` in ${target}.` : '.') +
      ' Do not fill in a URL and do not delete it — the rest of the flow depends on the variable it fills.',
  };
}

function examplesOf(item: CollectionItem): CollectionItem[] {
  return (item.item ?? []).filter(child => child.type === 'example');
}

// Corpo de resposta como texto, do mesmo jeito que o editor mostra.
function responseBodyText(response: any): string {
  const body = response?.parsedBody;
  if (body == null) return '';
  // JSON: do texto original (rawBody), sem arredondar número grande.
  return typeof body === 'string' ? body : formattedJsonBody(response) ?? JSON.stringify(body, null, 2);
}

// Bodies podem ter megabytes; o resultado de uma ferramenta vai inteiro pro
// contexto do modelo. Corta com aviso explícito em vez de estourar.
const DEFAULT_MAX_BODY = 100_000;

// Acima disto o run_collection sem "detail" responde resumido (só as falhas em detalhe).
const LONG_FLOW_STEPS = 10;
// Modo enxuto: resumo a partir de 4 passos (ver longFlowSteps em leanMode.ts).

// O mesmo teto do motor de carga (MAX_DURATION_SECS em src-tauri/src/load_test.rs).
const LOAD_TEST_MAX_SECS = 3600;

// `again`: o que dizer pra ler o resto. Nas leituras (get_response,
// get_example) é só pedir de novo; no run_request "pedir de novo" REENVIA a
// request — e o parâmetro lá é outro (maxBodyBytes).
function truncate(text: string, maxBytes?: number, again = 'Ask again with a larger maxBytes if you need more.') {
  const limit = Math.max(500, Number(maxBytes) || DEFAULT_MAX_BODY);
  if (text.length <= limit) return { body: text, truncated: false, totalLength: text.length };
  return {
    body: text.slice(0, limit),
    truncated: true,
    totalLength: text.length,
    note: `Body truncated at ${limit} of ${text.length} characters. ${again}`,
  };
}

const RUN_REQUEST_TRUNCATED =
  'Do NOT call run_request again just to read the rest: that SENDS the request again (a POST creates another order or payment). ' +
  'Only if it must run again anyway, pass a larger maxBodyBytes.';

function findTab(ctx: McpContext, requestId?: string): Tab | undefined {
  if (requestId) return ctx.tabs.find(t => t.id === requestId);
  return ctx.tabs.find(t => t.id === ctx.activeTabId);
}

// Veredito de um passo. Com pm.test, quem decide são os testes: num caso de
// teste negativo o 400 É o resultado esperado, e contá-lo como falha (como
// antes) fazia uma suíte correta aparecer com dezenas de falhas. Sem testes,
// 4xx/5xx continua sendo falha — não há como saber se era esperado.
/** Os "code" de notifications[] num corpo de erro do barramento (até 3), se houver. */
function notificationCodes(body: string | undefined): string[] {
  if (!body) return [];
  try {
    const parsed = JSON.parse(body) as { notifications?: { code?: unknown }[] };
    return (parsed.notifications ?? []).map(n => n?.code).filter((c): c is string => typeof c === 'string').slice(0, 3);
  } catch {
    return [];
  }
}

function stepVerdict(outcome: RunItemOutcome): { verdict: 'passed' | 'failed'; failureReason?: string } {
  if (outcome.status === 'error') {
    return { verdict: 'failed', failureReason: `Request error: ${outcome.errorMessage ?? 'unknown error'}` };
  }
  if (outcome.scriptError) {
    // 4xx/5xx e o script quebrou DEPOIS (o produtor leu .data de uma resposta
    // de erro): a causa é a resposta, não o script. Antes o motivo era só
    // "Script error: TypeError…", o 400 sumia e o agente ia "consertar" o script.
    if (outcome.httpStatus !== undefined && outcome.httpStatus >= 400) {
      const codes = notificationCodes(outcome.fullResponseBody ?? outcome.responseBodySnippet);
      return {
        verdict: 'failed',
        failureReason: `HTTP ${outcome.httpStatus}${codes.length ? ` (${codes.join(', ')})` : ''} — and then the script failed reading the response: ${outcome.scriptError}`,
      };
    }
    return { verdict: 'failed', failureReason: `Script error: ${outcome.scriptError}` };
  }
  // Mesma regra da tela do Runner (runVerdict.outcomeFailed); aqui só o texto do motivo.
  if (!outcomeFailed(outcome)) return { verdict: 'passed' };
  const tests = outcome.tests ?? [];
  const failing = tests.filter(t => !t.passed);
  if (failing.length > 0) {
    return {
      verdict: 'failed',
      failureReason: `${failing.length} of ${tests.length} test(s) failed: ${failing
        .map(t => (t.phase === 'pre-request' ? `${t.name} (pre-request)` : t.name))
        .join('; ')}`,
    };
  }
  return {
    verdict: 'failed',
    failureReason: `HTTP ${outcome.httpStatus} and no Post-response pm.test to say it was expected`,
  };
}

/**
 * O que o agente vê de um token: validade, audience, escopos, roles, tenant. Sem o nome
 * de quem logou e com o e-mail só pelo domínio — antes iam inteiros pra conversa (dado
 * pessoal), e o domínio já basta pra ver se o login foi na conta certa.
 */
function tokenInfoForAgent<T extends { user?: string; name?: string }>(info: T): Omit<T, 'name'> {
  const { name: _name, ...rest } = info;
  void _name;
  if (!rest.user) return rest;
  const at = rest.user.indexOf('@');
  return { ...rest, user: at >= 0 ? `•••${rest.user.slice(at)}` : '•••' };
}

// Variável gravada por um passo, como o agente pode vê-la: o nome sempre, o
// valor só quando não é credencial. De um JWT sai o que o get_oauth2_token já
// mostra (validade, usuário, audience), que é o que serve pra diagnosticar.
function maskVariableChange(change: VariableChange, redact: SecretRedactor) {
  if (!isHiddenVariable(change.key, change.value)) {
    return { ...change, value: redact(change.value) };
  }
  const info = describeToken(change.value);
  return { ...change, value: HIDDEN_VALUE, ...(info.readable ? { token: tokenInfoForAgent(info) } : {}) };
}

// Todo texto livre que sai de uma execução passa pelo redator: um script que
// faz console.log(pm.environment.get('token')), uma URL com ?api_key= ou o body
// do login devolvendo o access_token entregariam o segredo do mesmo jeito.
// Logs de console de um passo: no máximo MAX_STEP_LOGS, cada um com até
// MAX_LOG_CHARS. Antes iam todos, inteiros — um console.log(pm.response.json())
// despejava o corpo inteiro e contornava os limites de corpo.
const MAX_STEP_LOGS = 20;
const MAX_LOG_CHARS = 1_000;

function capLogs<T extends { message: string }>(logs: T[]): { logs: T[]; logsNote?: string } {
  const kept = logs.slice(-MAX_STEP_LOGS);
  let cut = 0;
  const shown = kept.map(log => {
    if (log.message.length <= MAX_LOG_CHARS) return log;
    cut++;
    return { ...log, message: `${log.message.slice(0, MAX_LOG_CHARS)}…` };
  });
  const dropped = logs.length - kept.length;
  const parts = [
    ...(dropped > 0 ? [`${dropped} earlier log(s) left out (showing the last ${MAX_STEP_LOGS})`] : []),
    ...(cut > 0 ? [`${cut} cut at ${MAX_LOG_CHARS} characters`] : []),
  ];
  return { logs: shown, ...(parts.length ? { logsNote: `${parts.join('; ')} — the full logs are in the DevFlow Runner.` } : {}) };
}

function summarizeOutcome(name: string, outcome: RunItemOutcome, redact: SecretRedactor) {
  const verdict = stepVerdict(outcome);
  return {
    request: name,
    verdict: verdict.verdict,
    ...(verdict.failureReason ? { failureReason: redact(verdict.failureReason) } : {}),
    status: outcome.status,
    httpStatus: outcome.httpStatus,
    responseTimeMs: outcome.responseTime,
    error: outcome.errorMessage === undefined ? undefined : redact(outcome.errorMessage),
    scriptError: outcome.scriptError === undefined ? undefined : redact(outcome.scriptError),
    resolvedUrl: outcome.resolvedUrl === undefined ? undefined : redact(outcome.resolvedUrl),
    tests: redactTests(outcome.tests, redact),
    ...capLogs((outcome.logs ?? []).map(log => ({ ...log, message: redact(log.message) }))),
    variablesSet: (outcome.variablesSet ?? []).map(change => maskVariableChange(change, redact)),
    bodySnippet: outcome.responseBodySnippet === undefined ? undefined : redact(outcome.responseBodySnippet),
  };
}

function redactTests(tests: RunItemOutcome['tests'] | undefined, redact: SecretRedactor) {
  return (tests ?? []).map(test => ({ ...test, name: redact(test.name), message: redact(test.message) }));
}

// Redator de uma execução: env de entrada, env de saída e tudo que os scripts
// gravaram no caminho (inclusive o que um passo seguinte apagou).
/**
 * Texto livre que vai pro agente SEM ter passado por uma execução (o console,
 * a resposta que está na tela): o valor de toda variável secreta do
 * environment vira {{nome}}, e Bearer / JWT / ?api_key= / campo de senha em
 * JSON viram •••. Antes o get_console_logs e o get_response entregavam isso
 * cru — o run_request e o explain_failure já limpavam os mesmos dados.
 */
function freeTextRedactor(ctx: McpContext): (text: string | undefined | null) => string {
  // redactorFor já passa pelo scrubText (padrões de segredo).
  return redactorFor(envMapOf(resolveEnvironment(ctx)), []);
}

// Headers de resposta: o de credencial (set-cookie, x-auth-token…) vira •••.
const SECRET_RESPONSE_HEADER = /auth|token|key|secret|password|senha|cookie|session|signature/i;
function redactResponseHeaders(headers: Record<string, string> | undefined, redact: (text: string) => string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers ?? {}).map(([key, value]) => [key, SECRET_RESPONSE_HEADER.test(key) ? '•••' : redact(String(value ?? ''))])
  );
}

function redactorFor(envBefore: Record<string, string>, outcomes: RunItemOutcome[]): SecretRedactor {
  const secrets = createSecretRedactor(
    [envBefore, ...outcomes.map(o => o.envAfter)],
    outcomes.flatMap(o => o.variablesSet ?? [])
  );
  // Também o segredo que não passou por variável: o token opaco que o login
  // devolve no body, um ?api_key= literal na URL, um Bearer no console.log.
  // Antes só o get_response limpava isso; o run_request, o run_collection, o
  // get_last_run e o explain_failure devolviam inteiro.
  return text => scrubText(secrets(text));
}

// Nomes das variáveis do environment — o que o validate_flow conta como
// disponível. Só nomes: o valor nunca é lido.
// Mesma regra do buildEnvMap (lib/envMap): só vale variável habilitada de
// verdade. Com `enabled !== false`, uma entrada sem o campo (import de fora)
// passava no validate e sumia na execução.
// Alguns clientes (e modelos menores) mandam um objeto/lista como TEXTO JSON.
// Sem isto, "answers": "{\"route\": …}" virava "todas as respostas faltando"
// e "steps": "[…]" virava "steps is required".
function jsonArg<T>(value: unknown, what: string): T | undefined {
  if (typeof value !== 'string') return value as T | undefined;
  const text = value.trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`"${what}" must be a JSON object/array, not text. Send it as JSON (e.g. {"route": "VCP → SDU"}).`);
  }
}

// Rodar num environment de produção cria dados reais: o servidor segura.
export { looksLikeProduction };

// A MESMA execução de novo, logo depois (um modelo em laço chamou de novo, ou
// rodou pra 'ler o resto'): cada vez cria o pedido/pagamento de novo. Só com
// o usuário pedindo — confirmRerun: true.
const RERUN_WINDOW_SECS = 120;
function guardRerun(ctx: McpContext, args: Record<string, unknown>, tool: string) {
  const ago = ctx.mcp?.sameCallSecondsAgo;
  if (ago === undefined || ago >= RERUN_WINDOW_SECS || args.confirmRerun === true) return;
  throw new Error(
    `${tool} was already called with these same arguments ${Math.round(ago)} s ago (by this or another session of the client — it may still be running). Running it again sends the requests again and creates the data again (orders, payments). Use that result (get_last_run / explain_failure). Only if the user explicitly asked for another run, call again with confirmRerun: true.`
  );
}

// Pelo MCP quem confirma é o usuário, numa janela do DevFlow (confirmRun): o
// argumento era preenchido pelo próprio agente. Ele só vale fora do MCP.
function guardProduction(ctx: McpContext, env: Environment | undefined, args: Record<string, any>) {
  if (!ctx.guard && env && looksLikeProduction(env.name) && args?.confirmProduction !== true) {
    throw new Error(
      `Environment "${env.name}" looks like production: running creates real data there. Not allowed by default — ask the user explicitly, and only then call again with confirmProduction: true.`
    );
  }
}

/**
 * O run com que o compareWithLastRun compara: o último da pasta, de outro
 * environment. Tudo que impede uma comparação justa é dito antes de enviar.
 */
async function compareReference(folder: CollectionItem, env: Environment | undefined, args: Record<string, any>): Promise<StoredRun> {
  if (!args.environment || !env) {
    throw new Error('compareWithLastRun needs "environment": the OTHER environment to run in (see list_environments).');
  }
  if (args.startAt !== undefined || args.stopAfter !== undefined) {
    throw new Error('compareWithLastRun runs the same steps as the last run: send it without startAt/stopAfter.');
  }
  const last = await loadLastRun(folder.id);
  if (!last || !last.entries.some(e => e.outcome)) {
    throw new Error(`compareWithLastRun: "${folder.name}" has no stored run to compare with. Run it in the first environment (run_collection), then call again with compareWithLastRun: true.`);
  }
  const sameEnvironment = last.environmentId !== undefined ? last.environmentId === env.id : last.environmentName === env.name;
  if (sameEnvironment) {
    throw new Error(`compareWithLastRun: the last run of "${folder.name}" was already in "${env.name}". Choose another environment — or, if that run was itself a comparison, read it with get_last_run and comparison: true.`);
  }
  if (isMixedRun(last.entries)) {
    throw new Error('compareWithLastRun: the last run mixes steps from different environments (some were sent again in another one). Run the whole folder once, then compare.');
  }
  if (last.truncated) {
    throw new Error('compareWithLastRun: the last run was too large to keep in full, and some steps are missing from it. Run a smaller folder, or ask the user to compare in the DevFlow Runner with "Run and compare…".');
  }
  // Começou no meio (startAt): o que os passos anteriores deixaram está no
  // environment do primeiro, e o segundo roda isolado, do zero.
  const order = new Map(flattenRequests(folder.item ?? []).map((r, i) => [r.id, i]));
  const positions = (ran: boolean) => last.entries.filter(e => !!e.outcome === ran && order.has(e.itemId)).map(e => order.get(e.itemId)!);
  if (Math.min(...positions(false)) < Math.min(...positions(true))) {
    throw new Error('compareWithLastRun: the last run did not start from the first step, so the other environment would miss what the earlier steps produce. Run the whole folder once (without startAt), then compare.');
  }
  if (last.entries.some(e => e.rowIndex !== undefined || e.rowLabel || e.iteration > 1)) {
    throw new Error('compareWithLastRun: the last run used a data file or several iterations, which run_collection does not repeat. Ask the user to compare in the DevFlow Runner: "Run again in…", below the result.');
  }
  return last;
}

async function confirmRun(ctx: McpContext, env: Environment | undefined, name: string) {
  await ctx.guard?.approveRun({ name, environment: env?.name, production: !!env && looksLikeProduction(env.name) });
}

/** Posição (1-based) de um passo por número ou por nome (contém). */
function stepIndex(requests: CollectionItem[], ref: unknown, what: string): number {
  if (ref === undefined || ref === null || ref === '') return -1;
  if (typeof ref === 'number' || /^\d+$/.test(String(ref))) {
    const n = Number(ref);
    if (n < 1 || n > requests.length) throw new Error(`${what} ${n} is out of range (1-${requests.length}).`);
    return n - 1;
  }
  // Nome EXATO primeiro; senão, "contém" — mas só se for um passo só. Flows
  // repetem nomes ("Token v1" nos passos 1 e 12, "Payments" no 5 e no 17), e
  // pegar o primeiro parecido recomeçava lá do início: refazia pagamento,
  // checkout e cancelamento, criando dado de verdade.
  const wanted = String(ref).trim().toLowerCase();
  const indexed = requests.map((r, i) => ({ name: r.name, i }));
  const exact = indexed.filter(r => r.name.trim().toLowerCase() === wanted);
  const matches = exact.length > 0 ? exact : indexed.filter(r => r.name.toLowerCase().includes(wanted));
  if (matches.length === 0) {
    throw new Error(`${what} "${ref}" matches no step. Steps: ${requests.map((r, i) => `${i + 1} ${r.name}`).join('; ')}.`);
  }
  if (matches.length > 1) {
    throw new Error(
      `${what} "${ref}" is ambiguous: it matches steps ${matches.map(m => `${m.i + 1} (${m.name})`).join(', ')}. Use the step number instead, e.g. ${what}: ${matches[matches.length - 1].i + 1}.`
    );
  }
  return matches[0].i;
}

function envVariableNames(env: Environment | undefined): string[] | null {
  return env ? env.values.filter(v => !!v.enabled && !!v.key).map(v => v.key) : null;
}

/** Opções do validateFlow que dependem do environment: quais variáveis estão vazias (só nomes). */
// secretValues: de todos os environments (ver secretValues) — a senha de outro environment
// escrita na request também é acusada.
function envCheckOptions(env: Environment | undefined, ctx: McpContext): { emptyEnvNames: string[]; secretValues: { key: string; value: string }[] } {
  return {
    emptyEnvNames: env ? env.values.filter(v => !!v.enabled && !!v.key && !String(v.value ?? '').trim()).map(v => v.key) : [],
    secretValues: secretValues(ctx),
  };
}

// O que dizer sobre o check de um flow. Variável faltando no environment
// (credencial, URL) é tarefa do USUÁRIO: antes ela entrava em "fix them
// before delivering", e um agente menor tentava "consertar" com script ou
// recriando o passo — ou ficava em loop. Só o resto é erro do agente.
function checkNote(
  check: { steps: { problems: { level: string; code: string }[] }[]; missingVariables: string[]; emptyVariables?: string[] },
  envName?: string
): string {
  const agentErrors = check.steps.reduce(
    (n, s) => n + s.problems.filter(p => p.level === 'error' && p.code !== 'missing-variable').length,
    0
  );
  return (
    (agentErrors ? ` The check found ${agentErrors} error(s) in the steps: fix them (set_request_script, update_request, move_item) before delivering.` : '') +
    (check.missingVariables.length
      ? ` Variables to create in the app: ${check.missingVariables.join(', ')} — the user creates them; list them in the delivery and do NOT try to fix them.`
      : '') +
    (check.emptyVariables?.length
      ? ` Variables empty in "${envName ?? 'the environment'}": ${check.emptyVariables.join(', ')} — the user fills them in DevFlow; list them in the delivery and do NOT try to fix them (and do not ask for the values).`
      : '')
  );
}

const NO_ENV_CHECK_NOTE =
  'No environment selected: every variable that no step produces is reported as missing. Pass environment to check against it.';

const ENV_NOT_SAVED_NOTE =
  'No environment is selected in DevFlow, so variables set by scripts were used only inside this call and not saved. Pass environment to keep them.';

// Keys cujo valor mudou (ou que sumiram) entre dois mapas de env.
function changedKeys(before: Record<string, string>, after: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => before[key] !== after[key]);
}

// Grava no environment o que a execução mudou. Antes o MCP descartava o
// envAfter: o passo 1 rodado por run_request não alimentava o passo 2, e cada
// run_request de um passo de token abria o login de novo.
async function persistEnvironment(
  ctx: McpContext,
  env: Environment | undefined,
  before: Record<string, string>,
  after: Record<string, string>,
  requestName: string
): Promise<{ savedToEnvironment?: string[]; note?: string }> {
  const keys = changedKeys(before, after);
  if (keys.length === 0) return env ? { savedToEnvironment: [] } : {};
  if (!env) return { note: ENV_NOT_SAVED_NOTE };
  await ctx.applyEnvironmentChanges(env.id, before, after, requestName);
  return { savedToEnvironment: keys };
}

function failed(outcome: RunItemOutcome): boolean {
  return stepVerdict(outcome).verdict === 'failed';
}

// ── Execução ─────────────────────────────────────────────────────────────

/** Onde o "•••" aparece nos argumentos (ex.: "steps[0].bodyPatch.password"); "url" fica de fora. */
const MASK_RESTORED_KEYS = new Set(['url', 'body', 'preRequestScript', 'postResponseScript', 'code']);

function maskedArgPaths(value: unknown, path = ''): string[] {
  if (typeof value === 'string') return value.includes(MASKED_VALUE) ? [path || 'value'] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => maskedArgPaths(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, v]) =>
      // url, body, scripts e code: a escrita restaura o valor real (restoreMaskedQuery /
      // restoreMaskedText) e recusa o "•••" que sobrar.
      MASK_RESTORED_KEYS.has(key) ? [] : maskedArgPaths(v, path ? `${path}.${key}` : key)
    );
  }
  return [];
}

/** Todo campo "description" (string) dos argumentos, em qualquer nível (passos, updates). */
function descriptionsIn(value: unknown, depth = 0): string[] {
  if (depth > 5 || !value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(v => descriptionsIn(v, depth + 1));
  return Object.entries(value as Record<string, unknown>).flatMap(([key, v]) =>
    key === 'description' && typeof v === 'string' ? [v] : descriptionsIn(v, depth + 1)
  );
}

/**
 * Doc com segredo é recusada em TODA ferramenta que grava doc (antes só o
 * set_folder_docs, e só por padrão). Duas checagens: o padrão (Bearer, JWT,
 * password=…) e o valor de uma variável secreta do environment selecionado, mesmo em
 * texto corrido — que o agente pode ter copiado de algo colado ou de uma resposta.
 */
function assertDocsWithoutSecret(ctx: McpContext, text: string): void {
  if (scrubText(text) !== text) {
    throw new Error(
      'The docs contain what looks like a real secret (a Bearer token, a JWT, an api_key/password value). Write the {{variable}} name instead (e.g. Authorization: Bearer {{token}}). Nothing was changed.'
    );
  }
  const leaked = secretValueIn(ctx, text);
  if (leaked) {
    throw new Error(
      `The docs contain the value of the secret variable {{${leaked}}}. Write {{${leaked}}} instead of the value. Nothing was changed.`
    );
  }
}

/**
 * Variáveis secretas de TODOS os environments (nome + valor), pra achar o valor escrito
 * literal — o selecionado primeiro (mesmo valor em dois, vale o nome dele). Antes só o
 * selecionado: a senha do 5by5 numa request passava com o dev selecionado.
 */
function secretValues(ctx: McpContext): { key: string; value: string }[] {
  let active: Environment | undefined;
  try {
    active = resolveEnvironment(ctx);
  } catch {
    active = undefined;
  }
  const ordered = [...(active ? [active] : []), ...ctx.environments.filter(e => e !== active)];
  const seen = new Set<string>();
  const out: { key: string; value: string }[] = [];
  for (const env of ordered) {
    for (const v of env.values ?? []) {
      const value = String(v.value ?? '');
      if (v.enabled === false || !v.key || value.length < 6 || seen.has(value) || !isSecretVariable(v.key, v.value)) continue;
      seen.add(value);
      out.push({ key: v.key, value });
    }
  }
  return out;
}

/** O mesmo, exportado pro registro de chamadas (argumentos guardados com {{nome}}). */
export function maskSecretValues<T>(ctx: McpContext, value: T): T {
  return secretValuesToNames(ctx, value);
}

/** Nome da variável secreta cujo valor aparece no texto, ou undefined. */
function secretValueIn(ctx: McpContext, text: string): string | undefined {
  return secretValues(ctx).find(v => text.includes(v.value))?.key;
}

/**
 * Valor real de uma variável secreta que ficou escrito numa request (URL, body, script)
 * sai como {{nome}} em qualquer resposta — antes o get_request, list_requests,
 * search_requests e get_active_request o entregavam ao agente. De quebra, devolver o
 * texto lido no update_request grava a variável: é o conserto que o validate_flow pede.
 */
function secretValuesToNames<T>(ctx: McpContext, value: T): T {
  const secrets = secretValues(ctx).sort((a, b) => b.value.length - a.value.length);
  if (secrets.length === 0) return value;
  const swap = (text: string) => secrets.reduce((acc, s) => (acc.includes(s.value) ? acc.split(s.value).join(`{{${s.key}}}`) : acc), text);
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return swap(v);
    if (depth > 12 || v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(x => walk(x, depth + 1));
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x, depth + 1)]));
  };
  return walk(value, 0) as T;
}

/**
 * A request como o agente a vê. Primeiro o nome da variável, depois a máscara: na outra
 * ordem, a senha que é uma variável virava "•••" e o agente não sabia qual usar.
 */
function shownRequest(ctx: McpContext, request: CollectionItem['request']) {
  return redactRequestDetails(secretValuesToNames(ctx, request));
}

/** Todo texto dos argumentos, em qualquer nível. */
function stringsIn(value: unknown, depth = 0): string[] {
  if (depth > 6 || value == null) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(v => stringsIn(v, depth + 1));
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).flatMap(v => stringsIn(v, depth + 1));
  return [];
}

/**
 * O valor real de uma variável secreta em qualquer campo que vai ser gravado (URL,
 * headers, body, auth, scripts, docs). A collection sincroniza com o GitHub: antes,
 * uma senha copiada de algo colado ou de uma resposta ia pro repositório no push.
 */
function assertNoSecretValues(ctx: McpContext, args: unknown): void {
  for (const text of stringsIn(args)) {
    const leaked = secretValueIn(ctx, text);
    if (leaked) {
      throw new Error(
        `A field contains the value of the secret variable {{${leaked}}} — the collection is synced to GitHub. Write {{${leaked}}} instead of the value. Nothing was changed.`
      );
    }
  }
}

/**
 * tools/call de uma ferramenta que não existe: pela spec do MCP é erro de protocolo
 * (-32602, parâmetros inválidos), não resultado com isError. Antes vinha "Unknown tool"
 * como resultado. null = a ferramenta existe.
 */
export function unknownToolError(name: unknown): { code: number; message: string } | null {
  const wanted = typeof name === 'string' ? name : '';
  if (MCP_TOOLS.some(t => t.name === wanted)) return null;
  return { code: -32602, message: `Unknown tool "${wanted}". Available: ${MCP_TOOLS.map(t => t.name).join(', ')}.` };
}

/**
 * Ponto de entrada das ferramentas. A mensagem de um erro passa pelo mesmo
 * mascaramento das respostas: antes ia como veio — e algumas vêm de fora (o
 * error_description do provedor OAuth, erros do Rust no envio), podendo ecoar um
 * valor do environment (client secret, ?api_key=…).
 */
/**
 * Parâmetros sim/não mandados como texto viram booleanos, pelo schema de cada
 * ferramenta. O servidor não confere tipos, e cada ferramenta lia de um jeito: um
 * modelo mais fraco mandando "dryRun": "true" CRIAVA o fluxo em vez de simular;
 * "forceNew": "false" forçava login novo e "stopOnFailure": "false" parava na
 * falha (texto não vazio conta como verdadeiro); "isolated": "true" era ignorado.
 * Aceita true/false, "true"/"false" (qualquer caixa), 1/0 e "1"/"0"; outro texto
 * é recusado dizendo o que mandar.
 */
export function normalizeToolArgs(name: string, args: Record<string, any> | undefined): Record<string, any> {
  const source = args && typeof args === 'object' ? args : {};
  const schema = (MCP_TOOLS.find(t => t.name === name)?.inputSchema as any) ?? {};
  const properties: Record<string, any> = schema.properties ?? {};
  const required: string[] = schema.required ?? [];
  let out: Record<string, any> | null = null;
  const edit = () => (out = out ?? { ...source });

  // Nome de parâmetro que um modelo mais fraco escreve diferente: antes ia
  // ignorado em silêncio — list_requests {"folder_id": …} listava o workspace
  // inteiro, get_request {"request_id": …} dava 'Request "undefined" not found'.
  // snake_case → camelCase, "folder" → "folderId", e "id" → o id da ferramenta.
  const ids = Object.keys(properties).filter(p => /Id$/.test(p));
  const requiredIds = ids.filter(p => required.includes(p));
  const idTarget = requiredIds.length === 1 ? requiredIds[0] : requiredIds.length === 0 && ids.length === 1 ? ids[0] : undefined;
  for (const key of Object.keys(source)) {
    if (key in properties) continue;
    const camel = key.replace(/[_-]+([a-zA-Z0-9])/g, (_m, c: string) => c.toUpperCase());
    const target =
      camel in properties ? camel : `${camel}Id` in properties ? `${camel}Id` : key === 'id' && idTarget ? idTarget : undefined;
    if (!target || target in source) continue;
    const next = edit();
    next[target] = source[key];
    delete next[key];
  }

  // Id obrigatório faltando: diz qual (antes: 'Request "undefined" not found').
  const current: Record<string, any> = out ?? source;
  for (const key of requiredIds) {
    const value = current[key];
    if (value === undefined || value === null || String(value).trim() === '') {
      throw new Error(`${key} is required (an id from list_folders / list_requests / search_requests, or a path like "Folder / Request"). Example: {"${key}": "<id>"}.`);
    }
  }

  // Sim/não em texto: antes "dryRun": "true" CRIAVA o fluxo em vez de simular;
  // "forceNew": "false" forçava login novo e "stopOnFailure": "false" parava na
  // falha (texto não vazio conta como verdadeiro); "isolated": "true" era
  // ignorado. Aceita true/false, "true"/"false" (qualquer caixa), 1/0 e "1"/"0".
  for (const [key, prop] of Object.entries<any>(properties)) {
    if (prop?.type !== 'boolean' || !(key in current)) continue;
    const value = current[key];
    if (typeof value === 'boolean' || value === undefined || value === null) continue;
    const text = String(value).trim().toLowerCase();
    const parsed = text === 'true' || text === '1' ? true : text === 'false' || text === '0' || text === '' ? false : undefined;
    if (parsed === undefined) {
      throw new Error(`${key} must be true or false (got ${JSON.stringify(value)}). Example: {"${key}": true}.`);
    }
    edit()[key] = parsed;
  }
  return out ?? source;
}

/** Parâmetros que não são desta ferramenta (depois de normalizeToolArgs): vão no resultado como ignorados. */
export function ignoredParameters(name: string, args: Record<string, any>): string[] {
  const properties = (MCP_TOOLS.find(t => t.name === name)?.inputSchema as any)?.properties;
  if (!properties) return [];
  return Object.keys(args).filter(key => !(key in properties));
}

/** A espera entre passos: o cancelamento do cliente a encerra na hora. */
function abortableWait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}

export async function executeMcpTool(name: string, rawArgs: Record<string, any>, ctx: McpContext): Promise<unknown> {
  try {
    const args = normalizeToolArgs(name, rawArgs);
    const result = secretValuesToNames(ctx, await runTool(name, args, ctx));
    // Parâmetro que a ferramenta não conhece: diz que foi ignorado (antes, nada).
    const ignored = ignoredParameters(name, args);
    if (ignored.length > 0 && result && typeof result === 'object' && !Array.isArray(result)) {
      const valid = Object.keys((MCP_TOOLS.find(t => t.name === name)?.inputSchema as any)?.properties ?? {});
      return { ignoredParameters: ignored, ignoredNote: `Not parameters of ${name}, so they were ignored. Valid: ${valid.join(', ')}.`, ...result };
    }
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    let safe = message;
    try {
      // Padrões + environment selecionado, e o valor de qualquer outro environment como {{nome}}.
      safe = secretValuesToNames(ctx, freeTextRedactor(ctx)(message));
    } catch {
      // Sem environment resolvível: fica a mensagem (os padrões já passam no scrub da resposta).
    }
    // Modo enxuto: erro que manda usar uma ferramenta fora da lista (ex. "Use
    // get_example …") diz que ela existe e pode ser chamada pelo nome.
    if (ctx.mcp?.lean) safe = noteHiddenTools(safe, MCP_TOOLS.map(t => t.name).filter(n => !LEAN_TOOL_NAMES.includes(n)));
    if (safe === message) throw e;
    throw new Error(safe);
  }
}

async function runTool(
  name: string,
  args: Record<string, any>,
  ctx: McpContext
): Promise<unknown> {
  // "•••" (a máscara das leituras) em qualquer argumento de uma ferramenta que
  // escreve na árvore: recusado num ponto só. Antes a trava ficava no
  // update_request e no create_request, e o set_request_script e o bodyPatch
  // das suítes gravavam o valor mascarado no lugar do real. A URL fica de
  // fora daqui: lá o parâmetro mascarado volta pro valor que já estava (ver
  // restoreMaskedQuery), e o que sobrar é recusado na própria escrita.
  if (TREE_WRITE_TOOLS.has(name)) {
    const masked = maskedArgPaths(args);
    if (masked.length > 0) assertNoMaskedValues(Object.fromEntries(masked.map(path => [path, MASKED_VALUE])));
    // Documentação (description de pasta, request, passo) vai pro GitHub no push.
    for (const text of descriptionsIn(args)) assertDocsWithoutSecret(ctx, text);
    assertNoSecretValues(ctx, args);
  }
  switch (name) {
    case 'list_requests': {
      const found: { item: CollectionItem; path: FolderRef[] }[] = [];
      walkWithPath(ctx.collections, [], found);

      // Filtra pelo caminho em vez de caminhar só a pasta: assim o folderPath
      // devolvido continua completo desde a raiz.
      const folder = args?.folderId ? resolveFolder(ctx, String(args.folderId)) : null;
      const inFolder = folder ? found.filter(({ path }) => path.some(f => f.id === folder.id)) : found;

      const search = String(args?.search ?? '').trim().toLowerCase();
      const filtered = search
        ? inFolder.filter(
            ({ item }) =>
              item.name.toLowerCase().includes(search) ||
              (item.request?.url ?? '').toLowerCase().includes(search)
          )
        : inFolder;

      // Em páginas: a workspace inteira (400 requests ≈ 130 KB) ia numa
      // resposta só pro modelo. Com folderId o teto é maior — um flow inteiro
      // costuma caber, e a ordem dele importa.
      const limit = Math.max(1, Math.min(500, Math.floor(Number(args?.limit)) || (folder ? 300 : 100)));
      const offset = Math.max(0, Math.floor(Number(args?.offset)) || 0);
      const page = filtered.slice(offset, offset + limit);
      return {
        workspace: ctx.workspace,
        activeEnvironment: ctx.activeEnvironmentName ?? null,
        total: filtered.length,
        ...(offset > 0 || page.length < filtered.length
          ? {
              offset,
              returned: page.length,
              ...(offset + page.length < filtered.length
                ? { note: `Showing ${offset + 1}–${offset + page.length} of ${filtered.length}. Narrow it with folderId or search, or pass offset: ${offset + page.length} for the next page.` }
                : {}),
            }
          : {}),
        requests: page.map(({ item, path }) => ({
          id: item.id,
          name: item.name,
          method: item.protocol === 'grpc' ? 'gRPC' : item.method ?? 'GET',
          // Segredo literal na URL (?api_key=…) vira •••: a lista não volta pra
          // request (quem edita usa o get_request, que mostra o texto inteiro).
          url: item.protocol === 'grpc' ? `${item.grpc?.target ?? ''} ${item.grpc?.method ?? ''}`.trim() : scrubText(item.request?.url ?? ''),
          // gRPC: run_request/run_collection ainda não executam (só a aba do app).
          protocol: item.protocol ?? 'http',
          folderPath: path.map(f => f.name).join(' / '),
          // Id da pasta imediata — é o que run_collection espera.
          folderId: path.length > 0 ? path[path.length - 1].id : null,
          hasPreRequestScript: !!item.request?.scripts?.preRequest?.trim(),
          hasPostResponseScript: !!item.request?.scripts?.postResponse?.trim(),
          // Saved Examples dessa request (ver list_examples / get_example).
          exampleCount: examplesOf(item).length,
        })),
      };
    }

    case 'list_folders': {
      const folders: { id: string; name: string; path: string; requestCount: number; description?: string }[] = [];
      collectFolders(ctx.collections, [], folders);

      const search = String(args?.search ?? '').trim().toLowerCase();
      const filtered = search
        ? folders.filter(f => f.path.toLowerCase().includes(search))
        : folders;

      // Página e documentação curta: antes vinham TODAS as pastas, cada uma com a
      // documentação inteira — num workspace grande, uma chamada enchia o contexto
      // de um modelo menor. A documentação completa: set_folder_docs / o app.
      const limit = Math.max(1, Math.min(500, Math.floor(Number(args?.limit)) || defaultFolderLimit(ctx.mcp?.lean)));
      const offset = Math.max(0, Math.floor(Number(args?.offset)) || 0);
      const page = filtered.slice(offset, offset + limit).map(folder =>
        folder.description && folder.description.length > FOLDER_DOC_PREVIEW
          ? { ...folder, description: `${folder.description.slice(0, FOLDER_DOC_PREVIEW)}…` }
          : folder
      );
      return {
        workspace: ctx.workspace,
        total: filtered.length,
        folders: page,
        ...(offset + page.length < filtered.length
          ? { note: `Showing ${offset + 1}–${offset + page.length} of ${filtered.length}. Narrow it with search, or pass offset: ${offset + page.length} for the next page.` }
          : {}),
      };
    }

    case 'get_request': {
      const item = lookupRequest(ctx, args.requestId);
      if (!item) throw new Error(`Request "${args.requestId}" not found.`);
      // Id de pasta ou de exemplo: antes voltava "request: null" sem explicar.
      if (item.type === 'folder') {
        throw new Error(`"${item.name}" is a folder, not a request. Use list_requests with {"folderId": "${item.id}"} to see its requests.`);
      }
      if (item.type === 'example') {
        throw new Error(`"${item.name}" is a Saved Example, not a request. Use get_example with {"exampleId": "${item.id}"}.`);
      }
      return {
        id: item.id,
        name: item.name,
        method: item.method ?? 'GET',
        ...tokenStepHint(item),
        // Docs (aba Docs): o que a request faz, em Markdown — vazio = sem documentação.
        description: item.description ?? '',
        request: shownRequest(ctx, item.request),
        examples: examplesOf(item).map(ex => ({
          id: ex.id,
          name: ex.name,
          statusCode: ex.example?.code ?? null,
        })),
      };
    }

    case 'list_examples': {
      const found: { item: CollectionItem; path: FolderRef[] }[] = [];
      walkWithPath(ctx.collections, [], found);

      const requestId = args?.requestId ? String(args.requestId) : null;
      if (requestId && !found.some(({ item }) => item.id === requestId)) {
        throw new Error(`Request "${requestId}" not found. Call list_requests to get its id.`);
      }

      const search = String(args?.search ?? '').trim().toLowerCase();
      const examples = found
        .filter(({ item }) => !requestId || item.id === requestId)
        .flatMap(({ item, path }) =>
          examplesOf(item).map(ex => ({
            id: ex.id,
            name: ex.name,
            statusCode: ex.example?.code ?? null,
            status: ex.example?.status ?? null,
            requestId: item.id,
            requestName: item.name,
            method: ex.method ?? item.method ?? 'GET',
            folderPath: path.map(f => f.name).join(' / '),
          }))
        )
        .filter(
          ex => !search || ex.name.toLowerCase().includes(search) || ex.requestName.toLowerCase().includes(search)
        );

      return { workspace: ctx.workspace, examples };
    }

    case 'get_example': {
      const item = findNodeById(ctx.collections, String(args.exampleId));
      if (!item || item.type !== 'example') {
        throw new Error(`Example "${args.exampleId}" not found. Call list_examples to get its id.`);
      }
      const example = item.example;
      return {
        id: item.id,
        name: item.name,
        method: item.method ?? 'GET',
        request: shownRequest(ctx, item.request),
        response: {
          statusCode: example?.code ?? null,
          status: example?.status ?? null,
          // Set-Cookie e afins: mesma regra dos headers da request.
          headers: redactHeaders((example?.headers ?? []).filter(h => h.enabled !== false)) ?? [],
          language: example?.previewLanguage ?? 'json',
          // O body também, como no get_response: um exemplo de login guarda o
          // access_token. A estrutura do JSON fica — dá pra escrever asserção.
          ...truncate(freeTextRedactor(ctx)(example?.body ?? ''), args.maxBytes),
        },
      };
    }

    case 'list_environments': {
      return {
        activeEnvironment: ctx.activeEnvironmentName ?? null,
        environments: ctx.environments.map(env => ({
          name: env.name,
          // Só os nomes: entregar valores aqui vazaria tokens pro modelo.
          variables: env.values.filter(v => v.enabled).map(v => v.key),
        })),
      };
    }

    case 'get_script_api': {
      return { language: 'typescript', declarations: PM_API_TYPES };
    }

    case 'search_requests': {
      const query = String(args?.query ?? '').trim();
      if (!query) throw new Error('query is required.');
      const needle = query.toLowerCase();
      const wanted = new Set<string>(
        Array.isArray(args?.fields) && args.fields.length > 0
          ? args.fields.map((f: unknown) => String(f))
          : ['body', 'url', 'headers', 'params', 'scripts', 'name']
      );
      const includeExamples = args?.includeExamples !== false;
      const maxResults = Math.max(1, Math.min(200, Number(args?.maxResults) || 30));

      const found: { item: CollectionItem; path: FolderRef[] }[] = [];
      walkWithPath(ctx.collections, [], found);
      const folder = args?.folderId ? resolveFolder(ctx, String(args.folderId)) : null;
      const scope = folder ? found.filter(({ path }) => path.some(f => f.id === folder.id)) : found;

      const matches: Record<string, unknown>[] = [];
      let totalMatches = 0;

      const searchItem = (item: CollectionItem, path: FolderRef[], exampleOf?: CollectionItem) => {
        for (const { field, text } of searchableTexts(item, wanted)) {
          const lower = text.toLowerCase();
          let from = 0;
          let index = lower.indexOf(needle, from);
          // Várias ocorrências no mesmo campo: só a primeira vira resultado,
          // mas todas contam no total.
          let first = true;
          while (index !== -1) {
            totalMatches++;
            if (first && matches.length < maxResults) {
              matches.push({
                id: item.id,
                name: item.name,
                type: exampleOf ? 'example' : 'request',
                ...(exampleOf ? { requestId: exampleOf.id, requestName: exampleOf.name } : {}),
                method: item.protocol === 'grpc' ? 'gRPC' : item.method ?? 'GET',
                folderPath: path.map(f => f.name).join(' / '),
                field,
                // Segredo literal no body, na URL ou num script (um
                // "password": "…", um ?api_key=…) vira •••. Só no trecho: ele
                // não volta pra request (o get_request mostra o texto inteiro,
                // e o update_request o regravaria mascarado).
                snippet: scrubText(snippetAround(text, index, needle.length)),
              });
            }
            first = false;
            from = index + needle.length;
            index = lower.indexOf(needle, from);
          }
        }
      };

      for (const { item, path } of scope) {
        searchItem(item, path);
        if (includeExamples) {
          for (const example of examplesOf(item)) searchItem(example, path, item);
        }
      }

      return {
        query,
        totalMatches,
        returned: matches.length,
        ...(totalMatches > matches.length
          ? { note: `Showing the first ${matches.length} of ${totalMatches} matches. Narrow it with folderId or fields, or raise maxResults.` }
          : {}),
        matches,
      };
    }

    case 'set_folder_docs': {
      const folder = resolveTargetFolder(ctx, String(args?.folderId ?? ''));
      if (typeof args?.description !== 'string') throw new Error('description is required (the whole Markdown text; "" removes the docs).');
      const text = args.description.trim();
      // A doc vai pro GitHub no push e pra quem lê a pasta: segredo literal
      // (Bearer de verdade, JWT, ?api_key=…, "password": "…") é recusado.
      if (scrubText(text) !== text) {
        throw new Error(
          'The docs contain what looks like a real secret (a Bearer token, a JWT, an api_key/password value). Write the {{variable}} name instead (e.g. Authorization: Bearer {{token}}). Nothing was changed.'
        );
      }
      const previous = folder.description?.trim() ?? '';
      if (previous === text) return { ok: true, unchanged: true, folderId: folder.id, name: folder.name, note: 'The folder already had these docs.' };
      const next: CollectionItem = { ...folder };
      if (text) next.description = text;
      else delete next.description;
      await ctx.updateCollectionItem(folder.id, next);
      return {
        ok: true,
        folderId: folder.id,
        name: folder.name,
        docs: text ? 'updated' : 'removed',
        note: 'Saved locally. Push to GitHub is still a manual action in the app.',
      };
    }

    case 'rename_item': {
      const item = lookupItem(ctx, args?.itemId);
      if (!item) throw new Error(`Item "${args?.itemId}" not found. Use list_folders, list_requests or list_examples to get its id.`);
      const name = String(args?.name ?? '').trim();
      if (!name) throw new Error('name cannot be empty.');
      const previous = item.name;
      if (previous === name) return { ok: true, unchanged: true, id: item.id, name, note: 'The item already had this name.' };

      const duplicateWarning = renameCheck(ctx, item, name);
      const callers = jumpsTo(ctx, item, previous);
      await ctx.renameCollectionItem(item.id, name);
      return {
        ok: true,
        id: item.id,
        type: item.type,
        previousName: previous,
        name,
        ...joinWarnings(jumpWarning(callers, previous, name).warning, duplicateWarning),
        note: 'Saved locally. Push to GitHub is still a manual action in the app.',
      };
    }

    case 'get_oauth2_token': {
      const item = lookupRequest(ctx, args?.requestId);
      if (!item?.request) throw new Error(`Request "${args?.requestId}" not found.`);
      if (item.request.auth?.type !== 'oauth2') {
        throw new Error(`"${item.name}" does not use OAuth 2.0 authorization (it uses "${item.request.auth?.type ?? 'none'}").`);
      }

      const env = resolveEnvironment(ctx, args?.environment);
      guardProduction(ctx, env, args ?? {});
      if (!env) {
        throw new Error(
          args?.environment
            ? `Environment "${args.environment}" not found.`
            : 'No environment is selected in DevFlow. Pass environment or ask the user to select one.'
        );
      }
      const envMap = envMapOf(env);
      const resolve = (text: string) => replaceWithEnv(text, envMap);

      const { config, accessTokenField, missing } = readOAuth2Config(item.request.auth, resolve);
      if (missing.length > 0) {
        throw new Error(`"${item.name}" is missing OAuth 2.0 settings: ${missing.join(', ')}.`);
      }

      // O token precisa ir pra uma VARIÁVEL: gravado no campo da request ele
      // iria pra collection e, no push, pro GitHub.
      const variable = accessTokenField.match(/^\{\{\s*([\w.-]+)\s*\}\}$/)?.[1];
      if (!variable) {
        throw new Error(
          `The Access Token field of "${item.name}" is not a variable. Ask the user to set it to {{variableName}} in the Authorization tab, so the token is stored in the environment and not in the collection.`
        );
      }

      const minValidity = Math.max(0, Number(args?.minValiditySeconds ?? 300));
      const current = envMap[variable];
      if (current && !args?.forceNew) {
        const info = describeToken(current);
        if ((info.expiresInSeconds ?? 0) > minValidity) {
          return { status: 'reused', variable, environment: env.name, ...tokenInfoForAgent(info) };
        }
      }

      // O login manda o client secret pra estes dois endereços.
      if (ctx.guard) {
        await confirmRun(ctx, env, item.name);
        if (config.authUrl) await ctx.guard.approveUrl(config.authUrl, item.name);
        await ctx.guard.approveUrl(config.accessTokenUrl, item.name);
      }

      // Login interativo: se a janela pedir algo, quem completa é o usuário.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OAUTH_SIGN_IN_TIMEOUT_MS);
      // Cancelado pelo cliente (Esc): aborta o login na hora. Antes só o limite de tempo
      // abortava, e a janela da Microsoft ficava esperando com o agente já fora.
      const cancel = () => controller.abort();
      if (ctx.signal?.aborted) controller.abort();
      ctx.signal?.addEventListener('abort', cancel, { once: true });
      let token: string;
      try {
        token = await requestOAuth2AccessToken(config, controller.signal);
      } catch (e) {
        if (ctx.signal?.aborted) throw new Error('Cancelled by the client: the sign-in was stopped and nothing was stored.');
        if (controller.signal.aborted) {
          throw new Error(
            `Sign-in was not completed within ${OAUTH_SIGN_IN_TIMEOUT_MS / 1000}s. Ask the user to finish the Microsoft login window in DevFlow and call get_oauth2_token again.`
          );
        }
        throw e;
      } finally {
        clearTimeout(timer);
        ctx.signal?.removeEventListener('abort', cancel);
      }

      await ctx.setEnvironmentVariable(env.name, variable, token);
      return {
        status: 'renewed',
        variable,
        environment: env.name,
        ...tokenInfoForAgent(describeToken(token)),
        note: `Stored in {{${variable}}} (${env.name}). The token value is not shown on purpose.`,
      };
    }

    case 'get_active_request': {
      const tab = findTab(ctx);
      if (!tab) return { open: false, note: 'No request tab is open right now.' };
      return {
        open: true,
        id: tab.id,
        name: tab.name,
        method: tab.method,
        // Com a máscara das outras leituras: a aba também guarda ?api_key= e segredo em script.
        url: scrubText(tab.urlInput ?? ''),
        bodyType: tab.bodyType,
        hasResponse: !!tab.response,
        responseStatus: tab.response?.status ?? null,
        hasUnsavedChanges: !!tab.isDirty,
        scripts: tab.scripts
          ? { ...tab.scripts, preRequest: scrubText(tab.scripts.preRequest ?? ''), postResponse: scrubText(tab.scripts.postResponse ?? '') }
          : null,
      };
    }

    case 'get_response': {
      const tab = findTab(ctx, args.requestId ? String(args.requestId) : undefined);
      // As duas mensagens apontam pro get_last_run: uma request executada pelo
      // Collection Runner não abre aba, então "sem resposta" aqui quase nunca
      // significa que ela nunca rodou.
      if (!tab) {
        throw new Error(
          'No request tab is open right now. If the request was executed by the Collection Runner, call get_last_run — the result is stored there.'
        );
      }
      if (!tab.response) {
        throw new Error(
          `"${tab.name}" has no response in this tab. Check get_last_run first (the Collection Runner may have run it); only then run it with run_request.`
        );
      }

      // Sem segredo, como o run_request: a resposta de um login traz o
      // access_token no body e o cookie de sessão nos headers.
      const redact = freeTextRedactor(ctx);
      const text = redact(responseBodyText(tab.response));
      return {
        request: tab.name,
        status: tab.response.status,
        responseTimeMs: tab.responseTime ?? null,
        headers: redactResponseHeaders(tab.response.headers, redact),
        testResults: (tab.testResults ?? []).map(t => ({ ...t, message: t.message != null ? redact(t.message) : t.message })),
        ...truncate(text, args.maxBytes),
      };
    }

    case 'run_request': {
      const item = lookupRequest(ctx, args.requestId);
      if (!item) throw new Error(`Request "${args.requestId}" not found.`);

      // Passo de token não é recusado aqui: o runCollectionRequest abaixo o
      // reconhece e executa o fluxo OAuth2. Recusar seria incoerente com o
      // run_collection, que roda a mesma request dentro do fluxo sem reclamar.
      // Quem quiser detalhe (validade, audience, escopos) usa
      // get_oauth2_token; aqui o resultado é só "deu certo".

      const env = resolveEnvironment(ctx, args.environment);
      if (args.environment && !env) {
        throw new Error(`Environment "${args.environment}" not found.`);
      }

      guardProduction(ctx, env, args);
      guardRerun(ctx, args, 'run_request');
      await confirmRun(ctx, env, item.name);
      const envBefore = envMapOf(env);
      const outcome = await sendCancellable(ctx, item, envBefore);
      const saved = await persistEnvironment(ctx, env, envBefore, outcome.envAfter, item.name);
      const redact = redactorFor(envBefore, [outcome]);
      const summary = summarizeOutcome(item.name, outcome, redact);

      // O snippet de 2000 chars do Runner serve pra UI; aqui o agente
      // precisa do corpo inteiro pra escrever assertion contra o shape real.
      const { bodySnippet, ...rest } = summary;
      return {
        environment: env?.name ?? null,
        ...saved,
        ...rest,
        ...truncate(
          outcome.fullResponseBody !== undefined ? redact(outcome.fullResponseBody) : bodySnippet ?? '',
          // Modo enxuto: 4.000 por padrão (antes 100 mil também ali — uma resposta
          // grande enchia o contexto de um modelo menor).
          args.maxBodyBytes ?? (ctx.mcp?.lean ? LEAN_BODY_CHARS : undefined),
          RUN_REQUEST_TRUNCATED
        ),
      };
    }

    case 'run_collection': {
      // Aceita id ou caminho: o agente normalmente tem em mãos o folderPath
      // que veio do list_requests, não o id.
      const folder = resolveFolder(ctx, String(args.folderId ?? ''));

      const allRequests = flattenRequests(folder.item ?? []);
      if (allRequests.length === 0) {
        throw new Error(`Folder "${folder.name}" has no requests.`);
      }
      // Só um trecho (startAt / stopAfter): reexecutar o passo que falhou sem
      // rodar o flow inteiro de novo (e criar outra reserva/cotação).
      const fromIndex = Math.max(0, stepIndex(allRequests, args.startAt, 'startAt'));
      const lastIndex = args.stopAfter !== undefined ? stepIndex(allRequests, args.stopAfter, 'stopAfter') : allRequests.length - 1;
      if (lastIndex < fromIndex) throw new Error('stopAfter comes before startAt.');
      let requests = allRequests.slice(fromIndex, lastIndex + 1);

      const env = resolveEnvironment(ctx, args.environment);
      if (args.environment && !env) {
        throw new Error(`Environment "${args.environment}" not found.`);
      }
      const reference = args.compareWithLastRun === true ? await compareReference(folder, env, args) : undefined;
      if (reference) {
        // Os MESMOS passos: nem o que a pessoa desmarcou no Runner, nem o que o
        // primeiro não chegou a rodar (stopAfter, parada numa falha) — senão o
        // segundo criaria dados que o primeiro não criou.
        const inReference = new Set(reference.entries.filter(e => e.outcome).map(e => e.itemId));
        requests = requests.filter(r => inReference.has(r.id));
        if (requests.length === 0) throw new Error(`compareWithLastRun: none of the steps of the last run are still in "${folder.name}". Run the folder again before comparing.`);
      }
      guardProduction(ctx, env, args);
      guardRerun(ctx, args, 'run_collection');
      await confirmRun(ctx, env, folder.name);

      // Uma pergunta só, antes do primeiro passo: não para o flow no meio.
      await ctx.guard?.approveScripts(allRequests);

      // O env vai sendo repassado entre as etapas — é o que permite a
      // request 1 gravar um token e a request 2 já usar {{token}}.
      const envBefore = envMapOf(env);
      let envMap = envBefore;
      const outcomes: { name: string; id: string; outcome: RunItemOutcome }[] = [];

      const savedKeys = new Set<string>();
      // Mesmas opções do Runner da tela, salvo quando o agente diz outra coisa.
      const retries = Math.min(
        MAX_RETRIES,
        Math.max(0, Math.floor(Number(args.retries ?? loadRunnerOptions().retries)) || 0)
      );
      const alwaysRunIds: Set<string> = Array.isArray(args.alwaysRun)
        ? new Set((args.alwaysRun as unknown[]).map(ref => allRequests[stepIndex(allRequests, ref, 'alwaysRun')].id))
        : loadAlwaysRun();
      // Isolated, como na tela: o que os scripts gravam vale só neste run
      // (antes o agente gravava no environment mesmo com a opção ligada).
      // Comparando, sempre isolado e com cookies próprios, como o "Run again in…".
      const isolated = reference ? true : typeof args.isolated === 'boolean' ? args.isolated : loadRunnerOptions().isolated;
      // Isolado sem comparar: parte dos cookies do app, sem gravar neles.
      const cookies = isolated ? { cookieJar: crypto.randomUUID(), cookieJarFromApp: !reference } : {};
      const stopAll = !!args.stopOnFailure && loadRunnerOptions().stopAllOnFailure;
      const cleanupOutcomes: { name: string; outcome: RunItemOutcome }[] = [];
      // Mesmas regras do laço da tela (runFlowRules): com vários flows
      // (subpastas), cada um é independente — o setNextRequest salta dentro
      // do flow, e o stopOnFailure para só ele, rodando só a limpeza DELE.
      // Antes o setNextRequest era ignorado, e a falha num flow rodava a
      // limpeza dos flows que nem tinham começado.
      const flowGroups = flowGroupsOf(folder);
      const flowOf = (r: CollectionItem) => flowGroups.get(r.id)?.id ?? '';
      const multiFlow = new Set(requests.map(flowOf)).size > 1;
      // Um passo solto na raiz (o Token antes dos cenários) é do run inteiro.
      const sameUnit = makeSameUnit<CollectionItem>(flowOf, multiFlow);
      const isCleanupOf = (x: CollectionItem, of: CollectionItem) => alwaysRunIds.has(x.id) && cleanupBelongs(flowOf, multiFlow, x, of);
      const ranIds = new Set<string>();
      const jumpedIds = new Set<string>();
      let stopped: string | undefined;
      let jumps = 0;
      // A espera depois de um passo, marcada no Runner da tela ("3 s depois do
      // Checkout"): sem ela o flow passava na tela e falhava rodando aqui.
      const stepDelays = loadStepDelays();
      const runStartedAt = new Date().toISOString();
      // Na ordem em que aconteceu (com limpeza e saltos): vira o run guardado.
      const executed: { item: CollectionItem; outcome: RunItemOutcome; cleanup?: boolean; startedAt: string; finishedAt: string }[] = [];
      const runStep = async (req: CollectionItem, cleanup = false) => {
        const startedAt = new Date().toISOString();
        const outcome = await runWithRetry(() => sendCancellable(ctx, req, envMap, cookies), retries, { shouldStop: () => !!ctx.signal?.aborted, retryPut: loadRunnerOptions().retryPut });
        executed.push({ item: req, outcome, cleanup, startedAt, finishedAt: new Date().toISOString() });
        // Passo a passo, como o Runner: se o fluxo parar no meio, o que os
        // passos anteriores gravaram (o token, um id) já está no environment.
        if (!isolated) {
          const saved = await persistEnvironment(ctx, env, envMap, outcome.envAfter, req.name);
          saved.savedToEnvironment?.forEach(key => savedKeys.add(key));
        } else if (isTokenStep(req.request) && outcome.status === 'success') {
          // Isolado, como na tela: só o token de um passo de token vai pro
          // environment — senão cada run isolado faria login de novo.
          const tokenKeys = (outcome.variablesSet ?? []).filter(v => !v.removed).map(v => v.key);
          if (tokenKeys.length) {
            const pick = (map: Record<string, string>) =>
              Object.fromEntries(tokenKeys.filter(k => k in map).map(k => [k, map[k]]));
            const saved = await persistEnvironment(ctx, env, pick(envMap), pick(outcome.envAfter), req.name);
            saved.savedToEnvironment?.forEach(key => savedKeys.add(key));
          }
        }
        envMap = outcome.envAfter;
        ranIds.add(req.id);
        return outcome;
      };
      const cancelledByClient = 'Cancelled by the client (notifications/cancelled) — the next steps did not run, cleanup steps included.';
      const runCleanup = async (req: CollectionItem) => {
        // Cancelado: nem a limpeza sai, como no Stop da tela.
        if (ctx.signal?.aborted) {
          stopped = cancelledByClient;
          return;
        }
        cleanupOutcomes.push({ name: req.name, outcome: await runStep(req, true) });
      };
      for (let index = 0; index < requests.length; index++) {
        // O cliente cancelou (notifications/cancelled): não começa o próximo passo.
        if (ctx.signal?.aborted) {
          stopped = cancelledByClient;
          break;
        }
        const req = requests[index];
        ctx.reportProgress?.(index, requests.length, `step ${index + 1}/${requests.length}: ${req.name}`);
        const outcome = await runStep(req);
        outcomes.push({ name: req.name, id: req.id, outcome });
        ctx.reportProgress?.(
          index + 1,
          requests.length,
          `step ${index + 1}/${requests.length}: ${req.name} → ${outcome.httpStatus ?? outcome.status}${failed(outcome) ? ' (failed)' : ''}`
        );
        // pm.execution.setNextRequest("nome") / (null), como na tela: um salto
        // que não dá pra cumprir é falha do passo, e para o flow dele.
        const next = outcome.nextRequest;
        let target = -1;
        let jumpError: string | undefined;
        if (next !== undefined && !(args.stopOnFailure && failed(outcome))) {
          target = nextRequestTarget(requests, index, next, sameUnit, r => r.name);
          if (++jumps > MAX_NEXT_REQUEST_JUMPS) jumpError = jumpLoopError;
          else if (target === -1) jumpError = jumpTargetError(next);
        }
        if (jumpError) {
          const failedOutcome = withJumpError(outcome, jumpError);
          outcomes[outcomes.length - 1].outcome = failedOutcome;
          executed[executed.length - 1].outcome = failedOutcome;
        }
        if (jumpError || (args.stopOnFailure && failed(outcome))) {
          // Limpeza: os passos "Always run" que faltam neste flow rodam mesmo assim.
          const end = endOfUnit(requests, index, sameUnit);
          for (const later of requests.slice(index + 1, end)) {
            if (isCleanupOf(later, req)) await runCleanup(later);
          }
          // Só um flow para; a falha de um passo da raiz para o run.
          if (!stopAll && multiFlow && flowOf(req) !== '' && end < requests.length) {
            index = end - 1;
            continue;
          }
          if (jumpError) stopped ??= jumpError;
          break;
        }
        if (next !== undefined) {
          // O (null) encerra o flow como uma parada: a limpeza roda.
          for (const over of requests.slice(index + 1, target)) {
            if (next === null && isCleanupOf(over, req)) await runCleanup(over);
            else {
              jumpedIds.add(over.id);
              const at = new Date().toISOString();
              executed.push({
                item: over,
                outcome: {
                  itemId: over.id, status: 'success', responseTime: 0, tests: [], envAfter: envMap, logs: [], variablesSet: [],
                  skipped: true, skipReason: 'setNextRequest',
                },
                startedAt: at,
                finishedAt: at,
              });
            }
          }
          index = target - 1;
        }
        const wait = stepDelays[req.id] ?? 0;
        if (wait > 0 && index + 1 < requests.length) await abortableWait(wait, ctx.signal);
      }

      // O run vira o "último run" da pasta, como um run da tela. Antes nada
      // era gravado: o get_last_run e o explain_failure — que mandam rodar
      // com run_collection quando não acham run — continuavam sem run (e o
      // agente rodava de novo, criando dado de novo) ou mostravam um run
      // ANTIGO da tela como se fosse este. Todos os passos da pasta entram:
      // os de fora do startAt/stopAfter, e os que não chegaram a rodar,
      // como pendentes — as posições continuam as da pasta.
      let comparison: ReturnType<typeof describeComparison> | undefined;
      {
        const uses = new Map<string, number>();
        const entryOf = (item: CollectionItem, done?: (typeof executed)[number]): RunEntry => {
          const n = (uses.get(item.id) ?? 0) + 1;
          uses.set(item.id, n);
          return {
            id: n === 1 ? `${item.id}-1` : `${item.id}-1-${n}`,
            itemId: item.id,
            iteration: 1,
            name: item.name,
            method: item.method,
            state: done ? done.outcome.status : 'pending',
            ...(done ? { outcome: done.outcome, startedAt: done.startedAt, finishedAt: done.finishedAt, environmentId: env?.id ?? null, ...(done.cleanup ? { cleanup: true } : {}) } : {}),
          };
        };
        // Na ordem do envio (um setNextRequest que volta — polling — repete
        // passos), com cada passo que NÃO rodou no seu lugar da pasta: antes
        // do primeiro passo enviado que vem depois dele. Sem isto a limpeza
        // que rodou depois de uma falha ficava antes dos pendentes, e o "Run
        // from here" do run reaberto cancelava a reserva antes do passo que
        // ainda a usava.
        const position = new Map(allRequests.map((r, i) => [r.id, i]));
        const ranIdsAll = new Set(executed.map(x => x.item.id));
        const pending = allRequests.filter(r => !ranIdsAll.has(r.id));
        const entries: RunEntry[] = [];
        for (const x of executed) {
          const at = position.get(x.item.id) ?? 0;
          while (pending.length > 0 && position.get(pending[0].id)! < at) entries.push(entryOf(pending.shift()!));
          entries.push(entryOf(x.item, x));
        }
        entries.push(...pending.map(item => entryOf(item)));
        const thisRun: StoredRun = {
          collectionId: folder.id,
          collectionName: folder.name,
          startedAt: runStartedAt,
          finishedAt: new Date().toISOString(),
          environmentName: env?.name,
          environmentId: env?.id ?? null,
          isolated,
          entries,
        };
        await saveLastRun(thisRun);
        if (reference) {
          // Fica também na aba Compare do Runner e no get_last_run.
          await saveCompareBase(folder.id, reference, thisRun.finishedAt);
          comparison = describeComparison(reference, thisRun, ctx.mcp?.lean);
        }
      }

      // De onde refazer, já no resultado (antes só com outra chamada, o
      // explain_failure). Sem Isolated o environment tem o que o run gravou:
      // refazer do passo que falhou funciona. Isolated, não — o passo leria
      // valores de outro run; aí começa no passo que produz o que ele usa.
      let nextStep: string | undefined;
      {
        const failedAt = executed.findIndex(x => !x.cleanup && !x.outcome.skipped && failed(x.outcome));
        if (failedAt >= 0) {
          const failedItem = executed[failedAt].item;
          const positionOf = (item: CollectionItem) => allRequests.findIndex(r => r.id === item.id) + 1;
          let restart = failedItem;
          if (isolated) {
            const needs = new Set([...consumedVariables(failedItem), ...scriptReadVariables(failedItem)]);
            for (let i = 0; i < failedAt; i++) {
              if ((executed[i].outcome.variablesSet ?? []).some(v => needs.has(v.key))) {
                restart = executed[i].item;
                break;
              }
            }
          }
          // Environment pedido e diferente do selecionado: o refazer leva o mesmo (sem ele, o
          // run_collection usaria o selecionado).
          const sel = resolveEnvironment(ctx);
          const envArg = env && args.environment && env.name !== sel?.name ? `, "environment": ${JSON.stringify(env.name)}` : '';
          nextStep =
            restart === failedItem
              ? `Fix the cause (explain_failure has the request, response and console of the failed step), then re-run only from it: run_collection with {"folderId": "${folder.id}", "startAt": ${positionOf(failedItem)}${envArg}}.`
              : `This run was Isolated, so the environment does not hold what it saved. Fix the cause (explain_failure has the details), then re-run from the step that produces what "${failedItem.name}" uses: run_collection with {"folderId": "${folder.id}", "startAt": ${positionOf(restart)}${envArg}} (${restart.name}).`;
        }
      }

      // Resume só no fim: o token que o passo 1 obtém aparece nos logs e
      // bodies dos passos seguintes, então o redator precisa conhecer TODOS
      // os segredos do run antes de mascarar qualquer passo.
      const redact = redactorFor(envBefore, [...outcomes, ...cleanupOutcomes].map(o => o.outcome));
      const fullSteps = outcomes.map(({ name, outcome }) => summarizeOutcome(name, outcome, redact));
      // Sem detail, flow longo vem resumido: 30 passos no modo completo davam
      // ~84 KB pro modelo (corpo, logs e variáveis de cada passo que passou);
      // resumido, ~8 KB — o que falhou continua com tudo.
      const longFlow = longFlowSteps(ctx.mcp?.lean, LONG_FLOW_STEPS);
      const compact = args.detail === 'failures' || (args.detail === undefined && outcomes.length > longFlow);
      // Subpasta (grupo da suíte) de cada request, pelo id.
      const groupOf = new Map<string, string>();
      {
        const found: { item: CollectionItem; path: FolderRef[] }[] = [];
        walkWithPath(folder.item ?? [], [], found);
        for (const entry of found) groupOf.set(entry.item.id, entry.path[0]?.name ?? '');
      }
      // Pelo id do passo: com salto, a posição no resultado não é a da lista.
      const groupNames = outcomes.map(o => groupOf.get(o.id) ?? '');
      const steps = compact
        ? fullSteps.map((st, index) =>
            st.verdict === 'failed'
              ? { ...st, ...(groupNames[index] ? { group: groupNames[index] } : {}) }
              : {
                  request: st.request,
                  ...(groupNames[index] ? { group: groupNames[index] } : {}),
                  verdict: st.verdict,
                  httpStatus: st.httpStatus,
                  tests: `${(st.tests ?? []).filter(x => x.passed).length}/${(st.tests ?? []).length}`,
                }
          )
        : fullSteps;

      const allTests = fullSteps.flatMap(st => st.tests ?? []);
      const failedSteps = fullSteps.filter(st => st.verdict === 'failed');
      const distinctGroups = [...new Set(groupNames)];
      const groups =
        distinctGroups.length > 1 || (distinctGroups.length === 1 && distinctGroups[0] !== '')
          ? distinctGroups.map(group => {
              const inGroup = fullSteps.filter((_, index) => groupNames[index] === group);
              const failedInGroup = inGroup.filter(st => st.verdict === 'failed').length;
              return { group: group || '(folder root)', steps: inGroup.length, passed: inGroup.length - failedInGroup, failed: failedInGroup };
            })
          : undefined;
      // Matriz por caso: o id vem do nome ("C-11 - Hífen"); o esperado, dos nomes dos testes.
      const matrix = compact
        ? fullSteps
            .map((st, index) => ({ st, group: groupNames[index] }))
            .filter(({ st }) => (st.tests ?? []).length > 0)
            .map(({ st, group }) => ({
              case: caseIdOf(st.request),
              request: st.request,
              ...(group ? { group } : {}),
              expected: (st.tests ?? []).map(x => x.name.replace(/^[^:]+:\s*/, '')).join('; '),
              httpStatus: st.httpStatus,
              result: st.verdict === 'passed' ? 'passou' : 'falhou',
              ...((st.tests ?? []).some(x => !x.passed)
                ? { failedTests: (st.tests ?? []).filter(x => !x.passed).map(x => `${x.name}: ${x.message ?? ''}`.trim()) }
                : {}),
            }))
            // Parou antes (stopOnFailure): o resto entra como não executado —
            // sumir da matriz fazia o relatório parecer completo.
            .concat(
              // Pelo id: com vários flows, o que não rodou pode estar no meio.
              requests
                .filter(item => !ranIds.has(item.id))
                .map(item => ({
                  case: caseIdOf(item.name),
                  request: item.name,
                  ...(groupOf.get(item.id) ? { group: groupOf.get(item.id) } : {}),
                  expected: '',
                  httpStatus: undefined,
                  result: jumpedIds.has(item.id) ? 'pulado (setNextRequest)' : 'não executado',
                }))
            )
        : undefined;
      return {
        folder: folder.name,
        environment: env?.name ?? null,
        ...(comparison ? { comparison } : {}),
        ...(nextStep ? { nextStep } : {}),
        ...(compact && args.detail === undefined
          ? { detailNote: `Summarized (more than ${longFlow} steps): failed steps in full, one line for the rest. Pass detail: "full" for every step's body and logs.` }
          : {}),
        ...(!reference && requests.length !== allRequests.length
          ? { range: { from: fromIndex + 1, to: lastIndex + 1, of: allRequests.length } }
          : {}),
        // Passos de limpeza que rodaram depois do stopOnFailure (fora da contagem dos passos).
        ...(cleanupOutcomes.length
          ? {
              cleanup: cleanupOutcomes.map(({ name, outcome }) => {
                const st = summarizeOutcome(name, outcome, redact);
                return { request: st.request, verdict: st.verdict, httpStatus: st.httpStatus, ...(st.failureReason ? { reason: st.failureReason } : {}) };
              }),
            }
          : {}),
        ...(env
          ? isolated
            ? {
                isolated: true,
                // Só o token de um passo de token, quando houver.
                savedToEnvironment: [...savedKeys],
                note: savedKeys.size
                  ? 'Isolated: what the scripts set was used only during this run — only the token from the token step was saved, for the next run to reuse.'
                  : 'Isolated: what the scripts set was used only during this run — the environment did not change.',
              }
            : { savedToEnvironment: [...savedKeys] }
          : { note: ENV_NOT_SAVED_NOTE }),
        ...(stopped ? { stopped } : {}),
        // Passos que um setNextRequest pulou (e que não rodaram depois).
        ...(requests.some(r => jumpedIds.has(r.id) && !ranIds.has(r.id))
          ? { skippedBySetNextRequest: requests.filter(r => jumpedIds.has(r.id) && !ranIds.has(r.id)).map(r => r.name) }
          : {}),
        completed: steps.length,
        total: requests.length,
        // Passos com veredito "failed" (ver stepVerdict) — não é a contagem
        // de respostas 4xx/5xx, que podem ser o esperado.
        passed: steps.length - failedSteps.length,
        failed: failedSteps.length,
        tests: {
          total: allTests.length,
          passed: allTests.filter(t => t.passed).length,
          failed: allTests.filter(t => !t.passed).length,
        },
        // Só informativo: inclui os 4xx esperados dos testes negativos.
        // Dos passos completos: no modo resumido, o "tests" de quem passou é texto
        // ("0/0") — contar o tamanho dele dava stepsWithoutTests errado.
        httpErrorResponses: fullSteps.filter(st => (st.httpStatus ?? 0) >= 400).length,
        stepsWithoutTests: fullSteps.filter(st => (st.tests ?? []).length === 0).length,
        failedSteps: failedSteps.map(st => ({ request: st.request, reason: st.failureReason })),
        ...(groups ? { groups } : {}),
        ...(matrix ? { matrix } : {}),
        steps,
      };
    }

    case 'get_console_logs': {
      const level = args.level ? String(args.level) : null;
      const search = String(args.search ?? '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(500, Number(args.limit) || 50));

      const filtered = ctx.consoleLogs.filter(entry => {
        if (level && entry.level !== level) return false;
        if (search) {
          const haystack = `${entry.message} ${entry.detail ?? ''} ${entry.requestName ?? ''}`.toLowerCase();
          if (!haystack.includes(search)) return false;
        }
        return true;
      });

      // A URL resolvida (?api_key=…) e o console.log dos scripts (tokens)
      // estão aqui: tudo passa pela limpeza antes de ir pro agente.
      const redact = freeTextRedactor(ctx);
      return {
        total: filtered.length,
        // Os mais recentes são os que interessam pra diagnosticar.
        entries: filtered.slice(-limit).map(entry => ({
          level: entry.level,
          source: entry.source ?? null,
          request: entry.requestName ?? null,
          status: entry.status ?? null,
          at: new Date(entry.timestamp).toISOString(),
          message: redact(entry.message),
          detail: entry.detail != null ? redact(entry.detail) : null,
        })),
      };
    }

    case 'list_load_tests': {
      // Id, caminho ou nome (como as outras ferramentas). Antes só o id: com o caminho
      // vinha lista vazia, como se o item nunca tivesse tido teste de carga.
      const reference = String(args.itemId ?? '');
      const itemId = findNodeById(ctx.collections, reference) ? reference : runKeyOf(ctx, reference);
      const item = findNodeById(ctx.collections, itemId);
      const records = await loadLoadTestHistory(itemId);
      if (!item && records.length === 0) {
        throw new Error(`Item "${reference}" not found (by id, path or name), and no load test is stored under that id. Use list_folders / list_requests to get its id.`);
      }

      return {
        item: item?.name ?? itemId,
        runs: records.map(record => ({
          id: record.id,
          startedAt: record.startedAt,
          mode: record.mode,
          vus: record.config.vus ?? null,
          durationSecs: record.config.durationSecs ?? null,
          iterationsPerVu: record.config.iterationsPerVu ?? null,
          // Rampa: os stages (antes só vus/duração null — não dava pra saber qual foi a rampa).
          ...(record.mode === 'ramp' ? { stages: record.config.stages ?? [] } : {}),
          // Amostras sem segredo (ver scrubSummaryTexts): antes um token numa mensagem saía aqui.
          summary: scrubSummaryTexts(record.summary, text => freeTextRedactor(ctx)(text)),
        })),
      };
    }

    case 'run_load_test': {
      const item = lookupItem(ctx, args.itemId);
      if (!item) throw new Error(`Item "${args.itemId}" not found.`);

      const env = resolveEnvironment(ctx, args.environment);
      if (args.environment && !env) {
        throw new Error(`Environment "${args.environment}" not found.`);
      }
      guardProduction(ctx, env, args);
      // Antes sem trava: repetir a carga criava de novo o que cada iteração cria.
      guardRerun(ctx, args, 'run_load_test');

      // Tudo conferido ANTES de pedir o token: antes o token era pedido (request real) e
      // gravado no environment, e só depois o Rust recusava vus 2.5, 5000, 7200 s…
      const wholeIn = (name: string, max: number): number | undefined => {
        if (args[name] === undefined || args[name] === null || args[name] === '') return undefined;
        const n = Number(args[name]);
        if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${name} must be a whole number between 1 and ${max} (got ${JSON.stringify(args[name])}).`);
        return n;
      };
      const vusArg = wholeIn('vus', 2000);
      const durationArg = wholeIn('durationSecs', 3600);
      const iterationsArg = wholeIn('iterationsPerVu', 100_000);
      // Os thresholds também (mesmas listas do motor, load_test.rs): antes só o Rust
      // recusava, depois do login e do token gravado.
      if (args.thresholds !== undefined) {
        if (!Array.isArray(args.thresholds)) throw new Error('thresholds must be a list, e.g. [{"metric":"p95","operator":"<","value":800}].');
        if (args.thresholds.length > 10) throw new Error(`thresholds: at most 10 thresholds (got ${args.thresholds.length}).`);
        const metrics = ['p50', 'p90', 'p95', 'p99', 'avg', 'min', 'max', 'errorRate', 'rps', 'checks'];
        const operators = ['<', '<=', '>', '>='];
        args.thresholds.forEach((t: Record<string, unknown>, i: number) => {
          if (!metrics.includes(String(t?.metric))) throw new Error(`thresholds[${i}].metric ${JSON.stringify(t?.metric)} is not one of ${metrics.join(', ')}.`);
          if (!operators.includes(String(t?.operator))) throw new Error(`thresholds[${i}].operator ${JSON.stringify(t?.operator)} is not one of ${operators.join(', ')}.`);
          if (typeof t?.value !== 'number' || !Number.isFinite(t.value)) throw new Error(`thresholds[${i}].value must be a number (got ${JSON.stringify(t?.value)}).`);
        });
      }

      // Request única roda como um fluxo de um passo só — mesma coisa que o
      // painel de Load Test faz.
      const allRequests = item.type === 'request' ? [item] : flattenRequests(item.item ?? []);
      if (allRequests.length === 0) throw new Error(`"${item.name}" has no requests to run.`);
      const isTokenOnly = (r: CollectionItem) => r.request?.auth?.type === 'oauth2' && !r.request?.url?.trim();
      const loadable = allRequests.filter(r => !isTokenOnly(r));
      if (loadable.length === 0) throw new Error(`"${item.name}" only has token steps — there is no request to put under load.`);
      const emptyBefore = loadable.find(r => !!r.request && r.protocol !== 'grpc' && !r.request.url?.trim());
      if (emptyBefore) throw new Error(`"${emptyBefore.name}" has an empty URL.`);
      const grpcError = grpcStepError(loadable);
      if (grpcError) throw new Error(grpcError);
      const limitsError = loadTestLimitsError({ items: loadable });
      if (limitsError) throw new Error(limitsError);
      // Limite do motor de fluxo (500 VUs com scripts ou várias requests), antes do login.
      // Primeiro o limite do próprio teste; só então os VUs de outro teste em
      // andamento (consulta ao motor, somente leitura).
      const vusCapError = flowVusError(loadable, vusArg ?? 5) ?? flowVusError(loadable, vusArg ?? 5, await flowVusInUse());
      if (vusCapError) throw new Error(vusCapError);

      await confirmRun(ctx, env, item.name);
      await ctx.guard?.approveScripts(allRequests);

      // Passo de token sai do flow: o token é obtido uma vez antes da carga
      // (ver resolveTokenSteps) e gravado no environment, como no run_collection.
      const envBefore = envMapOf(env);
      // Com o sinal do cliente: cancelado no login, para aí e a carga não começa.
      // O token tem de valer o teste inteiro (por duração; por iterações não há previsão).
      const prepared = await resolveTokenSteps(allRequests, envBefore, {
        signal: ctx.signal,
        approveUrl: ctx.guard?.approveUrl,
        minTokenValiditySeconds: loadTestTokenValidity(iterationsArg ? null : durationArg ?? 15),
      });
      await persistEnvironment(ctx, env, envBefore, prepared.envMap, item.name);
      if (ctx.signal?.aborted) throw new Error('Cancelled by the client before the load started: nothing was sent.');
      if (prepared.requests.length === 0) {
        throw new Error(`"${item.name}" only has token steps — there is no request to put under load.`);
      }

      const flow = buildFlowSteps(prepared.requests);
      // Mesmo filtro do buildFlowSteps: gRPC e item sem request não entram.
      const emptyUrl = prepared.requests.find(
        r => !!r.request && r.protocol !== 'grpc' && !r.request.url?.trim()
      );
      if (emptyUrl) {
        throw new Error(`"${emptyUrl.name}" has an empty URL.`);
      }

      // Quem envia é o motor em Rust, e os scripts mudam a URL lá dentro:
      // pergunta pelos endereços que já dá pra ver, e o motor recusa o resto.
      let allowedOrigins: string[] | undefined;
      if (ctx.guard) {
        allowedOrigins = [];
        for (const r of prepared.requests) {
          const url = (r.request?.url ?? '').replace(/\{\{(.*?)\}\}/g, (all, key) => prepared.envMap[String(key).trim()] ?? all);
          if (/^\s*https?:/i.test(url)) allowedOrigins = await ctx.guard.approveUrl(url.trim(), r.name);
        }
      }

      const iterationsPerVu = iterationsArg;
      const config: LoadTestConfig = {
        ...(allowedOrigins ? { allowedOrigins } : {}),
        flow,
        environment: prepared.envMap,
        vus: vusArg ?? 5,
        ...(iterationsPerVu
          ? { iterationsPerVu }
          : { durationSecs: durationArg ?? 15 }),
        ...(Array.isArray(args.thresholds) && args.thresholds.length > 0
          ? { thresholds: args.thresholds }
          : {}),
      };

      // O motor Rust reporta por evento; aqui a ferramenta só devolve o
      // resultado final. O listener é registrado ANTES do start: com poucas
      // iterações o teste termina em milissegundos, e registrar depois
      // perderia o `load-test-done` — a ferramenta ficaria pendurada até o
      // timeout. Os eventos recebidos vão pra um buffer porque o testId só
      // é conhecido depois que o start responde.
      const received: LoadTestSnapshot[] = [];
      let onDone: ((snapshot: LoadTestSnapshot) => void) | null = null;

      const unlisten = await listen<LoadTestSnapshot>('load-test-done', event => {
        received.push(event.payload);
        onDone?.(event.payload);
      });

      let summary: LoadTestSnapshot;
      try {
        const testId = await invoke<string>('start_load_test', { config });
        // Cancelado pelo cliente: para o teste (o motor manda o resultado parcial).
        ctx.signal?.addEventListener('abort', () => stopLoadTest(testId), { once: true });
        // Por iterações não há duração conhecida: antes eram 60 s (+120) fixos,
        // e um teste maior era parado pelo MCP no meio, dentro dos limites do
        // motor. Agora o teto é o do próprio motor (MAX_DURATION_SECS no Rust).
        const timeoutMs = ((config.durationSecs ?? LOAD_TEST_MAX_SECS) + 120) * 1000;

        summary =
          received.find(s => s.testId === testId) ??
          (await new Promise<LoadTestSnapshot>((resolve, reject) => {
            const timer = setTimeout(() => {
              stopLoadTest(testId);
              reject(new Error('Load test timed out waiting for the final result.'));
            }, timeoutMs);

            onDone = snapshot => {
              // Filtra runs concorrentes (ex: o painel rodando outro teste).
              if (snapshot.testId !== testId) return;
              clearTimeout(timer);
              resolve(snapshot);
            };
          }));
      } finally {
        unlisten();
      }

      // No mesmo histórico do painel (antes só o painel gravava: o list_load_tests e o
      // histórico da tela não viam os runs do MCP). Sem os VALORES do environment —
      // eles têm os segredos e o histórico fica em disco; os nomes ficam.
      try {
        await appendLoadTestHistory(withoutEnvironmentValues({
          id: crypto.randomUUID(),
          itemId: item.id,
          itemName: item.name,
          startedAt: new Date(Date.now() - (summary.elapsedMs ?? 0)).toISOString(),
          mode: config.iterationsPerVu ? 'iterations' : 'duration',
          // Com os NOMES das variáveis (os valores saem em withoutEnvironmentValues).
          // Antes ia vazio, e o PDF/JSON de uma run do MCP dizia "Environment: 0
          // variables".
          config,
          summary,
          ...(prepared.tokenWarnings.length > 0 ? { warnings: prepared.tokenWarnings } : {}),
        }));
      } catch {
        // Histórico é conveniência: falha ao gravar não derruba o resultado.
      }

      return {
        item: item.name,
        environment: env?.name ?? null,
        steps: flow.length,
        // Token que vence antes do fim do teste: o resto dá 401.
        ...(prepared.tokenWarnings.length > 0 ? { tokenWarnings: prepared.tokenWarnings } : {}),
        ...(prepared.tokenSteps.length > 0
          ? {
              tokenSteps: prepared.tokenSteps.map(({ item: step, outcome }) => ({
                request: step.name,
                // "Reused…" ou "New token stored in {{x}}…" — nunca o token.
                result: outcome.responseBodySnippet ?? null,
              })),
            }
          : {}),
        config: {
          vus: config.vus,
          durationSecs: config.durationSecs ?? null,
          iterationsPerVu: config.iterationsPerVu ?? null,
        },
        summary: scrubSummaryTexts(summary, text => freeTextRedactor(ctx)(text)),
      };
    }

    case 'set_request_script': {
      // Grafias comuns também ("PostResponse", "post-response", "post_response",
      // "post", "pre", "tests"): antes só a exata valia.
      const phaseKey = String(args.phase ?? '').toLowerCase().replace(/[^a-z]/g, '');
      const phase =
        phaseKey === 'prerequest' || phaseKey === 'pre' ? 'preRequest'
        : phaseKey === 'postresponse' || phaseKey === 'post' || phaseKey === 'tests' || phaseKey === 'test' ? 'postResponse'
        : undefined;
      if (!phase) {
        throw new Error(`Invalid phase "${args.phase}". Use "preRequest" or "postResponse".`);
      }
      const item = lookupRequest(ctx, args.requestId);
      if (!item) throw new Error(`Request "${args.requestId}" not found.`);
      // Sem isto, um id de pasta gravava `request.scripts` dentro da pasta —
      // um campo estranho que ia junto pro GitHub.
      if (item.type !== 'request') {
        throw new Error(`"${item.name}" is a ${item.type}, not a request: scripts go on requests. Nothing was changed.`);
      }

      // Sem "code" (ex.: o agente mandou "script"), antes isto gravava um
      // script VAZIO e respondia ok — apagando o que havia. Agora recusa; pra
      // limpar de propósito, mande code: "".
      if (typeof args.code !== 'string') {
        const sent = Object.keys(args ?? {}).filter(k => !['requestId', 'phase'].includes(k));
        throw new Error(
          `Missing "code" (the full script body).${sent.length ? ` Received: ${sent.join(', ')}.` : ''} Nothing was changed. To clear the script on purpose, send code: "".`
        );
      }
      // Script lido mascarado (get_request) e devolvido: o valor real volta; o
      // "•••" que sobrar é recusado.
      {
        const current = phase === 'preRequest' ? item.request?.scripts?.preRequest : item.request?.scripts?.postResponse;
        args = { ...args, code: restoreMaskedText(args.code, current) };
        assertNoMaskedValues({ code: args.code });
      }

      // Script que nem compila não é gravado: antes ia pra request e só
      // quebrava no validate_flow ou no meio de um run.
      const syntaxError = scriptSyntaxError(phase === 'preRequest' ? 'Pre-request' : 'Post-response', args.code);
      if (syntaxError) throw new Error(`${syntaxError} Nothing was changed — fix the code and call set_request_script again.`);

      // Salto para um nome que não é passo do flow: grava (o passo pode vir depois), mas
      // avisa agora — antes só aparecia no validate_flow ou no meio do run.
      const flowNames = new Set(flattenRequests(findParentFolder(ctx, item.id)?.item ?? []).map(r => r.name));
      const probe = { ...item, request: { ...item.request, scripts: { preRequest: '', postResponse: args.code } } } as CollectionItem;
      const unknownTargets = flowNames.size ? nextRequestTargets(probe).filter(t => !flowNames.has(t)) : [];

      const openUnsaved = ctx.tabs.some(t => t.id === item.id && t.isDirty);
      await ctx.setRequestScript(item.id, phase, args.code);
      return {
        ok: true,
        request: item.name,
        phase,
        ...(openUnsaved
          ? {
              openWithUnsavedChanges:
                'The user has this request open in DevFlow with unsaved changes: the editor keeps their version, and their Save merges it with this script. Tell the user, and do not edit it again until they save.',
            }
          : {}),
        ...(unknownTargets.length
          ? {
              warning:
                `setNextRequest(${unknownTargets.map(t => JSON.stringify(t)).join(', ')}) points to no step of this flow — the name must match exactly. Steps: ` +
                [...flowNames].map(n => JSON.stringify(n)).join(', ') + '.',
            }
          : {}),
        note: 'Saved locally. Push to GitHub is still a manual action in the app.',
      };
    }

    case 'create_folder': {
      // "A / B / C": cada segmento antes do último é reaproveitado se já
      // existir ali (mkdir -p) — só o último precisa ser novo, mesma regra
      // de assertFreeFolderName que já valia pra um nome só.
      const segments = String(args.name ?? '')
        .split('/')
        .map(s => s.trim())
        .filter(Boolean);
      if (segments.length === 0) throw new Error('name is required.');

      let parent: CollectionItem | null = args.parentFolderId ? resolveTargetFolder(ctx, String(args.parentFolderId)) : null;
      for (const seg of segments.slice(0, -1)) {
        const siblings = parent ? parent.item ?? [] : ctx.collections;
        const existing = siblings.find(it => it.type === 'folder' && it.name.trim().toLowerCase() === seg.toLowerCase());
        if (existing) {
          parent = existing;
          continue;
        }
        const mid: CollectionItem = { id: crypto.randomUUID(), name: seg, type: 'folder', item: [] };
        await ctx.addCollectionItem(parent?.id ?? null, mid);
        parent = mid;
      }

      const name = segments[segments.length - 1];
      assertFreeFolderName(ctx, parent, name);
      const node: CollectionItem = { id: crypto.randomUUID(), name, type: 'folder', item: [], ...folderDocs(args?.description) };

      await ctx.addCollectionItem(parent?.id ?? null, node);
      return {
        ok: true,
        folderId: node.id,
        name,
        parent: parent?.name ?? null,
        note: 'Saved locally. Push to GitHub is still a manual action in the app.',
      };
    }

    case 'get_last_run': {
      const folderId = args.folderId ? String(args.folderId) : null;
      const run = folderId ? await loadLastRun(runKeyOf(ctx, folderId)) : await loadLatestRun();

      if (!run) {
        throw new Error(
          folderId
            ? `No stored run for "${folderId}". Run the folder with run_collection, or ask the user to run it in the app.`
            : 'No Collection Runner execution stored yet. Use run_collection, or ask the user to run a flow in the app.'
        );
      }

      // Esperando o usuário rodar: newerThan = o finishedAt do run que o agente
      // já viu. Sem run mais novo, a resposta diz isso — em vez de devolver o
      // mesmo run (e o agente cair num laço de leituras iguais).
      if (args.newerThan !== undefined) {
        const seen = Date.parse(String(args.newerThan));
        if (Number.isNaN(seen)) throw new Error('newerThan must be the finishedAt of a run you already read (an ISO date).');
        if (Date.parse(run.finishedAt) <= seen) {
          return {
            newRun: false,
            collection: run.collectionName,
            finishedAt: run.finishedAt,
            note: 'No run newer than that yet. Ask the user to run the flow in DevFlow and tell you when it finished — do not keep calling get_last_run.',
          };
        }
      }

      if (args.comparison === true) {
        const reference = await loadCompareBase(run.collectionId, run.finishedAt);
        return {
          collection: run.collectionName,
          finishedAt: run.finishedAt,
          comparison: reference ? describeComparison(reference, run, ctx.mcp?.lean) : null,
          ...(reference
            ? {}
            : {
                note: `The last run (${run.environmentName ?? 'no environment'}) was not compared with another environment. Only if the user wants a comparison: run_collection with {"folderId": "${run.collectionId}", "environment": "<the other one>", "compareWithLastRun": true} — it sends every request again, there.`,
              }),
        };
      }

      const entries = run.entries.filter(e => e.outcome);
      const failed = entries.filter(e => outcomeFailed(e.outcome!));

      const shown = args.onlyFailures ? failed : entries;
      // Run longo, sem pedir o completo: quem passou vem numa linha (como no
      // run_collection). O corpo, os testes e os logs de cada passo que
      // passou faziam a resposta crescer à toa.
      const longFlow = longFlowSteps(ctx.mcp?.lean, LONG_FLOW_STEPS);
      const summarized = !args.onlyFailures && args.full !== true && entries.length > longFlow;
      // Flow (subpasta) de cada passo, quando a pasta do run tem vários.
      const runFolder = findNodeById(ctx.collections, run.collectionId);
      const flowOf = runFolder ? flowGroupsOf(runFolder) : new Map<string, { id: string; name: string }>();

      // O environment em que o run rodou (não o selecionado agora), e o que os passos
      // gravaram vem junto.
      const redact = redactorFor(
        envMapOf(runEnvironment(ctx, run.environmentName)),
        entries.map(e => e.outcome!)
      );

      return {
        collection: run.collectionName,
        finishedAt: run.finishedAt,
        total: run.entries.length,
        completed: entries.length,
        failed: failed.length,
        // Avisa quando o histórico foi cortado pra caber na cota: sem isso o
        // agente concluiria que o fluxo tem menos passos do que tem.
        ...(run.truncated ? { note: 'This stored run was truncated; some rows are missing.' } : {}),
        ...(run.isolated
          ? {
              isolated: true,
              isolatedNote:
                'This run was Isolated: what its steps saved (tokens, ids) is NOT in the environment. Re-running only from a middle step would read other values — re-run from the step that produces them.',
            }
          : {}),
        ...(summarized
          ? { detailNote: `Summarized (more than ${longFlow} steps): failed steps in full, one line for the rest. Pass full: true for every step's body, tests and URL.` }
          : {}),
        requests: shown.map(entry => {
          const o = entry.outcome!;
          if (summarized && !outcomeFailed(o)) {
            return {
              name: entry.name,
              iteration: entry.iteration,
              ...(entry.rowLabel ? { dataRow: entry.rowLabel } : {}),
              ...(flowOf.get(entry.itemId) ? { flow: flowOf.get(entry.itemId)!.name } : {}),
              status: o.httpStatus ?? null,
              verdict: o.skipped ? 'skipped' : 'passed',
              tests: `${o.tests.filter(t => t.passed).length}/${o.tests.length}`,
            };
          }
          return {
            name: entry.name,
            method: entry.method ?? null,
            iteration: entry.iteration,
            // O caso da tabela de dados e o flow: sem eles, "iteration 1"
            // podia ser a linha 7 (o "Rerun failed" renumera), e o "Login" de
            // um cenário era igual ao do outro.
            ...(entry.rowLabel ? { dataRow: entry.rowLabel } : {}),
            ...(flowOf.get(entry.itemId) ? { flow: flowOf.get(entry.itemId)!.name } : {}),
            status: o.httpStatus ?? null,
            responseTimeMs: o.responseTime,
            error: o.errorMessage != null ? redact(o.errorMessage) : null,
            scriptError: o.scriptError != null ? redact(o.scriptError) : null,
            resolvedUrl: o.resolvedUrl != null ? redact(o.resolvedUrl) : null,
            tests: redactTests(o.tests, redact),
            // É o campo que resolve a pergunta "qual resposta eu devo
            // asseverar?" sem precisar reexecutar nada.
            // Cortado: uma busca de voos sozinha passa de 60 mil caracteres,
            // e o flow inteiro não cabia na resposta de um agente.
            ...(() => {
              const body = o.fullResponseBody ?? o.responseBodySnippet;
              if (body == null) return { responseBody: null };
              // Modo enxuto (Azul EngAI): corpos menores por padrão (ver leanMode.ts).
              const limit = Number(args.maxBodyChars) > 0 ? Number(args.maxBodyChars) : defaultBodyChars(ctx.mcp?.lean, outcomeFailed(o));
              const cut = truncate(redact(body), limit);
              // O tamanho que de fato veio: o truncate não corta abaixo de
              // 500, e a nota dizia "Cut at 100" com 500 caracteres no corpo.
              return cut.truncated
                ? { responseBody: cut.body, responseBodyNote: `Cut at ${cut.body.length} of ${cut.totalLength} characters — ask again with maxBodyChars for more.` }
                : { responseBody: cut.body };
            })(),
          };
        }),
      };
    }

    case 'duplicate_request': {
      const source = lookupRequest(ctx, args.requestId);
      if (!source) throw new Error(`Request "${args.requestId}" not found.`);
      if (source.type !== 'request') {
        throw new Error(`"${source.name}" is a ${source.type}, not a request. duplicate_request only copies requests.`);
      }

      const targetFolder = args.folderId
        ? resolveTargetFolder(ctx, String(args.folderId))
        : findParentFolder(ctx, source.id);

      const siblings = (targetFolder ? targetFolder.item ?? [] : ctx.collections).map(i => i.name);
      const name = String(args.name ?? '').trim() || copyName(source.name, siblings);
      const node = cloneRequestNode(source, name);
      if (String(args.name ?? '').trim() && args.allowDuplicate !== true) assertNoIdenticalStep(targetFolder, node);

      await ctx.addCollectionItem(targetFolder?.id ?? null, node);
      const marks = copyRunnerMarks([[source.id, node.id]]);
      return {
        ok: true,
        requestId: node.id,
        name: node.name,
        method: node.method,
        folder: targetFolder?.name ?? null,
        copiedFrom: { id: source.id, name: source.name },
        ...(marks.alwaysRun || marks.waits ? { runnerMarks: marks } : {}),
        // O agente não vê o que foi copiado, e é essa a intenção: dizer isso
        // evita que ele conclua que a cópia saiu incompleta e tente "consertar"
        // sobrescrevendo o auth com os valores mascarados que leu antes.
        note: 'Saved locally, with auth and secrets copied inside the app — they are not shown here. Push to GitHub is still a manual action.',
      };
    }

    case 'create_request': {
      const folder = resolveTargetFolder(ctx, String(args.folderId ?? ''));
      const node = buildRequestNode(args);
      if (args.allowDuplicate !== true) assertNoIdenticalStep(folder, node);

      await ctx.addCollectionItem(folder.id, node);
      return {
        ok: true,
        requestId: node.id,
        name: node.name,
        method: node.method,
        folder: folder.name,
        // Posição no fluxo: é a ordem em que run_collection vai executar.
        // Entra no fim da pasta: depois dos itens DIRETOS dela (subpastas
        // contam como um item; as requests dentro delas, não).
        position: (folder.item ?? []).length + 1,
        note: 'Saved locally. Push to GitHub is still a manual action in the app.',
      };
    }

    case 'duplicate_folder': {
      const source = resolveTargetFolder(ctx, String(args?.folderId ?? ''));
      const parentOf = (items: CollectionItem[], parent: CollectionItem | null): CollectionItem | null | undefined => {
        for (const item of items) {
          if (item.id === source.id) return parent;
          if (item.item?.length) {
            const found = parentOf(item.item, item);
            if (found !== undefined) return found;
          }
        }
        return undefined;
      };
      const parent = args?.parentFolderId
        ? resolveTargetFolder(ctx, String(args.parentFolderId))
        : parentOf(ctx.collections, null) ?? null;
      const siblings = (parent ? parent.item ?? [] : ctx.collections).map(i => i.name);
      if (String(args?.name ?? '').trim()) assertFreeFolderName(ctx, parent, String(args.name));
      const name = String(args?.name ?? '').trim() || copyName(source.name, siblings);
      const copy = cloneRequestNode(source, name);
      await ctx.addCollectionItem(parent?.id ?? null, copy);
      // As marcas do Runner (Always run, espera depois do passo) são por id:
      // a cópia, com ids novos, saía sem elas. Mesma ordem nas duas árvores.
      const sourceSteps = flattenRequests(source.item ?? []);
      const marks = copyRunnerMarks(flattenRequests(copy.item ?? []).map((r, i) => [sourceSteps[i]?.id ?? '', r.id] as [string, string]));
      return {
        ok: true,
        folderId: copy.id,
        name: copy.name,
        parent: parent?.name ?? null,
        copiedFrom: { id: source.id, name: source.name },
        ...(marks.alwaysRun || marks.waits ? { runnerMarks: { ...marks, note: 'Cleanup (Always run) steps and per-step waits were copied too.' } } : {}),
        steps: flattenRequests(copy.item ?? []).map((r, i) => ({ position: i + 1, id: r.id, name: r.name })),
        note: 'Saved locally, scripts and secrets copied inside the app. Push to GitHub is still a manual action. Change only the steps that differ (update_requests).',
      };
    }

    case 'explain_failure': {
      const folderId = args?.folderId ? String(args.folderId) : null;
      const run = folderId ? await loadLastRun(runKeyOf(ctx, folderId)) : await loadLatestRun();
      if (!run) {
        throw new Error(
          folderId
            ? `No stored run for "${folderId}". Run the folder (run_collection) or ask the user to run it in the app.`
            : 'No stored run yet. Run a folder (run_collection) or ask the user to run one in the app.'
        );
      }
      const entries = run.entries.filter(e => e.outcome);
      const failedAt = entries.findIndex(e => outcomeFailed(e.outcome!));
      if (failedAt < 0) {
        // "Tudo passou" só quando rodou tudo: num run parado no meio, ou guardado
        // sem parte das linhas, o agente concluía que o flow estava certo.
        const notRun = run.entries.filter(e => !e.outcome);
        const base = { collection: run.collectionName, finishedAt: run.finishedAt, failed: false };
        if (notRun.length === 0 && !run.truncated) return { ...base, note: 'Every step of the last run passed.' };
        return {
          ...base,
          incomplete: true,
          completed: entries.length,
          ...(notRun.length
            ? { notRun: { count: notRun.length, steps: notRun.slice(0, 20).map(e => `${e.name}${e.rowLabel ? ` [${e.rowLabel}]` : e.iteration > 1 ? ` (#${e.iteration})` : ''}`) } }
            : {}),
          ...(run.truncated ? { truncated: true } : {}),
          note: [
            entries.length ? 'No step that ran failed, but this is NOT a full pass.' : 'No step ran.',
            notRun.length ? `${notRun.length} step(s) did not run: the run was stopped, is paused, or covered only part of the folder (startAt/stopAfter).` : '',
            run.truncated ? 'The stored run was too large and lost some rows, so a failure may be among them.' : '',
            'Do not report the flow as passing; if the user wants to know, the whole flow has to run.',
          ].filter(Boolean).join(' '),
        };
      }
      const entry = entries[failedAt];
      // Posição NA PASTA: é o número que o startAt do run_collection entende.
      // Antes era a posição dentro do run guardado, que difere quando a tela
      // não rodou todos os passos (desmarcado, removido do run, "Rerun failed"
      // de um flow só) — e o startAt sugerido refazia OUTRO passo.
      const sameIteration = entries.filter(e => e.iteration === entry.iteration);
      const runFolder = findNodeById(ctx.collections, run.collectionId);
      const folderSteps = runFolder?.type === 'folder' ? flattenRequests(runFolder.item ?? []) : null;
      const folderPosition = folderSteps ? folderSteps.findIndex(r => r.id === entry.itemId) + 1 : 0;
      const stepInIteration = folderSteps ? folderPosition : sameIteration.indexOf(entry) + 1;
      const stepsInIteration = folderSteps ? folderSteps.length : sameIteration.length;
      // Linha da tabela de dados e flow: o número da iteração sozinho não diz
      // qual caso falhou (o "Rerun failed" renumera as linhas).
      const flowOfStep = runFolder ? flowGroupsOf(runFolder).get(entry.itemId)?.name : undefined;
      const fromDataRow = entry.rowIndex !== undefined || !!entry.rowLabel;
      const o = entry.outcome!;
      const env = runEnvironment(ctx, run.environmentName);
      const active = resolveEnvironment(ctx);
      // Refazer no MESMO environment do run: sem isto o run_collection usaria o selecionado.
      const envArg = env && active && env.name !== active.name ? `, "environment": ${JSON.stringify(env.name)}` : '';
      const redact = redactorFor(envMapOf(env), entries.map(e => e.outcome!));
      const item = findNodeById(ctx.collections, entry.itemId);
      // Quem deveria ter produzido cada variável que o passo usa.
      const earlier = entries.slice(0, failedAt).map(e => findNodeById(ctx.collections, e.itemId)).filter((n): n is CollectionItem => !!n);
      const report = item ? validateFlow([...earlier, item], envVariableNames(env), envCheckOptions(env, ctx)) : null;
      const stepReport = report?.steps[report.steps.length - 1];
      const producers = (stepReport?.consumes ?? []).map(variable => {
        // O ÚLTIMO a gravar antes do passo é quem vale (um passo 16 que
        // regrava orderTotalAmount ganha do passo 04 que gravou primeiro).
        const producer = [...report!.steps.slice(0, -1)].reverse().find(s => s.produces.includes(variable));
        return { variable, producedBy: producer ? producer.name : null };
      });
      // Os logs do PRÓPRIO passo, guardados no run. Antes vinham só do painel Console,
      // filtrado pelo nome — e o run_collection não escreve lá: voltava vazio, ou o log de
      // outro "Order" (outro flow, um Send de ontem). O painel fica pra run antigo sem
      // logs guardados, e só dentro do intervalo do run.
      const ownLogs = (o.logs ?? []) as { level: string; message: string; phase?: string }[];
      const startedAt = run.startedAt ? Date.parse(run.startedAt) : NaN;
      const finishedAt = Date.parse(run.finishedAt);
      const inRun = (t: number) => Number.isNaN(startedAt) || (t >= startedAt && (Number.isNaN(finishedAt) || t <= finishedAt + 5_000));
      const logs = ownLogs.length
        ? ownLogs.slice(-20).map(l => ({ level: l.level, message: redact(l.message), ...(l.phase ? { phase: l.phase } : {}) }))
        : ctx.consoleLogs
            .filter(l => l.requestName === entry.name && inRun(l.timestamp))
            .slice(-10)
            .map(l => ({ level: l.level, message: redact(l.message) }));
      const body = o.fullResponseBody ?? o.responseBodySnippet;
      // Refazer só deste passo lê do environment o que os anteriores gravaram.
      // Num run Isolated (ou depois de outro run) ele tem OUTRO valor — o
      // recordLocator de uma reserva antiga, e o Cancel cancelaria essa. Aí
      // o refazer tem que começar no passo que produz a variável.
      const envNow = envMapOf(env);
      const divergent: { variable: string; producerIndex: number }[] = [];
      // O que o passo usa: {{...}} e o que os scripts dele leem (pm.environment.get).
      for (const variable of new Set([...(stepReport?.consumes ?? []), ...(item ? scriptReadVariables(item) : [])])) {
        for (let i = failedAt - 1; i >= 0; i--) {
          const set = entries[i].outcome!.variablesSet?.filter(v => v.key === variable).at(-1);
          if (!set) continue;
          const runValue = set.removed ? undefined : set.value;
          if (envNow[variable] !== runValue) divergent.push({ variable, producerIndex: i });
          break;
        }
      }
      const restartEntry = divergent.length ? entries[Math.min(...divergent.map(d => d.producerIndex))] : undefined;
      const restartAt = restartEntry && folderSteps ? folderSteps.findIndex(r => r.id === restartEntry.itemId) + 1 : 0;
      return {
        collection: run.collectionName,
        finishedAt: run.finishedAt,
        failed: true,
        ...(run.isolated ? { isolated: true } : {}),
        step: {
          position: stepInIteration || null,
          of: stepsInIteration,
          name: entry.name,
          id: entry.itemId,
          ...(entry.iteration > 1 ? { iteration: entry.iteration } : {}),
          ...(entry.rowLabel ? { dataRow: entry.rowLabel } : {}),
          ...(flowOfStep ? { flow: flowOfStep } : {}),
        },
        status: o.httpStatus ?? null,
        reason: stepVerdict(o).failureReason ?? null,
        error: o.errorMessage != null ? redact(o.errorMessage) : null,
        scriptError: o.scriptError != null ? redact(o.scriptError) : null,
        failedTests: redactTests(o.tests.filter(x => !x.passed), redact),
        resolvedUrl: o.resolvedUrl != null ? redact(o.resolvedUrl) : null,
        // 20 mil fixos antes; agora maxBodyChars, e 4.000 no modo enxuto.
        responseBody: body != null ? truncate(redact(body), Number(args?.maxBodyChars) > 0 ? Number(args.maxBodyChars) : ctx.mcp?.lean ? LEAN_BODY_CHARS : 20_000).body : null,
        request: item
          ? { method: item.method ?? 'GET', ...shownRequest(ctx, item.request) }
          : { note: 'The request is no longer in the tree (deleted or in another workspace).' },
        variables: producers,
        console: logs,
        // Pelo NÚMERO: nome repetido no flow faria o startAt cair em outro passo.
        hint: !stepInIteration
          ? 'This step is no longer in the folder (deleted or moved after the run) — check the folder with list_requests before re-running.'
          : fromDataRow
            ? `This step ran with a row of a data file ("${entry.rowLabel ?? `row ${(entry.rowIndex ?? 0) + 1}`}"), and run_collection does not load data files — the {{column}} values would be missing. Fix the cause, then ask the user to re-run that row in the DevFlow Runner (Run from here).`
            : divergent.length
              ? `Do NOT re-run only from this step: the environment no longer holds what this run saved in ${divergent.map(d => `{{${d.variable}}}`).join(', ')} (${run.isolated ? 'the run was Isolated' : 'another run or an edit changed it since'}), so the step would use other values — e.g. an older order. Fix the cause, then re-run from the step that produces ${divergent.length > 1 ? 'them' : 'it'}${
                  restartAt
                    ? `: run_collection with {"folderId": "${run.collectionId}", "startAt": ${restartAt}${envArg}} (${restartEntry!.name}).`
                    : ` ("${restartEntry!.name}") — it is no longer in the folder, so re-run the whole flow.`
                }`
              : `Fix the cause (script path, missing variable, body), then re-run only from this step: run_collection with {"folderId": "${run.collectionId}", "startAt": ${stepInIteration}${envArg}}.`,
      };
    }

    case 'update_requests': {
      const updatesArg = jsonArg<unknown>(args?.updates, 'updates');
      const updates = Array.isArray(updatesArg) ? (updatesArg as Record<string, unknown>[]) : [];
      if (updates.length === 0) throw new Error('updates is required: at least one {"requestId", ...fields}.');
      if (updates.length > 60) throw new Error(`Too many updates (${updates.length}): at most 60 per call.`);
      // Tudo calculado antes de gravar: um inválido não deixa metade aplicada.
      const next = new Map<string, { item: CollectionItem; changed: string[]; patched: boolean }>();
      // "name" renomeia, como no update_request (antes era ignorado).
      const renames = new Map<string, string>();
      updates.forEach((update, index) => {
        try {
          const id = String(update?.requestId ?? '');
          const current = next.get(id)?.item ?? findNodeById(ctx.collections, id);
          if (!current) throw new Error(`request "${id}" not found.`);
          const patch = { ...update };
          delete patch.requestId;
          const newName = typeof patch.name === 'string' ? patch.name.trim() : '';
          if (patch.name !== undefined && !newName) throw new Error('name cannot be empty.');
          delete patch.name;
          if (newName && newName !== current.name) renames.set(id, newName);
          const onlyName = !!newName && Object.keys(patch).every(key => patch[key] === undefined);
          const { item, changed } = onlyName ? { item: current, changed: [] as string[] } : applyRequestPatch(current, patch);
          const before = next.get(id);
          next.set(id, {
            item,
            changed: [...new Set([...(before?.changed ?? []), ...changed, ...(renames.has(id) ? ['name'] : [])])],
            patched: (before?.patched ?? false) || !onlyName,
          });
        } catch (e) {
          throw new Error(`Update ${index + 1}: ${(e as Error).message} Nothing was changed.`);
        }
      });
      // Quem salta pro nome antigo, olhando os scripts JÁ com o lote aplicado: um salto
      // corrigido na mesma chamada não avisa. (Antes o lote renomeava calado.)
      const warnings: string[] = [];
      for (const [id, newName] of renames) {
        const original = findNodeById(ctx.collections, id);
        const parent = findParentFolder(ctx, id);
        if (!original || !parent) continue;
        const callers = flattenRequests(parent.item ?? [])
          .map(r => next.get(r.id)?.item ?? r)
          .filter(r => r.id !== id && nextRequestTargets(r).includes(original.name))
          .map(r => renames.get(r.id) ?? r.name);
        const warning = jumpWarning(callers, original.name, newName).warning;
        if (warning) warnings.push(warning);
        const duplicate = renameCheck(ctx, original, newName);
        if (duplicate) warnings.push(duplicate);
      }
      for (const [id, { item, patched }] of next) if (patched) await ctx.updateCollectionItem(id, item);
      for (const [id, name] of renames) await ctx.renameCollectionItem(id, name);
      return {
        ok: true,
        updated: [...next.entries()].map(([id, { item, changed }]) => ({ requestId: id, name: renames.get(id) ?? item.name, changed })),
        ...(warnings.length ? { warnings } : {}),
        note: 'Saved locally. Push to GitHub is still a manual action in the app.',
      };
    }

    case 'get_mcp_status': {
      const env = resolveEnvironment(ctx, undefined);
      const runtime = ctx.mcp;
      const advice: string[] = [];
      if (runtime?.token === 'previous') {
        advice.push(
          `This session uses the PREVIOUS token, accepted until ${runtime.previousTokenAcceptedUntil ? new Date(runtime.previousTokenAcceptedUntil).toISOString() : 'soon'}: ${runtime.client === 'Azul EngAI' ? 'ask the user to restart Azul EngAI (or reload its devflow MCP server) before then.' : 'ask the user to open a new Claude Code session before then.'}`
        );
      }
      if (runtime?.otherInstancePort) {
        advice.push(`Another DevFlow window is serving MCP on port ${runtime.otherInstancePort}: ask the user to close one of them.`);
      }
      if (!env) advice.push('No environment selected in DevFlow: tools that resolve {{variables}} will not find them. Ask the user to select one.');
      if (ctx.collections.length === 0) advice.push('The open workspace has no collections: check with the user which workspace should be open.');
      // Configuração de um cliente que não pôde ser atualizada depois da troca
      // de token/porta: explica uma recusa de token que parece sem motivo.
      for (const failure of clientSyncFailures()) {
        advice.push(
          `The DevFlow MCP config of ${failure.client === 'azul' ? 'Azul EngAI' : 'Claude Code'} could not be updated after the token or port changed (${failure.error}): it may still use the old token. Ask the user to reconnect it in DevFlow → Settings → Claude Code (MCP) (button ${failure.client === 'azul' ? '"Connect Azul EngAI"' : '"Connect Claude Code"'}).`
        );
      }
      // Em primeiro lugar no resultado: o que fazer agora. Um modelo mais
      // fraco entrava em laço chamando só esta ferramenta (o Azul EngAI parou
      // um run depois de 5 iguais) — mesmo dizendo que ia carregar a receita.
      const repeated = runtime?.statusCallsInARow ?? 0;
      const next = advice.length
        ? 'Fix what "advice" says (with the user) before going on.'
        : 'The connection is fine. Do not call get_mcp_status again — go on with the task: list_flow_recipes / get_flow_recipe {"id": "<recipe id>"} / create_flow_from_recipe to build a flow; list_folders / search_requests / get_request to find requests.';
      return {
        ...(repeated > 0
          ? {
              repeated: `You already called get_mcp_status ${repeated} time(s) in a row and the status did not change. STOP calling it: call the tool your plan needs next (e.g. get_flow_recipe with {"id": "b2b-reserva-hold"}).`,
            }
          : {}),
        next,
        app: { name: 'DevFlow', version: runtime?.appVersion ?? 'unknown' },
        workspace: ctx.workspace || null,
        environment: env ? { name: env.name, variables: env.values.filter(v => !!v.enabled && !!v.key).length } : null,
        tree: { collections: ctx.collections.length, requests: flattenRequests(ctx.collections).length },
        recipes: listFlowRecipes().map(r => r.id),
        mcp: runtime
          ? {
              port: runtime.port,
              thisSessionToken: runtime.token,
              previousTokenAcceptedUntil: runtime.previousTokenAcceptedUntil
                ? new Date(runtime.previousTokenAcceptedUntil).toISOString()
                : null,
              otherInstancePort: runtime.otherInstancePort,
              openSessions: runtime.sessions,
              recentErrors: runtime.recentErrors,
            }
          : null,
        ...(advice.length ? { advice } : {}),
      };
    }

    case 'list_flow_recipes':
      // O próximo passo já na primeira resposta: um modelo mais fraco listava
      // as receitas 7 vezes seguidas sem passar pro get_flow_recipe.
      return {
        next: 'Pick the recipe whose "triggers" match the request and call get_flow_recipe {"id": "<that id>"} — this list does not change, do not call it again. If none fits, build the flow with create_flow and copyFrom steps.',
        recipes: listFlowRecipes(),
        rules: RECIPE_RULES,
      };

    case 'get_flow_recipe':
      return getFlowRecipe(String(args?.id ?? ''));

    case 'update_request': {
      const item = lookupRequest(ctx, args?.requestId);
      if (!item) throw new Error(`Request "${args?.requestId}" not found.`);
      const patch = { ...(args ?? {}) };
      delete patch.requestId;
      // O schema anuncia "name" (vem dos campos do create_request), mas ele
      // era ignorado: só ele mandado dava "Nothing to change" — o Azul EngAI
      // tentou renomear 3 passos assim. Agora renomeia, como o rename_item.
      const newName = typeof patch.name === 'string' ? patch.name.trim() : '';
      delete patch.name;
      if (args?.name !== undefined && !newName) throw new Error('name cannot be empty.');
      const renamed = !!newName && newName !== item.name;
      const onlyName = !!newName && Object.keys(patch).every(key => patch[key] === undefined);
      if (onlyName && !renamed) {
        return { ok: true, unchanged: true, requestId: item.id, name: item.name, changed: [], note: 'The request already had this name.' };
      }
      const { item: updated, changed } = onlyName ? { item, changed: [] as string[] } : applyRequestPatch(item, patch);
      const duplicateWarning = renamed ? renameCheck(ctx, item, newName) : undefined;
      const callers = renamed ? jumpsTo(ctx, item, item.name) : [];
      if (!onlyName) await ctx.updateCollectionItem(item.id, updated);
      if (renamed) await ctx.renameCollectionItem(item.id, newName);
      return {
        ok: true,
        requestId: item.id,
        name: renamed ? newName : item.name,
        ...(renamed ? { previousName: item.name, ...joinWarnings(jumpWarning(callers, item.name, newName).warning, duplicateWarning) } : {}),
        changed: renamed ? ['name', ...changed] : changed,
        // O que ficou, como o get_request mostraria (segredos mascarados).
        request: shownRequest(ctx, updated.request),
        note: 'Saved locally. Push to GitHub is still a manual action in the app. Run validate_flow on the flow folder to re-check the chain.',
      };
    }

    case 'move_item': {
      const item = lookupItem(ctx, args?.itemId);
      if (!item) throw new Error(`Item "${args?.itemId}" not found.`);
      const target = args?.targetFolderId ? resolveTargetFolder(ctx, String(args.targetFolderId)) : null;
      const position = args?.position === undefined ? undefined : Number(args.position);
      // Saindo do flow (outra pasta), quem saltava pra ele perde o destino.
      const from = findParentFolder(ctx, item.id);
      const leaving = (from?.id ?? null) !== (target?.id ?? null);
      const callers = leaving ? jumpsTo(ctx, item, item.name).filter(name => name !== item.name) : [];
      // Nome repetido no destino (outra pasta): pasta é recusada, request avisa — a mesma
      // regra da criação e do rename. Reordenar no mesmo lugar não muda nada disso.
      let duplicateWarning: string | undefined;
      if ((parentOfNode(ctx.collections, item.id)?.id ?? null) !== (target?.id ?? null)) {
        if (item.type === 'folder') assertFreeFolderName(ctx, target, item.name, item.id);
        else if (target) {
          const twin = flattenRequests(target.item ?? []).find(r => r.id !== item.id && r.name.trim().toLowerCase() === item.name.trim().toLowerCase());
          if (twin) duplicateWarning = `Another step of "${target.name}" is already named "${twin.name}" (id: ${twin.id}): a setNextRequest or startAt by this name is now ambiguous (it goes to the first). Rename one of them unless that is intended.`;
        }
      }
      // Confere tudo na árvore de agora antes de gravar.
      const { index } = moveItem(ctx.collections, item.id, target?.id ?? null, position);
      await ctx.moveCollectionItem(item.id, target?.id ?? null, position);
      return {
        ok: true,
        itemId: item.id,
        name: item.name,
        folder: target?.name ?? null,
        position: index + 1,
        ...joinWarnings(lostJumpWarning(callers, item.name, `"${item.name}" left ${from ? JSON.stringify(from.name) : 'its folder'}`).warning, duplicateWarning),
        note: 'Saved locally. Push to GitHub is still a manual action in the app. In a flow, run order = tree order.',
      };
    }

    case 'delete_item': {
      const item = lookupItem(ctx, args?.itemId);
      if (!item) throw new Error(`Item "${args?.itemId}" not found.`);
      if (String(args?.confirmName ?? '') !== item.name) {
        throw new Error(`confirmName must be exactly the item name ("${item.name}"). Nothing was deleted.`);
      }
      const requests = item.type === 'request' ? 1 : flattenRequests(item.item ?? []).length;
      const callers = jumpsTo(ctx, item, item.name).filter(name => name !== item.name);
      await ctx.removeCollectionItem(item.id);
      return {
        ok: true,
        deleted: { id: item.id, name: item.name, type: item.type, requests },
        ...lostJumpWarning(callers, item.name, `"${item.name}" was deleted`),
        note: 'Deleted locally. It is removed from GitHub only on the next push of the workspace (manual). The user can restore it from the GitHub history until then.',
      };
    }

    case 'validate_flow': {
      const folder = resolveTargetFolder(ctx, String(args?.folderId ?? ''));
      const env = resolveEnvironment(ctx, args?.environment);
      if (args?.environment && !env) throw new Error(`Environment "${args.environment}" not found.`);
      // Mesma divisão em flows do run_collection: um salto só vale dentro do flow do passo.
      const groups = flowGroupsOf(folder);
      const report = validateFlow(flattenRequests(folder.item ?? []), envVariableNames(env), {
        ...envCheckOptions(env, ctx),
        flowOf: r => groups.get(r.id)?.id ?? '',
        flowName: r => groups.get(r.id)?.name,
      });
      const note = (checkNote(report, env?.name) + (env ? '' : ` ${NO_ENV_CHECK_NOTE}`)).trim();
      return {
        folder: folder.name,
        environment: env?.name ?? null,
        ...(note ? { note } : {}),
        ...report,
      };
    }

    case 'create_flow': {
      const folderName = String(args?.name ?? '').trim();
      if (!folderName) throw new Error('name is required.');
      const stepsArg = jsonArg<unknown>(args?.steps, 'steps');
      const specs: Record<string, unknown>[] = Array.isArray(stepsArg) ? (stepsArg as Record<string, unknown>[]) : [];
      if (specs.length === 0) throw new Error('steps is required: at least one step.');
      if (specs.length > 60) throw new Error(`Too many steps (${specs.length}). Split the flow: at most 60 steps per call.`);

      const parent = args?.parentFolderId ? resolveTargetFolder(ctx, String(args.parentFolderId)) : null;
      assertFreeFolderName(ctx, parent, folderName);
      const env = resolveEnvironment(ctx, args?.environment);
      if (args?.environment && !env) throw new Error(`Environment "${args.environment}" not found.`);
      const numberSteps = args?.numberSteps !== false;
      // O número é sempre o da posição: o "NN - " de um passo copiado de outro flow
      // ("05 - Order v1") sai — antes o Flow 02 ficava numerado 05, 07, 03.
      const numbered = (base: string, index: number) =>
        numberSteps ? `${String(index + 1).padStart(2, '0')} - ${base.replace(/^\s*\d+\s*-\s*/, '')}` : base;

      // Tudo montado e conferido ANTES de gravar: um passo inválido não deixa
      // um flow pela metade na árvore.
      const built = buildSteps(ctx, specs, numbered);
      retargetCopiedJumps(built);
      const nodes = built.map(step => step.node);

      const folderNode: CollectionItem = { id: crypto.randomUUID(), name: folderName, type: 'folder', item: nodes, ...folderDocs(args?.description) };
      await ctx.addCollectionItem(parent?.id ?? null, folderNode);
      // duplicateFrom é cópia fiel: leva também as marcas do Runner (Always run, espera).
      copyRunnerMarks(built.filter(b => b.duplicatedFromId).map(b => [b.duplicatedFromId!, b.node.id] as [string, string]));

      const check = validateFlow(nodes, envVariableNames(env), envCheckOptions(env, ctx));
      const warnings = built.flatMap((step, index) => step.warnings.map(w => `Step ${index + 1}: ${w}`));
      return {
        ok: true,
        folderId: folderNode.id,
        name: folderName,
        parent: parent?.name ?? null,
        steps: built.map((step, index) => ({
          position: index + 1,
          id: step.node.id,
          name: step.node.name,
          ...(step.source ? { source: step.source } : {}),
          ...(step.scriptsSource ? { scriptsFrom: step.scriptsSource } : {}),
        })),
        environment: env?.name ?? null,
        check,
        ...(check.missingVariables.length ? { variablesToCreate: check.missingVariables } : {}),
        ...(warnings.length ? { warnings } : {}),
        note:
          'Saved locally. Push to GitHub is still a manual action in the app. Not executed.' +
          checkNote(check, env?.name) +
          (env ? '' : ` ${NO_ENV_CHECK_NOTE}`),
      };
    }

    case 'create_flow_from_recipe': {
      const recipe = getRawRecipe(String(args?.id ?? ''));
      const answers = Object.fromEntries(
        Object.entries(jsonArg<Record<string, unknown>>(args?.answers, 'answers') ?? {}).map(([k, v]) => [k, String(v ?? '')])
      );
      const confirmedArg = jsonArg<unknown>(args?.confirmed, 'confirmed');
      const plan = planRecipe(recipe, AUTH_BLOCKS, answers, {
        overrides: jsonArg<Record<string, Record<string, unknown>>>(args?.overrides, 'overrides') ?? {},
        confirmed: Array.isArray(confirmedArg) ? confirmedArg.map(String) : [],
      });
      const dryRun = args?.dryRun === true;

      const blockers: string[] = [];
      if (plan.missingAnswers.length) {
        blockers.push(
          'Missing answers — ask the user (ONE round) and send them in "answers": ' +
            plan.missingAnswers
              .map(q => `${q.id}: ${q.question}${q.options.length ? ` [${q.options.join(' | ')}]` : ''}`)
              .join('; ')
        );
      }
      if (plan.unresolved.length) {
        blockers.push(
          `The source of ${plan.unresolved.map(s => `"${s}"`).join(', ')} depends on a choice the recipe does not resolve: send overrides {"<step name>": {"copyFrom": "<id or path>"}} (list_requests / search_requests), or {"skip": true}.`
        );
      }
      if (plan.needsConfirmation.length) {
        blockers.push(
          `Confirm the CONFIRMAR block (JSON paths) of ${plan.needsConfirmation.map(s => `"${s}"`).join(', ')} with get_example / get_last_run / the reference flow, then send them in "confirmed" (or a corrected postResponseScript in overrides). "Use the recommended" does not confirm a JSON path.`
        );
      }

      const parentRef = String(args?.parentFolderId ?? recipe.parentFolder ?? '');
      let parent: CollectionItem | null = null;
      if (parentRef) {
        try {
          parent = resolveTargetFolder(ctx, parentRef);
        } catch (e) {
          blockers.push(
            `Where to create it: ${(e as Error).message} Create that folder in the app, or send "parentFolderId" with another one (ask the user which).`
          );
        }
      }
      // Antes: environment não encontrado = check sem environment nenhum, e a entrega
      // mandava "criar" variáveis que o usuário já tem. Pedido e inexistente: recusa, como
      // nas outras ferramentas. O da receita fora deste workspace: usa o selecionado.
      let env: Environment | undefined;
      let environmentNote = '';
      if (args?.environment) {
        env = resolveEnvironment(ctx, String(args.environment));
        if (!env) throw new Error(`Environment "${args.environment}" not found.`);
      } else {
        const recipeEnv = String(recipe.environment ?? '').trim();
        env = recipeEnv ? resolveEnvironment(ctx, recipeEnv) : undefined;
        if (!env) {
          env = resolveEnvironment(ctx);
          if (env && recipeEnv) {
            environmentNote = `The recipe environment "${recipeEnv}" is not in this workspace; checked against "${env.name}" (the one selected in DevFlow).`;
          }
        }
      }
      const folderName = String(args?.name ?? '').trim() ||
        numberedFlowName(String(recipe.folderName ?? recipe.title ?? 'Flow NN'), (parent?.item ?? []).map(i => i.name));
      if (parent || !parentRef) {
        try {
          assertFreeFolderName(ctx, parent, folderName);
        } catch (e) {
          blockers.push((e as Error).message.replace(/ Nothing was created\.$/, ''));
        }
      }
      // Todo passo leva o número da posição final. O "NN - " que já vier no nome (bloco de
      // autenticação, `name` de override) sai: com um passo de auth pulado, sobravam dois "03".
      const numbered = (base: string, index: number) =>
        `${String(index + 1).padStart(2, '0')} - ${base.replace(/^\s*\d+\s*-\s*/, '')}`;

      // Resolve cada origem mesmo no dryRun: o plano mostra de onde cada passo vem.
      const resolved = plan.steps.map((planned, index) => {
        try {
          return { planned, step: buildSteps(ctx, [planned.spec], base => numbered(base, index), true)[0] };
        } catch (e) {
          return { planned, error: (e as Error).message.replace(/^Step 1: /, '').replace(/ Nothing was created\.$/, '') };
        }
      });
      const failures = resolved.filter(r => 'error' in r && r.error);
      const recipeWorkspace = String(recipe.workspace ?? '').trim();
      if (failures.length && recipeWorkspace && recipeWorkspace.toLowerCase() !== String(ctx.workspace ?? '').trim().toLowerCase()) {
        blockers.unshift(
          `This recipe is for the workspace "${recipeWorkspace}", but "${ctx.workspace}" is open in DevFlow: its source requests are not here. Ask the user to open "${recipeWorkspace}" in the app and call again.`
        );
      }
      for (const f of failures) {
        blockers.push(
          `Step "${f.planned.recipeName}": ${(f as { error: string }).error} Fix it with overrides {"${f.planned.recipeName}": {...}} — copyFrom (id or path), or scriptsFrom: null plus the scripts — or {"skip": true}.`
        );
      }

      const review = plan.steps
        .filter(s => s.status && !/^confirmad/i.test(s.status) && s.notes)
        .map(s => ({ step: s.recipeName, notes: s.notes }));
      if (plan.unusedAnswers.length) {
        review.push({
          step: '(answers)',
          notes:
            `Not applied automatically: ${plan.unusedAnswers.map(id => `${id} = "${answers[id]}"`).join(', ')}. ` +
            'Put them where the step notes say (e.g. route and passengers in the search body) with update_request on the created step.',
        });
      }
      const planRows = resolved.map((r, index) => ({
        position: index + 1,
        name: r.step?.node.name ?? numbered(r.planned.recipeName, index),
        source: r.step?.source ?? (r.step ? 'new request' : null),
        scriptsFrom: r.step?.scriptsSource,
        status: r.planned.status,
        ...('error' in r && r.error ? { error: r.error } : {}),
      }));

      if (dryRun || blockers.length) {
        return {
          ok: false,
          created: false,
          ...(dryRun ? { dryRun: true } : {}),
          folderName,
          parent: parent?.name ?? null,
          plan: planRows,
          ...(blockers.length ? { blockers } : {}),
          ...(review.length ? { review } : {}),
          ...(environmentNote ? { environmentNote } : {}),
          note: blockers.length
            ? 'Nothing was created. Resolve the blockers and call again.'
            : 'Dry run: nothing was created. Call again without dryRun to create it.',
        };
      }

      const built = resolved.map(r => r.step as BuiltStep);
      retargetCopiedJumps(built);
      const nodes = built.map(b => b.node);
      const folderNode: CollectionItem = { id: crypto.randomUUID(), name: folderName, type: 'folder', item: nodes, ...folderDocs(args?.description) };
      await ctx.addCollectionItem(parent?.id ?? null, folderNode);
      // duplicateFrom é cópia fiel: leva também as marcas do Runner (Always run, espera).
      copyRunnerMarks(built.filter(b => b.duplicatedFromId).map(b => [b.duplicatedFromId!, b.node.id] as [string, string]));
      const check = validateFlow(nodes, envVariableNames(env), envCheckOptions(env, ctx));
      const warnings = built.flatMap((b, index) => b.warnings.map(w => `Step ${index + 1}: ${w}`));
      const table = [
        '| Passo | Origem | Consome | Produz |',
        '|---|---|---|---|',
        ...check.steps.map((s, index) =>
          `| ${s.name} | ${built[index].source ?? 'nova'} | ${s.consumes.join(', ') || '—'} | ${s.produces.join(', ') || '—'} |`
        ),
      ].join('\n');
      return {
        ok: true,
        folderId: folderNode.id,
        name: folderName,
        parent: parent?.name ?? null,
        environment: env?.name ?? null,
        ...(environmentNote ? { environmentNote } : {}),
        recipe: String(recipe.id ?? ''),
        answers,
        steps: planRows.map((row, index) => ({ ...row, id: nodes[index].id })),
        check,
        deliveryTable: table,
        ...(check.missingVariables.length ? { variablesToCreate: check.missingVariables } : {}),
        ...(review.length ? { review } : {}),
        ...(warnings.length ? { warnings } : {}),
        note:
          'Created locally, NOT executed. Push to GitHub is still a manual action in the app.' +
          checkNote(check, env?.name) +
          (review.length ? ' Steps in "review" are not confirmed yet: check them with get_request on the created step.' : '') +
          (env ? '' : ` ${NO_ENV_CHECK_NOTE}`),
      };
    }

    default: {
      const theme = runThemeTool(name, args);
      if (theme) return theme;
      throw new Error(`Unknown tool "${name}".`);
    }
  }
}

// Passos do create_flow montados (ainda fora da árvore). Erro em qualquer um
// = nada é criado, e a mensagem diz qual passo.
function buildSteps(
  ctx: McpContext,
  specs: Record<string, unknown>[],
  numbered: (base: string, index: number) => string,
  fromRecipe = false
): BuiltStep[] {
  return specs.map((spec, index) => {
    try {
      return buildFlowStep(ctx.collections, spec ?? {}, base => numbered(base, index), {
        buildNew: buildRequestNode,
        mergeReferencePreRequest: fromRecipe,
      });
    } catch (e) {
      throw new Error(`Step ${index + 1}: ${(e as Error).message} Nothing was created.`);
    }
  });
}
