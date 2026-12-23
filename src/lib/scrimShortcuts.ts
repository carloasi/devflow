import { LazyStore } from '@tauri-apps/plugin-store';

// Atalhos de Print/Gravação de tela, configuráveis em Settings → Shortcuts.
// Mesmo padrão de persistência do activeEnvironmentStore.ts (LazyStore, um
// arquivo próprio em app_data_dir).

export interface ScrimShortcuts {
  screenshot: string;
  startRecording: string;
  cancel: string;
  pause: string;
}

export const DEFAULT_SCRIM_SHORTCUTS: ScrimShortcuts = {
  screenshot: 'F9',
  startRecording: 'Shift+F9',
  cancel: 'Escape',
  pause: 'F10',
};

const store = new LazyStore('scrim-shortcuts.devflow', { autoSave: 300 });
const KEY = 'shortcuts';

// Disparado depois de salvar, pra quem já carregou os atalhos (ex. o
// listener global do AppLayout) recarregar sem precisar reabrir a janela.
export const SCRIM_SHORTCUTS_CHANGED_EVENT = 'scrim-shortcuts-changed';

export async function loadScrimShortcuts(): Promise<ScrimShortcuts> {
  const saved = await store.get<Partial<ScrimShortcuts>>(KEY);
  return { ...DEFAULT_SCRIM_SHORTCUTS, ...saved };
}

export async function saveScrimShortcuts(shortcuts: ScrimShortcuts): Promise<void> {
  await store.set(KEY, shortcuts);
  window.dispatchEvent(new CustomEvent(SCRIM_SHORTCUTS_CHANGED_EVENT));
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta']);

/** Combo normalizado (ex. "Ctrl+Shift+F9") a partir de um KeyboardEvent. */
export function comboFromEvent(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  if (MODIFIER_KEYS.has(e.key)) return parts.join('+');
  parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return parts.join('+');
}

/** Dá pra registrar no sistema todo? Um atalho global some pros outros
 *  programas, então Enter, setas, Esc etc. sozinhos ficam só dentro do DevFlow. */
export function isGlobalCombo(combo: string): boolean {
  return /^(Shift\+)?F\d+$|(Ctrl|Alt|Meta)\+/.test(combo);
}

export function matchesCombo(e: KeyboardEvent, combo: string): boolean {
  return !!combo && comboFromEvent(e) === combo;
}
