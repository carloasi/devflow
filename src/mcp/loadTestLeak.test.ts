import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJsZWFrIn0.c2lnbmF0dXJlLWxlYWs';
// Registro gravado antes do mascaramento: o token cru nas amostras.
vi.mock('@/components/LoadTest/loadTestHistory', async original => ({
  ...(await original<typeof import('@/components/LoadTest/loadTestHistory')>()),
  loadLoadTestHistory: vi.fn(async () => [
    {
      id: 'run1', startedAt: '2026-12-03T10:00:00Z', mode: 'duration', config: { vus: 2, durationSecs: 5 },
      summary: {
        testId: 'T', requestsTotal: 5, scriptErrors: 1, statusCodes: {}, thresholdResults: [],
        scriptErrorSamples: [{ step: 'Login', phase: 'post-response', message: `Error: token Bearer ${JWT} rejected`, count: 1 }],
        checkFailureSamples: [{ step: 'Login', name: 'token ok', message: `expected '${JWT}' to equal 'x'`, count: 3 }],
      },
    },
  ]),
}));

import { executeMcpTool } from './mcpTools';

describe('list_load_tests sem segredo nas amostras', () => {
  it('o token numa mensagem não sai pro agente (antes: saía inteiro)', async () => {
    const ctx: any = { workspace: 'w', collections: [{ id: 'f', name: 'Flow', type: 'folder', item: [] }], environments: [{ id: 'e', name: 'dev', values: [] }], activeEnvironmentName: 'dev', tabs: [], activeTabId: null, consoleLogs: [] };
    const out: any = await executeMcpTool('list_load_tests', { itemId: 'f' }, ctx);
    expect(JSON.stringify(out)).not.toContain(JWT);
    expect(out.runs[0].summary.checkFailureSamples[0].message).toMatch(/expected '.*' to equal 'x'/);
  });
});
