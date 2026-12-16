// ─────────────────────────────────────────────────────────────────────────
// Servidor MCP local (Claude Code → DevFlow)
//
// Este módulo é SÓ TRANSPORTE. Ele não sabe nada sobre collections,
// environments ou execução de request: recebe um JSON-RPC via HTTP em
// 127.0.0.1, repassa pro frontend por evento Tauri, espera a resposta e
// devolve pro cliente.
//
// O motivo de a lógica ficar no frontend: todo o pipeline de execução
// (resolução multi-passe de {{vars}}, path params, os tipos de auth,
// sanitização do body, scripts pre/post) já existe em TypeScript
// (runCollectionRequest.ts). Reimplementar isso em Rust criaria duas
// versões que divergem na primeira mudança.
//
// Segurança: escuta só em 127.0.0.1 e exige `Authorization: Bearer <token>`
// em toda requisição. Sem isso, qualquer processo local conseguiria disparar
// requests autenticadas usando os seus environments.
//
// Quem está conectado: o MCP por HTTP não mantém conexão aberta (cada chamada
// é uma requisição). No `initialize` o servidor entrega um `Mcp-Session-Id`,
// que o cliente devolve em toda chamada e encerra com DELETE; junto com o
// User-Agent, isso vai pro frontend, que monta a lista de sessões.
// ─────────────────────────────────────────────────────────────────────────

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

// Requisição aguardando resposta do frontend. O prazo é renovado pelo
// heartbeat (mcp_heartbeat) enquanto a ferramenta trabalha.
struct PendingEntry {
    tx: oneshot::Sender<String>,
    deadline: Instant,
    // Sessão MCP da chamada: encerrar a sessão no painel devolve erro a ela.
    session: Option<String>,
    // Avisos de progresso (notifications/progress) pro cliente, só quando a
    // resposta vai por SSE — ver mcp_progress.
    progress: Option<tokio::sync::mpsc::UnboundedSender<String>>,
}

// ── Log do servidor em arquivo (app_log_dir/mcp.log, ~1 MB + 1 antigo) ──
// Pra investigar depois o que aconteceu enquanto ninguém olhava: conexões
// recusadas, sessões encerradas, janela que parou de responder, reinícios.
// Nunca grava token nem corpo de chamada.
fn mcp_log_path() -> &'static Mutex<Option<std::path::PathBuf>> {
    static PATH: OnceLock<Mutex<Option<std::path::PathBuf>>> = OnceLock::new();
    PATH.get_or_init(|| Mutex::new(None))
}

/// "2026-11-23 14:05:09Z" a partir do relógio do sistema (sem dependência).
fn utc_timestamp() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}Z", rem / 3600, (rem % 3600) / 60, rem % 60)
}

fn mcp_log(line: &str) {
    let Some(path) = mcp_log_path().lock().ok().and_then(|p| p.clone()) else { return };
    if std::fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false) {
        let _ = std::fs::rename(&path, path.with_extension("log.1"));
    }
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{} {}", utc_timestamp(), line);
    }
}

/// As últimas linhas do log do servidor (pro "Copy diagnostics").
#[tauri::command]
pub fn mcp_log_tail(max_lines: Option<usize>) -> String {
    let Some(path) = mcp_log_path().lock().ok().and_then(|p| p.clone()) else { return String::new() };
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    let keep = max_lines.unwrap_or(80).min(lines.len());
    lines[lines.len() - keep..].join("\n")
}

/// Aviso de progresso de uma chamada (ex. run_collection: "passo 4/12"). Vai
/// pro cliente como evento SSE; também conta como sinal de vida.
#[tauri::command]
pub fn mcp_progress(id: u64, payload: String) {
    if let Ok(mut map) = pending().lock() {
        if let Some(entry) = map.get_mut(&id) {
            entry.deadline = Instant::now() + Duration::from_secs(FRONTEND_IDLE_TIMEOUT_SECS);
            if let Some(tx) = &entry.progress {
                let _ = tx.send(payload);
            }
        }
    }
}

// Resposta interna que o mcp_end_session manda pra uma chamada pendurada da
// sessão encerrada: o laço de espera troca pelo erro JSON-RPC com o id certo.
const ENDED_SENTINEL: &str = "\u{0}devflow-session-ended";

// Sessões encerradas pelo usuário no painel do DevFlow. Chamada com uma delas
// recebe 404 — pela especificação, o cliente precisa abrir sessão nova
// (initialize) — em vez de seguir usando o servidor sem ninguém ver.
fn ended_sessions() -> &'static Mutex<HashSet<String>> {
    static ENDED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    ENDED.get_or_init(|| Mutex::new(HashSet::new()))
}

// Requisições aguardando resposta do frontend, por id.
type PendingMap = Mutex<HashMap<u64, PendingEntry>>;

fn pending() -> &'static PendingMap {
    static PENDING: OnceLock<PendingMap> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_id() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    COUNTER.fetch_add(1, Ordering::Relaxed)
}

// Handle da task do listener, pra conseguir parar o servidor. Mutex do tokio
// porque start/stop ESPERAM o listener antigo morrer segurando o lock: assim
// dois starts seguidos (o religar da abertura roda duas vezes no modo dev, o
// "Regenerate token" reinicia) entram em fila em vez de se cruzarem.
fn server_task() -> &'static tokio::sync::Mutex<Option<JoinHandle<()>>> {
    static TASK: OnceLock<tokio::sync::Mutex<Option<JoinHandle<()>>>> = OnceLock::new();
    TASK.get_or_init(|| tokio::sync::Mutex::new(None))
}

// Token anterior, depois de um "Regenerate token": continua aceito por
// PREVIOUS_TOKEN_GRACE_MS. Cada sessão do Claude Code guarda o token de quando
// abriu; sem isto, regenerar derrubava todas as sessões abertas na hora — e
// regenerar era justamente o que o usuário tentava quando "não conectava".
#[derive(Clone)]
struct PreviousToken {
    token: String,
    rotated_at_ms: u64,
    /// "Regenerate and revoke old now": não vale nem dentro do prazo.
    revoked: bool,
}

const PREVIOUS_TOKEN_GRACE_MS: u64 = 24 * 60 * 60 * 1000;
// Por quanto tempo o token anterior ainda é RECONHECIDO (não aceito) depois
// do prazo: dá pra dizer ao agente "esse token foi regenerado" em vez de um
// 401 que ele nunca lê.
const PREVIOUS_TOKEN_MEMORY_MS: u64 = 7 * 24 * 60 * 60 * 1000;

fn previous_token() -> &'static Mutex<Option<PreviousToken>> {
    static PREVIOUS: OnceLock<Mutex<Option<PreviousToken>>> = OnceLock::new();
    PREVIOUS.get_or_init(|| Mutex::new(None))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, PartialEq)]
enum TokenCheck {
    Current,
    /// O token anterior, ainda no prazo: aceito, mas a sessão aparece marcada.
    Previous,
    /// O token anterior, depois do prazo: recusado com o motivo certo.
    Rotated { hours_ago: u64 },
    /// O token anterior, revogado de propósito (vazou).
    Revoked,
    Missing,
    Wrong,
}

// Comparação em tempo constante (o tempo não revela quantos caracteres batem).
fn same_secret(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn check_token(provided: Option<&str>, current: &str, previous: Option<&PreviousToken>, now: u64) -> TokenCheck {
    let Some(provided) = provided else { return TokenCheck::Missing };
    if !current.is_empty() && same_secret(provided, current) {
        return TokenCheck::Current;
    }
    if let Some(prev) = previous.filter(|p| !p.token.is_empty() && same_secret(&p.token, provided)) {
        let age = now.saturating_sub(prev.rotated_at_ms);
        if age >= PREVIOUS_TOKEN_MEMORY_MS {
            return TokenCheck::Wrong;
        }
        if prev.revoked {
            return TokenCheck::Revoked;
        }
        return if age < PREVIOUS_TOKEN_GRACE_MS {
            TokenCheck::Previous
        } else {
            TokenCheck::Rotated { hours_ago: age / 3_600_000 }
        };
    }
    TokenCheck::Wrong
}

/// Token próprio do Azul EngAI, derivado do principal (HMAC): troca junto com ele,
/// não precisa ser guardado, e quem o tem não chega ao principal. É ele, e não um
/// cabeçalho que o cliente escolhe mandar, que diz que a chamada é do Azul EngAI.
pub fn azul_token(main: &str) -> String {
    if main.is_empty() {
        return String::new();
    }
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, main.as_bytes());
    ring::hmac::sign(&key, b"devflow-mcp:azul-engai").as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// O principal ou o do Azul EngAI. O bool diz que foi o do Azul EngAI.
fn check_any_token(provided: Option<&str>, current: &str, previous: Option<&PreviousToken>, now: u64) -> (TokenCheck, bool) {
    let main = check_token(provided, current, previous, now);
    if main != TokenCheck::Wrong {
        return (main, false);
    }
    let previous = previous.map(|p| PreviousToken { token: azul_token(&p.token), ..p.clone() });
    let azul = check_token(provided, &azul_token(current), previous.as_ref(), now);
    let recognized = azul != TokenCheck::Wrong;
    (azul, recognized)
}

fn server_token() -> &'static Mutex<String> {
    static TOKEN: OnceLock<Mutex<String>> = OnceLock::new();
    TOKEN.get_or_init(|| Mutex::new(String::new()))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct McpRequestEvent {
    id: u64,
    // Corpo JSON-RPC cru, repassado sem interpretar.
    payload: String,
    // Sessão MCP da chamada (nova, no initialize; senão a que o cliente mandou).
    session_id: Option<String>,
    user_agent: Option<String>,
    // Marca que o próprio DevFlow põe no painel do Claude (X-DevFlow-Client).
    client_tag: Option<String>,
    // Chamada feita com o token anterior (no prazo de tolerância).
    old_token: bool,
}

// Fora do fluxo de pedido/resposta: sessão encerrada (DELETE) ou chamada
// recusada por token. Serve só pra tela de conexões.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct McpActivityEvent {
    kind: &'static str,
    session_id: Option<String>,
    user_agent: Option<String>,
    // "missing" (sem Authorization) ou "wrong" (token diferente).
    reason: Option<&'static str>,
    // Chamada a que o evento se refere (ex. "timeout"): o id do mcp-request.
    call_id: Option<u64>,
    // "cancelled": o id JSON-RPC (do cliente) da chamada que ele cancelou.
    request_id: Option<String>,
}

// Tempo máximo SEM SINAL DE VIDA do frontend. Existe pra uma janela travada
// (ou o handler quebrado) não deixar conexões penduradas pra sempre do lado do
// Claude Code.
//
// Não é mais um teto pra ferramenta: run_collection, run_load_test e o login
// do get_oauth2_token levam minutos, e um teto fixo de 120 s devolvia "Timed
// out" ao agente enquanto o fluxo seguia batendo na API real — e o agente,
// achando que falhou, rodava de novo. O frontend manda heartbeat enquanto
// trabalha; só o silêncio dele estoura o prazo.
const FRONTEND_IDLE_TIMEOUT_SECS: u64 = 120;

// Intervalo do keepalive SSE. O cliente HTTP do Claude Code (undici) desiste
// de uma resposta que fica 300 s sem mandar nada — nem cabeçalho, nem byte de
// corpo. Mandar o cabeçalho na hora e um comentário SSE de tempos em tempos
// mantém a conexão viva durante ferramentas longas.
const SSE_KEEPALIVE_SECS: u64 = 15;

// Portas fixas de reserva, ABAIXO da faixa dinâmica do Windows (49152–65535).
// É nessa faixa que o SO sorteia porta efêmera e que o Hyper-V/WSL reserva
// blocos novos a cada boot — uma porta efêmera salva hoje costuma recusar o
// bind amanhã, e a URL do `claude mcp add` muda junto. Com estas, a porta só
// muda se as dez estiverem ocupadas. O frontend usa a primeira como padrão.
const STABLE_PORTS: std::ops::RangeInclusive<u16> = 37650..=37659;

// Teto do corpo de uma chamada MCP. Bem acima de qualquer payload real (o
// maior body salvo de request já passa por limites próprios antes de chegar
// aqui) e bem abaixo do que afundaria a memória do app.
const MAX_BODY_BYTES: usize = 50 * 1024 * 1024;

/// O frontend devolve aqui o resultado de uma requisição repassada.
#[tauri::command]
pub fn mcp_respond(id: u64, payload: String) {
    let entry = pending().lock().ok().and_then(|mut map| map.remove(&id));
    if let Some(entry) = entry {
        let _ = entry.tx.send(payload);
    }
}

/// Encerra uma sessão MCP (botão "Disconnect" do painel): as próximas
/// chamadas dela recebem 404 e as que estão esperando resposta voltam com
/// erro na hora. A ferramenta que já estava rodando no app termina lá, mas o
/// resultado não vai mais pro cliente.
#[tauri::command]
pub fn mcp_end_session(session_id: String) {
    let session_id = session_id.trim().to_string();
    if session_id.is_empty() {
        return;
    }
    if let Ok(mut ended) = ended_sessions().lock() {
        ended.insert(session_id.clone());
    }
    let waiting: Vec<PendingEntry> = pending()
        .lock()
        .map(|mut map| {
            let ids: Vec<u64> = map
                .iter()
                .filter(|(_, e)| e.session.as_deref() == Some(session_id.as_str()))
                .map(|(id, _)| *id)
                .collect();
            ids.into_iter().filter_map(|id| map.remove(&id)).collect()
        })
        .unwrap_or_default();
    for entry in waiting {
        let _ = entry.tx.send(ENDED_SENTINEL.to_string());
    }
}

/// Outro DevFlow já serve o MCP nesta porta? (Duas instâncias abertas — ex.
/// a build de dev e o .exe instalado — dividem o token gravado e a porta
/// preferida: a segunda cai pra uma porta de reserva, e "Connect" nela
/// passaria a apontar o Claude Code pra instância errada.) Reconhece pela
/// resposta do GET, que só este servidor dá.
#[tauri::command]
pub async fn mcp_probe_devflow(port: u16) -> bool {
    use tokio::net::TcpStream;
    let attempt = async {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        stream
            .write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .await
            .ok()?;
        let mut buf = Vec::with_capacity(1024);
        let mut chunk = [0u8; 1024];
        loop {
            let n = stream.read(&mut chunk).await.ok()?;
            if n == 0 || buf.len() > 8192 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        let text = String::from_utf8_lossy(&buf);
        // /health nas versões novas; as antigas respondem a qualquer GET com o 405 do SSE.
        Some(text.contains("\"devflow\":true") || text.contains("SSE stream not supported; use POST"))
    };
    tokio::time::timeout(Duration::from_millis(1500), attempt)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
}

/// Sinal de vida do frontend enquanto uma ferramenta roda: empurra o prazo.
#[tauri::command]
pub fn mcp_heartbeat(id: u64) {
    if let Ok(mut map) = pending().lock() {
        if let Some(entry) = map.get_mut(&id) {
            entry.deadline = Instant::now() + Duration::from_secs(FRONTEND_IDLE_TIMEOUT_SECS);
        }
    }
}

// Para o listener atual e ESPERA ele soltar a porta. Antes o abort só
// agendava o cancelamento e o bind seguinte na mesma porta falhava (ainda
// ocupada), caindo pra uma porta sorteada — a URL registrada no cliente MCP
// mudava a cada abertura do app em modo dev.
async fn stop_listener(slot: &mut Option<JoinHandle<()>>) {
    if let Some(handle) = slot.take() {
        handle.abort();
        let _ = handle.await;
    }
    if let Ok(mut map) = pending().lock() {
        map.clear();
    }
}

async fn bind_first(port: u16) -> Result<TcpListener, String> {
    let mut candidates: Vec<u16> = Vec::new();
    if port != 0 {
        candidates.push(port);
    }
    candidates.extend(STABLE_PORTS.filter(|p| *p != port));

    // A porta pedida ocupada costuma ser o próprio DevFlow saindo (o modo dev
    // sobe o processo novo antes de o antigo soltar a porta): espera um pouco
    // antes de desistir dela, senão a URL registrada no cliente muda à toa.
    if port != 0 {
        for _ in 0..12 {
            match TcpListener::bind(("127.0.0.1", port)).await {
                Ok(listener) => return Ok(listener),
                Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                Err(_) => break,
            }
        }
    }

    let mut last_error = String::new();
    for candidate in candidates {
        match TcpListener::bind(("127.0.0.1", candidate)).await {
            Ok(listener) => return Ok(listener),
            Err(e) => {
                log::warn!("MCP: 127.0.0.1:{candidate} indisponível ({e})");
                last_error = format!("127.0.0.1:{candidate}: {e}");
            }
        }
    }

    // Último recurso: qualquer porta livre. Perder a porta fixa é melhor que
    // não ligar; o frontend avisa que a URL mudou.
    TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| {
        format!("No port available for the MCP server (last tried {last_error}; ephemeral: {e})")
    })
}

/// Inicia o servidor. Devolve a porta efetivamente usada: a pedida, senão uma
/// das portas fixas de reserva, senão uma livre escolhida pelo SO.
#[tauri::command]
pub async fn start_mcp_server(
    app: AppHandle,
    port: u16,
    token: String,
    previous_token_value: Option<String>,
    previous_rotated_at: Option<u64>,
    previous_revoked: Option<bool>,
) -> Result<u16, String> {
    if token.trim().is_empty() {
        return Err("MCP token cannot be empty".to_string());
    }

    let mut slot = server_task().lock().await;
    stop_listener(&mut slot).await;
    if let Ok(mut ended) = ended_sessions().lock() {
        ended.clear();
    }

    if let Ok(dir) = app.path().app_log_dir() {
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut slot) = mcp_log_path().lock() {
            *slot = Some(dir.join("mcp.log"));
        }
    }

    let listener = bind_first(port).await?;
    let bound_port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    if let Ok(mut slot) = previous_token().lock() {
        *slot = match (previous_token_value, previous_rotated_at) {
            (Some(token), Some(at)) if !token.trim().is_empty() => Some(PreviousToken {
                token,
                rotated_at_ms: at,
                revoked: previous_revoked.unwrap_or(false),
            }),
            _ => None,
        };
    }

    if let Ok(mut current) = server_token().lock() {
        *current = token;
    }

    let handle = tokio::spawn(async move {
        loop {
            let (stream, _addr) = match listener.accept().await {
                Ok(pair) => pair,
                Err(e) => {
                    log::warn!("MCP accept error: {e}");
                    continue;
                }
            };

            let app_for_conn = app.clone();
            tokio::spawn(async move {
                if let Err(e) = handle_connection(stream, app_for_conn).await {
                    log::warn!("MCP connection error: {e}");
                }
            });
        }
    });

    *slot = Some(handle);
    mcp_log(&format!(
        "server started on 127.0.0.1:{bound_port}{}",
        if port != 0 && bound_port != port { format!(" (asked for {port}, which was taken)") } else { String::new() }
    ));
    Ok(bound_port)
}

#[tauri::command]
pub async fn stop_mcp_server() {
    let mut slot = server_task().lock().await;
    stop_listener(&mut slot).await;
    mcp_log("server stopped");
}

// Id de sessão MCP. Não precisa ser segredo (quem autoriza é o token), só
// único: relógio em nanossegundos + contador.
fn new_session_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("df-{nanos:x}-{:x}", next_id())
}

fn emit_activity(app: &AppHandle, event: McpActivityEvent) {
    let _ = app.emit("mcp-activity", event);
}

// `Authorization: Bearer <token>`, sem diferenciar maiúscula no esquema.
fn bearer_token(header: &str) -> Option<&str> {
    let header = header.trim();
    // get(): cortar no meio de um caractere (header malformado) derrubava a conexão.
    let scheme = header.get(..7)?;
    let token = header.get(7..)?.trim();
    (scheme.eq_ignore_ascii_case("bearer ") && !token.is_empty()).then_some(token)
}

async fn handle_connection(
    mut stream: tokio::net::TcpStream,
    app: AppHandle,
) -> Result<(), String> {
    // ── Lê a requisição HTTP: cabeçalhos até \r\n\r\n, depois o corpo pelo
    //    Content-Length. Suficiente pro que o cliente MCP manda (POST JSON);
    //    não é um servidor HTTP de uso geral.
    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut chunk = [0u8; 2048];

    let header_end = loop {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(()); // conexão fechada antes de mandar nada
        }
        buf.extend_from_slice(&chunk[..n]);

        if let Some(pos) = find_header_end(&buf) {
            break pos;
        }
        if buf.len() > 64 * 1024 {
            return write_response(&mut stream, 431, "{}", &[]).await;
        }
    };

    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("").to_string();
    let path = request_line.split_whitespace().nth(1).unwrap_or("/").to_string();

    let mut content_length = 0usize;
    let mut auth_header = String::new();
    let mut accepts_sse = false;
    let mut session_header: Option<String> = None;
    let mut user_agent: Option<String> = None;
    let mut client_tag: Option<String> = None;
    let mut expects_continue = false;
    let mut chunked = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => content_length = value.parse().unwrap_or(0),
            "authorization" => auth_header = value.to_string(),
            "accept" => accepts_sse = value.to_ascii_lowercase().contains("text/event-stream"),
            "mcp-session-id" if !value.is_empty() => session_header = Some(value.to_string()),
            "user-agent" if !value.is_empty() => user_agent = Some(value.chars().take(200).collect()),
            "x-devflow-client" if !value.is_empty() => client_tag = Some(value.chars().take(40).collect()),
            "expect" => expects_continue = value.eq_ignore_ascii_case("100-continue"),
            "transfer-encoding" => chunked = value.to_ascii_lowercase().contains("chunked"),
            _ => {}
        }
    }

    // Preflight: responde OK sem envolver o frontend.
    if request_line.starts_with("OPTIONS") {
        return write_response(&mut stream, 200, "{}", &[]).await;
    }

    if request_line.starts_with("GET") && path.split('?').next() == Some("/health") {
        // Sem token: diz só que é o DevFlow, a versão e a porta. Serve pro
        // detector de outra janela aberta, pro teste de conexão e pra um curl.
        let port = stream.local_addr().map(|a| a.port()).unwrap_or(0);
        let body = serde_json::json!({ "devflow": true, "version": env!("CARGO_PKG_VERSION"), "port": port }).to_string();
        return write_response(&mut stream, 200, &body, &[]).await;
    }

    if request_line.starts_with("GET") {
        // Com token errado o Claude Code entende o 401 como "precisa de OAuth"
        // e vem procurar os metadados aqui. 404 diz "não tem OAuth" sem
        // parecer um servidor quebrado (antes vinha 405).
        if path.starts_with("/.well-known/") {
            return write_response(&mut stream, 404, r#"{"error":"not_found"}"#, &[]).await;
        }
        // O transporte streamable-HTTP permite um canal SSE via GET pra
        // mensagens iniciadas pelo servidor. Aqui não há nada disso, e a forma
        // correta de dizer isso é 405 — o cliente segue só com POST.
        return write_response(
            &mut stream,
            405,
            r#"{"jsonrpc":"2.0","error":{"code":-32000,"message":"SSE stream not supported; use POST"},"id":null}"#,
            &[],
        )
        .await;
    }

    // Só /mcp (e a raiz) é MCP. Depois de um 401 o Claude Code tenta achar
    // OAuth e faz POST em outros caminhos (ex. /register): antes cada um virava
    // um "refused: missing token" no painel e confundia o diagnóstico.
    let route = path.split('?').next().unwrap_or("/").trim_end_matches('/');
    if !(route.is_empty() || route == "/mcp") {
        mcp_log(&format!("404 {route} (not an MCP path)"));
        return write_response(&mut stream, 404, r#"{"error":"not_found"}"#, &[]).await;
    }

    let expected = server_token().lock().map(|t| t.clone()).unwrap_or_default();
    let previous = previous_token().lock().ok().and_then(|p| p.clone());
    let (token_check, azul_credential) = check_any_token(bearer_token(&auth_header), &expected, previous.as_ref(), now_ms());
    // Com o token do Azul EngAI a chamada é dele, diga o cabeçalho o que disser.
    let client_tag = if azul_credential { Some("azul-engai".to_string()) } else { client_tag };
    let old_token = token_check == TokenCheck::Previous;

    // Token que o DevFlow reconhece como DELE (o anterior fora do prazo, ou
    // revogado): o Claude Code não mostra o corpo de um 401 — mostra o texto
    // dele, "run /mcp to reconnect", que não resolve. Então responde como erro
    // do protocolo (200), que o agente lê e repassa. Nada é executado.
    let azul = is_azul_engai(client_tag.as_deref());
    let stale_token_message: Option<(&'static str, String)> = match token_check {
        TokenCheck::Rotated { hours_ago } if azul => Some((
            "rotated",
            format!("DevFlow refused this call: this session still uses the MCP token that was regenerated in DevFlow {hours_ago} h ago. {AZUL_RECONNECT}"),
        )),
        TokenCheck::Rotated { hours_ago } => Some((
            "rotated",
            format!(
                "DevFlow refused this call: this Claude Code session still uses the MCP token that was regenerated in DevFlow {hours_ago} h ago. Tell the user to open a NEW Claude Code session (not /mcp reconnect). If `claude mcp list` shows devflow as Connected, nothing else is needed; otherwise click \"Connect Claude Code\" in DevFlow → Settings → Claude Code (MCP). Never regenerate the token to fix this."
            ),
        )),
        TokenCheck::Revoked if azul => Some((
            "revoked",
            format!("DevFlow refused this call: the MCP token this session uses was revoked in DevFlow. {AZUL_RECONNECT}"),
        )),
        TokenCheck::Revoked => Some((
            "revoked",
            "DevFlow refused this call: the MCP token this session uses was revoked in DevFlow. Tell the user to open a NEW Claude Code session; if `claude mcp list` does not show devflow as Connected, click \"Connect Claude Code\" in DevFlow → Settings → Claude Code (MCP) first.".to_string(),
        )),
        _ => None,
    };
    if let Some((reason, _)) = &stale_token_message {
        mcp_log(&format!("refused: {reason} token (client: {})", user_agent.as_deref().unwrap_or("?")));
        emit_activity(
            &app,
            McpActivityEvent {
                kind: "rejected",
                session_id: session_header.clone(),
                user_agent: user_agent.clone(),
                reason: Some(reason),
                call_id: None,
                request_id: None,
            },
        );
    }

    if stale_token_message.is_none() && !matches!(token_check, TokenCheck::Current | TokenCheck::Previous) {
        let (reason, message) = match token_check {
            TokenCheck::Missing if azul => ("missing", format!("Unauthorized: no DevFlow MCP token was sent. {AZUL_RECONNECT}")),
            _ if azul => ("wrong", format!("Unauthorized: the DevFlow MCP token is wrong. {AZUL_RECONNECT}")),
            TokenCheck::Missing => (
                "missing",
                "Unauthorized: no DevFlow MCP token was sent. In DevFlow → Settings → Claude Code (MCP), click \"Connect Claude Code\", then open a NEW Claude Code session.".to_string(),
            ),
            _ => (
                "wrong",
                "Unauthorized: the DevFlow MCP token is wrong. If `claude mcp list` shows devflow as Connected, this session started before the token changed: open a NEW session. Otherwise, in DevFlow → Settings → Claude Code (MCP), click \"Connect Claude Code\". Do not regenerate the token to fix this.".to_string(),
            ),
        };
        emit_activity(
            &app,
            McpActivityEvent {
                kind: "rejected",
                session_id: session_header.clone(),
                user_agent: user_agent.clone(),
                reason: Some(reason),
                call_id: None,
                request_id: None,
            },
        );
        mcp_log(&format!("401 {reason} token (client: {})", user_agent.as_deref().unwrap_or("?")));
        let body = serde_json::json!({
            "jsonrpc": "2.0",
            "error": { "code": -32001, "message": message },
            "id": null,
        })
        .to_string();
        return write_response(&mut stream, 401, &body, &[]).await;
    }

    let session_ended = session_header
        .as_ref()
        .map(|s| ended_sessions().lock().map(|set| set.contains(s)).unwrap_or(false))
        .unwrap_or(false);
    // Fim de sessão: só depois do token, pra nenhum processo local "derrubar"
    // a sessão de outro na tela.
    if request_line.starts_with("DELETE") && stale_token_message.is_some() {
        return write_response(&mut stream, 200, "{}", &[]).await;
    }
    if request_line.starts_with("DELETE") {
        if session_header.is_some() {
            emit_activity(
                &app,
                McpActivityEvent {
                    kind: "closed",
                    session_id: session_header,
                    user_agent,
                    reason: None,
                    call_id: None,
                    request_id: None,
                },
            );
        }
        return write_response(&mut stream, 200, "{}", &[]).await;
    }

    // Corpo em chunked não é lido aqui (só pelo Content-Length): sem isto ele
    // chegava vazio e o cliente recebia "200 {}" — uma resposta sem id.
    if chunked && content_length == 0 {
        return write_response(
            &mut stream,
            411,
            r#"{"jsonrpc":"2.0","error":{"code":-32600,"message":"Send the request with Content-Length (chunked bodies are not supported)."},"id":null}"#,
            &[],
        )
        .await;
    }

    // Sem isto o Content-Length do cliente mandava o quanto este `body` cresce:
    // um valor gigante (de um agente com bug ou um token comprometido) alocava
    // memória sem fim, igual ao que o teto de 64 KB já evita no cabeçalho.
    if content_length > MAX_BODY_BYTES {
        return write_response(
            &mut stream,
            413,
            r#"{"jsonrpc":"2.0","error":{"code":-32600,"message":"Request body too large."},"id":null}"#,
            &[],
        )
        .await;
    }

    // curl e afins esperam o "100 Continue" antes de mandar corpos grandes.
    if expects_continue && content_length > 0 {
        stream
            .write_all(b"HTTP/1.1 100 Continue\r\n\r\n")
            .await
            .map_err(|e| e.to_string())?;
    }

    // Corpo
    let body_start = header_end + 4;
    let mut body = buf[body_start.min(buf.len())..].to_vec();
    while body.len() < content_length {
        let n = stream.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    let body = String::from_utf8_lossy(&body).to_string();

    if body.trim().is_empty() {
        return write_response(&mut stream, 200, "{}", &[]).await;
    }

    // Id JSON-RPC do pedido, pra que um erro gerado aqui (timeout, janela
    // fora do ar) chegue ao cliente amarrado à chamada certa. Com `id: null`
    // o cliente não tem como saber qual chamada falhou, e numa resposta SSE
    // ficaria esperando pra sempre.
    let parsed: Option<serde_json::Value> = serde_json::from_str(&body).ok();
    let rpc_id = parsed
        .as_ref()
        .and_then(|v| v.get("id").cloned())
        .unwrap_or(serde_json::Value::Null);
    let method = parsed
        .as_ref()
        .and_then(|v| v.get("method"))
        .and_then(|m| m.as_str())
        .map(str::to_string);

    // Sessão encerrada no painel: 404 (o cliente precisa abrir sessão nova).
    // Um initialize, mesmo trazendo o id encerrado, É o cliente reconectando —
    // recusá-lo o deixaria preso; por isso a checagem vem depois do método.
    if session_ended && method.as_deref() != Some("initialize") {
        mcp_log(&format!("404 call from a session ended in the panel ({})", method.as_deref().unwrap_or("?")));
        let body = if is_azul_engai(client_tag.as_deref()) {
            r#"{"jsonrpc":"2.0","error":{"code":-32001,"message":"Session ended in DevFlow. Restart Azul EngAI (or reload its devflow MCP server) to start a new session."},"id":null}"#
        } else {
            r#"{"jsonrpc":"2.0","error":{"code":-32001,"message":"Session ended in DevFlow. Reconnect the MCP server (in Claude Code: /mcp → devflow → Reconnect) to start a new session."},"id":null}"#
        };
        return write_response(&mut stream, 404, body, &[]).await;
    }

    // Notificação (ex. notifications/initialized, logo depois do initialize):
    // a especificação manda 202 sem corpo. Antes ia 200 com corpo vazio e
    // Content-Type JSON, que clientes mais rígidos tentam ler e quebram.
    let is_notification = parsed
        .as_ref()
        .map(|v| v.is_object() && v.get("id").map_or(true, |id| id.is_null()))
        .unwrap_or(false);
    if is_notification {
        // notifications/cancelled: o cliente desistiu de uma chamada (Esc no
        // Claude Code, ou o agente parou por laço). Antes só ganhava 202 e o
        // run_collection seguia criando dado; agora o app interrompe.
        if method.as_deref() == Some("notifications/cancelled") {
            let request_id = parsed
                .as_ref()
                .and_then(|v| v.get("params"))
                .and_then(|p| p.get("requestId"))
                .map(|id| match id {
                    serde_json::Value::String(text) => text.clone(),
                    other => other.to_string(),
                });
            emit_activity(
                &app,
                McpActivityEvent {
                    kind: "cancelled",
                    session_id: session_header.clone(),
                    user_agent: None,
                    reason: None,
                    call_id: None,
                    request_id,
                },
            );
        }
        return write_status_only(&mut stream, 202).await;
    }

    if let Some((_, message)) = stale_token_message {
        // Numa chamada de ferramenta vai como resultado com isError (o modelo
        // lê e repassa); no resto, como erro JSON-RPC com o id certo.
        let reply = if method.as_deref() == Some("tools/call") {
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": { "content": [{ "type": "text", "text": message }], "isError": true },
            })
        } else {
            serde_json::json!({ "jsonrpc": "2.0", "id": rpc_id, "error": { "code": -32001, "message": message } })
        };
        return write_response(&mut stream, 200, &reply.to_string(), &[]).await;
    }

    // Sessão: nova no initialize; nas outras, a que o cliente mandar. Sessão
    // desconhecida (o app reiniciou e o cliente ainda tem a antiga) é aceita
    // assim mesmo — recusar com 404 obrigaria o cliente a reconectar, e nem
    // todo cliente faz isso sozinho.
    let new_session = if method.as_deref() == Some("initialize") {
        Some(new_session_id())
    } else {
        None
    };
    let session_id = new_session.clone().or(session_header);
    let pending_session = session_id.clone();

    // Só tools/call pode demorar (é o que executa request, fluxo, load test e
    // login). O resto responde em milissegundos e segue em JSON simples.
    let is_tool_call = method.as_deref() == Some("tools/call");
    let use_sse = accepts_sse && is_tool_call && !rpc_id.is_null();

    // ── Repassa pro frontend e espera a resposta ──────────────────────────
    let id = next_id();
    let (tx, mut rx) = oneshot::channel::<String>();
    let (progress_tx, mut progress_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    if let Ok(mut map) = pending().lock() {
        map.insert(
            id,
            PendingEntry {
                tx,
                deadline: Instant::now() + Duration::from_secs(FRONTEND_IDLE_TIMEOUT_SECS),
                session: pending_session,
                progress: if use_sse { Some(progress_tx) } else { None },
            },
        );
    }

    let event = McpRequestEvent {
        id,
        payload: body,
        session_id,
        user_agent,
        client_tag,
        old_token,
    };
    if let Err(e) = app.emit("mcp-request", event) {
        mcp_log(&format!("could not reach the app window: {e}"));
        remove_pending(id);
        return write_response(
            &mut stream,
            500,
            &error_response(&format!("Failed to reach the app window: {e}"), &rpc_id),
            &[],
        )
        .await;
    }

    if use_sse {
        // Cabeçalho já: é ele que o cliente espera pra não desistir.
        stream
            .write_all(
                b"HTTP/1.1 200 OK\r\n\
                  Content-Type: text/event-stream\r\n\
                  Cache-Control: no-cache\r\n\
                  Transfer-Encoding: chunked\r\n\
                  Connection: close\r\n\
                  \r\n",
            )
            .await
            .map_err(|e| e.to_string())?;
        stream.flush().await.map_err(|e| e.to_string())?;
    }

    let response_body = loop {
        let tick = Duration::from_secs(if use_sse { SSE_KEEPALIVE_SECS } else { 5 });
        let waited = tokio::select! {
            result = &mut rx => Some(result),
            note = progress_rx.recv(), if use_sse => {
                if let Some(note) = note {
                    if write_chunk(&mut stream, &format!("event: message\ndata: {note}\n\n")).await.is_err() {
                        mcp_log("client left while a tool was running");
                        remove_pending(id);
                        return Ok(());
                    }
                }
                continue;
            }
            _ = tokio::time::sleep(tick) => None,
        };
        match waited {
            Some(Ok(payload)) if payload == ENDED_SENTINEL => {
                break error_response("Session ended in DevFlow. Reconnect the MCP server to start a new session.", &rpc_id)
            }
            Some(Ok(payload)) => break payload,
            Some(Err(_)) => break error_response("The app window dropped the request", &rpc_id),
            None => {
                if use_sse && write_chunk(&mut stream, ": keepalive\n\n").await.is_err() {
                    // O cliente foi embora (cancelou ou caiu): não há mais pra
                    // quem responder.
                    mcp_log("client left while a tool was running");
                    remove_pending(id);
                    return Ok(());
                }
                // Entrada ausente = a resposta acabou de chegar; o próximo
                // giro a lê do canal.
                let expired = pending()
                    .lock()
                    .map(|map| map.get(&id).map(|e| Instant::now() >= e.deadline).unwrap_or(false))
                    .unwrap_or(true);
                if expired {
                    remove_pending(id);
                    mcp_log("the app window stopped answering a call (120 s without sign of life)");
                    emit_activity(
                        &app,
                        McpActivityEvent {
                            kind: "timeout",
                            session_id: None,
                            user_agent: None,
                            reason: None,
                            call_id: Some(id),
                            request_id: None,
                        },
                    );
                    break error_response(
                        // A janela termina o trabalho quando volta a responder: repetir um
                        // create_request às cegas deixava o passo duas vezes no flow.
                        "The DevFlow window stopped answering (no sign of life for 120 s). Check that the app is open and responsive. \
                         If the call was a change (create_*, duplicate_*, update_*, set_request_script, delete_item), it may still have been applied — \
                         look it up (list_requests / list_folders) before calling again.",
                        &rpc_id,
                    );
                }
            }
        }
    };

    if use_sse {
        if !response_body.is_empty() {
            let mut event = String::from("event: message\n");
            for line in response_body.lines() {
                event.push_str("data: ");
                event.push_str(line);
                event.push('\n');
            }
            event.push('\n');
            write_chunk(&mut stream, &event).await?;
        }
        stream.write_all(b"0\r\n\r\n").await.map_err(|e| e.to_string())?;
        return stream.flush().await.map_err(|e| e.to_string());
    }

    // Lote só de notificações: nada a responder.
    if response_body.is_empty() {
        return write_status_only(&mut stream, 202).await;
    }

    let session_header_value = new_session.unwrap_or_default();
    let extra: &[(&str, &str)] = if session_header_value.is_empty() {
        &[]
    } else {
        &[("Mcp-Session-Id", session_header_value.as_str())]
    };
    write_response(&mut stream, 200, &response_body, extra).await
}

fn remove_pending(id: u64) {
    if let Ok(mut map) = pending().lock() {
        map.remove(&id);
    }
}

// Um pedaço da resposta em Transfer-Encoding: chunked.
async fn write_chunk(stream: &mut tokio::net::TcpStream, data: &str) -> Result<(), String> {
    let framed = format!("{:x}\r\n{data}\r\n", data.len());
    stream
        .write_all(framed.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn error_response(message: &str, id: &serde_json::Value) -> String {
    serde_json::json!({
        "jsonrpc": "2.0",
        "error": { "code": -32603, "message": message },
        "id": id,
    })
    .to_string()
}

fn reason_phrase(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        401 => "Unauthorized",
        404 => "Not Found",
        405 => "Method Not Allowed",
        411 => "Length Required",
        431 => "Request Header Fields Too Large",
        _ => "Internal Server Error",
    }
}

async fn write_status_only(stream: &mut tokio::net::TcpStream, status: u16) -> Result<(), String> {
    let response = format!(
        "HTTP/1.1 {status} {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        reason_phrase(status)
    );
    stream
        .write_all(response.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())
}

async fn write_response(
    stream: &mut tokio::net::TcpStream,
    status: u16,
    body: &str,
    extra_headers: &[(&str, &str)],
) -> Result<(), String> {
    let extra: String = extra_headers
        .iter()
        .map(|(name, value)| format!("{name}: {value}\r\n"))
        .collect();

    let response = format!(
        "HTTP/1.1 {status} {}\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         {extra}\
         Connection: close\r\n\
         \r\n\
         {body}",
        reason_phrase(status),
        body.as_bytes().len()
    );

    stream
        .write_all(response.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())
}

// O Azul EngAI (marcado pelo X-DevFlow-Client que o DevFlow grava na config
// dele) não tem "sessão nova do Claude Code" nem `claude mcp list`: as
// mensagens de token diziam isso a ele. O que vale lá é reiniciar o Azul (o
// DevFlow já atualiza a config dele quando o token muda) ou reconectar.
const AZUL_RECONNECT: &str = "Tell the user to restart Azul EngAI (or reload its devflow MCP server): DevFlow updates its MCP settings with the new token by itself. If it still fails, click \"Connect Azul EngAI\" in DevFlow → Settings → Claude Code (MCP). Never regenerate the token to fix this.";

fn is_azul_engai(client_tag: Option<&str>) -> bool {
    client_tag.map_or(false, |tag| tag.eq_ignore_ascii_case("azul-engai"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mensagens_de_token_do_azul_nao_falam_em_claude_code() {
        // Antes: o Azul EngAI recebia "abra uma sessão nova do Claude Code" e `claude mcp list`.
        assert!(is_azul_engai(Some("azul-engai")) && is_azul_engai(Some("Azul-EngAI")));
        assert!(!is_azul_engai(Some("panel")) && !is_azul_engai(None));
        assert!(AZUL_RECONNECT.contains("restart Azul EngAI") && AZUL_RECONNECT.contains("Connect Azul EngAI"));
        assert!(!AZUL_RECONNECT.contains("Claude Code session") && !AZUL_RECONNECT.contains("claude mcp list"));
    }

    #[tokio::test]
    async fn reconhece_outro_devflow_na_porta() {
        async fn serve(body: &'static str) -> u16 {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();
            tokio::spawn(async move {
                if let Ok((mut s, _)) = listener.accept().await {
                    let mut buf = [0u8; 512];
                    let _ = s.read(&mut buf).await;
                    let _ = write_response(&mut s, 405, body, &[]).await;
                }
            });
            port
        }
        let devflow = serve(r#"{"error":{"message":"SSE stream not supported; use POST"}}"#).await;
        assert!(mcp_probe_devflow(devflow).await);
        let other = serve("{}").await;
        assert!(!mcp_probe_devflow(other).await);
    }

    #[test]
    fn token_revogado_e_lembrado_7_dias_e_depois_vira_errado() {
        let prev = PreviousToken { token: "velho".into(), rotated_at_ms: 1_000, revoked: true };
        assert_eq!(check_token(Some("velho"), "novo", Some(&prev), 2_000), TokenCheck::Revoked);
        assert_eq!(check_token(Some("velho"), "novo", Some(&prev), 1_000 + PREVIOUS_TOKEN_MEMORY_MS), TokenCheck::Wrong);
        let rotated = PreviousToken { revoked: false, ..prev };
        assert_eq!(check_token(Some("velho"), "novo", Some(&rotated), 1_000 + PREVIOUS_TOKEN_MEMORY_MS), TokenCheck::Wrong);
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abc", "abd"));
        assert!(!same_secret("abc", "abcd"));
    }

    #[test]
    fn token_do_azul_e_reconhecido_e_troca_junto_com_o_principal() {
        let azul = azul_token("novo");
        assert!(azul.len() == 64 && azul.chars().all(|c| c.is_ascii_alphanumeric()));
        let prev = PreviousToken { token: "velho".into(), rotated_at_ms: 1_000, revoked: false };
        let check = |t: &str| check_any_token(Some(t), "novo", Some(&prev), 2_000);
        assert_eq!(check("novo"), (TokenCheck::Current, false));
        assert_eq!(check(&azul), (TokenCheck::Current, true));
        assert_eq!(check("velho"), (TokenCheck::Previous, false));
        assert_eq!(check(&azul_token("velho")), (TokenCheck::Previous, true));
        assert_eq!(check("outro"), (TokenCheck::Wrong, false));
        let revoked = PreviousToken { revoked: true, ..prev.clone() };
        assert_eq!(check_any_token(Some(&azul_token("velho")), "novo", Some(&revoked), 2_000), (TokenCheck::Revoked, true));
        assert_eq!(check_any_token(None, "novo", None, 2_000), (TokenCheck::Missing, false));
        // Sem token configurado, nada passa.
        assert_eq!(check_any_token(Some(""), "", None, 2_000), (TokenCheck::Wrong, false));
    }

    #[test]
    fn token_anterior_vale_24h_e_depois_diz_que_foi_regenerado() {
        let prev = PreviousToken { token: "velho".into(), rotated_at_ms: 1_000, revoked: false };
        assert_eq!(check_token(Some("novo"), "novo", Some(&prev), 2_000), TokenCheck::Current);
        assert_eq!(check_token(Some("velho"), "novo", Some(&prev), 2_000), TokenCheck::Previous);
        assert_eq!(
            check_token(Some("velho"), "novo", Some(&prev), 1_000 + PREVIOUS_TOKEN_GRACE_MS + 3_600_000),
            TokenCheck::Rotated { hours_ago: 25 }
        );
        assert_eq!(check_token(Some("outro"), "novo", Some(&prev), 2_000), TokenCheck::Wrong);
        assert_eq!(check_token(None, "novo", Some(&prev), 2_000), TokenCheck::Missing);
        // Sem token configurado, nada passa — nem um "token" vazio.
        assert_eq!(check_token(Some(""), "", None, 2_000), TokenCheck::Wrong);
    }

    #[test]
    fn bearer_ignora_maiuscula_do_esquema() {
        assert_eq!(bearer_token("aaaaaaéxx"), None);
        assert_eq!(bearer_token("Bearer "), None);
        assert_eq!(bearer_token("Bearer abc"), Some("abc"));
        assert_eq!(bearer_token("bearer abc "), Some("abc"));
        assert_eq!(bearer_token("BEARER abc"), Some("abc"));
        assert_eq!(bearer_token("Basic abc"), None);
        assert_eq!(bearer_token(""), None);
    }

    #[tokio::test]
    async fn encerrar_sessao_devolve_erro_a_chamada_pendurada() {
        let (tx, rx) = oneshot::channel::<String>();
        pending().lock().unwrap().insert(
            9_999_001,
            PendingEntry { tx, deadline: Instant::now(), session: Some("s-fim".into()), progress: None },
        );
        mcp_end_session("s-fim".into());
        assert_eq!(rx.await.unwrap(), ENDED_SENTINEL);
        assert!(ended_sessions().lock().unwrap().contains("s-fim"));
        assert!(!pending().lock().unwrap().contains_key(&9_999_001));
    }

    #[test]
    fn data_do_log_em_utc() {
        let stamp = utc_timestamp();
        assert_eq!(stamp.len(), 20);
        assert!(stamp.starts_with("20") && stamp.ends_with('Z'));
    }

    #[tokio::test]
    async fn progresso_vai_pro_canal_da_chamada() {
        let (tx, _rx) = oneshot::channel::<String>();
        let (ptx, mut prx) = tokio::sync::mpsc::unbounded_channel::<String>();
        pending().lock().unwrap().insert(
            9_999_002,
            PendingEntry { tx, deadline: Instant::now(), session: None, progress: Some(ptx) },
        );
        mcp_progress(9_999_002, "{\"a\":1}".into());
        assert_eq!(prx.recv().await.unwrap(), "{\"a\":1}");
        assert!(pending().lock().unwrap().get(&9_999_002).unwrap().deadline > Instant::now());
        remove_pending(9_999_002);
    }

    #[test]
    fn portas_fixas_ficam_fora_da_faixa_dinamica_do_windows() {
        assert_eq!(reason_phrase(411), "Length Required");
        assert!(*STABLE_PORTS.end() < 49152);
    }

    #[tokio::test]
    async fn reinicio_na_mesma_porta_nao_cai_pra_porta_sorteada() {
        // O que o start faz: para o listener antigo ESPERANDO e religa na
        // mesma porta. Sem o await do abort, este bind falhava.
        let first = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = first.local_addr().unwrap().port();
        let mut slot = Some(tokio::spawn(async move {
            loop {
                let _ = first.accept().await;
            }
        }));
        stop_listener(&mut slot).await;
        let again = TcpListener::bind(("127.0.0.1", port)).await;
        assert!(again.is_ok(), "porta {port} ainda ocupada depois do stop");
    }
}
