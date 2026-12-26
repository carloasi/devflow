import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, MCP_TOOLS, normalizeToolArgs } from './mcpTools';
import { leanTools } from './leanMode';

const req = (id: string, name: string) => ({
  id,
  name,
  type: 'request',
  method: 'GET',
  request: { url: 'http://x/' + id, urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
});
const ctx = (): any => ({
  workspace: 'W',
  collections: [
    {
      id: 'root',
      name: 'Root',
      type: 'folder',
      item: [
        { id: 'f', name: 'Flow A', type: 'folder', item: [req('r1', 'Login'), req('r2', 'Order')] },
        { id: 'g', name: 'Other', type: 'folder', item: [req('r3', 'Pay'), req('r4', 'Order')] },
      ],
    },
  ],
  environments: [{ id: 'e', name: 'dev', values: [] }],
  activeEnvironmentName: 'dev',
  tabs: [],
  activeTabId: null,
  consoleLogs: [],
});

describe('nomes de parâmetro que um modelo mais fraco escreve diferente', () => {
  it('folder_id vira folderId (antes: listava o workspace inteiro, sem aviso)', async () => {
    const out: any = await executeMcpTool('list_requests', { folder_id: 'f' }, ctx());
    expect(out.requests.map((r: any) => r.name)).toEqual(['Login', 'Order']);
    expect(out.ignoredParameters).toBeUndefined();
  });

  it('request_id, id e "folder" chegam ao parâmetro certo', async () => {
    expect(((await executeMcpTool('get_request', { request_id: 'r1' }, ctx())) as any).name).toBe('Login');
    expect(((await executeMcpTool('get_request', { id: 'r1' }, ctx())) as any).name).toBe('Login');
    expect(normalizeToolArgs('validate_flow', { folder: 'Flow A' })).toEqual({ folderId: 'Flow A' });
  });

  it('id obrigatório faltando diz qual (antes: Request "undefined" not found)', async () => {
    await expect(executeMcpTool('get_request', {}, ctx())).rejects.toThrow(/requestId is required.*Example: \{"requestId": "<id>"\}/);
  });

  it('parâmetro desconhecido aparece como ignorado, com os válidos', async () => {
    const out: any = await executeMcpTool('list_folders', { searh: 'Flow' }, ctx());
    expect(out.ignoredParameters).toEqual(['searh']);
    expect(out.ignoredNote).toMatch(/Valid: search/);
  });
});

describe('request pelo nome só', () => {
  it('sem caminho e sem diferenciar maiúsculas (antes: "login" dava not found)', async () => {
    expect(((await executeMcpTool('get_request', { requestId: 'login' }, ctx())) as any).id).toBe('r1');
  });

  it('nome repetido: diz os caminhos em vez de escolher um', async () => {
    await expect(executeMcpTool('get_request', { requestId: 'order' }, ctx())).rejects.toThrow(/"order" matches 2 requests: "Root \/ Flow A \/ Order" \(r2\), "Root \/ Other \/ Order" \(r4\)/);
  });

  it('nome de pasta continua sendo a pasta no run_load_test/list_load_tests (itemId)', async () => {
    const out: any = await executeMcpTool('list_load_tests', { itemId: 'Flow A' }, ctx()).catch(e => ({ error: String(e.message) }));
    // Sem histórico: a pasta foi achada (o erro seria "not found").
    expect(JSON.stringify(out)).not.toMatch(/not found/);
  });
});

describe('textos das ferramentas', () => {
  it('o exemplo de OAuth2 usa as chaves que o app lê (antes: tokenUrl, ignorada)', () => {
    const auth: any = (MCP_TOOLS.find(t => t.name === 'create_request')!.inputSchema as any).properties.auth;
    const text = auth.properties.oauth2.description as string;
    for (const key of ['authUrl', 'accessTokenUrl', 'clientId', 'clientSecret', 'callbackUrl', 'accessToken']) expect(text).toContain(key);
    expect(text).not.toMatch(/tokenUrl"/);
  });

  it('teto de tamanho da lista completa e da enxuta (com as ferramentas que a skill usa)', () => {
    const size = (list: typeof MCP_TOOLS) => JSON.stringify(list.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))).length;
    expect(size(MCP_TOOLS)).toBeLessThan(45_500);
    expect(size(leanTools(MCP_TOOLS))).toBeLessThan(26_000);
  });
});
