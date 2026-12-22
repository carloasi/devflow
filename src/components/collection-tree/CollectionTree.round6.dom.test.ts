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

const confirmDelete = (id: string) => {
  click(id);
  key('Delete');
  act(() => [...document.querySelectorAll('button')].filter(b => b.textContent === 'Delete').at(-1)!.click());
};
const rightClick = (el: Element) =>
  act(() => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
const press = (text: RegExp) =>
  act(() => [...document.querySelectorAll('button')].find(b => text.test(b.textContent?.trim() ?? ''))!.click());
const menuItem = (text: RegExp) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [data-menu-item]')].find(b => text.test(b.textContent ?? ''))!;

describe('árvore: Ctrl+Z vale pra toda ação da árvore', () => {
  // Antes: a ação sem registro era pulada e o Ctrl+Z desfazia a de antes dela.
  it('favoritar: volta a estrela e a posição; só depois a exclusão', () => {
    const start = ids();
    confirmDelete('a3');
    click('a2');
    key('f');
    expect(ids(items[0].item)).toBe('a2 a1');
    undoKey();
    expect(lastToast()).toBe('Undone: Added "a2" to Favorites');
    expect(ids(items[0].item)).toBe('a1 a2');
    expect(items[0].item![1]).not.toHaveProperty('starred');
    expect(items[0].item![1]).not.toHaveProperty('starredAfterId');
    undoKey();
    expect(ids()).toBe(start);
  });

  it('desfavoritar: volta favorita, no topo', () => {
    click('a3');
    key('f');
    key('f');
    expect(ids(items[0].item)).toBe('a1 a2 a3');
    undoKey();
    expect(ids(items[0].item)).toBe('a3 a1 a2');
    expect(items[0].item![0]).toMatchObject({ starred: true, starredAfterId: 'a2' });
  });

  it.each([
    ['New Collection', true, 'Undone: Created a collection'],
    ['importada', false, 'Undone: Imported a collection'],
  ])('%s sai da árvore', (_name, rename, message) => {
    const start = ids();
    render({ createdCollection: null });
    items = [...items, folder('NOVA')];
    render({ createdCollection: { id: 'NOVA', nonce: 1, rename } });
    undoKey();
    expect(ids()).toBe(start);
    expect(lastToast()).toBe(message);
  });

  it('o teclado continua na árvore quando a linha com o foco é a que some', async () => {
    items = [...items, folder('NOVA')];
    render({ createdCollection: { id: 'NOVA', nonce: 1, rename: true } });
    const input = row('NOVA')!.querySelector('input')!;
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await frame();
    expect(row('NOVA')!.contains(document.activeElement)).toBe(true);
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); });
    await frame();
    expect(row('NOVA')).toBeNull();
    expect(document.activeElement).toBe(treeEl());
    expect(current()).toBe('tree-row-C');
  });

  it('collection importada e editada depois fica', () => {
    items = [...items, folder('NOVA')];
    render({ createdCollection: { id: 'NOVA', nonce: 1, rename: false } });
    items = items.map(i => (i.id === 'NOVA' ? { ...i, item: [request('x')] } : i));
    render();
    undoKey();
    expect(ids()).toContain('NOVA(x)');
    expect(lastToast()).toMatch(/^Not undone/);
  });

  it('marcador: tirar de um item, e apagar do catálogo', async () => {
    const flaky = { id: 'm1', name: 'flaky', color: '#f00' };
    items = [folder('A', [request('a1', { markers: ['m1'], markerNotes: { m1: 'nota' } }), request('a2', { markers: ['m1'] })])];
    const onMarkersChange = vi.fn((next: unknown[]) => render({ markers: next }));
    render({ markers: [flaky], onMarkersChange });
    const before = JSON.stringify(items);

    act(() => row('a1')!.querySelector<HTMLElement>('button[title^="flaky"]')!.click());
    press(/^Remove from this item/);
    press(/^Remove, and the note/);
    expect(items[0].item![0].markers ?? []).toEqual([]);
    click('a1');
    undoKey();
    expect(JSON.stringify(items)).toBe(before);
    expect(lastToast()).toBe('Undone: Changed the markers of "a1"');

    // Do catálogo: voltam as marcas e o próprio marcador.
    key('m');
    await frame();
    act(() => menuItem(/^Manage markers/).click());
    await frame();
    act(() => document.querySelector<HTMLElement>('button[title^="Delete"], button[aria-label^="Delete"]')!.click());
    press(/^Delete$/);
    expect(onMarkersChange).toHaveBeenLastCalledWith([]);
    expect(items[0].item![1].markers ?? []).toEqual([]);
    undoKey();
    expect(JSON.stringify(items)).toBe(before);
    expect(onMarkersChange).toHaveBeenLastCalledWith([flaky]);
  });

  it('example criado pelo menu sai', async () => {
    const start = ids();
    const onAddExampleItem = vi.fn();
    render({ onAddExampleItem });
    click('a1');
    key('F10', { shiftKey: true });
    await frame();
    act(() => menuItem(/^Add Example/).click());
    expect(onAddExampleItem).toHaveBeenCalledTimes(1);
    expect(ids()).not.toBe(start);
    undoKey();
    expect(ids()).toBe(start);
    expect(lastToast()).toBe('Undone: Created an example');
  });
});

describe('árvore: clique na linha inteira', () => {
  const label = (id: string) => [...row(id)!.querySelectorAll('span')].find(s => s.textContent === 'GET')!;
  const icon = (id: string) => row(id)!.querySelector('svg.lucide-folder, svg.lucide-layers')!;
  const clickOn = (el: Element, init: MouseEventInit = {}) =>
    act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, ...init })); });

  it('o método abre a request (uma vez só), e o ícone abre e fecha a pasta', () => {
    const onRequestSelect = vi.fn();
    render({ onRequestSelect });
    clickOn(label('a1'));
    expect(onRequestSelect).toHaveBeenCalledTimes(1);
    click('a1');
    expect(onRequestSelect).toHaveBeenCalledTimes(2);
    clickOn(icon('C'));
    expect(row('C1')).not.toBeNull();
    clickOn(icon('C'));
    expect(row('C1')).toBeNull();
  });

  it('Ctrl+Click no método seleciona; escolhendo pasta, o ícone escolhe', () => {
    clickOn(label('a1'), { ctrlKey: true });
    expect(selected()).toEqual(['a1']);
    const onPickFolder = vi.fn();
    render({ folderPickMode: true, onPickFolder });
    clickOn(icon('C'));
    expect(onPickFolder.mock.calls).toEqual([['C']]);
  });

  it('estrela, botões e menu da linha não abrem a request', async () => {
    const onRequestSelect = vi.fn();
    render({ onRequestSelect });
    clickOn(row('a1')!.querySelector('button[title="Add to Favorites"]')!);
    click('a2');
    onRequestSelect.mockClear();
    key('F10', { shiftKey: true });
    await frame();
    act(() => menuItem(/^Duplicate/).click());
    expect(onRequestSelect).not.toHaveBeenCalled();
  });

  it('duplo-clique no chevron não abre o renomear', () => {
    const chevron = row('A')!.querySelector('button')!;
    act(() => { chevron.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(row('A')!.querySelector('input')).toBeNull();
    act(() => { icon('A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(row('A')!.querySelector('input')).not.toBeNull();
  });
});

describe('árvore: teclado e avisos', () => {
  it('PageDown e PageUp andam uma tela de linhas', () => {
    Object.defineProperty(treeEl(), 'clientHeight', { configurable: true, value: 88 });
    click('a1');
    key('PageDown');
    expect(current()).toBe('tree-row-B');
    key('PageDown');
    expect(current()).toBe('tree-row-C');
    key('PageUp');
    expect(current()).toBe('tree-row-a3');
  });

  it('apagar a primeira linha deixa o foco na seguinte, não na da aba aberta', async () => {
    render({ activeRequestId: 'b1' });
    confirmDelete('A');
    await frame();
    expect(current()).toBe('tree-row-B');
  });

  it('colar uma pasta nela mesma, ou numa de dentro, diz o motivo', () => {
    click('C');
    key('x', { ctrlKey: true });
    key('v', { ctrlKey: true });
    expect(lastToast()).toMatch(/^Can't move a folder into itself/);
    click('C1');
    key('v', { ctrlKey: true });
    expect(lastToast()).toMatch(/^Can't move a folder into itself/);
  });

  it('escolhendo uma pasta, o clique direito no vazio não abre menu', () => {
    rightClick(treeEl());
    expect(menuItem(/^Paste/)).toBeTruthy();
    act(() => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    key('Escape');
    act(() => root.unmount());
    root = createRoot(container);
    render({ folderPickMode: true });
    rightClick(treeEl());
    expect(menuItem(/^Paste/)).toBeUndefined();
  });
});

describe('topo da árvore', () => {
  it('favoritos num menu pelo chip; escolher fecha o menu', () => {
    items = [folder('C', [request('a1', { starred: true })])];
    render();
    expect(container.querySelector('[role="menu"]')).toBeNull();
    const chip = container.querySelector<HTMLButtonElement>('button[title="Favorites"]')!;
    expect(chip.textContent).toBe('1');
    act(() => chip.click());
    act(() => container.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });

  it('collection com ícone próprio; pasta continua com o de pasta', () => {
    items = [folder('C', [folder('F', [request('a1')])])];
    render();
    expect(row('C')!.querySelector('svg.lucide-layers')).not.toBeNull();
  });
});

describe('linha da collection e caminho da aba', () => {
  it('o ponto de "não enviado" da collection fica logo depois do nome', () => {
    items = [folder('C', [request('a1')])];
    render({ pendingPushIds: new Set(['C']) });
    const dot = row('C')!.querySelector('[data-tree-collection-dot]')!;
    expect(dot).not.toBeNull();
    expect(row('C')!.querySelector('[data-tree-sync-slot] .rounded-full')).toBeNull();
    const name = [...row('C')!.querySelectorAll('button')].find(b => b.textContent === 'C')!;
    expect(name.nextElementSibling).toBe(dot);
  });

  it('o caminho vai só até a pasta — a request (com o método) já aparece editável no cabeçalho da aba', () => {
    items = [folder('C', [folder('Auth', [request('Auth2', { method: 'POST' })])])];
    render({ activeRequestId: 'Auth2' });
    const buttons = [...container.querySelectorAll('nav[aria-label="Open item location"] button')];
    expect(buttons.map(b => b.textContent)).toEqual(['C', 'Auth']);
  });
});

describe('collection presa no topo', () => {
  it('aparece ao rolar dentro de uma collection aberta e some de volta no topo', () => {
    const many = Array.from({ length: 20 }, (_, i) => request(`r${i}`));
    items = [folder('C', many), folder('D', [request('d1')])];
    render();
    act(() => row('C')!.querySelector<HTMLElement>('svg.lucide-layers')!.parentElement!.click());
    const tree = container.querySelector<HTMLElement>('[role="tree"]')!;
    const scrollTo = (top: number) => act(() => { tree.scrollTop = top; tree.dispatchEvent(new Event('scroll')); });
    scrollTo(5 * 22);
    expect(container.querySelector('[data-tree-sticky]')?.textContent).toBe('C');
    scrollTo(0);
    expect(container.querySelector('[data-tree-sticky]')).toBeNull();
  });
});
