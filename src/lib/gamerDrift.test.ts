import { describe, expect, it } from 'vitest';
import { cave, CEILING, CRYSTAL_W, LANTERN_X, newDrift, puff, step, type Drift } from './gamerDrift';

const DT = 1 / 60;
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const play = (d: Drift, seconds: number, random = seeded(1), bot?: (d: Drift) => void) => {
  for (let i = 0; i < seconds * 60 && !d.over; i++) { bot?.(d); step(d, DT, 300, random); }
};
const empty = () => ({ ...newDrift(), next: 1e9 });
const hover = (y: number) => (d: Drift) => { if (d.y > y + 3 && d.vy >= 0) puff(d); };

describe('Ember Drift', () => {
  it('sem soprar, cai no chão e para', () => {
    const d = empty();
    play(d, 5);
    expect(d.over).toBe(true);
    const at = d.distance;
    step(d, DT, 300);
    expect(d.distance).toBe(at);
  });

  // Se a caverna sorteasse algo impossível, quem mira no meio da passagem perderia.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('dá pra passar de tudo, até na velocidade máxima (sorteio %i)', seed => {
    const d = newDrift();
    play(d, 120, seeded(seed), g => {
      const near = g.crystals.find(c => c.x + CRYSTAL_W > LANTERN_X - 3);
      hover(near ? (near.top + near.bottom) / 2 : 26)(g);
    });
    expect(d.over).toBe(false);
    expect(d.speed).toBe(90);
    expect(d.points).toBeGreaterThan(600);
  });

  it('o teto segura a lanterna sem acabar o jogo', () => {
    const d = empty();
    play(d, 2, undefined, puff);
    expect(d.over).toBe(false);
    expect(d.y).toBeGreaterThan(CEILING);
    expect(d.y).toBeLessThan(CEILING + 6);
  });

  it('bate no cristal de cima e no de baixo, e passa no meio valendo ponto', () => {
    const at = (y: number) => {
      const d = { ...empty(), y, crystals: [{ x: 40, top: 14, bottom: 40, passed: false }] };
      play(d, 0.8, undefined, hover(y));
      return d;
    };
    expect(at(10).over).toBe(true);
    expect(at(44).over).toBe(true);
    const middle = at(27);
    expect(middle.over).toBe(false);
    expect(middle.points).toBe(10);
  });

  it('pega a mariposa e troca de caverna com os pontos', () => {
    const d = { ...empty(), moths: [{ x: 40, y: 27 }] };
    play(d, 0.6, undefined, hover(27));
    expect(d.points).toBe(5);
    expect(d.moths).toHaveLength(0);
    expect([0, 150, 450].map(points => cave({ ...d, points }))).toEqual([0, 1, 0]);
  });
});
