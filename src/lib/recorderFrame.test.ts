import { describe, expect, it } from 'vitest';
import { frameRect } from './recorderFrame';

describe('frameRect', () => {
  const screen = { width: 1920, height: 1080 };

  it('fica por fora da área, e por dentro só onde ela encosta na beirada', () => {
    expect(frameRect({ x: 100, y: 200, width: 640, height: 360 }, screen, 1)).toEqual({ x: 97, y: 197, width: 646, height: 366 });
    expect(frameRect({ x: 100, y: 200, width: 640, height: 360 }, screen, 1.5)).toEqual({ x: 95, y: 195, width: 650, height: 370 });
    expect(frameRect({ x: 0, y: 0, width: 1920, height: 1080 }, screen, 1)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it('sem área escolhida, só a contagem no centro', () => {
    expect(frameRect(undefined, screen, 1)).toEqual({ x: 820, y: 455, width: 280, height: 170 });
  });
});
