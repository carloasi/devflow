// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BrainGames } from './BrainGames';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(React.createElement(BrainGames)));
  act(() => document.querySelector<HTMLButtonElement>('.gm-brain-toggle')!.click());
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); localStorage.clear(); document.body.innerHTML = ''; });

const panel = () => document.querySelector<HTMLElement>('.gm-brain-panel');
const cells = () => [...document.querySelectorAll<HTMLButtonElement>('.gm-brain-grid button')];
const button = (text: string) => [...panel()!.querySelectorAll('button')].find(b => b.textContent === text)!;
const click = (el: HTMLElement) => act(() => el.click());
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it('Star Trail: em ordem até o 25 dá o tempo e guarda o recorde', () => {
  click(button('Star Trail'));
  click(button('Start'));
  click(cells().find(b => b.textContent === '9')!);
  expect(panel()!.querySelectorAll('[data-wrong]')).toHaveLength(1);
  wait(12_300);
  for (let n = 1; n <= 25; n++) click(cells().find(b => b.textContent === String(n))!);
  expect(panel()!.textContent).toContain('12.3 seconds · Best 12.3');
  expect(localStorage.getItem('devflow_gamer_trail_best')).toBe('12.3');
});

it('Rune Echo: ignora cliques durante a exibição e aceita a sequência mostrada', () => {
  click(button('Start'));
  const shown: string[] = [];
  let before = '';
  for (let t = 0; t < 3000; t += 50) {
    const lit = panel()!.querySelector('[data-lit]')?.getAttribute('aria-label') ?? '';
    if (lit && !before) shown.push(lit);
    before = lit;
    if (t === 500) click(cells()[0]);
    wait(50);
  }
  expect(shown).toHaveLength(3);
  for (const name of shown) click(cells().find(b => b.getAttribute('aria-label') === name)!);
  expect(panel()!.textContent).toContain('Watch the runes');
  wait(5000);
  expect(panel()!.textContent).toContain('1 of 4');
});

it('Twin Relics: acha todos os pares; Esc fecha o painel', () => {
  click(button('Twin Relics'));
  click(button('Start'));
  const seen = cells().map((_, i) => {
    click(cells()[i]);
    const name = cells()[i].getAttribute('aria-label')!.split(': ')[1];
    wait(1000);
    return name;
  });
  expect(seen).not.toContain('hidden');
  for (const name of new Set(seen)) {
    seen.forEach((other, i) => { if (other === name && cells().length && !cells()[i].dataset.done) click(cells()[i]); });
  }
  expect(panel()!.textContent).toContain('moves · Best');
  act(() => { panel()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(panel()).toBeNull();
});
