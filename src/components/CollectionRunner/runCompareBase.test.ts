import { beforeEach, describe, expect, it, vi } from 'vitest';

// O run de referência de um "Run again in…", guardado ao lado do último run.
const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    get = async (k: string) => data.get(k);
    set = async (k: string, v: unknown) => { data.set(k, v); };
    delete = async (k: string) => data.delete(k);
    keys = async () => [...data.keys()];
  },
}));

import { clearCompareBase, loadAllLastRuns, loadCompareBase, saveCompareBase, saveLastRun, type StoredRun } from './runHistory';

const run = (environmentName: string, finishedAt: string): StoredRun => ({ collectionId: 'f', collectionName: 'Flow', finishedAt, environmentName, entries: [] });

describe('run de referência da comparação', () => {
  beforeEach(() => data.clear());

  it('só volta enquanto o último run é o que foi comparado com ele', async () => {
    await saveLastRun(run('QA', '2026-01-02'));
    await saveCompareBase('f', run('DEV', '2026-01-01'), '2026-01-02');
    expect((await loadCompareBase('f', '2026-01-02'))?.environmentName).toBe('DEV');
    // Outro run depois (na tela ou pelo MCP): o par não vale mais.
    expect(await loadCompareBase('f', '2026-01-03')).toBeNull();
    await clearCompareBase('f');
    expect(await loadCompareBase('f', '2026-01-02')).toBeNull();
  });

  it('não aparece como "último run" (get_last_run do MCP)', async () => {
    await saveLastRun(run('QA', '2026-01-02'));
    await saveCompareBase('f', run('DEV', '2026-01-09'), '2026-01-02');
    expect((await loadAllLastRuns()).map(r => r.environmentName)).toEqual(['QA']);
  });
});
