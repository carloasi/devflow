// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { diffTrees } from '@/lib/collectionDiff';
import { nodeHashes } from '@/lib/syncBase';
import { acquireSyncLock, releaseSyncLock } from '@/lib/sync/syncLock';
import { applyReview } from '@/lib/sync/rebase';
import { SyncDiffDialog } from './SyncDiffDialog';

// Testes de TELA da revisão: Aplicar com outro sync rodando não aplica nada
// (gravaria por cima do push que está em andamento) e a revisão fica aberta.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const req = (id: string, body: string): CollectionItem => ({
  id,
  name: id,
  type: 'request',
  method: 'GET',
  request: { url: '/x', urlexport: { host: [], path: [], raw: '/x' }, headers: [], body },
});
const col = (children: CollectionItem[]): CollectionItem[] => [
  { id: 'c1', name: 'API', type: 'folder', item: children } as CollectionItem,
];

let container: HTMLDivElement;
let root: Root;
const onApply = vi.fn();

async function mount() {
  const local = col([req('a', 'mine')]);
  const remote = col([req('a', 'theirs'), req('n', 'new')]);
  await act(async () => {
    root.render(
      React.createElement(SyncDiffDialog, {
        open: true,
        nodes: diffTrees(local, remote),
        pendingCollectionIds: new Set<string>(),
        collectionNames: new Map([['c1', 'API']]),
        onClose: () => undefined,
        onApply,
        workspace: 'W',
      })
    );
  });
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

const applyButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => /^(Apply|Aplicar)\b/.test(b.textContent?.trim() ?? ''));

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  onApply.mockClear();
  toast.error.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('review dialog — Apply and the sync lock', () => {
  it('with another sync running, Apply applies nothing and says why', async () => {
    await mount();
    const push = acquireSyncLock('push');
    try {
      const button = applyButton();
      expect(button).toBeTruthy();
      await click(button!);
      expect(onApply).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalled();
      // A revisão continua aberta, com o botão ainda lá.
      expect(applyButton()).toBeTruthy();
    } finally {
      releaseSyncLock(push);
    }
  });

  it('with nothing running, Apply applies', async () => {
    await mount();
    await click(applyButton()!);
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('review dialog — conflicts must be decided', () => {
  const synced = col([req('a', 'old'), req('b', 'old')]);
  const local = col([req('a', 'mine'), req('b', 'mine')]);
  const remote = col([req('a', 'theirs'), req('b', 'old')]);

  const open = async (props: object = {}, nodes = diffTrees(local, remote)) => {
    await act(async () => {
      root.render(
        React.createElement(SyncDiffDialog, {
          open: true, nodes, base: nodeHashes(synced), pendingCollectionIds: new Set(['c1']),
          collectionNames: new Map([['c1', 'API']]), onClose: () => undefined, onApply, workspace: 'W', ...props,
        })
      );
    });
  };
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
  const button = (text: RegExp) => buttons().find(b => text.test(b.textContent?.trim() ?? ''))!;
  const confirm = () => buttons().at(-1)!;
  /** O botão do item `a` na lista (o primeiro toggle é o da collection). */
  const rowButton = (text: RegExp) => buttons().filter(b => b.hasAttribute('aria-pressed') && text.test(b.textContent ?? ''))[1];
  const MINE = /^(Mine|Minha)$/;

  for (const mode of ['push', 'pull'] as const) {
    it(`${mode}: blocked until the conflict has a choice; Mine counts as one`, async () => {
      await open({ mode });
      expect(confirm().disabled).toBe(true);
      expect(rowButton(MINE).getAttribute('aria-pressed')).toBe('false');
      // Só 'a' é conflito: 'b' mudou só aqui.
      expect(button(/^(Decide 1 conflict first|Decida antes 1 conflito)$/)).toBeTruthy();
      await click(rowButton(MINE));
      expect(rowButton(MINE).getAttribute('aria-pressed')).toBe('true');
      expect(confirm().disabled).toBe(false);
      await click(confirm());
      expect(onApply).toHaveBeenCalledTimes(1);
      expect([...onApply.mock.calls[0][0]]).toEqual([]);
    });
  }

  it('Safe defaults and Auto merge do not decide a real conflict; All GitHub does', async () => {
    await open({ mode: 'push' }, diffTrees(local, col([req('a', 'theirs'), req('b', 'old'), req('n', 'new')])));
    await click(button(/^(Safe defaults|Padr)/));
    expect(confirm().disabled).toBe(true);
    await click(button(/^Auto merge/));
    expect(confirm().disabled).toBe(true);
    await click(button(/^(All GitHub|Tudo GitHub|Tudo do GitHub)$/));
    expect(confirm().disabled).toBe(false);
  });

  it('a new comparison with the same items asks again', async () => {
    await open();
    await click(rowButton(MINE));
    expect(confirm().disabled).toBe(false);
    await open({}, diffTrees(local, col([req('a', 'theirs, again'), req('b', 'old')])));
    expect(confirm().disabled).toBe(true);
  });

  it('Merge on a field without the three-pane editor waits for a choice there', async () => {
    const url = (u: string) => col([{ ...req('a', 'old'), request: { ...req('a', 'old').request!, url: u } }]);
    await open({ base: nodeHashes(url('/old')) }, diffTrees(url('/mine'), url('/theirs')));
    await click(button(/^Merge$/));
    expect(confirm().disabled).toBe(true);
    await click(button(/^(Use GitHub|Usar GitHub|Usar a do GitHub|Use GitHub's)$/i));
    expect(confirm().disabled).toBe(false);
  });

  it('Merge on a field with no text to edit (body type): waits for a side, and Use mine applies mine', async () => {
    const typed = (body: string, bodyType?: string) =>
      col([{ ...req('a', body), request: { ...req('a', body).request!, bodyType } } as CollectionItem]);
    // O body só o GitHub mudou: entra sozinho. O tipo, os dois.
    await open({ base: nodeHashes(typed('old')) }, diffTrees(typed('old', 'graphql'), typed('new', 'none')));
    await click(button(/^Merge$/));
    expect(confirm().disabled).toBe(true);
    const useMine = () => buttons().filter(b => /^(Use mine|Usar a minha)$/.test(b.textContent?.trim() ?? '')).at(-1)!;
    await click(useMine());
    expect(confirm().disabled).toBe(false);
    await click(confirm());
    expect(onApply.mock.calls[0][1].a).toMatchObject({ bodyType: 'graphql' });
    expect(onApply.mock.calls[0][1].a.body ?? 'new').toBe('new');
  });

  it('both reordered the same folder: also a conflict', async () => {
    const kids = (...ids: string[]) => col(ids.map(id => req(id, 'old')));
    await open({ base: nodeHashes(kids('a', 'b', 'c')), pendingCollectionIds: new Set() }, diffTrees(kids('b', 'a', 'c'), kids('a', 'c', 'b')));
    expect(confirm().disabled).toBe(true);
  });

  // A ordem mudou só aqui; a descrição, só no GitHub.
  describe('children order from one side, content from the other', () => {
    const kids = (order: string, description: string) =>
      [{ ...col([...order].map(id => req(id, 'old')))[0], description }] as CollectionItem[];
    const local = kids('cba', '');
    const remote = kids('abc', 'theirs');
    const base = nodeHashes(kids('abc', ''));
    const nodes = diffTrees(local, remote);
    const applied = async () => {
      await click(confirm());
      const [selected, overrides] = onApply.mock.calls[0];
      const [c] = applyReview(local, remote, base, nodes, { selected, overrides });
      return `${c.item!.map(i => i.id).join('')} ${(c as { description?: string }).description}`;
    };
    const last = (text: RegExp) => buttons().filter(b => text.test(b.textContent?.trim() ?? '')).at(-1)!;

    it.each([
      ['no click: both go in', [], 'cba theirs'],
      ['All GitHub: also its order', [/^(All GitHub|Tudo GitHub|Tudo do GitHub)$/], 'abc theirs'],
      ['Merge: my order stays', [/^Merge$/], 'cba theirs'],
      ['Merge, then Use GitHub on the order', [/^Merge$/, /^(Use GitHub|Usar a do GitHub)$/], 'abc theirs'],
    ] as const)('%s', async (_what, clicks, expected) => {
      await open({ base, pendingCollectionIds: new Set(['c1']) }, nodes);
      for (const text of clicks) await click(last(text));
      expect(await applied()).toBe(expected);
    });
  });

  it('restoring a commit is not blocked', async () => {
    await open({ base: null, restoreCommit: 'abc1234' });
    expect(confirm().disabled).toBe(false);
  });
});
