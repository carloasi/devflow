import { describe, expect, it } from 'vitest';
import type { Tab } from '@/app/types/Tab';
import { parseCurl } from './curlParser';
import { curlToTabFields, isBlankRequestTab } from './curlToTab';

const blank = (): Tab => ({
  id: 't', name: 'New Request', method: 'GET', urlInput: '', params: [], queryParams: [],
  requestHeadersValue: [], requestBodyValue: '', bodyType: 'none', auth: { type: 'none' },
  scripts: { preRequest: '', postResponse: '' }, isNew: true, response: null, responseTime: 0,
}) as Tab;

describe('isBlankRequestTab', () => {
  it('a aba do "+" sem nada é vazia', () => {
    expect(isBlankRequestTab(blank())).toBe(true);
  });

  it('qualquer coisa escrita não é', () => {
    expect(isBlankRequestTab({ ...blank(), urlInput: 'http://x' })).toBe(false);
    expect(isBlankRequestTab({ ...blank(), requestBodyValue: '{}' })).toBe(false);
    expect(isBlankRequestTab({ ...blank(), requestHeadersValue: [{ id: 'h', key: 'X', value: '', enabled: true }] })).toBe(false);
    expect(isBlankRequestTab({ ...blank(), auth: { type: 'bearer', token: 't' } } as Tab)).toBe(false);
    expect(isBlankRequestTab({ ...blank(), scripts: { preRequest: 'x', postResponse: '' } })).toBe(false);
  });

  it('request salva, example e gRPC não são', () => {
    expect(isBlankRequestTab({ ...blank(), isNew: false })).toBe(false);
    expect(isBlankRequestTab({ ...blank(), kind: 'example' })).toBe(false);
    expect(isBlankRequestTab({ ...blank(), protocol: 'grpc' })).toBe(false);
    expect(isBlankRequestTab(null)).toBe(false);
  });
});

describe('curlToTabFields', () => {
  it('método, URL com query, headers, body e bearer', () => {
    const f = curlToTabFields(parseCurl(
      `curl -X POST 'https://api.x/y?a=1' -H 'Authorization: Bearer abc' -H 'X-A: 1' --data '{"k":1}'`
    ));
    expect(f.method).toBe('POST');
    expect(f.urlInput).toBe('https://api.x/y?a=1');
    expect(f.queryParams.map(p => [p.key, p.value])).toEqual([['a', '1']]);
    expect(f.requestBodyValue).toBe('{"k":1}');
    expect(f.bodyType).toBe('raw');
    expect(f.auth).toEqual({ type: 'bearer', token: 'abc' });
    expect(f.requestHeadersValue.map(h => h.key)).toContain('X-A');
  });
});
