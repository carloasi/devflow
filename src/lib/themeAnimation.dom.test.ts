// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paintTheme, parseCustomThemes, type CustomTheme } from './customThemes';
import {
  ANIMATION_MOTIONS, ANIMATION_PRESETS, ANIMATION_SHAPES, animationStyle, animationTile, readAnimation, type ThemeAnimation,
} from './themeAnimation';

const snow = ANIMATION_PRESETS.Snow;
const colors = Object.fromEntries(
  ['bg', 'sidebar', 'surface', 'hover', 'row-active', 'border', 'text', 'text-secondary', 'text-muted', 'accent', 'accent-2'].map(k => [k, '#102030']),
) as CustomTheme['colors'];
const theme: CustomTheme = { id: 'custom-1', name: 'A', base: 'dragon', colors, animation: snow };

describe('animação do tema do usuário', () => {
  it('os modelos prontos são válidos e toda forma vira um SVG bem formado', () => {
    for (const preset of Object.values(ANIMATION_PRESETS)) expect(readAnimation(preset)).toEqual(preset);
    for (const shape of ANIMATION_SHAPES) {
      const svg = animationTile({ ...snow, shape, path: shape === 'custom' ? 'M0-10L10 8H-10z' : undefined });
      expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror'), shape).toBeNull();
      expect(svg.match(/<use /g)!.length, shape).toBeGreaterThanOrEqual(snow.count);
      expect(svg, shape).not.toMatch(/NaN|undefined/);
    }
  });

  it('recusa o que não é desenho, dizendo o motivo', () => {
    const bad: [Partial<Record<keyof ThemeAnimation | 'css', unknown>>, RegExp][] = [
      [{ shape: 'dragon' }, /shape must be one of/],
      [{ motion: 'spin' }, /motion must be one of/],
      [{ colors: [] }, /colors/], [{ colors: ['red'] }, /colors/], [{ colors: Array(4).fill('#ffffff') }, /colors/],
      [{ count: 61 }, /count must be a number from 1 to 60/], [{ speed: 'x' }, /speed/], [{ size: null }, /size/],
      [{ css: 'body{}' }, /Unknown animation field: css/],
      [{ shape: 'custom' }, /path/], [{ shape: 'custom', path: 'M0 0"/><image href="https://x"/>' }, /path/],
      [{ shape: 'custom', path: `M${'0 '.repeat(2000)}` }, /path/],
    ];
    for (const [change, reason] of bad) expect(() => readAnimation({ ...snow, ...change }), JSON.stringify(change).slice(0, 60)).toThrow(reason);
    expect(readAnimation({ ...snow, count: '12' }).count).toBe(12);
  });

  it('anda exatamente uma peça e sobra uma do lado de onde vem', () => {
    for (const motion of ANIMATION_MOTIONS) {
      const style = animationStyle({ ...snow, motion }) as Record<string, string>;
      const [x, y] = [parseInt(style['--own-fx-x']), parseInt(style['--own-fx-y'])];
      if (motion === 'float' || motion === 'pulse') {
        expect([x, y, style.inset]).toEqual([0, 0, '-40px']);
        continue;
      }
      expect([0, 600]).toContain(Math.abs(x));
      expect([0, 600]).toContain(Math.abs(y));
      const [top, right, bottom, left] = style.inset.split(' ').map(v => parseInt(v));
      expect([left - right + x, top - bottom + y], motion).toEqual([0, 0]);
    }
  });

  it('usa só animações que existem no CSS', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    for (const motion of ANIMATION_MOTIONS) {
      expect(css).toContain(`@keyframes ${String(animationStyle({ ...snow, motion }).animation).split(' ')[0]} {`);
    }
  });

  it('trocar de tema tira tudo da animação', () => {
    const root = document.documentElement;
    paintTheme(theme.id, theme);
    expect(root.hasAttribute('data-own-fx')).toBe(true);
    expect(root.style.getPropertyValue('--theme-fx')).toContain('data:image/svg+xml,');
    paintTheme('dragon');
    expect(root.hasAttribute('data-own-fx')).toBe(false);
    expect(root.getAttribute('style') ?? '').not.toMatch(/fx/);
  });

  it('guarda e lê a animação; estragada, cai só ela', () => {
    const plain = { ...theme };
    delete plain.animation;
    expect(parseCustomThemes(JSON.stringify([theme, plain]))).toEqual([theme, plain]);
    expect(parseCustomThemes(JSON.stringify([{ ...theme, animation: { shape: 'x' } }]))).toEqual([plain]);
  });
});
