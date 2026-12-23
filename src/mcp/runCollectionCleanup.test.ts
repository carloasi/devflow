// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

// Order falha (400); Pay é pulado; Cancel é limpeza. Search dá 503 uma vez.
const calls: string[] = [];
let searchAttempts = 0;
// Por id, pros testes de flows, salto e Isolated: status e campos extras.
let statusById: Record<string, number> = {};
let extraById: Record<string, (n: number) => Record<string, unknown>> = {};
vi.mock('@/components/CollectionRunner/runCollectionRequest', async original => {
  const real: any = await original();
  return {
    ...real,
    runCollectionRequest: vi.fn(async (item: any, env: Record<string, string>) => {
      calls.push(item.name);
      const status =
        statusById[item.id] ?? (item.name === 'Order' ? 400 : item.name === 'Search' && searchAttempts++ === 0 ? 503 : 200);
      const times = calls.filter(c => c === item.name).length;
      return {
        itemId: item.id, status: 'success', httpStatus: status, responseTime: 1, tests: [],
        envAfter: { ...env, [`set_${item.id}`]: '1' }, logs: [], variablesSet: [],
        ...(extraById[item.id]?.(times) ?? {}),
      };
    }),
  };
});

// O retry espera 1 s entre tentativas; aqui não precisa.
vi.mock('@/components/CollectionRunner/runRetry', async original => {
  const real: any = await original();
  return {
    ...real,
    runWithRetry: (run: any, retries: number) => real.runWithRetry(run, retries, { wait: async () => {} }),
  };
});

import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

const req = (id: string, name: string) =>
  ({
    id, name, type: 'request', method: 'POST',
    request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
  }) as unknown as CollectionItem;

const ctx = (): McpContext =>
  ({
    workspace: 'w',
    collections: [{ id: 'f', name: 'Flow', type: 'folder', item: [req('a', 'Search'), req('b', 'Order'), req('c', 'Pay'), req('d', 'Cancel')] } as CollectionItem],
    environments: [{ id: 'e', name: '5by5', values: [] } as any],
    activeEnvironmentName: '5by5',
    tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(), addCollectionItem: vi.fn(), renameCollectionItem: vi.fn(),
    setEnvironmentVariable: vi.fn(), applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(), moveCollectionItem: vi.fn(), removeCollectionItem: vi.fn(),
  }) as unknown as McpContext;

describe('run_collection: parar na falha com limpeza, e retry', () => {
  it('para no Order, pula o Pay, roda o Cancel (alwaysRun) e refaz o 503 do Search', async () => {
    const out: any = await executeMcpTool('run_collection', { folderId: 'f', stopOnFailure: true, alwaysRun: [4], retries: 1 }, ctx());
    expect(calls).toEqual(['Search', 'Search', 'Order', 'Cancel']);
    expect(out.steps.map((s: any) => s.request)).toEqual(['Search', 'Order']);
    expect(out.cleanup).toEqual([{ request: 'Cancel', verdict: 'passed', httpStatus: 200 }]);
  });
});

describe('run_collection: mesmas regras da tela (flows, setNextRequest, Isolated)', () => {
  const folder = (item: CollectionItem[]) => ({ id: 'us', name: 'US', type: 'folder', item }) as unknown as CollectionItem;
  const ctxWith = (f: CollectionItem): McpContext => ({ ...ctx(), collections: [f] }) as McpContext;
  const twoFlows = () =>
    folder([
      { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('o1', 'Create'), req('c1', 'Cleanup')] } as unknown as CollectionItem,
      { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('o2', 'Create'), req('c2', 'Cleanup')] } as unknown as CollectionItem,
    ]);
  const reset = () => {
    calls.length = 0;
    statusById = {};
    extraById = {};
    localStorage.clear();
  };

  it('stopOnFailure com vários flows: só o flow que falhou para, e só a limpeza dele roda antes do próximo', async () => {
    reset();
    statusById = { o1: 400 };
    const out: any = await executeMcpTool(
      'run_collection',
      // Os dois Cleanup (posições 2 e 4) são limpeza.
      { folderId: 'us', stopOnFailure: true, alwaysRun: [2, 4] },
      ctxWith(twoFlows())
    );
    // Antes: Create, Cleanup, Cleanup (a limpeza do Cenário 02, que nem começou) e parava.
    expect(out.steps.map((s: any) => s.request)).toEqual(['Create', 'Create', 'Cleanup']);
    expect(out.cleanup.map((s: any) => s.request)).toEqual(['Cleanup']);
    expect(calls).toEqual(['Create', 'Cleanup', 'Create', 'Cleanup']);
  });

  it('com "Stop entire run" ligado no Runner, a falha de um flow para todos', async () => {
    reset();
    statusById = { o1: 400 };
    localStorage.setItem('devflow_runner_options', JSON.stringify({ stopAllOnFailure: true }));
    try {
      await executeMcpTool('run_collection', { folderId: 'us', stopOnFailure: true, alwaysRun: [2, 4] }, ctxWith(twoFlows()));
      expect(calls).toEqual(['Create', 'Cleanup']);
      // Sem stopOnFailure, a opção da tela não para nada.
      reset();
      statusById = { o1: 400 };
      await executeMcpTool('run_collection', { folderId: 'us', confirmRerun: true }, ctxWith(twoFlows()));
      expect(calls).toHaveLength(4);
    } finally {
      localStorage.removeItem('devflow_runner_options');
    }
  });

  it('setNextRequest(null) encerra o flow; setNextRequest("nome") volta dentro do flow', async () => {
    reset();
    const f = folder([req('a', 'Login'), req('b', 'Status'), req('c', 'Pay'), req('d', 'Done')]);
    // Status pede ele mesmo de novo uma vez (polling) e depois encerra.
    extraById = { b: n => ({ nextRequest: n === 1 ? 'Status' : null }) };
    const out: any = await executeMcpTool('run_collection', { folderId: 'us', detail: 'failures' }, ctxWith(f));
    expect(calls).toEqual(['Login', 'Status', 'Status']);
    expect(out.skippedBySetNextRequest).toEqual(['Pay', 'Done']);
  });

  it('Isolated: nada é gravado no environment', async () => {
    reset();
    const c = ctxWith(folder([req('a', 'Login'), req('b', 'Pay')]));
    const out: any = await executeMcpTool('run_collection', { folderId: 'us', isolated: true }, c);
    expect(c.applyEnvironmentChanges).not.toHaveBeenCalled();
    expect(out.isolated).toBe(true);
    // Sem o argumento, vale o Isolated escolhido na tela.
    localStorage.setItem('devflow_runner_options', JSON.stringify({ isolated: true }));
    const c2 = ctxWith(folder([req('a', 'Login')]));
    await executeMcpTool('run_collection', { folderId: 'us' }, c2);
    expect(c2.applyEnvironmentChanges).not.toHaveBeenCalled();
    // E desligado, grava.
    localStorage.clear();
    const c3 = ctxWith(folder([req('a', 'Login')]));
    await executeMcpTool('run_collection', { folderId: 'us' }, c3);
    expect(c3.applyEnvironmentChanges).toHaveBeenCalled();
  });
});

describe('run_collection: espera por passo marcada no Runner', () => {
  it('espera depois do passo, como a tela (e não depois do último)', async () => {
    calls.length = 0;
    statusById = {};
    extraById = {};
    localStorage.clear();
    localStorage.setItem('devflow_runner_delays', JSON.stringify({ a: 80, b: 5000 }));
    const f = { id: 'us', name: 'US', type: 'folder', item: [req('a', 'Checkout'), req('b', 'Status')] } as unknown as CollectionItem;
    const started = Date.now();
    await executeMcpTool('run_collection', { folderId: 'us' }, { ...ctx(), collections: [f] } as McpContext);
    const took = Date.now() - started;
    // Antes: sem espera nenhuma. Os 5 s do último passo não são esperados.
    expect(took).toBeGreaterThanOrEqual(75);
    expect(took).toBeLessThan(2000);
    localStorage.clear();
  });
});

describe('run_collection: passo solto na raiz de uma pasta com flows', () => {
  it('falhou com stopOnFailure: o run para, e só a limpeza da raiz roda', async () => {
    calls.length = 0;
    extraById = {};
    localStorage.clear();
    statusById = { t: 400 };
    const f = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        req('t', 'Token'),
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('o1', 'Order'), req('x1', 'Cancel 01')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('o2', 'Check')] },
        req('z', 'Report'),
      ],
    } as unknown as CollectionItem;
    const out: any = await executeMcpTool('run_collection', { folderId: 'us', stopOnFailure: true, alwaysRun: [3, 5] }, { ...ctx(), collections: [f] } as McpContext);
    // Antes: Token, Order, Cancel 01, Check, Report.
    expect(calls).toEqual(['Token', 'Report']);
    expect(out.steps.map((s: any) => s.request)).toEqual(['Token']);
    statusById = {};
  });
});

describe('run_collection isolated: o token do passo de token é gravado (só ele)', () => {
  it('grava o token pro próximo run reaproveitar, e nada mais do run', async () => {
    calls.length = 0;
    statusById = {};
    localStorage.clear();
    extraById = {
      t: () => ({ envAfter: { msal: 'tok' }, variablesSet: [{ key: 'msal', value: 'tok', phase: 'post-response' }] }),
    };
    const tokenStep = { ...req('t', 'Token'), request: { ...(req('t', 'Token') as any).request, url: '', auth: { type: 'oauth2' } } };
    const f = { id: 'us', name: 'US', type: 'folder', item: [tokenStep, req('a', 'Order')] } as unknown as CollectionItem;
    const c = { ...ctx(), collections: [f] } as McpContext;
    const out: any = await executeMcpTool('run_collection', { folderId: 'us', isolated: true }, c);
    // Antes: nada gravado (e o próximo run faria login de novo).
    expect(c.applyEnvironmentChanges).toHaveBeenCalledTimes(1);
    const [, before, after] = (c.applyEnvironmentChanges as any).mock.calls[0];
    expect(Object.keys(after)).toEqual(['msal']);
    expect(before).toEqual({});
    expect(out.savedToEnvironment).toEqual(['msal']);
    extraById = {};
  });
});

describe('run_collection cancelado pelo cliente', () => {
  const run = async (cancelAt: string, extra: Record<string, unknown> = {}) => {
    calls.length = 0;
    statusById = { b: 200 };
    localStorage.clear();
    const abort = new AbortController();
    extraById = { [cancelAt]: () => { abort.abort(); return extra; } };
    const out: any = await executeMcpTool('run_collection', { folderId: 'f', stopOnFailure: true, alwaysRun: [3, 4], retries: 0 }, { ...ctx(), signal: abort.signal } as McpContext);
    statusById = {};
    extraById = {};
    return out;
  };

  it.each([
    ['o passo cancelado conta como falha', 'b', { status: 'error', errorMessage: 'Request cancelled by user', httpStatus: undefined }, ['Search', 'Order']],
    ['o passo encerra com setNextRequest(null)', 'b', { nextRequest: null }, ['Search', 'Order']],
  ])('%s: a limpeza não roda, e o resultado diz que foi cancelado', async (_name, at, extra, expected) => {
    searchAttempts = 1;
    const out = await run(at, extra);
    expect(calls).toEqual(expected);
    expect(out.cleanup).toBeUndefined();
    expect(JSON.stringify(out)).toContain('Cancelled by the client');
  });

  it('cancelado no meio da limpeza: a próxima não sai', async () => {
    searchAttempts = 1;
    statusById = {};
    const abort = new AbortController();
    calls.length = 0;
    extraById = { c: () => { abort.abort(); return {}; } };
    await executeMcpTool('run_collection', { folderId: 'f', stopOnFailure: true, alwaysRun: [3, 4], retries: 0 }, { ...ctx(), signal: abort.signal } as McpContext);
    extraById = {};
    expect(calls).toEqual(['Search', 'Order', 'Pay']);
  });
});
