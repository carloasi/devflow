import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { toPostmanCollection } from './postmanExport';
import { parsePostmanImport } from '@/components/usePostmanImport';

// Parâmetros de query desmarcados no export/import do formato Postman v2.1:
// lá eles ficam em `url.query` com `disabled: true`.

const SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
const importUrl = (url: unknown) =>
  parsePostmanImport({ info: { name: 'X', schema: SCHEMA }, item: [{ name: 'R', request: { method: 'GET', url } }] })
    .collections![0].request!;

describe('parâmetros desmarcados no export/import Postman', () => {
  it('ida e volta: request e example mantêm os desmarcados, fora da URL', () => {
    const url = 'http://x/a?b=1';
    const request = {
      url, urlexport: { host: [], path: [], raw: url }, headers: [],
      disabledQueryParams: [{ key: 'off', value: '{{v}}&z=1' }],
    };
    const root = {
      id: 'c', name: 'C', type: 'folder',
      item: [{
        id: 'r', name: 'R', type: 'request', method: 'GET', request,
        item: [{ id: 'e', name: 'E', type: 'example', method: 'GET', request, example: { code: 200, body: '' } }],
      }],
    } as unknown as CollectionItem;

    const exported = JSON.parse(JSON.stringify(toPostmanCollection(root)));
    expect(exported.item[0].request.url.raw).toBe(url);
    expect(exported.item[0].request.url.query).toEqual([
      { key: 'b', value: '1' },
      { key: 'off', value: '{{v}}&z=1', disabled: true },
    ]);

    const back = parsePostmanImport(exported).collections![0];
    for (const item of [back, back.item![0]]) {
      expect(item.request!.url).toBe(url);
      expect(item.request!.disabledQueryParams).toEqual(request.disabledQueryParams);
    }
  });

  it('desmarcado que também está no raw sai da URL', () => {
    const req = importUrl({
      raw: 'http://x/a?b=1&off=2&b=1#topo',
      query: [{ key: 'b', value: '1' }, { key: 'off', value: '2', disabled: true }, { key: 'b', value: '1', disabled: true }],
    });
    expect(req.url).toBe('http://x/a?b=1#topo');
    expect(req.urlexport.raw).toBe('http://x/a?b=1#topo');
    expect(req.disabledQueryParams).toEqual([{ key: 'off', value: '2' }, { key: 'b', value: '1' }]);
  });

  it('único parâmetro, desmarcado e no raw: a URL fica sem "?"', () => {
    expect(importUrl({ raw: 'http://x/a?off', query: [{ key: 'off', value: null, disabled: true }] })).toMatchObject({
      url: 'http://x/a',
      disabledQueryParams: [{ key: 'off', value: '' }],
    });
  });

  it('sem desmarcado, o campo não existe', () => {
    expect(importUrl({ raw: 'http://x?b=1', query: [{ key: 'b', value: '1' }] })).not.toHaveProperty('disabledQueryParams');
  });
});
