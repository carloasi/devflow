// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  callLogReducer,
  callsInARow,
  detailArgs,
  EMPTY_CALL_LOG,
  formatCall,
  INTERRUPTED_ERROR,
  loadCallLog,
  saveCallLog,
  scrubText,
  summarizeArgs,
  summarizeResult,
  type McpCallEntry,
} from './mcpCallLog';

// O registro agora vai pro disco (localStorage) e mostra os argumentos
// completos: tudo aqui é sobre NUNCA gravar segredo e não perder o histórico.

describe('limpeza de segredos', () => {
  it('tira Bearer, JWT, segredo em query string e em JSON — e deixa {{variável}}', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456';
    expect(scrubText('Authorization: Bearer abcdefghijklmnop')).toBe('Authorization: Bearer •••');
    expect(scrubText(`token ${jwt} fim`)).toBe('token ••• fim');
    // Corpo cortado no meio do token: sem a aspa do fim também some.
    expect(scrubText('{"a":1,"access_token":"abc123')).toBe('{"a":1,"access_token":"•••');
    expect(scrubText('{"token":"abc","b":"c"}')).toBe('{"token":"•••","b":"c"}');
    expect(scrubText('https://x/api?api_key=SEGREDO123&page=2')).toBe('https://x/api?api_key=•••&page=2');
    expect(scrubText('{"user":"ana","password":"s3nh4!"}')).toBe('{"user":"ana","password":"•••"}');
    expect(scrubText('Bearer {{accessToken}}')).toBe('Bearer {{accessToken}}');
  });

  it('argumentos completos: campo secreto vira •••, header de credencial também, body longo é cortado', () => {
    const detail = detailArgs({
      requestId: 'r1',
      token: 'abc-segredo',
      auth: { type: 'bearer', token: '{{tok}}' },
      headers: [
        { key: 'Authorization', value: 'Basic dXNlcjpzZW5oYQ==' },
        { key: 'Accept', value: 'application/json' },
      ],
      body: `{"name":"x","password":"p@ss"}${'a'.repeat(1000)}`,
    });
    expect(detail).not.toContain('abc-segredo');
    expect(detail).not.toContain('dXNlcjpzZW5oYQ');
    expect(detail).not.toContain('p@ss');
    expect(detail).toContain('{{tok}}'); // referência a variável fica
    expect(detail).toContain('application/json');
    expect(detail).toMatch(/<\d+ chars>/);
  });

  it('o resumo de uma linha também passa pela limpeza', () => {
    expect(summarizeArgs({ url: 'https://x?token=ABCDEF123456', clientSecret: 'x' })).toBe('url: "https://x?token=•••", clientSecret: •••');
  });
});

describe('resumo do resultado', () => {
  it('nome, números e tamanhos de lista — sem corpo de resposta', () => {
    expect(
      summarizeResult({ folderName: 'Flow 12', folderId: 'f1', steps: [1, 2, 3], completed: 3, failed: 0, ok: true, responseBody: '{"x":1}' })
    ).toBe('folderName: "Flow 12", steps: [3], completed: 3, failed: 0, ok: true');
    expect(summarizeResult([1, 2])).toBe('2 items');
    expect(summarizeResult({ status: 'success', accessToken: 'eyJ...' })).toBe('status: "success"');
  });
});

describe('redutor', () => {
  it('guarda resultado, dica e o tempo máximo por ferramenta', () => {
    let s = callLogReducer(EMPTY_CALL_LOG, { type: 'start', entry: { callId: '1', at: 0, sessionKey: 's', client: 'Claude Code', tool: 'get_request', args: '' } });
    s = callLogReducer(s, { type: 'end', callId: '1', at: 1200, ok: true, result: 'name: "Login"' });
    s = callLogReducer(s, { type: 'start', entry: { callId: '2', at: 2000, sessionKey: 's', client: 'Claude Code', tool: 'get_request', args: '' } });
    s = callLogReducer(s, { type: 'end', callId: '2', at: 2300, ok: false, error: 'Request x not found', code: 'NOT_FOUND', hint: 'Look it up first' });
    expect(s.entries[1]).toMatchObject({ outcome: 'ok', result: 'name: "Login"', ms: 1200 });
    expect(s.entries[0]).toMatchObject({ outcome: 'error', code: 'NOT_FOUND', hint: 'Look it up first' });
    expect(s.stats.get_request).toEqual({ calls: 2, errors: 1, totalMs: 1500, maxMs: 1200 });
  });

  it('"end" com outcome força o resultado (negado pelo usuário é "rejected", não "error")', () => {
    let s = callLogReducer(EMPTY_CALL_LOG, { type: 'start', entry: { callId: '1', at: 0, sessionKey: 's', client: 'Claude Code', tool: 'connect', args: '' } });
    s = callLogReducer(s, { type: 'end', callId: '1', at: 100, ok: false, outcome: 'rejected', code: 'NOT_ALLOWED', error: 'The user did not allow Claude Code to connect.' });
    expect(s.entries[0]).toMatchObject({ outcome: 'rejected', code: 'NOT_ALLOWED' });
  });

  it('texto pra colar num chat traz id, ferramenta, resultado e erro', () => {
    const text = formatCall(
      { callId: '7', at: 0, sessionKey: 's', client: 'Claude Code', tool: 'create_flow', args: 'name: "F"', outcome: 'error', code: 'VALIDATION', error: 'bad', hint: 'fix', ms: 5 },
      { changed: 3 }
    );
    expect(text).toContain('#7');
    expect(text).toContain('create_flow (Claude Code) — error [VALIDATION] · 5 ms');
    expect(text).toContain('changed: 3 item(s)');
    expect(text).toContain('hint: fix');
  });
});

describe('guardado entre aberturas', () => {
  beforeEach(() => localStorage.clear());

  it('volta como estava; o que rodava quando o app fechou vira "interrompida"', () => {
    let s = callLogReducer(EMPTY_CALL_LOG, { type: 'start', entry: { callId: 'a', at: 1, sessionKey: 's', client: 'c', tool: 'run_collection', args: '' } });
    s = callLogReducer(s, { type: 'start', entry: { callId: 'b', at: 2, sessionKey: 's', client: 'c', tool: 'list_folders', args: '' } });
    s = callLogReducer(s, { type: 'end', callId: 'b', at: 5, ok: true });
    saveCallLog(s);
    const loaded = loadCallLog();
    expect(loaded.entries.map(e => [e.callId, e.outcome])).toEqual([
      ['b', 'ok'],
      ['a', 'interrupted'],
    ]);
    expect(loaded.entries[1].error).toBe(INTERRUPTED_ERROR);
    expect(loaded.stats.list_folders.calls).toBe(1);
  });

  it('storage estragado não derruba nada', () => {
    localStorage.setItem('devflow_mcp_call_log', '{quebrado');
    expect(loadCallLog()).toEqual(EMPTY_CALL_LOG);
    localStorage.setItem('devflow_mcp_call_log', JSON.stringify({ entries: [{ nada: 1 }, { callId: 'x', tool: 't', at: 1, outcome: 'ok' }] }));
    expect(loadCallLog().entries.map(e => e.callId)).toEqual(['x']);
  });
});

describe('chaves de assinatura e afins não vazam pro registro', () => {
  it('header Ocp-Apim-Subscription-Key literal vira •••; {{apiKey}} fica', () => {
    const detail = detailArgs({
      requestId: 'r',
      headers: [
        { key: 'Ocp-Apim-Subscription-Key', value: 'f3c9a1b2c3d4e5f6' },
        { key: 'X-Access-Key', value: 'AKIA1234567890' },
        { key: 'Ocp-Apim-Subscription-Key', value: '{{apiKey}}' },
        { key: 'Accept', value: 'application/json' },
      ],
      privateKey: 'segredo-1',
      sessionId: 'segredo-2',
    });
    for (const secret of ['f3c9a1b2c3d4e5f6', 'AKIA1234567890', 'segredo-1', 'segredo-2']) expect(detail).not.toContain(secret);
    expect(detail).toContain('{{apiKey}}');
    expect(detail).toContain('Ocp-Apim-Subscription-Key'); // o NOME do header continua visível
    expect(detail).toContain('application/json');
  });

  it('em texto livre e em URL também', () => {
    expect(scrubText('curl -H "Ocp-Apim-Subscription-Key: f3c9a1b2c3d4"')).not.toContain('f3c9a1b2c3d4');
    expect(scrubText('https://x/api?subscription-key=f3c9a1b2c3d4&a=1')).toBe('https://x/api?subscription-key=•••&a=1');
    expect(scrubText('{"subscriptionKey":"abc123"}')).toBe('{"subscriptionKey":"•••"}');
    expect(scrubText('x-api-key: {{apiKey}}')).toBe('x-api-key: {{apiKey}}');
  });
});

describe('robustez do registro guardado', () => {
  beforeEach(() => localStorage.clear());

  it('contador estragado é descartado (nada de "NaN ms")', () => {
    localStorage.setItem(
      'devflow_mcp_call_log',
      JSON.stringify({ entries: [], stats: { ok: { calls: 2, errors: 0, totalMs: 10 }, ruim: { calls: 'x' }, nulo: null } })
    );
    expect(Object.keys(loadCallLog().stats)).toEqual(['ok']);
  });

  it('duas recusas no mesmo milissegundo ganham ids diferentes', () => {
    let s = callLogReducer(EMPTY_CALL_LOG, { type: 'rejected', at: 5, client: 'c', reason: 'wrong' });
    s = callLogReducer(s, { type: 'rejected', at: 5, client: 'c', reason: 'wrong' });
    s = callLogReducer(s, { type: 'rejected', at: 5, client: 'c', reason: 'wrong' });
    expect(new Set(s.entries.map(e => e.callId)).size).toBe(3);
  });
});

describe('callsInARow (o get_mcp_status em laço)', () => {
  const e = (callId: string, sessionKey: string, tool: string): McpCallEntry =>
    ({ callId, at: 0, sessionKey, client: 'c', tool, args: '', outcome: 'ok' }) as McpCallEntry;

  it('conta as chamadas seguidas da mesma ferramenta nesta sessão, do mais novo pro mais velho', () => {
    const entries = [
      e('9', 's1', 'get_mcp_status'), // a chamada atual
      e('8', 's1', 'get_mcp_status'),
      e('7', 's2', 'list_folders'), // outra sessão não interrompe
      e('6', 's1', 'get_mcp_status'),
      e('5', 's1', 'list_folders'),
      e('4', 's1', 'get_mcp_status'),
    ];
    expect(callsInARow(entries, 's1', 'get_mcp_status', '9')).toBe(2);
    expect(callsInARow(entries, 's2', 'get_mcp_status')).toBe(0);
    expect(callsInARow([], 's1', 'get_mcp_status')).toBe(0);
  });
});
