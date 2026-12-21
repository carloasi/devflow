// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { isTransientFailure, runWithRetry } from './runRetry';
import { compareRun, compareStep, indexRun } from './runCompare';
import { loadAlwaysRun, loadRequestColors, loadRunnerOptions, saveAlwaysRun, saveRequestColor, saveRunnerOptions } from './runnerOptions';
import { REQUEST_PALETTE, requestColors } from './RunFooterParts';
import type { RunEntry, RunItemOutcome } from './runCollectionRequest';

const outcome = (o: Partial<RunItemOutcome>): RunItemOutcome => ({
  itemId: 'r', status: 'success', responseTime: 100, tests: [], envAfter: {}, logs: [], variablesSet: [], ...o,
});
const entry = (itemId: string, o: Partial<RunItemOutcome>, iteration = 1): RunEntry =>
  ({ id: `${itemId}-${iteration}`, itemId, iteration, name: itemId, state: o.status ?? 'success', outcome: outcome(o) }) as RunEntry;

describe('retry só em falha de infraestrutura', () => {
  it('rede, timeout e 502/503/504 são transitórios; 500, 400 e teste falhando não', () => {
    expect(isTransientFailure(outcome({ status: 'error', errorMessage: 'error sending request: connection refused' }))).toBe(true);
    expect(isTransientFailure(outcome({ status: 'error', errorMessage: 'operation timed out' }))).toBe(true);
    for (const s of [502, 503, 504]) expect(isTransientFailure(outcome({ httpStatus: s }))).toBe(true);
    expect(isTransientFailure(outcome({ httpStatus: 500 }))).toBe(false);
    expect(isTransientFailure(outcome({ httpStatus: 400 }))).toBe(false);
    expect(isTransientFailure(outcome({ status: 'error', errorMessage: 'Request cancelled by user' }))).toBe(false);
    expect(isTransientFailure(outcome({ status: 'error', errorMessage: 'Pre-request script error: x' }))).toBe(false);
    expect(isTransientFailure(outcome({ httpStatus: 200, tests: [{ name: 't', passed: false, message: '' }] }))).toBe(false);
  });

  it('refaz até N vezes, conta as tentativas e para ao passar', async () => {
    const seq = [503, 504, 200];
    const run = vi.fn(async () => outcome({ httpStatus: seq.shift() }));
    const out = await runWithRetry(run, 3, { wait: async () => {} });
    expect(run).toHaveBeenCalledTimes(3);
    expect(out.httpStatus).toBe(200);
    expect(out.attempts).toBe(3);
  });

  it('sem retry, ou com Stop, não repete; 400 nunca repete', async () => {
    const run503 = vi.fn(async () => outcome({ httpStatus: 503 }));
    expect((await runWithRetry(run503, 0)).attempts).toBeUndefined();
    expect(run503).toHaveBeenCalledTimes(1);
    const stopped = vi.fn(async () => outcome({ httpStatus: 503 }));
    await runWithRetry(stopped, 3, { shouldStop: () => true, wait: async () => {} });
    expect(stopped).toHaveBeenCalledTimes(1);
    const run400 = vi.fn(async () => outcome({ httpStatus: 400 }));
    await runWithRetry(run400, 3, { wait: async () => {} });
    expect(run400).toHaveBeenCalledTimes(1);
  });
});

describe('comparar com a execução anterior', () => {
  const before = indexRun([
    entry('login', { httpStatus: 200, responseTime: 900 }),
    entry('order', { httpStatus: 201, responseTime: 1000 }),
    entry('pay', { httpStatus: 500, responseTime: 800 }),
  ]);

  it('regressão, corrigido e tempo', () => {
    expect(compareStep(before, entry('login', { httpStatus: 200, responseTime: 5200 }))).toEqual({
      time: { direction: 'slower', before: 900, now: 5200 },
    });
    expect(compareStep(before, entry('order', { httpStatus: 500, responseTime: 1100 }))).toEqual({ verdict: 'regression' });
    expect(compareStep(before, entry('pay', { httpStatus: 201, responseTime: 700 }))).toEqual({ verdict: 'fixed' });
    // Pouca diferença de tempo não conta.
    expect(compareStep(before, entry('login', { httpStatus: 200, responseTime: 1500 }))).toBeNull();
    // Sem run anterior ou passo novo: nada.
    expect(compareStep(null, entry('login', {}))).toBeNull();
    expect(compareStep(before, entry('novo', {}))).toBeNull();
  });

  it('placar do rodapé', () => {
    const now = [entry('order', { httpStatus: 500 }), entry('pay', { httpStatus: 201 })];
    expect(compareRun(before, now)).toEqual({ regressions: 1, fixed: 1 });
  });
});

describe('tempo do passo de token', () => {
  const step = (ms: number, extra: object = {}) =>
    ({ id: 't-1', itemId: 't', iteration: 1, name: 'Token', state: 'success', environmentId: 'dev',
      outcome: { itemId: 't', status: 'success', responseTime: ms, tests: [], envAfter: {}, logs: [], variablesSet: [], ...extra } }) as RunEntry;
  it('reaproveitado e depois login (ou o contrário) não é "mais lento"', () => {
    expect(compareStep(indexRun([step(2, { tokenStep: true })]), step(5200, { tokenStep: true }))).toBeNull();
    // Run antigo, sem a marca: o texto do passo diz.
    expect(compareStep(indexRun([step(5200, { responseBodySnippet: 'New token stored in {{token}}' })]), step(2, { responseBodySnippet: 'Reused the token already in {{token}} — valid for 50 more minute(s).' }))).toBeNull();
    // Um passo comum continua.
    expect(compareStep(indexRun([step(2)]), step(5200))?.time?.direction).toBe('slower');
  });
});

describe('Retry e o passo de token', () => {
  it('não refaz o login, mesmo com erro de rede', () => {
    const o = { itemId: 't', status: 'error', errorMessage: 'Could not get the token: error sending request: connection refused', responseTime: 0, tests: [], envAfter: {}, logs: [], variablesSet: [] } as RunItemOutcome;
    expect(isTransientFailure(o)).toBe(true);
    expect(isTransientFailure({ ...o, tokenStep: true })).toBe(false);
  });
});

describe('PUT com a opção "PUT too"', () => {
  const timeout = (sentMethod: string) => ({ itemId: 'x', status: 'error', errorMessage: 'operation timed out', sentMethod, responseTime: 0, tests: [], envAfter: {}, logs: [], variablesSet: [] }) as RunItemOutcome;
  const gateway = (sentMethod: string) => ({ itemId: 'x', status: 'success', httpStatus: 504, sentMethod, responseTime: 0, tests: [], envAfter: {}, logs: [], variablesSet: [] }) as RunItemOutcome;
  it('ligada (padrão): PUT refeito depois de timeout e 504; desligada, segue a regra do POST', () => {
    expect([isTransientFailure(timeout('PUT')), isTransientFailure(gateway('PUT'))]).toEqual([true, true]);
    expect([isTransientFailure(timeout('PUT'), false), isTransientFailure(gateway('PUT'), false)]).toEqual([false, false]);
    // Não saiu (DNS): refaz mesmo desligada.
    expect(isTransientFailure({ ...timeout('PUT'), errorMessage: 'dns error: failed to lookup address' }, false)).toBe(true);
    // Os outros métodos não mudam.
    expect(isTransientFailure(timeout('GET'), false)).toBe(true);
  });
});

describe('cor escolhida por request', () => {
  beforeEach(() => localStorage.clear());

  it('guarda, volta ao automático e ignora valor estranho', () => {
    expect(saveRequestColor('a', '#22d3ee')).toEqual({ a: '#22d3ee' });
    expect(loadRequestColors()).toEqual({ a: '#22d3ee' });
    expect(saveRequestColor('a', null)).toEqual({});
    localStorage.setItem('devflow_runner_request_colors', JSON.stringify({ a: 'red', b: '#60A5FA', c: 3 }));
    expect(loadRequestColors()).toEqual({ b: '#60A5FA' });
  });

  it('a escolhida vale, e as automáticas não repetem a dela', () => {
    const colors = requestColors([{ itemId: 'a' }, { itemId: 'b' }, { itemId: 'c' }, { itemId: 'a' }], { b: REQUEST_PALETTE[0] });
    expect(colors.get('b')).toBe(REQUEST_PALETTE[0]);
    expect(colors.get('a')).toBe(REQUEST_PALETTE[1]);
    expect(colors.get('c')).toBe(REQUEST_PALETTE[2]);
    expect(new Set(colors.values()).size).toBe(3);
  });
});

describe('opções do Runner guardadas', () => {
  beforeEach(() => localStorage.clear());

  it('salva e lê; valor estranho volta ao padrão', () => {
    saveRunnerOptions({ stopOnFailure: true, stopAllOnFailure: true, retries: 2, isolated: true, retryPut: false });
    expect(loadRunnerOptions()).toEqual({ stopOnFailure: true, stopAllOnFailure: true, retries: 2, isolated: true, retryPut: false });
    localStorage.setItem('devflow_runner_options', JSON.stringify({ retries: 99, stopOnFailure: 'sim' }));
    // PUT refeito por padrão (era assim antes da opção existir).
    expect(loadRunnerOptions()).toEqual({ stopOnFailure: true, stopAllOnFailure: false, retries: 3, isolated: false, retryPut: true });
    // Sem nada guardado: Stop on failure ligado; desligado só se a pessoa desligou.
    localStorage.clear();
    expect(loadRunnerOptions().stopOnFailure).toBe(true);
    saveRunnerOptions({ stopOnFailure: false, stopAllOnFailure: false, retries: 0, isolated: false, retryPut: true });
    expect(loadRunnerOptions().stopOnFailure).toBe(false);
  });

  it('passos "Always run" por request — valem em qualquer pasta; marcas antigas por pasta entram', () => {
    localStorage.setItem('devflow_runner_always:pastaUS', JSON.stringify(['antigo']));
    expect([...loadAlwaysRun()]).toEqual(['antigo']);
    saveAlwaysRun(new Set(['antigo', 'a']));
    expect(localStorage.getItem('devflow_runner_always:pastaUS')).toBeNull();
    expect([...loadAlwaysRun()].sort()).toEqual(['a', 'antigo']);
    saveAlwaysRun(new Set());
    expect(loadAlwaysRun().size).toBe(0);
  });
});

describe('comparação: linha da tabela e passos pulados', () => {
  it('com tabela, casa pela linha do arquivo (Rerun failed renumera as iterações)', () => {
    const row = (itemId: string, iteration: number, rowIndex: number, status: number) =>
      ({ ...entry(itemId, { httpStatus: status }, iteration), rowIndex }) as RunEntry;
    const before = indexRun([row('pay', 1, 0, 201), row('pay', 7, 6, 500)]);
    // Rerun failed: só a linha 7, agora iteração 1, passou.
    expect(compareStep(before, row('pay', 1, 6, 201))).toEqual({ verdict: 'fixed' });
  });

  it('passo pulado não vira "fixed" nem entra na referência', () => {
    const before = indexRun([entry('pay', { httpStatus: 500 })]);
    expect(compareStep(before, entry('pay', { skipped: true, httpStatus: undefined }))).toBeNull();
    expect(indexRun([entry('x', { skipped: true })]).size).toBe(0);
  });
});

describe('Retry do 429 e Duration com parada', () => {
  const o429 = (method: string, retryAfter?: string) => ({ itemId: 'x', status: 'success', httpStatus: 429, sentMethod: method, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [], ...(retryAfter ? { responseHeaders: { 'retry-after': retryAfter } } : {}) }) as RunItemOutcome;
  it('429 refaz GET (não POST) e espera o Retry-After, até 30 s', async () => {
    const { isTransientFailure, retryDelayMs } = await import('./runRetry');
    expect(isTransientFailure(o429('GET'))).toBe(true);
    expect(isTransientFailure(o429('POST'))).toBe(false);
    expect(retryDelayMs(o429('GET', '5'), 1)).toBe(5000);
    expect(retryDelayMs(o429('GET', '600'), 1)).toBe(30_000);
    expect(retryDelayMs(o429('GET', new Date(Date.UTC(2026, 0, 1, 0, 0, 8)).toUTCString()), 1, Date.UTC(2026, 0, 1))).toBe(8000);
    expect(retryDelayMs(o429('GET'), 2)).toBe(2000);
  });
  it('429 ou 503 que os testes esperavam não é refeito', () => {
    const tested = (passed: boolean, status = 429) => ({ ...o429('GET'), httpStatus: status, tests: [{ name: 'rate limited', passed, phase: 'post-response' }] }) as RunItemOutcome;
    expect(isTransientFailure(tested(true))).toBe(false);
    expect(isTransientFailure(tested(true, 503))).toBe(false);
    expect(isTransientFailure(tested(false))).toBe(true);
  });
  it('Duration mostra a parada à parte', async () => {
    const { durationLabel } = await import('./runWaterfall');
    expect(durationLabel({ totalMs: 2100, pausedMs: 0 })).toBe('2.1 s');
    expect(durationLabel({ totalMs: 2100, pausedMs: 600_000 })).toBe('2.1 s (paused 10 min)');
  });
});
