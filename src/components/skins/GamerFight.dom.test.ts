// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GamerFight } from './GamerFight';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('sorteia golpes, termina no K.O. de quem tem menos vida e recomeça em outro lugar', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
  Object.assign(window, { innerWidth: 1000, innerHeight: 700 });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(GamerFight)));
  const el = document.querySelector<HTMLElement>('#gamer-fight')!;
  const bars = Array.from(el.children, bar => (bar.animate = vi.fn()));
  const life = () => bars.map(b => (b.mock.lastCall![0] as { transform: string[] }).transform[1]);
  const lap = () => {
    act(() => { el.dispatchEvent(new Event('animationiteration', { bubbles: true })); });
    return el.style.getPropertyValue('--move');
  };

  expect(lap()).toBe('6'); // gancho: só o Kaito perde vida
  expect(life()).toEqual(['scaleX(0.65)', 'scaleX(1)']);
  lap();
  expect(lap()).toBe('8'); // K.O. com vitória da Raposa
  expect(life()).toEqual(['scaleX(0)', 'scaleX(1)']);
  expect(el.style.left).toBe('');

  lap();
  expect(parseFloat(el.style.left) + 300).toBeLessThanOrEqual(1000);
  expect(parseFloat(el.style.top) + 176).toBeLessThanOrEqual(700 - 24);
  expect(life()).toEqual(['scaleX(0.65)', 'scaleX(1)']);

  random.mockReturnValue(0.2); // esfera: só a Raposa perde vida
  window.innerWidth = 200;
  lap(); lap(); lap(); lap(); lap(); lap();
  expect(lap()).toBe('7');
  expect(el.style.left).toBe('0px');
});
