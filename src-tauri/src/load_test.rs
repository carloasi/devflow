// ─────────────────────────────────────────────────────────────────────────────
// Load Test — Fase 1 (VUs constantes) + Fase 2 (ramp por estágios + thresholds)
// + Fase 3 (fluxo com múltiplas requests e correlação via post-response script)
// ─────────────────────────────────────────────────────────────────────────────
// Motor de teste de carga rodando inteiramente no lado Rust (evita o overhead
// de IPC do Tauri por requisição, que inviabilizaria qualquer throughput real
// se orquestrado do frontend via invoke() repetido).
//
// O alvo do teste é sempre um `flow`: uma lista de 1+ requests. Cada VU roda
// o fluxo inteiro por iteração, na ordem, com seu PRÓPRIO envMap evoluindo —
// variáveis resolvidas ({{var}} e :pathParam) a cada request, não mais uma
// vez só no frontend, porque agora elas podem mudar no meio do fluxo.
//
// Duas engines internas, escolhidas automaticamente por request de config:
//
//   • Engine "simples" (rápida): usada quando o fluxo tem 1 request e nenhum
//     post-response script. Continua 100% async/tokio::spawn, sem nenhum
//     touch em QuickJS — preserva o throughput das Fases 1/2 intacto.
//
//   • Engine "fluxo" (Fase 3): usada quando há mais de uma request no fluxo
//     OU qualquer request tem post-response script. Cada VU roda numa thread
//     dedicada (tokio::task::spawn_blocking) com seu próprio QuickJS Runtime
//     +Context CRIADO UMA VEZ e reaproveitado por toda a vida do VU (não por
//     request) — isso é o "pool de contexto" que evita pagar o custo de
//     inicializar o interpretador a cada iteração. As chamadas HTTP dentro
//     dessa thread usam o mesmo reqwest::Client assíncrono de sempre, só que
//     via tokio::runtime::Handle::block_on (padrão recomendado pra chamar
//     código async de dentro de uma blocking task).
//
// Scripts: PRE-REQUEST e POST-RESPONSE, no mesmo runtime do Send/Runner
// (pm-bootstrap.js; ver ScriptEngine). Antes só o post-response rodava, numa
// versão mínima do pm.* — pm.test, moment e o pre-request ficavam de fora.
//
// Modos de carga (Fase 1/2) e thresholds (Fase 2) continuam funcionando
// exatamente igual, agora por cima do conceito de fluxo em vez de uma
// request fixa.

use base64::{engine::general_purpose, Engine as _};
use reqwest::cookie::CookieStore;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use rquickjs::{prelude::Func, CatchResultExt, Context, Runtime};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::task::JoinHandle;

use crate::{find_header_key, SslVerifyState};

// Guardas de sanidade — evita que a UI derrube o app pedindo algo absurdo.
const MAX_VUS: u32 = 2000;
// Motor de fluxo (scripts ou várias requests): cada VU é uma thread do pool de
// tarefas bloqueantes do tokio (máx. 512) com o runtime de scripts inteiro. Acima
// disso os VUs extras ficavam na fila — por duração, saíam sem enviar nada — e o
// painel mostrava como "ativos" VUs que nunca rodaram.
const MAX_FLOW_VUS: u32 = 500;
const MAX_DURATION_SECS: u64 = 3600;
const MAX_ITERATIONS_PER_VU: u32 = 100_000;
const MAX_STAGES: usize = 20;
const MAX_THRESHOLDS: usize = 10;
const MAX_FLOW_STEPS: usize = 30;
const DEFAULT_TIMEOUT_SECS: u64 = 30;
const TICK_INTERVAL: Duration = Duration::from_millis(500);
const RAMP_TICK: Duration = Duration::from_millis(200);
const SLOT_IDLE_POLL: Duration = Duration::from_millis(150);

// "checks": % dos pm.test que passaram (ver record_checks).
const VALID_METRICS: [&str; 10] = ["p50", "p90", "p95", "p99", "avg", "min", "max", "errorRate", "rps", "checks"];
const VALID_OPERATORS: [&str; 4] = ["<", "<=", ">", ">="];

// Mesma lista e regras de src/lib/defaultHeaders.ts (nome, valor, só com
// body?). Mudou lá, muda aqui.
const DEFAULT_HEADERS: [(&str, &str, bool); 5] = [
    ("User-Agent", "DevFlowRuntime/1.0.0", false),
    ("Accept", "*/*", false),
    ("Connection", "keep-alive", false),
    ("Cache-Control", "no-cache", false),
    ("Content-type", "application/json", true),
];

// Contador global só pra garantir test_id único mesmo em tese de dois starts
// disparados no mesmíssimo nanosegundo.
static LOAD_TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestKeyValue {
    pub key: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestAuthConfig {
    #[serde(rename = "type", default)]
    pub auth_type: String, // "none" | "bearer" | "basic" | "apikey"
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub value: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestFlowStep {
    // Nome da request na collection: identifica o passo nos erros de script.
    #[serde(default)]
    pub name: Option<String>,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub path_params: Vec<LoadTestKeyValue>,
    #[serde(default)]
    pub headers: Vec<LoadTestKeyValue>,
    // Headers automáticos que a request desligou (lib/defaultHeaders.ts).
    #[serde(default)]
    pub disabled_default_headers: Vec<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub auth: Option<LoadTestAuthConfig>,
    // Pre-request e post-response, no mesmo runtime de scripts do Send (ver ScriptEngine).
    #[serde(default)]
    pub pre_request_script: Option<String>,
    #[serde(default)]
    pub post_response_script: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestStage {
    pub target_vus: u32,
    pub duration_secs: u64,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestThreshold {
    // "p50" | "p90" | "p95" | "p99" | "avg" | "min" | "max" | "errorRate" | "rps"
    pub metric: String,
    // "<" | "<=" | ">" | ">="
    pub operator: String,
    pub value: f64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestThresholdResult {
    pub metric: String,
    pub operator: String,
    pub value: f64,
    pub actual: f64,
    pub passed: bool,
    /// Não avaliado (nenhuma request enviada): passed=false e isto diz por quê.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestConfig {
    pub flow: Vec<LoadTestFlowStep>,
    // Ambiente base — semeia o envMap de CADA VU (cada um evolui o seu depois,
    // via post-response script; não é compartilhado entre VUs).
    #[serde(default)]
    pub environment: HashMap<String, String>,
    // ── Modo constante (Fase 1) — usado só quando `stages` está ausente/vazio.
    #[serde(default)]
    pub vus: Option<u32>,
    #[serde(default)]
    pub duration_secs: Option<u64>,
    #[serde(default)]
    pub iterations_per_vu: Option<u32>,
    // ── Modo ramp (Fase 2) — se presente e não-vazio, tem prioridade total
    // sobre vus/duration_secs/iterations_per_vu.
    #[serde(default)]
    pub stages: Option<Vec<LoadTestStage>>,
    // ── Thresholds — funcionam nos dois modos.
    #[serde(default)]
    pub thresholds: Option<Vec<LoadTestThreshold>>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
    // Teste pedido por um agente (MCP): só envia pra estes endereços.
    #[serde(default)]
    pub allowed_origins: Option<Vec<String>>,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestSnapshot {
    pub test_id: String,
    pub elapsed_ms: u64,
    pub vus_active: u32,
    pub requests_total: u64,
    pub requests_ok: u64,
    pub requests_failed: u64,
    pub rps_current: f64,
    pub rps_avg: f64,
    pub latency_min_ms: f64,
    pub latency_avg_ms: f64,
    pub latency_max_ms: f64,
    pub latency_p50_ms: f64,
    pub latency_p90_ms: f64,
    pub latency_p95_ms: f64,
    pub latency_p99_ms: f64,
    // Chave é o status code como string (ex: "200", "404") ou o motivo de não
    // ter resposta: "timeout", "connection failed", "error" (outra falha de
    // rede), "invalid header" ou "invalid method" (a request nem saiu). String
    // porque HashMap<u16,_> em JSON é problemático demais pra confiar de olho.
    pub status_codes: HashMap<String, u64>,
    // Scripts (pre-request ou post-response) que lançaram exceção, passaram do
    // tempo-limite ou não tiveram runtime — não abortam o teste, só são contados
    // aqui pra o usuário perceber que a correlação pode estar quebrada mesmo com
    // requests "ok". Quais foram: script_error_samples.
    pub script_errors: u64,
    // Quais erros: até MAX_SCRIPT_ERROR_SAMPLES distintos (passo + fase +
    // mensagem), com quantas vezes cada um. Antes só havia a contagem, e em carga
    // não há console — "3200 script errors" sem por onde começar.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub script_error_samples: Vec<LoadTestScriptError>,
    // pm.test dos scripts (pre e post): antes eram avaliados e descartados — uma
    // API que devolvia 200 com erro de negócio no body aparecia com 0% de erro,
    // e o pm.test que pegaria isso falhava em silêncio.
    pub checks_passed: u64,
    pub checks_failed: u64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub check_failure_samples: Vec<LoadTestCheckFailure>,
    pub threshold_results: Vec<LoadTestThresholdResult>,
    pub done: bool,
    /// Parado antes do fim (Stop no painel, painel fechado, cancelamento do MCP).
    /// Antes o resumo de uma run parada aos 0,3 s de 30 s era igual ao de uma
    /// completa — o histórico mostrava ✓ e o PDF, o teste "aprovado".
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub stopped: bool,
}

// Estado global gerenciado pelo Tauri: mapeia test_id -> StopSignal.
// stop_load_test só sinaliza; os VUs param entre requests (a flag) e também
// no meio de uma request ou de um script em andamento (o aviso do StopSignal
// e o interruptor do runtime de scripts).
#[derive(Default)]
pub struct LoadTestRegistry(pub Mutex<HashMap<String, Arc<StopSignal>>>);

/// Parada do teste: a flag (conferida entre requests) e um aviso pra quem está
/// ESPERANDO uma resposta. Antes só havia a flag, e um VU preso numa request
/// lenta só via o Stop depois do timeout (30 s por padrão): o painel seguia
/// "rodando" e o resumo saía com o tempo total e o rps médio distorcidos.
pub struct StopSignal {
    flag: AtomicBool,
    tx: tokio::sync::watch::Sender<bool>,
}

impl StopSignal {
    pub fn new() -> Self {
        StopSignal { flag: AtomicBool::new(false), tx: tokio::sync::watch::channel(false).0 }
    }
    pub fn stop(&self) {
        self.flag.store(true, Ordering::Relaxed);
        self.tx.send_replace(true);
    }
    pub fn is_stopped(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }
    /// Termina quando o teste é parado (na hora, se já foi).
    pub async fn stopped(&self) {
        let mut rx = self.tx.subscribe();
        let _ = rx.wait_for(|stopped| *stopped).await;
    }
}

// Fim da duração (ou dos stages): a request que ainda está em andamento tem
// esta folga pra terminar; depois é cortada e não entra nas métricas (como o
// gracefulStop do k6). Antes esperava o timeout inteiro.
const DEADLINE_GRACE: Duration = Duration::from_secs(3);

/// Resultado de um envio: resposta, falha (rede/timeout) ou cortado pelo Stop/fim.
enum Sent {
    Response { status: u16, headers: HashMap<String, String>, body: String, elapsed_us: u64 },
    /// `kind`: "timeout", "connection failed" ou "error" — vira o código nos status.
    Failed { elapsed_us: u64, kind: &'static str },
    Cut,
}

/// Envia e lê a resposta, desistindo no Stop ou em `cut_at`. `want_body`: o
/// post-response precisa do corpo e dos headers; sem ele o corpo só é drenado
/// (devolve a conexão ao pool).
/// Erro de rede pelo tipo: antes tudo virava "error", e o resumo não dizia se o
/// servidor estava saturado (timeout) ou fora do ar / sem aceitar conexão.
fn failure_kind(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connection failed"
    } else {
        "error"
    }
}

// Cookies: o Send e o Runner usam um cookie jar; o teste de carga não tinha
// nenhum, e um fluxo com login por sessão (Set-Cookie) dava 401 em todo passo
// depois do login. Cada VU de fluxo tem o seu, zerado a cada iteração (como o
// k6): sessões não se misturam entre VUs, e cada iteração começa do zero, como
// uma rodada nova do fluxo. Cookie definido à mão no header da request ganha.
//
// O jar fica DENTRO do cliente HTTP (um por VU), como no Send: ele vê cada passo
// de um redirect. Antes era lido só da resposta final, e o login por formulário
// (POST /login → 302 com Set-Cookie → /home) perdia a sessão: 401 no passo seguinte.
#[derive(Default)]
pub(crate) struct IterationJar(std::sync::RwLock<reqwest::cookie::Jar>);

impl IterationJar {
    fn reset(&self) {
        if let Ok(mut jar) = self.0.write() {
            *jar = reqwest::cookie::Jar::default();
        }
    }
}

impl CookieStore for IterationJar {
    fn set_cookies(&self, cookie_headers: &mut dyn Iterator<Item = &HeaderValue>, url: &reqwest::Url) {
        if let Ok(jar) = self.0.read() {
            jar.set_cookies(cookie_headers, url);
        }
    }
    fn cookies(&self, url: &reqwest::Url) -> Option<HeaderValue> {
        self.0.read().ok().and_then(|jar| jar.cookies(url))
    }
}

/// Timeout das requests: o do config, se veio; senão o de Settings > Network,
/// como o Send (0 = sem limite). Antes era sempre 30 s: uma API lenta que passava
/// no Send dava timeout em tudo sob carga (e um timeout curto configurado era
/// ignorado). Sem limite não trava o teste: o Stop e o fim cortam a request.
fn request_timeout(explicit_secs: Option<u64>, settings_ms: Option<u64>) -> Option<Duration> {
    match (explicit_secs, settings_ms) {
        (Some(secs), _) => Some(Duration::from_secs(secs)),
        (None, Some(0)) => None,
        (None, Some(ms)) => Some(Duration::from_millis(ms)),
        (None, None) => Some(Duration::from_secs(DEFAULT_TIMEOUT_SECS)),
    }
}

/// Como montar o cliente HTTP do teste (SSL e timeout do app). O motor simples
/// usa um cliente só; cada VU de fluxo monta o seu, com o próprio cookie jar.
#[derive(Clone)]
pub(crate) struct HttpConfig {
    pub verify_ssl: bool,
    /// None = sem limite (Settings > Network com 0, como no Send).
    pub timeout: Option<Duration>,
    /// Teste pedido por um agente: os endereços que o usuário liberou (None = sem limite).
    pub allowed_origins: Option<Vec<String>>,
}

impl Default for HttpConfig {
    fn default() -> Self {
        HttpConfig { verify_ssl: true, timeout: Some(Duration::from_secs(DEFAULT_TIMEOUT_SECS)), allowed_origins: None }
    }
}

/// Código com que conta a request que não saiu: o endereço não foi liberado.
const ADDRESS_NOT_APPROVED: &str = "address not approved";

impl HttpConfig {
    /// A URL final (os scripts podem tê-la trocado) vai pra um endereço liberado?
    fn allows(&self, url: &str) -> bool {
        match &self.allowed_origins {
            None => true,
            Some(allowed) => reqwest::Url::parse(url).map_or(false, |u| allowed.contains(&crate::origin_of(&u))),
        }
    }

    fn client(&self, jar: Option<Arc<IterationJar>>) -> Result<reqwest::Client, String> {
        let mut builder = reqwest::Client::builder().danger_accept_invalid_certs(!self.verify_ssl);
        if let Some(timeout) = self.timeout {
            builder = builder.timeout(timeout);
        }
        if let Some(allowed) = &self.allowed_origins {
            builder = builder.redirect(crate::allowed_redirects(allowed.clone()));
        }
        if let Some(jar) = jar {
            builder = builder.cookie_provider(jar);
        }
        builder.build().map_err(|e| e.to_string())
    }
}

async fn send_until(
    builder: reqwest::RequestBuilder,
    want_body: bool,
    stop: &StopSignal,
    cut_at: Option<Instant>,
) -> Sent {
    let work = async {
        let t0 = Instant::now();
        match builder.send().await {
            Ok(resp) => {
                let elapsed_us = t0.elapsed().as_micros() as u64;
                let status = resp.status().as_u16();
                let mut headers = HashMap::new();
                let body = if want_body {
                    headers = crate::response_headers_map(resp.headers());
                    resp.text().await.unwrap_or_default()
                } else {
                    let _ = resp.bytes().await;
                    String::new()
                };
                Sent::Response { status, headers, body, elapsed_us }
            }
            Err(e) => Sent::Failed { elapsed_us: t0.elapsed().as_micros() as u64, kind: failure_kind(&e) },
        }
    };
    let cut = async {
        match cut_at {
            Some(at) => tokio::time::sleep_until(at.into()).await,
            None => std::future::pending::<()>().await,
        }
    };
    tokio::select! {
        sent = work => sent,
        _ = stop.stopped() => Sent::Cut,
        _ = cut => Sent::Cut,
    }
}

/// Request que não saiu (header ou método inválido): conta como falha, com o
/// motivo nos status ("invalid header", "invalid method") pra aparecer no resumo.
fn record_not_sent(agg: &Aggregator, code: &str) {
    agg.requests_total.fetch_add(1, Ordering::Relaxed);
    agg.requests_failed.fetch_add(1, Ordering::Relaxed);
    if let Ok(mut codes) = agg.status_codes.lock() {
        *codes.entry(code.to_string()).or_insert(0) += 1;
    }
}

/// Conta um envio nas métricas. Cortado não conta: não é uma medida do servidor.
fn record_sent(agg: &Aggregator, sent: &Sent) {
    let (status, elapsed_us, code) = match sent {
        Sent::Response { status, elapsed_us, .. } => (Some(*status), *elapsed_us, status.to_string()),
        Sent::Failed { elapsed_us, kind } => (None, *elapsed_us, kind.to_string()),
        Sent::Cut => return,
    };
    agg.requests_total.fetch_add(1, Ordering::Relaxed);
    agg.latencies.record(elapsed_us);
    if counts_as_failure(status) {
        agg.requests_failed.fetch_add(1, Ordering::Relaxed);
    } else {
        agg.requests_ok.fetch_add(1, Ordering::Relaxed);
    }
    if let Ok(mut codes) = agg.status_codes.lock() {
        *codes.entry(code).or_insert(0) += 1;
    }
}

// ── Histograma de latência (tamanho fixo, sem lock) ─────────────────────────
// Antes: um Vec com o tempo de TODAS as requests, nunca esvaziado, copiado e
// ordenado a cada tick (500 ms) pra calcular os percentis — num teste longo e
// rápido, milhões de valores copiados duas vezes por segundo, com o Vec travado
// e os VUs esperando pra registrar o próprio tempo (o teste medindo o motor).
// Agora: faixas logarítmicas de ~1% (1 µs a ~1 h), cada uma um contador
// atômico. Percentil com erro de ~1%, como o k6; mínimo, máximo e média exatos.
const HIST_GROWTH: f64 = 1.01;
const HIST_BUCKETS: usize = 2_200; // 1.01^2200 µs ≈ 3,1e9 µs ≈ 52 min (acima disso cai na última)

pub(crate) struct LatencyHistogram {
    buckets: Vec<AtomicU64>,
    count: AtomicU64,
    sum_us: AtomicU64,
    min_us: AtomicU64,
    max_us: AtomicU64,
}

impl LatencyHistogram {
    pub(crate) fn new() -> Self {
        LatencyHistogram {
            buckets: (0..HIST_BUCKETS).map(|_| AtomicU64::new(0)).collect(),
            count: AtomicU64::new(0),
            sum_us: AtomicU64::new(0),
            min_us: AtomicU64::new(u64::MAX),
            max_us: AtomicU64::new(0),
        }
    }

    fn bucket_of(us: u64) -> usize {
        if us <= 1 {
            return 0;
        }
        (((us as f64).ln() / HIST_GROWTH.ln()) as usize).min(HIST_BUCKETS - 1)
    }

    pub(crate) fn record(&self, us: u64) {
        self.buckets[Self::bucket_of(us)].fetch_add(1, Ordering::Relaxed);
        self.count.fetch_add(1, Ordering::Relaxed);
        self.sum_us.fetch_add(us, Ordering::Relaxed);
        self.min_us.fetch_min(us, Ordering::Relaxed);
        self.max_us.fetch_max(us, Ordering::Relaxed);
    }

    /// (min, média, max) em ms; zeros sem nenhuma amostra.
    pub(crate) fn min_avg_max_ms(&self) -> (f64, f64, f64) {
        let count = self.count.load(Ordering::Relaxed);
        if count == 0 {
            return (0.0, 0.0, 0.0);
        }
        (
            self.min_us.load(Ordering::Relaxed) as f64 / 1000.0,
            self.sum_us.load(Ordering::Relaxed) as f64 / count as f64 / 1000.0,
            self.max_us.load(Ordering::Relaxed) as f64 / 1000.0,
        )
    }

    /// Percentil p (0–100) em ms: o meio (geométrico) da faixa onde ele cai,
    /// dentro de [min, max].
    pub(crate) fn percentile_ms(&self, p: f64) -> f64 {
        let count = self.count.load(Ordering::Relaxed);
        if count == 0 {
            return 0.0;
        }
        // Mesma posição do cálculo antigo: round(p * (n - 1)), contando de 1.
        let rank = ((p / 100.0) * (count as f64 - 1.0)).round() as u64 + 1;
        let mut seen = 0u64;
        for (i, bucket) in self.buckets.iter().enumerate() {
            seen += bucket.load(Ordering::Relaxed);
            if seen >= rank {
                let mid = if i == 0 { 1.0 } else { HIST_GROWTH.powf(i as f64 + 0.5) };
                let min = self.min_us.load(Ordering::Relaxed) as f64;
                let max = self.max_us.load(Ordering::Relaxed) as f64;
                return mid.clamp(min, max) / 1000.0;
            }
        }
        self.max_us.load(Ordering::Relaxed) as f64 / 1000.0
    }
}

struct Aggregator {
    requests_total: AtomicU64,
    requests_ok: AtomicU64,
    requests_failed: AtomicU64,
    script_errors: AtomicU64,
    script_error_samples: Mutex<Vec<LoadTestScriptError>>,
    checks_passed: AtomicU64,
    checks_failed: AtomicU64,
    check_failure_samples: Mutex<Vec<LoadTestCheckFailure>>,
    latencies: LatencyHistogram,
    status_codes: Mutex<HashMap<String, u64>>,
    vus_active: AtomicU32,
}

impl Aggregator {
    fn new() -> Self {
        Aggregator {
            requests_total: AtomicU64::new(0),
            requests_ok: AtomicU64::new(0),
            requests_failed: AtomicU64::new(0),
            script_errors: AtomicU64::new(0),
            script_error_samples: Mutex::new(Vec::new()),
            checks_passed: AtomicU64::new(0),
            checks_failed: AtomicU64::new(0),
            check_failure_samples: Mutex::new(Vec::new()),
            latencies: LatencyHistogram::new(),
            status_codes: Mutex::new(HashMap::new()),
            vus_active: AtomicU32::new(0),
        }
    }
}

// ── Resolução de {{variáveis}} e :pathParams — feita em Rust, por request,
// porque agora o envMap evolui por VU durante o fluxo (não dá mais pra
// resolver uma vez só no frontend como nas Fases 1/2). Implementação manual
// (sem crate de regex) pra não adicionar dependência nova.
// Mesma regra do Send (src/lib/resolveVariables.ts). Antes eram uma passada só
// e sem variáveis dinâmicas: base = "{{protocol}}://api" saía com
// "{{protocol}}" literal (100% de erro de rede num fluxo que passa no Send), e
// {{$guid}} ia como texto — toda criação "com id único" mandava o mesmo texto.
const MAX_TEMPLATE_PASSES: usize = 10;

/// Uma passada: troca cada {{nome}} por `value(nome)`; o que der None fica como está.
fn replace_vars(text: &str, mut value: impl FnMut(&str) -> Option<String>) -> (String, bool) {
    let mut result = String::with_capacity(text.len());
    let mut rest = text;
    let mut changed = false;
    while let Some(start) = rest.find("{{") {
        result.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        let Some(end) = after_open.find("}}") else {
            result.push_str(&rest[start..]);
            return (result, changed);
        };
        match value(after_open[..end].trim()) {
            Some(v) => {
                result.push_str(&v);
                changed = true;
            }
            None => result.push_str(&rest[start..start + 2 + end + 2]),
        }
        rest = &after_open[end + 2..];
    }
    result.push_str(rest);
    (result, changed)
}

fn resolve_template(text: &str, env: &HashMap<String, String>) -> String {
    let mut result = text.to_string();
    // Várias passadas: o valor de uma variável pode trazer outra. O limite evita
    // laço em referência circular (a = "{{b}}", b = "{{a}}").
    for _ in 0..MAX_TEMPLATE_PASSES {
        let (next, changed) = replace_vars(&result, |key| env.get(key).cloned());
        result = next;
        if !changed {
            break;
        }
    }
    // O que sobrou e é dinâmica conhecida ganha valor — um NOVO a cada
    // ocorrência, a cada request (cada VU e iteração tem o seu $guid). Uma
    // variável do environment com o mesmo nome já ganhou acima.
    replace_vars(&result, dynamic_variable).0
}

const DYNAMIC_VARIABLES: [&str; 5] = ["$guid", "$randomUUID", "$timestamp", "$isoTimestamp", "$randomInt"];

fn dynamic_variable(name: &str) -> Option<String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    match name {
        "$guid" | "$randomUUID" => Some(random_uuid_v4()),
        "$timestamp" => Some(now.as_secs().to_string()),
        "$isoTimestamp" => Some(iso_timestamp(now)),
        "$randomInt" => Some((random_u64() % 1001).to_string()),
        _ => None,
    }
}

/// Aleatório sem dependência nova: cada RandomState nasce com chaves aleatórias
/// do sistema; o contador garante valores diferentes mesmo no mesmo instante.
fn random_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
    hasher.finish()
}

fn random_uuid_v4() -> String {
    let mut b = [0u8; 16];
    b[..8].copy_from_slice(&random_u64().to_le_bytes());
    b[8..].copy_from_slice(&random_u64().to_le_bytes());
    b[6] = (b[6] & 0x0f) | 0x40; // versão 4
    b[8] = (b[8] & 0x3f) | 0x80; // variante RFC 4122
    let hex: String = b.iter().map(|x| format!("{:02x}", x)).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// Igual ao Date.toISOString() do JS: 2026-12-02T10:00:00.123Z (UTC).
fn iso_timestamp(since_epoch: Duration) -> String {
    let secs = since_epoch.as_secs();
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Dias desde 1970-01-01 → data civil (algoritmo de Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year,
        month,
        day,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60,
        since_epoch.subsec_millis()
    )
}

fn resolve_path_params(url: &str, params: &[LoadTestKeyValue]) -> String {
    let chars: Vec<char> = url.chars().collect();
    let mut result = String::with_capacity(url.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == ':' {
            let mut j = i + 1;
            while j < chars.len() && (chars[j].is_ascii_alphanumeric() || chars[j] == '_') {
                j += 1;
            }
            if j > i + 1 {
                let name: String = chars[i + 1..j].iter().collect();
                if let Some(found) = params.iter().find(|p| p.key == name && p.enabled) {
                    result.push_str(&found.value);
                    i = j;
                    continue;
                }
            }
        }
        result.push(chars[i]);
        i += 1;
    }
    result
}

// user_authorization: já existe um Authorization escrito à mão nos headers
// do step. Bearer/Basic não pisam nele — mesma regra do Send
// (lib/defaultHeaders.ts): sem isso, editar o header na tabela não tinha
// efeito nenhum, porque essa camada sempre reescrevia por cima com o token
// antigo da aba Authorization.
fn apply_auth(headers: &mut HashMap<String, String>, auth: &Option<LoadTestAuthConfig>, env: &HashMap<String, String>, user_authorization: bool) {
    let Some(auth) = auth else { return };
    match auth.auth_type.as_str() {
        "bearer" => {
            if user_authorization {
                return;
            }
            if let Some(token) = &auth.token {
                if !token.trim().is_empty() {
                    headers.insert("Authorization".to_string(), format!("Bearer {}", resolve_template(token, env)));
                }
            }
        }
        "basic" => {
            if user_authorization {
                return;
            }
            let user = auth.username.as_deref().map(|u| resolve_template(u, env)).unwrap_or_default();
            let pass = auth.password.as_deref().map(|p| resolve_template(p, env)).unwrap_or_default();
            let encoded = general_purpose::STANDARD.encode(format!("{}:{}", user, pass));
            headers.insert("Authorization".to_string(), format!("Basic {}", encoded));
        }
        "apikey" => {
            if let (Some(key), Some(value)) = (&auth.key, &auth.value) {
                let key = resolve_template(key, env).trim().to_string();
                if !key.is_empty() {
                    headers.insert(key, resolve_template(value, env));
                }
            }
        }
        _ => {}
    }
}

// Resolve um step do fluxo (método, URL, headers, body) contra o envMap
// ATUAL do VU — chamado a cada request, não uma vez só.
// Headers: Err(nome) quando um não pode ir na rede (quebra de linha no valor,
// espaço no nome…). Antes era descartado em silêncio — um {{token}} com "\n" no
// fim tirava o Authorization e o teste dava 401 em massa sem pista; o Send
// mostra "Valor de header inválido". Espaços e quebras nas PONTAS do valor
// (token copiado de arquivo, gravado por script) são tirados antes, como o
// servidor faria de qualquer forma.
fn resolve_step(step: &LoadTestFlowStep, env: &HashMap<String, String>) -> (Result<reqwest::Method, String>, String, Result<HeaderMap, String>, Option<String>) {
    to_wire(resolve_request(step, env))
}

/// O request como vai na rede, com os headers ainda em texto (nome como o
/// usuário escreveu): é o que os scripts veem em pm.request, como no Send.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct ResolvedRequest {
    pub method: String,
    pub url: String,
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
}

fn resolve_request(step: &LoadTestFlowStep, env: &HashMap<String, String>) -> ResolvedRequest {
    let path_resolved = resolve_path_params(&step.url, &step.path_params);
    let url = resolve_template(&path_resolved, env);

    let body = step.body.as_ref().map(|b| resolve_template(b, env));
    let has_body = body.as_deref().map_or(false, |b| !b.trim().is_empty());

    // Padrões → headers da request → auth, cada camada substituindo a
    // anterior SEM diferenciar maiúsculas/minúsculas. Antes o HashMap tinha
    // "Content-type" (padrão) e "Content-Type" (usuário) como chaves
    // diferentes e qual dos dois ia pro HeaderMap dependia da ordem de
    // iteração do HashMap — ou seja, aleatório.
    let mut header_strings: HashMap<String, String> = HashMap::new();
    for (k, v, only_with_body) in DEFAULT_HEADERS.iter() {
        let disabled = step.disabled_default_headers.iter().any(|d| d.eq_ignore_ascii_case(k));
        if disabled || (*only_with_body && !has_body) {
            continue;
        }
        header_strings.insert((*k).to_string(), (*v).to_string());
    }
    for h in &step.headers {
        // O nome também aceita {{variável}} e sai sem espaço nas pontas, como no
        // Send (lib/defaultHeaders.ts): "Content-Type " não substituía o padrão.
        let key = resolve_template(&h.key, env).trim().to_string();
        if h.enabled && !key.is_empty() {
            header_strings.retain(|existing, _| !existing.eq_ignore_ascii_case(&key));
            header_strings.insert(key, resolve_template(&h.value, env));
        }
    }
    let user_authorization = header_strings.keys().any(|k| k.eq_ignore_ascii_case("authorization"));
    let mut auth_headers: HashMap<String, String> = HashMap::new();
    apply_auth(&mut auth_headers, &step.auth, env, user_authorization);
    for (k, v) in auth_headers {
        header_strings.retain(|existing, _| !existing.eq_ignore_ascii_case(&k));
        header_strings.insert(k, v);
    }

    ResolvedRequest { method: step.method.clone(), url, headers: header_strings, body }
}

fn to_wire(request: ResolvedRequest) -> (Result<reqwest::Method, String>, String, Result<HeaderMap, String>, Option<String>) {
    let mut header_map = HeaderMap::new();
    let mut invalid: Option<String> = None;
    for (k, v) in &request.headers {
        let k = k.trim();
        if k.eq_ignore_ascii_case("accept-encoding") {
            continue;
        }
        match (HeaderName::from_bytes(k.as_bytes()), crate::header_value(v)) {
            (Ok(name), Some(val)) => {
                header_map.insert(name, val);
            }
            _ => {
                invalid.get_or_insert_with(|| k.to_string());
            }
        }
    }

    // Método inválido (um pre-request que pôs espaço em pm.request.method): antes
    // virava GET em silêncio; o Send recusa com "Método HTTP inválido".
    let method = reqwest::Method::from_bytes(request.method.trim().to_uppercase().as_bytes()).map_err(|_| request.method.clone());

    (method, request.url, invalid.map_or(Ok(header_map), Err), request.body)
}

/// % dos pm.test que passaram; None se nenhum rodou.
fn checks_pass_rate(snap: &LoadTestSnapshot) -> Option<f64> {
    let total = snap.checks_passed + snap.checks_failed;
    (total > 0).then(|| snap.checks_passed as f64 / total as f64 * 100.0)
}

fn evaluate_thresholds(thresholds: &[LoadTestThreshold], snap: &LoadTestSnapshot) -> Vec<LoadTestThresholdResult> {
    thresholds
        .iter()
        .map(|t| {
            let error_rate = if snap.requests_total > 0 {
                (snap.requests_failed as f64 / snap.requests_total as f64) * 100.0
            } else {
                0.0
            };
            let actual = match t.metric.as_str() {
                "p50" => snap.latency_p50_ms,
                "p90" => snap.latency_p90_ms,
                "p95" => snap.latency_p95_ms,
                "p99" => snap.latency_p99_ms,
                "avg" => snap.latency_avg_ms,
                "min" => snap.latency_min_ms,
                "max" => snap.latency_max_ms,
                "rps" => snap.rps_avg,
                "errorRate" => error_rate,
                "checks" => checks_pass_rate(snap).unwrap_or(0.0),
                _ => 0.0,
            };
            let passed = match t.operator.as_str() {
                "<" => actual < t.value,
                "<=" => actual <= t.value,
                ">" => actual > t.value,
                ">=" => actual >= t.value,
                _ => false,
            };
            // Sem nenhuma request, latência e taxa de erro ficam 0 e um
            // "p95 < 800" ou "errorRate < 1" passava. Não avaliado = não passou.
            // Run parada antes do fim: o que foi medido não é o teste pedido.
            let note = if snap.requests_total == 0 {
                Some("not evaluated: no request was sent".to_string())
            } else if snap.stopped {
                Some("not evaluated: the test was stopped early".to_string())
            } else if t.metric == "checks" && checks_pass_rate(snap).is_none() {
                Some("not evaluated: no pm.test ran".to_string())
            } else {
                None
            };
            LoadTestThresholdResult {
                metric: t.metric.clone(),
                operator: t.operator.clone(),
                value: t.value,
                actual,
                passed: passed && note.is_none(),
                note,
            }
        })
        .collect()
}

/// Resumo final: `stopped` marca a run e tira a aprovação dos thresholds.
fn final_summary(
    test_id: &str,
    agg: &Aggregator,
    started_at: Instant,
    thresholds: &[LoadTestThreshold],
    stopped: bool,
) -> LoadTestSnapshot {
    let mut summary = build_snapshot(test_id, agg, started_at, true, thresholds);
    summary.rps_current = summary.rps_avg;
    summary.stopped = stopped;
    summary.threshold_results = evaluate_thresholds(thresholds, &summary);
    summary
}

fn build_snapshot(
    test_id: &str,
    agg: &Aggregator,
    started_at: Instant,
    done: bool,
    thresholds: &[LoadTestThreshold],
) -> LoadTestSnapshot {
    let total = agg.requests_total.load(Ordering::Relaxed);
    let ok = agg.requests_ok.load(Ordering::Relaxed);
    let failed = agg.requests_failed.load(Ordering::Relaxed);
    let elapsed = started_at.elapsed();
    let elapsed_secs = elapsed.as_secs_f64().max(0.001);

    let (min, avg, max) = agg.latencies.min_avg_max_ms();

    let mut snapshot = LoadTestSnapshot {
        test_id: test_id.to_string(),
        elapsed_ms: elapsed.as_millis() as u64,
        vus_active: agg.vus_active.load(Ordering::Relaxed),
        requests_total: total,
        requests_ok: ok,
        requests_failed: failed,
        rps_current: 0.0, // preenchido pelo ticker (delta entre ticks)
        rps_avg: total as f64 / elapsed_secs,
        latency_min_ms: min,
        latency_avg_ms: avg,
        latency_max_ms: max,
        latency_p50_ms: agg.latencies.percentile_ms(50.0),
        latency_p90_ms: agg.latencies.percentile_ms(90.0),
        latency_p95_ms: agg.latencies.percentile_ms(95.0),
        latency_p99_ms: agg.latencies.percentile_ms(99.0),
        status_codes: agg.status_codes.lock().unwrap().clone(),
        script_errors: agg.script_errors.load(Ordering::Relaxed),
        script_error_samples: agg.script_error_samples.lock().map(|s| s.clone()).unwrap_or_default(),
        checks_passed: agg.checks_passed.load(Ordering::Relaxed),
        checks_failed: agg.checks_failed.load(Ordering::Relaxed),
        check_failure_samples: agg.check_failure_samples.lock().map(|s| s.clone()).unwrap_or_default(),
        threshold_results: Vec::new(),
        done,
        stopped: false,
    };

    snapshot.threshold_results = evaluate_thresholds(thresholds, &snapshot);
    snapshot
}

const ALL_STAGES_ZERO: &str = "Every stage has 0 VUs — nothing would be sent. Set a target above 0 in at least one stage.";

fn validate_stages(stages: &[LoadTestStage]) -> Result<(), String> {
    if stages.is_empty() {
        return Err("Add at least one stage.".to_string());
    }
    if stages.len() > MAX_STAGES {
        return Err(format!("Limited to {} stages.", MAX_STAGES));
    }
    let mut total: u64 = 0;
    for stage in stages {
        if stage.target_vus > MAX_VUS {
            return Err(format!("Stage target VUs limited to {}.", MAX_VUS));
        }
        total = total.saturating_add(stage.duration_secs);
    }
    if total == 0 {
        return Err("Stages must add up to more than zero seconds.".to_string());
    }
    // Todos com 0 VUs: o teste rodava a duração inteira sem enviar nada.
    if stages.iter().all(|s| s.target_vus == 0) {
        return Err(ALL_STAGES_ZERO.to_string());
    }
    if total > MAX_DURATION_SECS {
        return Err(format!("Total stages duration limited to {} seconds.", MAX_DURATION_SECS));
    }
    Ok(())
}

fn validate_thresholds(thresholds: &[LoadTestThreshold]) -> Result<(), String> {
    if thresholds.len() > MAX_THRESHOLDS {
        return Err(format!("Limited to {} thresholds.", MAX_THRESHOLDS));
    }
    for t in thresholds {
        if !VALID_METRICS.contains(&t.metric.as_str()) {
            return Err(format!("Unknown threshold metric '{}'.", t.metric));
        }
        if !VALID_OPERATORS.contains(&t.operator.as_str()) {
            return Err(format!("Unknown threshold operator '{}'.", t.operator));
        }
    }
    Ok(())
}

// Alvo de VUs ativos no instante `elapsed`, interpolando linearmente dentro
// do estágio corrente (rampa suave, igual ao executor "ramping-vus" do k6).
// Estágio de duração zero = salto instantâneo pro alvo dele.
fn compute_ramp_target(stages: &[LoadTestStage], elapsed: Duration) -> u32 {
    let mut stage_start = Duration::ZERO;
    let mut prev_target: u32 = 0;

    for stage in stages {
        let stage_duration = Duration::from_secs(stage.duration_secs);
        let stage_end = stage_start + stage_duration;

        if stage_duration.is_zero() {
            if elapsed < stage_end || elapsed == stage_start {
                return stage.target_vus;
            }
        } else if elapsed < stage_end {
            let progress = ((elapsed.saturating_sub(stage_start)).as_secs_f64() / stage_duration.as_secs_f64())
                .clamp(0.0, 1.0);
            let interpolated = prev_target as f64 + (stage.target_vus as f64 - prev_target as f64) * progress;
            return interpolated.round() as u32;
        }

        stage_start = stage_end;
        prev_target = stage.target_vus;
    }

    stages.last().map(|s| s.target_vus).unwrap_or(0)
}

fn total_stages_duration(stages: &[LoadTestStage]) -> Duration {
    stages.iter().fold(Duration::ZERO, |acc, s| acc + Duration::from_secs(s.duration_secs))
}

/// VUs do motor de fluxo: no máximo MAX_FLOW_VUS rodando ao mesmo tempo (ver a constante).
fn check_flow_vus(flow: &[LoadTestFlowStep], vus: Option<u32>, stages: &[LoadTestStage]) -> Result<(), String> {
    if !needs_flow_engine(flow) {
        return Ok(());
    }
    let peak = stages.iter().map(|s| s.target_vus).max().unwrap_or(0).max(vus.unwrap_or(0));
    if peak > MAX_FLOW_VUS {
        return Err(format!(
            "With scripts or a multi-request flow, at most {} VUs run at the same time (got {}). Use fewer VUs, or a single request without scripts (up to {}).",
            MAX_FLOW_VUS, peak, MAX_VUS
        ));
    }
    Ok(())
}

// VUs de fluxo rodando no app TODO: o limite de 500 era por teste, mas todos os
// testes dividem o mesmo pool de threads (512). Com o painel rodando 500 e o MCP
// iniciando outro de 500, ~488 VUs do segundo ficavam na fila (por duração,
// terminavam sem enviar nada) e o painel os mostrava "ativos".
static ACTIVE_FLOW_VUS: AtomicU32 = AtomicU32::new(0);

/// VUs reservados por um teste; devolvidos quando ele termina (Drop).
pub(crate) struct FlowVuReservation(u32);

impl Drop for FlowVuReservation {
    fn drop(&mut self) {
        if self.0 > 0 {
            ACTIVE_FLOW_VUS.fetch_sub(self.0, Ordering::SeqCst);
        }
    }
}

/// VUs com script em uso no app agora: o painel e o MCP conferem antes do login
/// (antes a recusa por "outro teste está usando" só vinha no start, depois do
/// login e do token gravado). O start continua conferindo: é ele que reserva.
#[tauri::command]
pub fn load_test_flow_vus_in_use() -> u32 {
    ACTIVE_FLOW_VUS.load(Ordering::SeqCst)
}

fn reserve_flow_vus(vus: u32) -> Result<FlowVuReservation, String> {
    if vus == 0 {
        return Ok(FlowVuReservation(0));
    }
    ACTIVE_FLOW_VUS
        .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |running| {
            (running + vus <= MAX_FLOW_VUS).then_some(running + vus)
        })
        .map(|_| FlowVuReservation(vus))
        .map_err(|running| {
            format!(
                "Another load test with scripts or a multi-request flow is running with {} VUs: at most {} such VUs run at the same time in the app (this one needs {}). Wait for it to finish, stop it, or use fewer VUs.",
                running, MAX_FLOW_VUS, vus
            )
        })
}

fn needs_flow_engine(flow: &[LoadTestFlowStep]) -> bool {
    flow.len() > 1 || flow.iter().any(|s| s.post_response_script.is_some() || s.pre_request_script.is_some())
}

// ── Ticker + finalização — compartilhados por todos os modos/engines ───────
// A condição de parada da UI (evento "load-test-done") é sempre "todas as
// tasks de VU terminaram", nunca inferida de vus_active — isso evita uma
// classe inteira de bugs de sincronia entre os modos.
/// RPS entre duas atualizações, pelo tempo que de fato passou. Antes dividia
/// pelos 500 ms planejados, mas o intervalo real é sempre maior (a espera, mais
/// montar e mandar o resumo; com a máquina carregada, bem maior) — o gráfico
/// mostrava um RPS inflado na mesma proporção.
fn rps_between(previous_total: u64, total: u64, elapsed: Duration) -> f64 {
    total.saturating_sub(previous_total) as f64 / elapsed.as_secs_f64().max(0.001)
}

fn spawn_monitor(
    app: AppHandle,
    agg: Arc<Aggregator>,
    test_id: String,
    started_at: Instant,
    thresholds: Vec<LoadTestThreshold>,
    vu_handles: Vec<JoinHandle<()>>,
    stop: Arc<StopSignal>,
    reservation: FlowVuReservation,
) {
    let test_finished = Arc::new(AtomicBool::new(false));

    {
        let app = app.clone();
        let agg = Arc::clone(&agg);
        let test_id = test_id.clone();
        let thresholds = thresholds.clone();
        let test_finished = Arc::clone(&test_finished);

        tokio::spawn(async move {
            let mut last_total: u64 = 0;
            let mut last_at = started_at;
            loop {
                tokio::time::sleep(TICK_INTERVAL).await;

                let mut snapshot = build_snapshot(&test_id, &agg, started_at, false, &thresholds);
                let current_total = snapshot.requests_total;
                let now = Instant::now();
                snapshot.rps_current = rps_between(last_total, current_total, now.duration_since(last_at));
                last_total = current_total;
                last_at = now;

                let _ = app.emit("load-test-progress", snapshot);

                if test_finished.load(Ordering::Relaxed) {
                    break;
                }
            }
        });
    }

    {
        let app = app.clone();
        let agg = Arc::clone(&agg);
        let test_id = test_id.clone();
        let thresholds = thresholds.clone();
        let test_finished = Arc::clone(&test_finished);

        tokio::spawn(async move {
            for h in vu_handles {
                let _ = h.await;
            }

            agg.vus_active.store(0, Ordering::Relaxed);
            test_finished.store(true, Ordering::Relaxed);

            // Os VUs voltam pro app assim que todos terminaram.
            drop(reservation);
            let summary = final_summary(&test_id, &agg, started_at, &thresholds, stop.is_stopped());
            let _ = app.emit("load-test-done", summary);

            if let Some(state) = app.try_state::<LoadTestRegistry>() {
                if let Ok(mut reg) = state.0.lock() {
                    reg.remove(&test_id);
                }
            }
        });
    }
}

async fn send_one(
    client: &reqwest::Client,
    step: &LoadTestFlowStep,
    env: &HashMap<String, String>,
    agg: &Aggregator,
    stop: &StopSignal,
    cut_at: Option<Instant>,
) {
    let (method, url, headers, body) = resolve_step(step, env);
    let Ok(method) = method else {
        record_not_sent(agg, "invalid method");
        return;
    };
    let Ok(headers) = headers else {
        record_not_sent(agg, "invalid header");
        return;
    };
    let mut builder = client.request(method, &url).headers(headers);
    if let Some(b) = body {
        builder = builder.body(b);
    }
    record_sent(agg, &send_until(builder, false, stop, cut_at).await);
}

fn spawn_constant_vus(
    agg: Arc<Aggregator>,
    stop_flag: Arc<StopSignal>,
    http: HttpConfig,
    rt_handle: tokio::runtime::Handle,
    flow: Vec<LoadTestFlowStep>,
    base_env: HashMap<String, String>,
    vus: u32,
    deadline: Option<Instant>,
    iterations_per_vu: Option<u32>,
) -> Vec<JoinHandle<()>> {
    agg.vus_active.store(vus, Ordering::Relaxed);
    let use_flow_engine = needs_flow_engine(&flow);
    // Motor simples: um cliente pra todos (o start já conferiu que ele monta).
    let async_client = http.client(None).unwrap_or_else(|_| reqwest::Client::new());

    let mut vu_handles = Vec::with_capacity(vus as usize);
    for _ in 0..vus {
        let agg = Arc::clone(&agg);
        let stop_flag = Arc::clone(&stop_flag);
        let flow = flow.clone();
        let base_env = base_env.clone();

        if use_flow_engine {
            let http = http.clone();
            let rt_handle = rt_handle.clone();
            let handle = tokio::task::spawn_blocking(move || {
                run_flow_vu_blocking(flow, base_env, http, rt_handle, stop_flag, agg, deadline, iterations_per_vu, None);
            });
            vu_handles.push(handle);
        } else {
            let client = async_client.clone();
            let step = flow[0].clone();
            let handle = tokio::spawn(async move {
                let mut local_iter: u32 = 0;
                loop {
                    if stop_flag.is_stopped() {
                        break;
                    }
                    if let Some(dl) = deadline {
                        if Instant::now() >= dl {
                            break;
                        }
                    }
                    if let Some(max_iter) = iterations_per_vu {
                        if local_iter >= max_iter {
                            break;
                        }
                    }

                    send_one(&client, &step, &base_env, &agg, &stop_flag, deadline.map(|d| d + DEADLINE_GRACE)).await;
                    local_iter += 1;
                }
                agg.vus_active.fetch_sub(1, Ordering::Relaxed);
            });
            vu_handles.push(handle);
        }
    }

    vu_handles
}

struct RampSlotParams {
    idx: u32,
    desired_active_vus: Arc<AtomicU32>,
    started_at: Instant,
    total_duration: Duration,
}

fn spawn_ramping_vus(
    agg: Arc<Aggregator>,
    stop_flag: Arc<StopSignal>,
    http: HttpConfig,
    rt_handle: tokio::runtime::Handle,
    flow: Vec<LoadTestFlowStep>,
    base_env: HashMap<String, String>,
    stages: Vec<LoadTestStage>,
    started_at: Instant,
) -> Vec<JoinHandle<()>> {
    let max_vus = stages.iter().map(|s| s.target_vus).max().unwrap_or(0);
    let total_duration = total_stages_duration(&stages);
    let desired_active_vus = Arc::new(AtomicU32::new(0));
    let use_flow_engine = needs_flow_engine(&flow);
    let async_client = http.client(None).unwrap_or_else(|_| reqwest::Client::new());

    // ── Scheduler: recalcula o alvo de VUs ativos a cada tick ──────────────
    {
        let stop_flag = Arc::clone(&stop_flag);
        let desired_active_vus = Arc::clone(&desired_active_vus);
        let agg = Arc::clone(&agg);
        let stages = stages.clone();
        let use_flow_engine = use_flow_engine;

        tokio::spawn(async move {
            loop {
                if stop_flag.is_stopped() {
                    desired_active_vus.store(0, Ordering::Relaxed);
                    break;
                }
                let elapsed = started_at.elapsed();
                if elapsed >= total_duration {
                    desired_active_vus.store(0, Ordering::Relaxed);
                    break;
                }

                let target = compute_ramp_target(&stages, elapsed);
                desired_active_vus.store(target, Ordering::Relaxed);
                // Motor de fluxo: cada VU se conta enquanto roda uma iteração (ver
                // ActiveIteration) — ao descer a rampa, os que terminam a iteração
                // em andamento ainda estão ativos; o alvo os deixava de fora.
                if !use_flow_engine {
                    agg.vus_active.store(target, Ordering::Relaxed);
                }

                tokio::time::sleep(RAMP_TICK).await;
            }
        });
    }

    // ── Slots de VU: todos pré-criados (max_vus), cada um só manda request
    // se o próprio índice estiver dentro do alvo corrente ────────────────
    let mut vu_handles = Vec::with_capacity(max_vus as usize);
    for idx in 0..max_vus {
        let agg = Arc::clone(&agg);
        let stop_flag = Arc::clone(&stop_flag);
        let desired_active_vus = Arc::clone(&desired_active_vus);
        let flow = flow.clone();
        let base_env = base_env.clone();

        if use_flow_engine {
            let http = http.clone();
            let rt_handle = rt_handle.clone();
            let ramp = RampSlotParams {
                idx,
                desired_active_vus,
                started_at,
                total_duration,
            };
            let handle = tokio::task::spawn_blocking(move || {
                run_flow_vu_blocking(flow, base_env, http, rt_handle, stop_flag, agg, None, None, Some(ramp));
            });
            vu_handles.push(handle);
        } else {
            let client = async_client.clone();
            let step = flow[0].clone();
            let handle = tokio::spawn(async move {
                loop {
                    if stop_flag.is_stopped() {
                        break;
                    }
                    if started_at.elapsed() >= total_duration {
                        break;
                    }

                    let desired = desired_active_vus.load(Ordering::Relaxed);
                    if idx >= desired {
                        tokio::time::sleep(SLOT_IDLE_POLL).await;
                        continue;
                    }

                    send_one(&client, &step, &base_env, &agg, &stop_flag, Some(started_at + total_duration + DEADLINE_GRACE)).await;
                }
            });
            vu_handles.push(handle);
        }
    }

    vu_handles
}

// ── Pool de contexto QuickJS por VU (Fase 3) ────────────────────────────────
// Criado UMA VEZ por VU (não por request). Roda o MESMO runtime de scripts do
// Send/Runner (public/runtime/pm-bootstrap.js, + moment quando algum script o
// usa): antes era uma versão mínima, só com pm.environment e pm.response — um
// pm.test, pm.expect, require("moment"), postman.* ou pm.execution lançava, e o
// pm.environment.set que vinha depois não rodava (as suítes gravam depois do
// pm.test; a receita de 24h usa moment no post-response). Agora roda também o
// PRE-REQUEST (data dinâmica, zerar antes de criar, editar pm.request), que antes
// não ia pro motor.
//
// Em carga: pm.test/pm.expect são avaliados mas não viram relatório por teste;
// console.* não vai pra lugar nenhum; pm.execution.skipRequest() no pre-request
// pula o envio do passo; setNextRequest é ignorado (cada VU roda o flow em ordem).
#[derive(Debug, Default, Clone)]
pub(crate) struct ScriptRequest {
    pub method: String,
    pub url: String,
    pub body: String,
    pub headers: HashMap<String, String>,
}

/// O que o script deixou: o request (editável no pre-request) e se pediu skip.
pub(crate) struct ScriptRun {
    pub result: Result<(), String>,
    pub request: ScriptRequest,
    pub skip: bool,
}

pub(crate) struct ScriptEngine {
    // Precisam ficar vivos juntos pelo tempo de vida do VU — o Context
    // referencia internamente o Runtime.
    _runtime: Runtime,
    context: Context,
    env: Arc<Mutex<HashMap<String, String>>>,
    request: Arc<Mutex<ScriptRequest>>,
    response_headers: Arc<Mutex<HashMap<String, String>>>,
    skip: Arc<AtomicBool>,
    // Interruptor (ver SCRIPT_TIME_LIMIT): início do script em execução, se ele
    // passou do limite, e o Stop/fim do teste deste VU.
    started: Arc<Mutex<Option<Instant>>>,
    timed_out: Arc<AtomicBool>,
    abort_when: Arc<Mutex<Option<(Arc<StopSignal>, Option<Instant>)>>>,
    // pm.test desde o último take_tests: (nome, passou, mensagem).
    tests: Arc<Mutex<Vec<(String, bool, String)>>>,
}

// Um script que não termina (um while esperando o que não vem, um laço de
// paginação sem fim) prendia a thread do VU pra sempre: o teste não acabava, o
// Stop não fazia efeito e nada ia pro histórico. Agora o runtime é interrompido
// no Stop, no fim do teste (com a folga) e quando um script passa deste tempo —
// aí conta como erro de script.
#[cfg(not(test))]
const SCRIPT_TIME_LIMIT: Duration = Duration::from_secs(10);

const HARVEST_LEGACY_TESTS: &str = r#"(function () {
    try {
        if (typeof tests === "object" && tests !== null) {
            Object.keys(tests).forEach(function (k) { __test_record(k, !!tests[k], ""); });
        }
    } catch (e) {}
})();"#;
// Nos testes, curto: o caso do limite roda em fração de segundo.
#[cfg(test)]
const SCRIPT_TIME_LIMIT: Duration = Duration::from_millis(300);

/// Algum script do flow usa moment? Só aí carregamos os ~180 KB dele por VU.
fn flow_uses_moment(flow: &[LoadTestFlowStep]) -> bool {
    flow.iter().any(|s| {
        [&s.pre_request_script, &s.post_response_script]
            .iter()
            .any(|script| script.as_deref().map_or(false, |code| code.contains("moment")))
    })
}

impl ScriptEngine {
    pub(crate) fn new(base_env: HashMap<String, String>, with_moment: bool) -> Option<Self> {
        // Gancho de teste: simula o runtime que não inicia (por VU, sem global).
        #[cfg(test)]
        if base_env.contains_key("__test_engine_fails") {
            return None;
        }
        let runtime = Runtime::new().ok()?;
        runtime.set_memory_limit(64 * 1024 * 1024);
        runtime.set_max_stack_size(1024 * 1024);
        let started: Arc<Mutex<Option<Instant>>> = Arc::new(Mutex::new(None));
        let timed_out = Arc::new(AtomicBool::new(false));
        let abort_when: Arc<Mutex<Option<(Arc<StopSignal>, Option<Instant>)>>> = Arc::new(Mutex::new(None));
        {
            let (started, timed_out, abort_when) = (Arc::clone(&started), Arc::clone(&timed_out), Arc::clone(&abort_when));
            runtime.set_interrupt_handler(Some(Box::new(move || {
                if let Ok(abort) = abort_when.lock() {
                    if let Some((stop, cut_at)) = abort.as_ref() {
                        if stop.is_stopped() || cut_at.map_or(false, |at| Instant::now() >= at) {
                            return true;
                        }
                    }
                }
                let over = started.lock().ok().and_then(|s| *s).map_or(false, |at| at.elapsed() >= SCRIPT_TIME_LIMIT);
                if over {
                    timed_out.store(true, Ordering::Relaxed);
                }
                over
            })));
        }
        let context = Context::full(&runtime).ok()?;
        let env = Arc::new(Mutex::new(base_env));
        let request = Arc::new(Mutex::new(ScriptRequest::default()));
        let response_headers = Arc::new(Mutex::new(HashMap::new()));
        let skip = Arc::new(AtomicBool::new(false));
        let tests: Arc<Mutex<Vec<(String, bool, String)>>> = Arc::new(Mutex::new(Vec::new()));

        let bind_result: Result<(), String> = context.with(|ctx| {
            let globals = ctx.globals();

            if with_moment {
                ctx.eval::<(), _>(crate::MOMENT_JS).map_err(|e| e.to_string())?;
            }
            ctx.eval::<(), _>(
                r#"globalThis.require = (name) => {
                    if (name === 'moment' && globalThis.moment) return globalThis.moment;
                    throw new Error('Modulo nao encontrado: ' + name);
                };"#,
            )
            .map_err(|e| e.to_string())?;

            // O bootstrap (pm-bootstrap.js, 16 KB) era lido e compilado de novo a
            // cada script — ~0,85 ms de CPU por request com script, o gerador
            // gastando CPU consigo mesmo. Agora é compilado uma vez, como função, e
            // só executado a cada script (ele lê a resposta na hora em que roda).
            ctx.eval::<(), _>(format!("globalThis.__pmBootstrap = function () {{\n{}\n}};", crate::PM_BOOTSTRAP_JS))
                .map_err(|e| e.to_string())?;

            // console.* em carga: sem destino (milhares de linhas por segundo).
            globals
                .set("__console_log", Func::from(|_level: String, _message: String| {}))
                .map_err(|e| e.to_string())?;
            // pm.test: guardado pra virar "checks" no resumo (ver record_checks).
            let test_sink = Arc::clone(&tests);
            globals
                .set("__test_record", Func::from(move |name: String, passed: bool, message: String| {
                    if let Ok(mut t) = test_sink.lock() {
                        t.push((name, passed, message));
                    }
                }))
                .map_err(|e| e.to_string())?;

            let skip_flag = Arc::clone(&skip);
            globals
                .set(
                    "__exec_control",
                    Func::from(move |kind: String, _value: String| {
                        if kind == "skip" {
                            skip_flag.store(true, Ordering::Relaxed);
                        }
                    }),
                )
                .map_err(|e| e.to_string())?;

            let env_get = Arc::clone(&env);
            globals
                .set("__env_get", Func::from(move |key: String| -> Option<String> {
                    env_get.lock().ok().and_then(|e| e.get(&key).cloned())
                }))
                .map_err(|e| e.to_string())?;
            let env_set = Arc::clone(&env);
            globals
                .set("__env_set", Func::from(move |key: String, value: String| {
                    if let Ok(mut e) = env_set.lock() {
                        e.insert(key, value);
                    }
                }))
                .map_err(|e| e.to_string())?;
            let env_unset = Arc::clone(&env);
            globals
                .set("__env_unset", Func::from(move |key: String| {
                    if let Ok(mut e) = env_unset.lock() {
                        e.remove(&key);
                    }
                }))
                .map_err(|e| e.to_string())?;

            // pm.request (editável no pre-request).
            let r = Arc::clone(&request);
            globals
                .set("__req_get_method", Func::from(move || -> String { r.lock().map(|r| r.method.clone()).unwrap_or_default() }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__req_set_method", Func::from(move |v: String| {
                    if let Ok(mut r) = r.lock() {
                        r.method = v;
                    }
                }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__req_get_url", Func::from(move || -> String { r.lock().map(|r| r.url.clone()).unwrap_or_default() }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__req_set_url", Func::from(move |v: String| {
                    if let Ok(mut r) = r.lock() {
                        r.url = v;
                    }
                }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__req_get_body", Func::from(move || -> String { r.lock().map(|r| r.body.clone()).unwrap_or_default() }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__req_set_body", Func::from(move |v: String| {
                    if let Ok(mut r) = r.lock() {
                        r.body = v;
                    }
                }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__headers_get", Func::from(move |k: String| -> Option<String> {
                    r.lock().ok().and_then(|r| {
                        let actual = find_header_key(&r.headers, &k)?;
                        r.headers.get(&actual).cloned()
                    })
                }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__headers_has", Func::from(move |k: String| -> bool { r.lock().map(|r| find_header_key(&r.headers, &k).is_some()).unwrap_or(false) }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__headers_set", Func::from(move |k: String, v: String| {
                    if let Ok(mut r) = r.lock() {
                        let actual = find_header_key(&r.headers, &k).unwrap_or(k);
                        r.headers.insert(actual, v);
                    }
                }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__headers_remove", Func::from(move |k: String| {
                    if let Ok(mut r) = r.lock() {
                        if let Some(actual) = find_header_key(&r.headers, &k) { r.headers.remove(&actual); }
                    }
                }))
                .map_err(|e| e.to_string())?;
            let r = Arc::clone(&request);
            globals
                .set("__req_get_headers_json", Func::from(move || -> String {
                    r.lock().ok().and_then(|r| serde_json::to_string(&r.headers).ok()).unwrap_or_else(|| "{}".to_string())
                }))
                .map_err(|e| e.to_string())?;

            let h = Arc::clone(&response_headers);
            globals
                .set("__response_header_get", Func::from(move |k: String| -> Option<String> {
                    h.lock().ok().and_then(|h| h.get(&k.to_lowercase()).cloned())
                }))
                .map_err(|e| e.to_string())?;
            Ok(())
        });
        bind_result.ok()?;

        Some(ScriptEngine { _runtime: runtime, context, env, request, response_headers, skip, started, timed_out, abort_when, tests })
    }

    /// Roda um script com o runtime inteiro. `response` = None no pre-request.
    /// O bootstrap é avaliado de novo a cada script: ele lê a resposta (e define
    /// os globais legados, como responseBody) na hora em que carrega.
    pub(crate) fn run(
        &self,
        script: &str,
        request: ScriptRequest,
        response: Option<(&str, i64, &HashMap<String, String>, f64)>,
    ) -> ScriptRun {
        if let Ok(mut r) = self.request.lock() {
            *r = request;
        }
        self.skip.store(false, Ordering::Relaxed);
        self.timed_out.store(false, Ordering::Relaxed);
        if let Ok(mut s) = self.started.lock() {
            *s = Some(Instant::now());
        }
        let (body, status, headers, time) = match response {
            Some((b, s, h, t)) => (b.to_string(), s, h.clone(), t),
            None => (String::new(), 0, HashMap::new(), 0.0),
        };
        let headers_json = serde_json::to_string(&headers).unwrap_or_else(|_| "{}".to_string());
        if let Ok(mut h) = self.response_headers.lock() {
            *h = headers;
        }

        let result: Result<(), String> = self.context.with(|ctx| {
            let globals = ctx.globals();
            globals.set("__response_body", body).map_err(|e| e.to_string())?;
            globals.set("__response_status_code", status).map_err(|e| e.to_string())?;
            globals.set("__response_time", time).map_err(|e| e.to_string())?;
            globals.set("__response_headers_json", headers_json).map_err(|e| e.to_string())?;
            ctx.eval::<(), _>("__pmBootstrap();").catch(&ctx).map_err(|e| exception_message(&e.to_string()))?;
            // A mensagem da exceção do script (antes: "Exception generated by
            // QuickJS", a mesma pra qualquer erro).
            // O script no próprio bloco: o mesmo runtime roda o script de novo a
            // cada iteração (e o de outros passos), e um "const data = …" no topo
            // dava "redeclaration of 'data'" da 2ª vez em diante — o post-response
            // mais comum falhava em todas as iterações menos a primeira. O Send
            // não tinha isso porque cria um runtime por script.
            let wrapped = format!("{{\n{}\n}}", script);
            let script_result = ctx.eval::<(), _>(wrapped).catch(&ctx).map_err(|e| exception_message(&e.to_string()));
            // tests["nome"] = true/false (API antiga do Postman, comum em
            // collection importada) vira checks como o pm.test — o Send já
            // recolhia (harvest_legacy_tests em lib.rs); a carga não, e os checks
            // dessas collections ficavam vazios. Também quando o script quebrou.
            let _ = ctx.eval::<(), _>(HARVEST_LEGACY_TESTS);
            script_result
        });

        if let Ok(mut s) = self.started.lock() {
            *s = None;
        }
        let result = if self.timed_out.load(Ordering::Relaxed) {
            Err(format!("Script took longer than {} s and was stopped", SCRIPT_TIME_LIMIT.as_secs_f64()))
        } else {
            result
        };

        ScriptRun {
            result,
            request: self.request.lock().map(|r| r.clone()).unwrap_or_default(),
            skip: self.skip.load(Ordering::Relaxed),
        }
    }

    /// Interrompe o script em execução no Stop ou em `cut_at` (fim do teste + folga).
    pub(crate) fn abort_when(&self, stop: Arc<StopSignal>, cut_at: Option<Instant>) {
        if let Ok(mut a) = self.abort_when.lock() {
            *a = Some((stop, cut_at));
        }
    }

    /// Os pm.test que rodaram desde a última chamada.
    pub(crate) fn take_tests(&self) -> Vec<(String, bool, String)> {
        self.tests.lock().map(|mut t| std::mem::take(&mut *t)).unwrap_or_default()
    }

    fn snapshot_env(&self) -> HashMap<String, String> {
        self.env.lock().map(|e| e.clone()).unwrap_or_default()
    }
}

/// O que o script vê em pm.request: o request já resolvido.
fn script_request_of(request: &ResolvedRequest) -> ScriptRequest {
    ScriptRequest {
        method: request.method.clone(),
        url: request.url.clone(),
        body: request.body.clone().unwrap_or_default(),
        headers: request.headers.clone(),
    }
}

/// Resultado do pre-request de um passo.
pub(crate) enum PreRequest {
    Send(ResolvedRequest),
    Skip,
    Failed(String),
}

/// Os headers depois do pre-request, decididos um a um (mesma regra do
/// mergeHeaders de preRequestResolution.ts): o que o script escreveu fica, o que
/// ele apagou não volta, e o resto vale com as variáveis de agora. Antes,
/// adicionar um X-Sign congelava o Authorization com o token velho.
fn merge_script_headers(
    before: &HashMap<String, String>,
    after: &HashMap<String, String>,
    fresh: HashMap<String, String>,
    env: &HashMap<String, String>,
) -> HashMap<String, String> {
    let written: Vec<(&String, &String)> = after.iter().filter(|(k, v)| before.get(*k) != Some(*v)).collect();
    let mut result: HashMap<String, String> = fresh
        .into_iter()
        .filter(|(k, _)| {
            let removed = before.contains_key(k) && !after.contains_key(k);
            !removed && !written.iter().any(|(w, _)| w.eq_ignore_ascii_case(k))
        })
        .collect();
    for (k, v) in written {
        result.insert(resolve_template(k, env), resolve_template(v, env));
    }
    result
}

/// O request com as variáveis de agora, mantendo o que o script VIU nas partes
/// que nenhuma variável alterada toca (rebuildKeepingSeen de
/// preRequestResolution.ts): remontar gera outro {{$guid}}, e um script que
/// assina o body assinava um valor e ia outro.
fn rebuild_keeping_seen(
    step: &LoadTestFlowStep,
    before: &ResolvedRequest,
    env_before: &HashMap<String, String>,
    env: &HashMap<String, String>,
) -> ResolvedRequest {
    if env_before == env {
        return before.clone();
    }
    let fixed = |env: &HashMap<String, String>| {
        let mut e = env.clone();
        for name in DYNAMIC_VARIABLES {
            e.entry(name.to_string()).or_insert_with(|| "0".to_string());
        }
        resolve_request(step, &e)
    };
    let (old, now) = (fixed(env_before), fixed(env));
    let mut fresh = resolve_request(step, env);
    if old.url == now.url {
        fresh.url = before.url.clone();
    }
    if old.body == now.body {
        fresh.body = before.body.clone();
    }
    for (k, v) in fresh.headers.iter_mut() {
        if let Some(seen) = before.headers.get(k) {
            if old.headers.get(k) == now.headers.get(k) {
                *v = seen.clone();
            }
        }
    }
    fresh
}

/// Roda o pre-request como o Send (preRequestResolution.ts): o script recebe o
/// request RESOLVIDO (URL com as variáveis, headers padrão, Authorization da auth,
/// body); depois, o que ele mudou vale (com os {{…}} que escreveu resolvidos) e o
/// que não mudou é montado de novo com as variáveis que ele gravou.
///
/// Antes o script via o texto do editor: pm.request.url era "{{base}}/quote", o
/// Authorization não existia e JSON.parse(pm.request.body.raw) lançava com um
/// {{numero}} sem aspas — o passo não ia em nenhuma request da carga.
fn run_pre_request(
    eng: &ScriptEngine,
    script: &str,
    step: &LoadTestFlowStep,
    env: &mut HashMap<String, String>,
) -> PreRequest {
    let before = resolve_request(step, env);
    let run = eng.run(script, script_request_of(&before), None);
    let env_before = std::mem::replace(env, eng.snapshot_env());
    if let Err(message) = run.result {
        return PreRequest::Failed(message);
    }
    if run.skip {
        return PreRequest::Skip;
    }
    let fresh = rebuild_keeping_seen(step, &before, &env_before, env);
    let after = run.request;
    let before_body = before.body.clone().unwrap_or_default();
    PreRequest::Send(ResolvedRequest {
        method: if after.method.trim().is_empty() { fresh.method } else { after.method },
        url: if after.url != before.url { resolve_template(&after.url, env) } else { fresh.url },
        headers: merge_script_headers(&before.headers, &after.headers, fresh.headers, env),
        body: if after.body != before_body {
            if after.body.is_empty() && step.body.is_none() { None } else { Some(resolve_template(&after.body, env)) }
        } else {
            fresh.body
        },
    })
}

/// Resposta que conta como falha na taxa de erro: erro de rede (sem status) ou
/// status >= 400, como o k6. Antes só o erro de rede contava — um teste em que
/// a API devolvia 500 em tudo mostrava 0% de erro e passava no threshold.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestScriptError {
    pub step: String,
    pub phase: String,
    pub message: String,
    pub count: u64,
}

const MAX_SCRIPT_ERROR_SAMPLES: usize = 5;
const RUNTIME_FAILED: &str = "Script runtime failed to start";
const MAX_SCRIPT_ERROR_CHARS: usize = 300;

/// "Error: x\n    at <eval>…" → "Error: x" (a pilha não ajuda no resumo).
fn exception_message(text: &str) -> String {
    let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("script error");
    first.chars().take(MAX_SCRIPT_ERROR_CHARS).collect()
}

fn step_label(step: &LoadTestFlowStep, idx: usize) -> String {
    match step.name.as_deref().map(str::trim) {
        Some(name) if !name.is_empty() => name.to_string(),
        _ => format!("Step {}", idx + 1),
    }
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadTestCheckFailure {
    pub step: String,
    pub name: String,
    pub message: String,
    pub count: u64,
}

/// pm.test de um passo: conta os que passaram e os que falharam, com até
/// MAX_SCRIPT_ERROR_SAMPLES falhas distintas (passo + nome + mensagem).
fn record_checks(agg: &Aggregator, step: &str, tests: Vec<(String, bool, String)>, env: &HashMap<String, String>) {
    for (name, passed, message) in tests {
        let (name, message) = (mask_secrets(&name, env), mask_secrets(&message, env));
        if passed {
            agg.checks_passed.fetch_add(1, Ordering::Relaxed);
            continue;
        }
        agg.checks_failed.fetch_add(1, Ordering::Relaxed);
        let message: String = message.chars().take(MAX_SCRIPT_ERROR_CHARS).collect();
        if let Ok(mut samples) = agg.check_failure_samples.lock() {
            if let Some(found) = samples.iter_mut().find(|s| s.step == step && s.name == name && s.message == message) {
                found.count += 1;
            } else if samples.len() < MAX_SCRIPT_ERROR_SAMPLES {
                samples.push(LoadTestCheckFailure { step: step.to_string(), name, message, count: 1 });
            }
        }
    }
}

// Mensagem de erro de script ou de pm.test que vai pro resumo: sem segredo.
// Antes ia crua — um pm.expect(token).to.equal(…) que falhava punha o token
// inteiro nas amostras, e elas saem pelo MCP (run_load_test, list_load_tests),
// vão pro histórico gravado em disco e pro JSON/PDF exportado. Mascara o valor
// das variáveis com cara de segredo do VU (inclusive o token que o script de
// login acabou de gravar) como {{nome}}, e JWT / "Bearer …" / "Basic …" como •••.
const SECRET_KEY_HINTS: [&str; 14] = [
    "token", "secret", "password", "passwd", "senha", "pwd", "key", "auth", "bearer", "msal", "jwt", "cookie", "session", "signature",
];

fn is_secret_key(key: &str) -> bool {
    let lower = key.to_lowercase();
    SECRET_KEY_HINTS.iter().any(|hint| lower.contains(hint))
}

pub(crate) fn mask_secrets(text: &str, env: &HashMap<String, String>) -> String {
    let mut secrets: Vec<(&String, &String)> = env.iter().filter(|(k, v)| v.len() >= 8 && is_secret_key(k)).collect();
    secrets.sort_by(|a, b| b.1.len().cmp(&a.1.len()));
    let mut out = text.to_string();
    for (key, value) in secrets {
        if out.contains(value.as_str()) {
            out = out.replace(value.as_str(), &format!("{{{{{}}}}}", key));
        }
    }
    mask_token_words(&out)
}

/// JWT (eyJ….….…) e a palavra depois de "Bearer"/"Basic" viram •••.
fn mask_token_words(text: &str) -> String {
    let is_token_char = |c: char| c.is_ascii_alphanumeric() || "._~+/=-".contains(c);
    let mut out = String::with_capacity(text.len());
    let mut previous_word = String::new();
    let mut current = String::new();
    let flush = |word: &mut String, previous: &mut String, out: &mut String| {
        if word.is_empty() {
            return;
        }
        let after_scheme = matches!(previous.to_lowercase().as_str(), "bearer" | "basic") && word.len() >= 8;
        let jwt = word.starts_with("eyJ") && word.matches('.').count() >= 2;
        out.push_str(if after_scheme || jwt { "•••" } else { word });
        *previous = std::mem::take(word);
    };
    for c in text.chars() {
        if is_token_char(c) {
            current.push(c);
        } else {
            flush(&mut current, &mut previous_word, &mut out);
            out.push(c);
        }
    }
    flush(&mut current, &mut previous_word, &mut out);
    out
}

fn record_script_error(agg: &Aggregator, step: &str, phase: &str, message: &str, env: &HashMap<String, String>) {
    let masked = mask_secrets(message, env);
    let message = masked.as_str();
    agg.script_errors.fetch_add(1, Ordering::Relaxed);
    if let Ok(mut samples) = agg.script_error_samples.lock() {
        if let Some(found) = samples.iter_mut().find(|s| s.step == step && s.phase == phase && s.message == message) {
            found.count += 1;
        } else if samples.len() < MAX_SCRIPT_ERROR_SAMPLES {
            samples.push(LoadTestScriptError { step: step.to_string(), phase: phase.to_string(), message: message.to_string(), count: 1 });
        }
    }
}

pub(crate) fn counts_as_failure(status: Option<u16>) -> bool {
    status.map_or(true, |s| s >= 400)
}

// VU rodando o motor de fluxo (Fase 3) — thread dedicada via spawn_blocking.
// `ramp` é `Some` no modo ramp (espera o próprio índice liberar antes de
// mandar request) e `None` no modo constante (usa deadline/iterations_cap).
/// VU contado em vus_active enquanto roda uma iteração (modo rampa do motor de fluxo).
struct ActiveIteration<'a>(&'a AtomicU32);

impl<'a> ActiveIteration<'a> {
    fn new(counter: &'a AtomicU32) -> Self {
        counter.fetch_add(1, Ordering::Relaxed);
        ActiveIteration(counter)
    }
}

impl Drop for ActiveIteration<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

fn run_flow_vu_blocking(
    flow: Vec<LoadTestFlowStep>,
    base_env: HashMap<String, String>,
    http: HttpConfig,
    rt_handle: tokio::runtime::Handle,
    stop_flag: Arc<StopSignal>,
    agg: Arc<Aggregator>,
    deadline: Option<Instant>,
    iterations_cap: Option<u32>,
    ramp: Option<RampSlotParams>,
) {
    let engine = ScriptEngine::new(base_env.clone(), flow_uses_moment(&flow));
    let jar = Arc::new(IterationJar::default());
    let async_client = http.client(Some(Arc::clone(&jar))).unwrap_or_else(|_| reqwest::Client::new());
    let mut env = base_env;
    let mut local_iter: u32 = 0;
    let cut_at = match &ramp {
        Some(r) => Some(r.started_at + r.total_duration + DEADLINE_GRACE),
        None => deadline.map(|d| d + DEADLINE_GRACE),
    };
    if let Some(eng) = &engine {
        eng.abort_when(Arc::clone(&stop_flag), cut_at);
    }
    // Script interrompido pelo Stop/fim do teste: não é erro do script.
    let ending = || stop_flag.is_stopped() || cut_at.map_or(false, |at| Instant::now() >= at);

    'iterations: loop {
        if stop_flag.is_stopped() {
            break;
        }
        // Rampa: o VU confere se está liberado (e se os stages acabaram) só ANTES
        // de começar uma iteração — a que está em andamento vai até o fim, como no
        // modo por duração e no gracefulRampDown do k6. Antes conferia antes de
        // cada passo: ao descer a rampa ou no fim dos stages, o VU parava no meio
        // do fluxo e um "cria reserva → … → cancela" deixava reservas sem cancelar.
        if let Some(r) = &ramp {
            loop {
                if stop_flag.is_stopped() || r.started_at.elapsed() >= r.total_duration {
                    break 'iterations;
                }
                if r.idx < r.desired_active_vus.load(Ordering::Relaxed) {
                    break;
                }
                std::thread::sleep(SLOT_IDLE_POLL);
            }
        } else if let Some(dl) = deadline {
            if Instant::now() >= dl {
                break;
            }
        }
        if let Some(max_iter) = iterations_cap {
            if local_iter >= max_iter {
                break;
            }
        }

        // Rampa: este VU conta como ativo enquanto a iteração roda (o guard
        // devolve no fim dela, inclusive num break).
        let _active = ramp.as_ref().map(|_| ActiveIteration::new(&agg.vus_active));
        // Cookies desta iteração (ver IterationJar).
        jar.reset();
        for (step_idx, step) in flow.iter().enumerate() {
            if stop_flag.is_stopped() {
                break 'iterations;
            }

            // Pre-request (ver run_pre_request). Erro nele aborta o passo (a
            // request não vai); skipRequest pula o envio.
            let request = match (&step.pre_request_script, &engine) {
                (Some(script), Some(eng)) => {
                    let outcome = run_pre_request(eng, script, step, &mut env);
                    record_checks(&agg, &step_label(step, step_idx), eng.take_tests(), &env);
                    match outcome {
                        PreRequest::Send(request) => request,
                        PreRequest::Skip => continue,
                        PreRequest::Failed(message) => {
                            if ending() {
                                break 'iterations;
                            }
                            record_script_error(&agg, &step_label(step, step_idx), "pre-request", &message, &env);
                            continue;
                        }
                    }
                }
                // Runtime de scripts que não iniciou: antes os scripts eram pulados
                // em silêncio e a request seguia como sucesso — a correlação
                // (token, ids) nunca rodava e o teste parecia verde.
                (Some(_), None) => {
                    record_script_error(&agg, &step_label(step, step_idx), "pre-request", RUNTIME_FAILED, &env);
                    continue;
                }
                _ => resolve_request(step, &env),
            };
            let script_view = script_request_of(&request);
            let (method, url, headers, body) = to_wire(request);
            let Ok(method) = method else {
                record_not_sent(&agg, "invalid method");
                continue;
            };
            let Ok(headers) = headers else {
                record_not_sent(&agg, "invalid header");
                continue;
            };

            if !http.allows(&url) {
                record_not_sent(&agg, ADDRESS_NOT_APPROVED);
                continue;
            }
            let mut builder = async_client.request(method, &url).headers(headers);
            if let Some(b) = body {
                builder = builder.body(b);
            }
            let sent = rt_handle.block_on(send_until(builder, step.post_response_script.is_some(), &stop_flag, cut_at));
            if matches!(sent, Sent::Cut) {
                break 'iterations;
            }
            record_sent(&agg, &sent);

            if let (Sent::Response { status, headers: resp_headers, body: body_text, elapsed_us }, Some(script), Some(eng)) =
                (&sent, &step.post_response_script, &engine)
            {
                let response_time_ms = *elapsed_us as f64 / 1000.0;
                let run = eng.run(script, script_view, Some((body_text.as_str(), *status as i64, resp_headers, response_time_ms)));
                // Com o env depois do script: o token que ele acabou de gravar também é mascarado.
                env = eng.snapshot_env();
                record_checks(&agg, &step_label(step, step_idx), eng.take_tests(), &env);
                if let Err(message) = run.result {
                    if ending() {
                        break 'iterations;
                    }
                    record_script_error(&agg, &step_label(step, step_idx), "post-response", &message, &env);
                }
            } else if let (Sent::Response { .. }, Some(_), None) = (&sent, &step.post_response_script, &engine) {
                record_script_error(&agg, &step_label(step, step_idx), "post-response", RUNTIME_FAILED, &env);
            }
        }

        local_iter += 1;
    }

    if ramp.is_none() {
        agg.vus_active.fetch_sub(1, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn start_load_test(
    app: AppHandle,
    ssl_state: State<'_, SslVerifyState>,
    registry: State<'_, LoadTestRegistry>,
    config: LoadTestConfig,
) -> Result<String, String> {
    if config.flow.is_empty() {
        return Err("Add at least one request to the flow.".to_string());
    }
    if config.flow.len() > MAX_FLOW_STEPS {
        return Err(format!("Flow limited to {} requests.", MAX_FLOW_STEPS));
    }
    for step in &config.flow {
        if step.url.trim().is_empty() {
            return Err("Every request in the flow needs a URL.".to_string());
        }
    }

    let stages = config.stages.clone().unwrap_or_default();
    let has_stages = !stages.is_empty();

    if has_stages {
        validate_stages(&stages)?;
    } else {
        let vus = config
            .vus
            .ok_or_else(|| "The number of virtual users (VUs) must be greater than zero.".to_string())?;
        if vus == 0 {
            return Err("The number of virtual users (VUs) must be greater than zero.".to_string());
        }
        if vus > MAX_VUS {
            return Err(format!("VUs limited to {} for this load test engine.", MAX_VUS));
        }
        if config.duration_secs.is_none() && config.iterations_per_vu.is_none() {
            return Err("Set either a duration or an iteration count per VU.".to_string());
        }
        if let Some(d) = config.duration_secs {
            if d > MAX_DURATION_SECS {
                return Err(format!("Duration limited to {} seconds.", MAX_DURATION_SECS));
            }
        }
        if let Some(i) = config.iterations_per_vu {
            if i > MAX_ITERATIONS_PER_VU {
                return Err(format!("Iterations per VU limited to {}.", MAX_ITERATIONS_PER_VU));
            }
        }
    }

    check_flow_vus(&config.flow, config.vus, &stages)?;
    let peak_vus = stages.iter().map(|s| s.target_vus).max().unwrap_or(0).max(config.vus.unwrap_or(0));
    let reservation = reserve_flow_vus(if needs_flow_engine(&config.flow) { peak_vus } else { 0 })?;

    let thresholds = config.thresholds.clone().unwrap_or_default();
    validate_thresholds(&thresholds)?;

    let verify_ssl = ssl_state.0.load(Ordering::Relaxed);
    let settings_timeout_ms = app.try_state::<crate::RequestTimeoutState>().map(|s| s.0.load(Ordering::Relaxed));
    let http = HttpConfig {
        verify_ssl,
        timeout: request_timeout(config.timeout_secs, settings_timeout_ms),
        allowed_origins: config.allowed_origins.clone(),
    };
    // Confere que o cliente monta (cada VU de fluxo monta o seu depois).
    http.client(None)?;
    // Motor simples (uma request, sem scripts): a URL não muda durante o teste.
    if !needs_flow_engine(&config.flow) {
        if let Some(step) = config.flow.iter().find(|s| !http.allows(&resolve_step(s, &config.environment).1)) {
            return Err(format!("NOT_APPROVED: the address of \"{}\" was not approved by the user. Nothing was sent.", step.url));
        }
    }

    let rt_handle = tokio::runtime::Handle::current();

    let test_id = format!(
        "lt_{}_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos(),
        LOAD_TEST_COUNTER.fetch_add(1, Ordering::Relaxed)
    );

    let stop_flag = Arc::new(StopSignal::new());
    {
        let mut reg = registry
            .0
            .lock()
            .map_err(|_| "Failed to access the load test registry.".to_string())?;
        reg.insert(test_id.clone(), Arc::clone(&stop_flag));
    }

    let agg = Arc::new(Aggregator::new());
    let started_at = Instant::now();
    let base_env = config.environment.clone();

    let vu_handles = if has_stages {
        spawn_ramping_vus(
            Arc::clone(&agg),
            Arc::clone(&stop_flag),
            http,
            rt_handle,
            config.flow.clone(),
            base_env,
            stages,
            started_at,
        )
    } else {
        let deadline = config.duration_secs.map(|s| started_at + Duration::from_secs(s));
        spawn_constant_vus(
            Arc::clone(&agg),
            Arc::clone(&stop_flag),
            http,
            rt_handle,
            config.flow.clone(),
            base_env,
            config.vus.unwrap_or(0),
            deadline,
            config.iterations_per_vu,
        )
    };

    spawn_monitor(app, agg, test_id.clone(), started_at, thresholds, vu_handles, stop_flag, reservation);

    Ok(test_id)
}

#[tauri::command]
pub fn stop_load_test(registry: State<'_, LoadTestRegistry>, test_id: String) -> Result<(), String> {
    let reg = registry
        .0
        .lock()
        .map_err(|_| "Failed to access the load test registry.".to_string())?;

    match reg.get(&test_id) {
        Some(flag) => {
            flag.stop();
            Ok(())
        }
        None => Err("Load test not found (already finished?).".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(pre: Option<&str>, post: Option<&str>) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: "POST".into(),
            url: "{{base}}/quote".into(),
            path_params: vec![],
            headers: vec![LoadTestKeyValue { key: "X-Trace".into(), value: "a".into(), enabled: true }],
            disabled_default_headers: vec![],
            body: Some(r#"{"d":"{{flowDeparture}}"}"#.into()),
            auth: None,
            pre_request_script: pre.map(String::from),
            post_response_script: post.map(String::from),
        }
    }

    #[test]
    fn pre_request_roda_com_moment_e_edita_o_request() {
        // Antes o pre-request não rodava no teste de carga: {{flowDeparture}} ia literal.
        let s = step(Some(r#"pm.environment.set("flowDeparture", require("moment")("2027-01-01").add(1, "days").format("YYYY-MM-DD"));
pm.request.url = pm.request.url + "?v=2";"#), None);
        let engine = ScriptEngine::new(HashMap::from([("base".into(), "http://x".into())]), flow_uses_moment(&[s.clone()])).unwrap();
        let mut env = HashMap::from([("base".to_string(), "http://x".to_string())]);
        let PreRequest::Send(request) = run_pre_request(&engine, s.pre_request_script.as_deref().unwrap(), &s, &mut env) else {
            panic!("pre-request falhou");
        };
        assert_eq!(env.get("flowDeparture").map(String::as_str), Some("2027-01-02"));
        let (_, url, _, body) = to_wire(request);
        assert_eq!(url, "http://x/quote?v=2");
        assert_eq!(body.as_deref(), Some(r#"{"d":"2027-01-02"}"#));
    }

    #[test]
    fn post_response_tem_pm_test_expect_e_postman() {
        // Antes: pm.test não existia no runtime da carga, o script lançava e o set não rodava.
        let script = r#"pm.test("ok", function () { pm.expect(pm.response.code).to.equal(200); });
postman.setEnvironmentVariable("token", pm.response.json().t);"#;
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let run = engine.run(script, ScriptRequest::default(), Some((r#"{"t":"abc"}"#, 200, &HashMap::new(), 12.0)));
        assert!(run.result.is_ok(), "{:?}", run.result);
        assert_eq!(engine.snapshot_env().get("token").map(String::as_str), Some("abc"));
    }

    #[test]
    fn cada_script_le_a_propria_resposta() {
        // O bootstrap é reavaliado a cada script: a 2ª resposta não pode vir com a 1ª.
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let script = r#"pm.environment.set("code", String(pm.response.code)); pm.environment.set("body", responseBody);"#;
        engine.run(script, ScriptRequest::default(), Some(("primeira", 201, &HashMap::new(), 1.0)));
        engine.run(script, ScriptRequest::default(), Some(("segunda", 409, &HashMap::new(), 1.0)));
        let env = engine.snapshot_env();
        assert_eq!(env.get("code").map(String::as_str), Some("409"));
        assert_eq!(env.get("body").map(String::as_str), Some("segunda"));
    }

    #[test]
    fn skip_request_e_erro_no_pre_request() {
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        assert!(engine.run("pm.execution.skipRequest();", ScriptRequest::default(), None).skip);
        assert!(!engine.run("pm.environment.set('a', '1');", ScriptRequest::default(), None).skip);
        assert!(engine.run("throw new Error('x');", ScriptRequest::default(), None).result.is_err());
        // require de outra lib continua recusado; moment não carregado também.
        assert!(engine.run("require('lodash');", ScriptRequest::default(), None).result.is_err());
    }

    #[test]
    fn status_4xx_5xx_conta_como_falha() {
        assert!(!counts_as_failure(Some(200)));
        assert!(!counts_as_failure(Some(302)));
        assert!(counts_as_failure(Some(404)));
        assert!(counts_as_failure(Some(500)));
        assert!(counts_as_failure(None));
    }

    #[test]
    fn threshold_sem_nenhuma_request_nao_passa() {
        let thresholds = vec![
            LoadTestThreshold { metric: "p95".into(), operator: "<".into(), value: 800.0 },
            LoadTestThreshold { metric: "errorRate".into(), operator: "<".into(), value: 1.0 },
        ];
        let empty = LoadTestSnapshot::default();
        for r in evaluate_thresholds(&thresholds, &empty) {
            assert!(!r.passed);
            assert!(r.note.as_deref().unwrap_or("").contains("no request"));
        }
        let mut ran = LoadTestSnapshot::default();
        ran.requests_total = 10;
        ran.latency_p95_ms = 100.0;
        assert!(evaluate_thresholds(&thresholds, &ran).iter().all(|r| r.passed && r.note.is_none()));
    }

    #[test]
    fn engine_simples_so_sem_script() {
        assert!(!needs_flow_engine(&[step(None, None)]));
        assert!(needs_flow_engine(&[step(Some("1;"), None)]));
        assert!(needs_flow_engine(&[step(None, Some("1;"))]));
    }
}

#[cfg(test)]
mod scale_tests {
    use super::*;

    fn scripted() -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: "GET".into(),
            url: "http://x".into(),
            path_params: vec![],
            headers: vec![],
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: None,
            post_response_script: Some("1;".into()),
        }
    }

    #[test]
    fn histograma_da_percentis_com_erro_de_1_por_cento() {
        // 1..=10000 ms: p50 ≈ 5000, p95 ≈ 9500, p99 ≈ 9900 (erro de faixa ~1%).
        let h = LatencyHistogram::new();
        for ms in 1..=10_000u64 {
            h.record(ms * 1000);
        }
        let near = |got: f64, want: f64| (got - want).abs() / want < 0.011;
        assert!(near(h.percentile_ms(50.0), 5000.5), "p50 {}", h.percentile_ms(50.0));
        assert!(near(h.percentile_ms(95.0), 9500.0), "p95 {}", h.percentile_ms(95.0));
        assert!(near(h.percentile_ms(99.0), 9900.0), "p99 {}", h.percentile_ms(99.0));
        let (min, avg, max) = h.min_avg_max_ms();
        assert_eq!((min, max), (1.0, 10_000.0));
        assert!((avg - 5000.5).abs() < 1e-6);
    }

    #[test]
    fn histograma_vazio_e_valor_unico() {
        let h = LatencyHistogram::new();
        assert_eq!(h.percentile_ms(95.0), 0.0);
        assert_eq!(h.min_avg_max_ms(), (0.0, 0.0, 0.0));
        h.record(1234);
        // Um valor só: o percentil é ele (preso entre min e max).
        assert_eq!(h.percentile_ms(50.0), 1.234);
        assert_eq!(h.percentile_ms(99.0), 1.234);
    }

    #[test]
    fn vus_do_motor_de_fluxo_ate_500() {
        // Antes: 600 VUs com script eram aceitos, e no máximo 512 rodavam.
        assert!(check_flow_vus(&[scripted()], Some(600), &[]).unwrap_err().contains("at most 500"));
        assert!(check_flow_vus(&[scripted()], None, &[LoadTestStage { target_vus: 800, duration_secs: 10 }]).is_err());
        assert!(check_flow_vus(&[scripted()], Some(500), &[]).is_ok());
        // Request sem script (motor simples): continua até 2000.
        let mut plain = scripted();
        plain.post_response_script = None;
        assert!(check_flow_vus(&[plain], Some(2000), &[]).is_ok());
    }
}

#[cfg(test)]
mod resolve_and_stop_tests {
    use super::*;

    fn get(url: String) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: "GET".into(),
            url,
            path_params: vec![],
            headers: vec![],
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: None,
            post_response_script: None,
        }
    }

    #[test]
    fn variavel_aninhada_resolve_como_no_send() {
        // Antes: "{{protocol}}://api/x" (uma passada só).
        let env: HashMap<String, String> = [("protocol", "https"), ("base", "{{protocol}}://api")]
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        assert_eq!(resolve_template("{{base}}/x", &env), "https://api/x");
        // Referência circular não trava, e o que não existe fica como está.
        let circ: HashMap<String, String> =
            [("a", "{{b}}"), ("b", "{{a}}")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        assert!(resolve_template("{{a}}", &circ).starts_with("{{"));
        assert_eq!(resolve_template("{{ nada }}", &env), "{{ nada }}");
    }

    #[test]
    fn variaveis_dinamicas_ganham_valor_novo_a_cada_ocorrencia() {
        // Antes: '{"id":"{{$guid}}"}' ia literal em todas as requests.
        let env = HashMap::new();
        let out = resolve_template("{{$guid}}|{{$guid}}|{{$timestamp}}|{{$randomInt}}|{{$isoTimestamp}}", &env);
        let parts: Vec<&str> = out.split('|').collect();
        let is_uuid4 = |s: &str| s.len() == 36 && s.as_bytes()[14] == b'4' && s.split('-').count() == 5;
        assert!(is_uuid4(parts[0]) && is_uuid4(parts[1]), "{}", out);
        assert_ne!(parts[0], parts[1]);
        assert!(parts[2].parse::<u64>().unwrap() > 1_700_000_000);
        assert!(parts[3].parse::<u32>().unwrap() <= 1000);
        assert!(parts[4].ends_with('Z') && parts[4].len() == 24, "{}", parts[4]);
        // Variável do environment com o mesmo nome ganha da dinâmica.
        let own: HashMap<String, String> = [("$guid".to_string(), "fixo".to_string())].into_iter().collect();
        assert_eq!(resolve_template("{{$guid}}", &own), "fixo");
    }

    #[test]
    fn iso_timestamp_igual_ao_js() {
        // new Date(1764669600123).toISOString() === "2025-12-02T10:00:00.123Z"
        assert_eq!(iso_timestamp(Duration::from_millis(1_764_669_600_123)), "2025-12-02T10:00:00.123Z");
        assert_eq!(iso_timestamp(Duration::from_secs(951_782_400)), "2000-02-29T00:00:00.000Z");
    }

    /// Servidor que aceita a conexão e nunca responde.
    async fn stuck_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let mut held = vec![];
            loop {
                let (s, _) = listener.accept().await.unwrap();
                held.push(s);
            }
        });
        format!("http://{}/", addr)
    }

    #[test]
    fn stop_corta_a_request_em_andamento() {
        // Antes: Stop em 0,3 s só terminava no timeout (aqui 20 s).
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let url = stuck_server().await;
            let client = HttpConfig { verify_ssl: true, timeout: Some(Duration::from_secs(20)), allowed_origins: None };
            let agg = Arc::new(Aggregator::new());
            let stop = Arc::new(StopSignal::new());
            let t0 = Instant::now();
            let handles = spawn_constant_vus(
                agg.clone(), stop.clone(), client, tokio::runtime::Handle::current(),
                vec![get(url)], HashMap::new(), 2, None, Some(5),
            );
            tokio::time::sleep(Duration::from_millis(300)).await;
            stop.stop();
            for h in handles {
                let _ = h.await;
            }
            assert!(t0.elapsed() < Duration::from_secs(2), "{:?}", t0.elapsed());
            // Cortada não conta como request (nem falha).
            assert_eq!(agg.requests_total.load(Ordering::Relaxed), 0);
        });
    }

    #[test]
    fn fim_da_duracao_corta_depois_da_folga_no_motor_de_fluxo() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let url = stuck_server().await;
            let client = HttpConfig { verify_ssl: true, timeout: Some(Duration::from_secs(20)), allowed_origins: None };
            let agg = Arc::new(Aggregator::new());
            let stop = Arc::new(StopSignal::new());
            let mut scripted = get(url);
            scripted.post_response_script = Some("1;".into());
            let t0 = Instant::now();
            let handles = spawn_constant_vus(
                agg.clone(), stop.clone(), client, tokio::runtime::Handle::current(),
                vec![scripted], HashMap::new(), 1, Some(t0 + Duration::from_secs(1)), None,
            );
            for h in handles {
                let _ = h.await;
            }
            let took = t0.elapsed();
            assert!(took >= Duration::from_secs(1) + DEADLINE_GRACE && took < Duration::from_secs(6), "{:?}", took);
            assert_eq!(agg.vus_active.load(Ordering::Relaxed), 0);
        });
    }
}

#[cfg(test)]
mod stopped_tests {
    use super::*;

    #[test]
    fn run_parada_marca_stopped_e_nao_aprova_threshold() {
        // Antes: parada aos 0,3 s de 30 s saía igual a uma completa, p95 aprovado.
        let agg = Aggregator::new();
        agg.requests_total.store(10, Ordering::Relaxed);
        agg.requests_ok.store(10, Ordering::Relaxed);
        for _ in 0..10 {
            agg.latencies.record(500);
        }
        let th = vec![LoadTestThreshold { metric: "p95".into(), operator: "<".into(), value: 1000.0 }];
        let stopped = final_summary("T", &agg, Instant::now(), &th, true);
        assert!(stopped.stopped);
        assert!(!stopped.threshold_results[0].passed);
        assert_eq!(stopped.threshold_results[0].note.as_deref(), Some("not evaluated: the test was stopped early"));
        let json = serde_json::to_value(&stopped).unwrap();
        assert_eq!(json["stopped"], true);

        let complete = final_summary("T", &agg, Instant::now(), &th, false);
        assert!(complete.threshold_results[0].passed && complete.threshold_results[0].note.is_none());
        // Completa não leva o campo (histórico antigo e novo ficam iguais).
        assert!(serde_json::to_value(&complete).unwrap().get("stopped").is_none());
    }
}

#[cfg(test)]
mod header_tests {
    use super::*;

    fn step_with(headers: Vec<(&str, &str)>) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: "GET".into(),
            url: "http://h/".into(),
            path_params: vec![],
            headers: headers
                .into_iter()
                .map(|(k, v)| LoadTestKeyValue { key: k.into(), value: v.into(), enabled: true })
                .collect(),
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: None,
            post_response_script: None,
        }
    }

    #[test]
    fn token_com_quebra_de_linha_no_fim_vai_sem_ela() {
        // Antes: o Authorization era descartado em silêncio (401 em massa).
        let env: HashMap<String, String> = [("tok".to_string(), "abc\r\n".to_string())].into_iter().collect();
        let (_, _, headers, _) = resolve_step(&step_with(vec![("Authorization", "Bearer {{tok}}"), (" X-Trim ", "1")]), &env);
        let headers = headers.unwrap();
        assert_eq!(headers.get("authorization").unwrap(), "Bearer abc");
        assert_eq!(headers.get("x-trim").unwrap(), "1");
    }

    #[test]
    fn bearer_basic_respeitam_authorization_escrito_a_mao_nos_headers() {
        // Mesma regra do Send (defaultHeaders.ts): editar o Authorization direto
        // na tabela de headers não podia virar letra morta na hora de enviar.
        let env: HashMap<String, String> = HashMap::new();
        let mut bearer_step = step_with(vec![("Authorization", "Bearer outro-token")]);
        bearer_step.auth = Some(LoadTestAuthConfig {
            auth_type: "bearer".into(),
            token: Some("token-antigo".into()),
            ..Default::default()
        });
        let r = resolve_request(&bearer_step, &env);
        assert_eq!(r.headers.get("Authorization").map(String::as_str), Some("Bearer outro-token"));

        let mut basic_step = step_with(vec![("Authorization", "Custom x")]);
        basic_step.auth = Some(LoadTestAuthConfig {
            auth_type: "basic".into(),
            username: Some("u".into()),
            password: Some("p".into()),
            ..Default::default()
        });
        let r = resolve_request(&basic_step, &env);
        assert_eq!(r.headers.get("Authorization").map(String::as_str), Some("Custom x"));

        // Sem edição manual, continua mandando o token da auth.
        let mut no_header_step = step_with(vec![]);
        no_header_step.auth = Some(LoadTestAuthConfig {
            auth_type: "bearer".into(),
            token: Some("abc".into()),
            ..Default::default()
        });
        let r = resolve_request(&no_header_step, &env);
        assert_eq!(r.headers.get("Authorization").map(String::as_str), Some("Bearer abc"));
    }

    #[test]
    fn nome_do_header_sem_espacos_e_com_variavel() {
        let env: HashMap<String, String> = [("nome".to_string(), "X-B".to_string())].into_iter().collect();
        let r = resolve_request(&step_with(vec![(" Accept ", "text/xml"), ("{{nome}}", "1")]), &env);
        let accept: Vec<_> = r.headers.iter().filter(|(k, _)| k.trim().eq_ignore_ascii_case("accept")).collect();
        assert_eq!(accept, vec![(&"Accept".to_string(), &"text/xml".to_string())]);
        assert_eq!(r.headers.get("X-B").map(String::as_str), Some("1"));
    }

    #[test]
    fn script_que_adiciona_header_nao_congela_o_token() {
        let map = |pairs: &[(&str, &str)]| -> HashMap<String, String> {
            pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
        };
        let before = map(&[("Authorization", "Bearer VELHO"), ("X-Del", "1")]);
        let fresh = map(&[("Authorization", "Bearer NOVO"), ("X-Del", "1")]);
        let merge = |after: &[(&str, &str)]| merge_script_headers(&before, &map(after), fresh.clone(), &HashMap::new());
        assert_eq!(
            merge(&[("Authorization", "Bearer VELHO"), ("X-Sign", "1")]),
            map(&[("Authorization", "Bearer NOVO"), ("X-Sign", "1")])
        );
        assert_eq!(merge(&[("Authorization", "Bearer VELHO"), ("authorization", "Custom")]), map(&[("authorization", "Custom")]));
    }

    #[test]
    fn header_invalido_vira_falha_visivel_sem_envio() {
        let env: HashMap<String, String> = [("tok".to_string(), "a\nb".to_string())].into_iter().collect();
        let (_, _, headers, _) = resolve_step(&step_with(vec![("Authorization", "Bearer {{tok}}")]), &env);
        assert_eq!(headers.unwrap_err(), "Authorization");

        // No motor: conta como falha, com o motivo nos status, e nada é enviado.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let agg = Aggregator::new();
            let stop = StopSignal::new();
            send_one(&reqwest::Client::new(), &step_with(vec![("Authorization", "Bearer {{tok}}")]), &env, &agg, &stop, None).await;
            assert_eq!(agg.requests_failed.load(Ordering::Relaxed), 1);
            assert_eq!(agg.status_codes.lock().unwrap().get("invalid header"), Some(&1));
            assert_eq!(agg.latencies.min_avg_max_ms(), (0.0, 0.0, 0.0));
        });
    }
}

#[cfg(test)]
mod cookie_and_error_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn get(method: &str, url: String) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: method.into(),
            url,
            path_params: vec![],
            headers: vec![],
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: None,
            post_response_script: None,
        }
    }

    /// /login devolve Set-Cookie; /me exige o cookie (401 sem ele).
    async fn session_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = listener.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    loop {
                        let n = match s.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                        let resp = if req.starts_with("post /login") {
                            "HTTP/1.1 200 OK\r\nSet-Cookie: session=abc; Path=/\r\nContent-Length: 0\r\n\r\n"
                        } else if req.contains("cookie: session=abc") || req.contains("cookie: manual=1") {
                            "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"
                        } else {
                            "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n"
                        };
                        let _ = s.write_all(resp.as_bytes()).await;
                    }
                });
            }
        });
        format!("http://{}", addr)
    }

    // O servidor nasce no mesmo runtime do teste (o de outro runtime morre com ele).
    fn run(flow_of: impl FnOnce(String) -> Vec<LoadTestFlowStep>, iterations: u32) -> HashMap<String, u64> {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let flow = flow_of(session_server().await);
            let agg = Arc::new(Aggregator::new());
            let hs = spawn_constant_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                flow, HashMap::new(), 1, None, Some(iterations),
            );
            for h in hs {
                let _ = h.await;
            }
            let codes = agg.status_codes.lock().unwrap().clone();
            codes
        })
    }

    #[test]
    fn login_por_sessao_funciona_no_fluxo() {
        // Antes: {"200": 1, "401": 1} — o cookie do login não ia pro passo seguinte.
        let codes = run(|base| vec![get("POST", format!("{}/login", base)), get("GET", format!("{}/me", base))], 2);
        assert_eq!(codes.get("200"), Some(&4), "{:?}", codes);
        assert_eq!(codes.get("401"), None);
    }

    #[test]
    fn cookie_zera_a_cada_iteracao_e_o_manual_ganha() {
        // Sem login nesta iteração, o cookie da anterior não vale: 401 nas duas.
        let codes = run(|base| vec![get("GET", format!("{}/me", base))], 2);
        assert_eq!(codes.get("401"), Some(&2), "{:?}", codes);
        // Cookie no header da request: vai como está.
        let codes = run(
            |base| {
                let mut manual = get("GET", format!("{}/me", base));
                manual.headers = vec![LoadTestKeyValue { key: "Cookie".into(), value: "manual=1".into(), enabled: true }];
                vec![get("POST", format!("{}/login", base)), manual]
            },
            1,
        );
        assert_eq!(codes.get("200"), Some(&2), "{:?}", codes);
    }

    #[test]
    fn erro_de_rede_diz_o_tipo() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            // Porta fechada: "connection failed" (antes: "error").
            let closed = {
                let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
                l.local_addr().unwrap()
            };
            let agg = Aggregator::new();
            let stop = StopSignal::new();
            send_one(&reqwest::Client::new(), &get("GET", format!("http://{}/", closed)), &HashMap::new(), &agg, &stop, None).await;
            // Servidor que não responde: "timeout".
            let stuck = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let stuck_addr = stuck.local_addr().unwrap();
            tokio::spawn(async move {
                let mut held = vec![];
                loop {
                    held.push(stuck.accept().await.unwrap().0);
                }
            });
            let quick = reqwest::Client::builder().timeout(Duration::from_millis(200)).build().unwrap();
            send_one(&quick, &get("GET", format!("http://{}/", stuck_addr)), &HashMap::new(), &agg, &stop, None).await;
            let codes = agg.status_codes.lock().unwrap().clone();
            assert_eq!(codes.get("connection failed"), Some(&1), "{:?}", codes);
            assert_eq!(codes.get("timeout"), Some(&1), "{:?}", codes);
            assert_eq!(agg.requests_failed.load(Ordering::Relaxed), 2);
        });
    }
}

#[cfg(test)]
mod pre_request_view_tests {
    use super::*;

    fn quote_step(pre: &str) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: Some("Create quote".into()),
            method: "POST".into(),
            url: "{{base}}/quote".into(),
            path_params: vec![],
            headers: vec![],
            disabled_default_headers: vec![],
            body: Some(r#"{"n": {{num}}}"#.into()),
            auth: Some(LoadTestAuthConfig { auth_type: "bearer".into(), token: Some("{{tok}}".into()), ..Default::default() }),
            pre_request_script: Some(pre.into()),
            post_response_script: None,
        }
    }

    fn env() -> HashMap<String, String> {
        [("base", "http://api"), ("num", "5"), ("tok", "T1")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn script_ve_o_request_resolvido_como_no_send() {
        // Antes: url "{{base}}/quote", Authorization undefined, JSON.parse lançava.
        let script = r#"pm.environment.set("seenUrl", pm.request.url.toString());
pm.environment.set("seenAuth", String(pm.request.headers.get("Authorization")));
const b = JSON.parse(pm.request.body.raw); b.n += 1; pm.request.body.raw = JSON.stringify(b);"#;
        let s = quote_step(script);
        let engine = ScriptEngine::new(env(), false).unwrap();
        let mut vu_env = env();
        let PreRequest::Send(request) = run_pre_request(&engine, script, &s, &mut vu_env) else {
            panic!("pre-request falhou");
        };
        assert_eq!(vu_env.get("seenUrl").map(String::as_str), Some("http://api/quote"));
        assert_eq!(vu_env.get("seenAuth").map(String::as_str), Some("Bearer T1"));
        assert_eq!(request.body.as_deref(), Some(r#"{"n":6}"#));
        assert_eq!(request.url, "http://api/quote");
        assert_eq!(request.headers.get("Authorization").map(String::as_str), Some("Bearer T1"));
    }

    #[test]
    fn o_que_o_script_nao_mexe_usa_as_variaveis_novas() {
        // O script troca o token: o Authorization (que ele não editou) sai com o novo.
        let script = r#"pm.environment.set("tok", "T2"); pm.request.url = pm.request.url + "?v={{num}}";"#;
        let s = quote_step(script);
        let engine = ScriptEngine::new(env(), false).unwrap();
        let mut vu_env = env();
        let PreRequest::Send(request) = run_pre_request(&engine, script, &s, &mut vu_env) else {
            panic!("pre-request falhou");
        };
        assert_eq!(request.headers.get("Authorization").map(String::as_str), Some("Bearer T2"));
        // O {{num}} que o script escreveu é resolvido.
        assert_eq!(request.url, "http://api/quote?v=5");
        assert_eq!(request.body.as_deref(), Some(r#"{"n": 5}"#));
    }

    #[test]
    fn dinamica_que_o_script_viu_e_a_que_vai() {
        // O script assina o body: o {{$guid}} não pode ser outro no envio.
        let script = r#"pm.environment.set("assinado", pm.request.body.raw); pm.environment.set("tok", "T2");"#;
        let mut s = quote_step(script);
        s.body = Some(r#"{"id":"{{$guid}}","n":{{num}}}"#.into());
        s.headers = vec![LoadTestKeyValue { key: "X-Id".into(), value: "{{$guid}}".into(), enabled: true }];
        let engine = ScriptEngine::new(env(), false).unwrap();
        let mut vu_env = env();
        let PreRequest::Send(request) = run_pre_request(&engine, script, &s, &mut vu_env) else {
            panic!("pre-request falhou");
        };
        assert_eq!(request.body.as_ref(), vu_env.get("assinado"));
        assert_eq!(request.headers.get("Authorization").map(String::as_str), Some("Bearer T2"));
    }

    #[test]
    fn erro_de_script_traz_a_mensagem_e_o_passo() {
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let err = engine.run("throw new Error('saldo insuficiente');", ScriptRequest::default(), None).result.unwrap_err();
        // Antes: "Exception generated by QuickJS".
        assert_eq!(err, "Error: saldo insuficiente");
        let err = engine.run("JSON.parse('{x');", ScriptRequest::default(), None).result.unwrap_err();
        assert!(err.contains("Expected property name"), "{}", err);

        let agg = Aggregator::new();
        for _ in 0..3 {
            record_script_error(&agg, "Create quote", "pre-request", "Error: a", &HashMap::new());
        }
        for i in 0..10 {
            record_script_error(&agg, "Pay", "post-response", &format!("Error: {}", i), &HashMap::new());
        }
        let snap = build_snapshot("T", &agg, Instant::now(), true, &[]);
        assert_eq!(snap.script_errors, 13);
        assert_eq!(snap.script_error_samples.len(), MAX_SCRIPT_ERROR_SAMPLES);
        assert_eq!(snap.script_error_samples[0], LoadTestScriptError { step: "Create quote".into(), phase: "pre-request".into(), message: "Error: a".into(), count: 3 });
        let json = serde_json::to_value(&snap).unwrap();
        assert_eq!(json["scriptErrorSamples"][0]["step"], "Create quote");
        assert_eq!(step_label(&LoadTestFlowStep { name: None, ..quote_step("") }, 2), "Step 3");
    }
}

#[cfg(test)]
mod script_interrupt_tests {
    use super::*;

    fn looping(pre: &str) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: Some("Poll".into()),
            method: "GET".into(),
            url: "http://127.0.0.1:9/".into(),
            path_params: vec![],
            headers: vec![],
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: Some(pre.into()),
            post_response_script: None,
        }
    }

    #[test]
    fn script_sem_fim_vira_erro_e_o_runtime_continua_usavel() {
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let t0 = Instant::now();
        let err = engine.run("while (true) {}", ScriptRequest::default(), None).result.unwrap_err();
        assert!(err.starts_with("Script took longer than 0.3 s"), "{}", err);
        assert!(t0.elapsed() < Duration::from_secs(3));
        // O próximo script roda normalmente.
        assert!(engine.run("pm.environment.set('a', '1');", ScriptRequest::default(), None).result.is_ok());
    }

    #[test]
    fn stop_encerra_o_teste_com_script_em_laco() {
        // Antes: o teste não terminava nunca (nem pela duração, nem pelo Stop).
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let agg = Arc::new(Aggregator::new());
            let stop = Arc::new(StopSignal::new());
            let t0 = Instant::now();
            // Stop em 0,1 s, antes do limite de tempo do script (0,3 s nos testes).
            let hs = spawn_constant_vus(
                agg.clone(), stop.clone(), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![looping("while (true) {}")], HashMap::new(), 1,
                Some(t0 + Duration::from_secs(30)), None,
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
            stop.stop();
            let all = async {
                for h in hs {
                    let _ = h.await;
                }
            };
            assert!(tokio::time::timeout(Duration::from_secs(5), all).await.is_ok(), "o teste não terminou");
            // Interrompido pelo Stop: não conta como erro do script.
            assert_eq!(agg.script_errors.load(Ordering::Relaxed), 0);
        });
    }

    #[test]
    fn script_lento_conta_como_erro_com_mensagem() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let agg = Arc::new(Aggregator::new());
            let hs = spawn_constant_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![looping("while (true) {}")], HashMap::new(), 1, None, Some(2),
            );
            for h in hs {
                let _ = h.await;
            }
            let snap = build_snapshot("T", &agg, Instant::now(), true, &[]);
            assert_eq!(snap.script_errors, 2);
            assert_eq!(snap.script_error_samples[0].step, "Poll");
            assert!(snap.script_error_samples[0].message.starts_with("Script took longer than"));
            // Nenhuma request saiu (o pre-request falhou nas duas iterações).
            assert_eq!(snap.requests_total, 0);
        });
    }
}

#[cfg(test)]
mod reuse_and_capacity_tests {
    use super::*;

    #[test]
    fn script_com_const_roda_em_todas_as_iteracoes() {
        // Antes: 2ª execução → "redeclaration of 'data'".
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let h = HashMap::new();
        let script = "const data = pm.response.json(); let n = 1; class K {} pm.environment.set('id', data.id);";
        for id in ["a", "b", "c"] {
            let body = format!(r#"{{"id":"{}"}}"#, id);
            let run = engine.run(script, ScriptRequest::default(), Some((body.as_str(), 200, &h, 1.0)));
            assert!(run.result.is_ok(), "{:?}", run.result);
            assert_eq!(engine.snapshot_env().get("id").map(String::as_str), Some(id));
        }
        // Outro passo com o mesmo nome de constante, no mesmo VU.
        let other = engine.run("const data = 1; pm.environment.set('x', String(data));", ScriptRequest::default(), None);
        assert!(other.result.is_ok(), "{:?}", other.result);
        // Comentário de linha no fim do script não quebra o bloco.
        assert!(engine.run("pm.environment.set('y', '1') // fim", ScriptRequest::default(), None).result.is_ok());
    }

    #[test]
    fn bootstrap_continua_lendo_a_resposta_de_cada_execucao() {
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let h = HashMap::new();
        for (body, code) in [("primeira", 201), ("segunda", 409)] {
            let run = engine.run(
                "pm.environment.set('b', responseBody); pm.environment.set('c', String(pm.response.code));",
                ScriptRequest::default(),
                Some((body, code, &h, 1.0)),
            );
            assert!(run.result.is_ok(), "{:?}", run.result);
            assert_eq!(engine.snapshot_env().get("b").map(String::as_str), Some(body));
            assert_eq!(engine.snapshot_env().get("c").map(String::as_str), Some(code.to_string().as_str()));
        }
    }

    #[test]
    fn vus_de_fluxo_somam_entre_testes() {
        // Antes: cada teste podia ter 500, e dois juntos passavam do pool de threads.
        let first = reserve_flow_vus(400).unwrap();
        let err = reserve_flow_vus(200).err().unwrap();
        assert!(err.contains("running with 400 VUs") && err.contains("this one needs 200"), "{}", err);
        assert!(reserve_flow_vus(0).is_ok());
        drop(first);
        let second = reserve_flow_vus(500).unwrap();
        drop(second);
        assert_eq!(ACTIVE_FLOW_VUS.load(Ordering::SeqCst), 0);
    }
}

#[cfg(test)]
mod checks_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Sempre 200, mas com erro de negócio no body.
    async fn business_error_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = listener.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    loop {
                        match s.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            _ => {}
                        }
                        let body = r#"{"success":false}"#;
                        let resp = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}", body.len(), body);
                        let _ = s.write_all(resp.as_bytes()).await;
                    }
                });
            }
        });
        format!("http://{}/", addr)
    }

    #[test]
    fn pm_test_que_falha_aparece_no_resumo_e_no_threshold() {
        // Antes: 0% de erro, nenhum sinal — o pm.test falhava em silêncio.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let url = business_error_server().await;
            let step = LoadTestFlowStep {
                name: Some("Create order".into()),
                method: "POST".into(),
                url,
                path_params: vec![],
                headers: vec![],
                disabled_default_headers: vec![],
                body: None,
                auth: None,
                pre_request_script: Some(r#"pm.test("pre ok", function () {});"#.into()),
                post_response_script: Some(
                    r#"pm.test("status 200", function () { pm.expect(pm.response.code).to.equal(200); });
pm.test("order created", function () { pm.expect(pm.response.json().success).to.equal(true); });"#
                        .into(),
                ),
            };
            let agg = Arc::new(Aggregator::new());
            let hs = spawn_constant_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![step], HashMap::new(), 1, None, Some(3),
            );
            for h in hs {
                let _ = h.await;
            }
            let th = vec![LoadTestThreshold { metric: "checks".into(), operator: ">=".into(), value: 99.0 }];
            let snap = build_snapshot("T", &agg, Instant::now(), true, &th);
            assert_eq!(snap.requests_failed, 0);
            assert_eq!((snap.checks_passed, snap.checks_failed), (6, 3));
            assert_eq!(snap.check_failure_samples.len(), 1);
            let failure = &snap.check_failure_samples[0];
            assert_eq!((failure.step.as_str(), failure.name.as_str(), failure.count), ("Create order", "order created", 3));
            assert!(!failure.message.is_empty());
            let result = &snap.threshold_results[0];
            assert!((result.actual - 66.666).abs() < 0.01 && !result.passed, "{:?}", result);
            let json = serde_json::to_value(&snap).unwrap();
            assert_eq!(json["checksFailed"], 3);
            assert_eq!(json["checkFailureSamples"][0]["name"], "order created");
        });
    }

    #[test]
    fn threshold_checks_sem_pm_test_nao_passa() {
        let agg = Aggregator::new();
        agg.requests_total.store(5, Ordering::Relaxed);
        agg.requests_ok.store(5, Ordering::Relaxed);
        let th = vec![LoadTestThreshold { metric: "checks".into(), operator: ">=".into(), value: 0.0 }];
        let snap = build_snapshot("T", &agg, Instant::now(), true, &th);
        assert!(!snap.threshold_results[0].passed);
        assert_eq!(snap.threshold_results[0].note.as_deref(), Some("not evaluated: no pm.test ran"));
        assert!(validate_thresholds(&th).is_ok());
    }
}

#[cfg(test)]
mod legacy_and_runtime_tests {
    use super::*;

    #[test]
    fn tests_legado_entra_nos_checks_mesmo_com_erro() {
        // Antes: nada registrado (o Send recolhia, a carga não).
        let engine = ScriptEngine::new(HashMap::new(), false).unwrap();
        let h = HashMap::new();
        let r = engine.run(
            r#"tests["Status is 200"] = responseCode.code === 200; tests["Has id"] = true;"#,
            ScriptRequest::default(),
            Some(("{}", 500, &h, 1.0)),
        );
        assert!(r.result.is_ok());
        let mut got = engine.take_tests();
        got.sort();
        assert_eq!(got, vec![("Has id".to_string(), true, String::new()), ("Status is 200".to_string(), false, String::new())]);
        // Script que quebra depois de marcar: o que já tinha sido marcado conta.
        let r = engine.run(r#"tests["antes"] = true; throw new Error("x");"#, ScriptRequest::default(), Some(("{}", 200, &h, 1.0)));
        assert!(r.result.is_err());
        assert_eq!(engine.take_tests(), vec![("antes".to_string(), true, String::new())]);
        // A execução seguinte começa sem os da anterior.
        engine.run("1;", ScriptRequest::default(), None);
        assert!(engine.take_tests().is_empty());
    }

    #[test]
    fn runtime_que_nao_inicia_vira_erro_de_script() {
        // Antes: scripts pulados em silêncio, request contada como sucesso.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let step = LoadTestFlowStep {
                name: Some("Login".into()),
                method: "GET".into(),
                url: "http://127.0.0.1:9/".into(),
                path_params: vec![],
                headers: vec![],
                disabled_default_headers: vec![],
                body: None,
                auth: None,
                pre_request_script: Some("pm.environment.set('a', '1');".into()),
                post_response_script: None,
            };
            let env: HashMap<String, String> = [("__test_engine_fails".to_string(), "1".to_string())].into_iter().collect();
            let agg = Arc::new(Aggregator::new());
            let hs = spawn_constant_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![step], env, 1, None, Some(2),
            );
            for h in hs {
                let _ = h.await;
            }
            let snap = build_snapshot("T", &agg, Instant::now(), true, &[]);
            assert_eq!(snap.script_errors, 2);
            assert_eq!(snap.script_error_samples[0].message, "Script runtime failed to start");
            assert_eq!(snap.requests_total, 0);
        });
    }
}

#[cfg(test)]
mod allowed_origins_tests {
    use super::*;

    #[test]
    fn so_os_enderecos_liberados() {
        let http = |allowed: Option<Vec<String>>| HttpConfig { verify_ssl: true, timeout: None, allowed_origins: allowed };
        let some = http(Some(vec!["https://api.example".into()]));
        assert!(some.allows("https://API.example:443/x"));
        assert!(!some.allows("https://api.example@attacker.example/x"));
        assert!(!some.allows("http://api.example/x"));
        assert!(!some.allows("{{base}}/x"));
        assert!(http(None).allows("https://qualquer.example"));
    }

    // Um redirect pra fora da lista para no 302: o x-api-key não chega lá.
    #[tokio::test]
    async fn redirect_pra_fora_nao_e_seguido() {
        let target = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let target_url = format!("http://{}/", target.local_addr().unwrap());
        let open = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let open_origin = format!("http://{}", open.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut s, _) = open.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let _ = s.read(&mut buf).await;
            let _ = s.write_all(format!("HTTP/1.1 302 Found
Location: {target_url}
Content-Length: 0
Connection: close

").as_bytes()).await;
        });
        let client = HttpConfig { verify_ssl: true, timeout: Some(Duration::from_secs(5)), allowed_origins: Some(vec![open_origin.clone()]) }.client(None).unwrap();
        let response = client.get(&open_origin).header("x-api-key", "fake").send().await.unwrap();
        assert_eq!(response.status().as_u16(), 302);
        assert!(tokio::time::timeout(Duration::from_millis(200), target.accept()).await.is_err());
    }

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
}

#[cfg(test)]
mod redirect_cookie_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// POST /login → 302 com Set-Cookie → /home; /me exige o cookie; /manual
    /// exige exatamente o cookie escrito à mão.
    async fn form_login_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = listener.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    loop {
                        let n = match s.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                        let cookie_line = req.lines().find(|l| l.starts_with("cookie:")).unwrap_or("").to_string();
                        let ok = if req.starts_with("post /login") {
                            None
                        } else if req.starts_with("get /home") || req.starts_with("get /me") {
                            Some(cookie_line.contains("session=abc"))
                        } else {
                            Some(cookie_line.trim() == "cookie: manual=1")
                        };
                        let resp = match ok {
                            None => "HTTP/1.1 302 Found\r\nLocation: /home\r\nSet-Cookie: session=abc; Path=/\r\nContent-Length: 0\r\n\r\n",
                            Some(true) => "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n",
                            Some(false) => "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n",
                        };
                        let _ = s.write_all(resp.as_bytes()).await;
                    }
                });
            }
        });
        format!("http://{}", addr)
    }

    fn step(method: &str, url: String, cookie: Option<&str>) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: method.into(),
            url,
            path_params: vec![],
            headers: cookie
                .map(|c| vec![LoadTestKeyValue { key: "Cookie".into(), value: c.into(), enabled: true }])
                .unwrap_or_default(),
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: None,
            post_response_script: None,
        }
    }

    #[test]
    fn cookie_do_redirect_vale_no_redirect_e_nos_passos_seguintes() {
        // Antes: {"200": 1, "401": 1} — o Set-Cookie do 302 se perdia.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let base = form_login_server().await;
            let agg = Arc::new(Aggregator::new());
            let hs = spawn_constant_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![
                    step("POST", format!("{}/login", base), None),
                    step("GET", format!("{}/me", base), None),
                    step("GET", format!("{}/manual", base), Some("manual=1")),
                ],
                HashMap::new(), 1, None, Some(2),
            );
            for h in hs {
                let _ = h.await;
            }
            let codes = agg.status_codes.lock().unwrap().clone();
            // Login (seguindo até /home com o cookie), /me e /manual: 200 nas 2 iterações.
            assert_eq!(codes.get("200"), Some(&6), "{:?}", codes);
            assert_eq!(codes.get("401"), None, "{:?}", codes);
        });
    }
}

#[cfg(test)]
mod ramp_iteration_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn rampa_termina_a_iteracao_em_andamento() {
        // Antes: 14 criações e 10 cancelamentos — o VU parava no meio do fluxo.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let creates = Arc::new(AtomicU64::new(0));
            let cancels = Arc::new(AtomicU64::new(0));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let (c1, c2) = (creates.clone(), cancels.clone());
            tokio::spawn(async move {
                loop {
                    let (mut s, _) = listener.accept().await.unwrap();
                    let (c1, c2) = (c1.clone(), c2.clone());
                    tokio::spawn(async move {
                        let mut buf = vec![0u8; 8192];
                        loop {
                            let n = match s.read(&mut buf).await {
                                Ok(0) | Err(_) => break,
                                Ok(n) => n,
                            };
                            let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                            tokio::time::sleep(Duration::from_millis(150)).await;
                            if req.starts_with("post /create") {
                                c1.fetch_add(1, Ordering::SeqCst);
                            }
                            if req.starts_with("post /cancel") {
                                c2.fetch_add(1, Ordering::SeqCst);
                            }
                            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").await;
                        }
                    });
                }
            });
            let mk = |p: &str| LoadTestFlowStep {
                name: None,
                method: "POST".into(),
                url: format!("http://{}{}", addr, p),
                path_params: vec![],
                headers: vec![],
                disabled_default_headers: vec![],
                body: None,
                auth: None,
                pre_request_script: None,
                post_response_script: None,
            };
            let agg = Arc::new(Aggregator::new());
            let stages = vec![LoadTestStage { target_vus: 6, duration_secs: 1 }, LoadTestStage { target_vus: 0, duration_secs: 1 }];
            let hs = spawn_ramping_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![mk("/create"), mk("/wait"), mk("/cancel")], HashMap::new(), stages, Instant::now(),
            );
            for h in hs {
                let _ = h.await;
            }
            let (created, cancelled) = (creates.load(Ordering::SeqCst), cancels.load(Ordering::SeqCst));
            assert!(created > 0);
            assert_eq!(created, cancelled, "iterações cortadas no meio: {} criações, {} cancelamentos", created, cancelled);
        });
    }
}

#[cfg(test)]
mod timeout_setting_tests {
    use super::*;

    #[test]
    fn timeout_segue_as_settings_como_o_send() {
        // Antes: sempre 30 s, qualquer que fosse o Settings > Network.
        assert_eq!(request_timeout(None, Some(120_000)), Some(Duration::from_secs(120)));
        assert_eq!(request_timeout(None, Some(5_000)), Some(Duration::from_secs(5)));
        // 0 = sem limite, como no Send.
        assert_eq!(request_timeout(None, Some(0)), None);
        // Explícito no config ganha; sem as Settings, o padrão.
        assert_eq!(request_timeout(Some(7), Some(120_000)), Some(Duration::from_secs(7)));
        assert_eq!(request_timeout(None, None), Some(Duration::from_secs(DEFAULT_TIMEOUT_SECS)));
    }

    #[test]
    fn sem_limite_o_stop_ainda_encerra() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move {
                let mut held = vec![];
                loop {
                    held.push(listener.accept().await.unwrap().0);
                }
            });
            let step = LoadTestFlowStep {
                name: None,
                method: "GET".into(),
                url: format!("http://{}/", addr),
                path_params: vec![],
                headers: vec![],
                disabled_default_headers: vec![],
                body: None,
                auth: None,
                pre_request_script: None,
                post_response_script: None,
            };
            let stop = Arc::new(StopSignal::new());
            let agg = Arc::new(Aggregator::new());
            let t0 = Instant::now();
            let hs = spawn_constant_vus(
                agg, stop.clone(), HttpConfig { verify_ssl: true, timeout: None, allowed_origins: None }, tokio::runtime::Handle::current(),
                vec![step], HashMap::new(), 1, None, Some(1),
            );
            tokio::time::sleep(Duration::from_millis(200)).await;
            stop.stop();
            for h in hs {
                let _ = h.await;
            }
            assert!(t0.elapsed() < Duration::from_secs(2));
        });
    }
}

#[cfg(test)]
mod minor_fixes_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn scripted(url: String, pre: &str) -> LoadTestFlowStep {
        LoadTestFlowStep {
            name: None,
            method: "GET".into(),
            url,
            path_params: vec![],
            headers: vec![],
            disabled_default_headers: vec![],
            body: None,
            auth: None,
            pre_request_script: Some(pre.into()),
            post_response_script: None,
        }
    }

    #[test]
    fn metodo_invalido_vira_falha_sem_envio() {
        // Antes: virava GET em silêncio.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let agg = Arc::new(Aggregator::new());
            let hs = spawn_constant_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![scripted("http://127.0.0.1:9/".into(), "pm.request.method = 'BAD METHOD';")], HashMap::new(), 1, None, Some(1),
            );
            for h in hs {
                let _ = h.await;
            }
            let codes = agg.status_codes.lock().unwrap().clone();
            assert_eq!(codes.get("invalid method"), Some(&1), "{:?}", codes);
            assert_eq!(codes.len(), 1, "nada foi enviado: {:?}", codes);
            assert_eq!(agg.requests_failed.load(Ordering::Relaxed), 1);
        });
    }

    #[test]
    fn rampa_com_todos_os_stages_em_zero_e_recusada() {
        let zero = vec![LoadTestStage { target_vus: 0, duration_secs: 30 }, LoadTestStage { target_vus: 0, duration_secs: 30 }];
        assert_eq!(validate_stages(&zero).unwrap_err(), ALL_STAGES_ZERO);
        assert!(validate_stages(&[LoadTestStage { target_vus: 0, duration_secs: 5 }, LoadTestStage { target_vus: 1, duration_secs: 5 }]).is_ok());
    }

    #[test]
    fn vus_ativos_incluem_quem_termina_a_iteracao_ao_descer_a_rampa() {
        // Antes: o alvo (0) — os VUs terminando a iteração em andamento sumiam do gráfico.
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move {
                loop {
                    let (mut s, _) = listener.accept().await.unwrap();
                    tokio::spawn(async move {
                        let mut buf = vec![0u8; 4096];
                        loop {
                            match s.read(&mut buf).await {
                                Ok(0) | Err(_) => break,
                                _ => {}
                            }
                            tokio::time::sleep(Duration::from_millis(800)).await;
                            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").await;
                        }
                    });
                }
            });
            let agg = Arc::new(Aggregator::new());
            let started = Instant::now();
            // 3 VUs por 1 s, cai pra 0 na hora, e 0 por mais 2 s.
            let stages = vec![
                LoadTestStage { target_vus: 3, duration_secs: 1 },
                LoadTestStage { target_vus: 0, duration_secs: 0 },
                LoadTestStage { target_vus: 0, duration_secs: 2 },
            ];
            let hs = spawn_ramping_vus(
                agg.clone(), Arc::new(StopSignal::new()), HttpConfig::default(), tokio::runtime::Handle::current(),
                vec![scripted(format!("http://{}/", addr), "1;")], HashMap::new(), stages, started,
            );
            tokio::time::sleep_until((started + Duration::from_millis(1300)).into()).await;
            let during_ramp_down = agg.vus_active.load(Ordering::Relaxed);
            for h in hs {
                let _ = h.await;
            }
            assert!(during_ramp_down > 0, "VUs terminando a iteração não apareceram");
            assert!(during_ramp_down <= 3);
            assert_eq!(agg.vus_active.load(Ordering::Relaxed), 0);
        });
    }
}

#[cfg(test)]
mod vus_in_use_tests {
    use super::*;

    #[test]
    fn comando_informa_os_vus_reservados() {
        let before = load_test_flow_vus_in_use();
        let r = reserve_flow_vus(7).unwrap();
        assert!(load_test_flow_vus_in_use() >= before + 7);
        drop(r);
    }
}

#[cfg(test)]
mod live_rps_tests {
    use super::*;

    #[test]
    fn rps_ao_vivo_usa_o_intervalo_real() {
        // 300 requests em 600 ms reais = 500/s (antes: 300 / 0,5 s = 600/s, 20% a mais).
        assert!((rps_between(1_000, 1_300, Duration::from_millis(600)) - 500.0).abs() < 1e-9);
        assert!((rps_between(0, 100, Duration::from_millis(500)) - 200.0).abs() < 1e-9);
        // Sem tempo nenhum não divide por zero.
        assert!(rps_between(0, 5, Duration::ZERO).is_finite());
        assert_eq!(rps_between(10, 5, Duration::from_millis(500)), 0.0);
    }
}

#[cfg(test)]
mod secret_mask_tests {
    use super::*;

    const JWT: &str = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJsZWFrIn0.c2lnbmF0dXJlLWxlYWs";

    #[test]
    fn mensagens_das_amostras_sem_segredo() {
        // Antes: o token ia inteiro pras amostras (MCP, histórico, export).
        let env: HashMap<String, String> = [("bearerToken", "opaque-token-123456"), ("baseUrl", "https://api.example")]
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let masked = mask_secrets(&format!("expected '{}' to equal 'x'", JWT), &env);
        assert_eq!(masked, "expected '•••' to equal 'x'");
        assert_eq!(mask_secrets("Error: Bearer abcdefghij123 rejected", &env), "Error: Bearer ••• rejected");
        // Valor de variável com cara de segredo vira o nome; o resto fica.
        assert_eq!(
            mask_secrets("got opaque-token-123456 from https://api.example", &env),
            "got {{bearerToken}} from https://api.example"
        );
        assert_eq!(mask_secrets("Error: saldo insuficiente", &env), "Error: saldo insuficiente");
    }

    #[test]
    fn amostras_gravadas_ja_saem_mascaradas() {
        let agg = Aggregator::new();
        let env: HashMap<String, String> = [("msal".to_string(), JWT.to_string())].into_iter().collect();
        record_script_error(&agg, "Login", "post-response", &format!("Error: token {}", JWT), &env);
        record_checks(&agg, "Login", vec![("token ok".into(), false, format!("expected '{}' to be empty", JWT))], &env);
        let snap = build_snapshot("T", &agg, Instant::now(), true, &[]);
        let json = serde_json::to_string(&snap).unwrap();
        assert!(!json.contains(JWT), "{}", json);
        assert_eq!(snap.script_error_samples[0].message, "Error: token {{msal}}");
    }
}
