// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [], importEnvironment: vi.fn() }),
}));

// O diálogo de cURL de verdade pede texto colado e mostra um preview; aqui
// só importa o que a árvore faz com a request que ele devolve.
vi.mock('../SlidePanel/ImportCurlDialog', () => ({
  ImportCurlDialog: ({ onImport }: { onImport: (r: unknown) => void }) =>
    React.createElement(
      'button',
      {
        'data-stub-import': '',
        onClick: () =>
          onImport({
            method: 'POST',
            url: 'https://x.test/orders',
            baseUrl: 'https://x.test/orders',
            headers: [],
            queryParams: [],
            body: null,
            bodyType: 'none',
          }),
      },
      'import'
    ),
}));

import { CollectionTree } from './CollectionTree';
import Sidebar from './Sidebar';
import { findNodeById } from './utils/tree.utils';

// O que acabou de ser criado (duplicado, importado, collection nova) aparece,
// recebe o foco e — quando é um nome em branco — já entra em rename, mesmo
// com a busca ativa ou dentro de uma pasta fechada.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;
const request = (id: string): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET' }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
let items: CollectionItem[];

const row = (id: string) => container.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
const activeRow = () => treeEl().getAttribute('aria-activedescendant');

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
function click(id: string) {
  act(() => {
    row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    (row(id)!.querySelector('button[title]') as HTMLButtonElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true, button: 0 })
    );
  });
}
function typeSearch(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder^="Filter"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function renderTree() {
  act(() => {
    root.render(
      React.createElement(CollectionTree, {
        items,
        onUpdateItems: (next: CollectionItem[]) => {
          items = next;
          renderTree();
        },
      })
    );
  });
}

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('duplicar', () => {
  it('Ctrl+D põe o foco na cópia', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    items = [folder('C', [request('a'), request('b')])];
    renderTree();
    click('a');
    focusTree();
    key('d', { ctrlKey: true });

    const copy = findNodeById(items, 'C')!.item![1];
    expect(copy.id).not.toBe('a');
    expect(copy.name).toBe('a');
    expect(activeRow()).toBe(`tree-row-${copy.id}`);
  });
});

describe('Import cURL', () => {
  it('a request importada aparece com a busca ativa e numa pasta fechada, com o foco nela', () => {
    items = [folder('C', [request('pay')])];
    renderTree();
    typeSearch('pay');
    // A busca abre a pasta; fechar de novo pra o import ter que reabrir.
    act(() => {
      (row('C')!.querySelector('button') as HTMLButtonElement).click();
    });
    expect(row('pay')).toBeNull();

    const trigger = row('C')!.querySelector<HTMLButtonElement>('button[title^="More actions"]')!;
    act(() => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
    });
    const importItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el =>
      el.textContent?.includes('Import cURL')
    )!;
    act(() => importItem.click());
    act(() => document.querySelector<HTMLButtonElement>('[data-stub-import]')!.click());

    const created = findNodeById(items, 'C')!.item!.find(i => i.name === 'POST /orders')!;
    expect(row(created.id)).not.toBeNull();
    focusTree();
    expect(activeRow()).toBe(`tree-row-${created.id}`);
  });
});

describe('New Collection', () => {
  function mountSidebar(initial: CollectionItem[]) {
    let collections = initial;
    const render = () =>
      act(() => {
        root.render(
          React.createElement(Sidebar, {
            collections,
            setCollections,
            onRequestSelect: () => {},
          } as never)
        );
      });
    const setCollections = (next: React.SetStateAction<CollectionItem[]>) => {
      collections = typeof next === 'function' ? next(collections) : next;
      render();
    };
    render();
    return { get collections() { return collections; } };
  }

  it('aparece mesmo com a busca ativa e já entra em rename', () => {
    const view = mountSidebar([folder('Alpha', [request('a1')])]);
    typeSearch('alp');
    act(() => container.querySelector<HTMLButtonElement>('button[title="New Collection"]')!.click());

    const created = view.collections[view.collections.length - 1];
    expect(created.name).toBe('New Collection');
    expect(row(created.id)).not.toBeNull();
    expect(row(created.id)!.querySelector('input')).not.toBeNull();
  });
});

describe('Import de collection', () => {
  it('a collection importada aparece com a busca ativa e recebe o foco', async () => {
    let collections = [folder('Alpha', [request('a1')])];
    const draw = () =>
      act(() => {
        root.render(React.createElement(Sidebar, { collections, setCollections, onRequestSelect: () => {} } as never));
      });
    const setCollections = (next: React.SetStateAction<CollectionItem[]>) => {
      collections = typeof next === 'function' ? next(collections) : next;
      draw();
    };
    draw();
    typeSearch('alp');

    const input = container.querySelector<HTMLInputElement>('input[type="file"][accept=".json,.har,.html"]')!;
    const json = JSON.stringify({
      info: { name: 'Imported', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [{ name: 'r', request: { method: 'GET', url: 'https://x.test' } }],
    });
    Object.defineProperty(input, 'files', { value: [new File([json], 'imported.json', { type: 'application/json' })] });
    const before = collections.length;
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // A leitura do arquivo é assíncrona: espera ela chegar, em vez de um
    // tempo fixo que, com a suíte inteira rodando, às vezes não bastava.
    for (let i = 0; i < 100 && collections.length === before; i++) {
      await act(async () => {
        await new Promise(r => setTimeout(r, 20));
      });
    }
    await act(async () => {
      await new Promise(r => setTimeout(r, 0));
    });

    const created = collections[collections.length - 1];
    expect(created.name).toBe('Imported');
    expect(row(created.id)).not.toBeNull();
    expect(row(created.id)!.querySelector('input')).toBeNull();
  });
});
