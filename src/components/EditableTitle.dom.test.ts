// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { EditableTitle } from './EditableTitle.';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setup() {
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  const saved: string[] = [];
  // Como o AppLayout usa: a key é a aba.
  const show = (id: string, name: string) =>
    act(() => root.render(React.createElement(EditableTitle, { key: id, value: name, onSave: n => saved.push(`${id}:${n}`) })));
  const type = (text: string) => {
    act(() => box.querySelector('span')!.click());
    const input = box.querySelector('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return input;
  };
  return { box, show, type, saved };
}

it('trocar de aba no meio da edição grava o nome na aba em que se digitou', () => {
  const { box, show, type, saved } = setup();
  show('a', 'Aba A');
  type('Novo nome');
  show('b', 'Aba B');
  expect(saved).toEqual(['a:Novo nome']);
  expect(box.textContent).toBe('Aba B');
});

it('Esc e nome igual não gravam nada ao trocar de aba', () => {
  const { show, type, saved } = setup();
  show('a', 'Aba A');
  const input = type('Descartado');
  act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) });
  show('b', 'Aba B');
  type('Aba B');
  show('c', 'Aba C');
  expect(saved).toEqual([]);
});
