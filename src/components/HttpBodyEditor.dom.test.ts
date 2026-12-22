// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EnvironmentValue } from '@/app/types/Environment';

// O Monaco não roda aqui: um editor de mentira guarda os handlers que o
// componente registra e o texto que ele mandou editar.
const fake = vi.hoisted(() => ({
  text: '',
  selected: false,
  edits: [] as string[],
  up: (() => {}) as (e: unknown) => void,
  // Uma entrada por addCommand, na ordem em que o componente os registra
  // (hoje: Ctrl+Espaço, depois Ctrl+Enter) — sobrescrever um "command" só
  // (como antes) perderia o primeiro quando o componente ganhasse um 2º atalho.
  commands: [] as Array<() => void>,
  domNode: null as HTMLElement | null,
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));
vi.mock('@/storage/variableHistoryStore', () => ({ loadVariableHistory: async () => ({}), saveVariableHistory: async () => {} }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark' }) }));
vi.mock('@/lib/monacoLoader', () => ({}));
vi.mock('@monaco-editor/react', () => ({
  default: function FakeEditor({ onMount }: { onMount: (e: unknown, m: unknown) => void }) {
    useEffect(() => {
      type Pos = { lineNumber: number; column: number };
      const at = (offset: number): Pos => ({ lineNumber: 1, column: offset + 1 });
      const model = {
        getValue: () => fake.text,
        getValueLength: () => fake.text.length,
        getPositionAt: at,
        getOffsetAt: (p: Pos) => p.column - 1,
        getLineContent: () => fake.text,
        getValueInRange: () => fake.text,
      };
      const known: Record<string | symbol, unknown> = {
        getModel: () => model,
        getSelection: () => fake.selected
          ? { isEmpty: () => false, startLineNumber: 1, startColumn: 1, getStartPosition: () => at(0), getEndPosition: () => at(fake.text.length) }
          : null,
        getPosition: () => at(0),
        getDomNode: () => fake.domNode,
        onMouseUp: (fn: typeof fake.up) => { fake.up = fn; },
        addCommand: (_key: unknown, fn: () => void) => { fake.commands.push(fn); },
        executeEdits: (_source: string, edits: { text: string }[]) => { fake.edits.push(edits[0].text); },
        createDecorationsCollection: () => ({ set() {} }),
      };
      const editor = new Proxy(known, { get: (t, k) => t[k] ?? (() => ({ dispose() {} })) });
      onMount(editor, {
        Range: class {}, KeyMod: {}, KeyCode: {},
        editor: { MouseTargetType: { CONTENT_TEXT: 6, CONTENT_EMPTY: 7 }, onDidChangeMarkers: () => ({ dispose() {} }) },
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  },
}));
import HttpBodyEditor from './HttpBodyEditor';
import { EnvironmentProvider, useEnvironment } from './EnvironmentContext';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let ctx: ReturnType<typeof useEnvironment>;
const Grab = () => {
  const value = useEnvironment();
  useEffect(() => { ctx = value; });
  return null;
};
let root: Root;
const v = (key: string, value: string, enabled = true): EnvironmentValue => ({ id: key, key, value, enabled, type: 'default' });
const open = async (text: string, values: EnvironmentValue[], selected = false) => {
  Object.assign(fake, { text, selected, edits: [], commands: [], domNode: document.createElement('div') });
  toastError.mockClear();
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(EnvironmentProvider, null,
    createElement(Grab), createElement(HttpBodyEditor, { value: text, onChange() {}, type: 'raw', tabId: 't' }))));
  await act(async () => { ctx.setEnvironments([{ id: 'e', name: 'Dev', values }]); ctx.setSelectedEnvId('e'); });
};
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});
const clickVariable = () => act(async () => fake.up({
  target: { type: 6, position: { lineNumber: 1, column: fake.text.indexOf('{{') + 4 } },
  event: { browserEvent: { detail: 1 }, posx: 0, posy: 0 },
}));
const type = (value: string) => act(async () => {
  const input = document.querySelector<HTMLInputElement>('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const key = (name: string) => act(async () => {
  document.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
});
const commit = () => act(async () => { await new Promise(r => setTimeout(r, 320)); });
const values = () => ctx.environments[0].values.map(x => [x.key, x.value, x.enabled]);

describe('HttpBodyEditor — valor da variável no popover', () => {
  it('não desfaz o que um script gravou enquanto isso', async () => {
    await open('{"a":"{{tok}}"}', [v('tok', 'x'), v('outra', 'velho')]);
    await clickVariable();
    await type('novo');
    await act(async () => ctx.patchEnvironmentVariables('e', {}, { outra: 'do-script' }));
    await commit();
    expect(values()).toEqual([['tok', 'novo', true], ['outra', 'do-script', true]]);
    expect(ctx.environments[0].isDirty).toBe(true);
  });
  it('variável desabilitada passa a valer', async () => {
    await open('{"a":"{{tok}}"}', [v('tok', 'x', false)]);
    await clickVariable();
    await type('novo');
    await commit();
    expect(values()).toEqual([['tok', 'novo', true]]);
  });
  it('Esc antes de gravar não mexe no environment', async () => {
    await open('{"a":"{{tok}}"}', [v('tok', 'x', false)]);
    await clickVariable();
    await type('novo');
    await key('Escape');
    await commit();
    expect(values()).toEqual([['tok', 'x', false]]);
  });
  it('Esc depois de gravar volta ao valor de antes', async () => {
    await open('{"a":"{{tok}}"}', [v('tok', 'x')]);
    await clickVariable();
    await type('novo');
    await commit();
    await key('Escape');
    expect(values()).toEqual([['tok', 'x', true]]);
  });
});

describe('HttpBodyEditor — Ctrl+Espaço com seleção', () => {
  it('um par vira variável', async () => {
    await open('"a": 1', [], true);
    await act(async () => fake.commands[0]());
    expect(fake.edits).toEqual(['"a": {{a}}']);
    expect(values()).toEqual([['a', '1', true]]);
  });
  it('duas propriedades: avisa e não toca em nada', async () => {
    await open('"a": 1, "b": 2', [], true);
    await act(async () => fake.commands[0]());
    expect(fake.edits).toEqual([]);
    expect(values()).toEqual([]);
    expect(toastError).toHaveBeenCalled();
  });
});

describe('HttpBodyEditor — Ctrl+Enter', () => {
  it('não pula linha: dispara um keydown Ctrl+Enter de verdade a partir do editor, em vez do "Insert Line Below" padrão do Monaco', async () => {
    await open('{"a":1}', []);
    let seen: KeyboardEvent | null = null;
    fake.domNode!.addEventListener('keydown', e => { seen = e as KeyboardEvent; });
    // commands[1]: o 2º addCommand do componente (Ctrl+Espaço é o 1º).
    await act(async () => fake.commands[1]());
    expect(seen).not.toBeNull();
    expect(seen!.key).toBe('Enter');
    expect(seen!.ctrlKey).toBe(true);
    expect(seen!.bubbles).toBe(true);
  });
});
