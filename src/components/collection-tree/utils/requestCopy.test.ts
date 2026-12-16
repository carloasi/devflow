import { describe, expect, it } from 'vitest';
import { buildItemCurl } from './requestCopy';
import type { CollectionItem } from '@/app/types/CollectionItem';

const item = (overrides: Partial<CollectionItem['request']>): CollectionItem => ({
  id: 'r',
  name: 'R',
  type: 'request',
  method: 'GET',
  request: {
    url: 'https://x',
    urlexport: { raw: 'https://x', host: [], path: [], variable: [] },
    headers: [],
    body: '',
    bodyType: 'none',
    auth: { type: 'none' },
    scripts: { preRequest: '', postResponse: '' },
    ...overrides,
  },
});

describe('buildItemCurl: Authorization escrito à mão nos headers continua valendo', () => {
  it('Bearer: não duplica --header Authorization quando a tabela já tem um valor diferente', () => {
    const curl = buildItemCurl(
      item({
        headers: [{ key: 'Authorization', value: 'Bearer outro-token', enabled: true }],
        auth: { type: 'bearer', token: 'token-antigo' } as never,
      }),
      {}
    );
    const matches = curl.match(/--header 'Authorization:/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(curl).toContain(`--header 'Authorization: Bearer outro-token'`);
  });

  it('sem edição manual, continua mandando o token da aba Authorization', () => {
    const curl = buildItemCurl(item({ auth: { type: 'bearer', token: 'abc' } as never }), {});
    expect(curl).toContain(`--header 'Authorization: Bearer abc'`);
  });
});
