import { beforeEach, describe, expect, it, vi } from 'vitest';

const t = vi.hoisted(() => ({ calls: [] as { command: string; args: Record<string, string> }[], callback: (() => {}) as (event: unknown) => void }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async (_: string, cb: (e: unknown) => void) => { t.callback = cb; return () => {}; } }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args: Record<string, string>) => {
    t.calls.push({ command, args });
    if (command === 'start_login_window') t.callback({ payload: { code: 'CODE' } });
    return { access_token: 'TOKEN' };
  }),
}));

import { requestOAuth2AccessToken, type OAuth2Config } from './oauth2Token';

const config = (over: Partial<OAuth2Config> = {}): OAuth2Config => ({
  authUrl: 'https://login/authorize', accessTokenUrl: 'https://login/token', clientId: 'id', clientSecret: 's',
  callbackUrl: 'https://app/cb', scope: 'openid api', grantType: '', ...over,
});
beforeEach(() => { t.calls = []; });

describe('login OAuth 2.0', () => {
  it('mantém os parâmetros que a Auth URL já tem (Azure B2C)', async () => {
    await requestOAuth2AccessToken(config({ authUrl: 'https://login/authorize?p=B2C_1' }));
    const url = new URL(t.calls[0].args.authUrl);
    expect(url.searchParams.get('p')).toBe('B2C_1');
    expect(url.searchParams.get('client_id')).toBe('id');
    expect(url.searchParams.get('scope')).toBe('openid api');
  });

  it('usa a Callback URL preenchida, no login e na troca do código', async () => {
    await requestOAuth2AccessToken(config());
    expect(new URL(t.calls[0].args.authUrl).searchParams.get('redirect_uri')).toBe('https://app/cb');
    expect(t.calls[0].args.redirectUri).toBe('https://app/cb');
    expect(t.calls[1].args).toMatchObject({ code: 'CODE', redirectUri: 'https://app/cb' });
  });

  it('Client Credentials pede o token direto, sem janela de login', async () => {
    expect(await requestOAuth2AccessToken(config({ grantType: 'client_credentials' }))).toBe('TOKEN');
    expect(t.calls.map(c => c.command)).toEqual(['request_client_credentials_token']);
  });

  it('tipo que o app não faz é recusado, em vez de abrir o login', async () => {
    await expect(requestOAuth2AccessToken(config({ grantType: 'implicit' }))).rejects.toThrow(/not supported/);
    expect(t.calls).toEqual([]);
  });
});
