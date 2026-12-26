// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { answerEcho, echoScore, flip, follow, newEcho, newPairs, newTrail, RELICS, RUNES, STARS } from './brainGames';
import { keepBest, readBest } from './gameBest';

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

afterEach(() => localStorage.clear());

describe('Rune Echo', () => {
  it('acertar tudo aumenta a sequência sem mudar o começo; errar acaba', () => {
    const random = seeded(3);
    let echo = newEcho(random);
    expect(echoScore({ ...echo, over: true })).toBe(0);
    for (let round = 0; round < 5; round++) {
      const before = echo.sequence;
      for (const pick of before) echo = answerEcho(echo, pick, random);
      expect(echo).toMatchObject({ at: 0, over: false });
      expect(echo.sequence.slice(0, -1)).toEqual(before);
    }
    expect(echo.sequence.every(r => r >= 0 && r < RUNES)).toBe(true);
    const lost = answerEcho(echo, (echo.sequence[0] + 1) % RUNES);
    expect(lost.over).toBe(true);
    expect(echoScore(lost)).toBe(7);
    expect(answerEcho(lost, lost.sequence[0])).toBe(lost);
  });
});

describe('Twin Relics', () => {
  it('cada relíquia aparece duas vezes', () => {
    const { cards } = newPairs(seeded(5));
    expect([...cards].sort((a, b) => a - b)).toEqual(Array.from({ length: RELICS * 2 }, (_, i) => i >> 1));
  });

  it('par certo fica, par errado vira, e repetir a carta não conta jogada', () => {
    let pairs = { cards: [0, 1, 0, 1], open: [] as number[], found: [] as number[], moves: 0 };
    pairs = flip(flip(pairs, 0), 0);
    expect(pairs).toMatchObject({ open: [0], moves: 0 });
    pairs = flip(pairs, 1);
    expect(pairs).toMatchObject({ open: [0, 1], found: [], moves: 1 });
    pairs = flip(flip(pairs, 0), 2);
    expect(pairs).toMatchObject({ open: [], found: [0, 2], moves: 2 });
    expect(flip(pairs, 2)).toBe(pairs);
  });
});

describe('Star Trail', () => {
  it('só avança no número certo, até o último', () => {
    let trail = newTrail(seeded(7));
    expect(follow(trail, trail.cells.indexOf(2))).toBe(trail);
    for (let n = 1; n <= STARS; n++) trail = follow(trail, trail.cells.indexOf(n));
    expect(trail.next).toBe(STARS + 1);
  });
});

it('o recorde guarda o maior, ou o menor quando menos é melhor', () => {
  expect(readBest('a')).toBe(0);
  expect([keepBest('a', 5), keepBest('a', 3), keepBest('a', 8)]).toEqual([5, 5, 8]);
  expect([keepBest('b', 20, true), keepBest('b', 30, true), keepBest('b', 12, true)]).toEqual([20, 20, 12]);
});
