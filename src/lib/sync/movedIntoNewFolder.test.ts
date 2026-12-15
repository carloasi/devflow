import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { nodeHashes } from '@/lib/syncBase';
import { rebaseCollections } from './rebase';

// O colega cria uma pasta e move itens pra dentro dela. A pasta nova já chega
// com eles, e a cópia da pasta antiga era movida pra lá também: cada item
// ficava duas vezes (e três, em quem recebia o push seguinte).

const req = (id: string, url = id) =>
  ({ id, name: id, type: 'request', method: 'GET', request: { url } }) as unknown as CollectionItem;
const dir = (id: string, ...item: CollectionItem[]) => ({ id, name: id, type: 'folder', item }) as unknown as CollectionItem;
const show = (tree: CollectionItem[]): string =>
  tree.map(i => (i.item ? `${i.id}(${show(i.item)})` : i.id)).join(' ');
const find = (tree: CollectionItem[], id: string): CollectionItem | undefined =>
  tree.flatMap(i => [i, ...(i.item ? [find(i.item, id)] : [])]).find(i => i?.id === id);
const merge = (local: CollectionItem[], remote: CollectionItem[], base: CollectionItem[] | null) =>
  rebaseCollections(local, remote, base && nodeHashes(base), new Set()).merged;

const abc = () => [req('a'), req('b'), req('c')];

describe('itens movidos no GitHub pra dentro de uma pasta nova', () => {
  const before = () => [dir('root', dir('v1', ...abc(), req('z')))];

  it.each([
    ['antes dos outros', [dir('root', dir('v1', dir('F', ...abc()), req('z')))]],
    ['depois dos outros', [dir('root', dir('v1', req('z'), dir('F', ...abc())))]],
    ['em outra pasta', [dir('root', dir('v1', req('z')), dir('v2', dir('F', ...abc())))]],
  ])('cada item fica uma vez só (%s)', (_name, remote) => {
    const out = merge(before(), remote, before());
    expect(show([find(out, 'F')!])).toBe('F(a b c)');
    // Nada sobra na pasta antiga (a posição de F entre os irmãos não entra aqui).
    expect(show(out).match(/[a-z0-9]+/gi)!.sort()).toEqual(show(remote).match(/[a-z0-9]+/gi)!.sort());
  });

  it('não multiplica o que já está duplicado no GitHub', () => {
    const remote = [dir('root', dir('v1', dir('F', ...abc(), ...abc()), req('z')))];
    const out = show(merge(before(), remote, before()));
    expect(out.match(/\ba\b/g)).toHaveLength(1);
  });

  it('a minha edição num item movido continua', () => {
    const local = [dir('root', dir('v1', req('a', 'minha'), req('b'), req('c'), req('z')))];
    const remote = [dir('root', dir('v1', dir('F', ...abc()), req('z')))];
    const out = merge(local, remote, before());
    expect(show(out)).toBe(show(remote));
    expect(find(out, 'a')?.request?.url).toBe('minha');
  });

  it('sem base, fica onde está aqui, sem duplicar', () => {
    const remote = [dir('root', dir('v1', dir('F', ...abc()), req('z')))];
    expect(show(merge(before(), remote, null)).match(/\ba\b/g)).toHaveLength(1);
  });
});

describe('pasta movida no GitHub pra dentro de uma pasta nova', () => {
  const before = () => [dir('root', dir('X', dir('G', req('a'), req('b'))))];
  const remote = () => [dir('root', dir('X'), dir('F', dir('G', req('a', 'do colega'), req('b'), req('novo'))))];

  it('intocada aqui: vem como está lá, com as estrelas daqui', () => {
    const local = before();
    find(local, 'a')!.starred = true;
    const out = merge(local, remote(), before());
    expect(show(out)).toBe(show(remote()));
    expect(find(out, 'a')?.request?.url).toBe('do colega');
    expect(find(out, 'a')?.starred).toBe(true);
  });

  it('mexida aqui: fica a minha, com o que o colega criou nela', () => {
    const local = [dir('root', dir('X', dir('G', req('a'), req('b', 'minha'))))];
    const out = merge(local, remote(), before());
    expect(show(out)).toBe(show(remote()));
    expect(find(out, 'b')?.request?.url).toBe('minha');
  });
});
