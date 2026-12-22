// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

import { CollectionTree } from './CollectionTree';
import { isRequestShortcut } from '@/lib/requestShortcuts';

// Ir até um item (achado do scanner, breadcrumb, Favoritos) com a busca ou
// o filtro de marcador ativo: o item tem que aparecer na árvore.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = [], extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children, ...extra }) as CollectionItem;
const request = (id: string, extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET', ...extra }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
const onRequestSelect = vi.fn();

function render(items: CollectionItem[], extra: Record<string, unknown> = {}) {
  act(() => {
    root.render(React.createElement(CollectionTree, { items, onUpdateItems: () => {}, onRequestSelect, ...extra } as never));
  });
}
const row = (id: string) => container.querySelector<HTMLElement>(`[data-tree-row="${id}"]`);
function typeSearch(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder^="Filter"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const buttonByTitle = (title: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button[title]')].find(b => b.title === title);

beforeEach(() => {
  localStorage.clear();
  onRequestSelect.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('ir até um item com filtro ativo', () => {
  it('achado do scanner (focusRequest) com a busca ativa: a linha aparece', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    const items = [folder('C', [request('pay'), request('other')])];
    render(items);
    typeSearch('pay');
    expect(row('other')).toBeNull();

    render(items, { focusRequest: { id: 'other', nonce: 1 } });
    expect(row('other')).not.toBeNull();
    expect(onRequestSelect).toHaveBeenCalledTimes(1);
  });

  it('breadcrumb com o filtro de marcador ativo: a linha aparece', () => {
    const markers = [{ id: 'm1', name: 'smoke', color: '#22c55e' }];
    const items = [folder('C', [request('marked', { markers: ['m1'] }), request('open', { name: 'Open req' })])];
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    render(items, { markers, activeRequestId: 'open' });
    act(() => buttonByTitle('Filter by "smoke"')!.click());
    expect(row('open')).toBeNull();

    // A request em si não tem mais o próprio segmento no caminho (seu nome já
    // aparece, editável, no cabeçalho da aba) — clicar na pasta ainda traz a
    // aba aberta de volta, mesmo escondida pelo filtro de marcador.
    const crumb = container.querySelector<HTMLButtonElement>('nav[aria-label="Open item location"] button[title="C"]')!;
    act(() => crumb.click());
    expect(row('open')).not.toBeNull();
  });
});

describe('Move pelo menu de contexto com a busca ativa', () => {
  let items: CollectionItem[];
  function mountMovable(tree: CollectionItem[]) {
    items = tree;
    const draw = () => render(items, { onUpdateItems: (next: CollectionItem[]) => { items = next; draw(); } });
    draw();
  }
  const visibleOrder = () =>
    [...container.querySelectorAll('[data-tree-row]')].map(r => r.getAttribute('data-tree-row')).join(',');
  const menuButton = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('button[data-menu-item]')].find(b => b.textContent?.trim().startsWith(text));
  function moveVia(id: string, label: string) {
    act(() => {
      row(id)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    });
    act(() => menuButton('Move')!.click());
    act(() => menuButton(label)!.click());
  }

  it('Move up passa o vizinho que está na tela, não um escondido', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    mountMovable([folder('C', [request('pay1'), request('other'), request('pay2')])]);
    typeSearch('pay');
    moveVia('pay2', 'Move up');
    expect(visibleOrder()).toBe('C,pay2,pay1');
  });

  it('Move to bottom vai para depois do último que está na tela', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    mountMovable([folder('C', [request('pay1'), request('pay2'), request('other')])]);
    typeSearch('pay');
    moveVia('pay1', 'Move to bottom');
    expect(items[0].item!.map(i => i.id)).toEqual(['pay2', 'pay1', 'other']);
  });

  it('já é o último na tela: Move down fica desabilitado', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    mountMovable([folder('C', [request('pay1'), request('pay2'), request('other')])]);
    typeSearch('pay');
    act(() => {
      row('pay2')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    });
    act(() => menuButton('Move')!.click());
    expect(menuButton('Move down')!.disabled).toBe(true);
  });
});

describe('descrição de um example pelo menu "..."', () => {
  it('depois de salvar, reabrir o menu mostra a lista, não o editor', () => {
    const markers = [{ id: 'm1', name: 'smoke', color: '#22c55e' }];
    let items: CollectionItem[] = [
      folder('C', [request('r', { item: [{ id: 'ex', name: 'ex', type: 'example', markers: ['m1'] } as CollectionItem] })]),
    ];
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C', 'r']));
    const draw = () => render(items, { markers, onUpdateItems: (next: CollectionItem[]) => { items = next; draw(); } });
    draw();
    const openMenu = () =>
      act(() => {
        row('ex')!.querySelector('button[title^="More actions"]')!.dispatchEvent(
          new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' })
        );
      });
    const menuItem = (text: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.includes(text));

    openMenu();
    act(() => menuItem('Add description')!.click());
    const textarea = document.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'hello');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Save')!.click());
    expect(items[0].item![0].item![0].description).toBe('hello');

    openMenu();
    expect(document.querySelector('textarea')).toBeNull();
    expect(menuItem('Rename')).toBeDefined();
  });
});

describe('renomear com a busca ativa', () => {
  it('o item renomeado continua à vista e com o foco, mesmo sem casar mais', () => {
    let items: CollectionItem[] = [folder('C', [request('p', { name: 'pay' }), request('p2', { name: 'pay two' })])];
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    const draw = () => render(items, { onUpdateItems: (next: CollectionItem[]) => { items = next; draw(); } });
    draw();
    typeSearch('pay');

    act(() => {
      row('p')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      (row('p')!.querySelector('button[title]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    });
    const tree = container.querySelector<HTMLElement>('[role="tree"]')!;
    act(() => {
      tree.focus();
      tree.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
    });
    const input = row('p')!.querySelector('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'checkout');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));

    expect(items[0].item![0].name).toBe('checkout');
    expect(row('p')).not.toBeNull();
    expect(tree.getAttribute('aria-activedescendant')).toContain('p');
  });
});

describe('clique direito com vários selecionados', () => {
  it('não oferece Move (ele moveria só o item clicado)', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C']));
    render([folder('C', [request('a'), request('b'), request('c')])]);
    const click = (id: string, ctrlKey = false) =>
      act(() => {
        row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey }));
        (row(id)!.querySelector('button[title]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, ctrlKey }));
      });
    const rightClick = (id: string) =>
      act(() => {
        row(id)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      });
    const labels = () => [...document.querySelectorAll('button[data-menu-item]')].map(b => b.textContent?.trim() ?? '');

    rightClick('c');
    expect(labels().some(l => l.startsWith('Move'))).toBe(true);
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

    click('b', true);
    click('c', true);
    rightClick('c');
    expect(labels().some(l => l.startsWith('Delete 2 items'))).toBe(true);
    expect(labels().some(l => l.startsWith('Move'))).toBe(false);
  });
});

describe('atalhos da request aberta', () => {
  it('Ctrl+Z na busca e Ctrl+Enter na descrição não são dela', () => {
    localStorage.setItem('devflow_tree_expanded', JSON.stringify(['C', 'r']));
    const ex = { id: 'ex', name: 'ex', type: 'example', markers: ['m1'] } as CollectionItem;
    render([folder('C', [request('r', { item: [ex] })])], { markers: [{ id: 'm1', name: 'smoke', color: '#22c55e' }] });
    const answers: boolean[] = [];
    const listener = (e: Event) => answers.push(isRequestShortcut(e));
    window.addEventListener('keydown', listener);
    const press = (el: Element, key: string) =>
      act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })); });

    press(container.querySelector('input[placeholder^="Filter"]')!, 'z');
    act(() => {
      row('ex')!.querySelector('button[title^="More actions"]')!.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' })
      );
    });
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.includes('Add description'))!.click());
    press(document.querySelector('textarea')!, 'Enter');
    window.removeEventListener('keydown', listener);
    expect(answers).toEqual([false, false]);
  });
});
