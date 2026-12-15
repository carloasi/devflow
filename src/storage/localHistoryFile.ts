import { LazyStore } from '@tauri-apps/plugin-store';

// ─────────────────────────────────────────────────────────────────────────
// local-history.devflow: histórico de respostas e de valores de variáveis.
//
// Os dois ficavam no localStorage, que o WebView grava em texto puro no disco
// — e trazem tokens e senhas antigas. Este arquivo é cifrado como os outros
// (src-tauri/src/storage_crypto.rs).
// ─────────────────────────────────────────────────────────────────────────

export const historyFile = new LazyStore('local-history.devflow', { autoSave: 300 });

/** Chaves do localStorage com o prefixo (ou a própria chave). */
export function legacyKeys(prefix: string): string[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
      (key): key is string => !!key && key.startsWith(prefix)
    );
  } catch {
    return [];
  }
}

export function removeLegacy(keys: string[]) {
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Sai na próxima abertura.
    }
  }
}
