import { describe, expect, it } from 'vitest';
import { resolveAfterPreRequest, RequestParts } from './preRequestResolution';
import { resolveVariables } from './resolveVariables';
import { buildGraphQLRequestBody } from './graphqlBody';

const resolve = (text: string, env: Record<string, string>) =>
  text.replace(/\{\{(.*?)\}\}/g, (_, key) => env[key.trim()] ?? `{{${key.trim()}}}`);

const template = {
  url: '{{baseUrl}}/quote?d={{departure}}',
  headers: { Authorization: 'Bearer {{token}}' } as Record<string, string>,
  body: '{"departure":"{{departure}}","name":"{{eventName}}"}',
};

const rebuild = (env: Record<string, string>): RequestParts => ({
  url: resolve(template.url, env),
  headers: Object.fromEntries(Object.entries(template.headers).map(([k, v]) => [k, resolve(v, env)])),
  body: resolve(template.body, env),
});

describe('resolveAfterPreRequest', () => {
  const oldEnv = { baseUrl: 'https://api', token: 'abc', eventName: 'Festa' };
  const before = rebuild(oldEnv);

  it('variável criada no pre-request vale na mesma request', () => {
    const env = { ...oldEnv, departure: '2026-11-10' };
    // O script só fez pm.environment.set — não mexeu em pm.request.
    const result = resolveAfterPreRequest({ before, after: { ...before }, rebuild, env, envBefore: oldEnv, resolve });
    expect(result.url).toBe('https://api/quote?d=2026-11-10');
    expect(result.body).toBe('{"departure":"2026-11-10","name":"Festa"}');
  });

  it('variável alterada no pre-request troca o valor antigo', () => {
    const env = { ...oldEnv, token: 'novo' };
    const result = resolveAfterPreRequest({ before, after: { ...before }, rebuild, env, envBefore: oldEnv, resolve });
    expect(result.headers.Authorization).toBe('Bearer novo');
  });

  it('o que o script reescreveu fica, só resolvendo os {{...}} que sobraram', () => {
    const env = { ...oldEnv, departure: '2026-12-01' };
    const after = { ...before, body: '{"departure":"{{departure}}","name":"Trocado pelo script"}' };
    const result = resolveAfterPreRequest({ before, after, rebuild, env, envBefore: oldEnv, resolve });
    expect(result.body).toBe('{"departure":"2026-12-01","name":"Trocado pelo script"}');
  });

  it('header adicionado pelo script é mantido', () => {
    const after = { ...before, headers: { ...before.headers, 'X-Trace': '{{eventName}}' } };
    const result = resolveAfterPreRequest({ before, after, rebuild, env: oldEnv, envBefore: oldEnv, resolve });
    expect(result.headers['X-Trace']).toBe('Festa');
    expect(result.headers.Authorization).toBe('Bearer abc');
  });

  it('URL vazia devolvida pelo script conta como "não mexeu"', () => {
    const result = resolveAfterPreRequest({ before, after: { url: '' }, rebuild, env: oldEnv, envBefore: oldEnv, resolve });
    expect(result.url).toBe(before.url);
  });

  it('body que não dá pra montar com o env novo: fica o de antes; URL e headers seguem', () => {
    const env = { ...oldEnv, token: 'NOVO' };
    const result = resolveAfterPreRequest({
      before, after: undefined, rebuild: e => ({ ...rebuild(e), body: undefined }), env, envBefore: oldEnv, resolve,
    });
    expect(result).toEqual({ ...rebuild(env), body: before.body });
  });

  it('body que só dá pra montar com o env novo: tudo sai com o env novo', () => {
    const env = { ...oldEnv, token: 'NOVO' };
    const result = resolveAfterPreRequest({
      before, after: { ...before }, rebuild: e => ({ ...rebuild(e), body: e === env ? 'ok' : undefined }), env, envBefore: oldEnv, resolve,
    });
    expect([result.url, result.headers]).toEqual([rebuild(env).url, rebuild(env).headers]);
  });

  describe('headers: só o que o script mudou fica congelado', () => {
    const env = { ...oldEnv, token: 'NOVO' };
    const run = (headers: Record<string, string>, from = before, build = rebuild) =>
      resolveAfterPreRequest({ before: from, after: { ...from, headers }, rebuild: build, env, envBefore: oldEnv, resolve }).headers;

    it('renovar o token e adicionar outro header: os dois valem', () => {
      expect(run({ ...before.headers, 'X-Sign': '1' })).toEqual({ Authorization: 'Bearer NOVO', 'X-Sign': '1' });
    });

    it('header reescrito pelo script fica como ele escreveu, sem diferenciar maiúsculas', () => {
      expect(run({ Authorization: 'Custom x' })).toEqual({ Authorization: 'Custom x' });
      expect(run({ ...before.headers, authorization: 'Custom x' })).toEqual({ authorization: 'Custom x' });
    });

    it('header removido pelo script não volta', () => {
      expect(run({ 'X-Sign': '1' })).toEqual({ 'X-Sign': '1' });
    });

    it('header que só existe com o environment novo entra', () => {
      const withAuth = (e: Record<string, string>) => ({
        ...rebuild(e),
        headers: e.token === 'NOVO' ? { Authorization: 'Bearer NOVO' } : ({} as Record<string, string>),
      });
      expect(run({ 'X-Sign': '1' }, withAuth(oldEnv), withAuth)).toEqual({ Authorization: 'Bearer NOVO', 'X-Sign': '1' });
    });
  });
});

describe('variáveis dinâmicas: o que o script viu é o que vai', () => {
  const parts = (env: Record<string, string>): RequestParts => ({
    url: resolveVariables('{{base}}/o?r={{$guid}}', env),
    headers: { 'X-Id': resolveVariables('{{$guid}}', env), Authorization: resolveVariables('Bearer {{token}}', env) },
    body: resolveVariables('{"id":"{{pedido}}","at":"{{$guid}}","n":{{n}}}', env),
  });
  // {{pedido}} tem uma dinâmica dentro.
  const envBefore = { base: 'https://api', token: 'VELHO', n: '1', pedido: 'p-{{$guid}}' };
  const run = (env: Record<string, string>, headers: Record<string, string> = {}) => {
    const before = parts(envBefore);
    const result = resolveAfterPreRequest({
      before, after: { ...before, headers: { ...before.headers, ...headers } }, rebuild: parts, env, envBefore, resolve: resolveVariables,
    });
    return { before, result };
  };

  it('o body assinado pelo script é o body enviado', () => {
    const { before, result } = run({ ...envBefore, assinatura: 'x' }, { 'X-Sign': 'x' });
    expect(result.body).toBe(before.body);
    expect(result.url).toBe(before.url);
    expect(result.headers).toEqual({ ...before.headers, 'X-Sign': 'x' });
  });

  it('um header com variável nova muda sozinho; os outros ficam', () => {
    const { before, result } = run({ ...envBefore, token: 'NOVO' });
    expect(result.headers).toEqual({ 'X-Id': before.headers['X-Id'], Authorization: 'Bearer NOVO' });
    expect(result.body).toBe(before.body);
  });

  it('variável que mudou no body vale, mesmo com dinâmica ao lado', () => {
    expect(JSON.parse(run({ ...envBefore, n: '2' }).result.body).n).toBe(2);
  });

  it('GraphQL com dinâmica nas variables', () => {
    const raw = JSON.stringify({ query: 'q', variables: '{"id":"{{$guid}}","t":{{$timestamp}}}' });
    const build = (env: Record<string, string>) => ({ url: 'u', headers: {}, body: buildGraphQLRequestBody(raw, env) });
    const before = build({});
    const after = resolveAfterPreRequest({ before, after: before, rebuild: build, env: { a: '1' }, envBefore: {}, resolve: resolveVariables });
    expect(after.body).toBe(before.body);
  });
});
