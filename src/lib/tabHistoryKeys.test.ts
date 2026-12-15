import { describe, expect, it } from 'vitest';
import { getHistoryKeys, isContentUpdate, renameInHistory } from './tabHistoryKeys';

describe('getHistoryKeys', () => {
  it('mantém chaves de conteúdo editável de verdade (URL, headers, auth...)', () => {
    expect(getHistoryKeys({ urlInput: 'https://x' })).toEqual(['urlInput']);
    expect(getHistoryKeys({ requestHeadersValue: 'a: b' })).toEqual(['requestHeadersValue']);
    expect(getHistoryKeys({ name: 'Login', method: 'POST' }).sort()).toEqual(['method', 'name']);
  });

  it('tira requestBodyValue e scripts — só são editados dentro do Monaco, que já tem o próprio undo/redo', () => {
    expect(getHistoryKeys({ requestBodyValue: '{"a":1}' })).toEqual([]);
    expect(getHistoryKeys({ scripts: { preRequest: '', postResponse: '' } })).toEqual([]);
  });

  it('tira campos derivados/navegação (response, isDirty, etc.)', () => {
    expect(getHistoryKeys({ response: {}, responseTime: 120, testResults: [], activeRequestTab: 'body', isDirty: true })).toEqual([]);
  });

  it('num update misto, mantém só as chaves que contam — o body sai, o resto fica', () => {
    expect(getHistoryKeys({ requestBodyValue: 'x', bodyType: 'raw' })).toEqual(['bodyType']);
  });

  it('update vazio não gera nenhuma chave', () => {
    expect(getHistoryKeys({})).toEqual([]);
  });
});

describe('resultado gRPC', () => {
  it('não cria passo de undo, como a resposta HTTP', () => {
    expect(getHistoryKeys({ grpcResult: null, grpcStream: null })).toEqual([]);
    expect(getHistoryKeys({ grpc: {} })).toEqual(['grpc']);
  });
});

describe('isContentUpdate', () => {
  it('trocar de sub-aba ou receber resposta não é edição', () => {
    expect(isContentUpdate({ activeRequestTab: 'headers' })).toBe(false);
    expect(isContentUpdate({ response: null, responseTime: 0, testResults: [] })).toBe(false);
    expect(isContentUpdate({ grpcResult: null, grpcStream: null })).toBe(false);
  });
  it('body, scripts e docs são edição, mesmo fora do histórico', () => {
    expect(isContentUpdate({ requestBodyValue: 'x' })).toBe(true);
    expect(isContentUpdate({ description: 'x' })).toBe(true);
    expect(isContentUpdate({ activeRequestTab: 'body', urlInput: 'x' })).toBe(true);
  });
});

describe('renameInHistory', () => {
  it('o undo de outra edição não traz o nome antigo de volta', () => {
    const history = new Map([['a', [{ name: 'velho', urlInput: '1' }]], ['b', [{ name: 'outro', urlInput: '2' }]]]);
    renameInHistory(history, 'a', 'novo');
    expect(history.get('a')).toEqual([{ name: 'novo', urlInput: '1' }]);
    expect(history.get('b')).toEqual([{ name: 'outro', urlInput: '2' }]);
    expect(() => renameInHistory(history, 'x', 'n')).not.toThrow();
  });
});
