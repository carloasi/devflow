import { describe, expect, it } from 'vitest';
import { historyEntryUpdates, type RequestSnapshot } from './responseHistoryStore';

const entry = { savedAt: 1, status: 500, headers: {}, parsedBody: 'x', isBinary: false, responseTime: 9 };
const request: RequestSnapshot = {
  method: 'POST', urlInput: 'http://x', requestBodyValue: 'b', bodyType: 'raw', requestHeadersValue: [],
  auth: { type: 'none' }, queryParams: [], params: [],
};

describe('abrir uma resposta do histórico', () => {
  it('os testes do último envio não ficam ao lado dela', () => {
    expect(historyEntryUpdates(entry)).toMatchObject({ testResults: [], responseTime: 9 });
    expect(historyEntryUpdates(entry)).not.toHaveProperty('urlInput');
  });
  it('traz a request inteira, com os headers padrão desligados', () => {
    expect(historyEntryUpdates({ ...entry, request: { ...request, disabledDefaultHeaders: ['Accept'] } })).toMatchObject({
      method: 'POST', requestBodyValue: 'b', disabledDefaultHeaders: ['Accept'],
    });
    // Entrada gravada antes do campo: fica o que está na aba.
    expect(historyEntryUpdates({ ...entry, request })).not.toHaveProperty('disabledDefaultHeaders');
  });
});
