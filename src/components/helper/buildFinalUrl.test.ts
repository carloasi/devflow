import { describe, expect, it } from 'vitest';
import { buildRequestUrl, buildUrlFromParams, disabledParamsToSave, encodeQueryString, mergeParamsFromUrl, parseQueryString, savedQueryParams } from './buildFinalUrl';

describe('parseQueryString', () => {
  it('divide cada par só no primeiro "=" (valor Base64 "abc==" não sai cortado)', () => {
    expect(parseQueryString('http://x/a?token=abc==&a=1')).toEqual([
      { key: 'token', value: 'abc==' },
      { key: 'a', value: '1' },
    ]);
  });

  it('decodifica, aceita par sem "=" e "%" malformado fica como veio', () => {
    expect(parseQueryString('http://x?q=a%20b&flag&bad=%E0%A4%A')).toEqual([
      { key: 'q', value: 'a b' },
      { key: 'flag', value: '' },
      { key: 'bad', value: '%E0%A4%A' },
    ]);
  });

  it('sem query, lista vazia', () => {
    expect(parseQueryString('http://x/a')).toEqual([]);
  });
});

describe('encodeQueryString', () => {
  it('"+" e ":" do valor saem codificados (antes "+" chegava como espaço)', () => {
    expect(encodeQueryString('http://x/voos?data=2026-11-28T10:00:00+03:00&email=a+b@x.com')).toBe(
      'http://x/voos?data=2026-11-28T10%3A00%3A00%2B03%3A00&email=a%2Bb%40x.com'
    );
  });

  it('não codifica de novo o que já veio codificado', () => {
    expect(encodeQueryString('http://x?q=a%20b&e=a%2Bb')).toBe('http://x?q=a%20b&e=a%2Bb');
  });

  it('preserva {{variáveis}} no valor e na chave, e par sem "="', () => {
    expect(encodeQueryString('{{baseUrl}}/x?{{filtro}}&id={{id}}&t={{a b}}+1&token=abc==')).toBe(
      '{{baseUrl}}/x?{{filtro}}&id={{id}}&t={{a b}}%2B1&token=abc%3D%3D'
    );
  });

  it('sem query, a URL volta igual', () => {
    expect(encodeQueryString('{{baseUrl}}/orders/:id')).toBe('{{baseUrl}}/orders/:id');
  });
});

const p = (key: string, value: string, enabled = true) => ({ id: key, key, value, enabled });

describe('buildRequestUrl (Send, Copy URL, cURL e Runner)', () => {
  it('variável com "__", com espaço e na chave chega inteira', () => {
    expect(buildRequestUrl('http://x?a={{a__b}}')).toBe('http://x?a={{a__b}}');
    expect(buildRequestUrl('http://x?a={{a b}}')).toBe('http://x?a={{a b}}');
    expect(buildRequestUrl('http://x?{{filtro}}')).toBe('http://x?{{filtro}}');
  });
  it('path variable com nome que começa igual a outro não troca de lugar', () => {
    expect(buildRequestUrl('http://x:80/:orderId/:order', [p('order', 'A'), p('orderId', 'B')])).toBe('http://x:80/B/A');
  });
  it('aba antiga com a query só na tabela: os parâmetros marcados vão', () => {
    expect(buildRequestUrl('http://x/a', [], [p('b', '1'), p('c', '2', false)])).toBe('http://x/a?b=1');
  });
  it('com query na URL, é ela que vale', () => {
    expect(buildRequestUrl('http://x/a?b=1', [], [p('b', '1'), p('c', '2', false)])).toBe('http://x/a?b=1');
  });
});

describe('"#" na URL', () => {
  it('o fragmento não vai no último parâmetro', () => {
    expect(buildRequestUrl('http://x/a?x=1&y=2#top')).toBe('http://x/a?x=1&y=2');
    expect(parseQueryString('http://x/a?x=1#top')).toEqual([{ key: 'x', value: '1' }]);
  });
  it('"#" que começa o valor é valor (cor, hashtag)', () => {
    expect(buildRequestUrl('http://x/a?cor=#fff&b=1#top')).toBe('http://x/a?cor=%23fff&b=1');
  });
  it('"#" e "?" num path param não cortam a URL; {{variável}} fica', () => {
    expect(buildRequestUrl('http://x/:id/itens?b=1', [p('id', 'A#1?c')])).toBe('http://x/A%231%3Fc/itens?b=1');
    expect(buildRequestUrl('http://x/:id', [p('id', '{{v}}')])).toBe('http://x/{{v}}');
  });
  it('parâmetro da tabela não cai depois do fragmento', () => {
    expect(buildUrlFromParams('http://x/a#top', [p('b', '1')])).toBe('http://x/a?b=1');
  });
});

describe('buildUrlFromParams', () => {
  it('"&" num valor com variável não vira outro parâmetro', () => {
    const url = buildUrlFromParams('http://x?velho=1', [p('a', '{{v}}&b=2')]);
    expect(parseQueryString(url)).toEqual([{ key: 'a', value: '{{v}}&b=2' }]);
    expect(url).toContain('{{v}}');
  });
});

describe('mergeParamsFromUrl', () => {
  it('editar a URL mantém a linha desmarcada', () => {
    const merged = mergeParamsFromUrl('http://x?a=12', [p('a', '1'), p('off', 'x', false)]);
    expect(merged).toEqual([p('a', '12'), p('off', 'x', false)]);
  });
  it('nada mudou: null', () => {
    expect(mergeParamsFromUrl('http://x?a=1', [p('a', '1'), p('off', 'x', false)])).toBeNull();
  });
});

describe('parâmetros desmarcados no Save', () => {
  it('salvar e reabrir devolve a tabela: os da URL marcados, os outros desmarcados', () => {
    const url = 'http://x?a=1';
    const saved = disabledParamsToSave([p('a', '1'), p('off', 'x', false)]);
    expect(saved).toEqual([{ key: 'off', value: 'x' }]);
    expect(savedQueryParams(url, saved)).toMatchObject([
      { key: 'a', value: '1', enabled: true },
      { key: 'off', value: 'x', enabled: false },
    ]);
  });
  it('sem nenhum desmarcado não grava o campo; linha vazia não conta', () => {
    expect(disabledParamsToSave([p('a', '1')])).toBeUndefined();
    expect(disabledParamsToSave([p('', '', false)])).toBeUndefined();
    expect(savedQueryParams('http://x', undefined)).toEqual([]);
  });
});
