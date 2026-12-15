// ─────────────────────────────────────────────────────────────────────────
// Os dados locais do DevFlow, cifrados no disco.
//
// Environments (tokens, senhas), collections e o histórico do Runner ficavam
// em JSON puro em AppData: qualquer programa — ou agente de IA — que abrisse
// o arquivo lia tudo. Agora cada arquivo é AES-256-GCM, com a chave no
// Gerenciador de Credenciais do Windows. Não barra um programa feito pra
// buscar essa chave com o usuário logado; acaba com a leitura do arquivo.
//
// O tauri-plugin-store IGNORA o erro de leitura: começa vazio e grava por cima
// ao fechar. Por isso tudo aqui é conferido ANTES de ele abrir um arquivo, e
// na dúvida o app não abre (os dados ficam como estão):
//
//   • NOMES NOVOS (settings.devflow, não settings.json): uma versão antiga do
//     app não conseguiria ler o arquivo cifrado e o apagaria. Com outro nome,
//     ela não o vê. TODOS os arquivos mudam juntos: se só as collections
//     mudassem, a versão antiga veria "nada aqui" com o registro do último
//     sync presente — e proporia apagar tudo do GitHub.
//   • A troca cifra numa cópia, relê e compara; só então vale. Os originais
//     vão pra uma pasta de backup, apagada depois de BACKUP_DAYS.
//   • A cada abertura, o arquivo bom vira também ".last". Um arquivo estragado
//     (gravação interrompida) volta dessa cópia, e o estragado é guardado.
// ─────────────────────────────────────────────────────────────────────────

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::Value;

/// Todo arquivo do store (sem extensão). Um novo entra aqui também: é o que o
/// protege com a cópia ".last".
const STORES: [&str; 11] = [
    "settings",
    "environments",
    "workspaces",
    "open-tabs",
    "active-environment",
    "tab-sessions",
    "runner-history",
    "sync-base",
    "sync-remote-versions",
    "conflict-history",
    "local-history",
];
const EXT: &str = "devflow";
const MAGIC: &[u8] = b"DEVFLOW1";
const MARKER: &str = "storage-format.txt";
const BACKUP_DIR: &str = "backup-before-encryption";
const BACKUP_DAYS: u64 = 7;
const KEY_ENTRY: &str = "devflow_storage_key";

type BoxError = Box<dyn std::error::Error + Send + Sync>;

// ── Cifra ──

pub struct Key(LessSafeKey);

impl Key {
    fn new(bytes: &[u8]) -> Option<Key> {
        UnboundKey::new(&AES_256_GCM, bytes).ok().map(|k| Key(LessSafeKey::new(k)))
    }
}

/// Sem chave (o Gerenciador de Credenciais não funciona nesta máquina), o
/// conteúdo fica em JSON puro — como era — e é cifrado quando houver uma.
fn encode(key: Option<&Key>, plain: &[u8]) -> Result<Vec<u8>, BoxError> {
    let Some(key) = key else { return Ok(plain.to_vec()) };
    let mut nonce = [0u8; NONCE_LEN];
    SystemRandom::new().fill(&mut nonce).map_err(|_| "no random source")?;
    let mut body = plain.to_vec();
    key.0
        .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(MAGIC), &mut body)
        .map_err(|_| "could not encrypt")?;
    Ok([MAGIC, &nonce, &body].concat())
}

fn is_encrypted(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

fn decode(key: Option<&Key>, bytes: &[u8]) -> Result<Vec<u8>, BoxError> {
    if !is_encrypted(bytes) {
        return Ok(bytes.to_vec());
    }
    let key = key.ok_or("encrypted, and there is no key")?;
    let rest = &bytes[MAGIC.len()..];
    if rest.len() < NONCE_LEN {
        return Err("file cut short".into());
    }
    let (nonce, body) = rest.split_at(NONCE_LEN);
    let mut body = body.to_vec();
    let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| "bad nonce")?;
    let len = key.0.open_in_place(nonce, Aad::from(MAGIC), &mut body).map_err(|_| "wrong key or damaged file")?.len();
    body.truncate(len);
    Ok(body)
}

fn read_store(key: Option<&Key>, path: &Path) -> Result<HashMap<String, Value>, BoxError> {
    Ok(serde_json::from_slice(&decode(key, &fs::read(path)?)?)?)
}

// ── O que o tauri-plugin-store chama ──

static KEY: OnceLock<Option<Key>> = OnceLock::new();

fn current_key() -> Option<&'static Key> {
    KEY.get().and_then(|k| k.as_ref())
}

pub fn serialize(cache: &HashMap<String, Value>) -> Result<Vec<u8>, BoxError> {
    encode(current_key(), &serde_json::to_vec(cache)?)
}

pub fn deserialize(bytes: &[u8]) -> Result<HashMap<String, Value>, BoxError> {
    Ok(serde_json::from_slice(&decode(current_key(), bytes)?)?)
}

// ── Arquivos ──

fn data(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.{EXT}"))
}
fn last(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.{EXT}.last"))
}
fn staged(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.{EXT}.new"))
}
fn legacy(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.json"))
}

fn failed(what: &str, path: &Path, e: impl std::fmt::Display) -> String {
    format!("{what} {}: {e}", path.display())
}

/// Grava ao lado, força pro disco e troca: nunca deixa `path` pela metade.
fn write_whole(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    let write = || -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)
    };
    write().map_err(|e| {
        let _ = fs::remove_file(&tmp);
        failed("Could not write", path, e)
    })
}

/// Deixa a pasta pronta pro store abrir. `Err` = o app não pode abrir; nenhum
/// dado foi perdido.
fn prepare(dir: &Path, key: Option<&Key>, now: u64) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| failed("Could not create", dir, e))?;
    let marker = dir.join(MARKER);
    let mut state = fs::read_to_string(&marker).unwrap_or_default();

    if state.trim().is_empty() {
        // Sem a marca mas com dado novo na pasta (alguém apagou a marca): não
        // é a primeira vez. Migrar de novo poria um .json velho por cima.
        if STORES.iter().any(|n| data(dir, n).exists()) {
            state = format!("done {now}");
        } else {
            stage_legacy(dir, key)?;
            state = "moving".into();
        }
        write_whole(&marker, state.as_bytes())?;
    }

    // As cópias já foram conferidas. Interrompido aqui, a próxima abertura continua.
    if state.trim() == "moving" {
        let backup = dir.join(BACKUP_DIR);
        for name in STORES {
            let new = staged(dir, name);
            if new.exists() {
                fs::rename(&new, data(dir, name)).map_err(|e| failed("Could not rename", &new, e))?;
            }
        }
        for name in STORES {
            let (old, kept) = (legacy(dir, name), backup.join(format!("{name}.json")));
            if old.exists() && !kept.exists() {
                fs::create_dir_all(&backup).map_err(|e| failed("Could not create", &backup, e))?;
                fs::rename(&old, &kept).map_err(|e| failed("Could not move", &old, e))?;
            }
        }
        state = format!("done {now}");
        write_whole(&marker, state.as_bytes())?;
    }

    for name in STORES {
        check_store(dir, name, key, now)?;
    }

    let since = state.trim().strip_prefix("done ").and_then(|s| s.parse::<u64>().ok()).unwrap_or(now);
    if now.saturating_sub(since) > BACKUP_DAYS * 86_400 {
        let _ = fs::remove_dir_all(dir.join(BACKUP_DIR));
    }
    Ok(())
}

/// Cópia de cada .json antigo, relida e comparada. Os originais não são tocados.
fn stage_legacy(dir: &Path, key: Option<&Key>) -> Result<(), String> {
    for name in STORES {
        let old = legacy(dir, name);
        if !old.exists() {
            continue;
        }
        let bytes = fs::read(&old).map_err(|e| failed("Could not read", &old, e))?;
        // Já estava estragado (o app o leria como vazio): fica só no backup.
        if serde_json::from_slice::<HashMap<String, Value>>(&bytes).is_err() {
            continue;
        }
        let new = staged(dir, name);
        write_whole(&new, &encode(key, &bytes).map_err(|e| failed("Could not encrypt", &old, e))?)?;
        let back = fs::read(&new).map_err(|e| e.to_string()).and_then(|b| decode(key, &b).map_err(|e| e.to_string()));
        if back.as_ref() != Ok(&bytes) {
            return Err(format!("The encrypted copy of {} did not match the original.", old.display()));
        }
    }
    Ok(())
}

/// O arquivo abre? Guarda a cópia ".last". Não abre? Volta da cópia. Sem
/// nenhum dos dois, para: deixar o store abrir apagaria o que está lá.
fn check_store(dir: &Path, name: &str, key: Option<&Key>, now: u64) -> Result<(), String> {
    let (path, copy) = (data(dir, name), last(dir, name));
    let problem = if path.exists() {
        match read_store(key, &path) {
            Ok(_) => {
                let bytes = fs::read(&path).map_err(|e| failed("Could not read", &path, e))?;
                if fs::read(&copy).ok().as_ref() != Some(&bytes) {
                    // A cópia é só uma rede: sem espaço pra ela, o app abre igual.
                    let _ = write_whole(&copy, &bytes);
                }
                return Ok(());
            }
            Err(e) => e.to_string(),
        }
    } else if copy.exists() {
        "missing".to_string()
    } else {
        return Ok(());
    };

    if read_store(key, &copy).is_err() {
        return Err(failed("Could not open", &path, problem));
    }
    if path.exists() {
        let aside = dir.join(format!("{name}.{EXT}.unreadable-{now}"));
        fs::rename(&path, &aside).map_err(|e| failed("Could not move", &path, e))?;
    }
    let bytes = fs::read(&copy).map_err(|e| failed("Could not read", &copy, e))?;
    write_whole(&path, &bytes)
}

fn any_encrypted(dir: &Path) -> bool {
    STORES.iter().flat_map(|n| [data(dir, n), last(dir, n), staged(dir, n)]).any(|path| {
        use std::io::Read;
        let mut head = [0u8; MAGIC.len()];
        fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)).is_ok() && is_encrypted(&head)
    })
}

/// A chave guardada, ou uma nova na primeira vez. `Ok(None)` = sem lugar seguro
/// pra guardar uma chave. Com arquivo já cifrado, nunca cria outra.
fn load_key(
    encrypted: bool,
    get: impl Fn() -> Result<Option<String>, String>,
    set: impl Fn(&str) -> Result<(), String>,
) -> Result<Option<Key>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let parse = |text: &str| STANDARD.decode(text.trim()).ok().and_then(|b| Key::new(&b));
    match get() {
        Ok(Some(text)) => match parse(&text) {
            Some(key) => return Ok(Some(key)),
            None if encrypted => return Err("The key in Windows Credential Manager is not valid.".into()),
            None => {}
        },
        Ok(None) if encrypted => return Err("The key is no longer in Windows Credential Manager.".into()),
        Err(e) if encrypted => return Err(format!("Windows Credential Manager did not answer: {e}")),
        Err(_) => return Ok(None),
        Ok(None) => {}
    }
    let mut bytes = [0u8; 32];
    SystemRandom::new().fill(&mut bytes).map_err(|_| "No random source.".to_string())?;
    let text = STANDARD.encode(bytes);
    // Só vale se ela volta igual: cifrar com uma chave que não ficou guardada perderia tudo.
    if set(&text).is_err() || get().ok().flatten().as_deref() != Some(text.as_str()) {
        return Ok(None);
    }
    Ok(Key::new(&bytes))
}

// ── No app ──

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn start(dir: &Path) -> Result<(), String> {
    let key = load_key(
        any_encrypted(dir),
        || crate::secure_storage::get_secret(KEY_ENTRY.into()),
        |value| crate::secure_storage::save_secret(KEY_ENTRY.into(), value.into()),
    )?;
    prepare(dir, key.as_ref(), now_secs())?;
    let _ = KEY.set(key);
    Ok(())
}

/// Registrar logo depois do single-instance: roda com a certeza de que não há
/// outro DevFlow aberto, e antes de existir janela (nenhum store foi aberto).
pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use tauri::Manager;
    tauri::plugin::Builder::new("devflow-storage")
        .setup(|app, _| {
            let dir = app.path().app_data_dir()?;
            if let Err(reason) = start(&dir) {
                let text = format!(
                    "O DevFlow não conseguiu abrir os dados salvos neste computador e parou para não apagá-los.\n\n{reason}\n\nPasta: {}\n\nNada foi apagado. Tente abrir de novo; se continuar, guarde uma cópia dessa pasta antes de mexer nela.",
                    dir.display()
                );
                eprintln!("{text}");
                #[cfg(windows)]
                rfd::MessageDialog::new().set_level(rfd::MessageLevel::Error).set_title("DevFlow").set_description(text).show();
                std::process::exit(1);
            }
            Ok(())
        })
        .build()
}

/// "Reset everything": as cópias também têm os dados.
#[tauri::command]
pub fn delete_storage_copies(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    remove_copies(&app.path().app_data_dir().map_err(|e| e.to_string())?)
}

fn remove_copies(dir: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(dir.join(BACKUP_DIR));
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = STORES.iter().any(|n| {
            name.strip_prefix(&format!("{n}.{EXT}.")).is_some_and(|rest| rest == "last" || rest.starts_with("unreadable-"))
        });
        if ours {
            fs::remove_file(entry.path()).map_err(|e| failed("Could not delete", &entry.path(), e))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const DAY: u64 = 86_400;

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let path = std::env::temp_dir().join(format!("devflow-storage-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Dir(path)
        }
        fn write(&self, name: &str, text: &str) {
            fs::write(self.0.join(name), text).unwrap();
        }
        fn store(&self, key: &Key, name: &str) -> HashMap<String, Value> {
            read_store(Some(key), &data(&self.0, name)).unwrap()
        }
        fn save(&self, key: &Key, name: &str, json: &str) {
            fs::write(data(&self.0, name), encode(Some(key), json.as_bytes()).unwrap()).unwrap();
        }
        fn text(&self, name: &str) -> String {
            fs::read_to_string(self.0.join(name)).unwrap()
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn key(n: u8) -> Key {
        Key::new(&[n; 32]).unwrap()
    }

    /// Ensaio numa CÓPIA dos dados de alguém: cargo test ensaio -- --ignored --nocapture,
    /// com DEVFLOW_STORAGE_COPY = a pasta. Mostra só tamanhos e tempos.
    #[test]
    #[ignore]
    fn ensaio() {
        let dir = PathBuf::from(std::env::var("DEVFLOW_STORAGE_COPY").unwrap());
        assert!(!dir.to_string_lossy().contains("com.DevFlow.dev"), "só numa cópia");
        let k = key(7);
        let before: Vec<_> = STORES.iter().filter_map(|n| read_store(None, &legacy(&dir, n)).ok().map(|s| (*n, s))).collect();
        let t = std::time::Instant::now();
        prepare(&dir, Some(&k), DAY).unwrap();
        let first = t.elapsed();
        for (name, old) in &before {
            assert!(read_store(Some(&k), &data(&dir, name)).unwrap() == *old, "{name} mudou");
            println!("{name}: igual, {} KB", fs::metadata(data(&dir, name)).unwrap().len() / 1024);
        }
        let t = std::time::Instant::now();
        prepare(&dir, Some(&k), DAY).unwrap();
        println!("{} arquivos; troca {first:?}; abertura normal {:?}", before.len(), t.elapsed());
    }

    #[test]
    fn cifra_e_volta_igual_e_acusa_estrago() {
        let k = key(1);
        let sealed = encode(Some(&k), b"{\"token\":\"FAKE\"}").unwrap();
        assert!(!sealed.windows(4).any(|w| w == b"FAKE"));
        assert_eq!(decode(Some(&k), &sealed).unwrap(), b"{\"token\":\"FAKE\"}");
        assert!(decode(Some(&key(2)), &sealed).is_err());
        assert!(decode(None, &sealed).is_err());
        assert!(decode(Some(&k), &sealed[..sealed.len() - 1]).is_err());
        assert!(decode(Some(&k), MAGIC).is_err());
        assert_ne!(sealed, encode(Some(&k), b"{\"token\":\"FAKE\"}").unwrap());
    }

    #[test]
    fn migra_tudo_e_guarda_os_originais() {
        let (d, k) = (Dir::new("migra"), key(1));
        d.write("settings.json", "{\n  \"a\": \"ção\"\n}");
        d.write("sync-base.json", "{\"b\":1}");
        d.write("outro.json", "{}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!(d.store(&k, "settings")["a"], "ção");
        assert_eq!(d.store(&k, "sync-base")["b"], 1);
        // Nenhum .json nosso sobra: uma versão antiga não vê metade dos dados.
        assert!(STORES.iter().all(|n| !legacy(&d.0, n).exists()));
        assert_eq!(d.text("backup-before-encryption/settings.json"), "{\n  \"a\": \"ção\"\n}");
        assert!(d.0.join("outro.json").exists());
    }

    #[test]
    fn json_de_uma_versao_antiga_aberta_depois_nao_entra_por_cima() {
        let (d, k) = (Dir::new("antiga"), key(1));
        d.write("settings.json", "{\"a\":1}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        d.write("settings.json", "{}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!(d.store(&k, "settings")["a"], 1);
        assert_eq!(d.text("backup-before-encryption/settings.json"), "{\"a\":1}");
        // Nem com a marca apagada.
        fs::remove_file(d.0.join(MARKER)).unwrap();
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!(d.store(&k, "settings")["a"], 1);
    }

    #[test]
    fn interrompida_em_qualquer_ponto_continua_na_proxima_abertura() {
        // Antes da marca: cópias prontas, originais intactos.
        let (d, k) = (Dir::new("queda1"), key(1));
        d.write("settings.json", "{\"a\":1}");
        d.write("workspaces.json", "{\"w\":1}");
        stage_legacy(&d.0, Some(&k)).unwrap();
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!((d.store(&k, "settings")["a"].clone(), d.store(&k, "workspaces")["w"].clone()), (1.into(), 1.into()));

        // Depois da marca, com um arquivo já trocado e outro não.
        let d = Dir::new("queda2");
        d.write("settings.json", "{\"a\":1}");
        d.write("workspaces.json", "{\"w\":1}");
        stage_legacy(&d.0, Some(&k)).unwrap();
        d.write(MARKER, "moving");
        fs::rename(staged(&d.0, "settings"), data(&d.0, "settings")).unwrap();
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!((d.store(&k, "settings")["a"].clone(), d.store(&k, "workspaces")["w"].clone()), (1.into(), 1.into()));
        assert!(!legacy(&d.0, "workspaces").exists());
    }

    #[test]
    fn arquivo_estragado_volta_da_ultima_copia_e_o_estragado_fica() {
        let (d, k) = (Dir::new("estragado"), key(1));
        d.save(&k, "settings", "{\"a\":1}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        let full = fs::read(data(&d.0, "settings")).unwrap();
        for broken in [&full[..10], &[][..]] {
            fs::write(data(&d.0, "settings"), broken).unwrap();
            prepare(&d.0, Some(&k), 42).unwrap();
            assert_eq!(d.store(&k, "settings")["a"], 1);
            assert_eq!(fs::read(d.0.join("settings.devflow.unreadable-42")).unwrap(), broken);
        }
        fs::remove_file(data(&d.0, "settings")).unwrap();
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!(d.store(&k, "settings")["a"], 1);
    }

    #[test]
    fn chave_errada_ou_sumida_para_sem_tocar_em_nada() {
        let (d, k) = (Dir::new("chave"), key(1));
        d.save(&k, "settings", "{\"a\":1}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        let before = fs::read(data(&d.0, "settings")).unwrap();
        assert!(prepare(&d.0, Some(&key(2)), DAY).is_err());
        assert!(prepare(&d.0, None, DAY).is_err());
        assert_eq!(fs::read(data(&d.0, "settings")).unwrap(), before);
        prepare(&d.0, Some(&k), DAY).unwrap();
    }

    #[test]
    fn json_que_ja_estava_estragado_fica_no_backup() {
        let (d, k) = (Dir::new("jaruim"), key(1));
        d.write("settings.json", "{\"a\":");
        d.write("workspaces.json", "{\"w\":1}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert!(!data(&d.0, "settings").exists());
        assert_eq!(d.text("backup-before-encryption/settings.json"), "{\"a\":");
        assert_eq!(d.store(&k, "workspaces")["w"], 1);
    }

    #[test]
    fn backup_some_depois_de_7_dias() {
        let (d, k) = (Dir::new("backup"), key(1));
        d.write("settings.json", "{\"a\":1}");
        prepare(&d.0, Some(&k), DAY).unwrap();
        prepare(&d.0, Some(&k), 8 * DAY).unwrap();
        assert!(d.0.join(BACKUP_DIR).exists());
        prepare(&d.0, Some(&k), 8 * DAY + 1).unwrap();
        assert!(!d.0.join(BACKUP_DIR).exists());
        assert_eq!(d.store(&k, "settings")["a"], 1);
    }

    #[test]
    fn sem_chave_segue_em_json_e_cifra_quando_houver() {
        let (d, k) = (Dir::new("semchave"), key(1));
        d.write("settings.json", "{\"a\":1}");
        prepare(&d.0, None, DAY).unwrap();
        assert!(!any_encrypted(&d.0));
        prepare(&d.0, Some(&k), DAY).unwrap();
        assert_eq!(d.store(&k, "settings")["a"], 1);
    }

    #[test]
    fn reset_apaga_as_copias_e_so_elas() {
        let (d, k) = (Dir::new("reset"), key(1));
        d.write("settings.json", "{\"a\":1}");
        d.write("notas.txt", "x");
        prepare(&d.0, Some(&k), DAY).unwrap();
        d.write("settings.devflow.unreadable-1", "x");
        remove_copies(&d.0).unwrap();
        let mut left: Vec<String> = fs::read_dir(&d.0).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["notas.txt", "settings.devflow", MARKER]);
    }

    #[test]
    fn chave_nova_so_na_primeira_vez_e_so_se_ficou_guardada() {
        let saved: RefCell<Option<String>> = RefCell::new(None);
        let get = || Ok(saved.borrow().clone());
        let set = |v: &str| {
            *saved.borrow_mut() = Some(v.to_string());
            Ok(())
        };
        let first = load_key(false, get, set).unwrap().unwrap();
        let sealed = encode(Some(&first), b"x").unwrap();
        let again = load_key(true, get, set).unwrap().unwrap();
        assert_eq!(decode(Some(&again), &sealed).unwrap(), b"x");

        // Com arquivo cifrado, chave sumida ou Windows sem responder: erro, nunca outra chave.
        let never = |_: &str| -> Result<(), String> { panic!("não pode criar outra chave") };
        assert!(load_key(true, || Ok(None), never).is_err());
        assert!(load_key(true, || Err("x".into()), never).is_err());
        assert!(load_key(true, || Ok(Some("lixo".into())), never).is_err());
        // Não ficou guardada: segue sem cifrar.
        assert!(load_key(false, || Ok(None), |_| Ok(())).unwrap().is_none());
        assert!(load_key(false, || Err("x".into()), never).unwrap().is_none());
    }
}
