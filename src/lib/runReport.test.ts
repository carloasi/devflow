import { describe, it, expect } from 'vitest';
import { buildRunReport } from './runReport';
import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import { hasFailureReason } from '@/components/CollectionRunner/runVerdict';

function ran(id: string, httpStatus: number, startedAt: string, finishedAt: string): RunEntry {
  return {
    id,
    itemId: id,
    iteration: 1,
    name: `Request ${id}`,
    method: 'GET',
    state: 'success',
    startedAt,
    finishedAt,
    outcome: {
      itemId: id,
      status: 'success',
      httpStatus,
      responseTime: 100,
      resolvedUrl: `https://api.test/${id}`,
      sentHeaders: { Accept: 'application/json' },
      fullResponseBody: '{"ok":true}',
      tests: [{ name: 'status 200', passed: httpStatus === 200, message: '' }],
      envAfter: {},
      logs: [],
      variablesSet: [{ key: 'token', value: 'abc', phase: 'post-response' }],
    },
  };
}

const isFailure = (e: RunEntry) => (e.outcome?.httpStatus ?? 0) >= 400;

describe('buildRunReport', () => {
  it('records the flow in order with each step’s timestamps', () => {
    const report = buildRunReport({
      collectionName: 'Fluxo',
      environmentName: 'dev',
      startedAt: '2026-10-22T10:00:00.000Z',
      finishedAt: '2026-10-22T10:00:02.500Z',
      entries: [
        ran('a', 200, '2026-10-22T10:00:00.010Z', '2026-10-22T10:00:01.000Z'),
        ran('b', 500, '2026-10-22T10:00:01.010Z', '2026-10-22T10:00:02.400Z'),
        { id: 'c', itemId: 'c', iteration: 1, name: 'Request c', method: 'GET', state: 'pending' },
      ],
      isFailure,
      failureReason: () => 'HTTP 500',
    });

    expect(report.environment).toBe('dev');
    expect(report.durationMs).toBe(2500);
    expect(report.summary).toMatchObject({ steps: 3, executed: 2, notExecuted: 1, passed: 1, failed: 1 });
    expect(report.steps.map(s => [s.order, s.result])).toEqual([
      [1, 'passed'],
      [2, 'failed'],
      [3, 'not-executed'],
    ]);
    expect(report.steps[0].startedAt).toBe('2026-10-22T10:00:00.010Z');
    expect(report.steps[1].failure).toBe('HTTP 500');
    expect(report.steps[0].request?.url).toBe('https://api.test/a');
    expect(report.steps[0].response?.body).toBe('{"ok":true}');
    expect(report.steps[2].request).toBeNull();
  });

  it('falls back to the steps’ timestamps when the run has none (older stored runs)', () => {
    const report = buildRunReport({
      collectionName: 'Fluxo',
      entries: [
        ran('a', 200, '2026-10-22T10:00:00.000Z', '2026-10-22T10:00:01.000Z'),
        ran('b', 200, '2026-10-22T10:00:01.000Z', '2026-10-22T10:00:03.000Z'),
      ],
      isFailure,
      failureReason: () => '',
    });
    expect(report.startedAt).toBe('2026-10-22T10:00:00.000Z');
    expect(report.finishedAt).toBe('2026-10-22T10:00:03.000Z');
    expect(report.durationMs).toBe(3000);
  });
});

describe('buildRunReport sem segredos e com passos pulados', () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.assinaturaSecreta';
  const tokenStep = (): RunEntry => {
    const e = ran('t', 201, '2026-10-22T10:00:00.010Z', '2026-10-22T10:00:01.000Z');
    e.outcome = {
      ...e.outcome!,
      envAfter: { bearerToken: token },
      variablesSet: [{ key: 'bearerToken', value: token, phase: 'post-response' }],
      fullResponseBody: JSON.stringify({ data: { token } }),
      logs: [{ level: 'log', message: `token=${token}`, phase: 'post-response' }],
    };
    return e;
  };
  const payStep = (): RunEntry => {
    const e = ran('p', 400, '2026-10-22T10:00:01.010Z', '2026-10-22T10:00:02.000Z');
    e.outcome = {
      ...e.outcome!,
      sentHeaders: { Authorization: `Bearer ${token}`, 'Ocp-Apim-Subscription-Key': 'chave-real-123', Accept: 'application/json' },
      resolvedUrl: 'https://api.test/pay?api_key=chave-na-url-456',
    };
    return e;
  };

  it('headers, variáveis, respostas, console e URL saem sem o token nem a chave', () => {
    const report = buildRunReport({
      collectionName: 'Fluxo',
      entries: [tokenStep(), payStep()],
      isFailure,
      failureReason: () => `HTTP 400\nBearer ${token}`,
    });
    const text = JSON.stringify(report);
    for (const secret of ['assinaturaSecreta', 'chave-real-123', 'chave-na-url-456']) expect(text).not.toContain(secret);
    expect(report.steps[1].request?.headers).toMatchObject({ Authorization: '•••', 'Ocp-Apim-Subscription-Key': '•••', Accept: 'application/json' });
    expect(report.steps[0].variablesSet[0].value).toBe('•••');
  });

  it('passo pulado pelo script sai como "skipped", com o motivo, e não conta como aprovado', () => {
    const skipped = ran('s', 200, '2026-10-22T10:00:00.010Z', '2026-10-22T10:00:00.010Z');
    skipped.outcome = { ...skipped.outcome!, httpStatus: undefined, skipped: true, skipReason: 'setNextRequest', tests: [] };
    const report = buildRunReport({ collectionName: 'F', entries: [ran('a', 200, 'x', 'y'), skipped], isFailure, failureReason: () => '' });
    expect(report.steps[1]).toMatchObject({ result: 'skipped', skipReason: 'setNextRequest', request: null });
    expect(report.summary).toMatchObject({ executed: 2, skipped: 1, passed: 1, failed: 0 });
  });

  it('pulado que falhou conta como falha, não como pulado — e o que passou continua passando', () => {
    const guard: RunEntry = {
      id: 'g', itemId: 'g', iteration: 1, name: 'Guard', method: 'POST', state: 'success',
      outcome: {
        itemId: 'g', status: 'success', responseTime: 0, skipped: true, skipReason: 'skipRequest',
        tests: [{ name: 'tem crédito', passed: false, message: 'sem crédito', phase: 'pre-request' }],
        envAfter: {}, logs: [], variablesSet: [],
      },
    };
    const report = buildRunReport({ collectionName: 'F', entries: [guard, ran('a', 200, 'x', 'y')], isFailure: hasFailureReason, failureReason: () => 'x' });
    expect(report.steps.map(s => s.result)).toEqual(['failed', 'passed']);
    expect(report.summary).toMatchObject({ executed: 2, skipped: 0, passed: 1, failed: 1 });
  });

  it('cada passo diz o flow, quando o run tem vários', () => {
    const report = buildRunReport({
      collectionName: 'US', entries: [ran('a', 200, 'x', 'y')], isFailure, failureReason: () => '',
      groupOf: () => 'Cenário 02',
    });
    expect(report.steps[0].flow).toBe('Cenário 02');
  });
});
