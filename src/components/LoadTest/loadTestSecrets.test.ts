import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('@/lib/localStore', () => ({
  getLocalStore: vi.fn(async (k: string) => store.get(k)),
  saveLocalStore: vi.fn(async (k: string, v: unknown) => void store.set(k, v)),
  clearLocalStorePrefix: vi.fn(async () => {}),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { appendLoadTestHistory, loadLoadTestHistory } from './loadTestHistory';
import type { LoadTestRunRecord, LoadTestSnapshot } from './types';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJsZWFrIn0.c2lnbmF0dXJlLWxlYWs';

describe('histórico do teste de carga sem segredo nas amostras', () => {
  it('mensagens com JWT/Bearer gravadas mascaradas — inclusive registro antigo (antes: o token ia pro settings.json)', async () => {
    const old: LoadTestRunRecord = {
      id: 'old', itemId: 'f', itemName: 'Flow', startedAt: '2026-12-01T10:00:00Z', mode: 'duration',
      config: { flow: [], environment: {}, vus: 1, durationSecs: 5 },
      summary: {
        testId: 'T', requestsTotal: 1,
        scriptErrorSamples: [{ step: 'Login', phase: 'post-response', message: `Error: Bearer ${JWT}`, count: 1 }],
        checkFailureSamples: [{ step: 'Login', name: 'ok', message: `expected '${JWT}' to equal 'x'`, count: 2 }],
      } as LoadTestSnapshot,
    };
    store.set('load_test_history:f', [old]);
    await appendLoadTestHistory({ ...old, id: 'new' });
    const saved = await loadLoadTestHistory('f');
    expect(saved).toHaveLength(2);
    expect(JSON.stringify(saved)).not.toContain(JWT);
    expect(saved[1].summary.checkFailureSamples?.[0].message).toMatch(/expected '•••' to equal 'x'/);
  });
});

describe('fluxo gravado no histórico sem credencial escrita na request', () => {
  it('chave em header, senha de basic auth, token colado e senha no body viram ••• (antes: gravados como estavam)', async () => {
    const flow = [
      {
        method: 'POST',
        url: 'http://x/login?api_key=LITERAL-QUERY-KEY-000',
        pathParams: [],
        headers: [
          { key: 'Ocp-Apim-Subscription-Key', value: 'LITERAL-SUBSCRIPTION-KEY-123', enabled: true },
          { key: 'X-Api-Key', value: '{{apiKey}}', enabled: true },
          { key: 'Content-Type', value: 'application/json', enabled: true },
        ],
        auth: { type: 'basic', username: 'user', password: 'LITERAL-PASSWORD-456' },
        body: '{"password":"LITERAL-BODY-PWD-789","user":"ana"}',
      },
      { method: 'GET', url: 'http://x/me', pathParams: [], headers: [], auth: { type: 'bearer', token: JWT } },
      { method: 'GET', url: 'http://x/me', pathParams: [], headers: [], auth: { type: 'bearer', token: '{{msal}}' } },
    ];
    store.clear();
    await appendLoadTestHistory({
      id: 'r', itemId: 'g', itemName: 'G', startedAt: 'x', mode: 'duration',
      config: { flow, environment: {}, vus: 1, durationSecs: 1 } as any,
      summary: { testId: 'T' } as LoadTestSnapshot,
    });
    const [saved] = await loadLoadTestHistory('g');
    const text = JSON.stringify(saved);
    for (const secret of ['LITERAL-SUBSCRIPTION-KEY-123', 'LITERAL-PASSWORD-456', 'LITERAL-BODY-PWD-789', 'LITERAL-QUERY-KEY-000', JWT]) {
      expect(text, secret).not.toContain(secret);
    }
    const [login, , msal] = saved.config.flow as any[];
    // O que não é segredo e as referências {{…}} ficam.
    expect(login.headers.map((h: any) => h.value)).toEqual(['•••', '{{apiKey}}', 'application/json']);
    expect(login.auth.username).toBe('user');
    expect(JSON.parse(login.body).user).toBe('ana');
    expect(msal.auth.token).toBe('{{msal}}');
  });
});
