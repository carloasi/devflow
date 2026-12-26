import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { applySelectedChanges } from '@/lib/applyDiff';
import { diffTrees } from '@/lib/collectionDiff';
import { snapshotInPlace } from './snapshotInPlace';

const req = (id: string, body = '') => ({ id, name: id, type: 'request', request: { url: '/', headers: [], body } }) as unknown as CollectionItem;
const dir = (id: string, ...item: CollectionItem[]) => ({ id, name: id, type: 'folder', item }) as CollectionItem;
const show = (items: CollectionItem[], at = ''): string[] =>
  items.flatMap(i => (i.type === 'folder' ? [`${at}${i.id}/`, ...show(i.item ?? [], `${at}${i.id}/`)] : [`${at}${i.id}=${i.request?.body}`]));

/** Restaurar aceitando tudo o que a revisão mostra. */
const restore = (now: CollectionItem[], commit: CollectionItem[]) => {
  const snapshot = snapshotInPlace(now, commit);
  const nodes = diffTrees(now, snapshot);
  return { nodes: nodes.map(n => `${n.change} ${n.id}`), tree: show(applySelectedChanges(now, snapshot, new Set(nodes.map(n => n.id)))) };
};

describe('restaurar um commit de antes de uma mudança de pasta', () => {
  it('a request movida volta ao conteúdo antigo, na pasta de agora', () => {
    const out = restore([dir('c', dir('F1'), dir('F2', req('a', 'novo')))], [dir('c', dir('F1', req('a', 'velho')), dir('F2'))]);
    expect(out).toEqual({ nodes: ['modified a'], tree: ['c/', 'c/F1/', 'c/F2/', 'c/F2/a=velho'] });
  });

  it('só mudou de pasta: nada a restaurar', () => {
    const now = [dir('c', dir('F1', req('x')), dir('F2', req('b'), req('a'), req('d')))];
    expect(restore(now, [dir('c', dir('F1', req('a'), req('x')), dir('F2', req('b'), req('d')))]).nodes).toEqual([]);
  });

  it('a pasta antiga foi apagada: volta sem uma segunda cópia do que saiu dela', () => {
    const out = restore([dir('c', dir('F2', req('a', 'novo')))], [dir('c', dir('F1', req('a', 'velho'), req('z', 'z')), dir('F2'))]);
    expect(out.tree).toEqual(['c/', 'c/F1/', 'c/F1/z=z', 'c/F2/', 'c/F2/a=velho']);
  });

  it('pasta criada depois com algo antigo dentro: só sai o que não existia', () => {
    const out = restore([dir('c', dir('N', dir('M', req('a', 'novo')), req('n')))], [dir('c', req('a', 'velho'))]);
    expect(out).toEqual({ nodes: ['modified a', 'removed n'], tree: ['c/', 'c/N/', 'c/N/M/', 'c/N/M/a=velho'] });
  });

  it('pastas que trocaram uma com a outra (F2 dentro de F1 virou F1 dentro de F2)', () => {
    const out = restore([dir('c', dir('F2', dir('F1', req('a', 'novo'))))], [dir('c', dir('F1', dir('F2'), req('a', 'velho')))]);
    expect(out).toEqual({ nodes: ['modified a'], tree: ['c/', 'c/F2/', 'c/F2/F1/', 'c/F2/F1/a=velho'] });
  });

  it('sem nada movido, o commit fica como era', () => {
    const commit = [dir('c', dir('F1', req('a', 'velho'), req('z')))];
    expect(show(snapshotInPlace([dir('c', dir('F1', req('a', 'novo'), req('n')))], commit))).toEqual(show(commit));
  });
});
