import { describe, expect, it } from 'vitest';
import { buildRequestHeaders } from './defaultHeaders';

// Basic auth: Base64 dos bytes UTF-8, como o Postman.
describe('Basic auth', () => {
  const basic = (username: string, password: string) =>
    buildRequestHeaders({ userHeaders: [], hasBody: false, auth: { type: 'basic', username, password } as never, resolve: v => v })
      .Authorization;
  const decode = (header: string) => Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');

  it('ASCII sai igual a antes', () => {
    expect(basic('user', 'senha')).toBe(`Basic ${Buffer.from('user:senha').toString('base64')}`);
  });

  it('acento vai em UTF-8 (antes o servidor lia "jo�o")', () => {
    expect(decode(basic('joão', 'sençã'))).toBe('joão:sençã');
  });

  it('€ e emoji não quebram mais a montagem (antes: "Invalid character")', () => {
    expect(decode(basic('u', 'pá€ss🔑'))).toBe('u:pá€ss🔑');
  });
});

describe('Bearer/Basic: Authorization escrito à mão na tabela de Headers continua valendo', () => {
  it('Bearer: editar a linha Authorization não some ao enviar (antes voltava o token antigo)', () => {
    const headers = buildRequestHeaders({
      userHeaders: [{ key: 'Authorization', value: 'Bearer outro-token', enabled: true }],
      hasBody: false,
      auth: { type: 'bearer', token: 'token-antigo' } as never,
      resolve: v => v,
    });
    expect(headers.Authorization).toBe('Bearer outro-token');
  });

  it('Basic: idem', () => {
    const headers = buildRequestHeaders({
      userHeaders: [{ key: 'Authorization', value: 'Custom x', enabled: true }],
      hasBody: false,
      auth: { type: 'basic', username: 'u', password: 'p' } as never,
      resolve: v => v,
    });
    expect(headers.Authorization).toBe('Custom x');
  });

  it('sem edição manual, continua mandando o token da aba Authorization', () => {
    const headers = buildRequestHeaders({
      userHeaders: [],
      hasBody: false,
      auth: { type: 'bearer', token: 'abc' } as never,
      resolve: v => v,
    });
    expect(headers.Authorization).toBe('Bearer abc');
  });
});

describe('OAuth 2.0 na request', () => {
  const headers = (oauth2: { key: string; value: string; enabled: boolean }[], userHeaders: { key: string; value: string; enabled?: boolean }[] = [], env: Record<string, string> = { msal: 'TOKEN123' }) =>
    buildRequestHeaders({
      userHeaders,
      hasBody: false,
      auth: { type: 'oauth2', oauth2 } as never,
      resolve: v => v.replace(/\{\{(\w+)\}\}/g, (m, k) => env[k] ?? m),
    });
  const at = (value: string) => ({ key: 'accessToken', value, enabled: true });

  it('manda Authorization: Bearer <access token> (antes não mandava nada)', () => {
    expect(headers([at('{{msal}}')]).Authorization).toBe('Bearer TOKEN123');
  });

  it('respeita o headerPrefix do Postman', () => {
    expect(headers([at('abc'), { key: 'headerPrefix', value: 'Token', enabled: true }]).Authorization).toBe('Token abc');
  });

  it('não manda quando não há token, quando ele não resolveu ou quando a request pede na query', () => {
    expect(headers([at('')]).Authorization).toBeUndefined();
    expect(headers([at('{{msal}}')], [], {}).Authorization).toBeUndefined();
    expect(headers([at('abc'), { key: 'addTokenTo', value: 'queryParams', enabled: true }]).Authorization).toBeUndefined();
  });

  it('um Authorization escrito à mão na request continua valendo', () => {
    expect(headers([at('abc')], [{ key: 'authorization', value: 'Custom x', enabled: true }]).authorization).toBe('Custom x');
    expect(headers([at('abc')], [{ key: 'authorization', value: 'Custom x', enabled: true }]).Authorization).toBeUndefined();
  });
});

describe('nome do header', () => {
  const build = (key: string, env: Record<string, string> = {}) =>
    buildRequestHeaders({
      userHeaders: [{ key, value: 'v', enabled: true }],
      hasBody: true,
      resolve: t => t.replace(/\{\{(\w+)\}\}/g, (m, k) => env[k] ?? m),
    });

  it('espaço nas pontas sai, e o header substitui o padrão', () => {
    const headers = build(' Content-Type ');
    expect(headers['Content-Type']).toBe('v');
    expect(Object.keys(headers).filter(k => k.trim().toLowerCase() === 'content-type')).toEqual(['Content-Type']);
  });

  it('variável no nome é resolvida', () => {
    expect(build('{{nome}}', { nome: 'X-B' })['X-B']).toBe('v');
    expect(build('{{nome}}', { nome: 'accept' }).Accept).toBeUndefined();
  });

  it('variável vazia no nome não manda header sem nome', () => {
    expect(Object.keys(build('{{nome}}', { nome: '' })).filter(k => !k || k.includes('{'))).toEqual([]);
  });
});
