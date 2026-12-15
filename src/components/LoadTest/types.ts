// Espelha as structs Rust em src-tauri/src/load_test.rs (serde rename_all =
// "camelCase"). Mantenha os dois lados em sincronia manualmente — não há
// geração automática de tipos entre Rust e TS neste projeto.

export interface LoadTestKeyValue {
  key: string;
  value: string;
  enabled: boolean;
}

export interface LoadTestAuthConfig {
  type: string; // 'none' | 'bearer' | 'basic' | 'apikey'
  token?: string;
  username?: string;
  password?: string;
  key?: string;
  value?: string;
}

export interface LoadTestFlowStep {
  // Nome da request: identifica o passo nos erros de script do resumo.
  name?: string;
  method: string;
  url: string;
  pathParams: LoadTestKeyValue[];
  headers: LoadTestKeyValue[];
  // Headers automáticos que a request desligou (ver lib/defaultHeaders.ts).
  disabledDefaultHeaders?: string[];
  body?: string;
  auth?: LoadTestAuthConfig;
  // Pre-request (data dinâmica, zerar antes de criar, editar pm.request) e
  // post-response (correlação: gravar no envMap do VU pros próximos passos),
  // no mesmo runtime de scripts do Send/Runner. Antes o pre-request não ia.
  preRequestScript?: string;
  postResponseScript?: string;
}

export interface LoadTestStage {
  targetVus: number;
  durationSecs: number;
}

export type ThresholdMetric = 'p50' | 'p90' | 'p95' | 'p99' | 'avg' | 'min' | 'max' | 'errorRate' | 'rps' | 'checks';
export type ThresholdOperator = '<' | '<=' | '>' | '>=';

export interface LoadTestThreshold {
  metric: ThresholdMetric;
  operator: ThresholdOperator;
  value: number;
}

export interface LoadTestThresholdResult extends LoadTestThreshold {
  actual: number;
  passed: boolean;
  /** Não avaliado (ex. nenhuma request enviada): passed vem false e isto diz por quê. */
  note?: string;
}

export interface LoadTestConfig {
  flow: LoadTestFlowStep[];
  // Ambiente base — semeia o envMap de cada VU (cada um evolui o seu próprio
  // depois, via post-response script).
  environment: Record<string, string>;
  // Modo constante — usado só quando `stages` está ausente/vazio.
  vus?: number;
  durationSecs?: number;
  iterationsPerVu?: number;
  // Modo ramp — se presente e não-vazio, tem prioridade sobre vus/duration.
  stages?: LoadTestStage[];
  thresholds?: LoadTestThreshold[];
  timeoutSecs?: number;
  /** Teste pedido por um agente: só envia (e só segue redirect) pra estes endereços. */
  allowedOrigins?: string[];
}

export interface LoadTestSnapshot {
  testId: string;
  elapsedMs: number;
  vusActive: number;
  requestsTotal: number;
  requestsOk: number;
  requestsFailed: number;
  rpsCurrent: number;
  rpsAvg: number;
  latencyMinMs: number;
  latencyAvgMs: number;
  latencyMaxMs: number;
  latencyP50Ms: number;
  latencyP90Ms: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
  // Chave é o status code como string (ex: "200") ou o motivo de não ter
  // resposta: "timeout", "connection failed", "error", "invalid header" ou
  // "invalid method" (todos contam como falha — ver statusCodeIsFailure).
  statusCodes: Record<string, number>;
  // Scripts (pre-request ou post-response) que lançaram exceção, passaram do
  // tempo-limite ou não tiveram runtime — não abortam o teste, só sinalizam que
  // a correlação pode estar quebrada. Quais: scriptErrorSamples.
  scriptErrors: number;
  // Quais erros de script: até 5 distintos (passo, fase, mensagem) com a contagem.
  scriptErrorSamples?: LoadTestScriptError[];
  // pm.test dos scripts ("checks"): antes descartados. Opcionais: o histórico
  // antigo não tem.
  checksPassed?: number;
  checksFailed?: number;
  checkFailureSamples?: LoadTestCheckFailure[];
  thresholdResults: LoadTestThresholdResult[];
  done: boolean;
  // Parado antes do fim (Stop, painel fechado, cancelamento do MCP): os
  // thresholds vêm reprovados com nota "stopped early".
  stopped?: boolean;
}

export interface LoadTestCheckFailure {
  step: string;
  name: string;
  message: string;
  count: number;
}

export interface LoadTestScriptError {
  step: string;
  phase: 'pre-request' | 'post-response';
  message: string;
  count: number;
}

export type LoadTestMode = 'duration' | 'iterations' | 'ramp';

export const THRESHOLD_METRICS: ThresholdMetric[] = ['p50', 'p90', 'p95', 'p99', 'avg', 'min', 'max', 'errorRate', 'rps', 'checks'];
export const THRESHOLD_OPERATORS: ThresholdOperator[] = ['<', '<=', '>', '>='];

// ─── Fase 4: histórico de runs ─────────────────────────────────────────────
// Um registro por execução concluída (ou parada manualmente), guardado
// localmente (settings.json via save_local_store) por item.id, pra comparar
// runs anteriores da mesma request/pasta sem precisar re-configurar tudo.
export interface LoadTestRunRecord {
  id: string;
  itemId: string;
  itemName: string;
  startedAt: string; // ISO timestamp
  mode: LoadTestMode;
  config: LoadTestConfig;
  summary: LoadTestSnapshot;
  // Avisos de antes do start (ex.: token que vencia antes do fim do teste): ficam
  // com a run pra explicar o resultado depois (histórico, PDF).
  warnings?: string[];
}
