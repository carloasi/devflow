// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QuickSwitcher } from './QuickSwitcher';

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;
const request = (id: string, extra: Partial<CollectionItem> = {}): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET', ...extra }) as CollectionItem;

const items: CollectionItem[] = [
  folder('Groups', [
    folder('Payments', [request('Create Payment'), request('List Payments')]),
    request('Quote', { method: 'POST' }),
  ]),
];

let container: HTMLDivElement;
let root: Root;
const onClose = vi.fn();
const onSelect = vi.fn();

function render() {
  act(() => {
    root.render(React.createElement(QuickSwitcher, { items, onClose, onSelect }));
  });
}

const input = () => container.querySelector<HTMLInputElement>('input[aria-label="Quick switcher"]')!;
const rows = () => [...container.querySelectorAll<HTMLButtonElement>('button[data-active]')];

function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function key(k: string) {
  act(() => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  onClose.mockClear();
  onSelect.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('QuickSwitcher (Ctrl+K)', () => {
  it('sem busca, lista tudo (pastas e requests) e foca o campo', () => {
    expect(document.activeElement).toBe(input());
    const names = ['Groups', 'Payments', 'Create Payment', 'List Payments', 'Quote'];
    expect(names.every(name => rows().some(r => r.textContent?.includes(name)))).toBe(true);
  });

  it('busca pelo nome, ignorando pasta/caminho', () => {
    type('payment');
    expect(rows().map(r => r.textContent?.includes('Payment'))).not.toContain(false);
    expect(rows().some(r => r.textContent?.includes('Quote'))).toBe(false);
  });

  it('Enter abre o resultado em destaque; Esc fecha sem selecionar', () => {
    type('quote');
    key('Enter');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'Quote' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    onSelect.mockClear();
    onClose.mockClear();
    key('Escape');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('setas movem o item em destaque; Enter segue o destaque, não o primeiro', () => {
    type('payment');
    key('ArrowDown');
    key('Enter');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'List Payments' }));
  });

  it('clicar fora (o fundo) fecha', () => {
    const backdrop = container.firstElementChild as HTMLElement;
    act(() => backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
