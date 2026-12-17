// ─────────────────────────────────────────────────────────────────────────
// Painel do Claude embutido no DevFlow (DevFlow → Claude Code)
//
// Roda o `claude` em modo headless (-p com --output-format stream-json) e
// vai emitindo cada linha do stdout como evento Tauri, pro frontend montar
// a conversa. NÃO é um terminal: o modo interativo do claude é uma TUI que
// exigiria PTY + emulador de terminal; o headless devolve JSON estruturado,
// que é o que a gente quer pra renderizar com a cara do app.
//
// O prompt vai pelo STDIN, nunca por argumento. Além de não ter limite de
// tamanho nem problema de aspas, no Windows o fallback passa por `cmd /C` —
// e um prompt com `&` ou `|` em argv viraria injeção de comando.
// ─────────────────────────────────────────────────────────────────────────

use std::process::Stdio;
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};

// O processo em execução, junto com o id do envio que o criou.
//
// O id existe porque o slot é um só: sem ele, clicar Stop e mandar outra
// mensagem logo em seguida fazia o fim do envio ANTIGO (que só termina de ler
// o stdout depois do kill) tirar do slot o processo NOVO — o envio velho ficava
// esperando o novo, o novo emitia "done" sem código enquanto ainda rodava, e o
// Stop seguinte não achava nada pra matar.
struct RunningChild {
    run_id: String,
    child: Child,
}

fn running_child() -> &'static Mutex<Option<RunningChild>> {
    static CHILD: OnceLock<Mutex<Option<RunningChild>>> = OnceLock::new();
    CHILD.get_or_init(|| Mutex::new(None))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeLineEvent {
    // Envio a que a linha pertence: o frontend descarta o que vier de um envio
    // que ele já cancelou ou abandonou.
    run_id: String,
    // Linha crua do stream-json. O parsing fica no frontend, junto com a
    // renderização — assim adicionar suporte a um tipo de evento novo não
    // exige recompilar o Rust.
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeDoneEvent {
    run_id: String,
    code: Option<i32>,
    stderr: String,
}

// Ferramentas nativas do Claude Code que o painel nunca usa. As do MCP do
// DevFlow (mcp__devflow__*) ficam de fora desta lista e seguem liberadas.
const PANEL_DISALLOWED_TOOLS: &str =
    "Bash,BashOutput,KillShell,Read,Edit,MultiEdit,Write,NotebookEdit,Glob,Grep,WebFetch,WebSearch";

/// Arquivo do --mcp-config de um envio. Apagado no Drop, então some em
/// qualquer saída do claude_send — fim normal, erro ou cancelamento.
struct TempConfigFile {
    path: std::path::PathBuf,
}

impl TempConfigFile {
    fn write(app: &AppHandle, run_id: &str, content: &str) -> Result<Self, String> {
        let dir = app
            .path()
            .app_config_dir()
            .map_err(|e| format!("Could not find the app config folder: {e}"))?
            .join("claude-panel");
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
        // O run_id vem do frontend: no nome do arquivo só entra o que é
        // seguro num caminho.
        let safe: String = run_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(80)
            .collect();
        let path = dir.join(format!("mcp-{safe}.json"));
        std::fs::write(&path, content)
            .map_err(|e| format!("Could not write the MCP config for Claude: {e}"))?;
        Ok(Self { path })
    }
}

impl Drop for TempConfigFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Mata o processo e, no Windows, a árvore inteira dele.
///
/// No fallback `cmd /C claude` (instalação via npm) o filho direto é o
/// cmd.exe; o `claude` de verdade é um node neto. O TerminateProcess do
/// start_kill derruba só o cmd.exe — o node seguia rodando, com o pipe do
/// stdout aberto, e as respostas continuavam chegando depois do Stop.
fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000)
            .status();
    }
    let _ = child.start_kill();
}

/// Aponta o CLI pra um diretório de configuração próprio do DevFlow.
///
/// Sem isso o `claude auth login` grava em ~/.claude, que é global do usuário:
/// logar pelo painel substituiria a conta que a pessoa já usa no terminal. Com
/// um diretório separado, o DevFlow tem a PRÓPRIA identidade — dá pra usar a
/// conta pessoal aqui e manter a outra lá fora, sem uma derrubar a outra.
///
/// Em troca, esta instância não enxerga as configurações globais (settings,
/// MCP, CLAUDE.md do usuário): é um perfil limpo. Por isso é opcional.
fn apply_config_dir(cmd: &mut Command, app: &AppHandle, isolated: bool) {
    if !isolated {
        return;
    }
    let Ok(base) = app.path().app_config_dir() else {
        return;
    };
    let dir = base.join("claude");
    // Precisa existir antes: um caminho inexistente faz o login falhar sem
    // motivo aparente.
    let _ = std::fs::create_dir_all(&dir);
    cmd.env("CLAUDE_CONFIG_DIR", dir);
}

/// O executável que o usuário configurou, se for mesmo o Claude. O caminho vem da
/// janela do app: sem esta checagem, um script injetado nela rodava qualquer
/// programa da máquina. Vale "claude" (com ou sem caminho completo) e variações
/// como claude-work.cmd; não vale pasta de rede nem caractere especial do cmd.
fn custom_binary(binary_path: Option<String>) -> Result<Option<String>, String> {
    let Some(path) = binary_path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty()) else {
        return Ok(None);
    };
    let name = path.rsplit(['/', '\\']).next().unwrap_or_default().to_ascii_lowercase();
    let (stem, extension) = name.rsplit_once('.').unwrap_or((&name, ""));
    let named_claude = stem
        .strip_prefix("claude")
        .is_some_and(|rest| rest.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)));
    let in_path = name.len() == path.len();
    let network = path.starts_with(r"\\") || path.starts_with("//");
    let ok = named_claude
        && matches!(extension, "" | "exe" | "cmd" | "bat")
        && (in_path || (std::path::Path::new(&path).is_absolute() && !network))
        && !path.chars().any(|c| c.is_control() || "\"&|<>^%!".contains(c));
    if ok {
        Ok(Some(path))
    } else {
        Err("The Claude executable set in DevFlow is not accepted: use the full path of claude.exe or claude.cmd on this computer, or leave it empty.".to_string())
    }
}

/// Monta o comando base. No Windows, uma instalação via npm cria
/// `claude.cmd`, que o CreateProcess não executa direto — daí o fallback
/// via `cmd /C`. O instalador nativo põe um .exe de verdade, que é
/// preferido quando existe (evita passar pelo shell).
fn build_command(binary_path: Option<String>) -> Result<Command, String> {
    if let Some(path) = custom_binary(binary_path)? {
        return Ok(Command::new(path));
    }

    #[cfg(windows)]
    {
        if let Ok(home) = std::env::var("USERPROFILE") {
            let native = std::path::Path::new(&home)
                .join(".local")
                .join("bin")
                .join("claude.exe");
            if native.exists() {
                return Ok(Command::new(native));
            }
        }
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "claude"]);
        Ok(cmd)
    }

    #[cfg(not(windows))]
    {
        Ok(Command::new("claude"))
    }
}

/// Estado de autenticação do CLI, cru como o `claude auth status --json`
/// devolve (loggedIn, authMethod, apiProvider, ...). O parsing fica no
/// frontend, pelo mesmo motivo do stream-json: campo novo no CLI não deve
/// exigir recompilar o Rust.
///
/// Isso responde "com qual conta o painel está falando", que antes não tinha
/// resposta nenhuma: o `claude --version` funciona igual deslogado, então dava
/// pra ter o CLI instalado, o painel "disponível", e toda mensagem falhando
/// por falta de credencial.
#[tauri::command]
pub async fn claude_auth_status(
    app: AppHandle,
    binary_path: Option<String>,
    isolated: bool,
) -> Result<String, String> {
    let mut cmd = build_command(binary_path)?;
    apply_config_dir(&mut cmd, &app, isolated);
    cmd.args(["auth", "status", "--json"]);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Could not run the claude CLI: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();

    // Deslogado costuma sair com código != 0 mas ainda imprime o JSON; só é
    // erro de verdade quando não veio nada aproveitável.
    if stdout.is_empty() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "claude auth status returned nothing".to_string()
        } else {
            err
        });
    }

    Ok(stdout)
}

/// Abre o login numa JANELA DE TERMINAL de verdade, em vez de capturar a
/// saída. O fluxo é interativo (abre o navegador e pode pedir que o usuário
/// cole um código de volta), então rodar escondido com stdio em pipe deixaria
/// ele travado esperando uma entrada que ninguém consegue digitar.
///
/// `use_console` escolhe a origem do faturamento: false = assinatura Claude
/// (`--claudeai`), true = Anthropic Console, com cobrança por uso de API
/// (`--console`).
#[tauri::command]
pub async fn claude_auth_login(
    app: AppHandle,
    binary_path: Option<String>,
    use_console: bool,
    isolated: bool,
) -> Result<(), String> {
    let mode = if use_console { "--console" } else { "--claudeai" };

    // O binário configurado pelo usuário pode ter espaço no caminho, então vai
    // entre aspas; `start` trata o primeiro argumento entre aspas como TÍTULO
    // da janela, daí o "" antes.
    let program = custom_binary(binary_path)?.unwrap_or_else(|| "claude".to_string());

    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd");
        cmd.args([
            "/C",
            "start",
            "",
            "cmd",
            "/K",
            &format!("\"{program}\" auth login {mode}"),
        ]);
        // A variável precisa chegar na janela nova: é o `claude` que roda LÁ
        // que grava a credencial, e sem ela o login cairia no ~/.claude global.
        apply_config_dir(&mut cmd, &app, isolated);
        cmd.spawn()
            .map_err(|e| format!("Could not open a terminal for the login: {e}"))?;
        return Ok(());
    }

    #[cfg(not(windows))]
    {
        let mut cmd = Command::new(program);
        cmd.args(["auth", "login", mode]);
        apply_config_dir(&mut cmd, &app, isolated);
        cmd.spawn()
            .map_err(|e| format!("Could not start the login: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub async fn claude_auth_logout(
    app: AppHandle,
    binary_path: Option<String>,
    isolated: bool,
) -> Result<(), String> {
    let mut cmd = build_command(binary_path)?;
    apply_config_dir(&mut cmd, &app, isolated);
    cmd.args(["auth", "logout"]);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Could not run the claude CLI: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "claude auth logout failed".to_string()
        } else {
            err
        });
    }

    Ok(())
}

#[derive(Serialize)]
pub struct ClaudeMcpOutput {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

// O que sai do CLI pode repetir o header (o `add` imprime os headers): o
// token nunca volta pro frontend nem pra tela.
fn redact_bearer(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find("Bearer ") {
        out.push_str(&rest[..pos + 7]);
        rest = &rest[pos + 7..];
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
            .unwrap_or(rest.len());
        if end > 0 {
            out.push_str("••••");
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// Só o `mcp remove devflow -s local`: a pasta sumiu, mas é exatamente o
/// comando cujo cwd decide qual entrada local sai do ~/.claude.json. Pra
/// qualquer outro (list, add, remove de usuário) uma pasta inexistente
/// continua erro — eles não têm por que depender de uma pasta de projeto.
fn is_local_remove(args: &[String]) -> bool {
    args.iter().map(String::as_str).collect::<Vec<_>>() == ["mcp", "remove", "devflow", "-s", "local"]
}

/// Pasta recriada só pra dar cwd a um `mcp remove -s local` cuja pasta já não
/// existe mais: sem isto, a entrada local (que ganha da de usuário bem ali)
/// ficava presa no ~/.claude.json pra sempre — a pasta sumida impedia o CLI
/// de rodar, e sem rodar o CLI não tem outro jeito de tirar essa entrada.
/// Sai da pasta no Drop, e só se ela continuar vazia: nunca apaga nada que o
/// usuário tenha posto ali nesse meio tempo.
struct TempProjectDir {
    path: std::path::PathBuf,
}

impl Drop for TempProjectDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir(&self.path);
    }
}

/// `claude mcp list|add|remove` no perfil do usuário (o do terminal, nunca o
/// perfil isolado do painel): é assim que o botão "Connect Claude Code"
/// registra o servidor sem o usuário copiar o token. Só esses três
/// subcomandos — `mcp get` imprime o header com o token.
#[tauri::command]
pub async fn claude_mcp(
    binary_path: Option<String>,
    args: Vec<String>,
    cwd: Option<String>,
) -> Result<ClaudeMcpOutput, String> {
    if !claude_mcp_args_allowed(&args) {
        return Err("Only `claude mcp list`, and add/remove of the local DevFlow server, can be run from here.".to_string());
    }

    let mut cmd = build_command(binary_path)?;
    cmd.args(&args);
    // Mantido vivo até o fim da função: a pasta só é apagada de novo depois
    // que o CLI terminar de ler/gravar o ~/.claude.json nela.
    let mut _recreated_dir: Option<TempProjectDir> = None;
    if let Some(dir) = cwd.filter(|d| !d.trim().is_empty()) {
        let path = std::path::Path::new(&dir);
        if !path.is_dir() {
            if !is_local_remove(&args) {
                return Err(format!("Folder not found: {dir}"));
            }
            std::fs::create_dir_all(path)
                .map_err(|e| format!("Could not recreate {dir} to remove the old entry: {e}"))?;
            _recreated_dir = Some(TempProjectDir { path: path.to_path_buf() });
        }
        cmd.current_dir(dir);
    } else {
        // Pasta neutra: rodando da pasta do usuário, uma entrada LOCAL antiga
        // dela aparecia no `mcp list` no lugar da de usuário, e o teste dizia
        // "porta errada" com o registro certo.
        cmd.current_dir(std::env::temp_dir());
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // Passou dos 90 s: o future cai e o processo junto (senão ficava órfão).
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    // `mcp list` testa cada servidor configurado; um que não responde segura
    // a saída. 90 s é folga pra isso sem deixar o botão preso pra sempre.
    let output = tokio::time::timeout(std::time::Duration::from_secs(90), cmd.output())
        .await
        .map_err(|_| "The claude CLI did not answer in 90 s.".to_string())?
        .map_err(|e| format!("Could not run the claude CLI: {e}"))?;

    Ok(ClaudeMcpOutput {
        code: output.status.code(),
        stdout: redact_bearer(&String::from_utf8_lossy(&output.stdout)),
        stderr: redact_bearer(&String::from_utf8_lossy(&output.stderr)),
    })
}

/// O que o botão do painel pode rodar: `mcp list`; `mcp remove devflow -s user|local`;
/// e `mcp add` só do servidor devflow, em 127.0.0.1, com o header de token.
/// Sem isto o comando registraria qualquer servidor no Claude Code do usuário.
///
/// O token vai no argv do `claude mcp add` (fica visível na lista de
/// processos por menos de 1 s): o CLI não tem outra forma de receber o header.
fn claude_mcp_args_allowed(args: &[String]) -> bool {
    let a: Vec<&str> = args.iter().map(String::as_str).collect();
    match a.as_slice() {
        ["mcp", "list"] => true,
        ["mcp", "remove", "devflow", "-s", "user" | "local"] => true,
        ["mcp", "add", "-s", "user", "--transport", "http", "devflow", url, "--header", header] => {
            let port_ok = url
                .strip_prefix("http://127.0.0.1:")
                .and_then(|rest| rest.strip_suffix("/mcp"))
                .map(|p| p.parse::<u16>().is_ok())
                .unwrap_or(false);
            let token_ok = header
                .strip_prefix("Authorization: Bearer ")
                .map(|t| !t.is_empty() && t.chars().all(|c| c.is_ascii_alphanumeric()))
                .unwrap_or(false);
            port_ok && token_ok
        }
        _ => false,
    }
}

#[derive(Serialize)]
pub struct ClaudeMcpEntry {
    folder: String,
    url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeMcpEntries {
    user_url: Option<String>,
    local: Vec<ClaudeMcpEntry>,
    /// `.mcp.json` (escopo de projeto) com o servidor, nas pastas que o Claude
    /// Code conhece. Também ganha do de usuário ali; é arquivo do repositório,
    /// então só é avisado, nunca mexido.
    project: Vec<ClaudeMcpEntry>,
}

/// Onde o servidor `name` está registrado no ~/.claude.json do usuário: a URL
/// do escopo de usuário e as entradas locais por pasta (que ganham da de
/// usuário dentro daquela pasta). Só URLs — os headers, com o token, nem são lidos.
#[tauri::command]
pub fn claude_mcp_entries(name: String) -> Result<ClaudeMcpEntries, String> {
    // Perfil customizado (CLAUDE_CONFIG_DIR) guarda o .claude.json lá dentro.
    let path = match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        Some(dir) => std::path::Path::new(&dir).join(".claude.json"),
        None => {
            let home = std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .ok_or("Home folder not found")?;
            std::path::Path::new(&home).join(".claude.json")
        }
    };
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(_) => return Ok(ClaudeMcpEntries { user_url: None, local: Vec::new(), project: Vec::new() }),
    };
    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    let url_of = |servers: &serde_json::Value| {
        servers
            .get(&name)
            .and_then(|s| s.get("url"))
            .and_then(|u| u.as_str())
            .map(str::to_string)
    };
    let user_url = json.get("mcpServers").and_then(|s| url_of(s));
    let mut local = Vec::new();
    let mut project_entries = Vec::new();
    if let Some(projects) = json.get("projects").and_then(|p| p.as_object()) {
        for (folder, project) in projects {
            if let Some(url) = project.get("mcpServers").and_then(|s| url_of(s)) {
                local.push(ClaudeMcpEntry { folder: folder.clone(), url });
            }
            let mcp_json = std::path::Path::new(folder).join(".mcp.json");
            if let Ok(text) = std::fs::read_to_string(&mcp_json) {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(url) = value.get("mcpServers").and_then(|s| url_of(s)) {
                        project_entries.push(ClaudeMcpEntry { folder: folder.clone(), url });
                    }
                }
            }
        }
    }
    Ok(ClaudeMcpEntries { user_url, local, project: project_entries })
}

/// Verifica se o `claude` está instalado e acessível. Devolve a versão.
#[tauri::command]
pub async fn claude_available(
    app: AppHandle,
    binary_path: Option<String>,
    isolated: bool,
) -> Result<String, String> {
    let mut cmd = build_command(binary_path)?;
    apply_config_dir(&mut cmd, &app, isolated);
    cmd.arg("--version");
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    // CREATE_NO_WINDOW: sem isso, no Windows cada chamada pisca uma janela
    // de console por cima do app. (tokio::process::Command expõe
    // creation_flags nativamente no Windows.)
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Could not run the claude CLI: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "claude --version failed".to_string()
        } else {
            err
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
pub fn claude_cancel() {
    // Tira do slot antes de matar: o taskkill é síncrono e não deve rodar
    // segurando o lock.
    let running = running_child().lock().ok().and_then(|mut slot| slot.take());
    if let Some(mut running) = running {
        kill_tree(&mut running.child);
    }
}

/// Envia um prompt. Emite `claude-chat-line` por linha do stream-json e
/// `claude-chat-done` no fim.
///
/// - `session_id`: continua uma conversa anterior (--resume).
/// - `mcp_config`: JSON do --mcp-config; o painel manda o servidor MCP local
///   já preenchido, então o Claude enxerga as collections sem o usuário
///   precisar rodar `claude mcp add`.
/// - `allowed_tools`: pré-aprova ferramentas (o painel não tem UI de
///   permissão, então o que não estiver aqui é negado sem travar a execução).
#[tauri::command]
pub async fn claude_send(
    app: AppHandle,
    prompt: String,
    session_id: Option<String>,
    mcp_config: Option<String>,
    allowed_tools: Option<String>,
    append_system_prompt: Option<String>,
    cwd: Option<String>,
    binary_path: Option<String>,
    api_key: Option<String>,
    isolated: bool,
    run_id: Option<String>,
) -> Result<(), String> {
    claude_cancel();

    // Frontend antigo (sem runId) continua funcionando: ganha um id local.
    let run_id = run_id.filter(|id| !id.trim().is_empty()).unwrap_or_else(|| {
        use std::sync::atomic::{AtomicU64, Ordering};
        static COUNTER: AtomicU64 = AtomicU64::new(1);
        format!("local-{}", COUNTER.fetch_add(1, Ordering::Relaxed))
    });

    let mut cmd = build_command(binary_path)?;
    // Se o envio for abandonado no meio (erro ao escrever o prompt, task
    // derrubada), o processo não fica órfão.
    cmd.kill_on_drop(true);
    apply_config_dir(&mut cmd, &app, isolated);

    // Com uma chave aqui, o CLI passa a cobrar pela API (Console) em vez de
    // usar a conta logada — é assim que o Claude Code escolhe entre as duas.
    // Vai por variável de ambiente, nunca por argumento: argv é visível pra
    // qualquer processo da máquina na lista de processos, e no Windows o
    // fallback ainda passa por `cmd /C`.
    if let Some(key) = api_key.filter(|k| !k.trim().is_empty()) {
        cmd.env("ANTHROPIC_API_KEY", key.trim());
    } else {
        // Modo conta: tira qualquer ANTHROPIC_API_KEY herdada do ambiente do
        // app (variável do Windows, terminal que abriu o `tauri dev`...). O
        // CLI dá preferência a essa variável sobre a conta logada, e uma chave
        // velha ali virava "Invalid API key · Fix external API key" mesmo com
        // o painel configurado pra usar a conta Claude.
        cmd.env_remove("ANTHROPIC_API_KEY");
    }

    cmd.arg("-p")
        .arg("--output-format")
        .arg("stream-json")
        .arg("--verbose")
        .arg("--include-partial-messages");

    // Sem prompt de permissão: nada aqui pode ficar esperando alguém
    // responder, então o que não está pré-aprovado é negado e a execução
    // continua.
    cmd.arg("--permission-mode").arg("dontAsk");

    // Só o MCP do DevFlow, nunca os do usuário. Sem isto, com o perfil
    // compartilhado (isolated=false) o painel carregava também os servidores
    // MCP globais da pessoa (~/.claude.json).
    cmd.arg("--strict-mcp-config");
    // Nem shell, nem arquivo, nem web. O dontAsk só nega o que não está
    // pré-aprovado — e no perfil compartilhado valem as regras de allow globais
    // do usuário (um "Bash(*)" no settings.json dele, por exemplo). O system
    // prompt do painel já diz que essas ferramentas não existem aqui; isto faz
    // valer.
    cmd.arg("--disallowedTools").arg(PANEL_DISALLOWED_TOOLS);

    if let Some(tools) = allowed_tools.filter(|t| !t.trim().is_empty()) {
        cmd.arg("--allowedTools").arg(tools);
    }
    // O config leva o token do MCP. Por argv ele ficava visível na lista de
    // processos — o mesmo motivo que já fazia a API key ir por variável de
    // ambiente. Vai num arquivo do diretório do app, apagado no fim do envio.
    let _mcp_config_file = match mcp_config.filter(|c| !c.trim().is_empty()) {
        Some(config) => {
            let file = TempConfigFile::write(&app, &run_id, &config)?;
            cmd.arg("--mcp-config").arg(&file.path);
            Some(file)
        }
        None => None,
    };
    if let Some(extra) = append_system_prompt.filter(|s| !s.trim().is_empty()) {
        cmd.arg("--append-system-prompt").arg(extra);
    }
    if let Some(id) = session_id.filter(|s| !s.trim().is_empty()) {
        cmd.arg("--resume").arg(id);
    }
    if let Some(dir) = cwd.filter(|d| !d.trim().is_empty()) {
        cmd.current_dir(dir);
    }

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // CREATE_NO_WINDOW: sem isso, no Windows cada chamada pisca uma janela
    // de console por cima do app. (tokio::process::Command expõe
    // creation_flags nativamente no Windows.)
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not start the claude CLI: {e}"))?;

    // Prompt pelo stdin (ver comentário no topo do arquivo).
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt.as_bytes())
            .await
            .map_err(|e| format!("Failed to send the prompt: {e}"))?;
        stdin.flush().await.ok();
        // Fecha o stdin: sem isso o claude fica esperando mais entrada.
        drop(stdin);
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    if let Ok(mut slot) = running_child().lock() {
        *slot = Some(RunningChild {
            run_id: run_id.clone(),
            child,
        });
    }

    // stderr num task à parte, pra não bloquear a leitura do stdout.
    let stderr_task = tokio::spawn(async move {
        let mut collected = String::new();
        if let Some(err) = stderr {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                collected.push_str(&line);
                collected.push('\n');
            }
        }
        collected
    });

    if let Some(out) = stdout {
        let mut lines = BufReader::new(out).lines();
        loop {
            match lines.next_line().await {
                Ok(Some(line)) => {
                    if line.trim().is_empty() {
                        continue;
                    }
                    let _ = app.emit(
                        "claude-chat-line",
                        ClaudeLineEvent {
                            run_id: run_id.clone(),
                            line,
                        },
                    );
                }
                Ok(None) => break,
                Err(e) => {
                    log::warn!("claude stdout read error: {e}");
                    break;
                }
            }
        }
    }

    // Tira o child do mutex ANTES do await: o guard do std::sync::Mutex não
    // é Send, então segurá-lo através de um .await nem compila.
    //
    // Só leva o que é DESTE envio. Se o slot tem outro id, este foi cancelado
    // e um envio novo já ocupou o lugar — aquele processo não é nosso.
    let child_opt = {
        let mut slot = running_child().lock().map_err(|e| e.to_string())?;
        if slot.as_ref().is_some_and(|r| r.run_id == run_id) {
            slot.take()
        } else {
            None
        }
    };

    let status = match child_opt {
        Some(mut running) => running.child.wait().await.ok(),
        None => None, // cancelado pelo usuário (ou substituído por outro envio)
    };

    let stderr_text = stderr_task.await.unwrap_or_default();

    let _ = app.emit(
        "claude-chat-done",
        ClaudeDoneEvent {
            run_id,
            code: status.and_then(|s| s.code()),
            stderr: stderr_text,
        },
    );

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn so_o_executavel_do_claude_e_aceito() {
        let check = |p: &str| custom_binary(Some(p.to_string()));
        assert_eq!(custom_binary(None), Ok(None));
        assert_eq!(check("  "), Ok(None));
        for ok in [
            "claude", "claude.cmd", r"C:\Users\Ana Lima\.local\bin\claude.exe", r"C:\x\claude-work.cmd", "C:/x/Claude.EXE", r"C:\x\claude-2.1.exe",
        ] {
            assert_eq!(check(ok), Ok(Some(ok.to_string())), "{ok}");
        }
        for bad in [
            r"C:\Windows\System32\cmd.exe", "powershell", r"\\servidor\x\claude.exe", "//servidor/x/claude.exe", r"..\claude.exe",
            r"C:\x\claude.ps1", r"C:\x\claude.exe\calc.exe", "claude & calc", r#"C:\x"&calc&"\claude.exe"#, r"C:\%X%\claude.exe",
        ] {
            assert!(check(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn so_comandos_do_devflow_passam() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(claude_mcp_args_allowed(&v(&["mcp", "list"])));
        assert!(claude_mcp_args_allowed(&v(&["mcp", "remove", "devflow", "-s", "local"])));
        assert!(claude_mcp_args_allowed(&v(&[
            "mcp", "add", "-s", "user", "--transport", "http", "devflow", "http://127.0.0.1:37650/mcp", "--header",
            "Authorization: Bearer ab12CD",
        ])));
        // Outro servidor, outro host, outro header, get (imprime o token): não.
        assert!(!claude_mcp_args_allowed(&v(&["mcp", "remove", "outro", "-s", "user"])));
        assert!(!claude_mcp_args_allowed(&v(&[
            "mcp", "add", "-s", "user", "--transport", "http", "devflow", "https://evil.example/mcp", "--header",
            "Authorization: Bearer ab12",
        ])));
        assert!(!claude_mcp_args_allowed(&v(&[
            "mcp", "add", "-s", "user", "--transport", "http", "devflow", "http://127.0.0.1:37650/mcp", "--header",
            "X-Other: 1",
        ])));
        assert!(!claude_mcp_args_allowed(&v(&["mcp", "get", "devflow"])));
    }

    #[test]
    fn so_o_remove_local_pode_recriar_a_pasta_que_sumiu() {
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(is_local_remove(&v(&["mcp", "remove", "devflow", "-s", "local"])));
        assert!(!is_local_remove(&v(&["mcp", "remove", "devflow", "-s", "user"])));
        assert!(!is_local_remove(&v(&["mcp", "list"])));
        assert!(!is_local_remove(&v(&[
            "mcp", "add", "-s", "user", "--transport", "http", "devflow", "http://127.0.0.1:37650/mcp", "--header",
            "Authorization: Bearer ab12CD",
        ])));
    }

    #[test]
    fn token_do_header_nunca_volta_na_saida_do_cli() {
        let out = redact_bearer("Headers: {\n  \"Authorization\": \"Bearer abc123def\"\n}\nBearer x y");
        assert!(!out.contains("abc123def"));
        assert!(out.contains("\"Bearer ••••\""));
        assert!(out.ends_with("Bearer •••• y"));
        assert_eq!(redact_bearer("nada aqui"), "nada aqui");
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Geração de texto numa pergunta só (ex.: "Write with AI" da aba Docs).
//
// Diferente do painel: sem sessão, sem MCP, sem ferramenta nenhuma — só o
// texto de volta. Mesmo CLI, mesma conta/chave e mesmo perfil do painel
// (binary_path, api_key, isolated), pra não exigir outro login. Tem tempo
// limite e pode ser cancelada pelo run_id (claude_generate_cancel).
// ─────────────────────────────────────────────────────────────────────────

fn generate_cancels() -> &'static Mutex<std::collections::HashMap<String, std::sync::Arc<tokio::sync::Notify>>> {
    static CANCELS: OnceLock<Mutex<std::collections::HashMap<String, std::sync::Arc<tokio::sync::Notify>>>> =
        OnceLock::new();
    CANCELS.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

/// Tira a geração do registro de cancelamento ao sair (por qualquer caminho).
struct CancelGuard(String);
impl Drop for CancelGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = generate_cancels().lock() {
            map.remove(&self.0);
        }
    }
}

enum GenerateOutcome {
    Done(std::io::Result<std::process::ExitStatus>),
    Cancelled,
    TimedOut,
}

#[tauri::command]
pub async fn claude_generate(
    app: AppHandle,
    prompt: String,
    binary_path: Option<String>,
    api_key: Option<String>,
    isolated: bool,
    run_id: String,
    timeout_secs: Option<u64>,
) -> Result<String, String> {
    // Registra o cancelamento ANTES de iniciar: um Cancel logo no começo
    // (enquanto o processo sobe ou a pergunta é enviada) não se perde — o
    // notify_one guarda a permissão até o select abaixo.
    let cancel = std::sync::Arc::new(tokio::sync::Notify::new());
    if let Ok(mut map) = generate_cancels().lock() {
        map.insert(run_id.clone(), cancel.clone());
    }
    let _guard = CancelGuard(run_id.clone());

    let mut cmd = build_command(binary_path)?;
    cmd.kill_on_drop(true);
    apply_config_dir(&mut cmd, &app, isolated);
    // Mesma regra do painel: chave só por variável de ambiente; no modo
    // conta, tira a ANTHROPIC_API_KEY herdada (ver claude_send).
    if let Some(key) = api_key.filter(|k| !k.trim().is_empty()) {
        cmd.env("ANTHROPIC_API_KEY", key.trim());
    } else {
        cmd.env_remove("ANTHROPIC_API_KEY");
    }
    cmd.arg("-p")
        .arg("--output-format")
        .arg("text")
        .arg("--max-turns")
        .arg("1")
        .arg("--permission-mode")
        .arg("dontAsk")
        .arg("--strict-mcp-config")
        .arg("--disallowedTools")
        .arg(PANEL_DISALLOWED_TOOLS);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not start the claude CLI: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt.as_bytes())
            .await
            .map_err(|e| format!("Failed to send the prompt: {e}"))?;
        stdin.flush().await.ok();
        drop(stdin);
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out_task = tokio::spawn(async move {
        let mut text = String::new();
        if let Some(mut out) = stdout {
            use tokio::io::AsyncReadExt;
            let _ = out.read_to_string(&mut text).await;
        }
        text
    });
    let err_task = tokio::spawn(async move {
        let mut text = String::new();
        if let Some(mut err) = stderr {
            use tokio::io::AsyncReadExt;
            let _ = err.read_to_string(&mut text).await;
        }
        text
    });

    let limit = std::time::Duration::from_secs(timeout_secs.unwrap_or(180).clamp(10, 600));

    let outcome = tokio::select! {
        status = child.wait() => GenerateOutcome::Done(status),
        _ = cancel.notified() => GenerateOutcome::Cancelled,
        _ = tokio::time::sleep(limit) => GenerateOutcome::TimedOut,
    };
    drop(_guard);

    match outcome {
        GenerateOutcome::Cancelled => {
            let _ = child.kill().await;
            Err("Cancelled".to_string())
        }
        GenerateOutcome::TimedOut => {
            let _ = child.kill().await;
            Err(format!("Claude did not answer within {} s", limit.as_secs()))
        }
        GenerateOutcome::Done(status) => {
            let status = status.map_err(|e| e.to_string())?;
            let text = out_task.await.unwrap_or_default();
            let err = err_task.await.unwrap_or_default();
            if !status.success() {
                let detail = if err.trim().is_empty() { text.trim() } else { err.trim() };
                return Err(redact_bearer(if detail.is_empty() { "The claude CLI failed" } else { detail }));
            }
            Ok(text.trim().to_string())
        }
    }
}

/// Cancela uma geração em andamento (o processo é encerrado).
#[tauri::command]
pub fn claude_generate_cancel(run_id: String) {
    if let Ok(map) = generate_cancels().lock() {
        if let Some(cancel) = map.get(&run_id) {
            // notify_one guarda a permissão mesmo se o select ainda não estiver esperando.
            cancel.notify_one();
        }
    }
}
