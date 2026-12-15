import { describe, expect, it, vi } from 'vitest';

// Token que o "login" devolve: válido por 50 min.
const jwt = (secondsLeft: number) => {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsLeft }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `eyJhbGciOiJub25lIn0.${payload}.sig`;
};
const fresh = vi.fn(async () => jwt(50 * 60));
vi.mock('@/lib/oauth2Token', async original => ({
  ...(await original<typeof import('@/lib/oauth2Token')>()),
  requestOAuth2AccessToken: () => fresh(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));

import { loadTestTokenValidity, resolveTokenSteps } from './resolveTokenSteps';
import type { CollectionItem } from '@/app/types/CollectionItem';

const tokenStep = {
  id: 'tok',
  name: 'Gerar token MSAL',
  type: 'request',
  request: {
    url: '',
    auth: {
      type: 'oauth2',
      oauth2: [
        { key: 'accessToken', value: '{{msal}}', enabled: true },
        { key: 'authUrl', value: 'https://login.example/authorize', enabled: true },
        { key: 'callbackUrl', value: 'http://localhost/cb', enabled: true },
        { key: 'accessTokenUrl', value: 'https://login.example/token', enabled: true },
        { key: 'clientId', value: 'app', enabled: true },
        { key: 'clientSecret', value: 's', enabled: true },
      ],
    },
  },
} as unknown as CollectionItem;
const call = { id: 'call', name: 'call', type: 'request', request: { url: 'http://x' } } as unknown as CollectionItem;

describe('token do teste de carga vale o teste inteiro', () => {
  it('token que vence antes do fim não é reaproveitado (antes: bastava valer 5 min)', async () => {
    fresh.mockClear();
    // Token no environment vale mais 10 min; o teste dura 30.
    const out = await resolveTokenSteps([tokenStep, call], { msal: jwt(10 * 60) }, { minTokenValiditySeconds: loadTestTokenValidity(30 * 60) });
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(out.tokenSteps[0].outcome.responseBodySnippet).toMatch(/New token stored/);
    expect(out.tokenWarnings).toEqual([]);
  });

  it('token que cobre o teste é reaproveitado, como antes', async () => {
    fresh.mockClear();
    const out = await resolveTokenSteps([tokenStep, call], { msal: jwt(45 * 60) }, { minTokenValiditySeconds: loadTestTokenValidity(30 * 60) });
    expect(fresh).not.toHaveBeenCalled();
    expect(out.tokenSteps[0].outcome.responseBodySnippet).toMatch(/Reused the token/);
  });

  it('nem o token novo cobre o teste: avisa antes de começar', async () => {
    fresh.mockClear();
    const out = await resolveTokenSteps([tokenStep, call], {}, { minTokenValiditySeconds: loadTestTokenValidity(60 * 60) });
    expect(out.tokenWarnings).toHaveLength(1);
    expect(out.tokenWarnings[0]).toMatch(/\{\{msal\}\}.*expires in 50 min, before this test ends \(60 min\).*401/);
  });

  it('por iterações (sem duração prevista) vale a regra do Runner', async () => {
    expect(loadTestTokenValidity(null)).toBeUndefined();
    fresh.mockClear();
    const out = await resolveTokenSteps([tokenStep, call], { msal: jwt(10 * 60) }, { minTokenValiditySeconds: loadTestTokenValidity(null) });
    expect(fresh).not.toHaveBeenCalled();
    expect(out.tokenWarnings).toEqual([]);
  });
});
