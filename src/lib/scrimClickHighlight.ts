import { LazyStore } from '@tauri-apps/plugin-store';

// Destaque de clique na gravação de tela: liga/desliga pela barrinha
// (recorder-bar) enquanto grava, e persiste pra próxima gravação.
export const DEFAULT_CLICK_HIGHLIGHT_ENABLED = false;

const store = new LazyStore('scrim-click-highlight.devflow', { autoSave: 300 });
const KEY = 'enabled';

export async function loadClickHighlightEnabled(): Promise<boolean> {
  return (await store.get<boolean>(KEY)) ?? DEFAULT_CLICK_HIGHLIGHT_ENABLED;
}

export async function saveClickHighlightEnabled(enabled: boolean): Promise<void> {
  await store.set(KEY, enabled);
}
