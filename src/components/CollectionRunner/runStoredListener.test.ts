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

import { loadLastRun, onRunStored, saveLastRun, type StoredRun } from './runHistory';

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
