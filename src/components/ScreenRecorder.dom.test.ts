// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invoke, save, openFile, listeners, globalKeys } = vi.hoisted(() => ({
  globalKeys: {} as Record<string, (e: { state: string }) => void>,
  invoke: vi.fn(),
  save: vi.fn(), openFile: vi.fn(),
  listeners: {} as Record<string, () => void>,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, convertFileSrc: (path: string) => path, Channel: class {} }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save, open: openFile }));
vi.mock('@tauri-apps/api/path', () => ({ join: async (...p: string[]) => p.join('/'), dirname: async () => '/novo' }));
vi.mock('@tauri-apps/api/window', () => ({ currentMonitor: async () => null }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, cb: () => void) => { listeners[name] = cb; return () => {}; },
}));
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: class {
    once(event: string, cb: () => void) { if (event === 'tauri://created') setTimeout(cb, 0); }
    async close() {}
    async emit() {}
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
