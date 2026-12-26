// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SKINS } from '@/app/types/Skin';
import { THEMES } from '@/app/types/Theme';
import { SkinProvider } from '../SkinContext';
import { ThemeProvider } from '../ThemeContext';
import { AppearanceSettingsSection } from './AppearanceSettingsSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text));
const click = (text: string) => act(async () => button(text)!.click());

beforeEach(async () => {
  localStorage.clear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root.render(
    React.createElement(ThemeProvider, null, React.createElement(SkinProvider, null, React.createElement(AppearanceSettingsSection)))
  ));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('Settings › Appearance', () => {
  it('mostra cada tema uma vez, direto na seção', () => {
    const shown = [...container.querySelectorAll('section button')].map(b => b.textContent);
    expect(shown.sort()).toEqual(THEMES.map(t => t.name).sort());
  });

  it('clicar num tema aplica e grava', async () => {
    await click('Synthwave');
    expect(document.documentElement.dataset.theme).toBe('synthwave');
    expect(localStorage.getItem('devflow_theme_id')).toBe('synthwave');
  });

  it('os controles da imagem aparecem em qualquer skin', async () => {
    for (const skin of SKINS) {
      await click(skin.name);
      expect(button('Choose image'), skin.id).toBeDefined();
    }
  });

  it('desligar a animação marca o html e grava; ligar desfaz', async () => {
    const toggle = () => act(async () => container.querySelector<HTMLButtonElement>('[role=switch]')!.click());
    await toggle();
    expect(document.documentElement.hasAttribute('data-still')).toBe(true);
    expect(localStorage.getItem('devflow_background_animation')).toBe('off');
    await toggle();
    expect(document.documentElement.hasAttribute('data-still')).toBe(false);
  });

  it('a luta só tem botão no Gamer; desligar marca o html e grava', async () => {
    const switches = () => container.querySelectorAll<HTMLButtonElement>('[role=switch]');
    await click('Zen');
    expect(switches()).toHaveLength(1);
    await click('Painéis de vidro escuro');
    expect(switches()).toHaveLength(2);
    await act(async () => switches()[1].click());
    expect(document.documentElement.hasAttribute('data-no-fight')).toBe(true);
    expect(localStorage.getItem('devflow_gamer_fight')).toBe('off');
    await act(async () => switches()[1].click());
    expect(document.documentElement.hasAttribute('data-no-fight')).toBe(false);
  });
});

describe('Settings › Appearance › My themes', () => {
  const root = document.documentElement;
  const color = (key: string) => root.style.getPropertyValue(`--color-pm-${key}`);
  const saved = () => JSON.parse(localStorage.getItem('devflow_custom_themes') ?? '[]');
  const label = (text: string) => container.querySelector<HTMLButtonElement>(`[aria-label="${text}"]`)!;
  const type = (el: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const pick = (i: number, value: string) => type(container.querySelectorAll<HTMLInputElement>('input[type=color]')[i], value);
  const name = () => container.querySelector<HTMLInputElement>('form input:not([type])')!;

  it('cria com prévia ao vivo, grava e passa a usar', async () => {
    await click('Synthwave');
    await click('Create theme');
    await pick(0, '#112233');
    expect(root.dataset.theme).toBe('synthwave');
    expect(color('bg')).toBe('#112233');
    expect(saved()).toEqual([]);
    expect(button('Dracula')).toBeUndefined();
    await type(name(), '  Ocean ');
    await click('Save theme');
    expect(saved()).toMatchObject([{ name: 'Ocean', base: 'synthwave', colors: { bg: '#112233' } }]);
    expect(localStorage.getItem('devflow_theme_id')).toBe(saved()[0].id);
    expect(color('bg')).toBe('#112233');
    await click('Dracula');
    expect(root.dataset.theme).toBe('dracula');
    expect(color('bg')).toBe('');
    await click('Ocean');
    expect(color('bg')).toBe('#112233');
  });

  it('cancelar a edição devolve as cores gravadas', async () => {
    await click('Create theme');
    await pick(0, '#112233');
    await click('Save theme');
    await act(async () => label('Edit My theme').click());
    await pick(0, '#445566');
    expect(color('bg')).toBe('#445566');
    await click('Cancel');
    expect(color('bg')).toBe('#112233');
    expect(saved()[0].colors.bg).toBe('#112233');
  });

  it('duplicar cria outro; excluir pede confirmação e volta ao tema de base', async () => {
    await click('Zen');
    await click('Dracula');
    await click('Create theme');
    await click('Save theme');
    await act(async () => label('Duplicate My theme').click());
    await click('Save theme');
    expect(saved().map((t: { name: string }) => t.name)).toEqual(['My theme', 'My theme copy']);
    await act(async () => label('Delete My theme copy').click());
    expect(saved()).toHaveLength(2);
    await click('Delete theme');
    expect(saved()).toHaveLength(1);
    expect(root.dataset.theme).toBe('dracula');
    expect(color('bg')).toBe('');
    expect(localStorage.getItem('devflow_theme_id')).toBe('dracula');
  });

  it('animação: escolhe um modelo, ajusta, não salva desenho inválido e grava', async () => {
    const own = () => root.hasAttribute('data-own-fx');
    const shape = () => container.querySelectorAll<HTMLSelectElement>('fieldset select')[0];
    await click('Create theme');
    expect(own()).toBe(false);
    await click('Snow');
    expect(own()).toBe(true);
    await type(shape(), 'custom');
    expect(button('Save theme')!.disabled).toBe(true);
    await type(container.querySelector<HTMLInputElement>('fieldset input:not([type])')!, 'M0-10L10 8H-10z');
    expect(button('Save theme')!.disabled).toBe(false);
    await click('Save theme');
    expect(saved()[0].animation).toMatchObject({ shape: 'custom', path: 'M0-10L10 8H-10z', motion: 'down' });
    expect(own()).toBe(true);
    await act(async () => label('Edit My theme').click());
    await click('From base theme');
    expect(own()).toBe(false);
    await click('Cancel');
    expect(own()).toBe(true);
    // Tema novo parte do que está na tela, com a animação.
    await click('Create theme');
    expect(own()).toBe(true);
  });

  it('sem espaço para gravar, avisa e mantém o editor aberto', async () => {
    await click('Create theme');
    const real = window.localStorage;
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() { throw new Error('quota'); } });
    await click('Save theme');
    vi.stubGlobal('localStorage', real);
    expect(container.querySelector('form [role=alert]')?.textContent).toContain('storage is full');
  });
});
