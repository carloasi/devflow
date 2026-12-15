import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { dropRepeatedItems } from './repeatedItems';

const req = (id: string, url = id) =>
  ({ id, name: 'Sales Report', type: 'request', method: 'GET', request: { url } }) as unknown as CollectionItem;
const dir = (id: string, ...item: CollectionItem[]) => ({ id, name: id, type: 'folder', item }) as unknown as CollectionItem;

describe('dropRepeatedItems', () => {
  it('tira as cópias idênticas da mesma pasta, em qualquer nível', () => {
    const abc = () => [req('a'), req('b'), req('c')];
    expect(dropRepeatedItems([dir('root', dir('F', ...abc(), ...abc(), ...abc()))])).toEqual([dir('root', dir('F', ...abc()))]);
  });

  it('mantém mesmo id com conteúdo diferente ou em outra pasta', () => {
    const tree = [dir('root', req('a'), req('a', 'outra'), dir('F', req('a')))];
    expect(dropRepeatedItems(tree)).toBe(tree);
  });

  it('mantém requests iguais com ids diferentes (duplicadas de propósito)', () => {
    const tree = [dir('root', req('a', 'x'), req('b', 'x'))];
    expect(dropRepeatedItems(tree)).toBe(tree);
  });

  it('mantém pastas de mesmo id cujos filhos têm ids diferentes', () => {
    const tree = [dir('root', dir('F', req('a', 'x')), dir('F', req('b', 'x')))];
    expect(dropRepeatedItems(tree)).toBe(tree);
  });
});
