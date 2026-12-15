// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GrpcRequestData } from '@/app/types/Grpc';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reflect: Record<'resolve' | 'reject', (value: unknown) => void> = { resolve: () => {}, reject: () => {} };
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn((command: string) =>
    command === 'grpc_reflect'
      ? new Promise((resolve, reject) => Object.assign(reflect, { resolve, reject }))
      : Promise.resolve({ services: [], descriptorSet: 'd' })
  ),
}));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
vi.mock('@/components/Url-components/UrlInputWithVariables', () => ({ UrlInputWithVariables: () => null }));

import { GrpcRequestPanel } from './GrpcRequestPanel';

let host: HTMLDivElement;
let root: Root;
let tabs: Record<string, GrpcRequestData>;
const empty = (): GrpcRequestData => ({ target: 'h:1', useTls: false, descriptorSet: '', method: '', message: '{}', metadata: [] }) as unknown as GrpcRequestData;

const show = (tabId: string) =>
  act(async () =>
    root.render(
      createElement(GrpcRequestPanel, {
        tabId,
        grpc: tabs[tabId],
        // Como no AppLayout: grava na aba em que se clicou, sobre o grpc de agora.
        onChange: next => {
          tabs[tabId] = typeof next === 'function' ? next(tabs[tabId]) : next;
        },
        onRun: vi.fn(), onSend: vi.fn(), onEndStream: vi.fn(), onCancel: vi.fn(),
        isInvoking: false, stream: null, resolve: (t: string) => t,
      })
    )
  );
const load = () => [...host.querySelectorAll('button')].find(b => b.textContent?.includes('Load from server'))!;

beforeEach(() => {
  tabs = { A: empty(), B: empty() };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('gRPC: Load from server', () => {
  it('mantém o que foi editado durante o carregamento', async () => {
    await show('A');
    await act(async () => load().click());
    tabs.A = { ...tabs.A, target: 'novo:2', message: '{"a":1}' };
    await show('A');
    await act(async () => reflect.resolve({ descriptorSet: 'd', services: [] }));
    expect(tabs.A).toMatchObject({ target: 'novo:2', message: '{"a":1}', descriptorSet: 'd' });
  });

  it('o carregamento e o erro de uma aba não aparecem na outra', async () => {
    await show('A');
    await act(async () => load().click());
    await show('B');
    expect(load().disabled).toBe(false);
    await act(async () => reflect.reject('falha da A'));
    expect(host.textContent).not.toContain('falha da A');
    await show('A');
    expect(host.textContent).toContain('falha da A');
  });
});
