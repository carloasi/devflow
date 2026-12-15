import { historyFile, removeLegacy } from './localHistoryFile';

// ─────────────────────────────────────────────────────────────────────────
// Um localStorage cifrado, pro que pode ter token ou senha: mesma forma de
// usar (getItem/setItem/removeItem, na hora), guardado em local-history.devflow.
//
// A leitura sai da memória, carregada uma vez na partida — o AppLayout espera
// openSecureLocal() antes de mostrar as telas. O que uma versão antiga deixou
// no localStorage entra junto, e só sai de lá depois de gravado no arquivo.
// ─────────────────────────────────────────────────────────────────────────

const FILE_PREFIX = 'local:';

/** Toda chave usada aqui: é o que a partida procura no localStorage antigo. */
export const SECURE_KEYS = [
  'devflow_tab_drafts',
  'devflow_tree_clipboard',
  'devflow_tree_clipboard_cut',
  'devflow_claude_conversations',
] as const;
export type SecureKey = (typeof SECURE_KEYS)[number];

// null = apagada (pra leitura do arquivo não trazê-la de volta).
const memory = new Map<SecureKey, string | null>();
let opening: Promise<void> | null = null;

function legacy(key: SecureKey): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function openSecureLocal(): Promise<void> {
  return (opening ??= (async () => {
    try {
      for (const key of SECURE_KEYS) {
        // Mudada enquanto o arquivo abria: vale a da memória.
        if (memory.has(key)) continue;
        const saved = await historyFile.get<string>(FILE_PREFIX + key);
        const value = typeof saved === 'string' ? saved : legacy(key);
        if (value !== null && !memory.has(key)) memory.set(key, value);
      }
      const old = SECURE_KEYS.filter(key => legacy(key) !== null);
      if (old.length === 0) return;
      for (const key of old) {
        const value = memory.get(key);
        if (typeof value === 'string') await historyFile.set(FILE_PREFIX + key, value);
      }
      await historyFile.save();
      removeLegacy(old);
    } catch (e) {
      // Fora do app, ou o disco recusou: lê o antigo e não apaga nada.
      console.log('Could not open the encrypted local data:', e);
    }
  })());
}

function persist(key: SecureKey) {
  void openSecureLocal()
    .then(async () => {
      const value = memory.get(key);
      if (typeof value === 'string') await historyFile.set(FILE_PREFIX + key, value);
      else await historyFile.delete(FILE_PREFIX + key);
    })
    .catch(e => console.log('Could not store local data:', e));
}

export const secureLocal = {
  getItem: (key: SecureKey): string | null => (memory.has(key) ? memory.get(key)! : legacy(key)),
  setItem(key: SecureKey, value: string) {
    memory.set(key, value);
    persist(key);
  },
  removeItem(key: SecureKey) {
    memory.set(key, null);
    persist(key);
  },
};
