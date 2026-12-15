import { describe, it, expect } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { foldText, foldedMatches } from './foldText';
import { firstSearchResult, itemMatchesToken, parseTreeQuery } from './tree.utils';

const marked = (name: string, query: string) =>
  foldedMatches(name, parseTreeQuery(query)).map(([a, b]) => name.slice(a, b));

describe('busca sem acento', () => {
  it('casa nos dois sentidos, nome e busca', () => {
    const item = { id: '1', name: 'Cotação de Grupo', type: 'folder' } as CollectionItem;
    for (const query of ['cotacao', 'COTAÇÃO', 'cotaçao', 'cotação'.normalize('NFD')]) {
      expect(parseTreeQuery(query).every(t => itemMatchesToken(item, t)), query).toBe(true);
    }
    expect(foldText('Ünïcode')).toBe('unicode');
  });

  it('o destaque cai nas letras certas do nome original', () => {
    expect(marked('Emissão de Cotação', 'cotacao')).toEqual(['Cotação']);
    expect(marked('Ação e ação', 'acao')).toEqual(['Ação', 'ação']);
    const decomposed = 'Pré-cotação'.normalize('NFD');
    expect(marked(decomposed, 'cotacao')).toEqual(['cotação'.normalize('NFD')]);
  });
});

describe('firstSearchResult', () => {
  const item = (id: string, type: string, name = id) => ({ item: { id, name, type } as CollectionItem });
  it('prefere a request que casa; depois a primeira request; depois a pasta', () => {
    const rows = [item('f', 'folder', 'Login'), item('r1', 'request', 'x'), item('r2', 'request', 'Login')];
    expect(firstSearchResult(rows, ['login'])?.id).toBe('r2');
    expect(firstSearchResult(rows.slice(0, 2), ['login'])?.id).toBe('r1');
    expect(firstSearchResult(rows.slice(0, 1), ['login'])?.id).toBe('f');
    expect(firstSearchResult([], ['login'])).toBeNull();
  });
});
