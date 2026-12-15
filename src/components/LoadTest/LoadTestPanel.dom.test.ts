// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Fechar o painel durante o login dos passos de token: antes o login terminava
// e a carga começava com o painel fechado — sem tela nem Stop.

const invoke = vi.fn(async (cmd: string, _args?: unknown) => (cmd === 'start_load_test' ? 'T1' : undefined));
vi.mock('@tauri-apps/api/core', () => ({ invoke: (cmd: string, args?: unknown) => invoke(cmd, args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@/lib/localStore', () => ({
  getLocalStore: vi.fn(async () => []),
  saveLocalStore: vi.fn(async () => {}),
  clearLocalStorePrefix: vi.fn(async () => {}),
}));
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ environments: [{ id: 'e', name: 'QA', values: [] }], selectedEnvId: 'e', patchEnvironmentVariables: vi.fn() }),
}));
let finishLogin: () => void = () => {};
let nextWarnings: string[] = [];
let loginSignal: AbortSignal | undefined;
vi.mock('./resolveTokenSteps', async importOriginal => ({
  ...(await importOriginal<typeof import('./resolveTokenSteps')>()),
  // Login que só termina quando o teste manda (e termina mesmo com o sinal abortado).
  resolveTokenSteps: vi.fn((items: unknown[], envMap: Record<string, string>, options: { signal?: AbortSignal } = {}) => {
    loginSignal = options.signal;
    return new Promise(resolve => {
      finishLogin = () => resolve({ requests: items, envMap, tokenSteps: [], tokenWarnings: nextWarnings });
    });
  }),
}));

import { LoadTestPanel } from './LoadTestPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = { id: 'r1', name: 'Order', type: 'request', method: 'GET', request: { url: 'http://h/x', bodyType: 'none' } } as never;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const buttonWith = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;

describe('painel de carga', () => {
  it('fechar durante o login não deixa a carga começar depois', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const onClose = vi.fn();
    await act(async () => root!.render(React.createElement(LoadTestPanel, { item, open: true, onClose })));

    await act(async () => buttonWith('Start').click());
    expect(loginSignal?.aborted).toBe(false);

    // Fecha (botão X do cabeçalho) com o login ainda em andamento.
    const close = [...document.querySelectorAll('button')].find(b => !b.textContent?.trim())!;
    await act(async () => close.click());
    expect(onClose).toHaveBeenCalled();
    expect(loginSignal?.aborted).toBe(true);

    await act(async () => {
      finishLogin();
      await new Promise(r => setTimeout(r, 20));
    });
    expect(invoke.mock.calls.map(c => c[0])).not.toContain('start_load_test');
  });

  it('mais de 500 VUs num fluxo com script é recusado antes do login', async () => {
    const scripted = { ...(item as object), request: { url: 'http://h/x', bodyType: 'none', scripts: { postResponse: 'pm.test("ok", () => {})' } } } as never;
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(React.createElement(LoadTestPanel, { item: scripted, open: true, onClose: vi.fn() })));
    const vusInput = document.querySelector('input[max="2000"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(vusInput, '600');
      vusInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    loginSignal = undefined;
    await act(async () => buttonWith('Start').click());
    expect(document.body.textContent).toMatch(/at most 500 VUs/);
    expect(loginSignal).toBeUndefined();
  });

  it('aviso de token some ao reabrir o painel (antes: aparecia no teste de outra request)', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    nextWarnings = ['The token in {{msal}} expires in 50 min, before this test ends (60 min).'];
    const render = (open: boolean, it: unknown) => root!.render(React.createElement(LoadTestPanel, { item: it as never, open, onClose: vi.fn() }));
    await act(async () => render(true, item));
    await act(async () => buttonWith('Start').click());
    await act(async () => {
      finishLogin();
      await new Promise(r => setTimeout(r, 20));
    });
    expect(document.body.textContent).toMatch(/expires in 50 min/);
    nextWarnings = [];
    const other = { id: 'r2', name: 'Other', type: 'request', method: 'GET', request: { url: 'http://h/y', bodyType: 'none' } };
    await act(async () => render(false, null));
    await act(async () => render(true, other));
    expect(document.body.textContent).not.toMatch(/expires in 50 min/);
  });
});
