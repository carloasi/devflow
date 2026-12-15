// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

// O agente costuma ter o caminho ("Flow 09 / Order v1", do folderPath do
// list_requests), não o id: essas ferramentas respondiam "not found" e ele
// gastava uma chamada (ou entrava em laço) só pra achar o id.

const req = (id: string, name: string, method = 'POST') =>
  ({
    id, name, type: 'request', method,
    request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
  }) as unknown as CollectionItem;

function ctxOf(): McpContext {
  return {
    workspace: 'w',
    collections: [
      { id: 'root', name: 'Flows', type: 'folder', item: [
        { id: 'f9', name: 'Flow 09', type: 'folder', item: [req('o', 'Order v1'), req('t1', 'Token v1', 'POST'), req('t2', 'Token v1', 'GET')] },
        { id: 'f10', name: 'Flow 10', type: 'folder', item: [] },
      ] } as CollectionItem,
    ],
    environments: [], tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(async () => {}), addCollectionItem: vi.fn(async () => {}), renameCollectionItem: vi.fn(async () => {}),
    setEnvironmentVariable: vi.fn(async () => {}), applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(async () => {}), moveCollectionItem: vi.fn(async () => {}), removeCollectionItem: vi.fn(async () => {}),
  };
}

describe('requestId/itemId aceitam o caminho', () => {
  it('get_request, update_request, set_request_script, duplicate_request pelo caminho da request', async () => {
    expect(((await executeMcpTool('get_request', { requestId: 'Flows / Flow 09 / Order v1' }, ctxOf())) as any).id).toBe('o');
    const ctx = ctxOf();
    await executeMcpTool('update_request', { requestId: 'Flow 09 / Order v1', url: 'http://y' }, ctx);
    expect((ctx.updateCollectionItem as any).mock.calls[0][0]).toBe('o');
    const ctx2 = ctxOf();
    await executeMcpTool('set_request_script', { requestId: 'Flow 09 / Order v1', phase: 'postResponse', code: '' }, ctx2);
    expect((ctx2.setRequestScript as any).mock.calls[0][0]).toBe('o');
    expect(((await executeMcpTool('duplicate_request', { requestId: 'Flow 09 / Order v1' }, ctxOf())) as any).copiedFrom.id).toBe('o');
  });

  it('itemId: request ou pasta pelo caminho (rename, move, delete com confirmName)', async () => {
    const ctx = ctxOf();
    await executeMcpTool('rename_item', { itemId: 'Flow 09 / Order v1', name: 'Order v1 (novo)' }, ctx);
    expect((ctx.renameCollectionItem as any).mock.calls[0][0]).toBe('o');
    const ctx2 = ctxOf();
    await executeMcpTool('move_item', { itemId: 'Flows / Flow 10', targetFolderId: 'f9' }, ctx2);
    expect((ctx2.moveCollectionItem as any).mock.calls[0][0]).toBe('f10');
    const ctx3 = ctxOf();
    await executeMcpTool('delete_item', { itemId: 'Flow 09 / Order v1', confirmName: 'Order v1' }, ctx3);
    expect((ctx3.removeCollectionItem as any).mock.calls[0][0]).toBe('o');
  });

  it('caminho que bate com duas requests é AMBIGUOUS (lista os ids); id continua valendo', async () => {
    await expect(executeMcpTool('get_request', { requestId: 'Flow 09 / Token v1' }, ctxOf())).rejects.toThrow(/t1.*t2|t2.*t1/);
    expect(((await executeMcpTool('get_request', { requestId: 't2' }, ctxOf())) as any).method).toBe('GET');
    await expect(executeMcpTool('get_request', { requestId: 'Flow 09 / Nao existe' }, ctxOf())).rejects.toThrow(/not found|No request/i);
  });
});

describe('nome de pasta ambíguo no get_last_run', () => {
  it('é recusado como AMBIGUOUS (a regra tinha perdido a barra do \d e o nome passava como id)', async () => {
    const ctx = ctxOf();
    (ctx.collections[0].item as CollectionItem[]).push({ id: 'f9b', name: 'Flow 09', type: 'folder', item: [] } as CollectionItem);
    await expect(executeMcpTool('get_last_run', { folderId: 'Flow 09' }, ctx)).rejects.toThrow(/matches 2 folders/);
  });
});
