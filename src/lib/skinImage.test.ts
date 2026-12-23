import { describe, expect, it } from 'vitest';
import { clampVisibility, fitWithin } from './skinImage';

describe('imagem de fundo', () => {
  it('reduz pelo lado maior sem deformar', () => {
    expect(fitWithin(5120, 2880, 2560)).toEqual({ width: 2560, height: 1440 });
    expect(fitWithin(3000, 6000, 2560)).toEqual({ width: 1280, height: 2560 });
  });
  it('não amplia imagem pequena nem zera um lado', () => {
    expect(fitWithin(800, 600, 2560)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10000, 1, 2560)).toEqual({ width: 2560, height: 1 });
  });
  it('visibilidade salva inválida ou fora da faixa não some com a imagem', () => {
    expect(clampVisibility(Number('abc'))).toBe(20);
    expect(clampVisibility(0)).toBe(5);
    expect(clampVisibility(100)).toBe(80);
  });
});
