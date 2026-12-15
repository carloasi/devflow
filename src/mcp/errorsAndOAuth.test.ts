import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@/lib/oauth2Token', async original => {
  const real: any = await original();
  return { ...real, requestOAuth2AccessToken: vi.fn() };
});

import { requestOAuth2AccessToken } from '@/lib/oauth2Token';
import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

const SECRET = 'cs_SegredoDoCliente_9f8e7d';

const tokenStep = {
  id: 't', name: 'Gerar token MSAL', type: 'request', method: 'GET',
  request: {
    url: '', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none',
    auth: {
      type: 'oauth2',
      oauth2: [
        { key: 'authUrl', value: 'https://login/authorize', enabled: true },
        { key: 'accessTokenUrl', value: 'https://login/token', enabled: true },
        { key: 'clientId', value: 'app-id', enabled: true },
        { key: 'clientSecret', value: '{{clientSecret}}', enabled: true },
        { key: 'callbackUrl', value: 'http://localhost/cb', enabled: true },
        { key: 'accessToken', value: '{{msalToken}}', enabled: true },
      ],
    },
    scripts: { preRequest: '', postResponse: '' },
  },
} as unknown as CollectionItem;

function ctxOf(signal?: AbortSignal): McpContext {
  return {
    workspace: 'w', collections: [{ id: 'f', name: 'Auth', type: 'folder', item: [tokenStep] } as CollectionItem],
    environments: [{ id: 'e', name: 'dev', values: [{ key: 'clientSecret', value: SECRET, enabled: true }] } as any],
    activeEnvironmentName: 'dev', tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(async () => {}), addCollectionItem: vi.fn(async () => {}), renameCollectionItem: vi.fn(async () => {}),
    setEnvironmentVariable: vi.fn(async () => {}), applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(async () => {}), moveCollectionItem: vi.fn(async () => {}), removeCollectionItem: vi.fn(async () => {}),
    ...(signal ? { signal } : {}),
  } as McpContext;
}

describe('mensagem de erro passa pelo mesmo mascaramento das respostas', () => {
  it('um erro que ecoa um valor secreto do environment chega ao agente com •••', async () => {
    vi.mocked(requestOAuth2AccessToken).mockRejectedValueOnce(new Error(`invalid_client: secret ${SECRET} is expired`));
    const err = await executeMcpTool('get_oauth2_token', { requestId: 't' }, ctxOf()).catch(e => e as Error);
    // Antes: a mensagem do provedor ia inteira, com o client secret.
    expect((err as Error).message).not.toContain(SECRET);
    expect((err as Error).message).toMatch(/invalid_client/);
  });
});

describe('get_oauth2_token respeita o cancelamento do cliente', () => {
  it('cancelou (Esc): o login é abortado na hora, não espera o limite de tempo', async () => {
    let received: AbortSignal | undefined;
    vi.mocked(requestOAuth2AccessToken).mockImplementationOnce(
      (_config, signal) =>
        new Promise((_, reject) => {
          received = signal;
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const client = new AbortController();
    const pending = executeMcpTool('get_oauth2_token', { requestId: 't' }, ctxOf(client.signal)).catch(e => e as Error);
    await Promise.resolve();
    client.abort();
    const err = (await pending) as Error;
    // Antes: o sinal do login só abortava no timeout (minutos), e a janela ficava aberta.
    expect(received?.aborted).toBe(true);
    expect(err.message).toMatch(/cancelled by the client/i);
  });
});

describe('identidade do token fora da conversa do agente', () => {
  const jwt = (claims: Record<string, unknown>) =>
    ['{"alg":"none"}', JSON.stringify(claims)].map(p => Buffer.from(p).toString('base64url')).join('.') + '.sig';

  it('get_oauth2_token: sem nome, e o e-mail só com o domínio (validade, audience e escopos continuam)', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    vi.mocked(requestOAuth2AccessToken).mockResolvedValueOnce(
      jwt({ exp, upn: 'fulano.silva@empresa.com.br', name: 'Fulano da Silva', aud: 'api://groups', scp: 'read write', tid: 't1' })
    );
    const out: any = await executeMcpTool('get_oauth2_token', { requestId: 't', forceNew: true }, ctxOf());
    const text = JSON.stringify(out);
    // Antes: "user": "fulano.silva@empresa.com.br", "name": "Fulano da Silva".
    expect(text).not.toContain('fulano.silva');
    expect(text).not.toContain('Fulano da Silva');
    expect(out.user).toBe('•••@empresa.com.br');
    expect(out).toMatchObject({ audience: 'api://groups', scopes: ['read', 'write'], tenantId: 't1' });
    expect(out.expiresInSeconds).toBeGreaterThan(3000);
  });
});

describe('cancelado pelo cliente', () => {
  it('é NOT_ALLOWED (não tentar de novo sozinho), não RUNTIME', async () => {
    const { classifyError } = await import('./mcpCallLog');
    expect(classifyError('Cancelled by the client: the sign-in was stopped and nothing was stored.').code).toBe('NOT_ALLOWED');
    expect(classifyError('Cancelled by the client before the load started: nothing was sent.').code).toBe('NOT_ALLOWED');
  });
});
