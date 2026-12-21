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

describe('buildItemCurl: redactSecrets troca JWTs por um placeholder (Postman trava o import neles)', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJuYmYiOjF9.7lqlonnN_fKsmFjpMAdTSb4z88MsRp9NjVZ8tHUqu6Q';

  it('Authorization: Bearer <jwt> vira Authorization: Bearer <token>', () => {
    const curl = buildItemCurl(item({ auth: { type: 'bearer', token: jwt } as never }), {}, true);
    expect(curl).toContain(`--header 'Authorization: Bearer <token>'`);
    expect(curl).not.toContain(jwt);
  });

  it('header customizado com um JWT cru também é trocado', () => {
    const curl = buildItemCurl(item({ headers: [{ key: 'jwtQuoteToken', value: jwt, enabled: true }] }), {}, true);
    expect(curl).toContain(`--header 'jwtQuoteToken: <token>'`);
    expect(curl).not.toContain(jwt);
  });

  it('sem redactSecrets, o valor original continua saindo', () => {
    const curl = buildItemCurl(item({ auth: { type: 'bearer', token: jwt } as never }), {});
    expect(curl).toContain(jwt);
  });

  it('valor com 3 pedaços separados por ponto mas sem JWT real não é mexido (falso positivo)', () => {
    const curl = buildItemCurl(
      item({ headers: [{ key: 'User-Agent', value: 'MyApp/1.2.3', enabled: true }] }),
      {},
      true
    );
    expect(curl).toContain(`--header 'User-Agent: MyApp/1.2.3'`);
  });
});
