import { describe, expect, it } from 'vitest';
import { borderRect, countdownRect } from './recorderFrame';

const screen = { width: 1920, height: 1080 };
const region = { x: 100, y: 200, width: 640, height: 360 };

describe('borderRect', () => {
  it('nunca cobre a área gravada, nem quando ela encosta na beirada da tela', () => {
    expect(borderRect(region, 1)).toEqual({ x: 97, y: 197, width: 646, height: 366 });
    expect(borderRect(region, 1.5)).toEqual({ x: 95, y: 195, width: 650, height: 370 });
    expect(borderRect({ x: 0, y: 0, ...screen }, 1)).toEqual({ x: -3, y: -3, width: 1926, height: 1086 });
  });

  it('gravando só a janela do DevFlow, fica visível dentro dela', () => {
    expect(borderRect({ x: 0, y: 0, ...screen }, 1, screen)).toEqual({ x: 0, y: 0, ...screen });
  });
});

describe('countdownRect', () => {
  it('fica no centro da área (ou da tela), sem sair da tela', () => {
    expect(countdownRect(undefined, screen, 1)).toEqual({ x: 820, y: 465, width: 280, height: 150 });
    expect(countdownRect(region, screen, 1)).toEqual({ x: 280, y: 305, width: 280, height: 150 });
    expect(countdownRect({ x: 1880, y: 0, width: 40, height: 40 }, screen, 1)).toEqual({ x: 1640, y: 0, width: 280, height: 150 });
  });
});
