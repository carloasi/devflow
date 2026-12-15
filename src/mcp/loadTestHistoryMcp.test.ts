import { describe, expect, it, vi } from 'vitest';

// O motor manda o resultado final por evento: aqui o start_load_test já o entrega.
let onEvent: ((e: { payload: unknown }) => void) | null = null;
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, cb: (e: { payload: unknown }) => void) => {
    onEvent = cb;
    return () => {};
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'start_load_test') {
      onEvent?.({ payload: { testId: 'T1', requestsTotal: 4, requestsFailed: 0, done: true } });
      return 'T1';
    }
    return undefined;
  }),
}));
vi.mock('@/components/LoadTest/loadTestHistory', async importOriginal => ({
  // withoutEnvironmentValues real: é ela que tira os valores antes de gravar.
  ...(await importOriginal<typeof import('@/components/LoadTest/loadTestHistory')>()),
  loadLoadTestHistory: vi.fn(async () => []),
  appendLoadTestHistory: vi.fn(async () => []),
}));

import { appendLoadTestHistory } from '@/components/LoadTest/loadTestHistory';
import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

const ctx = (): McpContext =>
  ({
    workspace: 'w',
    collections: [
      {
        id: 'r', name: 'GET Quote', type: 'request', method: 'GET',
        request: { url: 'http://x/quote', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
      } as unknown as CollectionItem,
    ],
    environments: [{ id: 'e', name: 'dev', values: [{ key: 'clientSecret', value: 'SegredoDoCliente123', enabled: true }] }],
    activeEnvironmentName: 'dev', tabs: [], activeTabId: null, consoleLogs: [],
    applyEnvironmentChanges: vi.fn(async () => {}),
  }) as unknown as McpContext;

describe('run_load_test grava o run no histórico', () => {
  it('como o painel faz (antes: só o painel gravava — o list_load_tests não via os runs do MCP)', async () => {
    const out: any = await executeMcpTool('run_load_test', { itemId: 'r', vus: 2, iterationsPerVu: 2 }, ctx());
    expect(out.summary.testId).toBe('T1');
    expect(appendLoadTestHistory).toHaveBeenCalledTimes(1);
    const record = (appendLoadTestHistory as any).mock.calls[0][0];
    expect(record).toMatchObject({ itemId: 'r', itemName: 'GET Quote', mode: 'iterations', summary: { testId: 'T1' } });
    expect(record.config).toMatchObject({ vus: 2, iterationsPerVu: 2 });
    // O environment do teste (com segredos) não vai pro histórico em disco.
    expect(JSON.stringify(record)).not.toContain('SegredoDoCliente123');
    // Os nomes ficam (antes: environment vazio, e o PDF dizia "0 variables").
    expect(Object.keys(record.config.environment)).toContain('clientSecret');
  });
});
