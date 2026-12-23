import { beforeEach, describe, expect, it, vi } from 'vitest';

// O resultado de um passo nos casos fora do caminho feliz: a request que não
// responde, o setNextRequest do Pre-request e o passo pulado com skipRequest().

type ScriptReply = Record<string, unknown>;
let preReply: ScriptReply = {};
let postReply: ScriptReply = {};
let httpFails: boolean | string = false;
let httpStatus = 200;
let responseHeaders: Record<string, string> = {};

const invoke = vi.fn(async (cmd: string, args: any) => {
  if (cmd === 'execute_script_backend') {
    const isPre = args.context.response === null;
    return { env: args.context.env, tests: [], logs: [], setVariables: [], ...(isPre ? preReply : postReply) };
  }
  if (cmd === 'make_http_request') {
    if (httpFails) throw typeof httpFails === 'string' ? httpFails : 'error sending request: dns error: failed to lookup address';
    return { status: httpStatus, body: '{}', headers: responseHeaders };
  }
  if (cmd === 'request_client_credentials_token') return { access_token: `opaco-${++tokens}`, expires_in: 3600 };
  return undefined;
});
let tokens = 0;
// O arquivo roda sem navegador; a validade dos tokens fica no localStorage.
const stored = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); } });
vi.mock('@tauri-apps/api/core', () => ({ invoke: (cmd: string, args: any) => invoke(cmd, args) }));

import { REQUEST_CANCELLED, runCollectionRequest } from './runCollectionRequest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { getNetlog } from '@/lib/netlogStore';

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
  httpStatus = 200;
  responseHeaders = {};
});

describe('NETLOG', () => {
  const failuresOf = async (script?: string) => {
    const before = getNetlog().failures;
    await runCollectionRequest(item(script ? { postResponse: script } : {}), env);
    return getNetlog().failures - before;
  };

  it('Stop e 4xx esperado pelos testes não contam como falha; 4xx sem teste e rede, sim', async () => {
    httpStatus = 400;
    expect(await failuresOf()).toBe(1);
    postReply = { tests: [{ name: 'recusa', passed: true, message: '' }] };
    expect(await failuresOf('x')).toBe(0);
    httpFails = true;
    expect(await failuresOf()).toBe(1);
    httpFails = REQUEST_CANCELLED;
    expect(await failuresOf()).toBe(0);
  });
});

describe('passo de token (OAuth2)', () => {
  const tokenStep = {
    id: 't', name: 'Token', type: 'request', method: 'GET',
    request: {
      url: '', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none',
      auth: { type: 'oauth2', oauth2: Object.entries({
        grantType: 'client_credentials', accessTokenUrl: '{{tokenUrl}}', clientId: 'id', clientSecret: 's', accessToken: '{{tk}}',
      }).map(([key, value]) => ({ key, value, enabled: true })) },
    },
  } as unknown as CollectionItem;
  const logins = () => invoke.mock.calls.filter(([cmd]) => cmd === 'request_client_credentials_token');

  it('resolve variável dentro de variável e reaproveita o token opaco enquanto vale', async () => {
    const first = await runCollectionRequest(tokenStep, { host: 'https://login', tokenUrl: '{{host}}/token' });
    expect(first.envAfter.tk).toMatch(/^opaco-/);
    expect(logins()[0][1].accessTokenUrl).toBe('https://login/token');
    const second = await runCollectionRequest(tokenStep, first.envAfter);
    expect(second.responseBodySnippet).toContain('Reused the token');
    expect(logins()).toHaveLength(1);
    // Vale 1 h: quem pede mais que isso (teste de carga) renova.
    await runCollectionRequest(tokenStep, first.envAfter, { minTokenValiditySeconds: 7200 });
    // Token que não veio desta sessão: não dá pra saber a validade.
    await runCollectionRequest(tokenStep, { ...first.envAfter, tk: 'colado' });
    expect(logins()).toHaveLength(3);
    // Só a validade é guardada, nunca o token.
    expect([...stored.values()].join()).not.toContain('opaco-');
  });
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

  // Como o Rust: o script que não mexe em pm.request devolve o que recebeu.
  const echo = (vars: Record<string, string>, body?: string) =>
    invoke.mockImplementationOnce(async (_cmd, args) => ({
      env: { ...args.context.env, ...vars }, tests: [], logs: [], setVariables: [],
      request: { ...args.context.request, ...(body !== undefined ? { body } : {}) },
    }) as any);
  const paged = () => {
    const base = gql('{ "n": {{pageSize}} }');
    return { ...base, request: { ...base.request, url: 'http://x/{{pageSize}}', headers: [{ key: 'X-T', value: '{{novo}}', enabled: true }], scripts: { preRequest: 'x' } } } as unknown as CollectionItem;
  };

  it('variável gravada pelo Pre-request vale em variables, na URL e nos headers', async () => {
    echo({ pageSize: '10', novo: 'N' });
    await runCollectionRequest(paged(), env);
    const sent = invoke.mock.calls.find(([cmd]) => cmd === 'make_http_request')![1];
    // Antes: variables em texto, e {{pageSize}} e {{novo}} crus na URL e no header.
    expect(JSON.parse(sent.body).variables).toEqual({ n: 10 });
    expect(sent.url).toBe('http://x/10');
    expect(sent.headersInput['X-T']).toBe('N');
  });

  it('body trocado pelo script vale; sem trocar nem gravar, para com o motivo', async () => {
    echo({}, '{"query":"mine"}');
    await runCollectionRequest(paged(), env);
    expect(sentBody()).toBe('{"query":"mine"}');
    invoke.mockClear();
    echo({});
    const out = await runCollectionRequest(paged(), env);
    expect(out.errorMessage).toBe('GraphQL Variables contains invalid JSON.');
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

describe('Stop fora do envio HTTP', () => {
  const sent = () => invoke.mock.calls.filter(c => c[0] === 'make_http_request').length;

  it('durante o Pre-request: não envia nem devolve o que o script gravou', async () => {
    const abort = new AbortController();
    invoke.mockImplementationOnce(async (_cmd, args) => {
      abort.abort();
      return { env: { ...args.context.env, orderId: '2' }, tests: [], logs: [], setVariables: [{ key: 'orderId', value: '2' }] } as any;
    });
    const out = await runCollectionRequest(item({ preRequest: 'x' }), env, { signal: abort.signal });
    expect(sent()).toBe(0);
    expect(out).toMatchObject({ status: 'error', errorMessage: REQUEST_CANCELLED, envAfter: env, variablesSet: [] });
  });

  it('durante a aprovação da URL: não envia', async () => {
    const abort = new AbortController();
    const out = await runCollectionRequest(item(), env, { signal: abort.signal, approveUrl: async () => { abort.abort(); return []; } });
    expect(sent()).toBe(0);
    expect(out.errorMessage).toBe(REQUEST_CANCELLED);
  });
});
