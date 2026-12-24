import { beforeEach, describe, expect, it, vi } from 'vitest';

// Troca da senha do time, com a criptografia de verdade (githubStorage.test
// usa uma de mentira).

const http = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: http.fetch }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    private data = new Map<string, unknown>();
    async get(key: string) {
      return this.data.get(key);
    }
    async set(key: string, value: unknown) {
      this.data.set(key, value);
    }
    async delete(key: string) {
      this.data.delete(key);
    }
  },
}));

import { loadSyncedShas, recordSyncedShas } from '@/lib/remoteVersions';
import { decryptData, encryptData, isV2 } from '@/lib/syncCrypto';
import { clearContentCache, clearRequestCache, GitHubStorageClient, recentWrites } from './githubStorage';
import { FakeGitHub } from './testing/fakeGitHub';

const A = 'Postman/W1/a.postman_collection.json';
const B = 'Postman/W2/environments/b.postman_environment.json';
const MARKERS = 'Postman/W1/devflow-markers.json';

// "legado", cifrado pelo formato antigo (chave embutida no app, sem senha).
async function legacy(data: unknown): Promise<string> {
  const bytes = (s: string) => new TextEncoder().encode(s);
  const material = await crypto.subtle.importKey('raw', bytes('PostmanClone@2026!SecureKey#Global'), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: bytes('postman-clone-github-sync-salt'), iterations: 100_000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes(JSON.stringify(data)));
  return Buffer.concat([iv, new Uint8Array(body)]).toString('base64');
}

let gh: FakeGitHub;
let branch = 0;
let c: GitHubStorageClient;
const rawAt = (path: string) => gh.blobs.get(gh.treeAt('')!.get(path)!)!;
const change = () => c.changePassphrase('Postman', 'new', 'Change the sync passphrase');

beforeEach(() => {
  clearRequestCache();
  clearContentCache();
  recentWrites.clear();
  const name = `main-${++branch}`; // o registro do que foi sincronizado é por branch
  gh = new FakeGitHub(() => name);
  http.fetch.mockReset();
  http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) => gh.handle(url, init));
  c = new GitHubStorageClient({ token: 't', owner: 'o', repo: 'r', branch: name }, 'old');
});

describe('changing the team passphrase', () => {
  it('re-encrypts every workspace in one commit; what the app did not encrypt stays as it is', async () => {
    const plain = '{"note": "not ours"}';
    const before = gh.commit({
      [A]: await encryptData({ id: 'a' }, 'old'),
      [B]: await legacy({ id: 'b' }),
      [MARKERS]: await encryptData([{ id: 'm' }], 'old'),
      'Postman/W1/notes.json': plain,
      'README.md': 'hi',
    });
    expect(await change()).toBe(3);
    expect(gh.commits.get(gh.head!)!.parent).toBe(before);
    for (const [path, content] of [[A, { id: 'a' }], [B, { id: 'b' }], [MARKERS, [{ id: 'm' }]]] as const) {
      expect(isV2(rawAt(path))).toBe(true);
      expect(await decryptData(rawAt(path), 'new')).toEqual(content);
      await expect(decryptData(rawAt(path), 'old')).rejects.toThrow();
    }
    expect(rawAt('Postman/W1/notes.json')).toBe(plain);
  });

  it('a file the current passphrase does not open cancels everything', async () => {
    const head = gh.commit({ [A]: await encryptData({ id: 'a' }, 'old'), [B]: await encryptData({ id: 'b' }, 'other') });
    await expect(change()).rejects.toThrow(B);
    expect(gh.head).toBe(head);
    expect(gh.calls.some(x => x.method === 'POST')).toBe(false);
  });

  it('someone pushing in the middle: their version is the one re-encrypted', async () => {
    gh.commit({ [A]: await encryptData({ id: 'a', v: 1 }, 'old'), [B]: await encryptData({ id: 'b' }, 'old') });
    const theirs = await encryptData({ id: 'a', v: 2 }, 'old');
    gh.beforeRefMove = () => gh.commit({ [A]: theirs });
    expect(await change()).toBe(2);
    expect(await decryptData(rawAt(A), 'new')).toEqual({ id: 'a', v: 2 });
    expect(await decryptData(rawAt(B), 'new')).toEqual({ id: 'b' });
  });

  it('reverting a commit from before the change is refused: its files no longer open, and none is deleted', async () => {
    gh.commit({ [A]: await encryptData({ id: 'a', v: 1 }, 'old'), [B]: await encryptData({ id: 'b' }, 'old') });
    const edit = gh.commit({ [A]: await encryptData({ id: 'a', v: 2 }, 'old') });
    await change();
    const changed = gh.head!;
    const after = new GitHubStorageClient({ token: 't', owner: 'o', repo: 'r', branch: `main-${branch}` }, 'new');
    for (const sha of [changed, edit]) {
      for (const workspace of ['Postman/W1', 'Postman/W2']) {
        if (sha === edit && workspace === 'Postman/W2') continue; // não mexeu nele
        await expect(after.revertCommit(sha, workspace)).rejects.toThrow();
        expect(gh.head).toBe(changed);
      }
    }
  });

  it('what a colleague sent and did not arrive here yet is still news, and a push over it is still a conflict', async () => {
    gh.commit({ [A]: await encryptData({ id: 'a', v: 1 }, 'old'), [B]: await encryptData({ id: 'b' }, 'old') });
    const [a, b] = [await c.getFile(A), await c.getFile(B)];
    await recordSyncedShas(c.repoKey, { [A]: a!.sha, [B]: b!.sha });
    gh.commit({ [A]: await encryptData({ id: 'a', v: 2 }, 'old') }); // o colega
    await change();
    const synced = await loadSyncedShas(c.repoKey);
    expect(synced[A]).toBe(a!.sha);
    expect(synced[B]).toBe(gh.treeAt('')!.get(B));
    const push = await c.commitFiles([{ path: A, content: { id: 'a', v: 'mine' } }, { path: B, content: { id: 'b', v: 'mine' } }], 'push');
    expect(push).toEqual({ ok: false, conflicts: [A] });
  });
});
