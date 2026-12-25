import { describe, expect, it } from 'vitest';
import { grounded, jump, newRun, release, RUNNER_X, score, step, world, type Run } from './gamerRun';

const DT = 1 / 60;
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const play = (run: Run, seconds: number, random = seeded(1), bot?: (run: Run) => void) => {
  for (let i = 0; i < seconds * 60 && !run.over; i++) { bot?.(run); step(run, DT, 300, random); }
};
const empty = () => ({ ...newRun(), next: 1e9 });

describe('Pisca Dash', () => {
  it('sem pular, perde no primeiro obstáculo', () => {
    const run = newRun();
    play(run, 20);
    expect(run.over).toBe(true);
    const at = run.distance;
    step(run, DT, 300);
    expect(run.distance).toBe(at);
  });

  // Se a fase sorteasse algo impossível, quem pula na hora certa morreria.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('dá pra passar de tudo, até na velocidade máxima (sorteio %i)', seed => {
    const run = newRun();
    play(run, 120, seeded(seed), r => {
      const near = r.things.find(t => t.kind !== 'item' && t.x + t.w > RUNNER_X);
      if (!near || !grounded(r)) return;
      const center = near.x + near.w / 2 - RUNNER_X;
      if (center <= r.speed * 0.275) jump(r);
    });
    expect(run.over).toBe(false);
    expect(run.speed).toBe(150);
    expect(score(run)).toBeGreaterThan(600);
  });

  it('segurar pula mais alto do que soltar logo', () => {
    const top = (hold: boolean) => {
      const run = empty();
      let max = 0;
      jump(run);
      for (let i = 0; i < 40; i++) { step(run, DT, 300); if (i === 2 && !hold) release(run); max = Math.max(max, run.y); }
      expect(grounded(run)).toBe(true);
      return max;
    };
    expect(top(true)).toBeGreaterThan(top(false) + 3);
  });

  it('pulo pedido no fim da queda vale; no meio do ar, não', () => {
    const run = empty();
    jump(run);
    for (let i = 0; i < 10; i++) step(run, DT, 300);
    jump(run);
    for (let i = 0; i < 40; i++) step(run, DT, 300);
    expect(grounded(run)).toBe(true);
    run.y = 2; run.vy = -40;
    jump(run);
    for (let i = 0; i < 6; i++) step(run, DT, 300);
    expect(run.vy).toBeGreaterThan(0);
  });

  it('cai no buraco, pega energia e troca de fase com os pontos', () => {
    const pit = { ...empty(), things: [{ kind: 'pit' as const, x: 25, y: 0, w: 40 }] };
    play(pit, 3);
    expect(pit.over).toBe(true);

    const run = { ...empty(), things: [{ kind: 'item' as const, x: 40, y: 6, w: 0 }] };
    play(run, 0.5);
    expect(run.items).toBe(1);
    expect(run.things).toHaveLength(0);
    expect(world(run)).toBe(0);
    expect(world({ ...run, items: 20 })).toBe(1);
    expect(world({ ...run, items: 60 })).toBe(0);
  });
});
