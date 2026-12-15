import { describe, expect, it } from 'vitest';
import { fileStamp } from './fileStamp';

describe('fileStamp', () => {
  it('usa a hora local, com zeros à esquerda', () => {
    const local = new Date(2026, 0, 5, 9, 4, 7);
    expect(fileStamp(local.toISOString())).toBe('2026-01-05-09-04-07');
  });
  it('sem data (ou inválida) usa agora', () => {
    expect(fileStamp()).toMatch(/^\d{4}(-\d{2}){5}$/);
    expect(fileStamp('x')).toMatch(/^\d{4}(-\d{2}){5}$/);
  });
});
