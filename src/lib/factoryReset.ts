import { invoke } from '@tauri-apps/api/core';
import { LazyStore } from '@tauri-apps/plugin-store';
import { deleteSecret } from '@/lib/secureStorage';
import { removeSkinImage } from '@/lib/skinImage';

// Tudo que o app guarda no Credential Manager do Windows (chave nova entra aqui).
const SECRET_KEYS = [
  'gh_sync_token',
  'gh_sync_passphrase',
  'claude_api_key',
  'devflow_mcp_token',
  'devflow_mcp_token_previous',
];

// Todo arquivo de Tauri Store usado pelo app (.devflow: cifrado no disco, ver
// src-tauri/src/storage_crypto.rs — arquivo novo entra na lista de lá também):
// - workspaces.json / open-tabs.json / active-environment.json / tab-sessions.json
//   (workspaceStore.ts, tabsStore.ts, activeEnvironmentStore.ts, tabSessionsStore.ts)
// - runner-history.json: o último run de cada collection até a 1.27; hoje é uma
//   pasta com um arquivo por run (runHistory.ts), apagada pelo delete_storage_copies
// - sync-base.json: estado comum da última sincronização (syncBase.ts)
// - settings.json: compartilhado por store_get/set/delete e save_local_store no
//   backend Rust — guarda collections e environments de TODOS os workspaces
//   (gh_local_collections_*/gh_local_environments_*), a config do GitHub sync
//   (gh_sync_config) e o histórico de load test (load_test_history:*).
const STORE_FILES = [
  'settings.devflow',
  'workspaces.devflow',
  'open-tabs.devflow',
  'active-environment.devflow',
  'tab-sessions.devflow',
  'runner-history.devflow',
  'sync-base.devflow',
  // Versão de cada arquivo remoto na última sincronização (remoteVersions.ts).
  'sync-remote-versions.devflow',
  // Decisões de conflito (conflictHistory.ts) — antes sobrevivia ao reset.
  'conflict-history.devflow',
  // Respostas, valores antigos de variáveis, rascunhos, clipboard da árvore e
  // conversas do Claude (storage/localHistoryFile.ts e secureLocal.ts).
  'local-history.devflow',
];

// Apaga TUDO que o app persiste — coleções, environments, workspaces, abas,
// config, token e senha do GitHub sync, chave da API do Claude, token do MCP, histórico de respostas/load test e
// preferências de UI (tema, zoom, tamanhos de painel) — deixando o app como
// se tivesse acabado de ser instalado. Usado pelo botão "Reset everything"
// nas configurações. Não tem como desfazer.
export async function resetAppToFactoryDefaults(): Promise<void> {
  await Promise.all(
    STORE_FILES.map(async (file) => {
      const store = new LazyStore(file);
      await store.clear();
      await store.save();
    })
  );

  // As cópias de segurança dos arquivos acima também têm os dados. Leva junto
  // os runs guardados do Runner.
  try {
    await invoke('delete_storage_copies');
  } catch (err) {
    console.error('Erro ao apagar as cópias dos dados durante o reset:', err);
  }

  // Os segredos ficam no Credential Manager do Windows (keyring), fora dos
  // stores acima — precisam ser apagados à parte. Falhar num deles não pode
  // impedir o resto do reset.
  for (const key of SECRET_KEYS) {
    try {
      await deleteSecret(key);
    } catch (err) {
      console.error(`Erro ao apagar ${key} durante o reset:`, err);
    }
  }

  try {
    await removeSkinImage();
  } catch (err) {
    console.error('Erro ao apagar a imagem de fundo durante o reset:', err);
  }

  // Tema, zoom, histórico de respostas, indicador de pending push, tamanhos
  // de painel etc. — tudo específico desse app, já que o webview do Tauri
  // tem origem própria e exclusiva.
  localStorage.clear();
}
