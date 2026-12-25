import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import type { Environment } from '@/app/types/Environment';
import { nodeHashes } from '@/lib/syncBase';
import { environmentHashes } from './envMerge';
import {
  baseIsFromRemote,
  collectionStillIncoming,
  environmentsSeenAfterDiscard,
  envPendingAfterDiscard,
  pendingAfterDiscard,
  pendingIdsToKeepLocal,
  pushVoidsUndo,
  remoteRenameFailure,
  renamedWorkspaceFolder,
  syncedPathsToForget,
  UNDO_WINDOW_MS,
  undoDecision,
} from './workspaceSyncState';

const req = (id: string, body = ''): CollectionItem => ({
  id,
  name: id,
  type: 'request',
  method: 'GET',
  request: { url: '/x', urlexport: { host: [], path: [], raw: '/x' }, headers: [], body },
});
const col = (id: string, children: CollectionItem[]): CollectionItem => ({ id, name: id, type: 'folder', item: children });
const env = (vars: Record<string, string>, id = 'e1'): Environment => ({
  id,
  name: id,
  values: Object.entries(vars).map(([key, value]) => ({ key, value, enabled: true, type: 'default' })),
});

describe('undoDecision (T, U)', () => {
  const snapshot = { workspace: 'W', at: 1_000 };
  const base = { snapshot, voidedByPush: false, now: 2_000, currentWorkspace: 'W', lastLocalEdit: 0, force: false };

  it('runs within the window, in the same workspace, with no edit after the pull', () => {
    expect(undoDecision(base)).toEqual({ kind: 'run' });
  });

  it('after a push voided it, says so instead of doing nothing silently', () => {
    expect(undoDecision({ ...base, snapshot: null, voidedByPush: true })).toEqual({ kind: 'voided' });
    expect(undoDecision({ ...base, snapshot: null })).toEqual({ kind: 'nothing' });
  });

  it('expires after the window or in another workspace', () => {
    expect(undoDecision({ ...base, now: snapshot.at + UNDO_WINDOW_MS + 1 })).toEqual({ kind: 'expired' });
    expect(undoDecision({ ...base, currentWorkspace: 'Other' })).toEqual({ kind: 'expired' });
  });

  it('asks before discarding edits made after the pull, unless confirmed', () => {
    expect(undoDecision({ ...base, lastLocalEdit: 1_500 })).toEqual({ kind: 'confirmEdits' });
    expect(undoDecision({ ...base, lastLocalEdit: 1_500, force: true })).toEqual({ kind: 'run' });
  });

  it('a push voids the undo of the same workspace only', () => {
    expect(pushVoidsUndo(snapshot, 'W')).toBe(true);
    expect(pushVoidsUndo(snapshot, 'Other')).toBe(false);
    expect(pushVoidsUndo(null, 'W')).toBe(false);
  });
});

describe('keeping the workspace here when its GitHub folder is gone (X, Z)', () => {
  it('marks every collection and environment as pending', () => {
    expect(pendingIdsToKeepLocal([col('c1', []), col('c2', [])], [env({}, 'e1')])).toEqual({
      collectionIds: ['c1', 'c2'],
      environmentIds: ['e1'],
    });
  });

  it('tolerates missing data and items without id', () => {
    expect(pendingIdsToKeepLocal(undefined, null)).toEqual({ collectionIds: [], environmentIds: [] });
    expect(pendingIdsToKeepLocal([{ name: 'no id' }, null], [{ id: '' }])).toEqual({ collectionIds: [], environmentIds: [] });
  });
});

describe('syncedPathsToForget (Y)', () => {
  it('forgets only the deleted workspace — not one whose name starts the same', () => {
    const synced = {
      'Postman/W/a.postman_collection.json': 's1',
      'Postman/W/environments/dev.postman_environment.json': 's2',
      'Postman/W2/b.postman_collection.json': 's3',
    };
    expect(syncedPathsToForget(synced, 'Postman/W')).toEqual({
      'Postman/W/a.postman_collection.json': null,
      'Postman/W/environments/dev.postman_environment.json': null,
    });
    expect(syncedPathsToForget(synced, 'Postman/W/')).toEqual(syncedPathsToForget(synced, 'Postman/W'));
  });
});

describe('remoteRenameFailure (Z)', () => {
  it('renamed or nothing to move: no failure', () => {
    expect(remoteRenameFailure('renamed')).toBeNull();
    expect(remoteRenameFailure('nothing')).toBeNull();
    expect(remoteRenameFailure(undefined)).toBeNull();
  });

  it('the silent cases (busy, no passphrase) are a failure too', () => {
    expect(remoteRenameFailure('failed')).toMatch(/sync/);
  });

  it('an error gives its message', () => {
    expect(remoteRenameFailure(undefined, new Error('A workspace named "X" already exists'))).toBe('A workspace named "X" already exists');
    expect(remoteRenameFailure(undefined, 'boom')).toBe('boom');
  });
});

describe('is the sync base about this GitHub?', () => {
  const files = { collectionPaths: ['Postman/W/c1.json'], envPaths: [] };
  const synced = { 'Postman/W/c1.json': 'b1' };

  it('only when the folder has files there and this machine synced it with that repository', () => {
    expect(baseIsFromRemote(files, synced)).toBe(true);
    // Pasta apagada no GitHub: nada lá é "apagado por alguém" item a item.
    expect(baseIsFromRemote({ collectionPaths: [], envPaths: [] }, synced)).toBe(false);
    // Outro repositório (ou branch), que já tem uma pasta com este nome.
    expect(baseIsFromRemote(files, {})).toBe(false);
  });
});

describe('pending after Discard (AA)', () => {
  const remote = [col('c1', [req('a', 'theirs'), req('b')])];

  it('the collection is equal to GitHub again: clear', () => {
    expect(pendingAfterDiscard([col('c1', [req('a', 'theirs'), req('b')])], remote, 'c1')).toBe('clear');
  });

  it('something else in it still differs: mark', () => {
    expect(pendingAfterDiscard([col('c1', [req('a', 'theirs'), req('b', 'mine')])], remote, 'c1')).toBe('mark');
  });

  it('gone from both sides: clear; only on one side: keep', () => {
    expect(pendingAfterDiscard([], [], 'c1')).toBe('clear');
    expect(pendingAfterDiscard([col('c1', [])], [], 'c1')).toBe('keep');
    expect(pendingAfterDiscard([], remote, undefined)).toBe('keep');
  });

  it('an environment still different from GitHub stays pending', () => {
    expect(envPendingAfterDiscard(env({ url: 'u' }), env({ url: 'u' }))).toBe('clear');
    expect(envPendingAfterDiscard(env({ url: 'mine' }), env({ url: 'u' }))).toBe('mark');
    expect(envPendingAfterDiscard(env({ url: 'u' }), undefined)).toBe('mark');
  });
});

describe('after discarding one item: is there more to receive?', () => {
  const none = new Set<string>();

  it('collection: a conflict or a change of theirs left keeps it unseen; other collections do not count', () => {
    const base = nodeHashes([col('c1', [req('a', '0'), req('b', '0')]), col('c2', [req('z', '0')])]);
    const remote = [col('c1', [req('a', '0'), req('b', 'theirs')]), col('c2', [req('z', 'theirs')])];
    const here = (b: string) => [col('c1', [req('a', '0'), req('b', b)]), col('c2', [req('z', '0')])];
    expect(collectionStillIncoming(here('mine'), remote, base, none, 'c1')).toBe(true);
    expect(collectionStillIncoming(here('0'), remote, base, none, 'c1')).toBe(true);
    expect(collectionStillIncoming(here('theirs'), remote, base, none, 'c1')).toBe(false);
  });

  it('collection: only your own changes left is nothing to receive', () => {
    const synced = [col('c1', [req('a', '0'), req('b', '0')])];
    expect(collectionStillIncoming([col('c1', [req('a', '0'), req('b', 'mine')])], synced, nodeHashes(synced), none, 'c1')).toBe(false);
  });

  it('environment: seen only when nothing of theirs is left in it', () => {
    const base = environmentHashes([env({ A: '0', B: '0' }), env({ X: '0' }, 'e2')]);
    const remote = [env({ A: '0', B: 'theirs' }), env({ X: 'theirs' }, 'e2')];
    const here = (B: string) => [env({ A: '0', B }), env({ X: '0' }, 'e2')];
    expect(environmentsSeenAfterDiscard(here('mine'), remote, base, 'e1')).toBeNull();
    expect(environmentsSeenAfterDiscard(here('0'), remote, base, 'e1')).toBeNull();
    // O e2 ainda tem mudança deles: só o e1 conta como visto.
    expect(environmentsSeenAfterDiscard(here('theirs'), remote, base, 'e1')).toEqual({ rootIds: ['e1'] });
  });

  it('renamed here: what they changed in it is still to receive', () => {
    const base = environmentHashes([env({ url: '0', token: '0' })]);
    const mine = [{ ...env({ url: '0', token: '0' }), name: 'new' }];
    const e2 = env({ X: '0' }, 'e2');
    expect(environmentsSeenAfterDiscard(mine, [env({ url: 'theirs', token: '0' })], base, 'new')).toBeNull();
    // Só o outro ainda tem mudança deles.
    expect(environmentsSeenAfterDiscard([...mine, e2], [env({ url: '0', token: '0' }), env({ X: 'theirs' }, 'e2')], { ...base, ...environmentHashes([e2]) }, 'new'))
      .toEqual({ rootIds: ['e1'] });
  });

  it('environment they deleted on GitHub, discarded here: all of them count as seen (its file is forgotten)', () => {
    const e2 = env({ X: '0' }, 'e2');
    expect(environmentsSeenAfterDiscard([e2], [e2], environmentHashes([e2]), 'e1')).toBe('environments');
  });
});

describe('renamedWorkspaceFolder', () => {
  const synced = { 'Postman/A/x.json': 's1', 'Postman/A/environments/d.json': 's2' };
  const find = (files: Record<string, string>) =>
    renamedWorkspaceFolder(Object.entries(files).map(([path, sha]) => ({ path, sha })), synced, 'Postman', 'A');

  it('is the folder that has the same files, even if one was edited after the rename', () => {
    expect(find({ 'Postman/B/x.json': 'other', 'Postman/A2/x.json': 's9', 'Postman/A2/environments/d.json': 's2' })).toBe('A2');
  });

  it('is nothing when the folder was really deleted (same file names are not enough)', () => {
    expect(find({ 'Postman/B/x.json': 's9', 'backup/A/x.json': 's1' })).toBeNull();
  });
});
