// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { BodyTransparencyButton } from './BodyTransparencyButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('o controle muda o véu e grava; Reset volta ao normal do skin', async () => {
  const html = document.documentElement;
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(React.createElement(BodyTransparencyButton)));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Body transparency"]')!.click());
  expect(document.body.textContent).toContain('Skin default');
  expect(html.hasAttribute('data-body-veil')).toBe(false);

  const slider = document.querySelector<HTMLInputElement>('input[type=range]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '70');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(html.style.getPropertyValue('--body-veil')).toBe('30%');
  expect(html.hasAttribute('data-body-veil')).toBe(true);
  expect(localStorage.getItem('devflow_body_transparency')).toBe('70');

  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Reset')!.click());
  expect(html.hasAttribute('data-body-veil')).toBe(false);
  expect(html.style.getPropertyValue('--body-veil')).toBe('');
  expect(localStorage.getItem('devflow_body_transparency')).toBeNull();
  await act(async () => root.unmount());
});
