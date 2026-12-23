import { describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    get = async (k: string) => data.get(k);
    set = async (k: string, v: unknown) => { data.set(k, v); };
    delete = async (k: string) => data.delete(k);
    keys = async () => [...data.keys()];
  },
}));

import { loadCompareBase, loadLastRun, onRunStored, saveCompareBase, saveLastRun, type StoredRun } from './runHistory';

describe('onRunStored', () => {
  it('avisa depois de gravar, com o mesmo objeto, até cancelar', async () => {
    const run: StoredRun = { collectionId: 'f', collectionName: 'F', finishedAt: '2026-12-12T11:00:00Z', entries: [] };
    const seen: StoredRun[] = [];
    const off = onRunStored(r => seen.push(r));
    await saveLastRun(run);
    expect(seen[0]).toBe(run);
    expect((await loadLastRun('f'))?.finishedAt).toBe(run.finishedAt);
    off();
    await saveLastRun(run);
    expect(seen).toHaveLength(1);
  });
});

describe('run grande', () => {
  it('gravado e lido de volta: todas as linhas, com o environment de cada passo (também na referência da comparação)', async () => {
    const entries = Array.from({ length: 1000 }, (_, i) => ({
      id: String(i), itemId: 'a', iteration: 1, name: 'Order', state: 'success',
      outcome: { itemId: 'a', status: 'success', responseTime: 1, tests: [], logs: [], variablesSet: [], envAfter: { big: 'k'.repeat(25_000), step: String(i) } },
    }));
    const big = { collectionId: 'big', collectionName: 'Big', finishedAt: 'x', entries } as unknown as StoredRun;
    await saveLastRun(big);
    await saveCompareBase('big', big, 'x');
    // Antes: 200 linhas e truncated.
    expect(await loadLastRun('big')).toEqual(big);
    expect(await loadCompareBase('big', 'x')).toEqual(big);
  });
});
