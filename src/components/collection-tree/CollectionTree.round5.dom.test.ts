// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { emptyGrpcRequest } from '@/app/types/Grpc';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

interface Toast {
  msg: string;
  opts?: { action?: { onClick: (e: { preventDefault: () => void }) => void } };
}
const toasts = vi.hoisted(() => [] as unknown[]) as Toast[];
vi.mock('sonner', () => {
  const make = () => (msg: string, opts?: Toast['opts']) => { toasts.push({ msg, opts }); };
  return { toast: Object.assign(make(), { success: make(), info: make(), error: make(), warning: make() }) };
});

import { CollectionTree } from './CollectionTree';
import { collectAllIds, removeNode } from './utils/tree.utils';
import { buildItemGrpcurl, buildItemUrl } from './utils/requestCopy';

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
const key = (k: string, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) =>
  act(() => { treeEl().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })); });
const undo = (startsWith: string) =>
  act(() => { toasts.find(t => t.msg.startsWith(startsWith))!.opts!.action!.onClick({ preventDefault: () => {} }); });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(['A', 'B']));
  toasts.length = 0;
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

describe('árvore: Undo sem a pasta de origem', () => {
  function cutTo(ids: string[], target: string) {
    ids.forEach((id, i) => click(id, { ctrlKey: i > 0 }));
    if (ids.length > 1) click(ids[0], { ctrlKey: true });
    key('x', { ctrlKey: true });
    click(target);
    key('v', { ctrlKey: true });
  }

  it('mover vários: os itens ficam onde estão, e o aviso diz por quê', () => {
    cutTo(['a1', 'a2'], 'B');
    items = removeNode(items, 'A');
    render();
    undo('Moved 2 items');
    expect([...collectAllIds(items)]).toEqual(['B', 'b1', 'a1', 'a2', 'C', 'C1']);
    expect(toasts.at(-1)!.msg).toMatch(/original folder no longer exists/);
  });

  it('com a pasta lá, volta tudo e não avisa nada', () => {
    const before = JSON.stringify(items);
    cutTo(['a1', 'a2'], 'B');
    undo('Moved 2 items');
    expect(JSON.stringify(items)).toBe(before);
    expect(toasts.at(-1)!.msg).toBe('Moved 2 items');
  });
});

describe('árvore: Number items', () => {
  it('avisa as abas do nome novo, e do antigo no Undo', () => {
    const onRename = vi.fn();
    render({ onRename });
    act(() => { row('A')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    act(() => [...document.querySelectorAll<HTMLElement>('[data-menu-item]')].find(b => b.textContent!.startsWith('Number'))!.click());
    expect(onRename.mock.calls).toEqual([['a1', '01 - a1'], ['a2', '02 - a2'], ['a3', '03 - a3']]);
    onRename.mockClear();
    undo('Numbered');
    expect(onRename.mock.calls).toEqual([['a1', 'a1'], ['a2', 'a2'], ['a3', 'a3']]);
  });
});

describe('árvore: linha atual', () => {
  it('"Collapse all" deixa a linha atual na pasta visível mais próxima', () => {
    click('b1');
    render({ collapseAllToken: 1 });
    expect(current()).toBe('tree-row-B');
    key('ArrowDown');
    expect(current()).toBe('tree-row-C');
  });

  it('← e depois Shift+↓ seleciona a partir da pasta', () => {
    click('a2');
    key('ArrowLeft');
    key('ArrowDown', { shiftKey: true });
    expect(selected()).toEqual(['A', 'a1']);
  });

  it('colar um recorte numa pasta fechada abre ela e vai até o item', () => {
    click('b1');
    key('x', { ctrlKey: true });
    act(() => { row('C')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); });
    key('v', { ctrlKey: true });
    expect(row('b1')).not.toBeNull();
    expect(current()).toBe('tree-row-b1');
  });
});

describe('árvore: Favoritos no modo "escolher pasta"', () => {
  it('a pasta é escolhida; a request não abre aba', () => {
    items = [folder('A', [folder('A1', [], { starred: true }), request('s', { starred: true })])];
    const onPickFolder = vi.fn();
    const onRequestSelect = vi.fn();
    render({ folderPickMode: true, onPickFolder, onRequestSelect });
    for (const title of ['A / A1', 'A / s']) {
      // O menu fecha a cada escolha: abre de novo pelo chip "★ N".
      if (!container.querySelector('[role="menu"]')) {
        act(() => container.querySelector<HTMLButtonElement>('button[title="Favorites"]')!.click());
      }
      act(() => [...container.querySelectorAll('button')].find(b => b.title === title)!.click());
    }
    expect(onPickFolder.mock.calls).toEqual([['A1']]);
    expect(onRequestSelect).not.toHaveBeenCalled();
  });
});

describe('copiar uma request gRPC', () => {
  const item = request('g', {
    method: undefined,
    protocol: 'grpc',
    grpc: { ...emptyGrpcRequest(), target: '{{host}}', useTls: false, method: 'orders.Orders/Get' },
  });

  it('copia o comando grpcurl e o endereço, com as variáveis', () => {
    expect(buildItemGrpcurl(item, { host: 'localhost:5001' })).toMatch(/^grpcurl -plaintext .*localhost:5001 orders\.Orders\/Get$/);
    expect(buildItemUrl(item, { host: 'localhost:5001' })).toBe('localhost:5001');
  });
});
