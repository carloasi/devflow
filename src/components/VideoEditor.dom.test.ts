// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import { VideoEditor } from './VideoEditor';

let container: HTMLDivElement;
let root: Root;
let handlers: Record<string, (args: Record<string, number>) => unknown>;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const calls = (cmd: string) => invoke.mock.calls.filter(c => c[0] === cmd).map(c => c[1]);
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith(text))!;
const click = (text: string) => act(async () => { button(text).click(); });
const drag = (index: number, value: string) => act(async () => {
  const input = container.querySelectorAll('input')[index];
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const open = async () => {
  await act(async () => { root.render(React.createElement(VideoEditor, { path: 'C:\\v.mp4', onClose: vi.fn() })); });
  await wait(200);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  handlers = {
    video_duration: () => 90.04,
    video_frame: () => new ArrayBuffer(4),
    trim_video: () => ({ path: 'C:\\v-corte.mp4', bytes: 1024 * 1024 }),
    export_gif: () => ({ path: 'C:\\v.gif', bytes: 1024 * 1024 }),
  };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: Record<string, number>) => handlers[cmd](args));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('VideoEditor', () => {
  it('explica por que o GIF está bloqueado mesmo depois de salvar um corte', async () => {
    await open();
    expect(button('Exportar GIF').disabled).toBe(true);
    await click('Salvar corte');
    expect(container.textContent).toContain('v-corte.mp4');
    expect(container.textContent).toContain('até 60 s');
  });

  it('levar o fim de volta ao máximo pega o vídeo até o último quadro', async () => {
    await open();
    await drag(1, '50');
    await drag(1, '90'); // o passo de 0,1 não alcança 90,04
    await click('Salvar corte');
    expect(calls('trim_video')).toEqual([{ path: 'C:\\v.mp4', start: 0, end: 90.04 }]);
  });

  it('trecho que aparece como 60,0 s pode virar GIF', async () => {
    await open();
    await drag(0, '30'); // 90,04 - 30 = 60,04
    expect(container.textContent).toContain('Trecho de 60,0 s');
    expect(button('Exportar GIF').disabled).toBe(false);
  });

  it('prévia: um pedido por vez, e o último instante escolhido sempre aparece', async () => {
    const pending: (() => void)[] = [];
    handlers.video_frame = () => new Promise(resolve => pending.push(() => resolve(new ArrayBuffer(4))));
    await open();
    for (const value of ['10', '20', '30']) { await drag(0, value); await wait(300); }
    expect(calls('video_frame')).toHaveLength(1);
    await act(async () => { pending[0](); });
    await wait(300);
    expect(calls('video_frame').map(a => a.at)).toEqual([0, 30]);
  });

  it('prévia que falha avisa em vez de ficar "Carregando..."', async () => {
    handlers.video_frame = () => { throw new Error('arquivo sumiu'); };
    await open();
    expect(container.textContent).not.toContain('Carregando');
    expect(container.textContent).toContain('Sem prévia');
  });
});
