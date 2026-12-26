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

// O arraste do dnd-kit não roda sem layout: os eventos dele saem daqui.
const dnd = vi.hoisted(() => ({ current: {} as Record<string, (e: unknown) => void> }));
vi.mock('@dnd-kit/core', async importOriginal => {
  const real = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...real,
    DndContext: (props: Record<string, never>) => {
      dnd.current = props;
      return React.createElement(real.DndContext, props);
    },
  };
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

const confirmDelete = (id: string) => {
  click(id);
  key('Delete');
  act(() => [...document.querySelectorAll('button')].filter(b => b.textContent === 'Delete').at(-1)!.click());
};
const press = (text: RegExp) =>
  act(() => [...document.querySelectorAll('button')].find(b => text.test(b.textContent?.trim() ?? ''))!.click());
const menuItem = (text: RegExp) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [data-menu-item]')].find(b => text.test(b.textContent ?? ''))!;
const redoKey = () => key('z', { ctrlKey: true, shiftKey: true });
/** O nome no lugar do id nos itens criados (ids aleatórios). */
const names = (list: CollectionItem[] = items): string =>
  list.map(i => (i.item?.length ? `${i.name}(${names(i.item)})` : i.name)).join(' ');

/** Faz, desfaz, refaz e desfaz de novo: cada ida e volta tem que dar no mesmo. */
async function roundTrip(action: () => void | Promise<void>) {
  const before = JSON.stringify(items);
  await action();
  const after = JSON.stringify(items);
  expect(after).not.toBe(before);
  undoKey();
  expect(JSON.stringify(items)).toBe(before);
  redoKey();
  expect(JSON.stringify(items)).toBe(after);
  expect(lastToast()).toMatch(/^Redone: /);
  undoKey();
  expect(JSON.stringify(items)).toBe(before);
}

describe('árvore: refazer (Ctrl+Shift+Z, Ctrl+Y)', () => {
  it('excluir', () => roundTrip(() => confirmDelete('a2')));
  it('duplicar', () => roundTrip(() => { click('a1'); key('d', { ctrlKey: true }); }));
  it('copiar e colar', () => roundTrip(() => { click('a1'); key('c', { ctrlKey: true }); click('b1'); key('v', { ctrlKey: true }); }));
  it('recortar e colar vários', () =>
    roundTrip(() => {
      click('a1');
      click('a1', { ctrlKey: true });
      click('a3', { ctrlKey: true });
      key('x', { ctrlKey: true });
      click('b1');
      key('v', { ctrlKey: true });
      expect(ids()).toBe('A(a2) B(b1 a1 a3) C(C1)');
    }));
  it('favoritar', () => roundTrip(() => { click('a3'); key('f'); }));
  it('Alt+↓ duas vezes: volta pro último lugar', () =>
    roundTrip(() => {
      click('a1');
      key('ArrowDown', { altKey: true });
      key('ArrowDown', { altKey: true });
      expect(ids(items[0].item)).toBe('a2 a3 a1');
    }));
  it('numerar, com as abas', async () => {
    const onRename = vi.fn();
    render({ onRename });
    await roundTrip(() => {
      act(() => { row('A')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
      act(() => menuItem(/^Number/).click());
      click('a1');
    });
    expect(onRename.mock.calls.filter(c => c[0] === 'a1').map(c => c[1])).toEqual(['01 - a1', 'a1', '01 - a1', 'a1']);
  });
  it('renomear, com as abas', async () => {
    const onRename = vi.fn();
    render({ onRename });
    await roundTrip(() => {
      click('a1');
      key('F2');
      const input = row('a1')!.querySelector('input')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Novo');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    });
    expect(onRename.mock.calls.map(c => c[1])).toEqual(['Novo', 'a1', 'Novo', 'a1']);
  });
  it('marcador: num item e no catálogo', async () => {
    const flaky = { id: 'm1', name: 'flaky', color: '#f00' };
    items = [folder('A', [request('a1', { markers: ['m1'] })])];
    let catalog: unknown[] = [flaky];
    const onMarkersChange = (next: unknown[]) => { catalog = next; render({ markers: next }); };
    render({ markers: catalog, onMarkersChange });
    click('a1');
    await roundTrip(async () => {
      key('m');
      await frame();
      act(() => menuItem(/^Manage markers/).click());
      await frame();
      act(() => document.querySelector<HTMLElement>('button[title="Delete"]')!.click());
      press(/^Delete$/);
      expect(catalog).toEqual([]);
    });
    expect(catalog).toEqual([flaky]);
    redoKey();
    expect(catalog).toEqual([]);
  });

  it('Ctrl+Y também; uma ação nova esvazia; sem nada a refazer, avisa', () => {
    click('a1');
    key('d', { ctrlKey: true });
    const duplicated = ids();
    undoKey();
    key('y', { ctrlKey: true });
    expect(ids()).toBe(duplicated);
    undoKey();
    key('ArrowDown', { altKey: true });
    const moved = ids();
    redoKey();
    expect(ids()).toBe(moved);
    expect(lastToast()).toBe('Nothing to redo in the tree');
  });

  it('um passo de Alt+seta juntado ao anterior também esvazia', () => {
    click('a1');
    key('ArrowDown', { altKey: true });
    key('d', { ctrlKey: true });
    undoKey();
    click('a1');
    key('ArrowDown', { altKey: true });
    redoKey();
    expect(lastToast()).toBe('Nothing to redo in the tree');
  });

  it('excluir refeito leva o que foi salvo no meio-tempo, e o desfazer traz', () => {
    confirmDelete('a2');
    undoKey();
    items = [{ ...items[0], item: items[0].item!.map(i => (i.id === 'a2' ? { ...i, description: 'salvo' } : i)) }, ...items.slice(1)];
    render();
    redoKey();
    expect(row('a2')).toBeNull();
    expect(current()).toBe('tree-row-a1');
    undoKey();
    expect(items[0].item![1]).toMatchObject({ id: 'a2', description: 'salvo' });
  });

  it('o Undo do toast também pode ser refeito', () => {
    confirmDelete('a2');
    const deleted = ids();
    undo('Deleted "a2"');
    redoKey();
    expect(ids()).toBe(deleted);
  });
});

describe('árvore: Ctrl+D com seleção', () => {
  it('duplica todos, cada um abaixo do seu, e seleciona as cópias', () => {
    const start = ids();
    click('a1');
    click('a1', { ctrlKey: true });
    click('a3', { ctrlKey: true });
    key('d', { ctrlKey: true });
    expect(names()).toBe('A(a1 a1 a2 a3 a3) B(b1) C(C1)');
    const copies = [items[0].item![1].id, items[0].item![4].id];
    expect(selected()).toEqual(copies);
    expect(current()).toBe(`tree-row-${copies[0]}`);
    undoKey();
    expect(ids()).toBe(start);
  });
});

describe('árvore: Shift+Home e Shift+End', () => {
  it('selecionam da linha atual até a ponta', () => {
    click('a2');
    key('End', { shiftKey: true });
    expect(selected()).toEqual(['a2', 'a3', 'B', 'b1', 'C']);
    key('Home', { shiftKey: true });
    expect(selected()).toEqual(['A', 'a1', 'a2']);
    key('End');
    expect(current()).toBe('tree-row-C');
  });
});

describe('árvore: favoritar com a tecla F', () => {
  it('a tela acompanha o item que volta pro lugar de antes', () => {
    const [first, ...rest] = Array.from({ length: 60 }, (_, i) => request(`r${i}`));
    items = [folder('A', [{ ...first, starred: true, starredAfterId: 'r59' }, ...rest])];
    render();
    const el = treeEl();
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 220 });
    el.scrollTo = ((o: { top: number }) => { el.scrollTop = o.top; }) as never;
    click('A');
    key('ArrowRight');
    click('r0');
    key('f');
    expect(items[0].item![59].id).toBe('r0');
    expect(el.scrollTop).toBeGreaterThan(1000);
    undoKey();
    expect(el.scrollTop).toBeLessThanOrEqual(22);
  });
});

describe('árvore: soltar no espaço vazio', () => {
  // Linhas: A a1 a2 a3 B b1 C = 7 × 22px; o vazio começa em 154.
  function drag(id: string, y: number) {
    treeEl().getBoundingClientRect = () => ({ top: 0, bottom: 400, left: 0, right: 300, width: 300, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    act(() => dnd.current.onDragStart({ active: { id }, activatorEvent: { clientX: 50 } }));
    const move = new Event('pointermove') as Event & { clientX: number; clientY: number };
    Object.assign(move, { clientX: 50, clientY: y });
    act(() => { window.dispatchEvent(move); });
    const blocked = document.body.classList.contains('tree-drag-blocked');
    act(() => dnd.current.onDragEnd({ active: { id } }));
    return blocked;
  }

  it('pasta vai pro fim da árvore, de qualquer nível', () => {
    expect(drag('A', 300)).toBe(false);
    expect(ids()).toBe('B(b1) C(C1) A(a1 a2 a3)');
    undoKey();
    click('C');
    expect(drag('C1', 300)).toBe(false);
    expect(ids()).toBe('A(a1 a2 a3) B(b1) C C1');
  });

  it('request não vai pra raiz, e a última collection já está no fim', () => {
    const start = ids();
    expect(drag('a1', 300)).toBe(true);
    expect(drag('C', 300)).toBe(true);
    expect(ids()).toBe(start);
  });
});
