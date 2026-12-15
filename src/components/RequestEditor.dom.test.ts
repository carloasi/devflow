// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Tab } from '@/app/types/Tab';
import type { Environment } from '@/app/types/Environment';
import type { QueryParam } from '@/app/types/QueryParam';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  env: null as unknown,
  saved: [] as { id: string; values: { key: string; value: string }[] }[],
  ctrlSpace: null as null | (() => void),
  login: null as null | (() => void),
  environments: [] as Environment[],
}));
vi.mock('./EnvironmentContext', () => ({
  useEnvironment: () => ({
    activeEnv: h.env,
    setEnvironments: (update: (prev: Environment[]) => Environment[]) => { h.environments = update(h.environments); },
    recordPreviousVariableValue: () => {},
    updateEnvironment: (env: (typeof h.saved)[number]) => { h.saved.push(env); },
  }),
}));
vi.mock('./Url-components/UrlInputWithVariables', () => ({
  UrlInputWithVariables: ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) =>
    React.createElement('input', { value, placeholder, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value) }),
}));
vi.mock('./HttpBodyEditor', () => ({ default: () => null }));
// O editor de verdade chama o onMount uma vez só, com a função da montagem.
vi.mock('./CodeEditor', () => ({
  CodeEditor: function Fake({ onMount }: { onMount: (editor: unknown, monaco: unknown) => void }) {
    React.useEffect(() => {
      const nothing = () => {};
      onMount(
        {
          addCommand: (_key: number, run: () => void) => { h.ctrlSpace = run; },
          trigger: nothing, onDidChangeCursorSelection: nothing, onDidChangeModelContent: nothing,
          onDidScrollChange: nothing, onDidDispose: nothing,
          getModel: () => ({ getValueInRange: () => 'novaVar' }),
          getSelection: () => ({ isEmpty: () => false }),
        },
        { KeyMod: { CtrlCmd: 1 }, KeyCode: { Space: 2 } }
      );
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  },
}));

vi.mock('@/lib/executeOAuth2Flow', () => ({
  isOAuth2Cancelled: () => false,
  executeOAuth2Flow: () => new Promise(resolve => { h.login = () => resolve({ code: 'c', codeVerifier: 'v', redirectUri: 'r' }); }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => ({ access_token: 'TOKEN' }) }));

import { RequestEditor } from './RequestEditor';
import { buildRequestHeaders } from '@/lib/defaultHeaders';

let root: Root;
let box: HTMLDivElement;
let tab: Tab;

const env = (id: string, token: string): Environment =>
  ({ id, name: id, values: [{ id: 'v', key: 'token', value: token, type: 'default', enabled: true }] }) as unknown as Environment;

const patch = (updates: Partial<Tab>) => { tab = { ...tab, ...updates }; draw(); };
const draw = () =>
  root.render(
    React.createElement(RequestEditor, {
      activeTab: tab,
      requestBodyValue: tab.requestBodyValue,
      requestHeadersValue: tab.requestHeadersValue,
      bodyType: tab.bodyType,
      auth: tab.auth,
      updateActiveTab: patch,
      syncActiveTab: patch,
      setRequestBodyValue: (requestBodyValue: string) => patch({ requestBodyValue }),
      setRequestHeadersValue: (v: QueryParam[] | ((prev: QueryParam[]) => QueryParam[])) =>
        patch({ requestHeadersValue: typeof v === 'function' ? v(tab.requestHeadersValue) : v }),
      setBodyType: bodyType => patch({ bodyType }),
      setAuth: next => patch({ auth: typeof next === 'function' ? next(tab.auth) : next }),
      updateRequestScript: () => {},
    })
  );
const settle = (run: () => void) => act(async () => { run(); await new Promise(r => setTimeout(r, 50)); });
const open = (updates: Partial<Tab>) =>
  settle(() => {
    tab = {
      id: 'a', name: 'A', method: 'GET', urlInput: '', params: [], queryParams: [], requestHeadersValue: [],
      requestBodyValue: '', bodyType: 'raw', auth: { type: 'none' }, scripts: { preRequest: '', postResponse: 'x' },
      response: null, responseTime: 0, ...updates,
    };
    draw();
  });

beforeEach(() => {
  h.saved = [];
  h.ctrlSpace = null;
  h.env = null;
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

const authType = () => box.querySelector('select')!;
const pick = (type: string) =>
  act(() => { authType().value = type; authType().dispatchEvent(new Event('change', { bubbles: true })); });
const type = (placeholder: string, value: string) =>
  act(() => {
    const input = box.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const sent = () =>
  buildRequestHeaders({ userHeaders: tab.requestHeadersValue, hasBody: false, auth: tab.auth, resolve: v => v });

describe('Scripts: Ctrl+Space cria a variável', () => {
  it('no environment de agora, sem desfazer o que mudou depois que o editor abriu', async () => {
    h.env = env('dev', 'velho');
    await open({ activeRequestTab: 'scripts' });
    h.env = env('dev', 'NOVO');
    await settle(draw);
    act(() => h.ctrlSpace!());
    expect(h.saved.at(-1)!.values.map(v => [v.key, v.value])).toEqual([['token', 'NOVO'], ['novaVar', '']]);

    h.env = env('qa', 'q');
    await settle(draw);
    act(() => h.ctrlSpace!());
    expect(h.saved.at(-1)!.id).toBe('qa');
  });
});

describe('Authorization', () => {
  const bearer: Partial<Tab> = {
    activeRequestTab: 'authorization',
    auth: { type: 'bearer', token: 'ANTIGO', oauth2: [{ key: 'accessToken', value: 'NOVO', enabled: true }] },
    requestHeadersValue: [{ id: '1', key: 'Authorization', value: 'Bearer ANTIGO', enabled: true }],
  };

  it('de Bearer para OAuth 2.0 vai o token do OAuth', async () => {
    await open(bearer);
    pick('oauth2');
    expect(sent().Authorization).toBe('Bearer NOVO');
  });

  it('de Bearer para API Key o token antigo não vai junto', async () => {
    await open(bearer);
    pick('apikey');
    type('X-API-Key', 'x-chave');
    type('Enter the API key', '123');
    expect(sent()).toMatchObject({ 'x-chave': '123' });
    expect(sent()).not.toHaveProperty('Authorization');
  });

  it('Bearer sem token não manda Authorization vazio', async () => {
    await open({ activeRequestTab: 'authorization' });
    pick('bearer');
    expect(sent()).not.toHaveProperty('Authorization');
  });

  it('um Authorization escrito à mão continua ao escolher OAuth 2.0', async () => {
    await open({ ...bearer, auth: { type: 'none' } });
    pick('oauth2');
    expect(tab.requestHeadersValue).toHaveLength(1);
  });

  it('OAuth 2.0 só mostra seletores que têm efeito: tipo e grant type', async () => {
    await open({ activeRequestTab: 'authorization', auth: { type: 'oauth2' } });
    expect([...box.querySelectorAll('select')].map(s => s.value)).toEqual(['oauth2', 'authorization_code']);
  });

  it('Basic aparece como Basic, com os campos, e dá para desligar', async () => {
    await open({ activeRequestTab: 'authorization', auth: { type: 'basic', username: 'ana', password: 'p' } });
    expect(authType().value).toBe('basic');
    expect(box.querySelector<HTMLInputElement>('input[placeholder="Username"]')!.value).toBe('ana');
    type('Password', 'nova');
    expect(tab.auth).toMatchObject({ type: 'basic', username: 'ana', password: 'nova' });
    pick('none');
    expect(sent()).not.toHaveProperty('Authorization');
  });
});

describe('Body', () => {
  it('o "Invalid JSON" do Beautify é da aba e do texto em que ele rodou', async () => {
    await open({ activeRequestTab: 'body', requestBodyValue: '{"a":' });
    act(() => [...box.querySelectorAll('button')].find(b => b.textContent === 'Beautify')!.click());
    expect(box.textContent).toContain('Invalid JSON');
    await settle(() => patch({ id: 'b', requestBodyValue: '{"ok":1}' }));
    expect(box.textContent).not.toContain('Invalid JSON');
    await settle(() => patch({ id: 'a', requestBodyValue: '{"a":' }));
    expect(box.textContent).toContain('Invalid JSON');
    await settle(() => patch({ requestBodyValue: '{"a":1}' }));
    expect(box.textContent).not.toContain('Invalid JSON');
  });
});

describe('OAuth 2.0: token que chega depois do login', () => {
  const field = (key: string, value: string) => ({ key, value, enabled: true });
  const oauth2 = ['authUrl', 'accessTokenUrl', 'clientId', 'clientSecret', 'callbackUrl'].map(k => field(k, 'x'));
  const value = (key: string) => tab.auth.oauth2?.find(f => f.key === key)?.value;
  const startLogin = async () => {
    await open({ activeRequestTab: 'authorization', auth: { type: 'oauth2', oauth2: [...oauth2, field('scope', 'velho')] } as Tab['auth'] });
    const button = [...box.querySelectorAll('button')].find(b => /get new access token/i.test(b.textContent ?? ''))!;
    await settle(() => button.click());
  };

  it('não desfaz o que foi editado com a janela de login aberta', async () => {
    await startLogin();
    await settle(() => patch({ auth: { ...tab.auth, oauth2: tab.auth.oauth2!.map(f => (f.key === 'scope' ? { ...f, value: 'novo' } : f)) } }));
    await settle(() => h.login!());
    expect(value('accessToken')).toBe('TOKEN');
    expect(value('scope')).toBe('novo');
  });

  it('Client Credentials não pede Auth URL nem Callback URL; um tipo sem suporte aparece como tal', async () => {
    const grant = (type: string) => open({ activeRequestTab: 'authorization', auth: { type: 'oauth2', oauth2: [field('grantType', type)] } as Tab['auth'] });
    await grant('client_credentials');
    expect(box.textContent).toContain('Access Token URL');
    expect(box.textContent).not.toContain('Auth URL');
    expect(box.textContent).not.toContain('Callback URL');
    await grant('implicit');
    expect(box.textContent).toContain('implicit (not supported)');
  });

  it('grava na variável ligada; a repetida desligada fica como está', async () => {
    const off = { id: 'off', key: 'msal', value: 'OUTRO', type: 'default', enabled: false };
    const on = { ...off, id: 'on', value: 'velho', enabled: true };
    const dev = { ...env('dev', 'x'), values: [off, on] } as unknown as Environment;
    h.env = dev;
    h.environments = [dev];
    await open({ activeRequestTab: 'authorization', auth: { type: 'oauth2', oauth2: [...oauth2, field('accessToken', '{{msal}}')] } as Tab['auth'] });
    const button = [...box.querySelectorAll('button')].find(b => /get new access token/i.test(b.textContent ?? ''))!;
    await settle(() => button.click());
    await settle(() => h.login!());
    expect(h.environments[0].values).toEqual([off, { ...on, value: 'TOKEN' }]);
  });

  it('não volta pro OAuth 2.0 se o tipo mudou no meio', async () => {
    await startLogin();
    await settle(() => patch({ auth: { type: 'none' } as Tab['auth'] }));
    await settle(() => h.login!());
    expect(tab.auth).toEqual({ type: 'none' });
  });
});
