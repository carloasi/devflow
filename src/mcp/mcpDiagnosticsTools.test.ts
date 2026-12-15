import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { callLogReducer, classifyError, EMPTY_CALL_LOG, summarizeArgs, averageMs } from './mcpCallLog';
import { buildDiagnostics } from './mcpDiagnostics';
import { EMPTY_CONNECTIONS, mcpConnectionsReducer } from './mcpConnections';
import { executeMcpTool, McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

describe('registro de chamadas', () => {
  it('início, fim, timeout, recusa e contadores por ferramenta', () => {
    let log = callLogReducer(EMPTY_CALL_LOG, { type: 'start', entry: { callId: '7', at: 1000, sessionKey: 's', client: 'Claude Code', tool: 'create_flow', args: '' } });
    log = callLogReducer(log, { type: 'end', callId: '7', at: 1300, ok: false, error: 'Request "x" not found.', code: 'NOT_FOUND' });
    log = callLogReducer(log, { type: 'start', entry: { callId: '8', at: 2000, sessionKey: 's', client: 'Claude Code', tool: 'create_flow', args: '' } });
    log = callLogReducer(log, { type: 'end', callId: '8', at: 2100, ok: true });
    log = callLogReducer(log, { type: 'start', entry: { callId: '9', at: 3000, sessionKey: 's', client: 'Claude Code', tool: 'run_collection', args: '' } });
    log = callLogReducer(log, { type: 'timeout', callId: '9', at: 123000 });
    log = callLogReducer(log, { type: 'rejected', at: 124000, client: 'claude-code/2.1', reason: 'rotated' });

    expect(log.entries.map(e => [e.callId, e.outcome])).toEqual([
      ['r124000', 'rejected'],
      ['9', 'timeout'],
      ['8', 'ok'],
      ['7', 'error'],
    ]);
    expect(log.entries[3]).toMatchObject({ ms: 300, code: 'NOT_FOUND' });
    expect(log.stats.create_flow).toEqual({ calls: 2, errors: 1, totalMs: 400, maxMs: 300 });
    expect(averageMs(log.stats.create_flow)).toBe(200);
    expect(log.stats.run_collection.errors).toBe(1);
  });

  it('resumo dos argumentos nunca mostra segredo nem o body inteiro', () => {
    const text = summarizeArgs({
      requestId: 'abc',
      auth: { type: 'bearer', token: 'segredo' },
      token: 'segredo',
      body: '{"a":1}',
      headers: [{ key: 'Authorization', value: 'Bearer x' }],
      url: '{{base}}/x',
    });
    expect(text).not.toContain('segredo');
    expect(text).toContain('token: •••');
    expect(text).toContain('body: <7 chars>');
    expect(text).toContain('headers: [1]');
    expect(text).toContain('auth: {type, token}');
  });

  it('código de cada erro', () => {
    expect(classifyError('Request "x" not found.').code).toBe('NOT_FOUND');
    expect(classifyError('"AirSearch" matches 2 requests: …').code).toBe('AMBIGUOUS');
    expect(classifyError('This recipe is for the workspace "B2B", but "Grupos" is open').code).toBe('WRONG_WORKSPACE');
    expect(classifyError('Invalid method "GETT".').code).toBe('VALIDATION');
    expect(classifyError('"Pasta" is a folder, not a request').code).toBe('VALIDATION');
    expect(classifyError('The DevFlow window stopped answering').code).toBe('TIMEOUT');
    expect(classifyError('algo inesperado').code).toBe('RUNTIME');
  });
});

describe('Copy diagnostics', () => {
  it('traz versão, registro, sessões, recusas, erros e contadores — sem token', () => {
    let connections = mcpConnectionsReducer(EMPTY_CONNECTIONS, { type: 'request', meta: { sessionId: 's', oldToken: true }, method: 'initialize', clientInfo: { name: 'claude-code' }, at: 1000 });
    connections = mcpConnectionsReducer(connections, { type: 'rejected', reason: 'wrong', userAgent: 'codex', at: 2000 });
    let callLog = callLogReducer(EMPTY_CALL_LOG, { type: 'start', entry: { callId: '7', at: 1000, sessionKey: 's', client: 'Claude Code', tool: 'update_request', args: summarizeArgs({ requestId: 'r', token: 'segredo' }) } });
    callLog = callLogReducer(callLog, { type: 'end', callId: '7', at: 1100, ok: false, error: 'Request "r" not found.', code: 'NOT_FOUND', hint: 'Look the item up first.' });
    const text = buildDiagnostics({
      now: 5000,
      appVersion: '1.5.2',
      enabled: true,
      port: 37650,
      otherInstancePort: null,
      previousTokenUntil: null,
      registration: { userUrl: 'http://127.0.0.1:37650/mcp', local: [{ folder: 'C:/x', url: 'http://127.0.0.1:54880/mcp' }], project: [] },
      connections,
      callLog,
      serverLog: '2026-11-23 10:00:00Z 401 wrong token (client: codex)',
    });
    expect(text).toContain('app version: 1.5.2');
    expect(text).toContain('user scope: http://127.0.0.1:37650/mcp');
    expect(text).toContain('local entry (overrides user scope there): C:/x → http://127.0.0.1:54880/mcp');
    expect(text).toContain('ON PREVIOUS TOKEN');
    expect(text).toContain('wrong token (codex)');
    expect(text).toContain('#7');
    expect(text).toContain('[NOT_FOUND]');
    // A dica que o agente recebeu, pra ver se fazia sentido.
    expect(text).toContain('  hint: Look the item up first.');
    expect(text).toContain('update_request: 1 calls, 1 errors (100%)');
    expect(text).toContain('401 wrong token');
    expect(text).not.toContain('segredo');
  });
});

describe('get_mcp_status', () => {
  const ctx = (extra: Partial<McpContext> = {}): McpContext => ({
    workspace: 'Barramento B2B - Dev',
    collections: [{ id: 'f', name: 'F', type: 'folder', item: [{ id: 'r', name: 'R', type: 'request', request: { url: '/x' } }] } as unknown as CollectionItem],
    environments: [{ id: 'e', name: '5by5', values: [{ key: 'a', value: 'segredo', enabled: true }] } as any],
    activeEnvironmentName: '5by5',
    tabs: [],
    activeTabId: null,
    consoleLogs: [],
    setRequestScript: async () => {},
    addCollectionItem: async () => {},
    renameCollectionItem: async () => {},
    setEnvironmentVariable: async () => {},
    applyEnvironmentChanges: async () => {},
    updateCollectionItem: async () => {},
    moveCollectionItem: async () => {},
    removeCollectionItem: async () => {},
    ...extra,
  });

  it('diz workspace, environment, árvore, versão e o token desta sessão, sem valores', async () => {
    const out: any = await executeMcpTool(
      'get_mcp_status',
      {},
      ctx({
        mcp: {
          appVersion: '1.5.2',
          port: 37650,
          token: 'previous',
          previousTokenAcceptedUntil: Date.UTC(2026, 10, 24),
          otherInstancePort: null,
          sessions: 2,
          recentErrors: [{ callId: '7', tool: 'update_request', code: 'NOT_FOUND', error: 'x' }],
        },
      })
    );
    expect(out).toMatchObject({
      app: { version: '1.5.2' },
      workspace: 'Barramento B2B - Dev',
      environment: { name: '5by5', variables: 1 },
      tree: { collections: 1, requests: 1 },
      mcp: { port: 37650, thisSessionToken: 'previous', openSessions: 2 },
    });
    expect(out.recipes.length).toBeGreaterThan(0);
    expect(out.advice[0]).toMatch(/PREVIOUS token/);
    expect(JSON.stringify(out)).not.toContain('segredo');
  });

  const runtime = (statusCallsInARow = 0) => ({
    appVersion: '1.5.2', port: 37650, token: 'current' as const, previousTokenAcceptedUntil: null,
    otherInstancePort: null, sessions: 1, recentErrors: [], statusCallsInARow,
  });

  it('tudo certo: o primeiro campo diz pra seguir com a tarefa, sem chamar de novo', async () => {
    const out: any = await executeMcpTool('get_mcp_status', {}, ctx({ mcp: runtime() }));
    expect(Object.keys(out)[0]).toBe('next');
    expect(out.next).toMatch(/Do not call get_mcp_status again/);
    expect(out.next).toMatch(/get_flow_recipe/);
    expect(out.repeated).toBeUndefined();
  });

  it('chamado de novo em seguida: avisa que é repetição e manda chamar a ferramenta do plano', async () => {
    // Um modelo mais fraco chamou só esta ferramenta até o Azul EngAI parar o run.
    const out: any = await executeMcpTool('get_mcp_status', {}, ctx({ mcp: runtime(3) }));
    expect(Object.keys(out)[0]).toBe('repeated');
    expect(out.repeated).toMatch(/already called get_mcp_status 3 time/);
    expect(out.repeated).toMatch(/STOP calling it/);
  });
});
