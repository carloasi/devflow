// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

import { CollectionTree } from './CollectionTree';

// Bug relatado: com o filtro de marcador ativo, colar uma cópia numa pasta
// (marcada, com filhos sem o marcador) fazia o resto da pasta sumir — só a
// cópia recém-colada ficava. A causa raiz está coberta em markers.test.ts
// ("pasta marcada + um filho revelado"); este teste só confere ponta a ponta.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = [], extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children, ...extra }) as CollectionItem;
const request = (id: string, extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET', ...extra }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
let items: CollectionItem[];
const onUpdateItems = vi.fn((next: CollectionItem[]) => {
  items = next;
  render();
});
const markers = [{ id: 'm1', name: 'smoke', color: '#22c55e' }];

function render() {
  act(() => {
    root.render(React.createElement(CollectionTree, { items, onUpdateItems, markers }));
  });
}

const row = (id: string) => container.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const nameButton = (id: string) => row(id)!.querySelector('button[title]') as HTMLButtonElement;
const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
const buttonByTitle = (title: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button[title]')].find(b => b.title === title);

function click(id: string) {
  const btn = nameButton(id);
  act(() => {
    row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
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

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C', 'Other']));
  // A pasta "C" tem o marcador — os filhos não. É o caso que quebrava.
  items = [
    folder('C', [request('x1'), request('x2')], { markers: ['m1'] }),
    folder('Other', [request('src', { markers: ['m1'] })]),
  ];
  onUpdateItems.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('colar com o filtro de marcador ativo', () => {
  it('não esconde os outros itens de uma pasta marcada', () => {
    act(() => buttonByTitle('Filter by "smoke"')!.click());
    expect(row('x1')).not.toBeNull();
    expect(row('x2')).not.toBeNull();

    click('src');
    focusTree();
    key('c', { ctrlKey: true });
    click('C');
    focusTree();
    key('v', { ctrlKey: true });

    // Os dois que já estavam na pasta continuam, além da cópia nova.
    expect(row('x1')).not.toBeNull();
    expect(row('x2')).not.toBeNull();
    const pastedId = items[0].item!.map(i => i.id).find(id => id !== 'x1' && id !== 'x2');
    expect(pastedId).toBeTruthy();
    expect(row(pastedId!)).not.toBeNull();
  });
});
