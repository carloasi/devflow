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
const osClick = vi.hoisted(() => ({ fire: () => undefined as void }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_event: string, handler: () => void) => {
    osClick.fire = handler;
    return () => undefined;
  },
}));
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
const savedSecrets = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/secureStorage', () => ({
  getSecret: async (key: string) => (key === 'gh_sync_token' ? 't' : 'pass'),
  saveSecret: async (key: string, value: string) => void savedSecrets.push(`${key}=${value}`),
  deleteSecret: async (key: string) => void savedSecrets.push(`-${key}`),
}));
vi.mock('@/lib/syncCrypto', () => ({
  encryptData: async (data: unknown) => JSON.stringify(data),
  decryptData: async (text: string) => JSON.parse(text),
  isV2: () => true,
  clearDerivedKeyCache: () => undefined,
  MissingPassphraseError: class extends Error {},
}));
const workspaces = vi.hoisted(() => ({ list: [{ path: 'W' }] as { path: string }[] }));
vi.mock('@/storage/workspaceStore', () => ({ listWorkspaces: async () => workspaces.list }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }),
}));

import { toast } from 'sonner';
import { invoke } from '@tauri-apps/api/core';
import { closeSyncCenter, SyncSetupError, useSyncCenter } from '@/lib/sync/syncCenterStore';
import { FakeGitHub, res } from '@/lib/sync/testing/fakeGitHub';
import { clearRequestCache, noteRateLimit, recentWrites, resetRateLimitInfo } from '@/lib/sync/githubStorage';
import { loadSyncedShas, recordSyncedShas } from '@/lib/remoteVersions';
import { acquireSyncLock, releaseSyncLock } from '@/lib/sync/syncLock';
import { markSyncRemote, recordSyncBase } from '@/lib/syncBase';
import { markCollectionsPendingPush } from '@/storage/pendingPushStore';
import type { Environment } from '@/app/types/Environment';
import GitHubSync, { COMMIT_PAGE_SIZE, PASSPHRASE_COMMIT_MESSAGE, type GitHubSyncHandle } from './GitHubStorageClient';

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
const onImportWorkspace = vi.fn(async (_name: string) => true);
async function render(workspace: string, hasUnsyncedChanges = false) {
  await act(async () => {
    root.render(
      React.createElement(GitHubSync, {
        ref: sync,
        workspace,
        onPullWithReview,
        currentCollections: [],
        currentEnvironments: [],
        onImportWorkspace,
        onRemoteWorkspaceDeleted,
        onPullWorkspaceData,
        hasUnsyncedChanges,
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

describe('GitHub panel — status message', () => {
  it('an error is not erased by the timer of the message before it', async () => {
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"', 'Postman/Old/x.postman_collection.json': '"x"' });
    await mount();
    await click(button('List')!);
    let refuse: () => void = () => undefined;
    http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) =>
      url.includes('/git/trees') && init?.method === 'POST'
        ? new Promise(resolve => (refuse = () => resolve(res(500, { message: 'REFUSED' }))))
        : gh.handle(url, init)
    );
    await click(document.querySelector('button[aria-label=\'Delete "Old" from GitHub\']')!);
    const timers = vi.spyOn(globalThis, 'setTimeout');
    await click(button('Delete permanently')!);
    const expire = timers.mock.calls.filter(([, ms]) => ms === 5000).map(([fn]) => fn as () => void);
    timers.mockRestore();
    expect(expire.length).toBeGreaterThan(0);
    refuse();
    await flush();
    expect(document.body.textContent).toContain('REFUSED');
    await act(async () => expire.forEach(fn => fn()));
    expect(document.body.textContent).toContain('REFUSED');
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

describe('GitHub panel — changing the team passphrase', () => {
  const type = async (label: string, value: string) => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('only goes ahead when both match, and the field then holds the new one', async () => {
    const head = gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    await mount();
    await click(button("Change the team's passphrase…")!);
    const confirm = () => button('Change passphrase')!;
    await type('New passphrase', 'brand new');
    await type('Repeat the new passphrase', 'brand nwe');
    expect(document.body.textContent).toContain('The two do not match');
    expect(confirm().disabled).toBe(true);
    await type('Repeat the new passphrase', ' brand new ');
    expect(confirm().disabled).toBe(false);
    await act(async () => confirm().closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await flush();
    expect(gh.head).not.toBe(head);
    expect(document.body.textContent).toContain('Passphrase changed (1 file(s)');
    // O campo de configuração não pode gravar a antiga de volta ao perder o foco.
    const field = document.querySelector<HTMLInputElement>('input[placeholder="Required to encrypt what goes to GitHub"]')!;
    expect(field.value).toBe('brand new');
  });
});

describe('GitHub panel — the passphrase field', () => {
  const field = () => document.querySelector<HTMLInputElement>('input[placeholder="Required to encrypt what goes to GitHub"]')!;
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  const leave = () => act(async () => void field().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));

  beforeEach(async () => {
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    await mount();
    savedSecrets.length = 0;
  });

  it.each([
    ['Enter', () => field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))],
    ['Esc', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['a click outside', () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))],
  ])('%s saves what was typed, once', async (_, finish) => {
    await type('typed');
    await act(async () => void finish());
    await flush();
    expect(savedSecrets).toEqual(['gh_sync_passphrase=typed']);
  });

  it('leaving it as it was saves nothing', async () => {
    await type('pass');
    await leave();
    await flush();
    expect(savedSecrets).toEqual([]);
  });

  it('emptied, it asks before removing the saved one', async () => {
    await type('');
    await leave();
    expect(savedSecrets).toEqual([]);
    await click(button('Keep it')!);
    expect(field().value).toBe('pass');
    await type('');
    await leave();
    await click(button('Remove')!);
    expect(savedSecrets).toEqual(['-gh_sync_passphrase']);
  });
});

describe('GitHub panel — commit history window', () => {
  const row = () => button(/^second/)!;
  let sha: string;
  beforeEach(async () => {
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    sha = gh.commit({ 'Postman/W/api.postman_collection.json': '"b"' });
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) =>
      url.includes('/commits?') ? res(200, [{ sha, commit: { message: 'second' } }]) : gh.handle(url, init)
    );
    // Aberta pelo menu de workspaces: o painel do GitHub está fechado.
    await render('W');
    await act(async () => sync.current!.openCommitHistory('W'));
    await flush();
  });

  it('reverting says it worked, even with the panel closed', async () => {
    vi.mocked(toast.success).mockClear();
    await click(row());
    await click(button('Revert this commit')!);
    await click(button('Revert')!);
    await flush();
    expect(gh.head).not.toBe(sha);
    expect(vi.mocked(toast.success).mock.calls.map(([m]) => m)).toEqual([expect.stringMatching(/reverted on GitHub/)]);
  });

  it('a commit whose changes failed to load is asked again on the next click', async () => {
    const online = http.fetch.getMockImplementation()!;
    http.fetch.mockImplementation(async () => {
      throw new Error('offline');
    });
    await click(row());
    expect(document.body.textContent).toContain('offline');
    http.fetch.mockImplementation(online);
    await click(row());
    expect(document.body.textContent).not.toContain('offline');
  });

  it('Esc closes the confirmation first, then the window', async () => {
    const esc = () => act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    await click(row());
    await click(button('Revert this commit')!);
    await esc();
    expect(button('Revert')).toBeUndefined();
    expect(document.body.textContent).toContain('Commit history');
    await esc();
    expect(document.body.textContent).not.toContain('Commit history');
  });
});

describe('GitHub panel — who changed it, after a passphrase change', () => {
  it('is not whoever changed the passphrase', async () => {
    gh.commit({ 'Postman/W/pass1.postman_collection.json': '{"id":"pass1"}' });
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) =>
      url.includes('/commits?')
        ? res(200, [
            { sha: 'pass-new', commit: { message: PASSPHRASE_COMMIT_MESSAGE, author: { name: 'Admin' } } },
            { sha: 'pass-old', commit: { message: 'edit', author: { name: 'Bia' } } },
          ])
        : url.includes('ref=pass-') ? res(500, {}) : gh.handle(url, init)
    );
    await render('W');
    await act(async () => void (await sync.current!.fetchWorkspace('W')));
    expect((await sync.current!.lastChangeOf('W', 'pass1'))?.authorName).toBe('Bia');
  });
});

describe('GitHub panel — older commits', () => {
  it('"Load older commits" brings the next page, without repeating a commit that shifted', async () => {
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    const all = Array.from({ length: COMMIT_PAGE_SIZE + 5 }, (_, i) => ({ sha: `sha-${i}`, commit: { message: `change ${i}` } }));
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) => {
      if (!url.includes('/commits?')) return gh.handle(url, init);
      const page = Number(new URL(url).searchParams.get('page') ?? 1);
      // Um envio no meio: a página 2 recomeça no último commit da 1.
      return res(200, page === 1 ? all.slice(0, COMMIT_PAGE_SIZE) : all.slice(COMMIT_PAGE_SIZE - 1));
    });
    await mount();
    await act(async () => sync.current!.openCommitHistory('W'));
    await flush();
    const shown = () => [...document.querySelectorAll('button')].filter(b => /^change \d+/.test(b.textContent ?? '')).length;
    expect(shown()).toBe(COMMIT_PAGE_SIZE);
    await click(button('Load older commits')!);
    expect(shown()).toBe(COMMIT_PAGE_SIZE + 5);
    expect(button('Load older commits')).toBeUndefined();
  });
});

describe('GitHub panel — requests to GitHub', () => {
  it('checking again asks only for the listing; one file changed asks for that file', async () => {
    const files = Object.fromEntries(['r1', 'r2', 'r3'].map(id => [`Postman/W/${id}.postman_collection.json`, `{"id":"${id}"}`]));
    gh.commit({ ...files, 'Postman/W/devflow-markers.json': '[{"id":"m","name":"m","color":"red"}]' });
    await render('W');
    const check = async () => {
      gh.calls = [];
      let data: Awaited<ReturnType<GitHubSyncHandle['fetchWorkspace']>> | undefined;
      await act(async () => void (data = await sync.current!.fetchWorkspace('W', undefined, undefined, { peek: true })));
      return { data: data!, calls: gh.calls.map(c => c.url.replace(/^.*\/git\//, '').replace(/\/.*$/, '')) };
    };
    expect((await check()).calls.sort()).toEqual(['blobs', 'blobs', 'blobs', 'blobs', 'trees']);
    const again = await check();
    expect(again.calls).toEqual(['trees']);
    expect(again.data.collections).toHaveLength(3);
    expect(again.data.markers).toHaveLength(1);

    gh.commit({ 'Postman/W/r2.postman_collection.json': '{"id":"r2","v":2}' });
    const changed = await check();
    expect(changed.calls.sort()).toEqual(['blobs', 'trees']);
    expect(changed.data.collections).toContainEqual({ id: 'r2', v: 2 });
  });

  it('a workspace without markers does not ask for the catalog', async () => {
    gh.commit({ 'Postman/W/r1.postman_collection.json': '{"id":"r1"}' });
    await render('W');
    gh.calls = [];
    await act(async () => void (await sync.current!.fetchWorkspace('W')));
    expect(gh.calls.some(c => c.url.includes('devflow-markers'))).toBe(false);
  });
});

describe('GitHub panel — after a push or pull', () => {
  const file = (id: string) => `Postman/W/${id}.postman_collection.json`;

  it('who changed it last follows what the Sync Center just read, not the last pull', async () => {
    // Nomes próprios: o sha dos commits de mentira se repete entre testes, e a leitura por commit fica guardada.
    const authors = new Map<string, string>();
    const commit = (files: Record<string, string>, who: string) => void authors.set(gh.commit(files), who);
    commit({ [file('who1')]: '{"id":"who1","v":1}' }, 'Bia');
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) => {
      const asked = /\/commits\?path=([^&]+)/.exec(url);
      if (!asked) return gh.handle(url, init);
      const path = decodeURIComponent(asked[1]);
      const all = [...gh.commits.entries()];
      const touched = all.filter(([, c], i) => c.tree.get(path) !== all[i - 1]?.[1].tree.get(path)).reverse();
      return res(200, touched.map(([sha]) => ({ sha, commit: { message: 'm', author: { name: authors.get(sha), date: '2026-01-01T00:00:00Z' } } })));
    });
    await render('W');
    const read = (peek: boolean) => act(async () => void (await sync.current!.fetchWorkspace('W', undefined, undefined, { peek })));
    const who = async (id: string) => (await sync.current!.lastChangeOf('W', id))?.authorName;
    await read(false);
    expect(await who('who1')).toBe('Bia');
    commit({ [file('who1')]: '{"id":"who1","v":2}', [file('who2')]: '{"id":"who2"}' }, 'Caio');
    clearRequestCache();
    await read(true);
    expect(await who('who1')).toBe('Caio');
    expect(await who('who2')).toBe('Caio');
  });

  it('a collection deleted here and also on GitHub leaves "removed on GitHub" once pushed', async () => {
    gh.commit({ [file('c1')]: '{"id":"c1","name":"c1"}' });
    await recordSyncedShas('o/r@main', { [file('c1')]: 's1', [file('gone')]: 's2', [file('here')]: 's3' });
    await mount();
    await act(async () => void (await sync.current!.fetchWorkspace('W')));
    const c = (id: string) => ({ id, name: id, item: [] }) as never;
    await act(async () => {
      const result = await sync.current!.commitPush({
        workspaceName: 'W', scope: { kind: 'collection', rootId: 'c1' }, collections: [c('c1')], environments: [], markers: null,
        allLocal: { collections: [c('c1'), c('here')], environments: [] },
      });
      expect(result.status).toBe('pushed');
    });
    // "here" ainda existe aqui: apagada só lá, continua a ser avisada.
    expect(Object.keys(await loadSyncedShas('o/r@main')).sort()).toEqual([file('c1'), file('here')]);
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

  it('an edit made while it waits for another sync, or while it downloads, keeps the workspace out', async () => {
    gh.commit({ 'Postman/W/c1.postman_collection.json': '{"id":"c1"}' });
    await mount();
    onPullWorkspaceData.mockClear();
    const lock = acquireSyncLock('push');
    let waiting: Promise<void> | undefined;
    await act(async () => {
      waiting = sync.current!.replaceAllFromGitHub();
    });
    await render('W', true);
    await act(async () => {
      releaseSyncLock(lock);
      await waiting;
    });
    expect(onPullWorkspaceData).not.toHaveBeenCalled();

    await render('W');
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) => {
      if (url.includes('/git/blobs/') || url.includes('c1.postman')) markCollectionsPendingPush('W', ['c1']);
      return gh.handle(url, init);
    });
    await act(async () => void (await sync.current!.replaceAllFromGitHub()));
    expect(onPullWorkspaceData).not.toHaveBeenCalled();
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

describe('GitHub panel — access token written in a request', () => {
  it.each([['Cancel', 'error', 0], ['Send anyway', 'pushed', 1]] as const)('asks before sending; %s', async (answer, status, commits) => {
    await mount();
    gh.commit({ 'README.md': '"x"' });
    const before = gh.commits.size;
    let result: { status: string } | undefined;
    await act(async () => {
      void sync.current!.commitPush({
        workspaceName: 'Tokens', scope: { kind: 'workspace' }, collections: [{ id: 'c1', name: 'c1', type: 'folder', item: [] }], environments: [], markers: null,
        newTokens: ['API / Login'],
      }).then(r => { result = r; });
    });
    await flush();
    expect(document.body.textContent).toContain('API / Login');
    expect([result, gh.commits.size]).toEqual([undefined, before]);
    await click(button(answer)!);
    await act(async () => { await vi.waitFor(() => expect(result).toBeDefined()); });
    expect([result!.status, gh.commits.size - before]).toEqual([status, commits]);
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

describe('GitHub panel — receiving right after a push of yours', () => {
  const path = 'Postman/W/c1.postman_collection.json';

  it('a late answer with the version from before the push (or none) is not taken as the current one', async () => {
    await mount();
    const before = gh.commit({ [path]: '{"id":"c1","v":"before"}' });
    const read = async () => {
      clearRequestCache();
      let data: Awaited<ReturnType<GitHubSyncHandle['fetchWorkspace']>> | undefined;
      await act(async () => void (data = await sync.current!.fetchWorkspace('W')));
      return data!;
    };
    await read();
    await act(async () => void (await sync.current!.commitPush({
      workspaceName: 'W', scope: { kind: 'workspace' }, collections: [{ id: 'c1', name: 'c1', type: 'folder', item: [] }], environments: [], markers: null,
    })));
    const late = (answer: () => ReturnType<typeof res>) =>
      http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) =>
        url.includes('/contents/') && url.includes('c1.postman') ? answer() : gh.handle(url, init));

    late(() => res(200, { sha: gh.commits.get(before)!.tree.get(path), encoding: 'base64', content: btoa('{"id":"c1","v":"before"}') }));
    expect((await read()).collections[0]).not.toHaveProperty('v');
    late(() => res(404, {}));
    expect((await read()).collections).toHaveLength(1);

    // O que um colega enviou depois continua chegando.
    http.fetch.mockImplementation((url: string, init: { method?: string; body?: string }) => gh.handle(url, init));
    gh.commit({ [path]: '{"id":"c1","v":"theirs"}' });
    expect((await read()).collections[0]).toMatchObject({ v: 'theirs' });
  });

  it('finds the folder a teammate renamed, and takes the synced versions to the new name', async () => {
    await mount();
    const path = 'Postman/Ren/c1.postman_collection.json';
    gh.commit({ [path]: '{"id":"c1"}' });
    await act(async () => void (await sync.current!.fetchWorkspace('Ren')));
    await act(async () => sync.current!.markReviewed('Ren', 'collections'));
    const sha = gh.commits.get(gh.head!)!.tree.get(path)!;
    expect(await sync.current!.renamedOnGitHub('Ren')).toBeNull();

    const moved = 'Postman/Ren2/c1.postman_collection.json';
    gh.commit({ [path]: null, [moved]: '{"id":"c1"}' });
    gh.commits.get(gh.head!)!.tree.set(moved, sha);
    clearRequestCache();
    expect(await sync.current!.renamedOnGitHub('Ren')).toBe('Ren2');
    // Apagada daqui há pouco: é a listagem atrasada, não um colega.
    recentWrites.set(`o/r@main|${moved}`, { sha: null, at: Date.now(), before: [] });
    expect(await sync.current!.renamedOnGitHub('Ren')).toBeNull();
    recentWrites.clear();
    await act(async () => sync.current!.moveSynced('Ren', 'Ren2'));
    expect(await sync.current!.snapshotSynced('Ren2')).toEqual({ [moved]: sha });
    expect(await sync.current!.snapshotSynced('Ren')).toEqual({});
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

describe('GitHub panel — guided setup', () => {
  const config = () => kv.get('gh_sync_config') as { owner: string; repo: string; branch: string };
  const paste = async (selector: string, value: string) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { getData: () => value } });
    await act(async () => void document.querySelector(selector)!.dispatchEvent(event));
    await flush();
    return event;
  };
  const checks = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="setup-checks"] [data-check]')].map(li => [li.dataset.check, li.dataset.ok]);

  it('pasting the address fills everything in, saves and checks it alone', async () => {
    kv.set('gh_sync_config', { owner: '', repo: '', branch: 'main' });
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    await mount();
    expect(checks()).toEqual([]);
    await paste('#gh-repo-url', ' https://github.com/o/r.git ');
    expect(config()).toEqual({ owner: 'o', repo: 'r', branch: 'main' });
    expect(Object.fromEntries(checks())).toMatchObject({ token: 'true', repository: 'true', branch: 'true', passphrase: 'true' });
  });

  it('works in the wrong field too, and the same repository in other letters keeps its name (the sync base is under it)', async () => {
    kv.set('gh_sync_config', { owner: 'My-Org', repo: 'API', branch: 'main' });
    await mount();
    const event = await paste('input[placeholder="your-repo"]', 'https://github.com/my-org/api/tree/dev');
    expect(event.defaultPrevented).toBe(true);
    expect(config()).toEqual({ owner: 'My-Org', repo: 'API', branch: 'dev' });
  });

  it('a space around a saved name is ignored', async () => {
    kv.set('gh_sync_config', { owner: ' o', repo: 'r ', branch: ' main ' });
    gh.commit({ 'Postman/W/api.postman_collection.json': '"a"' });
    await mount();
    await click(button('Check setup')!);
    expect(Object.fromEntries(checks())).toMatchObject({ repository: 'true', branch: 'true' });
  });
});

describe('GitHub panel — what the Sync Center reads', () => {
  it('says when the way out is in the settings', async () => {
    gh.commit({ 'Postman/W/c1.postman_collection.json': '{"id":"c1"}' });
    await render('W');
    http.fetch.mockImplementation(async () => res(401, { message: 'Bad credentials' }));
    clearRequestCache();
    await expect(sync.current!.fetchWorkspace('W')).rejects.toBeInstanceOf(SyncSetupError);
    http.fetch.mockImplementation(async () => {
      throw new Error('offline');
    });
    await expect(sync.current!.fetchWorkspace('W')).rejects.not.toBeInstanceOf(SyncSetupError);
  });

  it('not configured', async () => {
    kv.set('gh_sync_config', { owner: '', repo: '', branch: 'main' });
    await render('W');
    await expect(sync.current!.fetchWorkspace('W')).rejects.toBeInstanceOf(SyncSetupError);
    await act(async () => sync.current!.openSettings());
    expect(document.querySelector('#gh-repo-url')).toBeTruthy();
  });
});

describe('GitHub panel — importing a workspace', () => {
  it('says whether the data came along or it was only opened', async () => {
    gh.commit({ 'Postman/Team/x.postman_collection.json': '"x"' });
    await mount();
    await click(button('List')!);
    const row = () => document.querySelector('button[title="Not on this computer — import it here, with its data"]')!;
    await click(row());
    expect(onImportWorkspace).toHaveBeenLastCalledWith('Team');
    expect(document.body.textContent).toContain('imported from GitHub, with its data');
    onImportWorkspace.mockResolvedValueOnce(false);
    await click(row());
    expect(document.body.textContent).toContain('Workspace "Team" is open.');
  });
});

describe('GitHub panel — Windows notification', () => {
  const path = 'Postman/W/c1.postman_collection.json';
  const notices = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === 'show_os_notification');
  const changedThere = async () => {
    gh.commit({ [path]: '{"id":"c1"}' });
    await recordSyncedShas('o/r@main', { [path]: 'older' });
    http.fetch.mockImplementation(async (url: string, init: { method?: string; body?: string }) =>
      url.includes('/commits?')
        ? res(200, [{ sha: 'abc1234', commit: { message: 'sync(W): Login changed\n\nmore', author: { name: 'Bia', date: new Date().toISOString() } } }])
        : gh.handle(url, init)
    );
    vi.mocked(invoke).mockClear();
  };
  afterEach(() => vi.restoreAllMocks());

  it('stays quiet while the app is the one in use', async () => {
    await changedThere();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    await render('W');
    await flush();
    expect(notices()).toEqual([]);
  });

  it('with the app in the background, says who and what; clicking opens the list', async () => {
    await changedThere();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await render('W');
    await flush();
    expect(notices()).toEqual([['show_os_notification', { title: '"W" changed on GitHub', body: 'Bia: sync(W): Login changed' }]]);
    let tab: string | undefined;
    const probe = createRoot(document.createElement('div'));
    const Probe = () => {
      tab = useSyncCenter()?.tab;
      return null;
    };
    await act(async () => probe.render(React.createElement(Probe)));
    await act(async () => osClick.fire());
    expect(tab).toBe('incoming');
    await act(async () => {
      closeSyncCenter();
      probe.unmount();
    });
  });
});
