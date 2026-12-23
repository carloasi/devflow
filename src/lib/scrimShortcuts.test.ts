import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-store', () => ({ LazyStore: class {} }));
import { isGlobalCombo } from './scrimShortcuts';

describe('isGlobalCombo', () => {
  it.each(['F10', 'Shift+F9', 'Ctrl+Shift+P', 'Alt+Enter', 'Meta+F2'])('%s pode ser global', c => expect(isGlobalCombo(c)).toBe(true));
  it.each(['Escape', 'Enter', 'Shift+Enter', 'ArrowUp', 'F', ''])('"%s" fica só no DevFlow', c => expect(isGlobalCombo(c)).toBe(false));
});
