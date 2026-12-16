import { beforeEach, describe, expect, it, vi } from 'vitest';

// O resultado de um passo nos casos fora do caminho feliz: a request que não
// responde, o setNextRequest do Pre-request e o passo pulado com skipRequest().

type ScriptReply = Record<string, unknown>;
let preReply: ScriptReply = {};
let postReply: ScriptReply = {};
let httpFails = false;
let responseHeaders: Record<string, string> = {};

const invoke = vi.fn(async (cmd: string, args: any) => {
  if (cmd === 'execute_script_backend') {
    const isPre = args.context.response === null;
    return { env: args.context.env, tests: [], logs: [], setVariables: [], ...(isPre ? preReply : postReply) };
  }
  if (cmd === 'make_http_request') {
    if (httpFails) throw 'error sending request: dns error: failed to lookup address';
    return { status: 200, body: '{}', headers: responseHeaders };
  }
  return undefined;
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (cmd: string, args: any) => invoke(cmd, args) }));

import { runCollectionRequest } from './runCollectionRequest';
import type { CollectionItem } from '@/app/types/CollectionItem';

const item = (scripts: { preRequest?: string; postResponse?: string } = {}) =>
  ({
    id: 'r', name: 'Order', type: 'request', method: 'POST',
    request: {
      url: '{{baseUrl}}/orders', urlexport: { host: [], path: [], raw: '' },
      headers: [{ key: 'Authorization', value: 'Bearer {{token}}', enabled: true }],
      body: '{"id":"{{orderId}}"}', bodyType: 'raw', auth: { type: 'noauth' }, scripts,
    },
  }) as unknown as CollectionItem;

const env = { baseUrl: 'http://errado', token: 't', orderId: '1' };

beforeEach(() => {
  invoke.mockClear();
  preReply = {};
  postReply = {};
  httpFails = false;
  responseHeaders = {};
});

describe('passo que não chega a responder', () => {
  it('traz as variáveis que a request lê e o que tentou mandar', async () => {
    httpFails = true;
    const out = await runCollectionRequest(item(), env);
    expect(out.status).toBe('error');
    expect(out.usedVariables).toEqual(expect.arrayContaining(['baseUrl', 'token', 'orderId']));
    expect(out.sentMethod).toBe('POST');
    expect(out.sentHeaders?.Authorization).toBe('Bearer t');
    expect(out.sentBody).toBe('{"id":"1"}');
  });

  it('Pre-request com erro também traz as variáveis', async () => {
    preReply = { scriptError: 'boom' };
    const out = await runCollectionRequest(item({ preRequest: 'throw 1' }), env);
    expect(out.status).toBe('error');
    expect(out.usedVariables).toEqual(expect.arrayContaining(['baseUrl', 'token', 'orderId']));
  });
});

describe('setNextRequest no Pre-request', () => {
  it('vale sem skipRequest()', async () => {
    preReply = { nextRequestSet: true, nextRequest: 'Checkout' };
    const out = await runCollectionRequest(item({ preRequest: 'pm.execution.setNextRequest("Checkout")' }), env);
    expect(out.nextRequest).toBe('Checkout');
  });

  it('o do Post-response manda quando os dois chamam', async () => {
    preReply = { nextRequestSet: true, nextRequest: 'Checkout' };
    postReply = { nextRequestSet: true, nextRequest: null };
    const out = await runCollectionRequest(
      item({ preRequest: 'pm.execution.setNextRequest("Checkout")', postResponse: 'pm.execution.setNextRequest(null)' }),
      env
    );
    expect(out.nextRequest).toBeNull();
  });

  it('sem chamada nenhuma, não há salto', async () => {
    const out = await runCollectionRequest(item({ preRequest: 'console.log(1)' }), env);
    expect('nextRequest' in out).toBe(false);
  });
});

describe('passo pulado com skipRequest()', () => {
  it('as variáveis que o Pre-request gravou aparecem no resultado', async () => {
    preReply = {
      skipRequest: true,
      env: { ...env, journeyKey: 'abc' },
      setVariables: [{ key: 'journeyKey', value: 'abc' }],
    };
    const out = await runCollectionRequest(item({ preRequest: 'pm.environment.set("journeyKey","abc"); pm.execution.skipRequest()' }), env);
    expect(out.skipped).toBe(true);
    expect(out.envAfter.journeyKey).toBe('abc');
    expect(out.variablesSet).toEqual([{ key: 'journeyKey', value: 'abc', phase: 'pre-request' }]);
    expect(invoke.mock.calls.some(([cmd]) => cmd === 'make_http_request')).toBe(false);
  });
});

describe('request GraphQL', () => {
  const gql = (variables: string) =>
    ({
      id: 'g', name: 'Order', type: 'request', method: 'POST',
      request: {
        url: 'http://x/graphql', urlexport: { host: [], path: [], raw: '' }, headers: [], bodyType: 'graphql', auth: { type: 'noauth' },
        body: JSON.stringify({ query: 'query ($id: ID!) { order(id: $id) { id } }', variables }),
      },
    }) as unknown as CollectionItem;
  const sentBody = () => invoke.mock.calls.find(([cmd]) => cmd === 'make_http_request')?.[1]?.body;

  it('vai como no Send: variables como OBJETO, com as {{variáveis}} resolvidas', async () => {
    const out = await runCollectionRequest(gql('{ "id": "{{orderId}}" }'), env);
    expect(out.status).toBe('success');
    // Antes: "variables":"{ \"id\": \"1\" }" — texto, que o servidor recusa.
    expect(JSON.parse(sentBody())).toEqual({ query: 'query ($id: ID!) { order(id: $id) { id } }', variables: { id: '1' } });
  });

  it('variable gravada pelo Pre-request: o body é montado depois dele', async () => {
    preReply = { env: { ...env, pageSize: '10' } };
    const step = (pre: string) => ({ ...gql('{ "id": {{pageSize}} }'), request: { ...gql('').request, body: JSON.stringify({ query: 'q', variables: '{ "id": {{pageSize}} }' }), scripts: { preRequest: pre } } }) as unknown as CollectionItem;
    const out = await runCollectionRequest(step('pm.environment.set("pageSize", 10)'), env);
    expect(out.status).toBe('success');
    expect(JSON.parse(sentBody())).toEqual({ query: 'q', variables: { id: 10 } });
    // O script viu o body cru (com {{pageSize}} ainda não resolvido), não
    // vazio — é justamente o que ele precisa pra saber o que gravar.
    const preCall = invoke.mock.calls.find(([cmd, args]) => cmd === 'execute_script_backend' && args.context.response === null);
    expect(preCall?.[1]?.context?.request?.body).toContain('{{pageSize}}');
    // O script não gravou: continua inválido, e o motivo é o mesmo de antes.
    invoke.mockClear();
    preReply = { tests: [{ name: 'pre', passed: true, message: '' }] };
    const still = await runCollectionRequest(step('pm.test("pre", () => {})'), env);
    expect([still.status, still.errorMessage, still.tests.length]).toEqual(['error', 'GraphQL Variables contains invalid JSON.', 1]);
    expect(sentBody()).toBeUndefined();
  });

  it('variables com JSON inválido: o passo para com o motivo, sem enviar', async () => {
    const out = await runCollectionRequest(gql('{ "id": '), env);
    expect(out.status).toBe('error');
    expect(out.errorMessage).toBe('GraphQL Variables contains invalid JSON.');
    expect(sentBody()).toBeUndefined();
  });
});

describe('resposta binária', () => {
  it('a linha e a comparação recebem "binary, N KB"; o script, o base64', async () => {
    const pdf = Buffer.from('x'.repeat(3000)).toString('base64');
    let scriptBody: string | undefined;
    invoke.mockImplementationOnce(async () => ({ status: 200, body: pdf, headers: { 'Content-Type': 'application/pdf; charset=binary' }, is_binary: true }))
      .mockImplementationOnce(async (_cmd: string, args: any) => { scriptBody = args.context.responseBody; return { env: args.context.env, tests: [], logs: [], setVariables: [] }; });
    const out = await runCollectionRequest(item({ postResponse: 'pm.test("ok", () => {})' }), env);
    expect(out.binaryBody).toEqual({ contentType: 'application/pdf', bytes: 3000 });
    expect(out.responseBodySnippet).toBe('[binary — application/pdf, 3 KB]');
    expect(out.fullResponseBody).toBe('[binary — application/pdf, 3 KB]');
    expect(out.responseSize).toBe(3000);
    expect(scriptBody).toBe(pdf);
  });
});

describe('query string da URL', () => {
  it('vai codificada como no Send: "+" sai %2B (antes chegava como espaço)', async () => {
    const qsItem = {
      id: 'q', name: 'Voos', type: 'request', method: 'GET',
      request: {
        url: '{{baseUrl}}/voos?data=2026-11-28T10:00:00+03:00&id={{orderId}}',
        urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', auth: { type: 'noauth' },
      },
    } as unknown as CollectionItem;
    await runCollectionRequest(qsItem, env);
    const sent = invoke.mock.calls.find(([cmd]) => cmd === 'make_http_request')?.[1];
    expect(sent.url).toBe('http://errado/voos?data=2026-11-28T10%3A00%3A00%2B03%3A00&id=1');
  });
});

describe('request com auth OAuth 2.0', () => {
  it('sai com Authorization: Bearer <access token> (antes saía sem)', async () => {
    const oauthItem = {
      id: 'o', name: 'Order', type: 'request', method: 'GET',
      request: {
        url: 'http://x/orders', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none',
        auth: { type: 'oauth2', oauth2: [{ key: 'accessToken', value: '{{msal}}', enabled: true }] },
      },
    } as unknown as CollectionItem;
    await runCollectionRequest(oauthItem, { msal: 'TOKEN123' });
    const sent = invoke.mock.calls.find(([cmd]) => cmd === 'make_http_request')?.[1];
    expect(sent.headersInput.Authorization).toBe('Bearer TOKEN123');
  });
});

describe('headers da resposta guardados com o passo', () => {
  it('nomes em minúsculas; do cookie de sessão fica só a presença, nunca o valor', async () => {
    responseHeaders = { 'Cache-Control': 'no-store', 'Set-Cookie': 'sid=valor-da-sessao; Path=/' };
    const out = await runCollectionRequest(item(), env);
    expect(out.responseHeaders).toEqual({ 'cache-control': 'no-store', 'set-cookie': '•••' });
  });

  it('request que não respondeu não tem headers', async () => {
    httpFails = true;
    expect((await runCollectionRequest(item(), env)).responseHeaders).toBeUndefined();
  });
});

describe('valores com que o passo saiu (usedValues)', () => {
  it('guarda o valor do envio, com o que o Pre-request gravou e sem o que o Post-response gravou', async () => {
    preReply = { env: { ...env, token: 'do-pre' } };
    postReply = { env: { ...env, token: 'do-post', orderId: '999' } };
    const out = await runCollectionRequest(item({ preRequest: 'pm.environment.set("token","do-pre")', postResponse: 'x' }), env);
    expect(out.usedValues).toEqual({ baseUrl: 'http://errado', token: 'do-pre', orderId: '1' });
  });

  it('variável não definida fica de fora; também vem quando a request não responde', async () => {
    httpFails = true;
    const out = await runCollectionRequest(item(), { baseUrl: 'http://errado', token: 't' });
    expect(out.usedValues).toEqual({ baseUrl: 'http://errado', token: 't' });
  });
});
