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

// As mensagens como o lib.rs monta, com a URL dentro.
describe('Retry não se engana com a URL nem com o palpite do timeout', () => {
  const failed = (sentMethod: string, resolvedUrl: string, errorMessage: string) =>
    isTransientFailure(outcome({ status: 'error', sentMethod, resolvedUrl, errorMessage }));
  const timeout = (method: string, url: string) => `Request timed out after 30000ms (configured in Settings > Network) — ${method} ${url}`;
  const sendError = (method: string, url: string, source: string, connect: boolean) =>
    `${connect ? 'Could not connect to the server' : 'Could not send the request'} — ${method} ${url}\n   Cause: ${source}`;

  it.each([
    'https://api/payments/refused', 'https://dns.azul.com/orders', 'http://api/x?reason=host unreachable', 'api/dns/orders',
  ])('POST em %s: só refaz o que não saiu', url => {
    expect(failed('POST', url, timeout('POST', url))).toBe(false);
    expect(failed('POST', url, sendError('POST', url, 'Error(SendRequest, ConnectionReset)', false))).toBe(false);
    expect(failed('POST', url, sendError('POST', url, 'Error(Connect, ConnectError("tcp connect error"))', true))).toBe(true);
  });

  it('POST com timeout e sem limite configurado não é refeito; GET é', () => {
    const message = (m: string) => `Connection timed out — no request timeout is configured, so this came from the network (host unreachable, DNS or VPN) — ${m} https://api/orders`;
    expect(failed('POST', 'https://api/orders', message('POST'))).toBe(false);
    expect(failed('GET', 'https://api/orders', message('GET'))).toBe(true);
  });

  // Textos do lib.rs (body_read_error) e do Windows em português.
  it('conexão que cai no meio da resposta: GET é refeito, POST não', () => {
    const dropped = (m: string) =>
      `Could not read the response body (HTTP 200) — ${m} https://api/orders\n   Cause: error reading a body from connection\n   Cause: Foi forçado o cancelamento de uma conexão existente pelo host remoto. (os error 10054)`;
    expect(failed('GET', 'https://api/orders', dropped('GET'))).toBe(true);
    expect(failed('POST', 'https://api/orders', dropped('POST'))).toBe(false);
    expect(failed('POST', 'https://api/orders', 'Could not read the response body (HTTP 201) — POST https://api/orders\n   Cause: unreachable network (os error 10051)')).toBe(false);
    expect(failed('GET', 'https://api/orders', REQUEST_CANCELLED)).toBe(false);
  });

  it('falha depois de um redirect: o primeiro servidor já recebeu o POST', () => {
    const url = 'https://api/orders';
    const redirected = (m: string) => `Could not connect to the server after a redirect — ${m} ${url}\n   Cause: tcp connect error\n   Cause: Connection refused (os error 10061)`;
    expect(failed('POST', url, redirected('POST'))).toBe(false);
    expect(failed('GET', url, redirected('GET'))).toBe(true);
    // URL inválida não melhora tentando de novo.
    expect(failed('GET', 'api/x', 'The request is not valid — GET api/x\n   Cause: relative URL without a base')).toBe(false);
  });

  it('GET com "cancel" na URL é refeito como qualquer outro', () => {
    const url = 'https://api/orders/1/cancel';
    expect(failed('GET', url, timeout('GET', url))).toBe(true);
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
