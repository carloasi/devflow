// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { GamerFight } from './GamerFight';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setFight = vi.fn();
vi.mock('@/components/SkinContext', () => ({ useSkin: () => ({ setFight }) }));

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); document.body.innerHTML = ''; });

it('desenha um quadro a cada volta do relógio', () => {
  const putImageData = vi.fn();
  const createImageData = vi.fn((w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ createImageData, putImageData } as never);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(GamerFight)));
  const el = document.querySelector('#gamer-fight')!;
  for (let i = 0; i < 3; i++) act(() => { el.dispatchEvent(new Event('animationiteration', { bubbles: true })); });
  expect(putImageData).toHaveBeenCalledTimes(3);
  expect(createImageData).toHaveBeenCalledTimes(1);
  expect((putImageData.mock.lastCall![0] as ImageData).data.some(v => v > 0)).toBe(true);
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

it('o X oculta a luta', () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(GamerFight)));
  act(() => document.querySelector<HTMLButtonElement>('#gamer-fight-hide')!.click());
  expect(setFight).toHaveBeenCalledWith(false);
  act(() => root.unmount());
});
