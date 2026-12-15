// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

// Os avisos (e o Undo que vem neles) são o que estes testes conferem.
const toasts: Array<{ kind: string; msg: string; opts?: { action?: { onClick: () => void } } }> = [];
vi.mock('sonner', () => {
  const make = (kind: string) => (msg: string, opts?: never) => {
    toasts.push({ kind, msg, opts });
  };
  return {
    toast: Object.assign(make('default'), {
      success: make('success'),
      error: make('error'),
      warning: make('warning'),
      info: make('info'),
    }),
  };
});

import { CollectionTree } from './CollectionTree';
import { findNodeById, patchNode } from './utils/tree.utils';

// Numerar, excluir, colar um recorte: o Undo, a contagem do menu, o foco
// depois de excluir e os avisos de "Moved".

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;
const request = (id: string): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET' }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
let items: CollectionItem[];
const onUpdateItems = vi.fn((next: CollectionItem[]) => {
  items = next;
  render();
});

function render() {
  act(() => {
    root.render(React.createElement(CollectionTree, { items, onUpdateItems }));
  });
}

const row = (id: string) => container.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const nameButton = (id: string) => row(id)!.querySelector('button[title]') as HTMLButtonElement;
const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
const menuButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button[data-menu-item]')].find(b =>
    b.textContent?.trim().startsWith(text)
  );

function click(id: string, mods: { ctrlKey?: boolean } = {}) {
  act(() => {
    row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ...mods }));
    nameButton(id).dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, ...mods }));
  });
}
function key(k: string, mods: { ctrlKey?: boolean } = {}) {
  act(() => {
    treeEl().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
}
function focusTree() {
  act(() => {
    treeEl().focus();
    treeEl().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
}
function rightClick(id: string) {
  act(() => {
    row(id)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  });
}
function pressMenu(text: string) {
  act(() => {
    menuButton(text)!.click();
  });
}
function typeSearch(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder^="Filter"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const childIds = (id: string) => findNodeById(items, id)!.item!.map(i => i.id);

function mount(tree: CollectionItem[], expanded: string[]) {
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(expanded));
  items = tree;
  render();
}

beforeEach(() => {
  localStorage.clear();
  toasts.length = 0;
  onUpdateItems.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Number items', () => {
  it('o Undo devolve os nomes sem desfazer o que foi editado depois', () => {
    mount([folder('C', [request('a'), request('b')]), folder('D', [request('x')])], ['C', 'D']);
    rightClick('C');
    pressMenu('Number items');
    expect(findNodeById(items, 'a')!.name).toBe('01 - a');

    act(() => onUpdateItems(patchNode(items, 'x', { name: 'x edited' })));
    act(() => toasts.find(t => t.msg.startsWith('Numbered'))!.opts!.action!.onClick());

    expect(findNodeById(items, 'a')!.name).toBe('a');
    expect(findNodeById(items, 'x')!.name).toBe('x edited');
  });

  it('com a busca ativa, conta todos os filhos da pasta, não só os que aparecem', () => {
    mount([folder('C', [request('pay 1'), request('other'), request('more')])], []);
    typeSearch('pay');
    rightClick('C');
    expect(menuButton('Number items')?.title).toContain('the 3 items');
  });
});

describe('excluir', () => {
  it('excluir a pasta com o foco num item dela leva o foco pra uma linha que ficou', () => {
    mount([folder('C', [request('a'), folder('Sub', [request('d1'), request('d2')]), request('z')])], ['C', 'Sub']);
    click('d2');
    focusTree();
    rightClick('Sub');
    pressMenu('Delete');
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter(b => b.textContent?.trim() === 'Delete')
      .pop()!;
    act(() => confirm.click());

    expect(findNodeById(items, 'Sub')).toBeUndefined();
    focusTree();
    expect(treeEl().getAttribute('aria-activedescendant')).toBe('tree-row-a');
  });
});

describe('colar um recorte', () => {
  it('colar no mesmo lugar não grava nada nem avisa "Moved"', () => {
    mount([folder('C', [request('a1'), request('a2'), request('a3')])], ['C']);
    click('a3');
    focusTree();
    key('x', { ctrlKey: true });
    click('C');
    focusTree();
    key('v', { ctrlKey: true });

    expect(onUpdateItems).not.toHaveBeenCalled();
    expect(toasts.filter(t => t.msg.startsWith('Moved'))).toEqual([]);
    expect(toasts.filter(t => t.kind === 'warning' || t.kind === 'error')).toEqual([]);
  });

  it('o aviso "Moved" diz o nome do item que de fato mudou de lugar', () => {
    mount([folder('C', [request('a1'), request('a2'), request('a3')])], ['C']);
    click('a1', { ctrlKey: true });
    click('a3', { ctrlKey: true });
    focusTree();
    key('x', { ctrlKey: true });
    // Acima de a2: a1 já está lá, só a3 muda.
    rightClick('a2');
    pressMenu('Paste');
    pressMenu('Paste above');

    expect(childIds('C')).toEqual(['a1', 'a3', 'a2']);
    expect(toasts.filter(t => t.msg.startsWith('Moved')).map(t => t.msg)).toEqual(['Moved "a3"']);
    // a1 ficou parado, mas está no destino: não "deixou de ir".
    expect(toasts.filter(t => t.kind === 'warning')).toEqual([]);
  });

  it('o que não cabe no destino continua sendo avisado', () => {
    mount([folder('C', [folder('F'), request('r1')]), folder('D')], ['C']);
    click('F', { ctrlKey: true });
    click('r1', { ctrlKey: true });
    focusTree();
    key('x', { ctrlKey: true });
    // Colar no espaço vazio = raiz: a pasta vira collection, a request não cabe.
    act(() => {
      treeEl().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    });
    pressMenu('Paste');
    pressMenu('Paste at root');

    expect(items.map(i => i.id)).toEqual(['C', 'D', 'F']);
    expect(toasts.filter(t => t.kind === 'warning').map(t => t.msg)).toEqual([
      "1 item couldn't go there and stayed where it was.",
    ]);
  });
});
