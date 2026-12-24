import { beforeEach, describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    async get(key: string) { return structuredClone(data.get(key)); }
    async set(key: string, value: unknown) { data.set(key, structuredClone(value)); }
    async delete(key: string) { data.delete(key); }
  },
}));
const config = vi.hoisted(() => ({ branch: 'main' }));
vi.mock('./tauriStore', () => ({ storeGet: async () => ({ owner: 'o', repo: 'r', branch: config.branch }) }));

import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { environmentHashes } from './sync/envMerge';
import { pendingSinceBase } from './sync/workspaceSyncState';
import { clearSyncBase, deleteSyncBase, loadSyncBase, markSyncRemote, moveSyncBase, nodeHashes, recordSyncBase, syncRemoteChanged } from './syncBase';

beforeEach(() => {
  data.clear();
  config.branch = 'main';
});

describe('one sync base per repository/branch', () => {
  it('a push to dev leaves the base of main alone', async () => {
    await recordSyncBase('W', { a: 'main' });
    config.branch = 'dev';
    expect(await loadSyncBase('W')).toBeNull();
    expect(await syncRemoteChanged('W')).toBe(true);
    await markSyncRemote('W');
    await recordSyncBase('W', { a: 'dev' });
    expect(await syncRemoteChanged('W')).toBe(false);
    config.branch = 'main';
    expect(await loadSyncBase('W')).toEqual({ a: 'main' });
    expect(await syncRemoteChanged('W')).toBe(true);
  });

  it('a base in the old format belongs to the branch configured now', async () => {
    data.set('base:W', { a: '1' });
    expect(await loadSyncBase('W')).toEqual({ a: '1' });
    expect(await syncRemoteChanged('W')).toBe(false);
    await recordSyncBase('W', { b: '2' });
    expect(await loadSyncBase('W')).toEqual({ a: '1', b: '2' });
    config.branch = 'dev';
    expect(await loadSyncBase('W')).toBeNull();
  });

  it('clear forgets only this branch; delete and rename take all of them', async () => {
    await recordSyncBase('W', { a: 'main' });
    config.branch = 'dev';
    await recordSyncBase('W', { a: 'dev' });
    await clearSyncBase('W');
    expect(await loadSyncBase('W')).toBeNull();
    await moveSyncBase('W', 'N');
    config.branch = 'main';
    expect(await loadSyncBase('W')).toBeNull();
    expect(await loadSyncBase('N')).toEqual({ a: 'main' });
    await deleteSyncBase('N');
    expect(await loadSyncBase('N')).toBeNull();
    expect(await syncRemoteChanged('N')).toBe(false);
  });
});

describe('back to a branch it had already synced with: what is waiting for a push', () => {
  const col = (id: string, url: string) =>
    ({ id, name: id, type: 'folder', item: [{ id: `${id}-r`, name: 'r', type: 'request', method: 'GET', request: { url } }] }) as unknown as CollectionItem;
  const env = (id: string, value: string) =>
    ({ id, name: id, values: [{ id: 'k', key: 'k', value, type: 'default', enabled: true }] }) as unknown as Environment;
  const base = { ...nodeHashes([col('c1', '/1'), col('c2', '/1')]), ...environmentHashes([env('e1', '1'), env('e2', '1')]) };

  it('only what differs from the base of this branch', () => {
    expect(pendingSinceBase(base, [col('c1', '/1'), col('c2', '/1')], [env('e1', '1'), env('e2', '1')])).toEqual({ collectionIds: [], environmentIds: [], deleted: false });
    expect(pendingSinceBase(base, [col('c1', '/2'), col('c2', '/1'), col('c3', '/1')], [env('e1', '1'), env('e2', '2')])).toEqual({ collectionIds: ['c1', 'c3'], environmentIds: ['e2'], deleted: false });
  });

  it('something deleted here since then asks for a full push', () => {
    expect(pendingSinceBase(base, [col('c1', '/1')], [env('e1', '1'), env('e2', '1')]).deleted).toBe(true);
    expect(pendingSinceBase(base, [col('c1', '/1'), col('c2', '/1')], [env('e1', '1')]).deleted).toBe(true);
  });
});
