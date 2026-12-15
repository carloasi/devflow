import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool } from './mcpTools';
import { keyValueListArg, pathParamsArg } from './treeEdit';

const KEY = [{ key: 'Ocp-Apim-Subscription-Key', value: '{{apiKey}}' }];

const req = (id: string) =>
  ({
    id,
    name: 'Login',
    type: 'request',
    method: 'GET',
    request: { url: 'http://x/:id', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
  }) as any;

function ctx() {
  const state: any = { added: null, updated: null, script: null };
  const c: any = {
    workspace: 'W',
    collections: [{ id: 'f', name: 'Flow A', type: 'folder', item: [req('r1')] }],
    environments: [],
    tabs: [],
    activeTabId: null,
    consoleLogs: [],
    addCollectionItem: vi.fn(async (_p: unknown, item: unknown) => void (state.added = item)),
    updateCollectionItem: vi.fn(async (_id: unknown, item: unknown) => void (state.updated = item)),
    setRequestScript: vi.fn(async (_id: string, phase: string) => void (state.script = phase)),
  };
  return { c, state };
}

describe('headers e path params em qualquer formato comum', () => {
  it('create_request guarda headers mandados como texto JSON ou objeto (antes: descartados em silêncio)', async () => {
    for (const headers of [JSON.stringify(KEY), { 'Ocp-Apim-Subscription-Key': '{{apiKey}}' }, KEY]) {
      const { c, state } = ctx();
      await executeMcpTool('create_request', { folderId: 'f', name: 'N', url: 'http://x/y', headers }, c);
      expect(state.added.request.headers.map((h: any) => [h.key, h.value])).toEqual([['Ocp-Apim-Subscription-Key', '{{apiKey}}']]);
    }
  });

  it('update_request aceita os mesmos formatos (antes: "patch.headers.filter is not a function")', async () => {
    for (const headers of [JSON.stringify(KEY), { 'Ocp-Apim-Subscription-Key': '{{apiKey}}' }]) {
      const { c, state } = ctx();
      await executeMcpTool('update_request', { requestId: 'r1', headers }, c);
      expect(state.updated.request.headers.map((h: any) => h.key)).toEqual(['Ocp-Apim-Subscription-Key']);
    }
  });

  it('pathParams em texto vira objeto (antes: um parâmetro por caractere)', async () => {
    const { c, state } = ctx();
    await executeMcpTool('update_request', { requestId: 'r1', pathParams: '{"id":"{{bookingId}}"}' }, c);
    expect(state.updated.request.urlexport.variable.map((v: any) => [v.key, v.value])).toEqual([['id', '{{bookingId}}']]);
  });

  it('formato que não dá pra entender é recusado dizendo o que mandar', () => {
    expect(() => keyValueListArg('Content-Type: json', 'headers')).toThrow(/headers must be a list like \[\{"key"/);
    expect(() => keyValueListArg(42, 'headers')).toThrow(/headers must be a list/);
    expect(pathParamsArg([{ key: 'id', value: '1' }])).toEqual({ id: '1' });
    expect(keyValueListArg('', 'headers')).toEqual([]);
  });
});

describe('phase do set_request_script', () => {
  it('aceita as grafias comuns (antes: "PostResponse" era recusado)', async () => {
    for (const [phase, want] of [['PostResponse', 'postResponse'], ['post-response', 'postResponse'], ['post_response', 'postResponse'], ['pre', 'preRequest'], ['Pre-Request', 'preRequest']]) {
      const { c, state } = ctx();
      await executeMcpTool('set_request_script', { requestId: 'r1', phase, code: 'pm.environment.set("a", "1");' }, c);
      expect(state.script, phase).toBe(want);
    }
    const { c } = ctx();
    await expect(executeMcpTool('set_request_script', { requestId: 'r1', phase: 'during', code: '1;' }, c)).rejects.toThrow(/Invalid phase "during"/);
  });
});
