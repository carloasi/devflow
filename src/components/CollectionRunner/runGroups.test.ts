import { describe, expect, it } from 'vitest';
import { countedLabels } from './runGroups';

describe('countedLabels (aviso de parada)', () => {
  it('conta os repetidos e resume os muitos', () => {
    expect(countedLabels(['Pay', 'Order', 'Pay', 'Pay'])).toBe('Pay (×3), Order');
    expect(countedLabels(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more');
    expect(countedLabels(['a', 'b', 'c', 'd'], Infinity)).toBe('a, b, c, d');
  });
});
