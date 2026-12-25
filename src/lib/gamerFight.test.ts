import { expect, it } from 'vitest';
import { draw, FIGHTERS, FRAMES, H, movesOf, newFight, ROUNDS, stances, tick, W, type FighterId } from './gamerFight';

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const ids = Object.keys(FIGHTERS) as FighterId[];

it('a luta tem entrada, golpes e K.O.; quem vence fica e entra um lutador novo', () => {
  const random = seeded(7), fight = newFight(), seen = new Set<string>(), used = new Set<string>();
  for (let match = 0; match < 150; match++) {
    expect(fight.move).toBe('');
    expect(fight.life).toEqual([1, 1]);
    fight.who.forEach(id => seen.add(id));
    let before = [1, 1], last = '';
    for (let round = 1; round < ROUNDS; round++) {
      before = [...fight.life];
      for (let f = 0; f < FRAMES; f++) tick(fight, random);
      expect(fight.move).not.toBe(last);
      last = fight.move;
      used.add(fight.move);
      expect(Math.min(...fight.life)).toBeGreaterThanOrEqual(round === ROUNDS - 1 ? 0 : 0.1);
    }
    const winner = fight.attacker, champion = fight.who[winner], loser = fight.who[1 - winner];
    expect(fight.life[1 - winner]).toBe(0);
    expect(before[winner]).toBeGreaterThanOrEqual(before[1 - winner]);
    for (let f = 0; f < FRAMES; f++) tick(fight, random);
    expect(fight.who[winner]).toBe(champion);
    expect(fight.who[1 - winner]).not.toBe(loser);
    expect(fight.who[0]).not.toBe(fight.who[1]);
  }
  expect(seen).toEqual(new Set(ids));
  expect(used).toEqual(new Set(ids.flatMap(movesOf)));
});

it('todo golpe, dos dois lados, desenha os dois lutadores e devolve cada um ao lugar', () => {
  const px = new Uint8ClampedArray(W * H * 4);
  const ink = (from: number, to: number) => {
    let n = 0;
    for (let y = 20; y < 82; y++) for (let x = from; x < to; x++) if (px[(y * W + x) * 4 + 3] > 200) n++;
    return n;
  };
  ids.forEach((id, i) => movesOf(id).forEach(move => [0, 1].forEach(side => {
    const other = ids[(i + 1) % ids.length], fight = newFight();
    Object.assign(fight, { who: side ? [other, id] : [id, other], attacker: side, move, round: 1 });
    for (fight.frame = 0; fight.frame < FRAMES; fight.frame++) draw(fight, px);
    expect(Math.min(ink(0, W / 2), ink(W / 2, W)), `${id} ${move}`).toBeGreaterThan(150);
    fight.frame = FRAMES;
    for (const s of stances(fight)) {
      expect([s.x, s.y], `${id} ${move}`).toEqual([40, 0]);
      expect([s.rot % 1, s.turn % 1].map(Math.abs), `${id} ${move}`).toEqual([0, 0]);
    }
  })));
});

it('no K.O. quem perde fica no chão e quem vence fica de pé', () => {
  ids.forEach(id => movesOf(id).slice(8).forEach(move => {
    const fight = newFight();
    Object.assign(fight, { who: [id, ids.find(o => o !== id)], move, round: ROUNDS - 1, frame: FRAMES - 1 });
    const [winner, loser] = stances(fight);
    expect([Math.abs(winner.rot % 1), winner.y], `${id} ${move}`).toEqual([0, 0]);
    expect([loser.rot, loser.y], `${id} ${move}`).toEqual([0.25, -12]);
  }));
});
