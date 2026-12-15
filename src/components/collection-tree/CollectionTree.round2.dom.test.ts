// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

import { CollectionTree } from './CollectionTree';

// Load Test com a busca ativa e o Export de um example, pelo menu "...".

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;
const request = (id: string, children?: CollectionItem[]): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET', ...(children ? { item: children } : {}) }) as CollectionItem;
const example = (id: string): CollectionItem =>
  ({ id, name: id, type: 'example' }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
let items: CollectionItem[];
const onLoadTestItem = vi.fn();

function render() {
  act(() => {
    root.render(React.createElement(CollectionTree, {
      items,
      onUpdateItems: (next: CollectionItem[]) => { items = next; render(); },
      onLoadTestItem,
    }));
  });
}

const row = (id: string) => container.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
function openMenu(id: string) {
  const trigger = row(id)!.querySelector<HTMLButtonElement>('button[title^="More actions"]')!;
  act(() => {
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
  });
}
const menuItem = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim().startsWith(text));
function typeSearch(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder^="Filter"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function mount(tree: CollectionItem[], expanded: string[]) {
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(expanded));
  items = tree;
  render();
}

beforeEach(() => {
  localStorage.clear();
  onLoadTestItem.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Load Test pelo menu "..."', () => {
  it('com a busca ativa, testa a pasta inteira, não só as requests que aparecem', () => {
    mount([folder('C', [request('pay'), request('other')])], ['C']);
    typeSearch('pay');
    expect(row('other')).toBeNull();

    openMenu('C');
    act(() => menuItem('Load Test')!.click());

    expect(onLoadTestItem).toHaveBeenCalledTimes(1);
    expect(onLoadTestItem.mock.calls[0][0].item.map((i: CollectionItem) => i.id)).toEqual(['pay', 'other']);
  });
});

describe('Export pelo menu "..."', () => {
  it('um example não oferece Export (sairia uma request sem a resposta salva)', () => {
    mount([folder('C', [request('r', [example('ex')])])], ['C', 'r']);
    openMenu('ex');
    expect(document.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0);
    expect(menuItem('Export')).toBeUndefined();
  });

  it('uma request continua oferecendo Export', () => {
    mount([folder('C', [request('r')])], ['C']);
    openMenu('r');
    expect(menuItem('Export')).toBeDefined();
  });
});

describe('Esc depois de Ctrl+X', () => {
  const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
  const nameButton = (id: string) => row(id)!.querySelector('button[title]') as HTMLButtonElement;
  function click(id: string) {
    act(() => {
      row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      nameButton(id).dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
  }
  function key(k: string, mods: { ctrlKey?: boolean } = {}) {
    act(() => {
      treeEl().focus();
      treeEl().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      treeEl().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
    });
  }
  const dimmed = (id: string) =>
    [row(id)!, ...row(id)!.querySelectorAll<HTMLElement>('*')].some(el => el.style?.opacity === '0.5');

  it('cancela o recorte: a linha volta ao normal e o Ctrl+V não move nada', () => {
    mount([folder('C', [request('a'), request('b')]), folder('D')], ['C', 'D']);
    click('a');
    key('x', { ctrlKey: true });
    expect(dimmed('a')).toBe(true);

    key('Escape');
    expect(dimmed('a')).toBe(false);

    const before = items;
    click('D');
    key('v', { ctrlKey: true });
    expect(items).toBe(before);
  });
});

describe('Open all requests com a busca ativa', () => {
  it('abre a pasta inteira, não só o que aparece', () => {
    const onOpenAllRequests = vi.fn();
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    items = [folder('C', [request('pay'), request('other')])];
    act(() => {
      root.render(React.createElement(CollectionTree, { items, onUpdateItems: () => {}, onOpenAllRequests }));
    });
    typeSearch('pay');
    act(() => {
      row('C')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    });
    const button = [...document.querySelectorAll<HTMLButtonElement>('button[data-menu-item]')].find(b =>
      b.textContent?.trim().startsWith('Open all requests')
    )!;
    expect(button.textContent).toContain('2');
    act(() => button.click());
    expect(onOpenAllRequests.mock.calls[0][0].map((i: CollectionItem) => i.id)).toEqual(['pay', 'other']);
  });
});

describe('Ctrl+V de uma cópia', () => {
  const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
  function click(id: string) {
    act(() => {
      row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      (row(id)!.querySelector('button[title]') as HTMLButtonElement).dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
  }
  function key(k: string, mods: { ctrlKey?: boolean } = {}) {
    act(() => {
      treeEl().focus();
      treeEl().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      treeEl().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
    });
  }
  const copyIn = (parentId: string, originalIds: string[]) =>
    items.flatMap(function walk(i): CollectionItem[] { return [i, ...(i.item ?? []).flatMap(walk)]; })
      .find(i => i.id === parentId)!.item!.find(c => !originalIds.includes(c.id))!;

  it('numa pasta fechada: abre a pasta e a cópia aparece', () => {
    mount([folder('C', [request('a'), folder('D', [request('z')])])], ['C']);
    click('a');
    key('c', { ctrlKey: true });
    click('D');
    key('v', { ctrlKey: true });
    const copy = copyIn('D', ['z']);
    expect(row(copy.id)).not.toBeNull();
  });

  it('com a busca ativa: a cópia aparece mesmo sem casar', () => {
    mount([folder('C', [request('pay'), folder('D', [request('pay too')])])], ['C', 'D']);
    typeSearch('pay');
    click('pay');
    key('c', { ctrlKey: true });
    typeSearch('too');
    click('D');
    key('v', { ctrlKey: true });
    const copy = copyIn('D', ['pay too']);
    expect(copy.name).toBe('pay');
    expect(row(copy.id)).not.toBeNull();
  });
});
