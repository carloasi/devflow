import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { nodeHashes } from '@/lib/syncBase';
import { discardLocalChange } from './discardChange';
import { diffTrees } from '@/lib/collectionDiff';
import { applyReview, movedConflicts, rebaseCollections } from './rebase';
import { withSubtreeFrom } from './subtreePush';

// Itens movidos de pasta em cada caminho que monta uma árvore. O diff não
// desce em pasta movida, e cada caminho perdia ou repetia algo.

const req = (id: string, url?: string) =>
  ({ id, name: id, type: 'request', method: 'GET', request: { url: url ?? 'u' } }) as unknown as CollectionItem;
const dir = (id: string, ...item: CollectionItem[]) => ({ id, name: id, type: 'folder', item }) as unknown as CollectionItem;
const show = (tree: CollectionItem[]): string =>
  tree
    .map(i => i.id + (i.request && i.request.url !== 'u' ? `=${i.request.url}` : '') + (i.item ? `(${show(i.item)})` : ''))
    .join(' ');

const base = () => [dir('root', dir('A', req('a1'), dir('G', req('g1'), req('g2'))), dir('B', req('b1')))];
/** A mesma coisa, com G movida pra B. */
const moved = (...g: CollectionItem[]) => [dir('root', dir('A', req('a1')), dir('B', req('b1'), dir('G', ...g)))];
const rebase = (local: CollectionItem[], remote: CollectionItem[]) =>
  rebaseCollections(local, remote, nodeHashes(base()), new Set(['root']));

describe('mescla: o que muda dentro de uma pasta movida', () => {
  it('eu movi a pasta; o colega editou, criou e apagou dentro dela', () => {
    const remote = [dir('root', dir('A', req('a1'), dir('G', req('g1', 'colega'), req('novo'))), dir('B', req('b1')))];
    expect(show(rebase(moved(req('g1'), req('g2')), remote).merged)).toBe('root(A(a1) B(b1 G(g1=colega novo)))');
  });

  it('o colega moveu a pasta; eu editei dentro dela', () => {
    const local = [dir('root', dir('A', req('a1'), dir('G', req('g1', 'meu'), req('g2'))), dir('B', req('b1')))];
    expect(show(rebase(local, moved(req('g1'), req('g2', 'colega'))).merged)).toBe('root(A(a1) B(b1 G(g1=meu g2=colega)))');
  });

  it('o mesmo campo dos dois lados: conflito, e até decidir fica o meu', () => {
    const remote = [dir('root', dir('A', req('a1'), dir('G', req('g1', 'colega'), req('g2'))), dir('B', req('b1')))];
    const result = rebase(moved(req('g1', 'meu'), req('g2')), remote);
    expect(show(result.merged)).toBe('root(A(a1) B(b1 G(g1=meu g2)))');
    expect(result.conflicts).toEqual(['g1']);
    expect(result.nodes.find(n => n.id === 'g1')).toMatchObject({ rootId: 'root', ancestorIds: ['root', 'B', 'G'], path: ['root', 'B', 'G', 'g1'], moved: true });
  });

  it('cada um moveu uma pasta pra dentro da outra: nada some', () => {
    const local = [dir('root', dir('B', req('b1'), dir('A', req('a1'), dir('G', req('g1'), req('g2')), req('meu'))))];
    const remote = [dir('root', dir('A', req('a1'), dir('G', req('g1'), req('g2')), dir('B', req('b1'))))];
    const ids = show(rebase(local, remote).merged).match(/\w+/g)!.sort();
    expect(ids).toEqual(['A', 'B', 'G', 'a1', 'b1', 'g1', 'g2', 'meu', 'root']);
  });

  it('a ordem de lá continua quando o colega moveu e criou itens', () => {
    const remote = [dir('root', dir('A', dir('G', req('g1'), req('g2'))), dir('novo', req('a1')), dir('B', req('b1')))];
    expect(show(rebase(base(), remote).merged)).toBe(show(remote));
  });
});

describe('push de um item só', () => {
  it('o que eu movi pra dentro da pasta enviada não fica repetido no GitHub', () => {
    const mine = dir('root', dir('A', req('a1'), dir('G', req('g1'), req('g2'), req('b1'))), dir('B'));
    expect(show([withSubtreeFrom(base()[0], mine, 'G')!])).toBe('root(A(a1 G(g1 g2 b1)) B())');
  });

  it('o que eu movi pra fora dela não é apagado do GitHub', () => {
    const mine = dir('root', dir('A', dir('G', req('g1'), req('g2'))), dir('B', req('b1'), req('a1')));
    expect(show([withSubtreeFrom(base()[0], mine, 'A')!])).toBe('root(A(G(g1 g2)) B(b1 a1))');
  });
});

describe('descartar', () => {
  it('o que o colega moveu pra fora da pasta descartada não some', () => {
    const remote = [dir('root', dir('A', req('a1'), dir('G', req('g1'), req('g2'), req('b1'))), dir('B'))];
    expect(show(discardLocalChange(base(), remote, 'B').tree)).toBe(show(remote));
  });

  it('descartar uma pasta criada aqui devolve o que eu tinha movido pra ela', () => {
    const local = [dir('root', dir('A', dir('G', req('g1'), req('g2'))), dir('B', req('b1')), dir('minha', req('a1'), req('nova')))];
    expect(show(discardLocalChange(local, base(), 'minha').tree)).toBe(show(base()));
  });
});

describe('revisão: conflitos de itens movidos', () => {
  const hashes = nodeHashes(base());
  const review = (local: CollectionItem[], remote: CollectionItem[], github: string[], overrides = {}) => {
    const nodes = [...diffTrees(local, remote), ...movedConflicts(local, remote, hashes)];
    const safe = nodes.filter(n => !n.moved).map(n => n.id);
    return show(applyReview(local, remote, hashes, nodes, { selected: new Set([...safe, ...github]), overrides }));
  };

  it('dentro da pasta movida: vale o lado escolhido, ou o texto mesclado', () => {
    const local = moved(req('g1', 'meu'), req('g2'));
    const remote = [dir('root', dir('A', req('a1'), dir('G', req('g1', 'colega'), req('g2'))), dir('B', req('b1')))];
    expect(review(local, remote, [])).toBe('root(A(a1) B(b1 G(g1=meu g2)))');
    expect(review(local, remote, ['g1'])).toBe('root(A(a1) B(b1 G(g1=colega g2)))');
    expect(review(local, remote, ['g1'], { g1: { url: 'juntos' } })).toBe('root(A(a1) B(b1 G(g1=juntos g2)))');
  });

  it('apaguei dentro da pasta movida o que o colega editou: pede decisão', () => {
    const local = moved(req('g2'));
    const remote = [dir('root', dir('A', req('a1'), dir('G', req('g1', 'colega'), req('g2'))), dir('B', req('b1')))];
    expect(rebase(local, remote).conflicts).toEqual(['g1']);
    expect(review(local, remote, [])).toBe('root(A(a1) B(b1 G(g2)))');
    expect(review(local, remote, ['g1'])).toBe('root(A(a1) B(b1 G(g1=colega g2)))');
  });

  it('item movido e editado dos dois lados, e cada um pra uma pasta: um conflito só', () => {
    const local = [dir('root', dir('A', dir('G', req('g1'), req('g2'))), dir('B', req('b1'), req('a1', 'meu')))];
    const remote = [dir('root', dir('A', dir('G', req('g1'), req('g2'), req('a1', 'colega'))), dir('B', req('b1')))];
    const [node, ...more] = movedConflicts(local, remote, hashes);
    expect(more).toEqual([]);
    expect(node.fields.map(f => f.field).sort()).toEqual(['folder', 'url']);
    expect(review(local, remote, [])).toBe(show(local));
    expect(review(local, remote, ['a1'])).toBe(show(remote));
  });

  it('A dentro de B aqui e B dentro de A lá: dá pra escolher qualquer um', () => {
    const inner = dir('G', req('g1'), req('g2'));
    const local = [dir('root', dir('B', req('b1'), dir('A', req('a1'), inner)))];
    const remote = [dir('root', dir('A', req('a1'), inner, dir('B', req('b1'))))];
    expect(rebase(local, remote).conflicts).toEqual(['B']);
    expect(review(local, remote, [])).toBe(show(local));
    expect(review(local, remote, ['B'])).toBe(show(remote));
  });

  it('sem base pra saber quem moveu: conflito, e não a minha pasta em silêncio', () => {
    expect(rebaseCollections(moved(req('g1'), req('g2')), base(), null, new Set()).conflicts).toEqual(['G']);
  });

  it('só um lado moveu: nada a decidir', () => {
    expect(rebase(moved(req('g1'), req('g2')), base()).conflicts).toEqual([]);
    expect(rebase(base(), moved(req('g1'), req('g2'))).conflicts).toEqual([]);
  });
});
