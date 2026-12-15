// ─────────────────────────────────────────────────────────────────────────
// Azul EngAI ← DevFlow (MCP)
//
// O Azul EngAI guarda os servidores MCP do usuário no PRÓPRIO cadastro:
// `~\.azul-engai\data\settings\mcp_settings.json` (a camada da plataforma,
// com os servidores da empresa, fica em `settings\<ambiente>\` e não é
// nossa). É só dali que o agente dele recebe as ferramentas — o registro do
// Claude Code (`claude mcp add`) não vale lá. Antes o DevFlow gravava só o
// `.mcp.json` da pasta de instalação (`%LOCALAPPDATA%\Azul EngAI`), que o Azul
// EngAI atual não lê: o botão dizia "conectado" e o agente seguia sem
// `mcp__devflow__*`.
//
// O formato é o que o Azul EngAI valida (mcpSettingsSchema):
//   { "mcpServers": { "<nome>": { "transport": { "type": "streamableHttp",
//     "url": "...", "headers": { ... } } } } }
// e a validação é do arquivo INTEIRO: uma entrada que não é objeto (ex. um
// cadastro pela metade que virou "URL": "http://…" e "Header": "Bearer …")
// invalida todos os servidores do usuário. Por isso essas entradas saem.
//
// Aqui o DevFlow lê só a URL registrada (status) e grava a entrada `devflow`
// com a porta e o token atuais (connect), sem mexer nos outros servidores.
// O `.mcp.json` da pasta de instalação continua sendo gravado, pra versões
// antigas do Azul EngAI. Os caminhos são fixos — o frontend não escolhe.
// ─────────────────────────────────────────────────────────────────────────

use serde::Serialize;
use std::path::{Path, PathBuf};

const SERVER_NAME: &str = "devflow";

/// Pasta de instalação (onde fica o `.mcp.json` antigo).
fn install_dir() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    Some(PathBuf::from(local).join("Azul EngAI"))
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// O cadastro MCP do usuário no Azul EngAI — a mesma ordem de resolução dele:
/// ENGAI_MCP_SETTINGS_PATH, senão ENGAI_DATA_DIR\settings, senão
/// ENGAI_DIR\data\settings, senão ~\.azul-engai\data\settings.
fn hub_settings_path() -> Option<PathBuf> {
    if let Some(path) = env_path("ENGAI_MCP_SETTINGS_PATH") {
        return Some(path);
    }
    let data_dir = env_path("ENGAI_DATA_DIR").or_else(|| {
        let engai_dir = env_path("ENGAI_DIR").or_else(|| {
            let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
            Some(PathBuf::from(home).join(".azul-engai"))
        })?;
        Some(engai_dir.join("data"))
    })?;
    Some(data_dir.join("settings").join("mcp_settings.json"))
}

/// Instalado: a pasta de dados dele existe (o cadastro mora ali) ou o
/// executável está na pasta de instalação.
fn installed(hub: Option<&Path>, install: Option<&Path>) -> bool {
    // settings\mcp_settings.json → settings → data: a pasta de dados existir basta.
    let data_dir_exists = hub.and_then(|p| p.parent()).and_then(|p| p.parent()).is_some_and(|d| d.is_dir());
    let exe_exists = install.is_some_and(|d| d.join("azul-engai-desktop.exe").is_file());
    data_dir_exists || exe_exists
}

fn read_json(path: &Path) -> Option<serde_json::Value> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

/// O cadastro atual, pra gravar por cima. `None` = não existe ou está vazio.
/// Com JSON inválido, erro: tratá-lo como vazio apagava os outros servidores.
fn read_for_update(path: &Path) -> Result<Option<serde_json::Value>, String> {
    match std::fs::read_to_string(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
        Ok(text) if text.trim_start_matches('\u{feff}').trim().is_empty() => Ok(None),
        Ok(_) => read_json(path).map(Some).ok_or_else(|| {
            format!("{} is not valid JSON. Nothing was changed: fix the file (or delete it) and connect again.", path.display())
        }),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AzulEngaiStatus {
    installed: bool,
    folder: Option<String>,
    /// URL do `devflow` no cadastro do Azul EngAI (sem headers), se houver.
    mcp_url: Option<String>,
    /// Entradas que não são servidor (ex. "URL", "Header") e invalidam o
    /// cadastro inteiro — o Connect as tira.
    invalid_entries: Vec<String>,
}

/// URL do devflow no cadastro: no formato atual (transport.url) ou no antigo (url).
fn devflow_url(config: &serde_json::Value) -> Option<String> {
    let entry = config.get("mcpServers")?.get(SERVER_NAME)?;
    entry
        .get("transport")
        .and_then(|t| t.get("url"))
        .or_else(|| entry.get("url"))
        .and_then(|u| u.as_str())
        .map(str::to_string)
}

/// Nomes das entradas de `mcpServers` que não são objeto.
fn invalid_entries(config: &serde_json::Value) -> Vec<String> {
    config
        .get("mcpServers")
        .and_then(|s| s.as_object())
        .map(|servers| servers.iter().filter(|(_, v)| !v.is_object()).map(|(k, _)| k.clone()).collect())
        .unwrap_or_default()
}

#[tauri::command]
pub fn azul_engai_status() -> AzulEngaiStatus {
    let hub = hub_settings_path();
    let install = install_dir();
    if !installed(hub.as_deref(), install.as_deref()) {
        return AzulEngaiStatus { installed: false, folder: None, mcp_url: None, invalid_entries: vec![] };
    }
    let config = hub.as_deref().and_then(read_json);
    AzulEngaiStatus {
        installed: true,
        folder: hub.as_ref().and_then(|p| p.parent()).map(|p| p.display().to_string()),
        mcp_url: config.as_ref().and_then(devflow_url),
        invalid_entries: config.as_ref().map(invalid_entries).unwrap_or_default(),
    }
}

fn url_of(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp")
}

fn headers_of(token: &str) -> serde_json::Value {
    // X-DevFlow-Client: o painel mostra "Azul EngAI" na lista de conexões.
    serde_json::json!({
        "Authorization": format!("Bearer {token}"),
        "X-DevFlow-Client": "azul-engai",
    })
}

/// A entrada `devflow` do cadastro do Azul EngAI.
fn hub_entry(port: u16, token: &str) -> serde_json::Value {
    serde_json::json!({
        "transport": {
            "type": "streamableHttp",
            "url": url_of(port),
            "headers": headers_of(token),
        },
    })
}

/// A entrada `devflow` do `.mcp.json` antigo (formato do Claude Code).
fn legacy_entry(port: u16, token: &str) -> serde_json::Value {
    serde_json::json!({ "type": "http", "url": url_of(port), "headers": headers_of(token) })
}

/// O arquivo com a entrada devflow trocada; os outros servidores e chaves
/// ficam. Com `drop_invalid`, sai o que não é objeto em `mcpServers`.
fn merged_config(existing: Option<serde_json::Value>, entry: serde_json::Value, drop_invalid: bool) -> serde_json::Value {
    let mut config = existing.filter(|v| v.is_object()).unwrap_or_else(|| serde_json::json!({}));
    let root = config.as_object_mut().expect("objeto");
    let servers = root.entry("mcpServers").or_insert_with(|| serde_json::json!({}));
    if !servers.is_object() {
        *servers = serde_json::json!({});
    }
    let servers = servers.as_object_mut().expect("objeto");
    if drop_invalid {
        servers.retain(|_, v| v.is_object());
    }
    servers.insert(SERVER_NAME.to_string(), entry);
    config
}

/// Grava num temporário e troca: um arquivo pela metade deixaria o agente sem
/// nenhum servidor.
fn write_atomic(path: &Path, config: &serde_json::Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(config).map_err(|e| e.to_string())? + "\n";
    let tmp = path.with_extension("json.devflow-tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("Could not write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Could not replace {}: {e}", path.display()))
}

#[tauri::command]
pub fn azul_engai_connect(port: u16, token: String) -> Result<String, String> {
    if port == 0 || token.is_empty() || !token.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Invalid port or token.".to_string());
    }
    // O Azul EngAI recebe um token só dele, não o principal.
    let token = crate::mcp_server::azul_token(&token);
    let hub = hub_settings_path().ok_or("Could not find the user folder (USERPROFILE).")?;
    let install = install_dir();
    if !installed(Some(&hub), install.as_deref()) {
        return Err("Azul EngAI is not installed for this user.".to_string());
    }

    // O que o Azul EngAI atual lê.
    let config = merged_config(read_for_update(&hub)?, hub_entry(port, &token), true);
    write_atomic(&hub, &config)?;

    // O `.mcp.json` antigo, pra versões que ainda o leem. Sem a pasta de
    // instalação, ou sem permissão nela, fica só o cadastro novo.
    if let Some(dir) = install.filter(|d| d.join("azul-engai-desktop.exe").is_file()) {
        let path = dir.join(".mcp.json");
        if let Ok(existing) = read_for_update(&path) {
            let _ = write_atomic(&path, &merged_config(existing, legacy_entry(port, &token), false));
        }
    }

    Ok(hub.display().to_string())
}

/// Tira a entrada `devflow` do arquivo; o resto fica como está. Sem o arquivo
/// ou sem a entrada, não grava nada.
fn remove_entry(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Ok(());
    }
    let mut config = read_json(path).ok_or_else(|| format!("Could not read {}", path.display()))?;
    let removed = config
        .get_mut("mcpServers")
        .and_then(|s| s.as_object_mut())
        .and_then(|servers| servers.remove(SERVER_NAME));
    if removed.is_none() {
        return Ok(());
    }
    write_atomic(path, &config)
}

/// O contrário do connect: o Azul EngAI deixa de ter o DevFlow.
#[tauri::command]
pub fn azul_engai_disconnect() -> Result<(), String> {
    let hub = hub_settings_path().ok_or("Could not find the user folder (USERPROFILE).")?;
    remove_entry(&hub)?;
    if let Some(dir) = install_dir() {
        remove_entry(&dir.join(".mcp.json"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desconectar_tira_so_o_devflow() {
        let path = std::env::temp_dir().join(format!("devflow-azul-{}.json", std::process::id()));
        let existing = serde_json::json!({ "mcpServers": { "outro": { "command": "x" } }, "extra": 1 });
        let merged = merged_config(Some(existing.clone()), hub_entry(37650, "t"), true);
        write_atomic(&path, &merged).unwrap();
        remove_entry(&path).unwrap();
        assert_eq!(read_json(&path), Some(existing));
        // Arquivo ilegível: erro, e ele fica intacto.
        std::fs::write(&path, "{ pela metade").unwrap();
        assert!(remove_entry(&path).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ pela metade");
        std::fs::remove_file(&path).unwrap();
        assert!(remove_entry(&path).is_ok());
    }

    #[test]
    fn cadastro_invalido_nao_e_tratado_como_vazio() {
        let path = std::env::temp_dir().join(format!("devflow-azul-invalido-{}.json", std::process::id()));
        assert_eq!(read_for_update(&path), Ok(None));
        std::fs::write(&path, "\u{feff} \n").unwrap();
        assert_eq!(read_for_update(&path), Ok(None));
        std::fs::write(&path, "{ \"mcpServers\": { \"outro\": {} }, }").unwrap();
        assert!(read_for_update(&path).is_err());
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn grava_no_formato_do_cadastro_do_azul_engai() {
        let merged = merged_config(None, hub_entry(37650, "t0k"), true);
        let entry = &merged["mcpServers"]["devflow"];
        assert_eq!(entry["transport"]["type"], "streamableHttp");
        assert_eq!(entry["transport"]["url"], "http://127.0.0.1:37650/mcp");
        assert_eq!(entry["transport"]["headers"]["Authorization"], "Bearer t0k");
        assert_eq!(entry["transport"]["headers"]["X-DevFlow-Client"], "azul-engai");
        assert_eq!(devflow_url(&merged).as_deref(), Some("http://127.0.0.1:37650/mcp"));
    }

    #[test]
    fn tira_as_entradas_que_invalidam_o_cadastro_e_mantem_os_outros_servidores() {
        // Um cadastro pela metade: "URL" e "Header" viraram nomes de servidor.
        let existing = serde_json::json!({
            "mcpServers": {
                "URL": "http://127.0.0.1:37650/mcp",
                "Header": "Bearer x",
                "outro": { "transport": { "type": "streamableHttp", "url": "https://x/mcp" } }
            },
            "extra": 1
        });
        assert_eq!(invalid_entries(&existing), vec!["Header".to_string(), "URL".to_string()]);
        let merged = merged_config(Some(existing), hub_entry(37650, "novo"), true);
        let servers = merged["mcpServers"].as_object().unwrap();
        assert!(!servers.contains_key("URL") && !servers.contains_key("Header"));
        assert_eq!(merged["mcpServers"]["outro"]["transport"]["url"], "https://x/mcp");
        assert_eq!(merged["mcpServers"]["devflow"]["transport"]["headers"]["Authorization"], "Bearer novo");
        assert_eq!(merged["extra"], 1);
        assert!(invalid_entries(&merged).is_empty());
    }

    #[test]
    fn troca_o_devflow_antigo_pelo_atual() {
        let existing = serde_json::json!({
            "mcpServers": { "devflow": { "type": "http", "url": "http://127.0.0.1:49673/mcp" } }
        });
        assert_eq!(devflow_url(&existing).as_deref(), Some("http://127.0.0.1:49673/mcp"));
        let merged = merged_config(Some(existing), hub_entry(37650, "t"), true);
        assert_eq!(devflow_url(&merged).as_deref(), Some("http://127.0.0.1:37650/mcp"));
    }

    #[test]
    fn mcp_json_antigo_mantem_o_formato_do_claude_code() {
        let existing = serde_json::json!({ "mcpServers": { "outro": { "command": "x" } } });
        let merged = merged_config(Some(existing), legacy_entry(37650, "t"), false);
        assert_eq!(merged["mcpServers"]["devflow"]["type"], "http");
        assert_eq!(merged["mcpServers"]["devflow"]["url"], "http://127.0.0.1:37650/mcp");
        assert_eq!(merged["mcpServers"]["outro"]["command"], "x");
        let merged = merged_config(Some(serde_json::json!({ "mcpServers": [] })), legacy_entry(37650, "t"), false);
        assert_eq!(merged["mcpServers"]["devflow"]["url"], "http://127.0.0.1:37650/mcp");
    }
}
