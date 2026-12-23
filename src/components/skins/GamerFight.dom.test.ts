// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GamerFight } from './GamerFight';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); document.body.innerHTML = ''; });

it('sorteia golpes, termina no K.O. de quem tem menos vida e recomeça com a vida cheia', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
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

  lap();
  expect(life()).toEqual(['scaleX(0.65)', 'scaleX(1)']);

  random.mockReturnValue(0.2); // esfera: só a Raposa perde vida
  lap(); lap(); lap(); lap(); lap(); lap();
  expect(lap()).toBe('7');
  act(() => root.unmount());
});

it('arrasta pela alça, prende na janela, guarda o lugar e volta a ele ao abrir', () => {
  Object.assign(window, { innerWidth: 1300, innerHeight: 1250 }); // 1000 px livres em cada eixo
  const mount = () => {
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    act(() => root.render(React.createElement(GamerFight)));
    return root;
  };
  const spot = () => ['--x', '--y'].map(v => document.querySelector<HTMLElement>('#gamer-fight-spot')!.style.getPropertyValue(v));
  const fire = (type: string, x = 0, y = 0) => act(() => {
    document.querySelector('#gamer-fight-grip')!.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
  });
  let root = mount();
  expect(spot()).toEqual(['', '']); // sem nada guardado, vale o padrão do CSS

  fire('pointermove', 900, 900); // sem segurar, não anda
  expect(spot()).toEqual(['', '']);
  fire('pointerdown', 600, 600);
  fire('pointermove', 350, 200);
  expect(spot()).toEqual(['0.25', '0.6']);
  expect(localStorage.length).toBe(0); // só guarda ao soltar
  fire('pointerup');
  fire('pointermove', 0, 0);
  act(() => root.unmount());

  root = mount();
  expect(spot()).toEqual(['0.25', '0.6']);
  fire('pointerdown', 0, 0);
  fire('pointermove', -5000, 5000);
  fire('pointerup');
  expect(spot()).toEqual(['0', '1']);
  fire('dblclick');
  expect(localStorage.getItem('devflow_gamer_fight_spot')).toBe('[0.5,1]');
  act(() => root.unmount());

  localStorage.setItem('devflow_gamer_fight_spot', '{quebrado');
  root = mount();
  expect(spot()).toEqual(['', '']);
  act(() => root.unmount());
});
