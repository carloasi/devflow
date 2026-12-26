// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { THEMES } from '@/app/types/Theme';
import {
  catalogColors, COLOR_KEYS, contrast, CUSTOM_THEMES_KEY, hardToRead, loadCustomThemes, onAccent, paintTheme,
  parseCustomThemes, storeCustomThemes, toHex, type CustomTheme,
} from './customThemes';
import { ANIMATION_PRESETS } from './themeAnimation';
import { themeInitScript } from './themeInitScript';

const colors = Object.fromEntries(COLOR_KEYS.map((key, i) => [key, `#1020${(i + 16).toString(16)}`])) as CustomTheme['colors'];
const mine: CustomTheme = { id: 'custom-1', name: 'Mine', base: 'dragon', colors: { ...colors, text: '#f0f0f0', accent: '#ffcc00' } };
const root = document.documentElement;
const start = () => new Function(themeInitScript)();

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute('style');
  root.removeAttribute('data-theme');
});

describe('temas do usuário', () => {
  it('grava e lê de volta igual', () => {
    expect(storeCustomThemes([mine])).toBe(true);
    expect(loadCustomThemes()).toEqual([mine]);
  });

  it('descarta o que não é tema e conserta base e nome', () => {
    expect(parseCustomThemes(null)).toEqual([]);
    expect(parseCustomThemes('{quebrado')).toEqual([]);
    expect(parseCustomThemes('{"id":"custom-1"}')).toEqual([]);
    const bad = [
      null, 3, { ...mine, id: 'dark' }, { ...mine, colors: null }, { ...mine, colors: { bg: '#000000' } },
      { ...mine, colors: { ...mine.colors, bg: 'url(https://x)' } },
    ];
    expect(parseCustomThemes(JSON.stringify(bad))).toEqual([]);
    const [fixed] = parseCustomThemes(JSON.stringify([{ ...mine, base: 'sumiu', name: ' '.repeat(3), extra: 1 }]));
    expect(fixed).toEqual({ ...mine, base: 'dark', name: 'My theme' });
  });

  it('o script inicial pinta igual ao app, sem mexer em outro estilo', () => {
    root.style.setProperty('--body-veil', '40%');
    paintTheme(mine.id, mine);
    const painted = root.getAttribute('style');
    expect(root.dataset.theme).toBe('dragon');
    paintTheme('light');
    expect(root.dataset.theme).toBe('light');
    expect(root.style.getPropertyValue('--color-pm-bg')).toBe('');
    expect(root.style.getPropertyValue('--body-veil')).toBe('40%');

    storeCustomThemes([mine]);
    localStorage.setItem('devflow_theme_id', mine.id);
    start();
    expect(root.dataset.theme).toBe('dragon');
    expect(root.getAttribute('style')).toBe(painted);
  });

  it('com animação própria, o script inicial já esconde a da base', () => {
    storeCustomThemes([{ ...mine, animation: ANIMATION_PRESETS.Snow }]);
    localStorage.setItem('devflow_theme_id', mine.id);
    start();
    expect(root.hasAttribute('data-own-fx')).toBe(true);
    expect(root.style.getPropertyValue('--theme-fx')).toBe('none');
    paintTheme('light');
    expect(root.hasAttribute('data-own-fx')).toBe(false);
    expect(root.style.getPropertyValue('--theme-fx')).toBe('');
  });

  it('o script inicial aguenta tema excluído e valor estragado', () => {
    localStorage.setItem('devflow_theme_id', mine.id);
    start();
    expect(root.dataset.theme).toBe('dark');
    localStorage.setItem(CUSTOM_THEMES_KEY, '{quebrado');
    expect(start).not.toThrow();
    localStorage.setItem('devflow_theme_id', 'zen');
    start();
    expect(root.dataset.theme).toBe('zen');
  });

  it('lê do CSS as cores de todo tema do catálogo', () => {
    const style = document.head.appendChild(document.createElement('style'));
    const css = readFileSync('src/app/globals.css', 'utf8');
    style.textContent = [...css.matchAll(/^\[data-theme='[\w-]+'\] \{[^}]*--color-pm-bg:[^}]*\}/gm)].map(m => m[0]).join('\n');
    for (const { id } of THEMES) {
      const block = css.slice(css.indexOf(`[data-theme='${id}'] {`)).split('}')[0];
      const colors = catalogColors(id);
      for (const key of COLOR_KEYS) {
        const declared = new RegExp(`--color-pm-${key}: *(#\\w+)`).exec(block)?.[1];
        if (key !== 'accent-2') expect(declared, `${id} ${key}`).toBeDefined();
        expect(colors[key], `${id} ${key}`).toBe(declared?.toLowerCase() ?? '#047ae7');
      }
    }
    // Como sai no app instalado.
    style.textContent = "[data-theme='light']{--color-pm-bg:#fff;--color-pm-text:#000}";
    expect(catalogColors('light')).toMatchObject({ bg: '#ffffff', text: '#000000' });
    style.remove();
    expect(['rgb(255, 0, 10)', '#AbC', '#AABBCC', 'red', ''].map(toHex)).toEqual(['#ff000a', '#aabbcc', '#aabbcc', null, null]);
  });

  it('contraste: mede, avisa e escolhe o texto do botão', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    expect([onAccent('#ffcc00'), onAccent('#2f67cc')]).toEqual(['#111111', '#ffffff']);
    expect(hardToRead({ ...mine.colors, 'text-secondary': '#f0f0f0', 'text-muted': '#f0f0f0' })).toEqual([]);
    expect(hardToRead({ ...mine.colors, 'text-secondary': '#f0f0f0', 'text-muted': '#101010', surface: '#ffffff' }))
      .toEqual(['Text on Cards and menus', 'Secondary text on Cards and menus', 'Muted text on Background', 'Muted text on Sidebar']);
  });
});
