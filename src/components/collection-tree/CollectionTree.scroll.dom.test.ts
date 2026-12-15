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
vi.mock('sonner', () => {
  const make = () => (msg: string, opts?: Toast['opts']) => { toasts.push({ msg, opts }); };
  return { toast: Object.assign(make(), { success: make(), info: make(), error: make(), warning: make() }) };
});

const sortable = vi.hoisted(() => ({ disabled: new Map<string, unknown>() }));
vi.mock('@dnd-kit/sortable', async importOriginal => {
  const real = await importOriginal<typeof import('@dnd-kit/sortable')>();
  return {
    ...real,
    useSortable: (args: Parameters<typeof real.useSortable>[0]) => {
      sortable.disabled.set(String(args.id), args.disabled);
      return real.useSortable(args);
    },
  };
});

import { CollectionTree } from './CollectionTree';

// A árvore só desenha as linhas da janela do scroll. Aqui ela tem altura (o
// happy-dom não mede layout): 3 linhas visíveis de 100, pra ver o que
// acontece com a linha que ROLA pra fora da tela.

// Cada render são dezenas de menus do Radix: com a suíte inteira rodando
// junto, um teste destes passava do prazo padrão.
vi.setConfig({ testTimeout: 30_000 });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;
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
const shown = () => [...container.querySelectorAll('[data-tree-row]')].map(el => el.getAttribute('data-tree-row'));
const treeEl = () => container.querySelector<HTMLElement>('[role="tree"]')!;
const nameButton = (id: string) => row(id)!.querySelector<HTMLButtonElement>('button[title]')!;
const menu = () => document.querySelector('[role="menu"]');
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const scroll = async (top: number) => {
  act(() => { treeEl().scrollTop = top; treeEl().dispatchEvent(new Event('scroll')); });
  await settle();
};
const key = (k: string) =>
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const rename = (id: string, value: string) => {
  act(() => { nameButton(id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  const input = row(id)!.querySelector('input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(['A']));
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(66);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(9999);
  toasts.length = 0;
  props = {};
  items = [folder('A', Array.from({ length: 100 }, (_, i) => request(`r${i}`)))];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe('árvore: a linha que rola pra fora da tela', () => {
  it('guarda o foco: as setas continuam valendo a partir dela', async () => {
    act(() => {
      nameButton('r1').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      nameButton('r1').focus();
    });
    await scroll(1500);
    expect(row('r0')).toBeNull();
    expect(treeEl().contains(document.activeElement)).toBe(true);
    key('ArrowDown');
    expect(treeEl().getAttribute('aria-activedescendant')).toBe('tree-row-r2');
  });

  it('não perde o rename no meio', async () => {
    rename('r1', 'novo nome');
    await scroll(1500);
    key('Enter');
    expect(items[0].item![1].name).toBe('novo nome');
  });

  it('fecha o menu "…" dela, que não reabre ao voltar; o foco fica na árvore', async () => {
    const trigger = row('r1')!.querySelector('button[title^="More actions"]')!;
    act(() => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
    });
    await settle();
    expect(menu()).not.toBeNull();
    await scroll(1500);
    expect(menu()).toBeNull();
    expect(treeEl().contains(document.activeElement)).toBe(true);
    await scroll(0);
    expect(menu()).toBeNull();
  });

  it('F2 na linha atual fora da tela rola até ela e abre o campo', async () => {
    act(() => treeEl().focus());
    key('End');
    await settle();
    await scroll(0);
    expect(row('r99')).toBeNull();
    key('F2');
    await settle();
    expect(row('r99')?.querySelector('input')).toBeTruthy();
  });
});

describe('árvore: rolar até a aba ativa', () => {
  it('volta a rolar até uma linha que já foi clicada antes', async () => {
    act(() => nameButton('r1').click());
    render({ activeRequestId: 'r1' });
    vi.spyOn(treeEl(), 'scrollTo').mockImplementation(((o: ScrollToOptions) => {
      treeEl().scrollTop = o.top!;
      treeEl().dispatchEvent(new Event('scroll'));
    }) as never);
    render({ activeRequestId: 'r90' });
    await settle();
    expect(treeEl().scrollTop).toBeGreaterThan(1500);
    render({ activeRequestId: 'r1' });
    await settle();
    expect(treeEl().scrollTop).toBeLessThan(100);
  });
});

describe('árvore: filtro de marcador', () => {
  it('não mostra o item sem o marcador que foi renomeado antes de ligar o filtro', async () => {
    items = [folder('A', [request('x', { markers: ['m'] }), request('y')])];
    render({ markers: [{ id: 'm', name: 'M', color: '#ffffff' }], onMarkersChange: () => {} });
    rename('y', 'y2');
    key('Enter');
    act(() => [...container.querySelectorAll('button')].find(b => b.title === 'Filter by "M"')!.click());
    expect(shown()).toEqual(['A', 'x']);
  });
});

describe('árvore: Undo depois de trocar de workspace', () => {
  it('não põe a collection apagada no outro workspace; de volta, desfaz', async () => {
    items = [folder('A'), folder('B')];
    render({ workspaceKey: 'w1' });
    act(() => treeEl().focus());
    key('Home');
    key('Delete');
    await settle();
    act(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Delete')!.click());
    await settle();
    const undo = toasts.find(t => t.msg === 'Deleted "A"')!.opts!.action!;

    items = [folder('Outro')];
    render({ workspaceKey: 'w2' });
    const preventDefault = vi.fn();
    act(() => undo.onClick({ preventDefault }));
    expect(items.map(i => i.id)).toEqual(['Outro']);
    expect(preventDefault).toHaveBeenCalled(); // o toast continua na tela
    expect(toasts.at(-1)!.msg).toMatch(/another workspace/);

    items = [folder('B')];
    render({ workspaceKey: 'w1' });
    act(() => undo.onClick({ preventDefault }));
    expect(items.map(i => i.id)).toEqual(['A', 'B']);
  });
});

describe('árvore: modo "escolher pasta"', () => {
  it('não deixa arrastar', () => {
    expect(sortable.disabled.get('r1')).toBe(false);
    render({ folderPickMode: true });
    expect(sortable.disabled.get('r1')).toBe(true);
  });
});


describe('árvore: trocar de janela (alt-tab)', () => {
  // O foco sai da janela, não da árvore: o elemento ativo continua o mesmo.
  it('guarda a linha clicada, fora da tela; voltar não rola e as setas seguem dela', async () => {
    const button = nameButton('r1');
    act(() => {
      row('r1')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      button.focus();
    });
    await scroll(1000);
    act(() => { button.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null })); });
    await settle();
    expect(document.activeElement).toBe(button);
    act(() => { button.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: null })); });
    await settle();
    expect(treeEl().scrollTop).toBe(1000);
    key('ArrowDown');
    expect(treeEl().getAttribute('aria-activedescendant')).toBe('tree-row-r2');
  });
});
