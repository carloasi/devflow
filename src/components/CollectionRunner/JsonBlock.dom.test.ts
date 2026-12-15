// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Clicar numa {{variável}} do Payload do Runner abre o mesmo popover da URL.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Um Monaco mínimo: só o que o bloco usa, com texto de uma linha.
let mouseUp: (e: unknown) => void = () => {};
let selectionEmpty = true;
let text = '';
vi.mock('@monaco-editor/react', () => ({
  default: function Editor(props: any) {
    React.useEffect(() => {
      const model = { getValue: () => text, getOffsetAt: (p: any) => p.column - 1, getPositionAt: (o: number) => ({ lineNumber: 1, column: o + 1 }) };
      props.onMount(
        {
          getModel: () => model,
          createDecorationsCollection: () => ({ set: () => {} }),
          getContentHeight: () => 40,
          onDidContentSizeChange: () => {},
          onMouseUp: (fn: any) => { mouseUp = fn; },
          getSelection: () => ({ isEmpty: () => selectionEmpty }),
          getScrolledVisiblePosition: () => ({ left: 5, top: 7, height: 17 }),
          getDomNode: () => document.body,
        },
        { Range: class {} }
      );
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  },
}));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
vi.mock('@/lib/monacoLoader', () => ({}));
vi.mock('@/lib/monacoThemes', () => ({ getMonacoThemeName: () => 'x', registerDevflowMonacoThemes: () => {} }));
const patch = vi.fn();
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({
    environments: [{ id: 'dev', name: 'DEV', values: [{ id: '1', key: 'total', value: '10', enabled: true }, { id: '2', key: 'other', value: '9', enabled: true }] }],
    patchEnvironmentVariables: patch,
    recordPreviousVariableValue: () => {},
    seedPreviousVariableValueIfMissing: () => {},
    getVariableValueHistory: () => [],
    removeVariableValueFromHistory: () => {},
    clearVariableValueHistory: () => {},
  }),
}));

import { JsonBlock } from './JsonBlock';

let root: Root;
let container: HTMLDivElement;
const onCommitVariable = vi.fn();
const onChange = vi.fn();

async function render(extra: object = {}) {
  text = '{"a":"{{total}}","b":"{{total}}","id":"{{$guid}}"}';
  await act(async () => {
    root.render(React.createElement(JsonBlock, {
      value: text, variableValue: (k: string) => (k === 'total' ? '10' : undefined), onCommitVariable, onChange, activeEnvId: 'dev', ...extra,
    }));
  });
}
const clickAt = (offset: number) => act(async () => mouseUp({ target: { position: { lineNumber: 1, column: offset + 1 } }, event: { posx: 0, posy: 0 } }));
const field = () => document.querySelector<HTMLInputElement>('input[type="text"]');
const typeValue = (v: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field()!, v);
  field()!.dispatchEvent(new Event('input', { bubbles: true }));
});

beforeEach(() => {
  selectionEmpty = true;
  onCommitVariable.mockClear();
  onChange.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('variável do Payload do Runner', () => {
  it('clique simples abre o popover com o valor; clicar fora grava o que foi digitado', async () => {
    await render();
    await clickAt(10);
    expect(field()!.value).toBe('10');
    await typeValue('25');
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(onCommitVariable).toHaveBeenCalledWith('total', '25');
    expect(field()).toBeNull();
  });

  it('Esc descarta; clicar fora sem mudar não grava', async () => {
    await render();
    await clickAt(10);
    await typeValue('25');
    await act(async () => { field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(field()).toBeNull();
    await clickAt(10);
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(onCommitVariable).not.toHaveBeenCalled();
  });

  it('trocar por outra variável muda a ocorrência clicada no payload do Runner', async () => {
    await render();
    await clickAt(text.lastIndexOf('{{total}}') + 4);
    await act(async () => document.querySelector<HTMLButtonElement>('button[title^="Switch to the variable list"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[title="Use {{other}} here instead"]')!.click());
    expect(onChange).toHaveBeenCalledWith('{"a":"{{total}}","b":"{{other}}","id":"{{$guid}}"}');
  });

  it('não abre ao selecionar texto, em {{$guid}} nem em coluna da tabela de dados', async () => {
    await render();
    selectionEmpty = false;
    await clickAt(10);
    expect(field()).toBeNull();
    selectionEmpty = true;
    await clickAt(text.indexOf('{{$guid}}') + 4);
    expect(field()).toBeNull();
    await render({ fromData: () => true });
    await clickAt(10);
    expect(field()).toBeNull();
  });
});
