import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool } from './mcpTools';
import { restoreMaskedText } from './treeEdit';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJsZWFrIn0.c2lnbmF0dXJlLWxlYWs';
const BODY = '{"clientSecret":"body-secret-445566","user":"ana"}';
const SCRIPT = `pm.request.headers.upsert({key: "Authorization", value: "Bearer ${JWT}"});`;

function ctx() {
  const state: any = { updated: null, script: null };
  const c: any = {
    workspace: 'w',
    collections: [
      {
        id: 'f',
        name: 'F',
        type: 'folder',
        item: [
          {
            id: 'r1',
            name: 'Login',
            type: 'request',
            method: 'POST',
            request: {
              url: 'http://x/login?api_key=query-secret-1234',
              urlexport: { host: [], path: [], raw: 'http://x/login?api_key=query-secret-1234' },
              headers: [],
              body: BODY,
              bodyType: 'raw',
              scripts: { preRequest: SCRIPT, postResponse: '' },
            },
          },
        ],
      },
    ],
    environments: [{ id: 'e', name: 'dev', values: [] }],
    activeEnvironmentName: 'dev',
    tabs: [],
    activeTabId: null,
    consoleLogs: [],
    updateCollectionItem: vi.fn(async (_id: unknown, item: unknown) => void (state.updated = item)),
    setRequestScript: vi.fn(async (_id: string, phase: string, code: string) => void (state.script = { phase, code })),
  };
  return { c, state };
}

describe('get_request sem segredo escrito no body, na URL e nos scripts', () => {
  it('mascara (antes: clientSecret, api_key e o JWT do script saíam inteiros)', async () => {
    const out: any = await executeMcpTool('get_request', { requestId: 'r1' }, ctx().c);
    const text = JSON.stringify(out);
    for (const secret of ['body-secret-445566', 'query-secret-1234', JWT]) expect(text, secret).not.toContain(secret);
    expect(JSON.parse(out.request.body)).toEqual({ clientSecret: '•••', user: 'ana' });
  });
});

describe('o mascarado devolvido volta pro valor real', () => {
  it('update_request mudando outro campo do body mantém o segredo (não grava "•••")', async () => {
    const { c, state } = ctx();
    await executeMcpTool('update_request', { requestId: 'r1', body: '{"clientSecret":"•••","user":"bia"}' }, c);
    expect(JSON.parse(state.updated.request.body)).toEqual({ clientSecret: 'body-secret-445566', user: 'bia' });
  });

  it('script devolvido sem mudança fica como estava; "•••" que não dá pra restaurar é recusado', async () => {
    const { c, state } = ctx();
    const masked: any = await executeMcpTool('get_request', { requestId: 'r1' }, c);
    await executeMcpTool('set_request_script', { requestId: 'r1', phase: 'preRequest', code: masked.request.scripts.preRequest }, c);
    expect(state.script.code).toBe(SCRIPT);
    await expect(
      executeMcpTool('set_request_script', { requestId: 'r1', phase: 'preRequest', code: 'pm.environment.set("x", "•••"); // novo' }, c)
    ).rejects.toThrow(/contains "•••"/);
  });

  it('restoreMaskedText: campo JSON, texto igual e o que não tem como restaurar', () => {
    expect(restoreMaskedText('{"password": "•••", "a": 1}', '{"password": "real-pwd", "a": 0}')).toBe('{"password": "real-pwd", "a": 1}');
    expect(restoreMaskedText('sem máscara', 'qualquer')).toBe('sem máscara');
    expect(restoreMaskedText('{"novo": "•••"}', '{"outro": "x"}')).toBe('{"novo": "•••"}');
  });
});
