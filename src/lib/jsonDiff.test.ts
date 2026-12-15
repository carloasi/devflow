import { describe, expect, it } from 'vitest';
import { diffJson, parseJsonExact } from './jsonDiff';

const diff = (a: unknown, b: unknown) => diffJson(a, b).map(d => [d.path, d.kind]);

describe('diffJson', () => {
  it('diz o caminho de cada diferença, e ignora a ordem das chaves', () => {
    expect(diff({ a: 1, data: [{ price: { total: 10 } }] }, { data: [{ price: { total: 12 } }], a: 1 })).toEqual([['data[0].price.total', 'changed']]);
  });

  it('campo que só existe num lado, e null ou outro tipo no lugar do valor', () => {
    expect(diff({ x: 1, n: 'a', t: '1' }, { y: 2, n: null, t: 1 })).toEqual([['x', 'onlyA'], ['n', 'type'], ['t', 'type'], ['y', 'onlyB']]);
  });

  it('lista maior de um lado: só os itens a mais', () => {
    expect(diff([1, 2], [1, 2, 3])).toEqual([['[2]', 'onlyB']]);
    expect(diff([{ x: 1 }, { x: 2 }], [{ x: 1 }])).toEqual([['[1]', 'onlyA']]);
  });

  describe('listas casadas pelo campo que identifica o item', () => {
    it('item a mais no começo não desloca os outros; a ordem não conta', () => {
      const a = { items: [{ code: 'A', price: 1 }, { code: 'B', price: 2 }] };
      const b = { items: [{ code: 'C', price: 9 }, { code: 'B', price: 3 }, { code: 'A', price: 1 }] };
      expect(diffJson(a, b).map(d => [d.path, d.pattern, d.kind])).toEqual([
        ['items[code=B].price', 'items[*].price', 'changed'],
        ['items[code=C]', 'items[*]', 'onlyB'],
      ]);
    });

    it('ids gerados a cada run: usa outro campo, ou a posição', () => {
      expect(diff([{ id: 'x1', code: 'A' }, { id: 'x2', code: 'B' }], [{ id: 'y2', code: 'B' }, { id: 'y1', code: 'A' }])).toEqual([
        ['[code=A].id', 'changed'], ['[code=B].id', 'changed'],
      ]);
      expect(diff([{ id: 'x1' }], [{ id: 'y1' }])).toEqual([['[0].id', 'changed']]);
    });

    it('campo repetido não identifica; valor recusado (segredo) também não', () => {
      expect(diff([{ type: 'T', v: 1 }, { type: 'T', v: 2 }], [{ type: 'T', v: 1 }, { type: 'T', v: 3 }])).toEqual([['[1].v', 'changed']]);
      const keys = (list: string[]) => list.map(key => ({ key }));
      expect(diffJson(keys(['a', 'b']), keys(['b', 'a']), { canIdentify: () => false })).toHaveLength(2);
    });
  });

  it('chave com ponto não se confunde com caminho; "constructor" não é herdado', () => {
    expect(diff({ 'a.b': 1 }, { 'a.b': 2 })).toEqual([['["a.b"]', 'changed']]);
    expect(diff({ constructor: 1 }, {})).toEqual([['constructor', 'onlyA']]);
  });

  it('número grande: ids que só diferem no fim não viram o mesmo número', () => {
    const parse = (t: string) => (parseJsonExact(t) as { value: unknown }).value;
    expect(JSON.parse('98765432109876543210')).toBe(JSON.parse('98765432109876543211'));
    expect(diff(parse('{"id":98765432109876543210}'), parse('{"id":98765432109876543211}'))).toEqual([['id', 'changed']]);
    expect(parseJsonExact('<html>').ok).toBe(false);
  });
});
