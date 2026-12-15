// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

interface Toast {
  msg: string;
  opts?: { action?: { onClick: (e: { preventDefault: () => void }) => void } };
}
const toasts = vi.hoisted(() => [] as unknown[]) as Toast[];
const dismiss = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => {
  const make = () => (msg: string, opts?: Toast['opts']) => toasts.push({ msg, opts });
  return { toast: Object.assign(make(), { success: make(), info: make(), error: make(), warning: make(), dismiss }) };
});

import { CollectionTree } from './CollectionTree';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = [], extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children, ...extra }) as CollectionItem;
const request = (id: string, extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET', ...extra }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
let items: CollectionItem[];
let props: Record<string, unknown>;

function render(extra: Record<string, unknown> = {}) {
  props = { ...props, ...extra };
  const onUpdateItems = (next: CollectionItem[]) => { items = next; render(); };
  act(() => { root.render(React.createElement(CollectionTree, { items, onUpdateItems, ...props } as never)); });
}
const row = (id: string) => container.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
const current = () => treeEl().getAttribute('aria-activedescendant');
const selected = () =>
  [...container.querySelectorAll('[data-tree-row][aria-selected="true"]')].map(el => el.getAttribute('data-tree-row'));
function click(id: string, mods: { ctrlKey?: boolean } = {}) {
  const button = row(id)!.querySelector<HTMLButtonElement>('button[title]')!;
  act(() => {
    row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ...mods }));
    button.focus();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, ...mods }));
  });
}
const key = (k: string, mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; repeat?: boolean } = {}) =>
  act(() => { treeEl().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })); });
const undo = (startsWith: string) =>
  act(() => { toasts.find(t => t.msg.startsWith(startsWith))!.opts!.action!.onClick({ preventDefault: () => {} }); });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(['A', 'B']));
  toasts.length = 0;
  dismiss.mockClear();
  props = {};
  items = [folder('A', [request('a1'), request('a2'), request('a3')]), folder('B', [request('b1')]), folder('C', [folder('C1')])];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// O foco volta pra árvore no quadro seguinte (requestAnimationFrame).
const frame = () => act(async () => { await new Promise(r => setTimeout(r, 40)); });
const undoKey = () => key('z', { ctrlKey: true });
const ids = (list: CollectionItem[] = items): string => list.map(i => (i.item?.length ? `${i.id}(${ids(i.item)})` : i.id)).join(' ');
const lastToast = () => toasts.at(-1)!.msg;
function type(value: string) {
  const input = container.querySelector<HTMLInputElement>('input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}

describe('árvore: Ctrl+Z', () => {
  it('desfaz do mais novo ao mais antigo: excluir, duplicar, colar', async () => {
    const start = ids();
    click('a1');
    key('d', { ctrlKey: true });
    const duplicated = ids();
    click('b1');
    key('c', { ctrlKey: true });
    key('v', { ctrlKey: true });
    const pasted = ids();
    expect(pasted).not.toBe(duplicated);
    click('a2');
    key('Delete');
    act(() => [...document.querySelectorAll('button')].find(b => /^Delete/.test(b.textContent ?? ''))?.click());
    expect(row('a2')).toBeNull();

    undoKey();
    expect(ids()).toBe(pasted);
    expect(lastToast()).toBe('Undone: Deleted "a2"');
    expect(dismiss).toHaveBeenCalledTimes(1);
    await frame();
    expect(current()).toBe('tree-row-a2');
    undoKey();
    expect(ids()).toBe(duplicated);
    undoKey();
    expect(ids()).toBe(start);
    undoKey();
    expect(lastToast()).toBe('Nothing to undo in the tree');
    expect(ids()).toBe(start);
  });

  it('cópia editada depois não é apagada', () => {
    click('a1');
    key('d', { ctrlKey: true });
    const copy = items[0].item![1].id;
    items = [{ ...items[0], item: items[0].item!.map(i => (i.id === copy ? { ...i, request: { url: 'x' } } as never : i)) }, ...items.slice(1)];
    render();
    undoKey();
    expect(items[0].item!.map(i => i.id)).toContain(copy);
    expect(lastToast()).toMatch(/^Not undone/);
  });

  it('renomear: volta o nome e avisa as abas', () => {
    const onRename = vi.fn();
    render({ onRename });
    click('a1');
    key('F2');
    const input = row('a1')!.querySelector('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Novo');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(items[0].item![0].name).toBe('Novo');
    undoKey();
    expect(items[0].item![0].name).toBe('a1');
    expect(onRename.mock.calls).toEqual([['a1', 'Novo'], ['a1', 'a1']]);
  });

  it('não desfaz aqui o que foi feito em outro workspace', () => {
    render({ workspaceKey: 'w1' });
    click('a1');
    key('d', { ctrlKey: true });
    const before = ids();
    render({ workspaceKey: 'w2' });
    undoKey();
    expect(ids()).toBe(before);
    expect(lastToast()).toBe('Nothing to undo in the tree');
  });

  it('não chega ao Ctrl+Z da request', () => {
    const onWindow = vi.fn();
    window.addEventListener('keydown', onWindow);
    click('a1');
    undoKey();
    window.removeEventListener('keydown', onWindow);
    expect(onWindow).not.toHaveBeenCalled();
  });
});

describe('árvore: Alt+↑/↓', () => {
  it('move entre os irmãos, para na ponta, e um Ctrl+Z desfaz todos os passos', () => {
    const start = ids();
    click('a1');
    key('ArrowDown', { altKey: true });
    key('ArrowDown', { altKey: true, repeat: true });
    key('ArrowDown', { altKey: true });
    expect(ids(items[0].item)).toBe('a2 a3 a1');
    expect(current()).toBe('tree-row-a1');
    expect(toasts).toEqual([]);
    key('ArrowUp', { altKey: true });
    expect(ids(items[0].item)).toBe('a2 a1 a3');
    undoKey();
    expect(ids()).toBe(start);
  });

  it('com vários selecionados, avisa e não move', () => {
    const start = ids();
    click('a1');
    click('a2', { ctrlKey: true });
    click('a1', { ctrlKey: true });
    expect(selected()).toEqual(['a1', 'a2']);
    key('ArrowDown', { altKey: true });
    expect(ids()).toBe(start);
    expect(lastToast()).toMatch(/single item/);
  });
});

describe('árvore: tecla segurada', () => {
  it('Ctrl+D e Ctrl+V não se repetem; as setas sim', () => {
    click('a1');
    key('d', { ctrlKey: true });
    const once = ids();
    key('d', { ctrlKey: true, repeat: true });
    expect(ids()).toBe(once);
    key('c', { ctrlKey: true });
    key('v', { ctrlKey: true, repeat: true });
    expect(ids()).toBe(once);
    click('a1');
    key('ArrowDown', { repeat: true });
    expect(current()).not.toBe('tree-row-a1');
  });
});

describe('árvore: busca', () => {
  it('sem acento acha e destaca; Enter abre a primeira request que casa', async () => {
    items = [folder('A', [request('r1', { name: 'Login' }), request('r2', { name: 'Criar Cotação' })])];
    const onRequestSelect = vi.fn();
    render({ onRequestSelect });
    const input = type('cotacao');
    expect(row('r1')).toBeNull();
    expect(row('r2')!.querySelector('mark')!.textContent).toBe('Cotação');
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect(onRequestSelect).toHaveBeenCalledTimes(1);
    expect(onRequestSelect.mock.calls[0][0]).toMatchObject({ id: 'r2' });
    await frame();
    expect(current()).toBe('tree-row-r2');
  });
});
