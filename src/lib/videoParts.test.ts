import { describe, expect, it } from 'vitest';
import { keptRanges, moveBoundary, nextPlayable, removeSide, splitAt, toggleRemoved, type VideoPart } from './videoParts';

const whole: VideoPart[] = [{ start: 0, end: 10, removed: false }];

describe('videoParts', () => {
  it('divide, remove do meio e restaura', () => {
    const parts = splitAt(splitAt(whole, 3), 6);
    expect(keptRanges(parts)).toEqual([[0, 10]]); // dividir sozinho não corta nada
    const cut = toggleRemoved(parts, 1);
    expect(keptRanges(cut)).toEqual([[0, 3], [6, 10]]);
    expect(keptRanges(toggleRemoved(cut, 1))).toEqual([[0, 10]]);
  });

  it('não divide perto demais de uma divisa', () => {
    expect(splitAt(whole, 0.05)).toBe(whole);
    expect(splitAt(whole, 10)).toBe(whole);
    const parts = splitAt(whole, 5);
    expect(splitAt(parts, 5)).toBe(parts);
  });

  it('corta antes e depois, mesmo em cima de uma divisa', () => {
    const parts = splitAt(whole, 5);
    expect(keptRanges(removeSide(parts, 5, 'before'))).toEqual([[5, 10]]);
    expect(keptRanges(removeSide(parts, 5, 'after'))).toEqual([[0, 5]]);
    expect(keptRanges(removeSide(removeSide(parts, 2, 'before'), 8, 'after'))).toEqual([[2, 8]]);
  });

  it('mover a divisa ajusta as duas partes e para antes de engolir uma delas', () => {
    const parts = toggleRemoved(splitAt(splitAt(whole, 3), 6), 1);
    expect(keptRanges(moveBoundary(parts, 0, 4))).toEqual([[0, 4], [6, 10]]);
    expect(moveBoundary(parts, 0, 9)[0].end).toBeCloseTo(5.9);
    expect(moveBoundary(parts, 1, -5)[1].end).toBeCloseTo(3.1);
    expect(moveBoundary(parts, 0, 3)).toBe(parts);
    expect(moveBoundary(parts, 2, 5)).toBe(parts); // a última parte não tem divisa depois
  });

  it('cortar de um lado que já não tem nada não muda nada', () => {
    expect(removeSide(whole, 0, 'before')).toBe(whole);
    const cut = removeSide(whole, 5, 'after');
    expect(removeSide(cut, 7, 'after')).toBe(cut);
  });

  it('a prévia pula o que foi removido e para no fim', () => {
    const ranges = keptRanges(toggleRemoved(splitAt(splitAt(whole, 3), 6), 1));
    expect(nextPlayable(ranges, 1)).toBe(1);
    expect(nextPlayable(ranges, 3)).toBe(6);
    expect(nextPlayable(ranges, 5.99)).toBe(5.99); // o player parou um tiquinho antes: não volta a pular
    expect(nextPlayable(ranges, 9.97)).toBeNull();
    expect(nextPlayable([], 1)).toBeNull();
  });
});
