// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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

  it('os controles da imagem só aparecem no skin de imagem', async () => {
    expect(button('Choose image')).toBeUndefined();
    await click('Imagem de fundo');
    expect(document.documentElement.dataset.skin).toBe('image');
    expect(button('Choose image')).toBeDefined();
  });

  it('desligar a animação marca o html e grava; ligar desfaz', async () => {
    const toggle = () => act(async () => container.querySelector<HTMLButtonElement>('[role=switch]')!.click());
    await toggle();
    expect(document.documentElement.hasAttribute('data-still')).toBe(true);
    expect(localStorage.getItem('devflow_background_animation')).toBe('off');
    await toggle();
    expect(document.documentElement.hasAttribute('data-still')).toBe(false);
  });
});
