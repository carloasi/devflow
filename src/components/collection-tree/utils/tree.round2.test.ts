import { describe, it, expect } from 'vitest';
import { findNodeById, numberFolderChildren, setRequestUrl, stripNumberPrefix, toggleStarNode } from './tree.utils';
import type { CollectionItem } from '@/app/types/CollectionItem';

const named = (id: string, name: string): CollectionItem =>
  ({ id, name, type: 'request', method: 'GET' }) as CollectionItem;
const folder = (id: string, children: CollectionItem[]): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem;

describe('setRequestUrl: a aba, o Copy URL e o export leem urlexport.raw', () => {
  const tree = (): CollectionItem[] => [
    folder('c', [
      {
        id: 'r',
        name: 'Req',
        type: 'request',
        request: {
          url: '{{baseUrl}}/x',
          urlexport: { host: ['h'], path: ['x'], raw: '{{baseUrl}}/x', variable: [{ key: 'id', value: '1' }] },
          headers: [],
        },
      } as unknown as CollectionItem,
    ]),
  ];

  it('grava o raw junto com a url', () => {
    const req = findNodeById(setRequestUrl(tree(), 'r', '{{otherUrl}}/x'), 'r')!.request!;
    expect(req.url).toBe('{{otherUrl}}/x');
    expect(req.urlexport.raw).toBe('{{otherUrl}}/x');
  });

  it('mantém o resto do urlexport (variáveis de path)', () => {
    const req = findNodeById(setRequestUrl(tree(), 'r', '{{otherUrl}}/x'), 'r')!.request!;
    expect(req.urlexport.variable).toEqual([{ key: 'id', value: '1' }]);
  });

  it('url igual mas raw atrasado: corrige o raw', () => {
    const antes = tree();
    antes[0].item![0].request!.urlexport.raw = '{{old}}/x';
    const req = findNodeById(setRequestUrl(antes, 'r', '{{baseUrl}}/x'), 'r')!.request!;
    expect(req.urlexport.raw).toBe('{{baseUrl}}/x');
  });
});

describe('Number items: código de status no nome não é numeração', () => {
  it('"400 - " e "404 - " ficam numa pasta pequena', () => {
    const { items } = numberFolderChildren(
      [folder('f', [named('a', '400 - Missing field'), named('b', '404 - Not found')])],
      'f'
    );
    expect(findNodeById(items, 'a')!.name).toBe('01 - 400 - Missing field');
    expect(findNodeById(items, 'b')!.name).toBe('02 - 404 - Not found');
  });

  it('renumerar de novo não empilha', () => {
    const once = numberFolderChildren([folder('f', [named('a', '400 - Missing field')])], 'f').items;
    const twice = numberFolderChildren(once, 'f').items;
    expect(findNodeById(twice, 'a')!.name).toBe('01 - 400 - Missing field');
  });

  it('numeração antiga maior que a pasta (itens removidos) ainda sai', () => {
    const { items } = numberFolderChildren([folder('f', [named('a', '11 - x'), named('b', '12 - y')])], 'f');
    expect(findNodeById(items, 'a')!.name).toBe('01 - x');
  });

  it('pasta com 150 itens: "120 - " é numeração', () => {
    expect(stripNumberPrefix('120 - x', 150)).toBe('x');
  });

  it('sozinho, sem o total, não tira um código de status', () => {
    expect(stripNumberPrefix('500 - Erro interno')).toBe('500 - Erro interno');
    expect(stripNumberPrefix('01 - Booking Flow')).toBe('Booking Flow');
  });
});

describe('toggleStarNode: desfavoritar volta para o lugar de antes', () => {
  it('âncora que também foi favoritada', () => {
    let t: CollectionItem[] = [
      { ...folder('X', []), starred: true, starredAfterId: null },
      { ...folder('A', []), starred: true, starredAfterId: 'X' },
    ];
    t = toggleStarNode(t, 'A');
    t = toggleStarNode(t, 'X');
    expect(t.map(i => i.id)).toEqual(['X', 'A']);
  });

  it('desfavoritar na ordem inversa também', () => {
    let t: CollectionItem[] = [
      { ...folder('B', []), starred: true, starredAfterId: 'X' },
      { ...folder('A', []), starred: true, starredAfterId: 'X' },
      folder('X', []),
    ];
    t = toggleStarNode(t, 'B');
    t = toggleStarNode(t, 'A');
    expect(t.map(i => i.id)).toEqual(['X', 'A', 'B']);
  });
});
