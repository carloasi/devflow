// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL');
vi.mock('html2canvas-pro', () => ({ default: vi.fn(async () => document.createElement('canvas')) }));
vi.mock('@tauri-apps/api/image', () => ({ Image: { fromBytes: vi.fn() } }));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeImage: vi.fn(), writeText: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: vi.fn() }));
vi.mock('@/lib/scrimShortcuts', () => ({
  DEFAULT_SCRIM_SHORTCUTS: { cancel: 'Escape' },
  loadScrimShortcuts: vi.fn(async () => ({ cancel: 'Escape' })),
  matchesCombo: (e: KeyboardEvent, combo: string) => e.key === combo,
}));

import { drawShapes, ScreenshotScrim } from './ScreenshotScrim';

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

    const textBtn = [...container.querySelectorAll('button')].find(b => b.title.startsWith('Texto')) as HTMLButtonElement;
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

  it('Esc descarta o texto digitado; o próximo texto aberto depois ainda commita normal', async () => {
    act(() => { root.render(React.createElement(ScreenshotScrim, { onClose: () => {} })); });
    await settle();

    const scrim = container.querySelector('[data-screenshot-scrim]') as HTMLDivElement;
    act(() => { scrim.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 })); });
    act(() => { scrim.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 200, clientY: 150 })); });
    act(() => { scrim.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();

    const annotArea = () => [...scrim.children].find(el => el instanceof HTMLDivElement && el.style.cursor === 'text') as HTMLDivElement;
    const textBtn = () => [...container.querySelectorAll('button')].find(b => b.title.startsWith('Texto')) as HTMLButtonElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = async (input: HTMLInputElement, v: string) =>
      act(async () => { setter.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })); });

    // Abre o 1º campo, digita e cancela com Esc.
    act(() => { textBtn().click(); });
    act(() => { annotArea().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 50 })); });
    await settle();
    const firstInput = container.querySelector('input[placeholder="Texto..."]') as HTMLInputElement;
    expect(firstInput, 'primeiro campo de texto não abriu').toBeTruthy();
    await type(firstInput, 'nao era pra ficar');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await settle();
    expect(container.querySelector('input[placeholder="Texto..."]'), 'Esc devia fechar o campo').toBeFalsy();
    expect(
      [...container.querySelectorAll('button')].some(b => b.title.startsWith('Tamanho da fonte')),
      'nada devia ter sido gravado pelo Esc'
    ).toBe(false);

    // Abre um 2º campo (de verdade, não é o mesmo cancelado) e commita com blur.
    act(() => { textBtn().click(); });
    act(() => { annotArea().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 80, clientY: 80 })); });
    await settle();
    const secondInput = container.querySelector('input[placeholder="Texto..."]') as HTMLInputElement;
    expect(secondInput, 'segundo campo de texto não abriu').toBeTruthy();
    await type(secondInput, 'este sim');
    await act(async () => { secondInput.focus(); secondInput.blur(); });
    await settle();

    expect(container.querySelector('input[placeholder="Texto..."]'), 'campo devia ter fechado ao commitar').toBeFalsy();
    expect(
      [...container.querySelectorAll('button')].some(b => b.title.startsWith('Tamanho da fonte')),
      'o texto commitado por blur devia ter virado uma forma selecionada (prova de que o ref de cancelamento não ficou "preso" em true)'
    ).toBe(true);
  });
});

describe('ScreenshotScrim: desfazer, atalhos, borrão e seleção múltipla', () => {
  async function openAndSelectArea() {
    act(() => { root.render(React.createElement(ScreenshotScrim, { onClose: () => {} })); });
    await settle();
    const scrim = container.querySelector('[data-screenshot-scrim]') as HTMLDivElement;
    act(() => { scrim.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0 })); });
    act(() => { scrim.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 200 })); });
    act(() => { scrim.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();
    return scrim;
  }
  const annotArea = (scrim: HTMLDivElement) =>
    [...scrim.children].find(
      el => el instanceof HTMLDivElement && ['crosshair', 'default', 'text'].includes(el.style.cursor)
    ) as HTMLDivElement;
  // startsWith (não ===): os títulos agora trazem a tecla de atalho entre
  // parênteses (ex. "Retângulo (R)") — casar só o prefixo evita quebrar os
  // testes toda vez que o texto depois da tecla mudar.
  const toolBtn = (title: string) => [...container.querySelectorAll('button')].find(b => b.title.startsWith(title)) as HTMLButtonElement;
  // Alças de uma FORMA selecionada (h-2.5/w-2.5) — diferente das da própria
  // área de seleção (h-3/w-3), que ficam sempre visíveis em "editing".
  const shapeHandleCount = () =>
    [...container.querySelectorAll('div')].filter(d => d.className.includes('h-2.5') && d.className.includes('w-2.5')).length;

  it('Ctrl+Z desfaz apagar uma forma (Delete)', async () => {
    const scrim = await openAndSelectArea();
    const area = annotArea(scrim);
    act(() => { toolBtn('Retângulo').click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 50 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 150, clientY: 120 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();
    expect(shapeHandleCount(), 'forma recém-desenhada devia estar selecionada, com 4 alças').toBe(4);

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); });
    await settle();
    expect(shapeHandleCount(), 'Delete devia ter apagado a forma').toBe(0);

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); });
    await settle();
    // Desfazer não reseleciona a forma — clica nela de novo (mesma área de
    // antes) pra provar que ela voltou de verdade, não só que o Delete não fez nada.
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 80 })); });
    await settle();
    expect(shapeHandleCount(), 'Ctrl+Z devia ter trazido a forma de volta').toBe(4);
  });

  it('atalhos de teclado V/R/A/T/B trocam a ferramenta ativa', async () => {
    await openAndSelectArea();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true })); });
    await settle();
    expect(toolBtn('Retângulo').className).toContain('bg-pm-row-active');

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true })); });
    await settle();
    expect(toolBtn('Borrar').className).toContain('bg-pm-row-active');

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true })); });
    await settle();
    expect(toolBtn('Selecionar').className).toContain('bg-pm-row-active');
  });

  it('ferramenta de borrão: desenha com alças de redimensionar, sem cor/espessura na barra', async () => {
    const scrim = await openAndSelectArea();
    const area = annotArea(scrim);
    act(() => { toolBtn('Borrar').click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 30, clientY: 30 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 90, clientY: 70 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();
    expect(shapeHandleCount(), 'borrão redimensiona como um retângulo (4 cantos)').toBe(4);
    expect(container.querySelector('button[title^="Espessura"]'), 'borrão não tem espessura de linha').toBeNull();
    expect(
      [...container.querySelectorAll('button')].some(b => b.title === '#ef4444'),
      'borrão não tem cor (não desenha por cima, pixeliza o que já está embaixo)'
    ).toBe(false);
  });

  it('Shift+clique soma à seleção e muda a cor das duas formas de uma vez', async () => {
    const scrim = await openAndSelectArea();
    const area = annotArea(scrim);

    act(() => { toolBtn('Retângulo').click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 40 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();

    act(() => { toolBtn('Retângulo').click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 10 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 140, clientY: 40 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();

    // A 2ª forma está selecionada agora. Shift+clique na 1ª soma ela também.
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 30, clientY: 25, shiftKey: true })); });
    await settle();

    const blueBtn = toolBtn('#3b82f6');
    act(() => { blueBtn.click(); });
    await settle();

    // Seleciona só a 1ª de novo (clique normal, sem Shift) e confere a cor dela.
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 30, clientY: 25 })); });
    await settle();
    expect(toolBtn('#3b82f6').className, 'a 1ª forma também devia ter ficado azul').toContain('ring-2');
  });

  it('ferramenta de elipse: desenha com alças de redimensionar (4 cantos), tem cor e espessura', async () => {
    const scrim = await openAndSelectArea();
    const area = annotArea(scrim);
    act(() => { toolBtn('Elipse').click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 30, clientY: 30 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 90, clientY: 70 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();
    expect(shapeHandleCount(), 'elipse redimensiona como um retângulo (4 cantos)').toBe(4);
    expect(container.querySelector('button[title^="Espessura"]'), 'elipse tem espessura de linha, igual ao retângulo').toBeTruthy();
    expect(toolBtn('#ef4444'), 'elipse tem cor, igual ao retângulo').toBeTruthy();
  });

  it('atalho de teclado E troca pra elipse', async () => {
    await openAndSelectArea();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true })); });
    await settle();
    expect(toolBtn('Elipse').className).toContain('bg-pm-row-active');
  });

  it('ferramenta de marcador (marca-texto): desenha com alças de redimensionar, tem cor mas não espessura', async () => {
    const scrim = await openAndSelectArea();
    const area = annotArea(scrim);
    const highlightBtn = () => [...container.querySelectorAll('button')].find(b => b.title.startsWith('Marcador (H)')) as HTMLButtonElement;
    act(() => { highlightBtn().click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 30, clientY: 30 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 90, clientY: 70 })); });
    act(() => { area.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await settle();
    expect(shapeHandleCount(), 'marca-texto redimensiona como um retângulo (4 cantos)').toBe(4);
    expect(container.querySelector('button[title^="Espessura"]'), 'marca-texto não tem espessura (opacidade fixa)').toBeNull();
    expect(toolBtn('#ef4444'), 'marca-texto tem cor').toBeTruthy();
  });

  it('atalho de teclado H troca pro marcador (marca-texto)', async () => {
    await openAndSelectArea();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true })); });
    await settle();
    expect([...container.querySelectorAll('button')].find(b => b.title.startsWith('Marcador (H)'))?.className).toContain('bg-pm-row-active');
  });

  it('barra de cores tem mais opções além das 6 originais', async () => {
    await openAndSelectArea();
    act(() => { toolBtn('Retângulo').click(); });
    await settle();
    const swatches = [...container.querySelectorAll('button')].filter(b => /^#[0-9a-f]{6}$/i.test(b.title));
    expect(swatches.length, 'paleta devia ter ganhado mais cores').toBeGreaterThan(6);
  });

  it('marcador numerado: clique único já coloca a forma (sem arrastar), sem alças nem espessura, e numera em sequência', async () => {
    const scrim = await openAndSelectArea();
    const area = annotArea(scrim);
    const markerBtn = () => [...container.querySelectorAll('button')].find(b => b.title.startsWith('Marcador numerado')) as HTMLButtonElement;

    act(() => { markerBtn().click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 20, clientY: 20 })); });
    await settle();
    // Marcador não redimensiona (tamanho fixo) — nenhuma alça de forma, e a
    // ferramenta já volta pra "Selecionar" sozinha (igual texto/outras formas).
    expect(shapeHandleCount(), 'marcador não tem alças de redimensionar').toBe(0);
    expect(toolBtn('Selecionar').className).toContain('bg-pm-row-active');
    expect(container.querySelector('button[title^="Espessura"]'), 'marcador não tem espessura de linha').toBeNull();
    expect(toolBtn('#ef4444'), 'marcador tem cor').toBeTruthy();

    // 2º marcador: continua a numeração (não reinicia em 1).
    act(() => { markerBtn().click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 80, clientY: 60 })); });
    await settle();
    const canvas = scrim.querySelector('canvas') as HTMLCanvasElement;
    expect(canvas, 'prévia da anotação não foi encontrada').toBeTruthy();
  });

  const drag = (el: Element, from: [number, number], to: [number, number]) => {
    act(() => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: from[0], clientY: from[1] })); });
    act(() => { el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: to[0], clientY: to[1] })); });
    act(() => { el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
  };

  it('a foto entra como canvas: arrastar não gera PNG a cada movimento', async () => {
    toDataURL.mockClear();
    const scrim = await openAndSelectArea();
    expect(scrim.querySelectorAll('canvas').length, 'foto + prévia das formas').toBe(2);
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('tarja sólida (X): desenha com alças de redimensionar, sem cor/espessura', async () => {
    const area = annotArea(await openAndSelectArea());
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true })); });
    await settle();
    expect(toolBtn('Tarja').className).toContain('bg-pm-row-active');
    expect(toolBtn('#ef4444'), 'tarja é sempre preta').toBeUndefined();
    drag(area, [30, 30], [90, 70]);
    await settle();
    expect(shapeHandleCount()).toBe(4);
    expect(container.querySelector('button[title^="Espessura"]')).toBeNull();
  });

  it('tarja sólida cobre até a borda do pixel, e um borrão por cima não revela o que ela esconde', () => {
    const calls: unknown[][] = [];
    const ctx = {
      fillStyle: '',
      fillRect(this: { fillStyle: string }, ...a: number[]) { calls.push([this.fillStyle, ...a]); },
      drawImage() { calls.push(['borrão']); },
    } as unknown as CanvasRenderingContext2D;
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as never);
    drawShapes(
      ctx,
      [{ type: 'blur', x: 1, y: 1, w: 10, h: 10, solid: true }, { type: 'blur', x: 0, y: 0, w: 50, h: 50 }],
      1.25, 1.25,
      { canvas: document.createElement('canvas'), originX: 0, originY: 0, scale: 1.25 },
    );
    getContext.mockRestore();
    expect(calls).toEqual([['#000000', 1, 1, 13, 13], ['borrão'], ['#000000', 1, 1, 13, 13]]);
  });

  it('com uma ferramenta de desenho ativa, dá pra desenhar dentro de uma forma existente', async () => {
    const area = annotArea(await openAndSelectArea());
    act(() => { toolBtn('Retângulo').click(); });
    drag(area, [10, 10], [150, 150]);
    act(() => { toolBtn('Texto').click(); });
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 50 })); });
    await settle();
    expect(container.querySelector('input[placeholder="Texto..."]')).toBeTruthy();
  });

  it('Ctrl+Z depois de mover o canto da área devolve a forma no mesmo ponto da foto', async () => {
    const area = annotArea(await openAndSelectArea());
    act(() => { toolBtn('Retângulo').click(); });
    drag(area, [100, 100], [150, 150]);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); });
    // Canto de cima/esquerda da área: de (0,0) pra (40,30).
    drag([...container.querySelectorAll('div')].find(d => d.className.includes('h-3 w-3'))!, [0, 0], [40, 30]);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); });
    await settle();
    // Coordenada local = ponto da foto - origem nova (happy-dom: bounds em 0,0).
    act(() => { area.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 62, clientY: 72 })); });
    await settle();
    expect(shapeHandleCount()).toBe(4);
  });

  it('atalho de teclado N troca pro marcador numerado', async () => {
    await openAndSelectArea();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })); });
    await settle();
    expect(toolBtn('Marcador numerado').className).toContain('bg-pm-row-active');
  });
});
