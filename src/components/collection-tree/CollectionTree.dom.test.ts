// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

// A árvore lê o environment ativo pra copiar URL/cURL; aqui não importa.
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

import { CollectionTree } from './CollectionTree';
import { findNodeById } from './utils/tree.utils';

// Testes de INTERFACE da árvore: clique, Ctrl/Shift+Click, teclado e Esc,
// recortar e colar — o que as funções puras não cobrem e que até aqui só
// era conferido à mão. O arraste fica de fora: o dnd-kit mede o layout,
// que o happy-dom não calcula (a lógica do drop tem teste próprio).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;
const request = (id: string): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET' }) as CollectionItem;

const tree = (): CollectionItem[] => [
  folder('ColA', [request('a1'), request('a2'), request('a3'), folder('Sub', [request('d1')])]),
  folder('ColB', [request('b1')]),
];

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
const selected = () =>
  [...container.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map(
    el => el.closest('[data-tree-row]')?.getAttribute('data-tree-row') ?? el.getAttribute('data-tree-row')
  );

function click(id: string, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
  const btn = nameButton(id);
  act(() => {
    row(id)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ...mods }));
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, ...mods }));
  });
}

function key(k: string, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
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
  // Pastas abertas: o estado de abertura é lido do localStorage.
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(['ColA', 'Sub', 'ColB']));
  items = tree();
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

describe('árvore: seleção', () => {
  it('Ctrl+Click marca várias; clique comum desfaz', () => {
    click('a1', { ctrlKey: true });
    click('a3', { ctrlKey: true });
    expect(selected()).toEqual(['a1', 'a3']);

    click('b1');
    expect(selected()).toEqual([]);
  });

  it('Shift+Click seleciona o intervalo a partir do último clicado', () => {
    click('a1');
    click('a3', { shiftKey: true });
    expect(selected()).toEqual(['a1', 'a2', 'a3']);
  });

  it('Shift+seta estende pelo teclado; Esc limpa', () => {
    click('a1');
    focusTree();
    key('ArrowDown', { shiftKey: true });
    key('ArrowDown', { shiftKey: true });
    expect(selected()).toEqual(['a1', 'a2', 'a3']);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(selected()).toEqual([]);
  });

  it('Espaço marca e desmarca a linha com foco', () => {
    click('a2');
    focusTree();
    key(' ');
    expect(selected()).toEqual(['a2']);
    key(' ');
    expect(selected()).toEqual([]);
  });
});

describe('árvore: recortar e colar', () => {
  it('Ctrl+X e Ctrl+V numa pasta movem (não copiam)', () => {
    click('a1', { ctrlKey: true });
    click('a2', { ctrlKey: true });
    focusTree();
    key('x', { ctrlKey: true });
    // Esmaecidas enquanto esperam o colar.
    expect(row('a1')!.style.opacity).toBe('0.5');

    click('Sub');
    focusTree();
    key('v', { ctrlKey: true });

    expect(onUpdateItems).toHaveBeenCalled();
    expect(findNodeById(items, 'Sub')!.item!.map(i => i.id)).toEqual(['d1', 'a1', 'a2']);
    expect(findNodeById(items, 'ColA')!.item!.map(i => i.id)).toEqual(['a3', 'Sub']);
  });
});

describe('árvore: teclado', () => {
  it('Shift+← fecha a collection inteira do item', () => {
    click('d1');
    focusTree();
    key('ArrowLeft', { shiftKey: true });
    expect(row('a1')).toBeNull();
    expect(row('ColA')).not.toBeNull();
    expect(row('b1')).not.toBeNull();
  });
});

describe('árvore: caminho da aba aberta', () => {
  it('mostra Collection › Pasta acima da árvore, sem a request (já aparece no cabeçalho da aba)', () => {
    act(() => {
      root.render(React.createElement(CollectionTree, { items, onUpdateItems, activeRequestId: 'd1' }));
    });
    const nav = container.querySelector('nav[aria-label="Open item location"]');
    expect([...nav!.querySelectorAll('button')].map(b => b.textContent)).toEqual(['ColA', 'Sub']);
  });
});

describe('árvore: bugs das melhorias', () => {
  it('Shift+seta parte da linha a que se chegou com as setas, não de um clique antigo', () => {
    click('a1');
    focusTree();
    key('ArrowDown'); // a2
    key('ArrowDown'); // a3
    key('ArrowDown', { shiftKey: true }); // a3..Sub
    expect(selected()).toEqual(['a3', 'Sub']);
  });

  it('espaço no meio da busca por digitação continua a busca', () => {
    items = [folder('ColA', [request('Order Groups'), request('Order Seats')])];
    render();
    focusTree();
    key('o');
    key('r');
    key(' ');
    expect(selected()).toEqual([]);
  });

  it('depois de colar um recorte, o Ctrl+V seguinte não cola cópias', () => {
    click('a1');
    focusTree();
    key('x', { ctrlKey: true });
    click('Sub');
    focusTree();
    key('v', { ctrlKey: true });
    const calls = onUpdateItems.mock.calls.length;
    key('v', { ctrlKey: true });
    expect(onUpdateItems.mock.calls.length).toBe(calls);
  });
});

describe('dica (tooltip) de um item documentado', () => {
  it('mostra a primeira frase da doc, não o Markdown inteiro', () => {
    items = [folder('ColA', [{ ...request('a1'), description: '## Para que serve\nCria a order.\n\n| Campo | Tipo |\n| --- | --- |' } as CollectionItem])];
    render();
    const title = nameButton('a1').title;
    expect(title).toContain('Cria a order.');
    expect(title).not.toContain('##');
    expect(title).not.toContain('| Campo');
  });
});

describe('árvore: menu "..." da linha', () => {
  const openMenu = (id: string) => {
    const trigger = row(id)!.querySelector<HTMLButtonElement>('button[title^="More actions"]')!;
    act(() => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
    });
  };
  const treeItem = (id: string) => row(id)!.querySelector<HTMLElement>('[role="treeitem"]') ?? row(id)!;

  it('abrir o "..." faz da linha o item atual e a pinta como selecionada', () => {
    click('a1');
    openMenu('a3');
    expect(treeItem('a3').style.backgroundColor).toBe('rgba(9, 123, 237, 0.22)');
    expect(treeItem('a1').style.backgroundColor).not.toBe('rgba(9, 123, 237, 0.22)');
    focusTree();
    expect(treeEl().getAttribute('aria-activedescendant')).toBe('tree-row-a3');
  });

  // O Radix devolve o foco num setTimeout(0), depois de desmontar o menu.
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
  const menu = () => document.querySelector('[role="menu"]');
  const press = (el: Element, k: string) =>
    act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

  it('Esc fecha e devolve o foco à árvore: ↓ anda uma linha e não reabre o menu', async () => {
    openMenu('a1');
    await settle();
    press(menu()!, 'Escape');
    await settle();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(treeEl());
    press(document.activeElement!, 'ArrowDown');
    await settle();
    expect(menu()).toBeNull();
    expect(treeEl().getAttribute('aria-activedescendant')).toBe('tree-row-a2');
  });

  it('Rename pelo menu: o campo fica com o foco, a árvore não o toma', async () => {
    openMenu('a1');
    await settle();
    const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.startsWith('Rename'))!;
    act(() => rename.click());
    await settle();
    expect(menu()).toBeNull();
    expect(row('a1')!.querySelector('input')).not.toBeNull();
    expect(document.activeElement).toBe(row('a1')!.querySelector('input'));
  });

  it('numa linha da seleção, a seleção fica (o menu age nas N linhas)', () => {
    click('a1', { ctrlKey: true });
    click('a2', { ctrlKey: true });
    openMenu('a2');
    expect(selected()).toEqual(['a1', 'a2']);
  });

  it('numa linha fora da seleção, a seleção é desfeita', () => {
    click('a1', { ctrlKey: true });
    click('a2', { ctrlKey: true });
    openMenu('b1');
    expect(selected()).toEqual([]);
  });
});

describe('árvore: ids repetidos nos dados', () => {
  it('trocar os itens não deixa linhas antigas presas na tela', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    items = [folder('ColA', [request('a1'), request('a2'), request('a1'), request('a2'), request('a1')])];
    render();
    items = [folder('ColB', [request('b1')])];
    render();
    const shown = [...container.querySelectorAll('[data-tree-row]')].map(el => el.getAttribute('data-tree-row'));
    error.mockRestore();
    // A ColB volta fechada: o que conta é não sobrar linha da ColA.
    expect(shown).toEqual(['ColB']);
  });
});

describe('árvore: indicadores da linha', () => {
  const renderPending = (pending = ['ColA']) =>
    act(() => {
      root.render(
        React.createElement(CollectionTree, {
          items,
          onUpdateItems,
          pendingPushIds: new Set(pending),
          pendingChanges: new Map([
            ['ColA', { count: 2, changed: new Set(['a2', 'd1']), created: new Set(['d1']) }],
          ]),
        })
      );
    });
  const shown = () => [...container.querySelectorAll('[data-tree-row]')].map(el => el.getAttribute('data-tree-row'));
  const chip = () => container.querySelector<HTMLButtonElement>('button[aria-pressed]');
  const toggle = () => act(() => chip()!.click());

  it('o M/N dos itens é a última coluna, reservada em toda linha; a bolinha da collection fica no nome', () => {
    renderPending();
    const slots = ['ColA', 'a1', 'a2', 'd1', 'Sub', 'ColB'].map(id => {
      const slot = row(id)!.querySelector<HTMLElement>('[data-tree-sync-slot]')!;
      expect(slot.parentElement!.lastElementChild).toBe(slot);
      const mark = slot.querySelector('[title]');
      return mark ? `${mark.textContent}|${mark.getAttribute('title')}` : null;
    });
    expect(row('ColA')!.querySelector('[data-tree-collection-dot]')!.getAttribute('title')).toBe('2 changes not pushed to GitHub yet');
    expect(slots).toEqual([
      null,
      null,
      'M|Modified since the last sync',
      'N|New — not on GitHub yet',
      null,
      null,
    ]);
  });

  it('"Changed" mostra só os alterados e o caminho até eles; de novo, volta tudo', () => {
    renderPending();
    expect(chip()!.textContent).toBe('Changed2');
    toggle();
    expect(chip()!.getAttribute('aria-pressed')).toBe('true');
    expect(shown()).toEqual(['ColA', 'a2', 'Sub', 'd1']);
    toggle();
    expect(shown()).toContain('a1');
  });

  it('sem nada pendente não há chip, e o filtro não volta sozinho na próxima edição', () => {
    renderPending();
    toggle();
    renderPending([]);
    expect(chip()).toBeNull();
    expect(shown()).toContain('ColB');
    renderPending();
    expect(chip()!.getAttribute('aria-pressed')).toBe('false');
    expect(shown()).toContain('a1');
  });

  it('pasta e subpasta contam as requests; no filtro, achadas / total', () => {
    renderPending();
    const count = (id: string) => row(id)!.querySelector('[title*="request"]')?.textContent;
    expect([count('ColA'), count('Sub')]).toEqual(['4', '1']);
    toggle();
    expect([count('ColA'), count('Sub')]).toEqual(['2 / 4', '1']);
  });

  it('as ações do hover não reservam largura, mas seguem no DOM (o foco volta pro "…")', () => {
    renderPending();
    const actions = row('a1')!.querySelector<HTMLElement>('[data-tree-actions]')!;
    expect(actions.className.split(' ')).toContain('w-0');
    expect(actions.className).not.toMatch(/(^| )hidden( |$)/);
    expect(actions.querySelector('button[title^="More actions"]')).not.toBeNull();
  });
});

describe('árvore: clique numa pasta', () => {
  const press = (id: string, type: string, detail: number) =>
    act(() => { nameButton(id).dispatchEvent(new MouseEvent(type, { bubbles: true, detail })); });

  it('abre e fecha na hora, sem esperar um segundo clique', () => {
    press('ColA', 'click', 1);
    expect(row('a1')).toBeNull();
    press('ColA', 'click', 1);
    expect(row('a1')).not.toBeNull();
  });

  it('duplo clique renomeia e deixa a pasta como estava', () => {
    press('ColA', 'click', 1);
    press('ColA', 'click', 2);
    press('ColA', 'dblclick', 2);
    expect(row('ColA')!.querySelector('input')).not.toBeNull();
    expect(row('a1')).not.toBeNull();
  });
});

describe('árvore: pasta fechada e Tab', () => {
  it('pasta fechada com alteração dentro ganha a marca; aberta, quem mostra é o item', () => {
    const draw = () =>
      act(() => {
        root.render(
          React.createElement(CollectionTree, {
            items,
            onUpdateItems,
            pendingPushIds: new Set(['ColA']),
            pendingChanges: new Map([['ColA', { count: 1, changed: new Set(['d1']), created: new Set<string>() }]]),
          })
        );
      });
    const mark = () => row('Sub')!.querySelector('[data-tree-sync-slot] [title]')?.getAttribute('title');
    draw();
    expect(mark()).toBeUndefined();
    act(() => row('Sub')!.querySelector('button')!.click());
    expect(mark()).toBe('1 change inside not pushed to GitHub yet');
  });

  it('o Tab não para em botão nenhum das linhas', () => {
    items = [folder('ColA', [{ ...request('a1'), starred: true }])];
    render();
    const stops = [...container.querySelectorAll('[data-tree-row] button')].filter(b => (b as HTMLElement).tabIndex >= 0);
    expect(stops).toEqual([]);
    expect(treeEl().tabIndex).toBe(0);
  });

  it('gRPC aparece como gRPC nos Favoritos, e a busca "grpc" acha', () => {
    items = [folder('ColA', [{ ...request('g'), method: undefined, protocol: 'grpc', starred: true } as CollectionItem, request('a1')])];
    render();
    // Os favoritos ficam num menu, aberto pelo chip "★ N".
    act(() => container.querySelector<HTMLButtonElement>('button[title="Favorites"]')!.click());
    const favorite = [...container.querySelectorAll('button')].find(b => b.title === 'ColA / g')!;
    expect(favorite.textContent).toContain('gRPC');
    const input = container.querySelector('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'grpc');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(row('g')).not.toBeNull();
    expect(row('a1')).toBeNull();
  });
});
