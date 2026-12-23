// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke, convertFileSrc: (path: string) => `asset://${path}` }));

import { VideoEditor } from './VideoEditor';

let container: HTMLDivElement;
let root: Root;
let playhead: number;
const onClose = vi.fn();
const calls = (cmd: string) => invoke.mock.calls.filter(c => c[0] === cmd).map(c => c[1]);
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith(text))!;
const click = (text: string) => act(async () => { button(text).click(); });
const kinds = () => [...container.querySelectorAll<HTMLElement>('[data-part]')].map(p => p.dataset.part);
const key = (key: string, init: KeyboardEventInit = {}) => act(async () => {
  container.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
});
const goTo = (value: string) => act(async () => {
  const input = container.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const open = () => act(async () => { root.render(React.createElement(VideoEditor, { path: 'C:\\v.mp4', onClose })); });

beforeEach(() => {
  playhead = 0;
  onClose.mockReset();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === 'open_video' ? 90.04 : { path: 'C:\\v-corte.mp4', bytes: 1024 * 1024 }));
  // O happy-dom não toca vídeo: só o que o editor usa.
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => playhead);
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'set').mockImplementation(value => { playhead = value; });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) { this.dispatchEvent(new Event('play')); });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('pause')); });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('VideoEditor', () => {
  it('tira um pedaço do meio e as pontas, e exporta só o que sobrou', async () => {
    await open();
    await goTo('10');
    await click('Cortar antes');
    await goTo('20');
    await click('Dividir');
    await goTo('30');
    await click('Dividir');
    await goTo('25');
    await click('Remover parte');
    await goTo('40');
    await click('Cortar depois');
    expect(kinds()).toEqual(['removed', 'kept', 'removed', 'kept', 'removed']);
    expect(container.textContent).toContain('Resultado: 20,0 s, 2 trechos emendados');
    await click('Salvar corte');
    expect(calls('trim_video')).toEqual([{ path: 'C:\\v.mp4', parts: [[10, 20], [30, 40]] }]);
    expect(container.textContent).toContain('v-corte.mp4 (1,0 MB)');
  });

  it('teclado: S divide, Delete remove e restaura, Ctrl+Z desfaz, Esc fecha; nada chega no app', async () => {
    const app = vi.fn();
    window.addEventListener('keydown', app);
    await open();
    await goTo('30');
    await key('s');
    await key('Delete');
    expect(kinds()).toEqual(['kept', 'removed']);
    await key('Delete');
    expect(kinds()).toEqual(['kept', 'kept']);
    await key('z', { ctrlKey: true });
    await key('z', { ctrlKey: true });
    await key('z', { ctrlKey: true });
    expect(kinds()).toEqual(['kept']);
    await key('ArrowRight', { shiftKey: true });
    expect(playhead).toBe(31);
    await key('Escape');
    expect(onClose).toHaveBeenCalledOnce();
    expect(app).not.toHaveBeenCalled();
    window.removeEventListener('keydown', app);
  });

  it('a prévia pula a parte removida e para no fim', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const frame = () => act(async () => { frames.pop()!(0); });
    await open();
    await goTo('10');
    await click('Dividir');
    await goTo('20');
    await click('Dividir');
    await goTo('15');
    await click('Remover parte');
    await goTo('9');
    await key(' ');
    playhead = 10.01;
    await frame();
    expect(playhead).toBe(20);
    await click('Cortar depois'); // a prévia segue tocando, agora só até 20
    await frame();
    expect(button('Tocar')).toBeTruthy(); // parou, dentro do que ficou
    expect(playhead).toBeCloseTo(9.99);
    expect(container.textContent).not.toContain('Parte removida');
    await click('Tocar');
    expect(playhead).toBe(0); // recomeça
    vi.unstubAllGlobals();
  });

  it('GIF: até 60 s de resultado; sem nenhuma parte não exporta', async () => {
    await open();
    expect(button('Exportar GIF').disabled).toBe(true);
    expect(container.textContent).toContain('até 60 s');
    await goTo('30');
    await click('Cortar antes'); // sobra 60,04
    expect(container.textContent).toContain('Resultado: 60,0 s');
    expect(button('Exportar GIF').disabled).toBe(false);
    await click('Remover parte');
    expect(button('Exportar GIF').disabled).toBe(true);
    expect(button('Salvar corte').disabled).toBe(true);
    expect(container.textContent).toContain('Todas as partes foram removidas');
  });

  it('tecla segurada não fica removendo e restaurando a parte', async () => {
    await open();
    await key('Delete');
    await key('Delete', { repeat: true });
    expect(kinds()).toEqual(['removed']);
  });

  it('cortar onde não há nada pra cortar não gasta um "Desfazer"', async () => {
    await open();
    await click('Cortar antes'); // cursor no começo: nada antes dele
    expect(button('Desfazer').disabled).toBe(true);
  });

  it('"Cortar depois" deixa o cursor no que ficou, e não na parte removida', async () => {
    await open();
    await goTo('30');
    await click('Cortar depois');
    expect(container.textContent).not.toContain('Parte removida');
    expect(button('Remover parte')).toBeTruthy();
  });

  it('clicar em "Abrir pasta" não rouba a tecla espaço da prévia', async () => {
    await open();
    await click('Salvar corte');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button('Abrir pasta').dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true); // sem isto o botão pega o foco
  });

  it('refazer e recomeçar; recomeçar também se desfaz', async () => {
    await open();
    await goTo('30');
    await click('Dividir');
    await click('Remover parte');
    await key('z', { ctrlKey: true });
    expect(kinds()).toEqual(['kept', 'kept']);
    await key('y', { ctrlKey: true });
    expect(kinds()).toEqual(['kept', 'removed']);
    await click('Desfazer');
    await key('z', { ctrlKey: true, shiftKey: true });
    expect(kinds()).toEqual(['kept', 'removed']);
    await click('Recomeçar');
    expect(kinds()).toEqual(['kept']);
    expect(button('Recomeçar').disabled).toBe(true);
    await click('Desfazer');
    expect(kinds()).toEqual(['kept', 'removed']);
    await click('Desfazer');
    await click('Remover parte'); // edição nova: não há mais o que refazer
    expect(button('Refazer').disabled).toBe(true);
  });

  it('fechar com cortes não exportados pergunta antes; sem cortes ou já exportado, fecha direto', async () => {
    await open();
    await goTo('30');
    await click('Dividir');
    await key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Fechar sem exportar?');
    await key('Escape'); // Esc na pergunta = não fazer nada
    expect(onClose).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Fechar sem exportar?');
    await click('Fechar');
    await click('Descartar cortes');
    expect(onClose).toHaveBeenCalledOnce();
    await click('Salvar corte');
    await key('Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('Tab dá a volta dentro do editor, sem ir pro app atrás dele', async () => {
    await open();
    button('Salvar corte').focus(); // o último habilitado: 90 s não vira GIF
    await key('Tab');
    expect(document.activeElement).toBe(container.querySelector('input'));
    await key('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(button('Salvar corte'));
  });

  it('tempo passa de um minuto como minutos', async () => {
    await open();
    expect(container.textContent).toContain('de 1:30,0');
    await goTo('65.3');
    expect(container.textContent).toContain('1:05,3 de');
  });

  it('vídeo que não abre avisa', async () => {
    invoke.mockRejectedValue('arquivo sumiu');
    await open();
    expect(container.textContent).toContain('Sem prévia');
    expect(container.textContent).toContain('arquivo sumiu');
  });
});
