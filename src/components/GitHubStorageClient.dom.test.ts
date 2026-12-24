// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Testes de TELA do painel do GitHub, contra o GitHub de mentira dos testes
// do cliente: o "Check setup" e as pastas que só existem no GitHub (marcar e
// apagar). O que antes só dava pra conferir no app, com um repositório de
// verdade.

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
const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/tauriStore', () => ({
  storeGet: async (key: string) => kv.get(key) ?? null,
  storeSet: async (key: string, value: unknown) => void kv.set(key, value),
  storeDelete: async (key: string) => void kv.delete(key),
}));
vi.mock('@/lib/secureStorage', () => ({
  getSecret: async (key: string) => (key === 'gh_sync_token' ? 't' : 'pass'),
  saveSecret: async () => undefined,
  deleteSecret: async () => undefined,
}));
vi.mock('@/lib/syncCrypto', () => ({
  encryptData: async (data: unknown) => JSON.stringify(data),
  decryptData: async (text: string) => JSON.parse(text),
  clearDerivedKeyCache: () => undefined,
  MissingPassphraseError: class extends Error {},
}));
const workspaces = vi.hoisted(() => ({ list: [{ path: 'W' }] as { path: string }[] }));
vi.mock('@/storage/workspaceStore', () => ({ listWorkspaces: async () => workspaces.list }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }),
}));

import { toast } from 'sonner';
import { FakeGitHub, res } from '@/lib/sync/testing/fakeGitHub';
import { clearRequestCache, noteRateLimit, recentWrites, resetRateLimitInfo } from '@/lib/sync/githubStorage';
import { loadSyncedShas, recordSyncedShas } from '@/lib/remoteVersions';
import { markSyncRemote, recordSyncBase } from '@/lib/syncBase';
import type { Environment } from '@/app/types/Environment';
import GitHubSync, { type GitHubSyncHandle } from './GitHubStorageClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let gh: FakeGitHub;
const onRemoteWorkspaceDeleted = vi.fn();
const onPullWorkspaceData = vi.fn();
const sync = React.createRef<GitHubSyncHandle>();

async function flush(times = 10) {
  await act(async () => {
    for (let i = 0; i < times; i++) await new Promise(r => setTimeout(r, 0));
  });
}

const onPullWithReview = vi.fn(async () => undefined);
async function render(workspace: string) {
  await act(async () => {
    root.render(
      React.createElement(GitHubSync, {
        ref: sync,
        workspace,
        onPullWithReview,
        currentCollections: [],
        currentEnvironments: [],
        onPullCollections: () => undefined,
        onPullEnvironments: () => undefined,
        onImportWorkspace: () => undefined,
        onRemoteWorkspaceDeleted,
        onPullWorkspaceData,
      })
    );
  });
  await flush();
}

async function mount() {
  await render('W');
  // Abre o painel (o botão "GitHub Sync" da barra).
  const toggle = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.title.startsWith('GitHub Sync'));
  await click(toggle!);
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

const button = (label: string | RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(b =>
    typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent?.trim() ?? '')
  );

beforeEach(() => {
  localStorage.clear();
  kv.clear();
  kv.set('gh_sync_config', { owner: 'o', repo: 'r', branch: 'main' });
  workspaces.list = [{ path: 'W' }];
  clearRequestCache();
  recentWrites.clear();
  resetRateLimitInfo();
  onRemoteWorkspaceDeleted.mockClear();
  gh = new FakeGitHub(() => 'main');
  http.fetch.mockReset();
  http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) => gh.handle(url, init));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('GitHub panel — Check setup', () => {
  it('lists each item with ✓ when everything is right', async () => {
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    await mount();
    await click(button('Check setup')!);
    const items = [...document.querySelectorAll<HTMLElement>('[data-testid="setup-checks"] [data-check]')];
    const state = Object.fromEntries(items.map(li => [li.dataset.check, li.dataset.ok]));
    expect(state).toMatchObject({ token: 'true', repository: 'true', branch: 'true', passphrase: 'true', rateLimit: 'true' });
  });

  it('a token without write access shows ✗ on the repository, with how to fix', async () => {
    gh.canPush = false;
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    await mount();
    await click(button('Check setup')!);
    const repo = document.querySelector<HTMLElement>('[data-check="repository"]')!;
    expect(repo.dataset.ok).toBe('false');
    expect(repo.textContent).toMatch(/cannot write/);
  });
});

describe('GitHub panel — folders only on GitHub', () => {
  it('are marked, and Delete removes them from GitHub (keeping the others)', async () => {
    gh.commit({
      'Postman/W/api.postman_collection.json': '"a"',
      'Postman/Old/x.postman_collection.json': '"x"',
      'Postman/Old/environments/dev.postman_environment.json': '"d"',
    });
    await mount();
    await click(button('List')!);
    expect(document.body.textContent).toContain('only on GitHub');
    const del = document.querySelector<HTMLButtonElement>('button[aria-label=\'Delete "Old" from GitHub\']');
    expect(del).toBeTruthy();
    // O workspace que existe aqui não ganha o botão.
    expect(document.querySelector('button[aria-label=\'Delete "W" from GitHub\']')).toBeNull();

    await click(del!);
    expect(document.body.textContent).toContain('Delete workspace from GitHub?');
    await click(button('Delete permanently')!);

    expect(gh.fileAtHead('Postman/Old/x.postman_collection.json')).toBeUndefined();
    expect(gh.fileAtHead('Postman/Old/environments/dev.postman_environment.json')).toBeUndefined();
    expect(gh.fileAtHead('Postman/W/api.postman_collection.json')).toBe('a');
    expect(onRemoteWorkspaceDeleted).toHaveBeenCalledWith('Old');
    // E sai da lista.
    expect(document.querySelector('button[aria-label=\'Delete "Old" from GitHub\']')).toBeNull();
  });
});

describe('GitHub panel — nothing of the team is lost', () => {
  const env = (id: string, name: string): Environment => ({ id, name, values: [] });

  it('one environment renamed to a name someone else already used there does not replace theirs', async () => {
    const theirs = 'Postman/W/environments/prod.postman_environment.json';
    gh.commit({ [theirs]: JSON.stringify(env('theirs', 'Prod')) });
    await mount();
    await act(async () => void (await sync.current!.fetchWorkspace('W')));
    const push = (e: Environment) =>
      sync.current!.commitPush({ workspaceName: 'W', scope: { kind: 'environment', envId: e.id }, collections: [], environments: [e], markers: null });
    let result: Awaited<ReturnType<typeof push>> | undefined;
    await act(async () => void (result = await push(env('mine', 'Prod'))));
    expect(result).toMatchObject({ status: 'collision', message: expect.stringContaining('different environment named "Prod"') });
    expect(gh.fileAtHead(theirs)).toMatchObject({ id: 'theirs' });

    // O próprio environment continua subindo.
    await act(async () => void (result = await push(env('theirs', 'Prod'))));
    expect(result).toMatchObject({ status: 'pushed' });
  });

  it('restoring an old commit of a closed workspace keeps knowing what was synced (the push can ask to delete it)', async () => {
    const file = (id: string) => `Postman/Closed/${id}.postman_collection.json`;
    const old = gh.commit({ [file('c1')]: '{"id":"c1"}' });
    gh.commit({ [file('c2')]: '{"id":"c2"}' });
    await recordSyncedShas('o/r@main', { [file('c1')]: 's1', [file('c2')]: 's2' });
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) =>
      url.includes('/commits?') ? res(200, [{ sha: old, commit: { message: 'first version' } }]) : gh.handle(url, init)
    );
    await mount();
    await act(async () => sync.current!.openCommitHistory('Closed'));
    await flush();
    await click(button(/first version/)!);
    await click(button('Download this version')!);
    await click(button('Restore')!);

    expect(onPullWorkspaceData).toHaveBeenCalledWith('Closed', [{ id: 'c1' }], [], { fromCommit: true });
    expect(Object.keys(await loadSyncedShas('o/r@main'))).toEqual(expect.arrayContaining([file('c1'), file('c2')]));
  });
});

describe('GitHub panel — replace all from GitHub', () => {
  it('leaves out a workspace last synced with another branch: what was only sent there would be lost', async () => {
    gh.commit({ 'Postman/W/c1.postman_collection.json': '{"id":"c1"}', 'Postman/Other/c2.postman_collection.json': '{"id":"c2"}' });
    kv.set('gh_sync_config', { owner: 'o', repo: 'r', branch: 'dev' });
    await recordSyncBase('W', { c1: 'h' });
    kv.set('gh_sync_config', { owner: 'o', repo: 'r', branch: 'main' });
    await mount();
    const replaceAll = async () => {
      onPullWorkspaceData.mockClear();
      await act(async () => void (await sync.current!.replaceAllFromGitHub()));
      return onPullWorkspaceData.mock.calls.map(call => call[0]).sort();
    };
    expect(await replaceAll()).toEqual(['Other']);
    // Um pull ou push normal aqui já juntou os dois: volta a entrar.
    await markSyncRemote('W');
    expect(await replaceAll()).toEqual(['Other', 'W']);
  });
});

describe('GitHub panel — a late answer does not land on another workspace', () => {
  it('the "changed on GitHub" notice of W leaves the screen when another workspace opens', async () => {
    const path = 'Postman/W/c1.postman_collection.json';
    gh.commit({ [path]: '{"id":"c1"}' });
    await recordSyncedShas('o/r@main', { [path]: 'older' });
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) =>
      url.includes('/commits?') ? res(200, []) : gh.handle(url, init)
    );
    vi.mocked(toast.custom).mockClear();
    await render('W');
    await flush();
    expect(vi.mocked(toast.custom).mock.calls.map(call => call[1]?.id)).toEqual(['remote-change:W']);
    vi.mocked(toast.dismiss).mockClear();
    await render('W');
    expect(toast.dismiss).not.toHaveBeenCalled();
    await render('B');
    expect(toast.dismiss).toHaveBeenCalledWith('remote-change:W');
  });

  it('switching while the notice is still being prepared: it waits for W to open again', async () => {
    const path = 'Postman/W/c1.postman_collection.json';
    gh.commit({ [path]: '{"id":"c1"}' });
    await recordSyncedShas('o/r@main', { [path]: 'older' });
    let release = () => {};
    http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) =>
      url.includes('/commits?') ? new Promise(resolve => { release = () => resolve(res(200, [])); }) : gh.handle(url, init)
    );
    vi.mocked(toast.custom).mockClear();
    await render('W');
    await render('B');
    release();
    await flush();
    expect(toast.custom).not.toHaveBeenCalled();
    await render('W');
    release();
    await flush();
    expect(vi.mocked(toast.custom).mock.calls.map(call => call[1]?.id)).toEqual(['remote-change:W']);
  });

  it('commit history: the commits of W arriving late do not show up in the window of B', async () => {
    const answer: Record<string, () => void> = {};
    http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) => {
      const name = /\/commits\?path=Postman%2F(\w+)&/.exec(url)?.[1];
      if (!name) return gh.handle(url, init);
      return new Promise(resolve => {
        answer[name] = () => resolve(res(200, [{ sha: name.repeat(7), commit: { message: `commit of ${name}` } }]));
      });
    });
    await mount();
    await act(async () => sync.current!.openCommitHistory('W'));
    await act(async () => sync.current!.openCommitHistory('B'));
    answer.W();
    await flush();
    expect(document.body.textContent).not.toContain('commit of W');
    expect(document.body.textContent).toContain('Loading commits');
    answer.B();
    await flush();
    expect(document.body.textContent).toContain('commit of B');
  });
});

describe('GitHub panel — a read that failed is tried again', () => {
  it('the last synced version and the versions of the history', async () => {
    const path = 'Postman/W/c1.postman_collection.json';
    const sha = gh.commit({ [path]: '{"id":"c1","v":1}' });
    await recordSyncedShas('o/r@main', { [path]: gh.commits.get(sha)!.tree.get(path)! });
    let offline = false;
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) => {
      if (url.includes('/commits?')) return res(200, [{ sha, commit: { message: 'm' } }]);
      if (offline) throw new Error('offline');
      return gh.handle(url, init);
    });
    await mount();
    await act(async () => void (await sync.current!.fetchWorkspace('W')));
    clearRequestCache();
    const read = async () => {
      let out: unknown[] = [];
      await act(async () => {
        const history = await sync.current!.fileHistoryOf('W', 'c1');
        out = [await sync.current!.syncedVersionOf('W', 'c1'), await history!.read(sha)];
      });
      return out;
    };
    offline = true;
    expect(await read()).toEqual([null, null]);
    offline = false;
    expect(await read()).toEqual([{ id: 'c1', v: 1 }, { id: 'c1', v: 1 }]);
  });
});

describe('GitHub panel — preview right after a push of yours', () => {
  const push = (workspaceName: string, id: string) =>
    sync.current!.commitPush({
      workspaceName,
      scope: { kind: 'workspace' },
      collections: [{ id, name: id, type: 'folder', item: [] }],
      environments: [],
      markers: [{ id: 'm', name: 'flaky', color: '#111' }],
    });
  const peek = async (workspace: string) => {
    let data: Awaited<ReturnType<GitHubSyncHandle['fetchWorkspace']>> | undefined;
    await act(async () => void (data = await sync.current!.fetchWorkspace(workspace, undefined, undefined, { peek: true })));
    return data!;
  };

  it('a workspace with "collection" in its name does not read the marker catalog as a collection', async () => {
    await mount();
    gh.commit({ 'README.md': '"x"' });
    await act(async () => void (await push('Collections QA', 'c1')));
    expect((await peek('Collections QA')).collectionPaths).toEqual(['Postman/Collections QA/c1.postman_collection.json']);
  });

  it('shows what someone else pushed after it; a late listing still shows yours', async () => {
    await mount();
    const path = 'Postman/W/c1.postman_collection.json';
    const before = gh.commit({ [path]: '{"id":"c1","v":"before"}' });
    await act(async () => void (await sync.current!.fetchWorkspace('W')));
    await act(async () => void (await push('W', 'c1')));
    const mine = gh.head!;
    gh.head = before;
    clearRequestCache();
    expect((await peek('W')).collections[0]).not.toHaveProperty('v');

    gh.head = mine;
    gh.commit({ [path]: '{"id":"c1","v":"theirs"}' });
    clearRequestCache();
    expect((await peek('W')).collections[0]).toMatchObject({ v: 'theirs' });
  });
});

describe('GitHub panel — settings', () => {
  const type = async (value: string) => {
    const input = document.querySelector<HTMLInputElement>('input[placeholder="your-repo"]')!;
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => void (await new Promise(r => setTimeout(r, 600))));
    return input;
  };
  const savedRepo = () => (kv.get('gh_sync_config') as { repo: string }).repo;

  it('nothing is saved while typing; leaving the field or closing the panel saves', async () => {
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) =>
      url.includes('/repos/o/r/') ? gh.handle(url, init) : new Promise<never>(() => undefined)
    );
    await mount();
    http.fetch.mockClear();
    const input = await type('new');
    expect(savedRepo()).toBe('r');
    expect(http.fetch).not.toHaveBeenCalled();
    const leave = (relatedTarget: Element | null) => act(async () => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget })));
    await leave(document.querySelector('input[placeholder="your-org"]'));
    expect(savedRepo()).toBe('r');
    await leave(null);
    expect(savedRepo()).toBe('new');
    // Lendo o repositório novo, sem cobrir o botão que se está clicando.
    expect(document.body.textContent).not.toContain('Syncing workspace');

    await type('new-repo');
    expect(savedRepo()).toBe('new');
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(document.querySelector('input[placeholder="your-repo"]')).toBeNull();
    expect(savedRepo()).toBe('new-repo');
  });
});

describe('GitHub panel — requests left', () => {
  const seen = (remaining: number) =>
    noteRateLimit({
      headers: {
        get: (n: string) =>
          ({ 'X-RateLimit-Remaining': String(remaining), 'X-RateLimit-Limit': '5000', 'X-RateLimit-Reset': '1900000000' })[n] ?? null,
      },
    });

  it('shows how many are left, and highlights when few remain', async () => {
    await mount();
    await act(async () => seen(4812));
    const line = document.querySelector<HTMLElement>('[data-testid="rate-limit"]')!;
    expect(line.textContent).toMatch(/4[.,]?812 of 5[.,]?000 GitHub requests left/);
    expect(line.dataset.low).toBe('false');

    await act(async () => seen(40));
    const low = document.querySelector<HTMLElement>('[data-testid="rate-limit"]')!;
    expect(low.dataset.low).toBe('true');
    expect(low.textContent).toMatch(/may pause/);
  });
});

