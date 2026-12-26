// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '@/components/ThemeContext';
import { loadCustomThemes, onCustomThemesChange } from '@/lib/customThemes';
import { ANIMATION_PRESETS } from '@/lib/themeAnimation';
import { permissionDenial } from './agentControl';
import { executeMcpTool, type McpContext } from './mcpTools';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ctx = { workspace: 'W', collections: [], environments: [], tabs: [], activeTabId: null, consoleLogs: [] } as unknown as McpContext;
const call = (name: string, args = {}) => executeMcpTool(name, args, ctx) as Promise<any>;

beforeEach(() => localStorage.clear());

describe('temas pelo MCP', () => {
  it('o guia do list_themes serve direto no save_theme', async () => {
    const { guide, builtIn } = await call('list_themes');
    expect(builtIn.find((t: any) => t.id === 'dragon')).toMatchObject({ animated: true });
    for (const [name, animation] of Object.entries(guide.animation.examples)) await call('save_theme', { name, animation });
    expect(loadCustomThemes().map(t => t.animation)).toEqual(Object.values(ANIMATION_PRESETS));
  });

  it('cria, avisa a tela e muda só o que foi mandado', async () => {
    const seen = vi.fn();
    const stop = onCustomThemesChange(seen);
    const { theme } = await call('save_theme', { name: 'Ocean', base: 'dragon', colors: { bg: '#062B2B' }, animation: ANIMATION_PRESETS.Bubbles });
    expect(seen).toHaveBeenLastCalledWith([theme], theme.id);
    const out = await call('save_theme', { themeId: theme.id, colors: '{"accent":"#33e0b0"}', apply: 'false' });
    expect(out).toMatchObject({ created: false, applied: false });
    expect(seen).toHaveBeenLastCalledWith([out.theme], undefined);
    expect(out.theme).toEqual({ ...theme, colors: { ...theme.colors, bg: '#062b2b', accent: '#33e0b0' } });
    expect((await call('save_theme', { themeId: theme.id, animation: null })).theme.animation).toBeUndefined();
    stop();
  });

  it('com o app aberto, o tema aparece na hora e muda junto', async () => {
    const html = document.documentElement;
    const look = () => [html.dataset.theme, html.style.getPropertyValue('--color-pm-bg'), html.hasAttribute('data-own-fx')];
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root.render(React.createElement(ThemeProvider, null)));
    let id = '';
    await act(async () => { id = (await call('save_theme', { name: 'Ocean', base: 'dragon', colors: { bg: '#062b2b' }, animation: ANIMATION_PRESETS.Snow })).theme.id; });
    expect(look()).toEqual(['dragon', '#062b2b', true]);
    expect((await call('list_themes')).current.id).toBe(id);
    await act(async () => { await call('save_theme', { name: 'Outro', colors: { bg: '#112233' }, apply: false }); });
    expect(look()).toEqual(['dragon', '#062b2b', true]);
    await act(async () => { await call('save_theme', { themeId: id, colors: { bg: '#3a0f2a' }, animation: null, apply: false }); });
    expect(look()).toEqual(['dragon', '#3a0f2a', false]);
    await act(async () => root.unmount());
  });

  it('duas criações seguidas guardam os dois', async () => {
    await Promise.all([call('save_theme', { name: 'A' }), call('save_theme', { name: 'B' })]);
    expect(loadCustomThemes().map(t => t.name)).toEqual(['A', 'B']);
  });

  it('avisa texto difícil de ler e animação desligada', async () => {
    localStorage.setItem('devflow_background_animation', 'off');
    const out = await call('save_theme', { name: 'A', colors: { bg: '#e3e3e3', text: '#ffffff' } });
    expect(out.hardToRead).toContain('Text on Background');
    expect(out.animationNote).toMatch(/turned off/);
  });

  it('pedido inválido explica e não muda nada', async () => {
    await call('save_theme', { name: 'A' });
    const before = localStorage.getItem('devflow_custom_themes');
    const bad: [object, RegExp][] = [
      [{}, /name is required/], [{ name: 'x'.repeat(41) }, /name is required/],
      [{ name: ' a ' }, /already has a theme/], [{ themeId: 'dracula', name: 'B' }, /Built-in themes cannot be changed/],
      [{ name: 'B', base: 'nope' }, /not a built-in/], [{ name: 'B', colors: { background: '#ffffff' } }, /Unknown color/],
      [{ name: 'B', colors: { bg: 'url(https://x)' } }, /must be like/], [{ name: 'B', colors: 'bg' }, /must be an object/],
      [{ name: 'B', animation: { ...ANIMATION_PRESETS.Snow, count: 999 } }, /from 1 to 60/],
    ];
    for (const [args, reason] of bad) await expect(call('save_theme', args), JSON.stringify(args).slice(0, 60)).rejects.toThrow(reason);
    expect(localStorage.getItem('devflow_custom_themes')).toBe(before);
  });

  it('com a edição desligada só lê', () => {
    const off = { edit: false, run: true };
    expect(permissionDenial('save_theme', off)).toMatch(/changes the DevFlow themes/);
    expect(permissionDenial('list_themes', off)).toBeNull();
    expect(permissionDenial('save_theme', { edit: true, run: false })).toBeNull();
  });
});
