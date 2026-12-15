import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

// A documentação (Docs da pasta e da request) vai pro GitHub no push. Só o
// set_folder_docs recusava segredo — e só por padrão (Bearer, JWT, password=…).

const PASSWORD = 'SenhaReal@2026';

function ctxOf(): McpContext {
  const request = {
    id: 'r', name: 'Login', type: 'request', method: 'POST',
    request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
  } as unknown as CollectionItem;
  return {
    workspace: 'w', collections: [{ id: 'f', name: 'Flow', type: 'folder', item: [request] } as CollectionItem],
    environments: [{ id: 'e', name: 'dev', values: [{ key: 'b2bPassword', value: PASSWORD, enabled: true }, { key: 'base', value: 'http://x', enabled: true }] } as any],
    activeEnvironmentName: 'dev', tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(async () => {}), addCollectionItem: vi.fn(async () => {}), renameCollectionItem: vi.fn(async () => {}),
    setEnvironmentVariable: vi.fn(async () => {}), applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(async () => {}), moveCollectionItem: vi.fn(async () => {}), removeCollectionItem: vi.fn(async () => {}),
  };
}

describe('segredo na documentação é recusado em toda ferramenta que grava doc', () => {
  it('padrão de segredo (JSON, Bearer, api_key, subscription key) no update_request, create_request, create_folder e passos do create_flow', async () => {
    for (const [tool, args] of [
      ['update_request', { requestId: 'r', description: 'Body: {"password": "abc12345"}' }],
      ['create_request', { folderId: 'f', name: 'N', url: 'http://x', description: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc' }],
      ['create_folder', { name: 'G', description: 'api_key=abcdef123456' }],
      ['create_flow', { name: 'Flow 2', steps: [{ copyFrom: 'r', description: 'Ocp-Apim-Subscription-Key: abc123def' }] }],
    ] as const) {
      const ctx = ctxOf();
      // Antes: aceitos (só o set_folder_docs conferia).
      await expect(executeMcpTool(tool, args as any, ctx), tool).rejects.toThrow(/looks like a real secret/);
      expect(ctx.addCollectionItem).not.toHaveBeenCalled();
      expect(ctx.updateCollectionItem).not.toHaveBeenCalled();
    }
  });

  it('o valor de uma variável secreta do environment, mesmo em texto corrido, também (dizendo qual variável usar)', async () => {
    const ctx = ctxOf();
    const err = (await executeMcpTool('set_folder_docs', { folderId: 'f', description: `Login: usuário x senha ${PASSWORD}` }, ctx).catch(e => e)) as Error;
    expect(err.message).toMatch(/\{\{b2bPassword\}\}/);
    expect(err.message).not.toContain(PASSWORD);
    await expect(executeMcpTool('update_request', { requestId: 'r', description: `senha ${PASSWORD}` }, ctxOf())).rejects.toThrow(/\{\{b2bPassword\}\}/);
  });

  it('doc normal, com {{variável}} e valores não secretos, passa', async () => {
    const out: any = await executeMcpTool('update_request', { requestId: 'r', description: 'Faz login em {{base}} com {{b2bPassword}}; base é http://x' }, ctxOf());
    expect(out.ok).toBe(true);
  });
});

describe('valor de variável secreta em qualquer campo gravado', () => {
  it('body, header, URL, script e create_request: recusado, dizendo a {{variável}} (antes: aceito)', async () => {
    for (const [tool, args] of [
      ['update_request', { requestId: 'r', body: `{"username":"x","pwd":"${PASSWORD}"}` }],
      ['update_request', { requestId: 'r', headers: [{ key: 'X-Pass', value: PASSWORD }] }],
      ['update_request', { requestId: 'r', url: `http://x/login?p=${PASSWORD}` }],
      ['set_request_script', { requestId: 'r', phase: 'preRequest', code: `pm.environment.set("pwd", "${PASSWORD}");` }],
      ['create_request', { folderId: 'f', name: 'N', url: 'http://x', body: `senha ${PASSWORD}` }],
    ] as const) {
      const ctx = ctxOf();
      const err = (await executeMcpTool(tool, args as any, ctx).catch(e => e)) as Error;
      expect(err?.message, `${tool} ${Object.keys(args).join(',')}`).toMatch(/\{\{b2bPassword\}\}/);
      expect(err.message).not.toContain(PASSWORD);
      expect(ctx.updateCollectionItem).not.toHaveBeenCalled();
      expect(ctx.setRequestScript).not.toHaveBeenCalled();
      expect(ctx.addCollectionItem).not.toHaveBeenCalled();
    }
  });

  it('validate_flow acusa o que já foi gravado assim (literal-secret, com a variável)', async () => {
    const ctx = ctxOf();
    (ctx.collections[0].item![0] as any).request.body = `{"pwd":"${PASSWORD}"}`;
    const out: any = await executeMcpTool('validate_flow', { folderId: 'f' }, ctx);
    const problem = out.steps[0].problems.find((p: any) => p.code === 'literal-secret');
    expect(problem?.message).toMatch(/\{\{b2bPassword\}\}/);
    expect(JSON.stringify(out)).not.toContain(PASSWORD);
  });
});

describe('leituras trocam o valor de variável secreta pelo nome', () => {
  function withLiteral(): McpContext {
    const ctx = ctxOf();
    const r = ctx.collections[0].item![0] as any;
    r.request.url = `http://x/login?p=${PASSWORD}`;
    r.request.body = `{"user":"x","pwd":"${PASSWORD}"}`;
    r.request.bodyType = 'raw';
    r.request.scripts.preRequest = `pm.environment.set("pwd", "${PASSWORD}");`;
    ctx.tabs = [{ id: 'r', name: 'Login', method: 'POST', urlInput: r.request.url, scripts: r.request.scripts } as any];
    ctx.activeTabId = 'r';
    return ctx;
  }

  it('get_request, list_requests, search_requests e get_active_request: {{b2bPassword}} no lugar (antes: a senha)', async () => {
    for (const [tool, args] of [['get_request', { requestId: 'r' }], ['list_requests', {}], ['search_requests', { query: 'pwd' }], ['get_active_request', {}]] as const) {
      const text = JSON.stringify(await executeMcpTool(tool, args as any, withLiteral()));
      expect(text, tool).not.toContain(PASSWORD);
      expect(text, tool).toContain('{{b2bPassword}}');
    }
  });

  it('devolver o que o get_request mostrou conserta a request (grava a variável)', async () => {
    const ctx = withLiteral();
    const got: any = await executeMcpTool('get_request', { requestId: 'r' }, ctx);
    await executeMcpTool('update_request', { requestId: 'r', url: got.request.url, body: got.request.body }, ctx);
    const saved = (ctx.updateCollectionItem as any).mock.calls[0][1].request;
    expect(saved.url).toBe('http://x/login?p={{b2bPassword}}');
    expect(saved.body).toContain('"pwd":"{{b2bPassword}}"');
  });
});

describe('valores secretos de TODOS os environments', () => {
  function otherEnv(): McpContext {
    const ctx = ctxOf();
    // A senha está no 5by5; o selecionado é o dev, que não a tem.
    ctx.environments = [{ id: 'd', name: 'dev', values: [{ key: 'base', value: 'http://x', enabled: true }] } as any, { ...(ctx.environments[0] as any), name: '5by5' }];
    const r = ctx.collections[0].item![0] as any;
    r.request.url = `http://x/login?p=${PASSWORD}`;
    return ctx;
  }

  it('lido, gravado e no validate: a senha de outro environment também é tratada (antes: só a do selecionado)', async () => {
    expect(JSON.stringify(await executeMcpTool('get_request', { requestId: 'r' }, otherEnv()))).not.toContain(PASSWORD);
    await expect(executeMcpTool('update_request', { requestId: 'r', body: `pwd ${PASSWORD}` }, otherEnv())).rejects.toThrow(/\{\{b2bPassword\}\}/);
    const out: any = await executeMcpTool('validate_flow', { folderId: 'f' }, otherEnv());
    expect(out.steps[0].problems.map((p: any) => p.code)).toContain('literal-secret');
  });
});

describe('registro de chamadas', () => {
  it('os argumentos guardados (Activity, Copy diagnostics) saem com {{nome}} no lugar do valor', async () => {
    const { loggedArgs } = await import('./useMcpServer');
    const logged = loggedArgs(ctxOf(), { requestId: 'r', body: `{"user":"x","pwd":"${PASSWORD}"}` });
    // Antes: a senha ficava no registro (o campo "pwd" não tem nome de segredo).
    expect(logged.detail).not.toContain(PASSWORD);
    expect(logged.detail).toContain('{{b2bPassword}}');
    expect(logged.args).not.toContain(PASSWORD);
  });
});

describe('mensagem de erro com o valor de outro environment', () => {
  it('sai com {{nome}} também (antes: só o environment selecionado era trocado)', async () => {
    const ctx = ctxOf();
    ctx.environments = [{ id: 'd', name: 'dev', values: [] } as any, { ...(ctx.environments[0] as any), name: '5by5' }];
    ctx.activeEnvironmentName = 'dev';
    const err = (await executeMcpTool('get_request', { requestId: `id-${PASSWORD}` }, ctx).catch(e => e)) as Error;
    expect(err.message).not.toContain(PASSWORD);
    expect(err.message).toContain('{{b2bPassword}}');
  });
});
