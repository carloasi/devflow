import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@/components/CollectionRunner/runHistory', () => ({
  loadLastRun: vi.fn(async () => null),
  loadAllLastRuns: vi.fn(async () => []),
  saveLastRun: vi.fn(async () => {}),
}));

// Cada passo responde 200 e o script faz 30 console.log de 5 mil caracteres.
const BIG_LOG = 'y'.repeat(5_000);
vi.mock('@/components/CollectionRunner/runCollectionRequest', async original => {
  const real: any = await original();
  return {
    ...real,
    runCollectionRequest: vi.fn(async (item: any, env: Record<string, string>) => ({
      itemId: item.id,
      status: 'success',
      httpStatus: 200,
      responseTime: 1,
      tests: [],
      envAfter: env,
      logs: Array.from({ length: 30 }, (_, i) => ({ level: 'log', message: i === 29 ? 'last' : BIG_LOG })),
      variablesSet: [],
      responseBodySnippet: '{"ok":true}',
    })),
  };
});

import { executeMcpTool } from './mcpTools';

const req = (id: string) =>
  ({ id, name: id, type: 'request', method: 'GET', request: { url: 'http://x/' + id, urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } } }) as any;
const ctx = (lean: boolean, steps: number): any => ({
  mcp: { appVersion: 't', port: 1, token: 'current', previousTokenAcceptedUntil: null, otherInstancePort: null, sessions: 1, recentErrors: [], lean },
  workspace: 'w',
  collections: [{ id: 'f', name: 'Flow', type: 'folder', item: Array.from({ length: steps }, (_, i) => req(`s${i + 1}`)) }],
  environments: [{ id: 'e', name: 'dev', values: [] }],
  activeEnvironmentName: 'dev',
  tabs: [],
  activeTabId: null,
  consoleLogs: [],
  applyEnvironmentChanges: vi.fn(async () => {}),
});

describe('tamanho do run_collection', () => {
  it('logs por passo: os 20 últimos, cada um até 1.000 caracteres, com nota (antes: 30 × 5 mil)', async () => {
    const out: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctx(false, 1));
    const step = out.steps[0];
    expect(step.logs).toHaveLength(20);
    expect(step.logs[19].message).toBe('last');
    expect(step.logs.every((l: any) => l.message.length <= 1_001)).toBe(true);
    expect(step.logsNote).toMatch(/10 earlier log\(s\) left out.*19 cut at 1000 characters/);
  });

  it('modo enxuto resume a partir de 4 passos; o Claude Code segue com 10', async () => {
    const lean: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctx(true, 4));
    expect(lean.detailNote).toMatch(/more than 3 steps/);
    expect(lean.steps[0].logs).toBeUndefined();
    const claude: any = await executeMcpTool('run_collection', { folderId: 'f', confirmRerun: true }, ctx(false, 4));
    expect(claude.detailNote).toBeUndefined();
    expect(claude.steps[0].logs).toHaveLength(20);
  });
});
