import { describe, expect, it } from 'vitest';
import { sanitizeJsonBodyForSend } from './sanitizeJsonBody';

// A limpeza de comentário/vírgula sobrando é do JSON — e só dele.
describe('sanitizeJsonBodyForSend', () => {
  it('JSON: tira comentários e vírgula sobrando, sem mexer no "//" dentro de string', () => {
    const body = '// cabeçalho\n{\n  "url": "http://x", // a URL\n  /* bloco */ "a": [1, 2,],\n}';
    expect(JSON.parse(sanitizeJsonBodyForSend(body))).toEqual({ url: 'http://x', a: [1, 2] });
  });

  it('XML, form e texto passam intactos (antes o "//" de uma URL cortava o resto da linha)', () => {
    const xml = '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n  <url>http://api.test/x</url>\n</soap:Envelope>';
    const form = 'redirect=http://app.test/cb&state=1';
    const text = 'linha 1 /* não é comentário */ fim, ]';
    expect(sanitizeJsonBodyForSend(xml)).toBe(xml);
    expect(sanitizeJsonBodyForSend(form)).toBe(form);
    expect(sanitizeJsonBodyForSend(text)).toBe(text);
  });

  it('vazio continua vazio', () => {
    expect(sanitizeJsonBodyForSend('')).toBe('');
  });
});

describe('vírgula dentro de um texto', () => {
  it('fica, mesmo antes de ] ou }', () => {
    for (const body of ['{"filtro":"[a,b,]"}', '{"t":"oi, }","n":1}', String.raw`{"t":"aspa \", ] \\"}`]) {
      expect(sanitizeJsonBodyForSend(body)).toBe(body);
    }
  });

  it('a vírgula sobrando fora dos textos continua saindo', () => {
    expect(sanitizeJsonBodyForSend('{"a":["x,]",{{n}},\n],}')).toBe('{"a":["x,]",{{n}}\n]}');
  });
});
