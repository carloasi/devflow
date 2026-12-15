// @vitest-environment happy-dom
// Seletor de método: teclado e método custom.
import { afterEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MethodDropdown, customMethodName } from './MethodDropdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const render = (method: string, onChange: (m: string) => void) => {
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root.render(React.createElement(MethodDropdown, { activeTab: { method }, updateActiveTab: d => onChange(d.method) })));
  return box;
};
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});
const press = (el: Element, key: string) =>
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

describe('MethodDropdown — teclado', () => {
  it('seta pra baixo abre; setas andam; Enter escolhe', () => {
    const picked: string[] = [];
    const box = render('GET', m => picked.push(m));
    const trigger = box.querySelector('button')!;
    press(trigger, 'ArrowDown');
    expect(box.querySelector('[role="listbox"]')).not.toBeNull();
    press(trigger, 'ArrowDown');
    press(trigger, 'Enter');
    expect(picked).toEqual(['POST']);
    expect(box.querySelector('[role="listbox"]')).toBeNull();
  });

  it('Esc fecha sem mudar o método e o foco volta ao botão', () => {
    const picked: string[] = [];
    const box = render('GET', m => picked.push(m));
    const trigger = box.querySelector('button')!;
    act(() => trigger.click());
    press(trigger, 'Escape');
    expect(box.querySelector('[role="listbox"]')).toBeNull();
    expect(picked).toEqual([]);
    expect(document.activeElement).toBe(trigger);
  });

  it('método custom: Enter aplica em maiúsculas', () => {
    const picked: string[] = [];
    const box = render('GET', m => picked.push(m));
    act(() => box.querySelector('button')!.click());
    const input = box.querySelector<HTMLInputElement>('input[placeholder="Custom method…"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'propfind');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    press(input, 'Enter');
    expect(picked).toEqual(['PROPFIND']);
  });

  it('Tab com a lista aberta vai pro campo custom; Tab nele fecha e volta ao botão', () => {
    const box = render('GET', () => {});
    const trigger = box.querySelector('button')!;
    press(trigger, 'ArrowDown');
    press(trigger, 'Tab');
    const input = box.querySelector<HTMLInputElement>('input[placeholder="Custom method…"]');
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    press(input!, 'Tab');
    expect(box.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('método custom: abrir e Enter mantém o método (não vira GET)', async () => {
    const picked: string[] = [];
    const box = render('PROPFIND', m => picked.push(m));
    const trigger = box.querySelector('button')!;
    press(trigger, 'Enter');
    const input = box.querySelector<HTMLInputElement>('input[placeholder="Custom method…"]')!;
    expect(input.value).toBe('PROPFIND');
    expect(document.activeElement).toBe(input);
    press(input, 'Enter');
    expect(picked).toEqual([]);
    expect(box.querySelector('[role="listbox"]')).toBeNull();
  });

  it('método custom: Enter no botão (foco ficou nele) também mantém', () => {
    const picked: string[] = [];
    const box = render('PROPFIND', m => picked.push(m));
    const trigger = box.querySelector('button')!;
    act(() => trigger.click());
    act(() => trigger.focus());
    press(trigger, 'Enter');
    expect(picked).toEqual([]);
  });

  it('nome inválido não é aceito', () => {
    expect(customMethodName('GET ME')).toBeNull();
    expect(customMethodName('1GET')).toBeNull();
    expect(customMethodName(' purge ')).toBe('PURGE');
  });
});
