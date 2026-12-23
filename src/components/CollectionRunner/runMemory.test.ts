import { describe, expect, it } from 'vitest';
import { dropOldBodies, shareValues } from './runMemory';
import type { RunEntry } from './runCollectionRequest';

const entry = (id: string, body?: string) =>
  ({ id, itemId: id, iteration: 1, name: id, state: 'success', outcome: { fullResponseBody: body, responseBodySnippet: 'começo', httpStatus: 200 } }) as unknown as RunEntry;

describe('memória do run', () => {
  it('acima do teto, só os passos mais antigos perdem a resposta inteira', () => {
    const finalized = new Map(['a', 'b', 'c', 'd'].map(id => [id, entry(id, 'x'.repeat(10))]));
    expect([...dropOldBodies(finalized, 'd', 40).keys()]).toEqual([]);
    expect([...dropOldBodies(finalized, 'd', 25).keys()]).toEqual(['a', 'b']);
    expect([...finalized.values()].map(e => e.outcome!.fullResponseBody?.length)).toEqual([undefined, undefined, 10, 10]);
    expect(finalized.get('a')!.outcome).toMatchObject({ responseBodySnippet: 'começo', httpStatus: 200 });
    // O que acabou de rodar fica, mesmo sozinho acima do teto.
    expect([...dropOldBodies(finalized, 'd', 5).keys()]).toEqual(['c']);
  });

  it('shareValues não muda nenhum valor, nem o que saiu e o que entrou', () => {
    expect(shareValues({ a: '1', b: '2', gone: 'x' }, { a: '1', b: '3', c: '' })).toEqual({ a: '1', b: '3', c: '' });
  });
});
