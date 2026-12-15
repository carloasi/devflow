// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Monaco não roda no happy-dom: um textarea no lugar dos editores.
vi.mock('next/dynamic', () => ({
  default: () => (props: { value: string; onChange: (v: string) => void }) =>
    React.createElement('textarea', { 'data-testid': 'editor', value: props.value, onChange: (e: any) => props.onChange(e.target.value) }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => []) }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
  useOptionalEnvironment: () => undefined,
}));

import { GrpcRequestPanel } from './GrpcRequestPanel';

let container: HTMLDivElement;
let root: Root;
let docsOpen: boolean;
let docsValue: string;
const onOpenChange = vi.fn((open: boolean) => {
  docsOpen = open;
  render();
});

const grpc = { target: 'localhost:50051', useTls: false, method: '', message: '{}', metadata: [] } as any;

function render() {
  act(() =>
    root.render(
      React.createElement(GrpcRequestPanel, {
        tabId: 't1', grpc, onChange: vi.fn(), onRun: vi.fn(), onSend: vi.fn(), onEndStream: vi.fn(), onCancel: vi.fn(),
        isInvoking: false, stream: null, resolve: (t: string) => t,
        docs: { id: 't1', value: docsValue, onChange: vi.fn(), open: docsOpen, onOpenChange },
      })
    )
  );
}
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(text))!;

beforeEach(() => {
  docsOpen = false;
  docsValue = '';
  onOpenChange.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('request gRPC: aba Docs', () => {
  it('a aba Docs abre a documentação e Message volta pro editor da mensagem', () => {
    docsValue = '## Para que serve\nConsulta o voo.';
    render();
    act(() => button('Docs').click());
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(container.textContent).toContain('Consulta o voo.');
    act(() => button('message').click());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(container.textContent).not.toContain('Consulta o voo.');
  });

  it('"Docs" do menu da árvore (aba já aberta em Docs) mostra a documentação', () => {
    docsOpen = true;
    render();
    expect(container.textContent).toContain('No documentation yet');
  });
});
