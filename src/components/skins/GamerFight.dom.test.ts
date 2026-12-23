// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GamerFight } from './GamerFight';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('sorteia um golpe por volta e muda de lugar a cada três, sem sair da janela', () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.999);
  Object.assign(window, { innerWidth: 1000, innerHeight: 700 });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(GamerFight)));
  const el = document.querySelector<HTMLElement>('#gamer-fight')!;
  const lap = () => act(() => { el.dispatchEvent(new Event('animationiteration', { bubbles: true })); });

  lap();
  expect(el.style.getPropertyValue('--move')).toBe('5');
  lap();
  expect(el.style.left).toBe('');
  lap();
  expect(parseFloat(el.style.left) + 288).toBeLessThanOrEqual(1000);
  expect(parseFloat(el.style.top) + 138).toBeLessThanOrEqual(700 - 24);

  window.innerWidth = 200;
  lap(); lap(); lap();
  expect(el.style.left).toBe('0px');
});
