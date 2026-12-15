import { describe, expect, it } from 'vitest';
import { popoverSide } from './popoverSide';

const el = (left: number, right: number) => ({ getBoundingClientRect: () => ({ left, right }) }) as unknown as Element;
const modal = el(100, 660);

describe('popoverSide', () => {
  it('fica no lado preferido quando cabe', () => {
    expect(popoverSide(el(200, 260), modal, 300, 'left')).toBe('left');
    expect(popoverSide(el(500, 560), modal, 300, 'right')).toBe('right');
  });
  it('troca quando sairia da borda', () => {
    expect(popoverSide(el(470, 580), modal, 300, 'left')).toBe('right');
    expect(popoverSide(el(180, 190), modal, 148, 'right')).toBe('left');
  });
  it('sem espaço em nenhum, o lado com mais', () => {
    expect(popoverSide(el(300, 320), el(290, 500), 400, 'right')).toBe('left');
  });
});
