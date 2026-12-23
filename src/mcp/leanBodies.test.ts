import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const BIG = 'x'.repeat(30_000);

// Último run guardado: o passo 1 falhou com um corpo grande.
vi.mock('@/components/CollectionRunner/runHistory', () => ({
  loadLastRun: vi.fn(async () => ({
    collectionId: 'f',
    collectionName: 'Flow',
    finishedAt: '2026-12-03T10:00:00Z',
    entries: [
      { id: 'e1', itemId: 'a', iteration: 1, name: 'Order', state: 'success', outcome: { status: 'success', httpStatus: 500, responseTime: 5, tests: [], logs: [], variablesSet: [], fullResponseBody: BIG, responseBodySnippet: BIG.slice(0, 2000) } },
    ],
  })),
  loadLatestRun: vi.fn(async () => null),
  saveLastRun: vi.fn(async () => {}),
}));

vi.mock('@/components/CollectionRunner/runCollectionRequest', async original => {
  const real: any = await original();
  return {
    ...real,
    runCollectionRequest: vi.fn(async (item: any, env: Record<string, string>) => ({
      itemId: item.id, status: 'success', httpStatus: 200, responseTime: 1, tests: [], envAfter: env, logs: [], variablesSet: [], fullResponseBody: BIG,
    })),
  };
});

import { executeMcpTool } from './mcpTools';
import { getPrompt } from './mcpPrompts';

const req = (id: string, name: string) =>
  ({ id, name, type: 'request', method: 'GET', request: { url: 'http://x/' + id, urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } } }) as any;
const ctx = (lean: boolean): any => ({
  mcp: { appVersion: 't', port: 1, token: 'current', previousTokenAcceptedUntil: null, otherInstancePort: null, sessions: 1, recentErrors: [], lean },
  workspace: 'w',
  collections: [{ id: 'f', name: 'Flow', type: 'folder', item: [req('a', 'Order')] }],
  environments: [{ id: 'e', name: 'dev', values: [] }],
  activeEnvironmentName: 'dev',
  tabs: [],
  activeTabId: null,
  consoleLogs: [],
  applyEnvironmentChanges: vi.fn(async () => {}),
});

const bodyLength = (out: any) => String(out.body ?? out.responseBody ?? '').length;

describe('corpos menores no modo enxuto', () => {
  it('run_request: 4.000 no enxuto (antes: até 100 mil também ali), o de sempre no Claude Code', async () => {
    const lean: any = await executeMcpTool('run_request', { requestId: 'a' }, ctx(true));
    expect(bodyLength(lean)).toBeLessThanOrEqual(4_000);
    const full: any = await executeMcpTool('run_request', { requestId: 'a', confirmRerun: true }, ctx(false));
    expect(bodyLength(full)).toBe(BIG.length);
  });

  it('explain_failure: 4.000 no enxuto, 20 mil no Claude Code, e maxBodyChars pra pedir outro', async () => {
    expect(bodyLength(await executeMcpTool('explain_failure', { folderId: 'f' }, ctx(true)))).toBe(4_000);
    expect(bodyLength(await executeMcpTool('explain_failure', { folderId: 'f' }, ctx(false)))).toBe(20_000);
    expect(bodyLength(await executeMcpTool('explain_failure', { folderId: 'f', maxBodyChars: 25_000 }, ctx(true)))).toBe(25_000);
  });
});

describe('prompt de diagnóstico', () => {
  it('fala com os dois clientes (antes: só "/mcp reconnect", do Claude Code)', () => {
    const text = JSON.stringify(getPrompt('conferir_conexao', {}));
    expect(text).toMatch(/Azul EngAI: restart it/);
  });
});
