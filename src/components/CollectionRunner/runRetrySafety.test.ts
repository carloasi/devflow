import { describe, expect, it, vi } from 'vitest';

// Retry que não duplica dado e Stop que para o login de um passo de token.

// Login que só termina quando cancelado (a janela da Microsoft aberta).
vi.mock('@/lib/oauth2Token', async original => {
  const real: any = await original();
  return {
    ...real,
    requestOAuth2AccessToken: vi.fn(
      (_config: unknown, signal?: AbortSignal) =>
        new Promise<string>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    ),
  };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));

import { isTransientFailure, runWithRetry } from './runRetry';
import { REQUEST_CANCELLED, runCollectionRequest, type RunItemOutcome } from './runCollectionRequest';
import type { CollectionItem } from '@/app/types/CollectionItem';

const outcome = (o: Partial<RunItemOutcome>): RunItemOutcome =>
  ({ itemId: 'x', status: 'success', responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [], ...o }) as RunItemOutcome;

describe('Retry de POST/PATCH', () => {
  it('não refaz um POST depois de timeout ou 502/503/504 — pode ter criado o pedido', async () => {
    for (const method of ['POST', 'PATCH']) {
      expect(isTransientFailure(outcome({ sentMethod: method, status: 'error', errorMessage: 'error sending request: operation timed out' }))).toBe(false);
      expect(isTransientFailure(outcome({ sentMethod: method, status: 'error', errorMessage: 'connection reset by peer' }))).toBe(false);
      for (const s of [502, 503, 504]) expect(isTransientFailure(outcome({ sentMethod: method, httpStatus: s }))).toBe(false);
    }
    // Antes: o POST com timeout saía 3 vezes com Retry 2×.
    let sends = 0;
    await runWithRetry(
      async () => { sends++; return outcome({ sentMethod: 'POST', status: 'error', errorMessage: 'operation timed out' }); },
      2,
      { wait: async () => {} }
    );
    expect(sends).toBe(1);
  });

  it('refaz um POST que comprovadamente não saiu (DNS, conexão recusada)', () => {
    expect(isTransientFailure(outcome({ sentMethod: 'POST', status: 'error', errorMessage: 'error trying to connect: dns error: failed to lookup address' }))).toBe(true);
    expect(isTransientFailure(outcome({ sentMethod: 'POST', status: 'error', errorMessage: 'tcp connect error: Connection refused (os error 10061)' }))).toBe(true);
  });

  it('GET, PUT e DELETE continuam sendo refeitos em timeout e 502/503/504', () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      expect(isTransientFailure(outcome({ sentMethod: method, status: 'error', errorMessage: 'operation timed out' }))).toBe(true);
      expect(isTransientFailure(outcome({ sentMethod: method, httpStatus: 504 }))).toBe(true);
    }
  });
});

describe('Stop no passo de token (login OAuth2)', () => {
  const tokenStep = {
    id: 't', name: 'Token v1', type: 'request', method: 'POST',
    request: {
      url: '', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none',
      auth: {
        type: 'oauth2',
        oauth2: [
          { key: 'authUrl', value: 'https://login/authorize', enabled: true },
          { key: 'accessTokenUrl', value: 'https://login/token', enabled: true },
          { key: 'clientId', value: 'c', enabled: true },
          { key: 'clientSecret', value: 's', enabled: true },
          { key: 'callbackUrl', value: 'http://localhost/cb', enabled: true },
          { key: 'accessToken', value: '{{msal}}', enabled: true },
        ],
      },
    },
  } as unknown as CollectionItem;

  it('o Stop cancela o login na hora e o passo sai como cancelado', async () => {
    const stop = new AbortController();
    const running = runCollectionRequest(tokenStep, {}, { signal: stop.signal });
    // Antes: sem sinal de fora, o passo só terminava com o login ou em 3 min.
    stop.abort();
    const out = await running;
    expect(out.status).toBe('error');
    expect(out.errorMessage).toBe(REQUEST_CANCELLED);
    expect(out.envAfter.msal).toBeUndefined();
    // E não é refeito pelo Retry.
    expect(isTransientFailure(out)).toBe(false);
  });
});

describe('Retry: erro de script não é falha de rede', () => {
  const base = { itemId: 'a', status: 'error' as const, responseTime: 0, tests: [], envAfter: {}, logs: [], variablesSet: [] };

  it('mensagem de script com "reset", "connection" ou "timeout" não é refeita', async () => {
    for (const message of [
      'Pre-request script error: TypeError: x.reset is not a function',
      "Pre-request script error: TypeError: Cannot read properties of undefined (reading 'connection')",
      'Pre-request script error: Error: reserva sem timeout configurado',
    ]) {
      expect(isTransientFailure({ ...base, errorMessage: message })).toBe(false);
    }
    let runs = 0;
    await runWithRetry(async () => {
      runs++;
      return { ...base, errorMessage: 'Pre-request script error: TypeError: x.reset is not a function' };
    }, 3, { wait: async () => {} });
    // Antes: 4 vezes (1 + 3 tentativas), com o Pre-request rodando de novo em cada uma.
    expect(runs).toBe(1);
  });

  it('falha de rede de verdade continua sendo refeita', () => {
    expect(isTransientFailure({ ...base, errorMessage: 'error sending request: connection reset by peer' })).toBe(true);
  });
});
