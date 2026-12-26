use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use rquickjs::{prelude::Func, Context, Runtime};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use base64::{engine::general_purpose, Engine as _};

mod secure_storage;
mod storage_crypto;
use secure_storage::{save_secret, get_secret, delete_secret};

mod os_notification;
mod user_photo;
use user_photo::get_windows_user_photo;

mod screen_recorder;
use screen_recorder::{discard_recording, interrupted_recording, pause_screen_recording, save_recording, start_screen_recording, stop_screen_recording, PendingVideo, RecorderState};
mod video_edit;
use video_edit::{cancel_export, copy_exported_file, export_gif, open_video, trim_video};

mod load_test;
use load_test::{load_test_flow_vus_in_use, start_load_test, stop_load_test, LoadTestRegistry};

mod mcp_server;
mod azul_engai;
use azul_engai::{azul_engai_connect, azul_engai_disconnect, azul_engai_status};
use mcp_server::{start_mcp_server, stop_mcp_server, mcp_respond, mcp_heartbeat, mcp_end_session, mcp_probe_devflow, mcp_log_tail, mcp_progress};

mod claude_cli;
use claude_cli::{
    claude_auth_login, claude_auth_logout, claude_auth_status, claude_available, claude_cancel, claude_mcp, claude_mcp_entries,
    claude_generate, claude_generate_cancel, claude_send,
};

mod extensions;
mod grpc;
use grpc::{
    grpc_compile_protos, grpc_describe, grpc_invoke, grpc_reflect, grpc_stream_cancel, grpc_stream_end,
    grpc_stream_send, grpc_stream_start, GrpcStreams,
};
use extensions::{list_extensions, extensions_folder, scaffold_extension};

use tauri_plugin_store::StoreExt;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use tauri_plugin_opener::OpenerExt;
// Estado global em memória, espelhando o valor persistido
// pub(crate) pra ser visível também no submódulo load_test.
pub(crate) struct SslVerifyState(pub(crate) AtomicBool);

// Timeout (em ms) aplicado a toda request disparada pelo Send normal
// (make_http_request) — 0 significa "sem timeout" (comportamento antigo,
// esperar indefinidamente). Guardado em ms (não segundos) pra permitir
// granularidade fina sem precisar de outro tipo de estado.
pub(crate) struct RequestTimeoutState(pub(crate) AtomicU64);
const DEFAULT_REQUEST_TIMEOUT_MS: u64 = 30_000;

/// Pote de cookies compartilhado por todas as requests do Send e do runner.
///
/// Precisa viver fora do cliente porque o cliente é RECONSTRUÍDO a cada
/// request (verificação de SSL e timeout podem ter mudado nas configurações).
/// Sem um pote externo, todo `Set-Cookie` morria junto com o cliente e
/// qualquer API que autentica por cookie de sessão ficava inutilizável.
///
/// Fica em Mutex porque "limpar cookies" é implementado trocando o pote por
/// um novo: o `Jar` do reqwest não expõe remoção.
pub(crate) struct CookieJarState(pub(crate) std::sync::Mutex<std::sync::Arc<reqwest::cookie::Jar>>);

impl Default for CookieJarState {
    fn default() -> Self {
        Self(std::sync::Mutex::new(std::sync::Arc::new(
            reqwest::cookie::Jar::default(),
        )))
    }
}

/// Os cookies com que uma request sai: os próprios e, por baixo, os de uma base
/// só de leitura. O pote comum do app é o caso sem base; uma linha da tabela de
/// dados parte dos cookies do app e guarda os dela à parte.
#[derive(Clone)]
struct LayeredJar(std::sync::Arc<LayeredJarInner>);

struct LayeredJarInner {
    own: std::sync::Arc<reqwest::cookie::Jar>,
    base: Option<std::sync::Arc<reqwest::cookie::Jar>>,
    /// (domínio, nome) do que já foi gravado ou apagado aqui: esconde o da base.
    /// Sem isto, a sessão antiga do app voltava depois de um logout.
    touched: std::sync::Mutex<std::collections::HashSet<(String, String)>>,
}

impl LayeredJar {
    fn new(own: std::sync::Arc<reqwest::cookie::Jar>, base: Option<std::sync::Arc<reqwest::cookie::Jar>>) -> Self {
        Self(std::sync::Arc::new(LayeredJarInner { own, base, touched: Default::default() }))
    }
}

impl reqwest::cookie::CookieStore for LayeredJarInner {
    fn set_cookies(&self, headers: &mut dyn Iterator<Item = &HeaderValue>, url: &reqwest::Url) {
        let headers: Vec<&HeaderValue> = headers.collect();
        if self.base.is_some() {
            if let Ok(mut touched) = self.touched.lock() {
                for text in headers.iter().filter_map(|h| h.to_str().ok()) {
                    let name = text.split(['=', ';']).next().unwrap_or("").trim().to_string();
                    let domain = text
                        .split(';')
                        .skip(1)
                        .filter_map(|attr| attr.split_once('='))
                        .find(|(key, _)| key.trim().eq_ignore_ascii_case("domain"))
                        .map(|(_, value)| value.trim().trim_start_matches('.').to_ascii_lowercase())
                        .filter(|domain| !domain.is_empty())
                        .unwrap_or_else(|| url.host_str().unwrap_or("").to_string());
                    touched.insert((domain, name));
                }
            }
        }
        self.own.set_cookies(&mut headers.into_iter(), url);
    }

    fn cookies(&self, url: &reqwest::Url) -> Option<HeaderValue> {
        let own = self.own.cookies(url);
        let Some(inherited) = self.base.as_ref().and_then(|base| base.cookies(url)) else {
            return own;
        };
        let touched = self.touched.lock().ok()?;
        let host = url.host_str().unwrap_or("");
        let hidden = |name: &str| {
            touched.iter().any(|(domain, n)| {
                n == name && (host == domain || host.strip_suffix(domain.as_str()).is_some_and(|rest| rest.ends_with('.')))
            })
        };
        let mut pairs: Vec<&str> = own.as_ref().and_then(|h| h.to_str().ok()).into_iter().collect();
        pairs.extend(
            inherited.to_str().ok()?.split("; ").filter(|pair| !hidden(pair.split('=').next().unwrap_or(""))),
        );
        if pairs.is_empty() {
            return None;
        }
        HeaderValue::from_str(&pairs.join("; ")).ok()
    }
}

/// Pote de cookies de UM run do Runner que não pode ver os cookies dos outros
/// ("Run again in…": o mesmo flow em outro environment). Com o pote comum, a
/// sessão aberta no primeiro environment ia junto no segundo quando os dois
/// usam o mesmo domínio.
///
/// Guarda os últimos usados (do mais antigo ao mais recente): a tela e o agente
/// podem estar comparando ao mesmo tempo, e cada linha da tabela de dados tem o
/// seu, que o Send da linha usa depois do run.
#[derive(Default)]
struct RunCookieJarState(std::sync::Mutex<Vec<(String, LayeredJar)>>);

const MAX_RUN_JARS: usize = 200;

impl RunCookieJarState {
    /// `base`: os cookies de que um pote novo parte; ignorada se ele já existe.
    fn jar(&self, id: &str, base: Option<std::sync::Arc<reqwest::cookie::Jar>>) -> Result<LayeredJar, String> {
        let mut guard = self.0.lock().map_err(|e| e.to_string())?;
        let jar = match guard.iter().position(|(current, _)| current == id) {
            Some(at) => guard.remove(at).1,
            None => LayeredJar::new(Default::default(), base),
        };
        guard.push((id.to_string(), jar.clone()));
        if guard.len() > MAX_RUN_JARS {
            guard.remove(0);
        }
        Ok(jar)
    }
}

#[cfg(test)]
mod run_cookie_jar_tests {
    use super::RunCookieJarState;
    use reqwest::cookie::CookieStore;

    #[test]
    fn each_run_has_its_own_cookies() {
        let state = RunCookieJarState::default();
        let url: reqwest::Url = "https://api.test/".parse().unwrap();
        state.jar("run-1", None).unwrap().0.own.add_cookie_str("session=a", &url);
        // Os passos do mesmo run veem o cookie do login.
        assert!(state.jar("run-1", None).unwrap().0.cookies(&url).is_some());
        // Outro run, mesmo domínio: começa sem nenhum.
        assert!(state.jar("run-2", None).unwrap().0.cookies(&url).is_none());
        // E o primeiro, ainda no ar, continua com a sessão dele.
        assert!(state.jar("run-1", None).unwrap().0.cookies(&url).is_some());
        // Só os últimos ficam: o que não é usado há mais tempo sai.
        for i in 0..super::MAX_RUN_JARS {
            state.jar(&format!("other-{i}"), None).unwrap();
        }
        assert!(state.jar("run-1", None).unwrap().0.cookies(&url).is_none());
    }

    #[test]
    fn a_data_row_starts_from_the_app_cookies_and_keeps_its_own() {
        let url: reqwest::Url = "https://api.test/".parse().unwrap();
        let other: reqwest::Url = "https://other.test/".parse().unwrap();
        let app = std::sync::Arc::new(reqwest::cookie::Jar::default());
        app.add_cookie_str("session=app", &url);
        app.add_cookie_str("lang=pt", &url);
        app.add_cookie_str("session=other", &other);
        let state = RunCookieJarState::default();
        let row = |id: &str| state.jar(id, Some(app.clone())).unwrap();
        let sent = |id: &str, url: &reqwest::Url| {
            row(id).0.cookies(url).map(|h| h.to_str().unwrap().to_string()).unwrap_or_default()
        };
        let receive = |id: &str, header: &'static str| {
            row(id).0.set_cookies(&mut [reqwest::header::HeaderValue::from_static(header)].iter(), &url);
        };
        assert!(sent("row-1", &url).contains("session=app"));

        receive("row-1", "session=row1; Path=/");
        assert_eq!(sent("row-1", &url), "session=row1; lang=pt");
        // Mesmo nome em outro servidor: continua o do app.
        assert_eq!(sent("row-1", &other), "session=other");
        // A linha seguinte e o app não veem a sessão da primeira.
        assert!(sent("row-2", &url).contains("session=app"));
        assert!(app.cookies(&url).unwrap().to_str().unwrap().contains("session=app"));

        // Logout na linha: a sessão do app não volta.
        receive("row-1", "session=; Path=/; Max-Age=0");
        assert_eq!(sent("row-1", &url), "lang=pt");
        // Cookie do domínio pai vale (e se apaga) nos subdomínios.
        let parent: reqwest::Url = "https://a.api.test/".parse().unwrap();
        app.add_cookie_str("sso=app; Domain=api.test", &parent);
        assert!(sent("row-2", &parent).contains("sso=app"));
        receive("row-2", "sso=; Domain=.api.test; Path=/; Max-Age=0");
        assert!(!sent("row-2", &parent).contains("sso"));
    }
}

const MOMENT_JS: &str = include_str!("../../public/runtime/moment.min.js");
// Runtime da API pm.* — compartilhado com o HTML exportado de um flow.
const PM_BOOTSTRAP_JS: &str = include_str!("../../public/runtime/pm-bootstrap.js");

#[tauri::command]
fn open_browser_url(url: String) -> Result<(), String> {
    open::that(url).map_err(|e| e.to_string())
}

fn is_binary_content_type(ct: &str) -> bool {
    // "application/vnd.github+json" é JSON, e "image/svg+xml" é texto: o sufixo
    // diz o formato. Sem isto a resposta virava base64 na tela.
    let essence = ct.split(';').next().unwrap_or("").trim();
    if essence.ends_with("+json") || essence.ends_with("+xml") {
        return false;
    }
    let binary_types = [
        "application/zip",
        "application/x-zip",
        "application/octet-stream",
        "application/pdf",
        "application/vnd.",
        "application/gzip",
        "application/x-gzip",
        "application/msword",
        "application/x-7z",
        "application/x-rar",
        "application/x-tar",
        "application/x-bzip",
        "application/x-pdf",
        "application/force-download",
        "application/x-download",
        "application/download",
        "application/java-archive",
        "application/x-msdownload",
        "font/",
        "image/",
        "audio/",
        "video/",
    ];
    binary_types.iter().any(|t| ct.contains(t))
}

/// O nome do arquivo (Content-Disposition) diz que é binário: um zip mandado como
/// text/plain era lido como texto, e o arquivo salvo saía corrompido. JSON e HTML
/// continuam texto: é o erro que veio no lugar do arquivo.
fn is_binary_response(content_type: &str, disposition: &str) -> bool {
    if is_binary_content_type(content_type) {
        return true;
    }
    if content_type.contains("json") || content_type.contains("html") {
        return false;
    }
    const EXTENSIONS: [&str; 20] = [
        "zip", "gz", "tgz", "7z", "rar", "tar", "bz2", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "png", "jpg",
        "jpeg", "gif", "webp", "jar",
    ];
    disposition.to_lowercase().split(';').any(|part| {
        let Some((key, value)) = part.split_once('=') else { return false };
        key.trim().starts_with("filename")
            && value.trim().trim_matches('"').rsplit_once('.').is_some_and(|(_, ext)| EXTENSIONS.contains(&ext))
    })
}

/// Valor de header como vai na rede: sem espaço nem quebra de linha nas pontas
/// (token colado ou gravado por script) e com acento em UTF-8. None = tem um
/// caractere de controle no meio.
pub(crate) fn header_value(value: &str) -> Option<HeaderValue> {
    HeaderValue::from_bytes(value.trim().as_bytes()).ok()
}

/// Headers da resposta como texto. Um nome repetido (vários Set-Cookie) junta os
/// valores com ", ", como o Headers.get do navegador: num mapa simples só o
/// último sobrava. Nomes já vêm em minúsculas.
pub(crate) fn response_headers_map(headers: &HeaderMap) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = HashMap::new();
    for (name, value) in headers {
        let text = String::from_utf8_lossy(value.as_bytes());
        out.entry(name.to_string())
            .and_modify(|all| {
                all.push_str(", ");
                all.push_str(&text);
            })
            .or_insert_with(|| text.to_string());
    }
    out
}

#[cfg(test)]
mod header_tests {
    use super::{header_value, response_headers_map, HeaderMap, HeaderValue};

    #[test]
    fn header_value_accepts_accents_and_trims_the_ends() {
        assert_eq!(header_value("João").unwrap().as_bytes(), "João".as_bytes());
        assert_eq!(header_value(" Bearer abc\r\n").unwrap(), "Bearer abc");
        assert!(header_value("a\nb").is_none());
    }

    #[test]
    fn repeated_response_headers_are_all_kept() {
        let mut headers = HeaderMap::new();
        headers.append("set-cookie", HeaderValue::from_static("a=1; Path=/"));
        headers.append("set-cookie", HeaderValue::from_static("b=2"));
        headers.append("x-nome", HeaderValue::from_bytes("João".as_bytes()).unwrap());
        let map = response_headers_map(&headers);
        assert_eq!(map["set-cookie"], "a=1; Path=/, b=2");
        assert_eq!(map["x-nome"], "João");
    }
}

#[cfg(test)]
mod content_type_tests {
    use super::{is_binary_content_type, is_binary_response};

    #[test]
    fn files_are_read_as_bytes() {
        for ct in ["application/gzip", "application/msword", "application/x-7z-compressed", "application/force-download"] {
            assert!(is_binary_response(ct, ""), "{ct}");
        }
        assert!(is_binary_response("text/plain", "attachment; filename=\"Lote 1.ZIP\""));
        assert!(is_binary_response("", "attachment; filename*=UTF-8''a.pdf"));
        assert!(!is_binary_response("application/json", "attachment; filename=a.zip"));
        assert!(!is_binary_response("text/csv", "attachment; filename=a.csv"));
    }

    #[test]
    fn json_and_xml_suffixes_are_text() {
        for ct in ["application/vnd.github+json; charset=utf-8", "application/vnd.api+json", "image/svg+xml", "application/json"] {
            assert!(!is_binary_content_type(ct), "{ct}");
        }
        for ct in ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "image/png", "application/pdf"] {
            assert!(is_binary_content_type(ct), "{ct}");
        }
    }
}

/// Acha a chave de header já existente que bate com `key` ignorando
/// maiúscula/minúscula (HTTP headers não diferenciam case; o resto do
/// sistema — response_headers, buildRequestHeaders no TS — já normaliza
/// assim, só pm.request.headers ficava comparando exato).
pub(crate) fn find_header_key(headers: &HashMap<String, String>, key: &str) -> Option<String> {
    headers.keys().find(|k| k.eq_ignore_ascii_case(key)).cloned()
}

#[cfg(test)]
mod find_header_key_tests {
    use super::find_header_key;
    use std::collections::HashMap;

    #[test]
    fn matches_regardless_of_case() {
        let mut headers = HashMap::new();
        headers.insert("Authorization".to_string(), "Bearer x".to_string());
        assert_eq!(find_header_key(&headers, "authorization"), Some("Authorization".to_string()));
        assert_eq!(find_header_key(&headers, "AUTHORIZATION"), Some("Authorization".to_string()));
        assert_eq!(find_header_key(&headers, "Content-Type"), None);
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRequest {
    #[serde(default)]
    pub method: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScriptContext {
    pub env: HashMap<String, String>,
    pub response_body: Option<String>,
    pub response: Option<serde_json::Value>,
    // ✅ Estado real da request (method/url/headers/body). Pre-request scripts
    //    podem ler E modificar isso via pm.request — o valor de volta é
    //    aplicado na request de verdade antes do envio (não é só "cosmético"
    //    como o stub antigo, que sempre retornava undefined/"").
    #[serde(default)]
    pub request: Option<ScriptRequest>,
    // Tempo da request em ms — só é relevante pro post-response script (pm.response.responseTime).
    #[serde(default)]
    pub response_time: Option<f64>,
    // Resultados de pm.test(...) coletados durante a execução do script.
    // Não é enviado pelo frontend (fica vazio no input), só populado na saída.
    #[serde(default)]
    pub tests: Vec<TestResult>,
    // Se o script quebrou com uma exceção não tratada (erro de sintaxe, ou
    // código fora de qualquer pm.test que lançou), o erro fica aqui — mas
    // env/request/tests parciais (o que já tinha rodado até a linha que
    // quebrou) ainda são retornados normalmente, em vez de serem descartados.
    #[serde(default)]
    pub script_error: Option<String>,
    // Logs de console.log/info/warn/error coletados durante a execução do
    // script. Não é enviado pelo frontend (fica vazio no input), só
    // populado na saída — mesmo padrão de `tests`.
    #[serde(default)]
    pub logs: Vec<ScriptLogEntry>,
    // Cada chamada de pm.environment.set(...)/pm.variables.set(...)/
    // pm.globals.set(...)/pm.collectionVariables.set(...) (todas passam pelo
    // mesmo __env_set) durante a execução do script, na ordem em que
    // rodaram. IMPORTANTE: registra a chamada em si, não um diff do mapa de
    // env antes/depois — se o script atribuir um valor IGUAL ao que já
    // existia (ex: um endpoint de teste/sandbox que devolve sempre o mesmo
    // token), um diff não detectaria nenhuma mudança e a atribuição some do
    // relatório do Runner, mesmo tendo acontecido de verdade.
    #[serde(default)]
    pub set_variables: Vec<VariableSetEntry>,
    // pm.execution.skipRequest() no Pre-request: o Runner não envia esta
    // request (compatível com o Postman).
    #[serde(default)]
    pub skip_request: bool,
    // pm.execution.setNextRequest(nome) / postman.setNextRequest(nome): o
    // Runner salta pra request com esse nome. next_request_set distingue
    // "não chamou" de setNextRequest(null), que encerra a iteração.
    #[serde(default)]
    pub next_request: Option<String>,
    #[serde(default)]
    pub next_request_set: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub name: String,
    pub passed: bool,
    pub message: String,
}

// Entrada de console.log/info/warn/error emitida durante a execução do
// script. Além de continuar sendo emitida em tempo real via evento
// "script-log" (pro Console global do app), agora também é coletada e
// devolvida no retorno do invoke — o Collection Runner roda vários scripts
// em sequência headless (sem o painel de Console aberto) e precisa recuperar
// esse conteúdo ao final de cada request, não só ao vivo.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScriptLogEntry {
    pub level: String,
    pub message: String,
}

// Uma chamada de pm.environment.set(key, value) — ou de unset(key) — captada
// no momento em que aconteceu. Ver comentário em ScriptContext.set_variables.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VariableSetEntry {
    pub key: String,
    // No unset, o valor que a variável TINHA antes de sumir. É o que permite
    // a tela dizer o que se perdeu, em vez de só "removida".
    pub value: String,
    // Um unset apagava em silêncio: o Runner listava o que cada passo
    // gravou e nada do que apagou, então um script de limpeza no passo 01
    // ficava invisível e a variável "sumia sozinha" vinte passos depois.
    #[serde(default)]
    pub removed: bool,
}


#[derive(Debug, Serialize, Deserialize)]
pub struct HttpResponse {
    status: u16,
    body: String,
    headers: HashMap<String, String>,
    is_binary: bool,  // ← novo campo
}

// Um comando síncrono roda na thread da janela: um script pesado (até 10 s)
// congelava o app inteiro, com o Stop junto.
#[tauri::command]
async fn execute_script_backend(
    window: tauri::Window,
    script: String,
    context: ScriptContext,
) -> Result<ScriptContext, String> {
    tauri::async_runtime::spawn_blocking(move || run_script(window, script, context))
        .await
        .map_err(|e| e.to_string())?
}

fn run_script(
    window: tauri::Window,
    script: String,
    context: ScriptContext,
) -> Result<ScriptContext, String> {

    // Acima disso o JSON.parse estoura a memória do sandbox (64 MB). O script
    // roda assim mesmo: só falha quem LÊ o corpo (ver __response_body_error no
    // pm-bootstrap.js). Antes o passo inteiro falhava, com HTTP 200 e tudo.
    const MAX_BODY_SIZE: usize = 5 * 1024 * 1024;

    let body = context.response_body.as_deref().unwrap_or("{}");
    let body_error = (body.len() > MAX_BODY_SIZE).then(|| {
        format!(
            "The response body has {:.1} MB and scripts can read up to 5 MB — tests on status, headers and time still work",
            body.len() as f64 / (1024.0 * 1024.0)
        )
    });
    let raw_body = if body_error.is_some() { String::new() } else { body.to_string() };

    let shared_env = Arc::new(Mutex::new(context.env.clone()));
    let shared_request = Arc::new(Mutex::new(context.request.clone().unwrap_or_default()));
    let shared_tests: Arc<Mutex<Vec<TestResult>>> = Arc::new(Mutex::new(Vec::new()));
    let shared_logs: Arc<Mutex<Vec<ScriptLogEntry>>> = Arc::new(Mutex::new(Vec::new()));
    let shared_set_ops: Arc<Mutex<Vec<VariableSetEntry>>> = Arc::new(Mutex::new(Vec::new()));
    // (skipRequest, setNextRequest chamado, nome — None = null/encerrar)
    let shared_exec: Arc<Mutex<(bool, bool, Option<String>)>> = Arc::new(Mutex::new((false, false, None)));

    // Dados de resposta usados por pm.response (code/headers/responseTime) e
    // pelas assertions pm.response.to.have.status/header. Extraídos aqui do
    // JSON solto que o frontend manda (mesmo shape do DataResponse: status/headers).
    let response_status: i64 = context
        .response
        .as_ref()
        .and_then(|v| v.get("status"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    let response_headers: HashMap<String, String> = context
        .response
        .as_ref()
        .and_then(|v| v.get("headers"))
        .and_then(|v| v.as_object())
        .map(|obj| {
            obj.iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.to_lowercase(), s.to_string())))
                .collect()
        })
        .unwrap_or_default();

    let response_time_ms: f64 = context.response_time.unwrap_or(0.0);

    let runtime = Runtime::new().map_err(|e| e.to_string())?;

    runtime.set_memory_limit(64 * 1024 * 1024);
    runtime.set_max_stack_size(1024 * 1024);

    // Um script com loop infinito (ou que nunca termina) travava este comando
    // pra sempre — só memória/stack tinham limite, não tempo. O Cancel da aba
    // não ajuda: ele só age no lado JS, depois que este invoke já retornou.
    // Mesmo mecanismo do Load Test (ver SCRIPT_TIME_LIMIT em load_test.rs, que
    // tinha exatamente este bug e já testa esta técnica em
    // script_interrupt_tests): um interrupt handler que o QuickJS chama
    // periodicamente durante a execução.
    // shortcut: sem teste dedicado aqui — este comando exige um tauri::Window,
    // impraticável de montar num teste unitário; upgrade se isto virar uma
    // função extraível sem esse parâmetro.
    const SCRIPT_TIME_LIMIT: Duration = Duration::from_secs(10);
    let script_started = Instant::now();
    let script_timed_out = Arc::new(AtomicBool::new(false));
    {
        let script_timed_out = Arc::clone(&script_timed_out);
        runtime.set_interrupt_handler(Some(Box::new(move || {
            let over = script_started.elapsed() >= SCRIPT_TIME_LIMIT;
            if over {
                script_timed_out.store(true, Ordering::Relaxed);
            }
            over
        })));
    }

    let ctx = Context::full(&runtime).map_err(|e| e.to_string())?;

    let script_error: Option<String> = ctx.with(|ctx| {
        let globals = ctx.globals();

    // 1. Injeta o código do moment globalmente
    ctx.eval::<(), _>(MOMENT_JS)
        .map_err(|e| format!("Erro ao carregar Moment: {}", e))?;

    // 2. Define o require falso para o usuário poder usar require('moment')
    let bootstrap = r#"
        globalThis.require = (name) => {
            if (name === 'moment') return globalThis.moment;
            throw new Error('Modulo nao encontrado: ' + name);
        };
    "#;
    ctx.eval::<(), _>(bootstrap).map_err(|e| e.to_string())?;

        let window_for_log = window.clone();
        let logs_record = Arc::clone(&shared_logs);
        let console_log = Func::from(move |level: String, message: String| {
            let payload = serde_json::json!({ "level": level.clone(), "message": message.clone() }).to_string();
            let _ = window_for_log.emit("script-log", payload);
            if let Ok(mut logs) = logs_record.lock() {
                logs.push(ScriptLogEntry { level, message });
            }
        });

        globals
            .set("__console_log", console_log)
            .map_err(|e| e.to_string())?;

        let env_get = Arc::clone(&shared_env);

        let get_fn = Func::from(move |key: String| -> Option<String> {
            env_get.lock().ok().and_then(|env| env.get(&key).cloned())
        });

        globals
            .set("__env_get", get_fn)
            .map_err(|e| e.to_string())?;


    
        let env_set = Arc::clone(&shared_env);
        let set_ops_record = Arc::clone(&shared_set_ops);

        let set_fn = Func::from(move |key: String, value: String| {
            if let Ok(mut env) = env_set.lock() {
                env.insert(key.clone(), value.clone());
            }
            if let Ok(mut ops) = set_ops_record.lock() {
                ops.push(VariableSetEntry { key, value, removed: false });
            }
        });

        globals
            .set("__env_set", set_fn)
            .map_err(|e| e.to_string())?;

        globals
            .set("__response_body", raw_body.clone())
            .map_err(|e| e.to_string())?;
        if let Some(message) = &body_error {
            globals
                .set("__response_body_error", message.as_str())
                .map_err(|e| e.to_string())?;
        }

        let env_unset = Arc::clone(&shared_env);
        let unset_ops_record = Arc::clone(&shared_set_ops);

        let unset_fn = Func::from(move |key: String| {
            // Guarda o valor ANTES de remover: depois do remove ele não
            // existe mais em lugar nenhum pra ser mostrado. Só registra a
            // operação quando removeu algo de verdade — unset de uma
            // variável que não existia não é uma remoção pro relatório.
            let removed = env_unset.lock().ok().and_then(|mut env| env.remove(&key));
            if let Some(anterior) = removed {
                if let Ok(mut ops) = unset_ops_record.lock() {
                    ops.push(VariableSetEntry { key, value: anterior, removed: true });
                }
            }
        });

        globals
            .set("__env_unset", unset_fn)
            .map_err(|e| e.to_string())?;

        // ── pm.request: method/url/body (get + set) ──────────────────────
        let req_get_method = Arc::clone(&shared_request);
        let get_method_fn = Func::from(move || -> String {
            req_get_method.lock().map(|r| r.method.clone()).unwrap_or_default()
        });
        globals.set("__req_get_method", get_method_fn).map_err(|e| e.to_string())?;

        let req_set_method = Arc::clone(&shared_request);
        let set_method_fn = Func::from(move |value: String| {
            if let Ok(mut r) = req_set_method.lock() { r.method = value; }
        });
        globals.set("__req_set_method", set_method_fn).map_err(|e| e.to_string())?;

        let req_get_url = Arc::clone(&shared_request);
        let get_url_fn = Func::from(move || -> String {
            req_get_url.lock().map(|r| r.url.clone()).unwrap_or_default()
        });
        globals.set("__req_get_url", get_url_fn).map_err(|e| e.to_string())?;

        let req_set_url = Arc::clone(&shared_request);
        let set_url_fn = Func::from(move |value: String| {
            if let Ok(mut r) = req_set_url.lock() { r.url = value; }
        });
        globals.set("__req_set_url", set_url_fn).map_err(|e| e.to_string())?;

        let req_get_body = Arc::clone(&shared_request);
        let get_body_fn = Func::from(move || -> String {
            req_get_body.lock().map(|r| r.body.clone()).unwrap_or_default()
        });
        globals.set("__req_get_body", get_body_fn).map_err(|e| e.to_string())?;

        let req_set_body = Arc::clone(&shared_request);
        let set_body_fn = Func::from(move |value: String| {
            if let Ok(mut r) = req_set_body.lock() { r.body = value; }
        });
        globals.set("__req_set_body", set_body_fn).map_err(|e| e.to_string())?;

        // ── pm.request.headers: get/has/add/upsert/remove ────────────────
        let headers_get = Arc::clone(&shared_request);
        let headers_get_fn = Func::from(move |key: String| -> Option<String> {
            headers_get.lock().ok().and_then(|r| {
                let actual = find_header_key(&r.headers, &key)?;
                r.headers.get(&actual).cloned()
            })
        });
        globals.set("__headers_get", headers_get_fn).map_err(|e| e.to_string())?;

        let headers_has = Arc::clone(&shared_request);
        let headers_has_fn = Func::from(move |key: String| -> bool {
            headers_has.lock().map(|r| find_header_key(&r.headers, &key).is_some()).unwrap_or(false)
        });
        globals.set("__headers_has", headers_has_fn).map_err(|e| e.to_string())?;

        let headers_set = Arc::clone(&shared_request);
        let headers_set_fn = Func::from(move |key: String, value: String| {
            if let Ok(mut r) = headers_set.lock() {
                // Mesma chave (ignorando case) já existe: atualiza ela, sem
                // criar uma segunda entrada com outra capitalização.
                let actual = find_header_key(&r.headers, &key).unwrap_or(key);
                r.headers.insert(actual, value);
            }
        });
        globals.set("__headers_set", headers_set_fn).map_err(|e| e.to_string())?;

        let headers_remove = Arc::clone(&shared_request);
        let headers_remove_fn = Func::from(move |key: String| {
            if let Ok(mut r) = headers_remove.lock() {
                if let Some(actual) = find_header_key(&r.headers, &key) { r.headers.remove(&actual); }
            }
        });
        globals.set("__headers_remove", headers_remove_fn).map_err(|e| e.to_string())?;

        // Usado pelo global legado `request.headers` (API antiga do Postman,
        // pré pm.*) — precisa de todos os headers de uma vez, não só get/has.
        let headers_get_all = Arc::clone(&shared_request);
        let headers_get_all_fn = Func::from(move || -> String {
            headers_get_all
                .lock()
                .ok()
                .and_then(|r| serde_json::to_string(&r.headers).ok())
                .unwrap_or_else(|| "{}".to_string())
        });
        globals.set("__req_get_headers_json", headers_get_all_fn).map_err(|e| e.to_string())?;

        // ── pm.response: status/headers/tempo (só leitura) ───────────────
        globals.set("__response_status_code", response_status).map_err(|e| e.to_string())?;
        globals.set("__response_time", response_time_ms).map_err(|e| e.to_string())?;

        let response_headers_json =
            serde_json::to_string(&response_headers).unwrap_or_else(|_| "{}".to_string());
        globals
            .set("__response_headers_json", response_headers_json)
            .map_err(|e| e.to_string())?;

        let response_headers_arc = Arc::new(response_headers);
        let response_headers_for_get = Arc::clone(&response_headers_arc);
        let response_header_get_fn = Func::from(move |key: String| -> Option<String> {
            response_headers_for_get.get(&key.to_lowercase()).cloned()
        });
        globals.set("__response_header_get", response_header_get_fn).map_err(|e| e.to_string())?;

        // ── pm.test: coleta os resultados em shared_tests ─────────────────
        let tests_record = Arc::clone(&shared_tests);
        let test_record_fn = Func::from(move |name: String, passed: bool, message: String| {
            if let Ok(mut t) = tests_record.lock() {
                t.push(TestResult { name, passed, message });
            }
        });
        globals.set("__test_record", test_record_fn).map_err(|e| e.to_string())?;

        // ── pm.execution: skipRequest / setNextRequest ────────────────────
        let exec_record = Arc::clone(&shared_exec);
        let exec_control_fn = Func::from(move |kind: String, value: String| {
            if let Ok(mut state) = exec_record.lock() {
                match kind.as_str() {
                    "skip" => state.0 = true,
                    "next" => {
                        state.1 = true;
                        state.2 = Some(value);
                    }
                    "stop" => {
                        state.1 = true;
                        state.2 = None;
                    }
                    _ => {}
                }
            }
        });
        globals.set("__exec_control", exec_control_fn).map_err(|e| e.to_string())?;

        // O runtime do pm.* mora em public/runtime/pm-bootstrap.js: o HTML
        // exportado de um flow roda o MESMO arquivo, então os scripts se
        // comportam igual nos dois lugares.
        let bootstrap = PM_BOOTSTRAP_JS;

        ctx.eval::<(), _>(bootstrap).map_err(|e| e.to_string())?;

    // Se o script quebrar com uma exceção não tratada (fora de qualquer
    // pm.test, ou erro de sintaxe), a gente NÃO aborta o comando inteiro —
    // captura o erro aqui e continua, pra env/request/tests parciais (o que
    // já rodou até a linha que quebrou, incluindo pm.test's que já passaram)
    // não serem jogados fora.
    let mut script_error: Option<String> = None;

    if let Err(e) = ctx.eval::<(), _>(script.as_str()) {
        let detailed_error = if let rquickjs::Error::Exception = e {
            let caught = ctx.catch();

            if let Some(exception) = caught.as_exception() {
                // "name" (TypeError, ReferenceError...) não vem de nenhum
                // método do Exception — é só mais uma propriedade do Error,
                // lida como objeto. Sem ela a mensagem perde a primeira
                // palavra que diz QUE TIPO de erro é.
                let name = exception
                    .as_object()
                    .get::<_, String>("name")
                    .unwrap_or_else(|_| "Error".to_string());
                // Em versões estáveis do rquickjs, Exception implementa Display.
                // O método .stack() contém a stack trace completa (incluindo linha e arquivo).
                let message = exception.message().unwrap_or_else(|| "Unknown Error".to_string());
                let stack = exception.stack().unwrap_or_else(|| "No stack trace available".to_string());

                format!(
                    "❌ {}: {}\n📜 Stack Trace:\n{}",
                    name, message, stack
                )
            } else {
                // throw de algo que NÃO é um Error — "throw 'texto'",
                // "throw 42", "throw {codigo: 1}" são JS válido. O
                // Value::Debug daqui vazava a representação interna do
                // rquickjs ("Object(0x1f7...)"), que não diz nada pra quem
                // escreveu o script.
                let text = if let Some(s) = caught.as_string() {
                    s.to_string().unwrap_or_else(|_| "(invalid string)".to_string())
                } else if caught.is_undefined() {
                    "undefined".to_string()
                } else {
                    // json_stringify cobre objeto/array/número/bool num
                    // golpe só; só cai no Debug bruto se nem isso der conta
                    // (ex: objeto com referência circular).
                    match ctx.json_stringify(caught.clone()) {
                        Ok(Some(s)) => s.to_string().unwrap_or_else(|_| "(unreadable value)".to_string()),
                        _ => format!("{:?}", caught),
                    }
                };
                format!("❌ Thrown value: {}", text)
            }
        } else {
            format!("❌ JS Error: {}", e)
        };

        // Não emite via "script-log" aqui — esse evento é só pro forwarding
        // de console.log/info/warn/error em tempo real. O erro da exceção já
        // volta pro chamador via `script_error` no retorno do invoke (ver
        // ScriptContext), que é onde o frontend efetivamente loga; emitir os
        // dois duplicava a entrada no console E com nível errado (o listener
        // do "script-log" não conseguia fazer JSON.parse desse texto bruto e
        // caía no fallback, que registrava como 'log' em vez de 'error').
        script_error = Some(detailed_error);
    }

    // Coleta o objeto legado `tests` (ex: tests["Status is 200"] = responseCode.code === 200;)
    // como TestResult, igual ao que pm.test(...) já faz. Roda sempre, mesmo se
    // o script quebrou no meio — aproveita o que já tinha sido setado até ali.
    let harvest_legacy_tests = r#"
        (function() {
            try {
                if (typeof tests === "object" && tests !== null) {
                    Object.keys(tests).forEach(function(k) {
                        __test_record(k, !!tests[k], "");
                    });
                }
            } catch (e) {}
        })();
    "#;
    let _ = ctx.eval::<(), _>(harvest_legacy_tests);

        Ok::<Option<String>, String>(script_error)
    })?;

    // O estouro do tempo interrompe o eval no meio — a mensagem de exceção que
    // sobra daí ("interrupted" cru do QuickJS) não diz o que aconteceu; esta
    // substitui por uma clara, igual ao Load Test.
    let script_error = if script_timed_out.load(Ordering::Relaxed) {
        Some(format!("Script took longer than {} s and was stopped", SCRIPT_TIME_LIMIT.as_secs_f64()))
    } else {
        script_error
    };

    let final_env = shared_env.lock().unwrap().clone();
    let final_request = shared_request.lock().unwrap().clone();
    let final_tests = shared_tests.lock().unwrap().clone();
    let final_logs = shared_logs.lock().unwrap().clone();
    let final_set_ops = shared_set_ops.lock().unwrap().clone();
    let (final_skip, final_next_set, final_next) = shared_exec.lock().unwrap().clone();

    Ok(ScriptContext {
        env: final_env,
        // Quem chamou já tem a resposta: devolvê-la a fazia atravessar de novo.
        response_body: None,
        response: None,
        request: Some(final_request),
        response_time: context.response_time,
        tests: final_tests,
        script_error,
        logs: final_logs,
        set_variables: final_set_ops,
        skip_request: final_skip,
        next_request: final_next,
        next_request_set: final_next_set,
    })
}

use tauri::{AppHandle, Emitter, Manager, WebviewWindowBuilder, WebviewUrl};

#[derive(Clone, serde::Serialize)]
struct OAuthCallbackPayload {
    code: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Fecha a janela de login, se estiver aberta.
///
/// O fluxo OAuth só termina quando o callback chega — se ninguém concluir o
/// login, a promise do frontend fica pendurada pra sempre e o botão trava em
/// "Fetching Token...". Este comando é o que permite desistir: o cancelamento
/// do lado do app fecha a janela aqui.
#[tauri::command]
fn cancel_login_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("login-microsoft") {
        let _ = w.close();
    }
}

#[tauri::command]
async fn start_login_window(
    app: AppHandle,
    auth_url: String,
    redirect_uri: String,
) -> Result<(), String> {
    // Se já existir uma janela de login aberta, fecha antes de abrir outra
    if let Some(w) = app.get_webview_window("login-microsoft") {
        let _ = w.close();
    }

    let parsed_auth_url = auth_url.parse().map_err(|e: url::ParseError| e.to_string())?;
    let redirect: url::Url = redirect_uri
        .parse()
        .map_err(|_| "The Callback URL is not a valid address.".to_string())?;
    let app_handle = app.clone();

    WebviewWindowBuilder::new(&app, "login-microsoft", WebviewUrl::External(parsed_auth_url))
        .title("Fazer login com a Microsoft")
        .inner_size(600.0, 700.0)
        .on_navigation(move |url| {
            if is_callback(url, &redirect) {
                let mut code = None;
                let mut error = None;
                let mut error_description = None;

                for (key, value) in url.query_pairs() {
                    match key.as_ref() {
                        "code" => code = Some(value.to_string()),
                        "error" => error = Some(value.to_string()),
                        "error_description" => error_description = Some(value.to_string()),
                        _ => {}
                    }
                }

                let _ = app_handle.emit(
                    "oauth-callback",
                    OAuthCallbackPayload { code, error, error_description },
                );

                if let Some(w) = app_handle.get_webview_window("login-microsoft") {
                    let _ = w.close();
                }

                // false = cancela a navegação; o request nunca chega no servidor real
                return false;
            }

            // permite todas as outras navegações (tela de login, MFA, etc.)
            true
        })
        .build()
        .map_err(|e| e.to_string())?;

    Ok(())
}

/// A navegação chegou na Callback URL? Pelo endereço inteiro, não pelo começo do
/// texto: "https://app" também é o começo de "https://app.outro".
fn is_callback(url: &url::Url, redirect: &url::Url) -> bool {
    url.scheme() == redirect.scheme()
        && url.host_str() == redirect.host_str()
        && url.port_or_known_default() == redirect.port_or_known_default()
        && url.path().trim_end_matches('/') == redirect.path().trim_end_matches('/')
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TokenResponse {
    access_token: Option<String>,
    id_token: Option<String>,
    refresh_token: Option<String>,
    token_type: Option<String>,
    expires_in: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

/// A resposta do endpoint de token. Nenhuma mensagem leva o corpo: ele traz o
/// token, e o erro vai para a tela, o Runner e o agente. O expires_in vem como
/// número ou como texto (Azure AD v1).
fn parse_token_response(status: u16, body: &str) -> Result<TokenResponse, String> {
    let json: serde_json::Value = serde_json::from_str(body)
        .map_err(|_| format!("The token endpoint answered HTTP {status} with something that is not JSON."))?;
    let text = |key: &str| json.get(key).and_then(|v| v.as_str()).map(str::to_string);
    let token = TokenResponse {
        access_token: text("access_token"),
        id_token: text("id_token"),
        refresh_token: text("refresh_token"),
        token_type: text("token_type"),
        expires_in: json
            .get("expires_in")
            .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))),
        error: text("error"),
        error_description: text("error_description"),
    };
    if token.access_token.is_none() && token.error.is_none() && token.error_description.is_none() {
        return Err(format!("The token endpoint answered HTTP {status} without an access token."));
    }
    Ok(token)
}

/// POST no endpoint de token com a rede do app: verificação SSL e tempo limite
/// das configurações, como no envio das requests.
async fn request_token(
    ssl: &SslVerifyState,
    timeout: &RequestTimeoutState,
    access_token_url: &str,
    params: &[(&str, &str)],
) -> Result<TokenResponse, String> {
    let mut builder = reqwest::Client::builder().danger_accept_invalid_certs(!ssl.0.load(Ordering::Relaxed));
    let timeout_ms = timeout.0.load(Ordering::Relaxed);
    if timeout_ms > 0 {
        builder = builder.timeout(Duration::from_millis(timeout_ms));
    }
    let client = builder.build().map_err(|e| e.to_string())?;
    let sent: Vec<_> = params.iter().filter(|(_, value)| !value.is_empty()).collect();
    let response = client
        .post(access_token_url)
        .form(&sent)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|e| e.to_string())?;
    parse_token_response(status, &body)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn exchange_code_for_token(
    ssl: tauri::State<'_, SslVerifyState>,
    timeout: tauri::State<'_, RequestTimeoutState>,
    access_token_url: String,
    client_id: String,
    client_secret: String,
    code: String,
    redirect_uri: String,
    code_verifier: String,
    scope: String,
) -> Result<TokenResponse, String> {
    request_token(
        &ssl,
        &timeout,
        &access_token_url,
        &[
            ("client_id", &client_id),
            ("client_secret", &client_secret),
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", &redirect_uri),
            ("code_verifier", &code_verifier),
            ("scope", &scope),
        ],
    )
    .await
}

/// Grant type Client Credentials: o token sai direto, sem login.
#[tauri::command]
async fn request_client_credentials_token(
    ssl: tauri::State<'_, SslVerifyState>,
    timeout: tauri::State<'_, RequestTimeoutState>,
    access_token_url: String,
    client_id: String,
    client_secret: String,
    scope: String,
) -> Result<TokenResponse, String> {
    request_token(
        &ssl,
        &timeout,
        &access_token_url,
        &[
            ("client_id", &client_id),
            ("client_secret", &client_secret),
            ("grant_type", "client_credentials"),
            ("scope", &scope),
        ],
    )
    .await
}

#[cfg(test)]
mod token_tests {
    use super::{is_callback, parse_token_response};

    #[test]
    fn expires_in_as_text_or_number() {
        for body in [r#"{"access_token":"T","expires_in":"3599"}"#, r#"{"access_token":"T","expires_in":3599}"#] {
            let token = parse_token_response(200, body).unwrap();
            assert_eq!((token.access_token.as_deref(), token.expires_in), (Some("T"), Some(3599)));
        }
    }

    #[test]
    fn errors_never_carry_the_body() {
        for body in ["<html>SEGREDO</html>", r#"{"token":"SEGREDO"}"#] {
            let err = parse_token_response(502, body).unwrap_err();
            assert!(err.contains("502") && !err.contains("SEGREDO"), "{err}");
        }
        let refused = parse_token_response(400, r#"{"error":"invalid_client"}"#).unwrap();
        assert_eq!(refused.error.as_deref(), Some("invalid_client"));
    }

    #[test]
    fn callback_is_matched_by_the_whole_address() {
        let url = |s: &str| s.parse::<url::Url>().unwrap();
        assert!(is_callback(&url("http://localhost/?code=1"), &url("http://localhost")));
        assert!(is_callback(&url("https://app/cb?code=1"), &url("https://APP/cb/")));
        assert!(!is_callback(&url("https://app.outro/cb?code=1"), &url("https://app/cb")));
        assert!(!is_callback(&url("https://app/cb2"), &url("https://app/cb")));
    }
}

#[tauri::command]
fn get_ssl_verification(state: tauri::State<SslVerifyState>) -> bool {
    state.0.load(Ordering::Relaxed)
}

#[tauri::command]
fn set_ssl_verification(
    app: AppHandle,
    state: tauri::State<SslVerifyState>,
    value: bool,
) -> Result<(), String> {
    state.0.store(value, Ordering::Relaxed);

    let store = app.store("settings.devflow").map_err(|e| e.to_string())?;
    store.set("verify_ssl", serde_json::json!(value));
    store.save().map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
fn get_request_timeout_ms(state: tauri::State<RequestTimeoutState>) -> u64 {
    state.0.load(Ordering::Relaxed)
}

#[tauri::command]
fn set_request_timeout_ms(
    app: AppHandle,
    state: tauri::State<RequestTimeoutState>,
    value: u64,
) -> Result<(), String> {
    state.0.store(value, Ordering::Relaxed);

    let store = app.store("settings.devflow").map_err(|e| e.to_string())?;
    store.set("request_timeout_ms", serde_json::json!(value));
    store.save().map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
fn save_environments(
    app: AppHandle,
    environments: serde_json::Value,
) -> Result<(), String> {

    let store = app
        .store("environments.devflow")
        .map_err(|e| e.to_string())?;

    store.set(
        "environments",
        environments
    );

    store.save()
        .map_err(|e| e.to_string())?;

    Ok(())
}


#[tauri::command]
fn load_environments(
    app: AppHandle,
) -> Result<Option<serde_json::Value>, String> {

    let store = app
        .store("environments.devflow")
        .map_err(|e| e.to_string())?;

    Ok(
        store.get("environments")
    )
}

#[tauri::command]
fn store_get(
    app: AppHandle,
    key: String,
) -> Result<Option<serde_json::Value>, String> {
    let store = app
        .store("settings.devflow")
        .map_err(|e| e.to_string())?;

    Ok(store.get(&key))
}


#[tauri::command]
fn store_set(
    app: AppHandle,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {

    let store = app
        .store("settings.devflow")
        .map_err(|e| e.to_string())?;

    store.set(key, value);

    store
        .save()
        .map_err(|e| e.to_string())?;

    Ok(())
}


#[tauri::command]
fn store_delete(
    app: AppHandle,
    key: String,
) -> Result<(), String> {

    let store = app
        .store("settings.devflow")
        .map_err(|e| e.to_string())?;

    store.delete(key);

    store
        .save()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
fn save_local_store(
    app: AppHandle,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {

    let store = app
        .store("settings.devflow")
        .map_err(|e| e.to_string())?;

    store.set(key, value);

    store.save()
        .map_err(|e| e.to_string())?;

    Ok(())
}


#[tauri::command]
fn get_local_store(
    app: AppHandle,
    key: String,
) -> Result<Option<serde_json::Value>, String> {

    let store = app
        .store("settings.devflow")
        .map_err(|e| e.to_string())?;

    Ok(store.get(key))
}

// Apaga todas as chaves de settings.json que começam com `prefix` — usado
// pelo "Clear all history" das settings pra limpar o histórico de load test
// (chaves "load_test_history:<itemId>") sem precisar saber de antemão quais
// itemIds existem, já que get_local_store/save_local_store só operam numa
// chave conhecida por vez.
#[tauri::command]
fn clear_local_store_prefix(app: AppHandle, prefix: String) -> Result<(), String> {
    let store = app
        .store("settings.devflow")
        .map_err(|e| e.to_string())?;

    let keys_to_remove: Vec<String> = store
        .keys()
        .into_iter()
        .map(|k| k.to_string())
        .filter(|k| k.starts_with(&prefix))
        .collect();

    for key in keys_to_remove {
        store.delete(key);
    }

    store
        .save()
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Uma janela só: abrir o DevFlow de novo (outro atalho, a build de dev
        // e o .exe) traz a que já está aberta. Duas instâncias dividiam o token
        // gravado e a porta do MCP — a segunda caía numa porta de reserva e o
        // Claude Code falava com a outra. Tem de ser o primeiro plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // Pelo nome: gravando, a primeira da lista podia ser a barrinha.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        // Antes de qualquer store abrir (ver storage_crypto): troca os .json
        // antigos pelos cifrados e confere todos.
        .plugin(storage_crypto::init())
        .register_uri_scheme_protocol("devflow-ext", |_ctx, _request| extensions::frame_response())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_oauth::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri_plugin_store::Builder::default()
                .default_serialize_fn(storage_crypto::serialize)
                .default_deserialize_fn(storage_crypto::deserialize)
                .build(),
        )
        .manage(SslVerifyState(AtomicBool::new(true)))
        .manage(RequestTimeoutState(AtomicU64::new(DEFAULT_REQUEST_TIMEOUT_MS)))
        .manage(LoadTestRegistry::default())
        .manage(GrpcStreams::default())
        .manage(CookieJarState::default())
        .manage(RunCookieJarState::default())
        .manage(HttpCancelRegistry::default())
        .manage(RecorderState::default())
        .manage(PendingVideo::default())
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                screen_recorder::main_page_loading(webview.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            make_http_request,
            cancel_http_request,
            clear_cookies,
            execute_script_backend,
            start_load_test,
            load_test_flow_vus_in_use,
            stop_load_test,
            open_browser_url,
            start_login_window,
            cancel_login_window,
            exchange_code_for_token,
            request_client_credentials_token,
            open_url,
            get_windows_username,
            save_secret,
            get_secret,
            delete_secret,
            storage_crypto::delete_storage_copies,
            storage_crypto::runner_history_save,
            storage_crypto::runner_history_load,
            storage_crypto::runner_history_latest,
            storage_crypto::runner_history_delete,
            get_windows_user_photo,
            os_notification::show_os_notification,
            get_ssl_verification,
            set_ssl_verification,
            get_request_timeout_ms,
            set_request_timeout_ms,
            save_environments,
            load_environments,
            store_get,
            store_set,
            store_delete,
            save_local_store,
            get_local_store,
            clear_local_store_prefix,
            start_mcp_server,
            stop_mcp_server,
            mcp_respond,
            mcp_heartbeat,
            mcp_end_session,
            mcp_probe_devflow,
            azul_engai_status,
            azul_engai_connect,
            azul_engai_disconnect,
            mcp_log_tail,
            mcp_progress,
            claude_available,
            claude_mcp,
            claude_mcp_entries,
            claude_send,
            claude_cancel,
            claude_generate,
            claude_generate_cancel,
            claude_auth_status,
            claude_auth_login,
            claude_auth_logout,
            list_extensions,
            extensions_folder,
            scaffold_extension,
            grpc_compile_protos,
            grpc_describe,
            grpc_invoke,
            grpc_reflect,
            grpc_stream_start,
            grpc_stream_send,
            grpc_stream_end,
            grpc_stream_cancel,
            start_screen_recording,
            pause_screen_recording,
            stop_screen_recording,
            save_recording,
            open_video,
            trim_video,
            export_gif,
            cancel_export,
            copy_exported_file,
            discard_recording,
            interrupted_recording,
        ])
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // Carrega settings.json e sincroniza o estado em memória
            let store = app.store("settings.devflow")?;
            if let Some(val) = store.get("verify_ssl") {
                if let Some(b) = val.as_bool() {
                    let state = app.state::<SslVerifyState>();
                    state.0.store(b, Ordering::Relaxed);
                }
            }
            if let Some(val) = store.get("request_timeout_ms") {
                if let Some(n) = val.as_u64() {
                    let state = app.state::<RequestTimeoutState>();
                    state.0.store(n, Ordering::Relaxed);
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}




// #[tauri::command]
// async fn open_url(url: String) -> Result<(), String> {
//     #[cfg(target_os = "windows")]
//     {
// println!("rundll32 stdout: {}", "inicio");

//         let output = std::process::Command::new("rundll32")
//             .args(["url.dll,FileProtocolHandler", &url])
//             .output()
//             .map_err(|e| e.to_string())?;
        
//         println!("rundll32 stdout: {}", String::from_utf8_lossy(&output.stdout));
//         println!("rundll32 stderr: {}", String::from_utf8_lossy(&output.stderr));
//         println!("rundll32 status: {}", output.status);
//     }

//     Ok(())
// }


#[tauri::command]
async fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
} 

/// Esquece todos os cookies guardados.
///
/// Troca o pote por um novo em vez de remover entrada por entrada: o `Jar` do
/// reqwest só sabe guardar e devolver, não expõe remoção. As requests
/// seguintes pegam o pote novo porque o cliente é construído na hora.
#[tauri::command]
fn clear_cookies(
    cookies: tauri::State<'_, CookieJarState>,
    run_cookies: tauri::State<'_, RunCookieJarState>,
) -> Result<(), String> {
    run_cookies.0.lock().map_err(|e| e.to_string())?.clear();
    let mut guard = cookies.0.lock().map_err(|e| e.to_string())?;
    *guard = std::sync::Arc::new(reqwest::cookie::Jar::default());
    Ok(())
}

#[tauri::command]
fn get_windows_username() -> String {
    std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "Usuário".to_string())
}

// ── Cancelamento de request ─────────────────────────────────────────────────
// Antes o "Cancel" da tela só destravava o botão: a request seguia até o fim
// e a resposta ainda era aplicada (script, histórico, variáveis). Agora cada
// envio da tela vem com um id; cancel_http_request dispara o sinal e o
// select! abaixo DESCARTA o future da request — o reqwest fecha a conexão.
// (O que já chegou ao servidor não tem como ser desfeito; nenhum cliente
// consegue isso.)

const REQUEST_CANCELLED: &str = "Request cancelled by user";

#[derive(Default)]
struct HttpCancelRegistry(Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>);

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn make_http_request(
    state: tauri::State<'_, SslVerifyState>,
    timeout_state: tauri::State<'_, RequestTimeoutState>,
    cookies: tauri::State<'_, CookieJarState>,
    run_cookies: tauri::State<'_, RunCookieJarState>,
    cancels: tauri::State<'_, HttpCancelRegistry>,
    method: String,
    url: String,
    body: Option<String>,
    headers_input: Option<HashMap<String, String>>,
    // Opcional: só quem pode cancelar manda (o envio da tela). Runner, MCP e
    // chamadas internas continuam iguais.
    request_id: Option<String>,
    // Só nas execuções pedidas por um agente (MCP): ver allowed_redirects.
    allowed_origins: Option<Vec<String>>,
    // Id do run com cookies só dele (ver RunCookieJarState). Ausente = o pote comum.
    cookie_jar: Option<String>,
    // Esse pote parte dos cookies do app (linha da tabela de dados).
    cookie_jar_from_app: Option<bool>,
) -> Result<HttpResponse, String> {
    // Clona só o Arc: o pote em si é o mesmo entre as requests, que é o
    // ponto. O lock é solto antes do await — guard de Mutex não é Send.
    let app_jar = cookies.0.lock().map_err(|e| e.to_string())?.clone();
    let jar = match cookie_jar {
        Some(id) => run_cookies.jar(&id, cookie_jar_from_app.unwrap_or(false).then_some(app_jar))?,
        None => LayeredJar::new(app_jar, None),
    };
    let Some(request_id) = request_id else {
        return perform_http_request_with_jar(state, timeout_state, jar, method, url, body, headers_input, allowed_origins).await;
    };

    let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
    cancels
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(request_id.clone(), cancel_tx);

    let result = tokio::select! {
        result = perform_http_request_with_jar(state, timeout_state, jar, method, url, body, headers_input, allowed_origins) => result,
        // Só um envio de verdade conta: se o sender sumir sem enviar, o
        // branch fica desabilitado e a request segue normal.
        Ok(()) = cancel_rx => Err(REQUEST_CANCELLED.to_string()),
    };

    if let Ok(mut registry) = cancels.0.lock() {
        registry.remove(&request_id);
    }
    result
}

/// Interrompe um make_http_request em andamento (botão Cancel da tela).
#[tauri::command]
fn cancel_http_request(cancels: tauri::State<'_, HttpCancelRegistry>, request_id: String) -> Result<bool, String> {
    let sender = cancels.0.lock().map_err(|e| e.to_string())?.remove(&request_id);
    Ok(match sender {
        Some(tx) => tx.send(()).is_ok(),
        // Já terminou (ou nunca existiu): nada a cancelar.
        None => false,
    })
}

/// "https://host:porta" de uma URL, no mesmo formato do `URL.origin` do JS.
pub(crate) fn origin_of(url: &reqwest::Url) -> String {
    url.origin().ascii_serialization()
}

/// Redirect de uma execução pedida por um agente: só segue entre os endereços
/// que o usuário liberou. O reqwest leva os headers próprios (x-api-key) pro
/// destino, e um redirect aberto num host liberado furaria a aprovação. Parado,
/// a resposta é o próprio 3xx.
pub(crate) fn allowed_redirects(allowed: Vec<String>) -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() > 10 {
            attempt.error("too many redirects")
        } else if allowed.contains(&origin_of(attempt.url())) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

/// Um cliente por pote de cookies, reusado entre os envios: um novo a cada
/// request abria outra conexão (TCP e TLS), e o tempo medido saía maior. Parado
/// por mais de CLIENT_IDLE, é refeito: o proxy e a VPN podem ter mudado, e ele só
/// os lê ao nascer.
struct CachedClient {
    verify_ssl: bool,
    allowed_origins: Option<Vec<String>>,
    /// Segurar o Arc garante que o endereço comparado não é de outro pote.
    cookies: std::sync::Arc<reqwest::cookie::Jar>,
    client: reqwest::Client,
    used: Instant,
}

tokio::task_local! {
    /// O envio em andamento passou por um redirect: o erro do reqwest não diz.
    static REDIRECTED: std::cell::Cell<bool>;
}

static HTTP_CLIENTS: Mutex<Vec<CachedClient>> = Mutex::new(Vec::new());
const CLIENT_IDLE: Duration = Duration::from_secs(30);
const MAX_CLIENTS: usize = 16;

fn http_client(verify_ssl: bool, allowed_origins: Option<Vec<String>>, jar: LayeredJar) -> Result<reqwest::Client, String> {
    let mut clients = HTTP_CLIENTS.lock().map_err(|e| e.to_string())?;
    clients.retain(|c| c.used.elapsed() < CLIENT_IDLE);
    if let Some(found) = clients.iter_mut().find(|c| {
        c.verify_ssl == verify_ssl && c.allowed_origins == allowed_origins && Arc::ptr_eq(&c.cookies, &jar.0.own)
    }) {
        found.used = Instant::now();
        return Ok(found.client.clone());
    }
    let cookies = jar.0.own.clone();
    let mut builder = reqwest::Client::builder()
        .danger_accept_invalid_certs(!verify_ssl)
        // Menos que o keep-alive curto de alguns servidores (Node: 5 s): reusar uma
        // conexão que eles estão fechando faria o POST falhar.
        .pool_idle_timeout(Duration::from_secs(4))
        .cookie_provider(jar.0);
    // A política padrão do reqwest, ou a das execuções de um agente.
    let policy = allowed_origins.clone().map_or_else(reqwest::redirect::Policy::default, allowed_redirects);
    builder = builder.redirect(reqwest::redirect::Policy::custom(move |attempt| {
        let _ = REDIRECTED.try_with(|redirected| redirected.set(true));
        policy.redirect(attempt)
    }));
    let client = builder.build().map_err(|e| e.to_string())?;
    if clients.len() >= MAX_CLIENTS {
        clients.remove(0);
    }
    clients.push(CachedClient { verify_ssl, allowed_origins, cookies, client: client.clone(), used: Instant::now() });
    Ok(client)
}

/// A URL como vai para o log local: sem query, fragmento e usuário:senha, onde
/// costumam ir tokens.
fn log_url(url: &str) -> String {
    let url = url.split(['?', '#']).next().unwrap_or("");
    let start = url.find("://").map_or(0, |i| i + 3);
    let end = url[start..].find('/').map_or(url.len(), |i| start + i);
    match url[start..end].rfind('@') {
        Some(at) => format!("{}{}", &url[..start], &url[start + at + 1..]),
        None => url.to_string(),
    }
}

fn push_causes(message: &mut String, e: &reqwest::Error) {
    let mut source = std::error::Error::source(e);
    while let Some(s) = source {
        message.push_str(&format!("\n   Cause: {s}"));
        source = s.source();
    }
}

async fn send_noting_redirect(request: reqwest::RequestBuilder) -> (Result<reqwest::Response, reqwest::Error>, bool) {
    REDIRECTED
        .scope(std::cell::Cell::new(false), async {
            let sent = request.send().await;
            (sent, REDIRECTED.with(std::cell::Cell::get))
        })
        .await
}

/// O envio que não teve resposta. A primeira linha diz o que houve (é a única que
/// cabe na lista); as causas vêm depois. O Retry do Runner (runRetry.ts) lê este
/// texto para saber se a request chegou a sair.
fn send_error(e: &reqwest::Error, method: &str, url: &str, timeout_ms: u64, redirected: bool) -> String {
    if e.is_timeout() {
        // Com timeout_ms = 0 nenhum limite foi configurado, e mesmo assim o
        // reqwest reporta is_timeout() para estouros da camada de rede: não culpar
        // uma configuração que não existe.
        return if timeout_ms == 0 {
            format!("Connection timed out — no request timeout is configured, so this came from the network (host unreachable, DNS or VPN) — {method} {url}")
        } else {
            format!("Request timed out after {timeout_ms}ms (configured in Settings > Network) — {method} {url}")
        };
    }
    let what = if e.is_builder() {
        "The request is not valid"
    } else if e.is_redirect() {
        "Could not follow the redirect"
    } else if e.is_connect() {
        "Could not connect to the server"
    } else {
        "Could not send the request"
    };
    // Depois de um redirect, o primeiro servidor já tinha recebido a request.
    let mut err = format!("{what}{} — {method} {url}", if redirected { " after a redirect" } else { "" });
    push_causes(&mut err, e);
    err
}

#[cfg(test)]
mod send_tests {
    use super::{http_client, log_url, send_error, send_noting_redirect, LayeredJar};
    use std::io::{Read, Write};

    /// Responde cada conexão com o texto dado e devolve quantas recebeu.
    fn serve(response: String) -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let connections = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = connections.clone();
        std::thread::spawn(move || {
            for mut socket in listener.incoming().flatten() {
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let response = response.clone();
                std::thread::spawn(move || {
                    while matches!(socket.read(&mut [0; 2048]), Ok(n) if n > 0) {
                        let _ = socket.write_all(response.as_bytes());
                    }
                });
            }
        });
        (url, connections)
    }

    fn dead_url() -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        format!("http://{}/", listener.local_addr().unwrap())
    }

    // Os textos daqui são os que runRetrySafety.test.ts usa.
    #[test]
    fn says_what_failed_and_whether_it_was_after_a_redirect() {
        let dead = dead_url();
        let (redirects, _) = serve(format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: {dead}\r\nContent-Length: 0\r\n\r\n"));
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let client = http_client(true, None, LayeredJar::new(Default::default(), None)).unwrap();
            let failure = |method: &'static str, url: String| {
                let request = client.request(method.parse().unwrap(), &url);
                async move {
                    let (sent, redirected) = send_noting_redirect(request).await;
                    send_error(&sent.unwrap_err(), method, &url, 0, redirected)
                }
            };
            let message = failure("POST", dead.clone()).await;
            assert!(message.starts_with("Could not connect to the server — POST"), "{message}");
            let message = failure("POST", redirects.clone()).await;
            assert!(message.starts_with("Could not connect to the server after a redirect — POST"), "{message}");
            let message = failure("GET", "sem-esquema/x".into()).await;
            assert!(message.starts_with("The request is not valid — GET"), "{message}");
        });
    }

    #[test]
    fn the_same_cookies_share_the_connection_and_others_do_not() {
        let (url, connections) = serve("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".into());
        let app = std::sync::Arc::new(reqwest::cookie::Jar::default());
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let send = |jar: LayeredJar| {
                let client = http_client(true, None, jar).unwrap();
                let url = url.clone();
                async move { client.get(url).send().await.unwrap().text().await.unwrap() }
            };
            for _ in 0..3 {
                send(LayeredJar::new(app.clone(), None)).await;
            }
            assert_eq!(connections.load(std::sync::atomic::Ordering::SeqCst), 1);
            send(LayeredJar::new(Default::default(), Some(app.clone()))).await;
            assert_eq!(connections.load(std::sync::atomic::Ordering::SeqCst), 2);
        });
    }

    #[test]
    fn the_log_never_has_the_query_or_the_password() {
        assert_eq!(log_url("https://u:p@api.test/x?api_key=1#t"), "https://api.test/x");
        assert_eq!(log_url("https://api.test?key=1"), "https://api.test");
        assert_eq!(log_url("api/x@y?key=1"), "api/x@y");
    }
}

/// A resposta começou a chegar e o corpo não veio inteiro. Leva as causas: é
/// nelas que o Retry do Runner reconhece uma queda de conexão, e o texto do
/// reqwest sozinho ("error decoding response body") não diz o que houve.
fn body_read_error(e: &reqwest::Error, status: u16, method: &str, url: &str, timeout_ms: u64) -> String {
    let mut err = if e.is_timeout() && timeout_ms > 0 {
        format!("Request timed out after {timeout_ms}ms (configured in Settings > Network) while reading the response body (HTTP {status}) — {method} {url}")
    } else {
        format!("Could not read the response body (HTTP {status}) — {method} {url}")
    };
    push_causes(&mut err, e);
    eprintln!("[HTTP] {}", err.replace(url, &log_url(url)));
    err
}

#[cfg(test)]
mod body_read_error_tests {
    use std::io::{Read, Write};

    // O texto daqui é o que runRetrySafety.test.ts usa.
    #[test]
    fn dropped_connection_names_the_cause() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let _ = socket.read(&mut [0; 1024]);
            let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nmetade");
        });
        let message = tokio::runtime::Runtime::new().unwrap().block_on(async {
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            let response = client.get(&url).send().await.unwrap();
            let e = response.text().await.unwrap_err();
            super::body_read_error(&e, 200, "GET", &url, 0)
        });
        assert!(message.starts_with("Could not read the response body (HTTP 200)"), "{message}");
        assert!(message.contains("connection"), "{message}");
    }
}

/// O envio em si, com o pote de cookies recebido.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn perform_http_request_with_jar(
    state: tauri::State<'_, SslVerifyState>,
    timeout_state: tauri::State<'_, RequestTimeoutState>,
    jar: LayeredJar,
    method: String,
    url: String,
    body: Option<String>,
    headers_input: Option<HashMap<String, String>>,
    allowed_origins: Option<Vec<String>>,
) -> Result<HttpResponse, String> {
    let start_time = Instant::now();

    let verify_ssl = state.0.load(Ordering::Relaxed);
    // 0 = sem timeout (configurável em Settings > Network) — mantém o
    // comportamento antigo de esperar indefinidamente se o usuário zerar.
    let timeout_ms = timeout_state.0.load(Ordering::Relaxed);

    let client = http_client(verify_ssl, allowed_origins, jar)?;

    let reqwest_method = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
        .map_err(|e| {
            eprintln!("[HTTP] Invalid method '{}': {}", method, e);
            format!("Invalid HTTP method: {method}")
        })?;

    let mut request_builder = client.request(reqwest_method, &url);
    if timeout_ms > 0 {
        request_builder = request_builder.timeout(Duration::from_millis(timeout_ms));
    }

    if let Some(h_map) = headers_input {
        let mut headers = HeaderMap::new();
        for (k, v) in h_map {
            if k.eq_ignore_ascii_case("accept-encoding") {
                continue;
            }
            let name = HeaderName::from_bytes(k.as_bytes()).map_err(|e| {
                let err = format!("Invalid header name: {} ({})", k, e);
                eprintln!("{}", err);
                err
            })?;
            // Sem o valor na mensagem: ele pode ser um token, e o erro vai para a
            // tela e o console.
            let val = header_value(&v).ok_or_else(|| {
                let err = format!("Invalid value for the header {}: it has a line break or another control character in the middle", k);
                eprintln!("{}", err);
                err
            })?;
            headers.insert(name, val);
        }
        request_builder = request_builder.headers(headers);
    }

    if let Some(b) = body {
        request_builder = request_builder.body(b);
    } else {
        let m = method.to_uppercase();
        if m == "POST" || m == "PUT" || m == "DELETE" || m == "PATCH" {
            request_builder = request_builder.header(reqwest::header::CONTENT_LENGTH, 0);
        }
    }

    let (sent, redirected) = send_noting_redirect(request_builder).await;
    let response = sent.map_err(|e| {
        let err = send_error(&e, &method, &url, timeout_ms, redirected);
        eprintln!("[HTTP] {}", err.replace(&url, &log_url(&url)));
        err
    })?;

    let status = response.status().as_u16();

    let response_headers = response_headers_map(response.headers());

    let content_type = response_headers
        .get("content-type")
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let binary = is_binary_response(
        &content_type,
        response_headers.get("content-disposition").map_or("", String::as_str),
    );

    let body_string = if binary {
        let bytes = response.bytes().await.map_err(|e| body_read_error(&e, status, &method, &url, timeout_ms))?;
        general_purpose::STANDARD.encode(&bytes)
    } else {
        response.text().await.map_err(|e| body_read_error(&e, status, &method, &url, timeout_ms))?
    };

    println!(
        "Request to {} finished. Status: {} (Took {:?})",
        log_url(&url),
        status,
        start_time.elapsed()
    );

    Ok(HttpResponse {
        status,
        body: body_string,
        headers: response_headers,
        is_binary: binary,
    })
}


// use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
// use rquickjs::{prelude::Func, Context, Runtime};
// use serde::{Deserialize, Serialize};
// use std::{
//     collections::HashMap,
//     sync::{Arc, Mutex},
//     time::Instant,
// };
// //use tauri::Emitter;
// //use tokio::net::TcpListener;
// //use tokio::io::{AsyncReadExt, AsyncWriteExt};
// use base64::{engine::general_purpose, Engine as _};

// mod secure_storage;
// use secure_storage::{save_secret, get_secret, delete_secret};

// mod user_photo;
// use user_photo::get_windows_user_photo;

// const MOMENT_JS: &str = include_str!("../../public/runtime/moment.min.js");

// #[tauri::command]
// fn open_browser_url(url: String) -> Result<(), String> {
//     open::that(url).map_err(|e| e.to_string())
// }

// fn is_binary_content_type(ct: &str) -> bool {
//     let binary_types = [
//         "application/zip",
//         "application/x-zip",
//         "application/octet-stream",
//         "application/pdf",
//         "application/vnd.",      
//         "image/",
//         "audio/",
//         "video/",
//     ];
//     binary_types.iter().any(|t| ct.contains(t))
// }

// #[derive(Debug, Serialize, Deserialize, Clone)]
// #[serde(rename_all = "camelCase")]
// pub struct ScriptContext {
//     pub env: HashMap<String, String>,
//     pub response_body: Option<String>,
//     pub response: Option<serde_json::Value>,
// }


// #[derive(Debug, Serialize, Deserialize)]
// pub struct HttpResponse {
//     status: u16,
//     body: String,
//     headers: HashMap<String, String>,
//     is_binary: bool,  // ← novo campo
// }

// #[tauri::command]
// fn execute_script_backend(
//     window: tauri::Window,
//     script: String,
//     context: ScriptContext,
// ) -> Result<ScriptContext, String> {

//     const MAX_JSON_SIZE: usize = 5 * 1024 * 1024;

//     let raw_body = context
//         .response_body
//         .clone()
//         .unwrap_or_else(|| "{}".to_string());

//     if raw_body.len() > MAX_JSON_SIZE {
//         return Err(format!("JSON muito grande: {} bytes", raw_body.len()));
//     }

//     let shared_env = Arc::new(Mutex::new(context.env.clone()));
//     let runtime = Runtime::new().map_err(|e| e.to_string())?;

//     runtime.set_memory_limit(64 * 1024 * 1024);
//     runtime.set_max_stack_size(1024 * 1024);

//     let ctx = Context::full(&runtime).map_err(|e| e.to_string())?;

//     ctx.with(|ctx| {
//         let globals = ctx.globals();

//     // 1. Injeta o código do moment globalmente
//     ctx.eval::<(), _>(MOMENT_JS)
//         .map_err(|e| format!("Erro ao carregar Moment: {}", e))?;

//     // 2. Define o require falso para o usuário poder usar require('moment')
//     let bootstrap = r#"
//         globalThis.require = (name) => {
//             if (name === 'moment') return globalThis.moment;
//             throw new Error('Modulo nao encontrado: ' + name);
//         };
//     "#;
//     ctx.eval::<(), _>(bootstrap).map_err(|e| e.to_string())?;

//         let window_for_log = window.clone();
//         let console_log = Func::from(move |message: String| {
//             let _ = window_for_log.emit("script-log", message);
//         });

//         globals
//             .set("__console_log", console_log)
//             .map_err(|e| e.to_string())?;

//         let env_get = Arc::clone(&shared_env);

//         let get_fn = Func::from(move |key: String| -> Option<String> {
//             env_get.lock().ok().and_then(|env| env.get(&key).cloned())
//         });

//         globals
//             .set("__env_get", get_fn)
//             .map_err(|e| e.to_string())?;


    
//         let env_set = Arc::clone(&shared_env);

//         let set_fn = Func::from(move |key: String, value: String| {
//             if let Ok(mut env) = env_set.lock() {
//                 env.insert(key, value);
//             }
//         });

//         globals
//             .set("__env_set", set_fn)
//             .map_err(|e| e.to_string())?;

//         globals
//             .set("__response_body", raw_body.clone())
//             .map_err(|e| e.to_string())?;

//         let env_unset = Arc::clone(&shared_env);

//         let unset_fn = Func::from(move |key: String| {
//             if let Ok(mut env) = env_unset.lock() {
//                 env.remove(&key);
//             }
//         });

//         globals
//             .set("__env_unset", unset_fn)
//             .map_err(|e| e.to_string())?;

//         let bootstrap = r#"

//         globalThis.console = {

//             log(...args) {

//                 const parts = args.map(v => {

//                     if (
//                         typeof v === "object"
//                     ) {

//                         try {
//                             return JSON.stringify(
//                                 v,
//                                 null,
//                                 2
//                             );
//                         }
//                         catch {

//                             return "[Object]";
//                         }
//                     }

//                     return String(v);
//                 });

//                 __console_log(
//                     parts.join(" ")
//                 );
//             }
//         };

//         globalThis.pm = {

//             environment: {
//                 get(key) { return __env_get(key); },
//                 set(key, value) { __env_set(key, String(value)); },
//                 has(key) { return __env_get(key) !== undefined && __env_get(key) !== null; },
//                 unset(key) { __env_unset(key); }
//             },

//             variables: {
//                 get(key) { return __env_get(key); },
//                 set(key, value) { __env_set(key, String(value)); },
//                 has(key) { return __env_get(key) !== undefined && __env_get(key) !== null; },
//                 unset(key) { __env_unset(key); }
//             },

//             globals: {
//                 get(key) { return __env_get(key); },
//                 set(key, value) { __env_set(key, String(value)); },
//                 has(key) { return __env_get(key) !== undefined && __env_get(key) !== null; },
//                 unset(key) { __env_unset(key); }
//             },

//             collectionVariables: {
//                 get(key) { return __env_get(key); },
//                 set(key, value) { __env_set(key, String(value)); },
//                 has(key) { return __env_get(key) !== undefined && __env_get(key) !== null; },
//                 unset(key) { __env_unset(key); }
//             },

//             response: {
//                 text() { return __response_body; },
//                 json() { return JSON.parse(__response_body); }
//             },

//             request: {
//                 headers: { get() { return undefined; } },
//                 url: { toString() { return ""; } }
//             }
//         };

//         "#;

//         ctx.eval::<(), _>(bootstrap).map_err(|e| e.to_string())?;

//     ctx.eval::<(), _>(
//         script.as_str()
//     )
//     .map_err(|e| {
//         let mut detailed_error = String::new();

//         if let rquickjs::Error::Exception = e {
//             let caught = ctx.catch();
            
//             if let Some(exception) = caught.as_exception() {
//                 // Em versões estáveis do rquickjs, Exception implementa Display.
//                 // O método .stack() contém a stack trace completa (incluindo linha e arquivo).
//                 let message = exception.message().unwrap_or_else(|| "Unknown Error".to_string());
//                 let stack = exception.stack().unwrap_or_else(|| "No stack trace available".to_string());

//                 detailed_error = format!(
//                     "❌ JS Error: {}\n📜 Stack Trace:\n{}",
//                     message, stack
//                 );
//             } else {
//                 detailed_error = format!("❌ JS Threw: {:?}", caught);
//             }
//         } else {
//             detailed_error = format!("❌ JS Error: {}", e);
//         }

//         // Emite o log para o frontend
//         let _ = window.emit("script-log", detailed_error.clone());
//         detailed_error
//     })?;
//         Ok::<(), String>(())
//     })?;

//     let final_env = shared_env.lock().unwrap().clone();

//     Ok(ScriptContext {
//         env: final_env,
//         response_body: context.response_body,
//         response: context.response,
//     })
// }

// use tauri::{AppHandle, Emitter, Manager, WebviewWindowBuilder, WebviewUrl};

// #[derive(Clone, serde::Serialize)]
// struct OAuthCallbackPayload {
//     code: Option<String>,
//     error: Option<String>,
//     error_description: Option<String>,
// }

// #[tauri::command]
// async fn start_login_window(
//     app: AppHandle,
//     auth_url: String,
//     redirect_uri: String,
// ) -> Result<(), String> {
//     // Se já existir uma janela de login aberta, fecha antes de abrir outra
//     if let Some(w) = app.get_webview_window("login-microsoft") {
//         let _ = w.close();
//     }

//     let parsed_auth_url = auth_url.parse().map_err(|e: url::ParseError| e.to_string())?;
//     let app_handle = app.clone();

//     WebviewWindowBuilder::new(&app, "login-microsoft", WebviewUrl::External(parsed_auth_url))
//         .title("Fazer login com a Microsoft")
//         .inner_size(600.0, 700.0)
//         .on_navigation(move |url| {
//             let url_str = url.as_str();

//             if url_str.starts_with(&redirect_uri) {
//                 let mut code = None;
//                 let mut error = None;
//                 let mut error_description = None;

//                 for (key, value) in url.query_pairs() {
//                     match key.as_ref() {
//                         "code" => code = Some(value.to_string()),
//                         "error" => error = Some(value.to_string()),
//                         "error_description" => error_description = Some(value.to_string()),
//                         _ => {}
//                     }
//                 }

//                 let _ = app_handle.emit(
//                     "oauth-callback",
//                     OAuthCallbackPayload { code, error, error_description },
//                 );

//                 if let Some(w) = app_handle.get_webview_window("login-microsoft") {
//                     let _ = w.close();
//                 }

//                 // false = cancela a navegação; o request nunca chega no servidor real
//                 return false;
//             }

//             // permite todas as outras navegações (tela de login, MFA, etc.)
//             true
//         })
//         .build()
//         .map_err(|e| e.to_string())?;

//     Ok(())
// }

// #[derive(Debug, Serialize, Deserialize)]
// pub struct TokenResponse {
//     access_token: Option<String>,
//     id_token: Option<String>,
//     refresh_token: Option<String>,
//     token_type: Option<String>,
//     expires_in: Option<u64>,
//     error: Option<String>,
//     error_description: Option<String>,
// }

// #[tauri::command]
// async fn exchange_code_for_token(
//     access_token_url: String,
//     client_id: String,
//     client_secret: String,
//     code: String,
//     redirect_uri: String,
//     code_verifier: String,
//     scope: String,
// ) -> Result<TokenResponse, String> {
//     let client = reqwest::Client::new();

//     let params = [
//         ("client_id", client_id.as_str()),
//         ("client_secret", client_secret.as_str()),
//         ("grant_type", "authorization_code"),
//         ("code", code.as_str()),
//         ("redirect_uri", redirect_uri.as_str()),
//         ("code_verifier", code_verifier.as_str()),
//         ("scope", scope.as_str()),
//     ];

//     let response = client
//         .post(&access_token_url)
//         .form(&params)
//         .send()
//         .await
//         .map_err(|e| e.to_string())?;

//     let status = response.status();
//     let body = response.text().await.map_err(|e| e.to_string())?;

//     serde_json::from_str::<TokenResponse>(&body).map_err(|e| {
//         format!("Erro ao interpretar resposta ({}): {} — corpo: {}", status, e, body)
//     })
// }

// #[cfg_attr(mobile, tauri::mobile_entry_point)]
// pub fn run() {
//     tauri::Builder::default()
//         .plugin(tauri_plugin_opener::init())
//         .plugin(tauri_plugin_dialog::init())
//         .plugin(tauri_plugin_fs::init())
//         .plugin(tauri_plugin_oauth::init())
//         .plugin(tauri_plugin_http::init())
        
//         .invoke_handler(tauri::generate_handler![
//             make_http_request,
//             execute_script_backend,
//             open_browser_url,
//             start_login_window,
//             exchange_code_for_token,
//             open_url,
//             get_windows_username,
//             save_secret,
//             get_secret,
//             delete_secret,
//             get_windows_user_photo,
//         ])
//         .setup(|app| {
//             #[cfg(debug_assertions)]
//             {
//                 app.handle().plugin(
//                     tauri_plugin_log::Builder::default()
//                         .level(log::LevelFilter::Info)
//                         .build(),
//                 )?;
//             }

//             Ok(())
//         })
//         .run(tauri::generate_context!())
//         .expect("error while running tauri application");
// }


// #[tauri::command]
// async fn open_url(url: String) -> Result<(), String> {
//     #[cfg(target_os = "windows")]
//     {
// println!("rundll32 stdout: {}", "inicio");

//         let output = std::process::Command::new("rundll32")
//             .args(["url.dll,FileProtocolHandler", &url])
//             .output()
//             .map_err(|e| e.to_string())?;
        
//         println!("rundll32 stdout: {}", String::from_utf8_lossy(&output.stdout));
//         println!("rundll32 stderr: {}", String::from_utf8_lossy(&output.stderr));
//         println!("rundll32 status: {}", output.status);
//     }

//     Ok(())
// }

// // #[tauri::command]
// // async fn start_oauth_server(app: tauri::AppHandle) -> Result<u16, String> {
// //     let listener = TcpListener::bind("127.0.0.1:0")
// //         .await
// //         .map_err(|e| e.to_string())?;

// //     let port = listener.local_addr()
// //         .map_err(|e| e.to_string())?
// //         .port();

// //     let app_handle = app.clone();

// //     tauri::async_runtime::spawn(async move {
// //         if let Ok((mut stream, _)) = listener.accept().await {
// //             let mut buffer = vec![0u8; 8192];
// //             let n = stream.read(&mut buffer).await.unwrap_or(0);
// //             let request = String::from_utf8_lossy(&buffer[..n]).to_string();

// //             // Pega o path da requisição: "GET /?code=ABC&... HTTP/1.1"
// //             let path = request
// //                 .lines()
// //                 .next()
// //                 .and_then(|l| l.split_whitespace().nth(1))
// //                 .unwrap_or("/")
// //                 .to_string();

// //             let html = "<html><body><h2>Autenticado!</h2><p>Pode fechar esta aba.</p></body></html>";
// //             let response = format!(
// //                 "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n{}",
// //                 html.len(), html
// //             );
// //             let _ = stream.write_all(response.as_bytes()).await;

// //             let _ = app_handle.emit("oauth-callback", path);
// //         }
// //     });

// //     Ok(port)
// // }

// #[tauri::command]
// fn get_windows_username() -> String {
//     std::env::var("USERNAME")
//         .or_else(|_| std::env::var("USER"))
//         .unwrap_or_else(|_| "Usuário".to_string())
// }

// #[tauri::command]
// async fn make_http_request(
//     method: String,
//     url: String,
//     body: Option<String>,
//     headers_input: Option<HashMap<String, String>>,
// ) -> Result<HttpResponse, String> {
//     let start_time = Instant::now();
//     let client = reqwest::Client::new();

//     let reqwest_method = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
//         .map_err(|e| {
//             let err = format!("❌ [HTTP] Método inválido '{}': {}", method, e);
//             eprintln!("{}", err);
//             "Método HTTP inválido".to_string()
//         })?;

//     let mut request_builder = client.request(reqwest_method, &url);

//     if let Some(h_map) = headers_input {
//         let mut headers = HeaderMap::new();
//         for (k, v) in h_map {
//             if k.eq_ignore_ascii_case("accept-encoding") {
//                 continue;
//             }
//             let name = HeaderName::from_bytes(k.as_bytes()).map_err(|e| {
//                 let err = format!("❌ [HTTP] Nome de header inválido: {} ({})", k, e);
//                 eprintln!("{}", err);
//                 err
//             })?;
//             let val = HeaderValue::from_str(&v).map_err(|e| {
//                 let err = format!("❌ [HTTP] Valor de header inválido para {}: {} ({})", k, v, e);
//                 eprintln!("{}", err);
//                 err
//             })?;
//             headers.insert(name, val);
//         }
//         request_builder = request_builder.headers(headers);
//     }

//     if let Some(b) = body {
//         println!("   📦 Body enviado: {} bytes", b.len());
//         request_builder = request_builder.body(b);
//     } else {
//         let m = method.to_uppercase();
//         if m == "POST" || m == "PUT" || m == "DELETE" || m == "PATCH" {
//             println!("   ⚠️ [HTTP] Injetando Content-Length: 0 (Necessário para métodos de escrita sem body)");
//             request_builder = request_builder.header(reqwest::header::CONTENT_LENGTH, 0);
//         }
//     }

//     let response = request_builder.send().await.map_err(|e| {
//         let mut err = format!(
//             "❌ [HTTP] Falha ao enviar requisição {} {} (após {:?})\n   Debug: {:?}",
//             method, url, start_time.elapsed(), e
//         );

//         if e.is_connect() {
//             err.push_str("\n   Tipo: erro de CONEXÃO (DNS/TCP/TLS)");
//         }
//         if e.is_timeout() {
//             err.push_str("\n   Tipo: TIMEOUT");
//         }

//         let mut source = std::error::Error::source(&e);
//         while let Some(s) = source {
//             err.push_str(&format!("\n   Causa: {}", s));
//             source = s.source();
//         }

//         eprintln!("{}", err);
//         err
//     })?;

//     let status = response.status().as_u16();

//     let mut response_headers = HashMap::new();
//     for (name, value) in response.headers().iter() {
//         response_headers.insert(
//             name.to_string(),
//             value.to_str().unwrap_or("").to_string(),
//         );
//     }

//     let content_type = response_headers
//         .get("content-type")
//         .map(|s| s.to_lowercase())
//         .unwrap_or_default();

//     let binary = is_binary_content_type(&content_type);

//     let body_string = if binary {
//         let bytes = response.bytes().await.map_err(|e| {
//             let err = format!(
//                 "❌ [HTTP] Falha ao ler bytes da resposta ({} {}): {}",
//                 method, url, e
//             );
//             eprintln!("{}", err);
//             err
//         })?;
//         general_purpose::STANDARD.encode(&bytes)
//     } else {
//         response.text().await.map_err(|e| {
//             let err = format!(
//                 "❌ [HTTP] Falha ao ler texto da resposta ({} {}): {}",
//                 method, url, e
//             );
//             eprintln!("{}", err);
//             err
//         })?
//     };

//     println!(
//         "Request to {} finished. Status: {} (Took {:?})",
//         url,
//         status,
//         start_time.elapsed()
//     );

//     Ok(HttpResponse {
//         status,
//         body: body_string,
//         headers: response_headers,
//         is_binary: binary,
//     })
// }