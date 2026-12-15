import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('@/lib/localStore', () => ({
  getLocalStore: vi.fn(async (k: string) => store.get(k)),
  saveLocalStore: vi.fn(async (k: string, v: unknown) => void store.set(k, v)),
  clearLocalStorePrefix: vi.fn(async () => {}),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { appendLoadTestHistory, loadLoadTestHistory, withoutEnvironmentValues } from './loadTestHistory';
import { startLoadTestListening } from './startLoadTest';
import { flowVusError, loadTestLimitsError, loadTestPrecheck } from './resolveTokenSteps';
import type { LoadTestRunRecord, LoadTestSnapshot } from './types';
import type { CollectionItem } from '@/app/types/CollectionItem';

const record = (): LoadTestRunRecord =>
  ({
    id: 'r1', itemId: 'f', itemName: 'Flow', startedAt: '2026-12-02T10:00:00Z', mode: 'duration',
    config: { flow: [], environment: { base: 'http://x', b2bPassword: 'SenhaReal@2026' }, vus: 2, durationSecs: 5 },
    summary: { testId: 'T', requestsTotal: 1 } as LoadTestSnapshot,
  }) as LoadTestRunRecord;

describe('histórico e export sem os valores do environment', () => {
  it('grava só os nomes das variáveis (antes: senha e token em texto puro no settings.json e no JSON exportado)', async () => {
    await appendLoadTestHistory(record());
    const [saved] = await loadLoadTestHistory('f');
    expect(JSON.stringify(saved)).not.toContain('SenhaReal@2026');
    expect(Object.keys(saved.config.environment)).toEqual(['base', 'b2bPassword']);
    // Registro antigo (gravado com os valores) também sai limpo.
    expect(JSON.stringify(withoutEnvironmentValues(record()))).not.toContain('SenhaReal@2026');
  });
});

describe('o painel escuta antes de iniciar', () => {
  it('teste que termina durante o start não deixa a tela presa (antes: evento de fim perdido)', async () => {
    const handlers: Record<string, (e: { payload: LoadTestSnapshot }) => void> = {};
    const listen = vi.fn(async (name: string, cb: (e: { payload: LoadTestSnapshot }) => void) => {
      handlers[name] = cb;
      return () => {};
    });
    // O motor termina em milissegundos: o "done" chega antes de o start devolver o id.
    const invoke = vi.fn(async () => {
      handlers['load-test-done']?.({ payload: { testId: 'T9', done: true } as LoadTestSnapshot });
      return 'T9';
    });
    const onDone = vi.fn();
    const onProgress = vi.fn();
    const { testId } = await startLoadTestListening({ invoke, listen } as any, { flow: [], environment: {} } as any, onProgress, onDone);
    expect(testId).toBe('T9');
    expect(listen.mock.invocationCallOrder[0]).toBeLessThan(invoke.mock.invocationCallOrder[0]);
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ testId: 'T9' }));
    // Evento de outro teste (o MCP rodando outro) não conta.
    handlers['load-test-done']({ payload: { testId: 'OUTRO', done: true } as LoadTestSnapshot });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('conferir antes do login', () => {
  const req = (name: string, url: string, oauth = false) =>
    ({ id: name, name, type: 'request', request: { url, auth: oauth ? { type: 'oauth2' } : { type: 'none' } } }) as unknown as CollectionItem;
  it('URL vazia e "só passo de token" são recusados antes de qualquer login', () => {
    expect(loadTestPrecheck([req('Token', '', true), req('Order', '')])).toMatch(/"Order" has an empty URL/);
    expect(loadTestPrecheck([req('Token', '', true)])).toMatch(/only has token steps/);
    expect(loadTestPrecheck([req('Token', '', true), req('Order', 'http://x')])).toBeNull();
    // Passo gRPC: antes saía do fluxo em silêncio e os passos seguintes falhavam sem explicação.
    const grpc = { ...req('Seats', 'grpc://h'), protocol: 'grpc' } as unknown as CollectionItem;
    expect(loadTestPrecheck([req('Order', 'http://x'), grpc])).toMatch(/"Seats" is a gRPC request — the load test only sends HTTP/);
  });
});

describe("limites do motor antes do login", () => {
  const req = (i: number) => ({ id: "r" + i, name: "R" + i, type: "request", request: { url: "http://x/" + i, auth: { type: "none" } } }) as unknown as CollectionItem;
  it("31 requests, 21 stages, stages somando 2 h ou 0 s e 11 thresholds (antes: recusados só depois do login)", () => {
    const items = Array.from({ length: 31 }, (_, i) => req(i));
    expect(loadTestLimitsError({ items })).toBe("Flow limited to 30 requests (got 31).");
    expect(loadTestLimitsError({ items: items.slice(0, 30) })).toBeNull();
    const stage = (durationSecs: number) => ({ targetVus: 5, durationSecs });
    expect(loadTestLimitsError({ items: [req(1)], stages: Array.from({ length: 21 }, () => stage(10)) })).toMatch(/Limited to 20 stages/);
    expect(loadTestLimitsError({ items: [req(1)], stages: [stage(3600), stage(3600)] })).toMatch(/limited to 3600 seconds \(got 7200\)/);
    expect(loadTestLimitsError({ items: [req(1)], stages: [stage(0)] })).toMatch(/more than zero seconds/);
    // Todos os stages com 0 VUs: antes rodava a duração inteira sem enviar nada.
    expect(loadTestLimitsError({ items: [req(1)], stages: [{ targetVus: 0, durationSecs: 30 }, { targetVus: 0, durationSecs: 30 }] })).toMatch(/Every stage has 0 VUs/);
    expect(loadTestLimitsError({ items: [req(1)], stages: [{ targetVus: 0, durationSecs: 5 }, { targetVus: 2, durationSecs: 5 }] })).toBeNull();
    expect(loadTestLimitsError({ items: [req(1)], thresholds: Array.from({ length: 11 }, () => ({})) })).toMatch(/Limited to 10 thresholds/);
  });
});

describe("VUs de outro teste em andamento, antes do login", () => {
  const step = (i: number) => ({ id: "s" + i, name: "S" + i, type: "request", request: { url: "http://x/" + i, auth: { type: "none" } } }) as unknown as CollectionItem;
  it("somam no limite de 500 (antes: recusado só no start, depois do login)", () => {
    const flow = [step(1), step(2)];
    expect(flowVusError(flow, 300, 300)).toMatch(/running with 300 VUs.*this one needs 300/);
    expect(flowVusError(flow, 200, 300)).toBeNull();
    // Request única sem script: motor simples, não entra na conta.
    expect(flowVusError([step(1)], 2000, 500)).toBeNull();
  });
});
