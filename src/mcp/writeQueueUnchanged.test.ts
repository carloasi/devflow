import { describe, expect, it } from 'vitest';
import { createWriteQueue } from './writeQueue';

describe('fila de escrita: o que não mudou nada não espera', () => {
  it('unchanged: true volta na hora e não segura a escrita seguinte (antes: ~0,8 s cada)', async () => {
    const tree = [{ id: 'a' }];
    const run = createWriteQueue(() => tree, { timeoutMs: 800 });
    const started = Date.now();
    await run(async () => ({ ok: true, unchanged: true, note: 'The item already had this name.' }));
    await run(async () => ({ ok: true, unchanged: true, note: 'The folder already had these docs.' }));
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('uma escrita de verdade continua esperando a árvore mudar', async () => {
    let tree: unknown[] = [{ id: 'a' }];
    const run = createWriteQueue(() => tree, { timeoutMs: 800, pollMs: 5 });
    const write = run(async () => {
      setTimeout(() => { tree = [{ id: 'b' }]; }, 50);
      return { ok: true };
    });
    await write;
    expect(tree).toEqual([{ id: 'b' }]);
  });
});
