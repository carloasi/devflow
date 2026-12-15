import { describe, expect, it } from 'vitest';
import { matchesStepQuery } from './stepQuery';
import type { RunEntry } from './runCollectionRequest';

const pay = { id: 'p', itemId: 'p', iteration: 1, name: 'Pay order', rowLabel: 'negativo', method: 'POST', state: 'success', outcome: { httpStatus: 422, resolvedUrl: 'http://api/orders/50400/pay' } } as unknown as RunEntry;

describe('busca na lista de resultados', () => {
  it('nome, caso, flow, método, status e URL; todas as palavras têm que casar', () => {
    for (const q of ['', 'pay', 'NEGATIVO', 'cancel', 'post', '422', '4xx', 'orders/50400', 'pay 422', 'cancel 4xx']) {
      expect(matchesStepQuery(pay, q, 'Cancelamento'), q).toBe(true);
    }
    for (const q of ['refund', 'pay 200', '5xx', 'get']) expect(matchesStepQuery(pay, q, 'Cancelamento'), q).toBe(false);
  });
  it('um status não acha o número dentro da URL', () => {
    expect(matchesStepQuery(pay, '504')).toBe(false);
  });
  it('passo que não rodou: só nome, caso e método', () => {
    const pending = { ...pay, outcome: undefined } as RunEntry;
    expect(matchesStepQuery(pending, 'post pay')).toBe(true);
    expect(matchesStepQuery(pending, '422')).toBe(false);
  });
});
