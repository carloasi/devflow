// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { ExportSecretsDialog } from './ExportSecretsDialog';

// Tela do aviso de credencial literal no Export: a linha clicada fica
// marcada, e corrigir uma request com o diálogo aberto tira o achado da
// lista (a varredura é refeita sobre o item ao vivo).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Valores de mentira, compridos o bastante pra contar como credencial.
const FAKE = 'not-a-real-secret-0000';

const req = (id: string, name: string, token: string): CollectionItem =>
  ({
    id,
    name,
    type: 'request',
    method: 'GET',
    request: { method: 'GET', url: '', headers: [{ key: 'Authorization', value: token }] },
  }) as unknown as CollectionItem;

const folderWith = (children: CollectionItem[]): CollectionItem =>
  ({ id: 'col', name: 'col', type: 'folder', item: children }) as CollectionItem;

let container: HTMLDivElement;
let root: Root;
const onOpenItem = vi.fn();
const onCancel = vi.fn();
const onExport = vi.fn();
const onExportWithoutSecrets = vi.fn();

function render(item: CollectionItem | null) {
  act(() => {
    root.render(
      React.createElement(ExportSecretsDialog, { item, onOpenItem, onCancel, onExport, onExportWithoutSecrets })
    );
  });
}

const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[data-finding]')];
const title = () => document.querySelector('[data-slot="dialog-title"], h2')?.textContent ?? '';
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === label);

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onOpenItem.mockClear();
  onCancel.mockClear();
  onExport.mockClear();
  onExportWithoutSecrets.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('ExportSecretsDialog', () => {
  it('marca a linha clicada — pelo achado, não pelo nome repetido', () => {
    // Duas requests com o MESMO nome, como "01 - Token v1" no print.
    render(folderWith([req('r1', '01 - Token v1', FAKE), req('r2', '01 - Token v1', FAKE)]));
    expect(rows()).toHaveLength(2);
    expect(rows().filter(r => r.getAttribute('aria-current') === 'true')).toHaveLength(0);

    act(() => rows()[1].click());

    expect(onOpenItem).toHaveBeenCalledWith('r2');
    const marked = rows().filter(r => r.getAttribute('aria-current') === 'true');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toBe(rows()[1]);
    expect(marked[0].className).toContain('bg-amber-500/10');
    // Diálogo segue aberto.
    expect(rows()).toHaveLength(2);
  });

  it('corrigir a request tira o achado da lista e reconta o título', () => {
    render(folderWith([req('r1', 'A', FAKE), req('r2', 'B', FAKE), req('r3', 'C', FAKE)]));
    expect(title()).toContain('3 hard-coded credentials found');

    act(() => rows()[2].click()); // marca "C"

    // Usuário troca o token colado de "A" por {{variavel}}.
    render(folderWith([req('r1', 'A', '{{token}}'), req('r2', 'B', FAKE), req('r3', 'C', FAKE)]));

    expect(rows()).toHaveLength(2);
    expect(title()).toContain('2 hard-coded credentials found');
    // A marcação segue o achado, mesmo que ele tenha mudado de posição.
    const marked = rows().find(r => r.getAttribute('aria-current') === 'true');
    expect(marked?.textContent).toContain('C');
  });

  it('lista zerada: vira "pode exportar" e o botão exporta o item atual, sem fechar sozinho', () => {
    render(folderWith([req('r1', 'A', FAKE)]));
    expect(title()).toContain('1 hard-coded credential found');
    expect(button('Export anyway')).toBeTruthy();

    const fixed = folderWith([req('r1', 'A', '{{token}}')]);
    render(fixed);

    expect(rows()).toHaveLength(0);
    expect(title()).toContain('No hard-coded credentials left');
    expect(button('Export anyway')).toBeUndefined();
    expect(onExport).not.toHaveBeenCalled();

    act(() => button('Export')!.click());
    expect(onExport).toHaveBeenCalledWith(fixed);
  });

  it('"Export without secrets": chama onExportWithoutSecrets, não onExport; some quando a lista zera', () => {
    const withSecret = folderWith([req('r1', 'A', FAKE)]);
    render(withSecret);
    expect(button('Export without secrets')).toBeTruthy();

    act(() => button('Export without secrets')!.click());
    expect(onExportWithoutSecrets).toHaveBeenCalledWith(withSecret);
    expect(onExport).not.toHaveBeenCalled();

    render(folderWith([req('r1', 'A', '{{token}}')]));
    expect(button('Export without secrets')).toBeUndefined();
  });
});
