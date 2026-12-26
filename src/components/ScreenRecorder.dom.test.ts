// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invoke, save, openFile, flash, listeners, globalKeys, screen, windows } = vi.hoisted(() => ({
  // `null` = sem monitor: a janela da contagem não abre, e a contagem cai pro DevFlow.
  screen: { monitor: null as unknown, all: [] as unknown[] },
  windows: [] as { label: string; options: Record<string, unknown>; closed: boolean; clickThrough: boolean; states: { countdown: number }[] }[],
  globalKeys: {} as Record<string, (e: { state: string }) => void>,
  invoke: vi.fn(),
  save: vi.fn(), openFile: vi.fn(), flash: vi.fn(async () => {}),
  listeners: {} as Record<string, (e?: unknown) => void>,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, convertFileSrc: (path: string) => path, Channel: class {} }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save, open: openFile }));
vi.mock('@tauri-apps/api/path', () => ({ join: async (...p: string[]) => p.join('/'), dirname: async () => '/novo' }));
vi.mock('@tauri-apps/api/window', () => {
  class Physical {
    constructor(public a: number, public b: number) {}
    toLogical() { return { x: this.a, y: this.b, width: this.a, height: this.b }; }
  }
  return { currentMonitor: async () => screen.monitor, availableMonitors: async () => screen.all, UserAttentionType: { Informational: 2 }, getCurrentWindow: () => ({ requestUserAttention: flash, onCloseRequested: async (cb: (e?: unknown) => Promise<void>) => { listeners.close = cb; return () => {}; } }), PhysicalPosition: Physical, PhysicalSize: Physical };
});
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, cb: (e?: unknown) => void) => { listeners[name] = cb; return () => {}; },
}));
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: class {
    entry;
    constructor(label: string, options: Record<string, unknown>) {
      this.entry = { label, options, closed: false, clickThrough: false, states: [] as { countdown: number }[] };
      windows.push(this.entry);
      if (label.startsWith('recorder-countdown')) setTimeout(() => listeners['recorder-countdown:ready'](), 1000);
    }
    once(event: string, cb: () => void) { if (event === 'tauri://created') setTimeout(cb, 0); }
    async close() { this.entry.closed = true; }
    async emit(event: string, payload: { countdown: number }) { if (event === 'recorder-countdown:state') this.entry.states.push(payload); }
    async setIgnoreCursorEvents(value: boolean) { this.entry.clickThrough = value; }
    async setPosition() {}
    async setSize() {}
  },
}));
vi.mock('@tauri-apps/plugin-global-shortcut', () => ({
  register: async (key: string, cb: (e: { state: string }) => void) => { globalKeys[key] = cb; },
  unregister: async (key: string) => { delete globalKeys[key]; },
}));
vi.mock('./ScreenshotScrim', () => ({ timestampForFileName: () => 'x' }));
vi.mock('@/lib/scrimShortcuts', async (original) => {
  const real = await original<typeof import('@/lib/scrimShortcuts')>();
  return { ...real, loadScrimShortcuts: async () => real.DEFAULT_SCRIM_SHORTCUTS };
});
vi.mock('@/lib/scrimVideoFolder', () => ({ loadDefaultVideoFolder: async () => '/sumiu', saveDefaultVideoFolder: vi.fn(async () => {}) }));
vi.mock('@/lib/scrimVideoQuality', () => ({ loadVideoQuality: async () => 'high' }));
vi.mock('@/lib/scrimClickHighlight', () => ({ loadClickHighlightEnabled: async () => false, saveClickHighlightEnabled: vi.fn() }));

import { ScreenRecorder } from './ScreenRecorder';

let container: HTMLDivElement;
let root: Root;
// Um act por passo: a contagem só agenda o próximo segundo depois de renderizar.
const wait = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
};
const calls = (cmd: string) => invoke.mock.calls.filter(c => c[0] === cmd);

const size = { width: 1920, height: 1080, toLogical: () => ({ width: 1920, height: 1080 }) };
const position = { x: 0, y: 0, toLogical: () => ({ x: 0, y: 0 }) };
const monitor = { position, size, scaleFactor: 1, workArea: { position, size } };

async function openFullScreen() {
  await act(async () => { root.render(React.createElement(ScreenRecorder, { onClose: () => root.render(null) })); });
  const btn = [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith('Tela toda'))!;
  await act(async () => { btn.click(); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  invoke.mockReset();
  save.mockReset();
  openFile.mockReset();
  flash.mockClear();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  screen.monitor = null;
  screen.all = [];
  windows.length = 0;
  invoke.mockImplementation(async (cmd: string, args?: { destPath?: string }) => {
    if (cmd === 'save_recording' && args?.destPath?.startsWith('/sumiu')) throw new Error('pasta não existe');
    return cmd.endsWith('_screen_recording') ? 'temp.mp4' : undefined;
  });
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

describe('ScreenRecorder', () => {
  it('prepara a captura na contagem, que só sai da tela com o encoder pronto', async () => {
    let encoderReady = () => {};
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation((cmd: string, args?: { paused?: boolean }) =>
      cmd === 'pause_screen_recording' && args?.paused ? new Promise<void>(r => { encoderReady = r; }) : base(cmd, args));
    await openFullScreen();
    await wait(500);
    expect(calls('start_screen_recording')).toHaveLength(1);
    await wait(5000);
    expect(container.textContent).toContain('Organize a tela');
    expect(calls('pause_screen_recording').map(c => c[1].paused)).toEqual([true]);
    await act(async () => { encoderReady(); });
    expect(container.textContent).not.toContain('Organize a tela');
    expect(calls('pause_screen_recording')).toHaveLength(1);
    await wait(300);
    expect(calls('pause_screen_recording').map(c => c[1].paused)).toEqual([true, false]);
  });

  it('borda e contagem ficam numa janela fora da captura, e nada é desenhado no DevFlow', async () => {
    screen.monitor = monitor;
    await act(async () => { root.render(React.createElement(ScreenRecorder, { onClose: () => root.render(null) })); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith('Área da tela'))!.click(); });
    await wait(100);
    await act(async () => { listeners['recorder-region:selected']({ payload: { x: 100, y: 200, width: 640, height: 360 } }); });
    await wait(500);
    const find = (label: string) => windows.find(w => w.label.startsWith(label))!;
    const [border, frame] = [find('recorder-border'), find('recorder-countdown')];
    // Transparente + protegida não aparece em alguns computadores: nunca as duas.
    expect(windows.filter(w => w.options.transparent && w.options.contentProtected)).toEqual([]);
    expect(border.options).toMatchObject({ x: 97, y: 197, width: 646, height: 366, transparent: true, focus: false });
    expect(frame.options).toMatchObject({ x: 280, y: 305, contentProtected: true, focus: false });
    expect([border.clickThrough, frame.clickThrough]).toEqual([true, true]);
    expect(frame.states).toEqual([]); // ainda abrindo: a contagem espera
    const drawn: string[] = [];
    for (let i = 0; i < 40; i++) { await wait(100); drawn.push(container.innerHTML); }
    expect(new Set(drawn)).toEqual(new Set(['']));
    expect(frame.states.map(s => s.countdown)).toEqual([3, 2, 1]);
    expect(frame.closed).toBe(true);
    await wait(1000);
    expect(calls('pause_screen_recording').map(c => c[1].paused)).toEqual([true, false]);
    expect(border.closed).toBe(false); // a borda fica enquanto grava
    await act(async () => { listeners['recorder-bar:stop'](); });
    expect(border.closed).toBe(true);
  });

  it('Esc na contagem para a captura preparada e descarta o temporário', async () => {
    await openFullScreen();
    await wait(500);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await wait(5000);
    expect(calls('stop_screen_recording')).toHaveLength(1);
    expect(calls('discard_recording')).toEqual([['discard_recording', { tempPath: 'temp.mp4' }]]);
    expect(calls('pause_screen_recording')).toHaveLength(0);
  });

  it('atalhos globais só existem durante a gravação: F10 pausa, Shift+F9 para (nunca o Esc)', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    await openFullScreen();
    await wait(500);
    expect(Object.keys(globalKeys)).toEqual([]);
    await wait(4000);
    expect(Object.keys(globalKeys).sort()).toEqual(['F10', 'Shift+F9']);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await wait(100);
    expect(calls('stop_screen_recording')).toHaveLength(0); // com o DevFlow em foco também não
    invoke.mockClear();
    await act(async () => { globalKeys.F10({ state: 'Pressed' }); });
    await act(async () => { globalKeys.F10({ state: 'Released' }); });
    expect(calls('pause_screen_recording').map(c => c[1].paused)).toEqual([true]);
    await act(async () => { globalKeys['Shift+F9']({ state: 'Pressed' }); });
    await wait(100);
    expect(calls('stop_screen_recording')).toHaveLength(1);
    expect(Object.keys(globalKeys)).toEqual([]);
  });

  it('"Editar vídeo salvo" abre o arquivo escolhido sem gravar; desistir volta pra escolha', async () => {
    const pick = async (path: string | null) => {
      openFile.mockResolvedValue(path);
      await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith('Editar vídeo salvo'))!.click(); });
      await wait(100);
    };
    await act(async () => { root.render(React.createElement(ScreenRecorder, { onClose: () => root.render(null) })); });
    await pick(null);
    expect(container.textContent).toContain('Tela toda');
    await pick('/videos/antigo.mp4');
    expect(calls('open_video')).toEqual([['open_video', { path: '/videos/antigo.mp4' }]]);
    expect(container.querySelector('[aria-label="Cortar vídeo"]')).toBeTruthy();
    expect(calls('start_screen_recording')).toHaveLength(0);
  });

  it('clique duplo em "Editar vídeo salvo" abre uma janela de escolha só', async () => {
    openFile.mockResolvedValue(null);
    await act(async () => { root.render(React.createElement(ScreenRecorder, { onClose: () => root.render(null) })); });
    const edit = [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith('Editar vídeo salvo'))!;
    await act(async () => { edit.click(); edit.click(); });
    await wait(100);
    expect(openFile).toHaveBeenCalledTimes(1);
    await act(async () => { edit.click(); }); // desistiu: dá pra abrir de novo
    await wait(100);
    expect(openFile).toHaveBeenCalledTimes(2);
  });

  it('depois de salvar, "Cortar / GIF" abre o editor, que não fecha sozinho e exporta', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    const recorder = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: { destPath?: string }) => {
      if (cmd === 'open_video') return 20;
      if (cmd === 'export_gif') return { path: 'C:\\novo\\video.gif', bytes: 1.5 * 1024 * 1024 };
      return recorder(cmd, args);
    });
    const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent === text)!;
    await openFullScreen();
    await wait(4500);
    await act(async () => { listeners['recorder-bar:stop'](); });
    await wait(100);
    await act(async () => { button('Cortar / GIF').click(); });
    await wait(11_000);
    await act(async () => { button('Exportar GIF').click(); });
    expect(calls('export_gif')).toEqual([['export_gif', { path: '/novo/video.mp4', parts: [[0, 20]], progress: expect.anything() }]]);
    expect(container.textContent).toContain('video.gif (1,5 MB)');
  });

  // Como o Tauri: a janela só fecha se ninguém impedir.
  const closeApp = async () => {
    let prevented = false;
    let closing: unknown;
    await act(async () => { closing = listeners.close({ preventDefault: () => { prevented = true; } }); });
    await wait(300);
    await closing;
    return !prevented;
  };

  it('fechar o DevFlow gravando para e salva antes', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    await openFullScreen();
    await wait(4500);
    expect(await closeApp()).toBe(true);
    expect(calls('stop_screen_recording')).toHaveLength(1);
    expect(calls('save_recording').at(-1)![1].destPath).toBe('/novo/video.mp4');
    expect(windows.every(w => w.closed)).toBe(true);
  });

  it('fechar o DevFlow na contagem ou escolhendo a área não deixa janela nem captura pra trás', async () => {
    screen.monitor = monitor;
    await act(async () => { root.render(React.createElement(ScreenRecorder, { onClose: () => root.render(null) })); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith('Área da tela'))!.click(); });
    await wait(100);
    expect(await closeApp()).toBe(true);
    expect(windows.map(w => w.closed)).toEqual([true]);
    expect(calls('start_screen_recording')).toHaveLength(0);

    await act(async () => { root.render(null); });
    windows.length = 0;
    await openFullScreen();
    await wait(500);
    expect(await closeApp()).toBe(true);
    expect(windows.map(w => w.closed)).toEqual([true]);
    expect(calls('discard_recording')).toHaveLength(1);
  });

  it('desistir do "Salvar como" não apaga o vídeo: dá pra salvar depois, e o DevFlow não fecha antes disso', async () => {
    const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent === text)!;
    save.mockResolvedValue(null);
    await openFullScreen();
    await wait(4500);
    expect(await closeApp()).toBe(false);
    expect(container.textContent).toContain('ainda não foi salvo');
    expect(calls('discard_recording')).toHaveLength(0);
    expect(await closeApp()).toBe(false);
    save.mockResolvedValue('/novo/video.mp4');
    await act(async () => { button('Salvar').click(); });
    await wait(100);
    expect(calls('save_recording').at(-1)![1]).toEqual({ tempPath: 'temp.mp4', destPath: '/novo/video.mp4' });
    expect(container.textContent).toContain('Vídeo salvo');
  });

  it('captura que acaba sozinha salva o que gravou e avisa, sem o aviso sumir', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    await openFullScreen();
    await wait(4500);
    await act(async () => { listeners['recorder:ended'](); listeners['recorder:ended'](); });
    await wait(15_000);
    expect(calls('stop_screen_recording')).toHaveLength(1);
    expect(container.textContent).toContain('parou sozinha');
  });

  it('com outro programa na frente, pisca na barra e o "Vídeo salvo" espera a pessoa voltar', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    await openFullScreen();
    await wait(4500);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    await act(async () => { listeners['recorder-bar:stop'](); });
    await wait(30_000);
    expect(flash).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Vídeo salvo');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await wait(9000);
    expect(container.textContent).toContain('Vídeo salvo');
    await wait(2000);
    expect(container.textContent).toBe('');
  });

  it('página recarregada no meio: salva o vídeo que ficou, e o atalho grava de novo sem fechar o aviso', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    const ui = React.createElement(ScreenRecorder, { recovered: 'velho.mp4', onClose: () => root.render(null) });
    await act(async () => { root.render(React.createElement(React.StrictMode, null, ui)); });
    await wait(15_000);
    expect(calls('save_recording').map(c => c[1])).toEqual([
      { tempPath: 'velho.mp4', destPath: '/sumiu/devflow-x.mp4' }, { tempPath: 'velho.mp4', destPath: '/novo/video.mp4' },
    ]);
    expect(calls('stop_screen_recording')).toHaveLength(0);
    expect(calls('discard_recording')).toHaveLength(0);
    expect(container.textContent).toContain('recarregou');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', shiftKey: true })); });
    await wait(200);
    expect(container.textContent).toContain('Tela toda');
    expect(calls('save_recording')).toHaveLength(2);
  });

  it('grava o monitor escolhido, com a contagem nele; sem escolher, fica no do DevFlow', async () => {
    const at = (name: string, x: number) => ({ ...monitor, name, position: { x, y: 0, toLogical: () => ({ x, y: 0 }) } });
    screen.monitor = at('A', 0);
    screen.all = [at('A', 0), at('B', -1920)];
    const choose = async (...texts: string[]) => {
      await act(async () => { root.render(React.createElement(ScreenRecorder, { onClose: () => root.render(null) })); });
      await wait(100);
      for (const text of texts) await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent!.startsWith(text))!.click(); });
      await wait(500);
      return { monitor: calls('start_screen_recording').at(-1)![1].monitor, x: windows.at(-1)!.options.x };
    };
    expect(await choose('1 · ', 'Tela toda')).toEqual({ monitor: 'B', x: -1920 + (1920 - 280) / 2 });
    await act(async () => { root.render(null); });
    expect(await choose('Tela toda')).toEqual({ monitor: undefined, x: (1920 - 280) / 2 });
  });

  it('parar duas vezes para uma só, e pasta padrão que sumiu pergunta onde salvar em vez de perder o vídeo', async () => {
    save.mockResolvedValue('/novo/video.mp4');
    await openFullScreen();
    await wait(4000);
    await act(async () => { listeners['recorder-bar:stop'](); listeners['recorder-bar:stop'](); });
    await wait(100);
    expect(calls('stop_screen_recording')).toHaveLength(1);
    expect(calls('save_recording').map(c => c[1].destPath)).toEqual(['/sumiu/devflow-x.mp4', '/novo/video.mp4']);
    expect(container.textContent).toContain('Vídeo salvo');
  });
});
