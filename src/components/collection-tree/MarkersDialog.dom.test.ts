// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MarkersDialog } from './MarkersDialog';
import { MARKER_COLORS, type Marker } from '@/lib/markers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let catalog: Marker[];
const onChange = vi.fn((next: Marker[]) => {
  catalog = next;
  render();
});

function render() {
  act(() =>
    root.render(
      React.createElement(MarkersDialog, {
        open: true,
        catalog,
        counts: new Map([['m1', 1]]),
        onChange,
        onDelete: vi.fn(),
        onClose: vi.fn(),
      })
    )
  );
}

const input = () => document.querySelector<HTMLInputElement>('input[placeholder="Find or create a marker…"]')!;
const type = (value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];

beforeEach(() => {
  catalog = [{ id: 'm1', name: 'Testado', color: MARKER_COLORS[0] }];
  onChange.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('diálogo de marcadores', () => {
  it('tem fundo de verdade (o bg-popover deixava transparente)', () => {
    render();
    const content = document.querySelector('[data-slot="dialog-content"]')!;
    expect(content.className).toContain('bg-pm-surface');
  });

  it('digitar um nome novo mostra Criar com as cores à vista; Enter cria com a cor escolhida', () => {
    render();
    type('Bug');
    expect(document.body.textContent).toContain('Create');
    const pick = MARKER_COLORS[5];
    act(() => document.querySelector<HTMLButtonElement>(`button[aria-label="${pick}"]`)!.click());
    act(() => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(catalog.map(m => [m.name, m.color])).toEqual([
      ['Testado', MARKER_COLORS[0]],
      ['Bug', pick],
    ]);
    expect(input().value).toBe('');
  });

  it('nome que já existe não oferece Criar — e a busca filtra a lista', () => {
    render();
    type('testado');
    expect(buttons().some(b => b.textContent?.startsWith('Create'))).toBe(false);
    type('xyz');
    expect(document.body.textContent).toContain('No marker matches');
  });

  it('quick add cria um marcador comum com um clique (só os que ainda não existem)', () => {
    render();
    const quickNames = ['Tested', 'In progress', 'To review', 'Blocked', 'Bug', 'Testado', 'Em andamento', 'Revisar', 'Bloqueado'];
    const quick = buttons().filter(b => quickNames.includes(b.textContent ?? ''));
    expect(quick.length).toBeGreaterThan(0);
    expect(quick.some(b => b.textContent === 'Testado')).toBe(false);
    const name = quick[0].textContent!;
    act(() => quick[0].click());
    expect(catalog.some(m => m.name === name)).toBe(true);
  });

  it('duplo clique no nome renomeia', () => {
    render();
    const name = [...document.querySelectorAll('span')].find(s => s.textContent === 'Testado')!;
    act(() => name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    const field = document.querySelector<HTMLInputElement>('input[value="Testado"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(field, 'Validado');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    act(() => field.blur());
    expect(catalog[0].name).toBe('Validado');
  });
});
