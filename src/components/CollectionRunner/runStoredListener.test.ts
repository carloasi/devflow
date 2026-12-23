import { describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/api/core', async () => {
  const { fakeRunHistory } = await import('@/components/CollectionRunner/fakeRunHistory');
  return { invoke: vi.fn(async (command: string, args?: unknown) => fakeRunHistory(data, command, args)) };
});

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

describe('ordem das gravações', () => {
  it('a do Pause, mesmo lenta, não fica por cima da do fim; quem lê depois vê a última', async () => {
    const at = (finishedAt: string): StoredRun => ({ collectionId: 'o', collectionName: 'O', finishedAt, entries: [] });
    const { invoke } = await import('@tauri-apps/api/core');
    vi.mocked(invoke).mockImplementationOnce(async () => {
      await new Promise(r => setTimeout(r, 20));
      data.set('lastRun:o', at('pausa'));
    });
    void saveLastRun(at('pausa'));
    void saveLastRun(at('fim'));
    expect((await loadLastRun('o'))?.finishedAt).toBe('fim');
  });

  it('uma gravação que falha não trava as próximas', async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    vi.mocked(invoke).mockRejectedValueOnce(new Error('disco cheio'));
    const run: StoredRun = { collectionId: 'p', collectionName: 'P', finishedAt: '1', entries: [] };
    await saveLastRun(run);
    await saveLastRun(run);
    expect((await loadLastRun('p'))?.finishedAt).toBe('1');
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
