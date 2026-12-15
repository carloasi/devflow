import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
// Histórico guardado só para a pasta "f" e para um item já apagado.
vi.mock('@/components/LoadTest/loadTestHistory', async importOriginal => ({
  ...(await importOriginal<typeof import('@/components/LoadTest/loadTestHistory')>()),
  loadLoadTestHistory: vi.fn(async (id: string) =>
    id === 'f' || id === 'apagado'
      ? [{ id: 'run1', startedAt: '2026-12-01T10:00:00Z', mode: 'duration', config: { vus: 5, durationSecs: 15 }, summary: { rps: 10 } }]
      : id === 'rampa'
        ? [{ id: 'run2', startedAt: '2026-12-01T11:00:00Z', mode: 'ramp', config: { stages: [{ targetVus: 10, durationSecs: 30 }, { targetVus: 0, durationSecs: 10 }] }, summary: { rps: 5 } }]
        : []
  ),
}));

import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

const ctx = (): McpContext =>
  ({
    workspace: 'w',
    collections: [{ id: 'root', name: 'Testes', type: 'folder', item: [{ id: 'f', name: 'Carga Login', type: 'folder', item: [] }] } as CollectionItem],
    environments: [], tabs: [], activeTabId: null, consoleLogs: [],
  }) as unknown as McpContext;

describe('list_load_tests aceita id, caminho ou nome', () => {
  it('caminho e nome acham o histórico da pasta (antes: lista vazia, como se nunca tivesse rodado)', async () => {
    for (const itemId of ['f', 'Testes / Carga Login', 'Carga Login']) {
      const out: any = await executeMcpTool('list_load_tests', { itemId }, ctx());
      expect(out.runs.map((r: any) => r.id), itemId).toEqual(['run1']);
      expect(out.item).toBe('Carga Login');
    }
  });

  it('item apagado: usa o id como veio; nada encontrado: NOT_FOUND, não uma lista vazia', async () => {
    const gone: any = await executeMcpTool('list_load_tests', { itemId: 'apagado' }, ctx());
    expect(gone.runs).toHaveLength(1);
    await expect(executeMcpTool('list_load_tests', { itemId: 'Carga Inexistente' }, ctx())).rejects.toThrow(/not found/);
  });
});

describe("list_load_tests com rampa", () => {
  it("mostra os stages (antes: vus e duração null, sem saber qual foi a rampa)", async () => {
    const out: any = await executeMcpTool("list_load_tests", { itemId: "rampa" }, ctx());
    expect(out.runs[0]).toMatchObject({ mode: "ramp", stages: [{ targetVus: 10, durationSecs: 30 }, { targetVus: 0, durationSecs: 10 }] });
    // Runs sem rampa não ganham o campo.
    const plain: any = await executeMcpTool("list_load_tests", { itemId: "f" }, ctx());
    expect(plain.runs[0]).not.toHaveProperty("stages");
  });
});
