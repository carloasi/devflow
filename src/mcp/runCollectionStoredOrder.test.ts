// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

// O run do run_collection guardado na ordem da pasta: reaberto na tela, o
// "Run from here" segue essa ordem.

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    get = async (k: string) => data.get(k);
    set = async (k: string, v: unknown) => { data.set(k, v); };
    delete = async (k: string) => data.delete(k);
    keys = async () => [...data.keys()];
  },
}));
vi.mock('@/components/CollectionRunner/runCollectionRequest', async original => ({
  ...(await original<object>()),
  runCollectionRequest: vi.fn(async (item: { id: string; name: string }, env: Record<string, string>) => ({
    itemId: item.id, status: 'success', httpStatus: item.name === 'Pay' ? 500 : 200, responseTime: 1, tests: [], logs: [], variablesSet: [], envAfter: env,
  })),
}));

import { executeMcpTool, type McpContext } from './mcpTools';
import { loadLastRun } from '@/components/CollectionRunner/runHistory';

const req = (id: string, name: string) => ({
  id, name, type: 'request', method: 'POST',
  request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
});
const ctx = (signal?: AbortSignal) =>
  ({
    workspace: 'w',
    collections: [{ id: 'f', name: 'Flow', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay'), req('c', 'Ticket'), req('d', 'Cancel')] }],
    environments: [{ id: 'dev', name: 'DEV', values: [] }],
    activeEnvironmentName: 'DEV', tabs: [], activeTabId: null, consoleLogs: [], applyEnvironmentChanges: async () => {}, signal,
  }) as unknown as McpContext;

describe('run_collection: o run guardado', () => {
  it('parado numa falha: a limpeza fica no lugar dela, depois do passo que não rodou', async () => {
    await executeMcpTool('run_collection', { folderId: 'f', stopOnFailure: true, alwaysRun: ['Cancel'] }, ctx());
    const run = await loadLastRun('f');
    expect(run!.entries.map(e => `${e.name}:${e.outcome ? 'ran' : 'pending'}`)).toEqual(['Order:ran', 'Pay:ran', 'Ticket:pending', 'Cancel:ran']);
  });

  it('setNextRequest com nome errado: o passo falha, e a limpeza roda', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    (runCollectionRequest as any).mockImplementationOnce(async (item: { id: string }, env: Record<string, string>) => ({
      itemId: item.id, status: 'success', httpStatus: 200, responseTime: 1, tests: [], logs: [], variablesSet: [], envAfter: env, nextRequest: 'Nome errado',
    }));
    const out: any = await executeMcpTool('run_collection', { folderId: 'f', alwaysRun: ['Cancel'] }, ctx());
    expect(out.stopped).toContain('no step with that exact name');
    const run = await loadLastRun('f');
    expect(run!.entries.map(e => `${e.name}:${e.outcome ? 'ran' : 'pending'}`)).toEqual(['Order:ran', 'Pay:pending', 'Ticket:pending', 'Cancel:ran']);
    const why: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctx());
    expect(why).toMatchObject({ failed: true, step: { name: 'Order' } });
    expect(why.scriptError).toContain('Nome errado');
  });

  it('setNextRequest que volta (polling): guarda na ordem em que rodou', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    let polls = 0;
    (runCollectionRequest as any).mockImplementation(async (item: { id: string; name: string }, env: Record<string, string>) => ({
      itemId: item.id, status: 'success', httpStatus: 200, responseTime: 1, tests: [], logs: [], variablesSet: [], envAfter: env,
      ...(item.name === 'Pay' && polls++ < 1 ? { nextRequest: 'Order' } : {}),
    }));
    await executeMcpTool('run_collection', { folderId: 'f' }, ctx());
    const run = await loadLastRun('f');
    expect(run!.entries.map(e => `${e.name}:${e.outcome ? 'ran' : 'pending'}`)).toEqual([
      'Order:ran', 'Pay:ran', 'Order:ran', 'Pay:ran', 'Ticket:ran', 'Cancel:ran',
    ]);
  });

  it('cancelado durante a espera de um passo: para na hora', async () => {
    localStorage.setItem('devflow_runner_delays', JSON.stringify({ a: 60_000 }));
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 50);
    const started = Date.now();
    const out = (await executeMcpTool('run_collection', { folderId: 'f' }, ctx(abort.signal))) as { stopped?: string };
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(JSON.stringify(out)).toContain('Cancelled by the client');
  });
});
