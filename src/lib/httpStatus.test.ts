import { describe, expect, it } from 'vitest';
import { statusText } from './httpStatus';

describe('statusText', () => {
  it('conhece os status comuns e não inventa nome para os outros', () => {
    expect([409, 422, 429, 503].map(statusText)).toEqual(['Conflict', 'Unprocessable Entity', 'Too Many Requests', 'Service Unavailable']);
    expect(statusText(599)).toBe('');
  });
});
