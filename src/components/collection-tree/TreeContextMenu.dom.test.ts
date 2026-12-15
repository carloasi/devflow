// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { TreeContextMenu } from './TreeContextMenu';

// Menu de clique direito: submenus ao lado (Paste/Move), teclado
// (↑↓ → ← Esc) e a confirmação do Delete — o que só era conferido à mão.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const target = { id: 'f', name: 'Flow 01', type: 'folder', item: [] } as unknown as CollectionItem;

let container: HTMLDivElement;
let root: Root;
let props: Record<string, any>;

function render(extra: Record<string, unknown> = {}) {
  props = {
    x: 10,
    y: 10,
    targetItem: target,
    selectionCount: 1,
    canPaste: true,
    onCopy: vi.fn(),
    onCut: vi.fn(),
    onRename: vi.fn(),
    onPaste: vi.fn(),
    onPasteBeside: vi.fn(),
    onDelete: vi.fn(),
    onClose: vi.fn(),
    move: { canUp: true, canDown: false, canOut: true, onUp: vi.fn(), onDown: vi.fn(), onToFirst: vi.fn(), onToLast: vi.fn(), onOut: vi.fn() },
    ...extra,
  };
  act(() => root.render(React.createElement(TreeContextMenu, props as any)));
}

const menuRoot = () => container.querySelector<HTMLElement>('[data-menu-root]')!;
const labels = (el: ParentNode) => [...el.querySelectorAll('button[data-menu-item]')].map(b => b.textContent?.trim());
const button = (text: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button[data-menu-item]')].find(b => b.textContent?.trim().startsWith(text))!;
const key = (k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    (document.activeElement ?? menuRoot()).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
  });
const submenu = () => container.querySelectorAll('[role="menu"]')[1] as HTMLElement | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('menu de clique direito', () => {
  it('mostra quem está na mira e os grupos na ordem', () => {
    render();
    expect(menuRoot().textContent).toContain('Flow 01');
    expect(labels(menuRoot().firstElementChild!)).toEqual(['CutCtrlX', 'CopyCtrlC', 'Paste', 'RenameF2', 'Move', expect.stringMatching(/^Delete/)]);
    render({ selectionCount: 3 });
    expect(menuRoot().textContent).toContain('3 items selected');
    expect(button('Rename')).toBeUndefined();
  });

  it('o teclado anda pelas linhas e abre/fecha o submenu ao lado', () => {
    render();
    expect(document.activeElement).toBe(menuRoot());
    key('ArrowDown');
    expect(document.activeElement?.textContent).toMatch(/^Cut/);
    key('ArrowUp');
    expect(document.activeElement?.textContent).toMatch(/^Delete/); // dá a volta
    // Vai até "Move" e abre com →: o foco entra no submenu, no 1º habilitado.
    while (!document.activeElement?.textContent?.startsWith('Move')) key('ArrowDown');
    key('ArrowRight');
    expect(submenu()).toBeTruthy();
    expect(labels(submenu()!)).toEqual(['Move upAlt↑', 'Move downAlt↓', 'Move to top', 'Move to bottom', 'Move out of folder']);
    expect(document.activeElement?.textContent).toMatch(/^Move up/);
    // "Move down" está desabilitado: ↓ pula ele.
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Move to top');
    // ← fecha o submenu e devolve o foco à linha que o abriu.
    key('ArrowLeft');
    expect(submenu()).toBeUndefined();
    expect(document.activeElement?.textContent).toBe('Move');
    // Esc com submenu aberto fecha só ele; sem submenu, fecha o menu.
    key('ArrowRight');
    key('Escape');
    expect(submenu()).toBeUndefined();
    expect(props.onClose).not.toHaveBeenCalled();
    key('Escape');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('Paste abre ao lado com acima / dentro / abaixo, e cada um age e fecha', () => {
    render();
    act(() => button('Paste').click());
    expect(labels(submenu()!)).toEqual(['Paste above', 'Paste into folderCtrlV', 'Paste below']);
    act(() => button('Paste below').click());
    expect(props.onPasteBeside).toHaveBeenCalledWith('after');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('Paste fica desabilitado sem nada copiado', () => {
    render({ canPaste: false });
    expect(button('Paste').disabled).toBe(true);
    act(() => button('Paste').click());
    expect(submenu()).toBeUndefined();
  });

  it('Delete troca o menu por um cartão que diz o que some; foco no Cancel, Esc volta', () => {
    const folderWithContent = { ...target, item: [{ id: 'r', name: 'r', type: 'request' }, { id: 's', name: 's', type: 'folder', item: [{ id: 'r2', name: 'r2', type: 'request' }] }] };
    render({ targetItem: folderWithContent, deleteHasFolder: true });
    act(() => button('Delete').click());
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(menuRoot().textContent).toContain('Delete folder “Flow 01”?');
    expect(menuRoot().textContent).toContain('2 requests and 1 subfolder');
    expect(menuRoot().textContent).toContain('You can undo it right after.');
    expect(labels(menuRoot())).toEqual(['Cancel', 'Delete']); // o resto do menu sai da frente
    expect(document.activeElement?.textContent).toBe('Cancel');
    key('ArrowRight');
    expect(document.activeElement?.textContent).toBe('Delete');
    // Esc desiste e volta pro menu, com o foco na linha do Delete.
    key('Escape');
    expect(props.onClose).not.toHaveBeenCalled();
    expect(button('Copy')).toBeTruthy();
    expect(document.activeElement?.textContent).toMatch(/^Delete/);
    act(() => button('Delete').click());
    act(() => [...container.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Delete')!.click());
    expect(props.onDelete).toHaveBeenCalled();
  });

  it('seleção múltipla: quantos itens, e que pastas levam o conteúdo', () => {
    render({ selectionCount: 3, deleteHasFolder: true });
    act(() => button('Delete').click());
    expect(menuRoot().textContent).toContain('Delete 3 items?');
    expect(menuRoot().textContent).toContain('Folders go with everything inside them.');
  });
});

describe('Copy link', () => {
  it('aparece com um alvo só e copia; some com seleção múltipla', () => {
    const onCopyLink = vi.fn();
    render({ onCopyLink });
    act(() => button('Copy link').click());
    expect(onCopyLink).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
    render({ onCopyLink, selectionCount: 2 });
    expect(button('Copy link')).toBeUndefined();
  });
});
