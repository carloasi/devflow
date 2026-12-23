import { describe, expect, it } from 'vitest';
import { getNetlog, recordNetlog, safeNetlogUrl } from './netlogStore';

describe('netlogStore', () => {
  it('tira query, fragmento e credenciais da URL', () => {
    expect(safeNetlogUrl('https://api.x.com/a/b?token=abc#c')).toBe('https://api.x.com/a/b');
    expect(safeNetlogUrl('https://user:p4ss@api.x.com/a')).toBe('https://api.x.com/a');
    expect(safeNetlogUrl('user:p4ss@api.x.com/a')).toBe('api.x.com/a');
    expect(safeNetlogUrl('https://api.x.com/users/a@b.com')).toBe('https://api.x.com/users/a@b.com');
  });

  it('guarda as últimas 15 e conta todas as falhas', () => {
    for (let i = 0; i < 20; i++) {
      recordNetlog({ itemId: `r${i}`, name: '', method: 'GET', url: 'https://x/?k=1', status: '500', failed: true, timeMs: 1 });
    }
    const { entries, failures } = getNetlog();
    expect(entries.map(e => e.itemId)).toEqual(Array.from({ length: 15 }, (_, i) => `r${i + 5}`));
    expect(entries[0].url).toBe('https://x/');
    expect(failures).toBe(20);
  });
});
