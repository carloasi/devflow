// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fakeCanvas = { width: 100, height: 100, toDataURL: () => 'data:image/png;base64,' } as unknown as HTMLCanvasElement;
vi.mock('html2canvas-pro', () => ({ default: vi.fn(async () => fakeCanvas) }));
vi.mock('@tauri-apps/api/image', () => ({ Image: { fromBytes: vi.fn() } }));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeImage: vi.fn(), writeText: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: vi.fn() }));
vi.mock('@/lib/scrimShortcuts', () => ({
  DEFAULT_SCRIM_SHORTCUTS: { cancel: 'Escape' },
  loadScrimShortcuts: vi.fn(async () => ({ cancel: 'Escape' })),
  matchesCombo: (e: KeyboardEvent, combo: string) => e.key === combo,
}));

import { ScreenshotScrim } from './ScreenshotScrim';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
}

describe('ScreenshotScrim: ferramenta de texto', () => {
  it('clicar em Texto e depois na seleção abre o campo pra digitar', async () => {
    act(() => { root.render(React.createElement(ScreenshotScrim, { onClose: () => {} })); });
    await settle();

    const scrim = container.querySelector('[data-screenshot-scrim]') as HTMLDivElement;
    expect(scrim).toBeTruthy();

    // Fase 1: arrasta pra escolher a área (escolhe o root inteiro como alvo,
    // getBoundingClientRect em happy-dom dá tudo 0 mas os pontos de clique
    // (clientX/clientY) ainda definem o retângulo).
    act(() => { scrim.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 })); });
    act(() => { scrim.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 200, clientY: 150 })); });
    act(() => { scrim.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();

    const textBtn = [...container.querySelectorAll('button')].find(b => b.title === 'Texto') as HTMLButtonElement;
    expect(textBtn, 'botão "Texto" da barra de ferramentas não foi encontrado').toBeTruthy();
    act(() => { textBtn.click(); });
    await settle();

    // Área de anotação: o único filho "absolute" com onMouseDown que cobre o
    // retângulo escolhido (sem um atributo próprio pra pegar direto).
    const rectBox = scrim.querySelector('.absolute.border.border-pm-accent') as HTMLDivElement;
    expect(rectBox).toBeTruthy();
    const annotArea = rectBox.nextElementSibling?.parentElement
      ? [...scrim.children].find(el => el instanceof HTMLDivElement && el.style.cursor === 'text')
      : null;
    expect(annotArea, 'área de anotação (cursor: text) não encontrada').toBeTruthy();

    act(() => { (annotArea as HTMLDivElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 50 })); });
    await settle();

    const input = container.querySelector('input[placeholder="Texto..."]');
    expect(input, 'campo de texto não apareceu depois de clicar na seleção com a ferramenta "Texto"').toBeTruthy();
  });
});
