// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { GamerRun } from './GamerRun';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let now = 0;
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  now = 1000;
  game = 'run';
  frames = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, clearRect() {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(600); // no happy-dom é 0
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(GamerRun)));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); document.body.innerHTML = '';
});

let game = 'run';
const button = () => document.querySelector<HTMLButtonElement>(`#gamer-run [data-game="${game}"]`)!;
const key = (k: string) => act(() => { button().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const run = (seconds: number) => act(() => {
  for (let i = 0; i < seconds * 60; i++) { now += 1000 / 60; for (const f of frames.splice(0)) f(now); }
});
const points = () => Number(button().querySelector('.gm-run-hud')!.textContent!.split('· ')[1]);

it('joga, pausa ao perder o foco e continua de onde parou', () => {
  expect(button().dataset.phase).toBe('idle');
  act(() => button().focus());
  key(' ');
  expect(button().dataset.phase).toBe('playing');
  run(0.8);
  const before = points();
  expect(before).toBeGreaterThan(0);

  key('Escape');
  expect(button().dataset.phase).toBe('idle');
  run(5);
  act(() => button().focus());
  key(' ');
  run(0.05);
  expect(points()).toBeGreaterThanOrEqual(before);
  expect(points()).toBeLessThan(before + 5);
});

it('ao perder guarda o recorde e só recomeça depois de um instante', () => {
  localStorage.setItem('devflow_gamer_run_best', '900');
  act(() => button().focus());
  key(' ');
  run(20);
  expect(button().dataset.phase).toBe('over');
  expect(button().textContent).toContain('Best 900');
  expect(localStorage.getItem('devflow_gamer_run_best')).toBe('900');

  frames = [];
  act(() => button().blur());
  key(' ');
  expect(button().dataset.phase).toBe('playing');
});

it('a tecla que vinha apertada na derrota não recomeça o jogo', () => {
  act(() => button().focus());
  key(' ');
  for (let i = 0; i < 1200 && button().dataset.phase === 'playing'; i++) run(1 / 60);
  expect(button().dataset.phase).toBe('over');
  key(' ');
  expect(button().dataset.phase).toBe('over');
  now += 600;
  key(' ');
  expect(button().dataset.phase).toBe('playing');
});

it('os dois jogos têm partida e recorde separados', () => {
  localStorage.setItem('devflow_gamer_run_best', '900');
  act(() => button().focus());
  key(' ');
  run(0.3);
  key('Escape');

  game = 'drift';
  act(() => button().focus());
  key(' ');
  expect(button().dataset.phase).toBe('playing');
  expect(document.querySelector<HTMLElement>('[data-game="run"]')!.dataset.phase).toBe('idle');
  run(5); // sem soprar, a lanterna cai
  expect(button().dataset.phase).toBe('over');
  expect(localStorage.getItem('devflow_gamer_run_best')).toBe('900');
  expect(localStorage.getItem('devflow_gamer_drift_best')).not.toBeNull();
});
