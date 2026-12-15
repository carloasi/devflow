// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ExampleData } from '@/app/types/CollectionItem';
import { emptyGrpcRequest } from '@/app/types/Grpc';
import RequestBodyEditor from './RequestBodySelector';
import { ExampleResponseEditor } from './ExampleResponseEditor';
import { GrpcRequestPanel } from './Grpc/GrpcRequestPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// O Monaco guarda o undo no editor: o mesmo editor servindo duas abas fazia o
// Ctrl+Z de uma trazer o texto da outra. Cada aba precisa montar o seu.
const h = vi.hoisted(() => ({ mounts: 0, focus: [] as unknown[] }));
vi.mock('./HttpBodyEditor', () => ({
  default: function Fake({ autoFocus }: { autoFocus?: boolean }) {
    React.useEffect(() => { h.mounts++; h.focus.push(autoFocus); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  },
}));
vi.mock('@monaco-editor/react', () => ({
  default: function Fake() {
    React.useEffect(() => { h.mounts++; }, []);
    return null;
  },
}));
vi.mock('@/lib/monacoLoader', () => ({}));
vi.mock('@/lib/monacoThemes', () => ({ getMonacoThemeName: () => 'x', registerDevflowMonacoThemes() {} }));
vi.mock('./ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
vi.mock('./Url-components/UrlInputWithVariables', () => ({ UrlInputWithVariables: () => null }));
vi.mock('@/components/Url-components/UrlInputWithVariables', () => ({ UrlInputWithVariables: () => null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => ({ services: [] }) }));

let box: HTMLElement;
let root: Root;
beforeEach(() => {
  h.mounts = 0;
  h.focus = [];
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});
const render = async (el: React.ReactElement) => {
  await act(async () => root.render(el));
  await act(async () => { await new Promise(r => setTimeout(r, 60)); });
};
const noop = () => {};

describe('um editor por aba', () => {
  const body = (tabId: string) =>
    React.createElement(RequestBodyEditor, { bodyType: 'raw', setBodyType: noop, bodyValue: tabId, setBodyValue: noop, tabId });

  it('body', async () => {
    await render(body('a'));
    await render(body('b'));
    expect(h.mounts).toBe(2);
  });

  it('trocar de aba não leva o foco para o body', async () => {
    await render(body('a'));
    await render(body('b'));
    expect(h.focus).toEqual([true, false]);
  });

  it('mensagem gRPC', async () => {
    const panel = (tabId: string) =>
      React.createElement(GrpcRequestPanel, {
        tabId, grpc: emptyGrpcRequest(), onChange: noop, onRun: noop, onSend: noop, onEndStream: noop,
        onCancel: noop, isInvoking: false, stream: null, resolve: (t: string) => t,
      });
    await render(panel('a'));
    await render(panel('b'));
    expect(h.mounts).toBe(2);
  });
});

describe('ExampleResponseEditor', () => {
  let draft: ExampleData;
  const show = (tabId = 'a') =>
    render(React.createElement(ExampleResponseEditor, {
      tabId, draft, onChange: (d: ExampleData) => { draft = d; }, onTry: noop, responseLayout: 'bottom', onLayoutChange: noop,
    }));
  const typeCode = async (...steps: string[]) => {
    for (const value of steps) {
      const input = box.querySelector('[aria-label="Status code"]') as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await show();
    }
  };
  beforeEach(() => { draft = { code: 404, status: 'Not Found', headers: [], body: '{}', previewLanguage: 'json' }; });

  it('um editor por aba', async () => {
    await show('a');
    await show('b');
    expect(h.mounts).toBe(2);
  });
  it('o texto do status acompanha o código digitado', async () => {
    await show();
    await typeCode('40', '4', '2', '20', '200');
    expect([draft.code, draft.status]).toEqual([200, 'OK']);
  });
  it('texto personalizado fica', async () => {
    draft = { ...draft, status: 'Pedido duplicado' };
    await show();
    await typeCode('40', '4', '40', '409');
    expect(draft.status).toBe('Pedido duplicado');
  });
});
