// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

// Export com credencial literal, a partir da ÁRVORE (o diálogo sozinho tem
// teste próprio): o que entra na varredura e quando o diálogo fecha.

vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [] }),
}));

const save = vi.fn(async () => null as string | null);
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: () => save() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeTextFile: vi.fn() }));

// O menu "…" de verdade é um dropdown do Radix com submenu, que o happy-dom
// não abre direito. Aqui ele vira um botão de Export por linha — o que
// importa é QUAL item a árvore entrega para o export.
vi.mock('./TreeActionMenu', () => ({
  TreeActionMenu: ({ item, onExport, onExportHtml }: {
    item: CollectionItem; onExport?: () => void; onExportHtml?: () => void
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement('button', { 'data-export': item.id, onClick: onExport }, 'export'),
      onExportHtml && React.createElement('button', { 'data-export-html': item.id, onClick: onExportHtml }, 'html'),
    ),
}));

// O que o "Export as HTML runner" recebeu de fato.
const exportFlowHtml = vi.fn<(item: CollectionItem) => Promise<{ saved: boolean }>>(async () => ({ saved: false }));
vi.mock('@/lib/flowHtml/exportFlowHtml', () => ({
  exportFlowHtml: (item: CollectionItem) => exportFlowHtml(item),
}));

import { CollectionTree } from './CollectionTree';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAKE = 'not-a-real-secret-0000';

const req = (id: string, token?: string): CollectionItem =>
  ({
    id,
    name: id,
    type: 'request',
    method: 'GET',
    request: {
      method: 'GET',
      url: '',
      headers: token ? [{ key: 'Authorization', value: token }] : [],
    },
  }) as unknown as CollectionItem;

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

const findingRows = () => [...document.querySelectorAll('[data-finding]')];
const exportButton = (id: string) => container.querySelector<HTMLButtonElement>(`[data-export="${id}"]`);

function typeSearch(text: string) {
  const input = container.querySelector<HTMLInputElement>('input[placeholder^="Filter"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('devflow_tree_expanded', JSON.stringify(['Col']));
  save.mockClear();
  exportFlowHtml.mockClear();
  onUpdateItems.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('export com segredo, a partir da árvore', () => {
  it('com a busca escondendo a request que tem o segredo, o export ainda avisa', () => {
    // "hidden" tem o token; a busca por "shown" esconde ela da árvore.
    items = [{ id: 'Col', name: 'Col', type: 'folder', item: [req('shown'), req('hidden', FAKE)] } as CollectionItem];
    render();
    typeSearch('shown');
    expect(container.querySelector('[data-tree-row="hidden"]')).toBeNull();

    act(() => exportButton('Col')!.click());

    // Antes: a varredura rodava na cópia podada da pasta, não via "hidden",
    // e o arquivo saía sem aviso — e pela metade.
    expect(save).not.toHaveBeenCalled();
    expect(findingRows()).toHaveLength(1);
    expect(findingRows()[0].textContent).toContain('hidden');
  });

  it('apagar o item com o diálogo aberto fecha o diálogo; desfazer não o reabre', () => {
    const col = { id: 'Col', name: 'Col', type: 'folder', item: [req('r1', FAKE)] } as CollectionItem;
    items = [col];
    render();
    act(() => exportButton('Col')!.click());
    expect(findingRows()).toHaveLength(1);

    // Some da árvore (apagado, pull)...
    items = [];
    render();
    expect(findingRows()).toHaveLength(0);

    // ...e volta com o mesmo ID (Ctrl+Z): nada de diálogo do nada.
    items = [col];
    render();
    expect(findingRows()).toHaveLength(0);
  });

  it('"Export as HTML runner" com a busca ativa leva a pasta inteira, não a podada', async () => {
    items = [{ id: 'Col', name: 'Col', type: 'folder', item: [req('shown'), req('hidden')] } as CollectionItem];
    render();
    typeSearch('shown');
    expect(container.querySelector('[data-tree-row="hidden"]')).toBeNull();

    act(() => container.querySelector<HTMLButtonElement>('[data-export-html="Col"]')!.click());
    const submit = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find(b => b.textContent?.trim() === 'Export')!;
    await act(async () => { submit.click(); });

    expect(exportFlowHtml).toHaveBeenCalledTimes(1);
    // Antes: só "shown" — o runner saía sem o passo escondido pela busca.
    expect(exportFlowHtml.mock.calls[0][0].item!.map(i => i.id)).toEqual(['shown', 'hidden']);
  });
});
