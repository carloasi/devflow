import { describe, expect, it } from 'vitest';
import { callIdBase, callLogReducer, classifyError, identicalCallsInARow, argsKey, lastIdenticalCallAt, summarizeArgs, type McpCallEntry, type McpCallLog } from './mcpCallLog';
import { withRepeatNotice } from './repeatNotice';

// Erros do MCP que o Azul EngAI encontrou (diagnóstico de 30/11): laço em
// list_flow_recipes, STALE_TOKEN em erro de argumento e #31 repetido.

const entry = (over: Partial<McpCallEntry>): McpCallEntry => ({
  callId: '1', at: 1, sessionKey: 's', client: 'Azul EngAI', tool: 'list_flow_recipes', args: '', outcome: 'ok', ...over,
});

describe('classifyError: STALE_TOKEN só para o token da sessão', () => {
  it('erro que cita um passo "Token v1" ou o "Token URL" do OAuth não é STALE_TOKEN', () => {
    // O #31 do diagnóstico: stopAfter com nome errado, e a lista de passos tem "01 - Token v1".
    const stopAfter = classifyError('stopAfter "10 - Order/{recordLocator} v2" matches no step. Steps: 1 01 - Token v1; 2 02 - Authenticate v1');
    expect(stopAfter.code).toBe('NOT_FOUND');
    expect(stopAfter.hint).toMatch(/step names listed/);
    expect(classifyError('Missing OAuth 2.0 settings: Token URL.').code).not.toBe('STALE_TOKEN');
    expect(classifyError('"Flow" only has token steps — there is no request to put under load.').code).not.toBe('STALE_TOKEN');
  });

  it('a recusa do token da sessão continua STALE_TOKEN', () => {
    expect(classifyError('Refused: old token').code).toBe('STALE_TOKEN');
    expect(classifyError('This MCP token is no longer accepted').code).toBe('STALE_TOKEN');
    const refused = callLogReducer({ entries: [], stats: {} }, { type: 'rejected', at: 5, client: 'x', reason: 'old' } as never);
    expect(refused.entries[0].code).toBe('STALE_TOKEN');
    // A dica vale pros dois clientes (antes só falava em sessão nova do Claude Code).
    expect(refused.entries[0].hint).toMatch(/Claude Code: open a NEW session.*Azul EngAI: restart it/);
  });
});

describe('número da chamada repetido depois de reabrir o app', () => {
  it('o fim da chamada nova não sobrescreve a antiga de mesmo número', () => {
    let log: McpCallLog = { entries: [entry({ callId: '31', tool: 'run_collection', outcome: 'error', error: 'erro antigo' })], stats: {} };
    log = callLogReducer(log, { type: 'start', entry: entry({ callId: '31', at: 2, tool: 'list_folders', args: 'novo' }) } as never);
    log = callLogReducer(log, { type: 'end', callId: '31', at: 3, ok: true } as never);
    // Antes: as duas viravam "31 list_folders ok" e o erro antigo sumia.
    expect(log.entries.map(e => `${e.callId}:${e.tool}:${e.outcome}:${e.error ?? ''}`)).toEqual([
      '31:list_folders:ok:',
      '31:run_collection:error:erro antigo',
    ]);
  });

  it('a numeração continua do maior número guardado', () => {
    const log: McpCallLog = {
      entries: [entry({ callId: '99' }), entry({ callId: '31.2' }), entry({ callId: 'r1700000000-2' }), entry({ callId: '120' })],
      stats: {},
    };
    expect(callIdBase(log)).toBe(120);
    expect(callIdBase({ entries: [], stats: {} })).toBe(0);
  });
});

describe('aviso de laço nas ferramentas de leitura', () => {
  it('conta só as chamadas seguidas com os MESMOS argumentos, da mesma sessão', () => {
    const entries = [
      entry({ callId: '9', outcome: 'running' }), // a atual
      entry({ callId: '8', sessionKey: 'outra', tool: 'list_folders' }), // outra sessão não interrompe
      entry({ callId: '7' }),
      entry({ callId: '6' }),
      entry({ callId: '5', tool: 'get_flow_recipe', args: 'id: "b2b-reserva-hold"' }),
      entry({ callId: '4' }),
    ];
    expect(identicalCallsInARow(entries, 's', 'list_flow_recipes', '', '9')).toBe(2);
    // get_request de ids diferentes, um atrás do outro, é trabalho normal.
    const reads = [entry({ callId: '3', tool: 'get_request', args: 'requestId: "b"' }), entry({ callId: '2', tool: 'get_request', args: 'requestId: "a"' })];
    expect(identicalCallsInARow(reads, 's', 'get_request', 'requestId: "c"')).toBe(0);
  });

  it('com repetição, a resposta diz que é laço e o próximo passo', () => {
    const answer = { recipes: [{ id: 'b2b-reserva-hold' }], rules: [] };
    expect(withRepeatNotice('list_flow_recipes', answer, 0)).toBe(answer);
    const repeated = withRepeatNotice('list_flow_recipes', answer, 6) as Record<string, unknown>;
    expect(Object.keys(repeated).slice(0, 2)).toEqual(['repeated', 'next']);
    expect(repeated.repeated).toMatch(/6 time\(s\) in a row.*Do NOT call it again/);
    expect(repeated.next).toMatch(/get_flow_recipe/);
    // Da 2ª repetição em diante, só o aviso (o conteúdo o modelo já tem).
    expect(repeated.recipes).toBeUndefined();
    expect(repeated.omitted).toMatch(/not repeated here/);
    // A 1ª repetição ainda traz o conteúdo.
    expect((withRepeatNotice('list_flow_recipes', answer, 1) as Record<string, unknown>).recipes).toEqual(answer.recipes);
    expect((withRepeatNotice('get_example', { x: 1 }, 1) as Record<string, unknown>).next).toMatch(/next tool your plan needs/);
  });
});

describe('aviso de laço quando a resposta já tem "next"', () => {
  it('o next do aviso prevalece e o resto da resposta vem junto', () => {
    const out = withRepeatNotice('get_example', { next: 'o da resposta', body: 'x' }, 1) as Record<string, unknown>;
    expect(out.next).toBe('o da resposta');
    const recipes = withRepeatNotice('list_flow_recipes', { next: 'o da resposta', recipes: [] }, 1) as Record<string, unknown>;
    expect(recipes.next).toMatch(/Pick the recipe that fits/);
    expect(Object.keys(recipes)).toEqual(['repeated', 'next', 'recipes']);
  });
});

describe('lastIdenticalCallAt', () => {
  it('acha a mesma chamada mesmo com outras no meio; argumentos diferentes não contam', async () => {
    const { lastIdenticalCallAt } = await import('./mcpCallLog');
    const entries = [
      entry({ callId: '5', tool: 'run_collection', args: 'folderId: "f"', outcome: 'running', at: 50 }), // a atual
      entry({ callId: '4', tool: 'get_last_run', args: '', at: 40 }),
      entry({ callId: '3', tool: 'run_collection', args: 'folderId: "g"', at: 30 }),
      // Recusada antes de rodar (permissão, validação): não conta — senão a
      // nova tentativa, depois de o usuário liberar, era barrada como repetição.
      entry({ callId: '2', tool: 'run_collection', args: 'folderId: "f"', at: 20, outcome: 'error', code: 'NOT_ALLOWED' }),
      entry({ callId: '1', tool: 'run_collection', args: 'folderId: "f"', at: 10 }),
    ];
    expect(lastIdenticalCallAt(entries, 's', 'run_collection', 'folderId: "f"', '5')).toBe(10);
    expect(lastIdenticalCallAt(entries.slice(0, 4), 's', 'run_collection', 'folderId: "f"', '5')).toBeUndefined();
    expect(lastIdenticalCallAt(entries, 's', 'run_collection', 'folderId: "h"', '5')).toBeUndefined();
    expect(lastIdenticalCallAt(entries, 'outra', 'run_collection', 'folderId: "f"', '5')).toBeUndefined();
  });
});

describe('laço no get_script_api (Azul EngAI, 01/12)', () => {
  it('o next diz que a API já está inteira e o que fazer; da 2ª repetição em diante, sem repetir os 6,5 KB', () => {
    const answer = { language: 'typescript', declarations: 'x'.repeat(6500) };
    const first = withRepeatNotice('get_script_api', answer, 1) as Record<string, unknown>;
    expect(first.next).toMatch(/WHOLE script API.*does not exist in DevFlow.*set_request_script/);
    expect(first.declarations).toBe(answer.declarations);
    const later = withRepeatNotice('get_script_api', answer, 4) as Record<string, unknown>;
    expect(later.declarations).toBeUndefined();
    expect(JSON.stringify(later).length).toBeLessThan(800);
  });

  it('as declarações têm pm.execution e postman.setNextRequest, e dizem que o resto não existe', async () => {
    const { PM_API_TYPES } = await import('@/lib/pmApiTypes');
    expect(PM_API_TYPES).toMatch(/execution: PmExecution/);
    expect(PM_API_TYPES).toMatch(/skipRequest\(\): void/);
    expect(PM_API_TYPES).toMatch(/setNextRequest\(name: string \| null\): void;[\s\S]*setNextRequest\(name: string \| null\): void;/);
    expect(PM_API_TYPES).toMatch(/NÃO existe — não procure de novo/);
  });
});

describe('aviso de laço só com a MESMA resposta (01/12)', () => {
  it('run novo entre duas leituras iguais volta inteiro, sem "did not change"', async () => {
    const { createRepeatTracker } = await import('./repeatNotice');
    const tracker = createRepeatTracker();
    const old = { collection: 'Flow', finishedAt: '2026-12-01T10:00:00Z' };
    const fresh = { collection: 'Flow', finishedAt: '2026-12-01T10:07:00Z' };
    expect(tracker.read('s', 'get_last_run', 'folderId: "f"', old)).toBe(0);
    expect(tracker.read('s', 'get_last_run', 'folderId: "f"', old)).toBe(1);
    // O usuário rodou o flow no app: resposta diferente → zera (antes: 2, e o run novo era omitido).
    expect(tracker.read('s', 'get_last_run', 'folderId: "f"', fresh)).toBe(0);
    expect(withRepeatNotice('get_last_run', fresh, 0)).toBe(fresh);
  });

  it('conteúdo que nunca muda continua pego; outra ferramenta ou outra sessão interrompe', async () => {
    const { createRepeatTracker } = await import('./repeatNotice');
    const tracker = createRepeatTracker();
    const api = { declarations: 'x' };
    for (const expected of [0, 1, 2, 3]) expect(tracker.read('s', 'get_script_api', '', api)).toBe(expected);
    tracker.other('s');
    expect(tracker.read('s', 'get_script_api', '', api)).toBe(0);
    expect(tracker.read('outra', 'get_script_api', '', api)).toBe(0);
  });
});

describe('TIMEOUT: a mudança pode ter sido aplicada', () => {
  it('a dica manda conferir antes de repetir (antes: "retry once" — duplicava o passo criado)', () => {
    const { code, hint } = classifyError('The DevFlow window stopped answering (no sign of life for 120 s).');
    expect(code).toBe('TIMEOUT');
    expect(hint).toMatch(/may still have been applied.*before calling again/);
    expect(hint).not.toMatch(/retry once/);
  });
});

describe('trava do confirmRerun: o prazo conta do fim, e o que ainda roda conta como agora', () => {
  const args = 'folderId: "f"';
  const current = entry({ callId: '9', tool: 'run_collection', args, outcome: 'running', at: 1_000_000 });

  it('run de 3 min que acabou agora: a referência é o fim, não o início (antes: 180 s atrás, passava)', () => {
    const done = entry({ callId: '8', tool: 'run_collection', args, at: 800_000, ms: 180_000 });
    expect(lastIdenticalCallAt([current, done], 's', 'run_collection', args, '9', 990_000)).toBe(980_000);
  });

  it('a mesma chamada ainda rodando, ou que deu TIMEOUT sem terminar, conta como agora', () => {
    const running = entry({ callId: '8', tool: 'run_collection', args, at: 700_000, outcome: 'running' });
    const timedOut = entry({ callId: '8', tool: 'run_collection', args, at: 700_000, ms: 120_000, outcome: 'timeout' });
    expect(lastIdenticalCallAt([current, running], 's', 'run_collection', args, '9', 990_000)).toBe(990_000);
    expect(lastIdenticalCallAt([current, timedOut], 's', 'run_collection', args, '9', 990_000)).toBe(990_000);
    // Um timeout antigo (de outra abertura do app) não trava para sempre.
    const old = entry({ callId: '8', tool: 'run_collection', args, at: 1, ms: 120_000, outcome: 'timeout' });
    expect(lastIdenticalCallAt([current, old], 's', 'run_collection', args, '9', 990_000)).toBeUndefined();
  });

  it('o fim que chega depois do timeout atualiza a entrada (antes ficava "timeout" para sempre)', () => {
    let log = callLogReducer({ entries: [], stats: {} }, { type: 'start', entry: { callId: '8', at: 0, sessionKey: 's', client: 'c', tool: 'create_request', args } });
    log = callLogReducer(log, { type: 'timeout', callId: '8', at: 120_000 });
    log = callLogReducer(log, { type: 'end', callId: '8', at: 200_000, ok: true, result: 'Order v1' });
    expect(log.entries[0]).toMatchObject({ outcome: 'ok', ms: 200_000, lateAfterTimeout: true, result: 'Order v1' });
    expect(log.entries[0].code).toBeUndefined();
    // A estatística conta a chamada uma vez só (o timeout já contou).
    expect(log.stats.create_request.calls).toBe(1);
    expect(log.stats.create_request.errors).toBe(0);
  });
});

describe('chamada "igual" = argumentos completos, não o resumo da tela', () => {
  const base = 'Sprints / Sprint 121 / User Story 1345299: [Sales.B2B.Api] Migrar os Métodos de Change e Cancel para V4 / ';

  it('argsKey: caminhos longos e listas do mesmo tamanho dão chaves diferentes (o resumo era igual)', () => {
    const flow01 = { folderId: `${base}Flow 01 - Cancelamento` };
    const flow02 = { folderId: `${base}Flow 02 - Consultas` };
    expect(summarizeArgs(flow01)).toBe(summarizeArgs(flow02));
    expect(argsKey(flow01)).not.toBe(argsKey(flow02));
    expect(argsKey({ folderId: 'f', alwaysRun: ['a'] })).not.toBe(argsKey({ folderId: 'f', alwaysRun: ['b'] }));
    // Ordem das chaves e o confirmRerun não mudam a chamada.
    expect(argsKey({ a: 1, b: { y: 2, x: 1 } })).toBe(argsKey({ b: { x: 1, y: 2 }, a: 1 }));
    expect(argsKey({ folderId: 'f', confirmRerun: true })).toBe(argsKey({ folderId: 'f' }));
  });

  it('a trava compara a chave: o Flow 02 depois do Flow 01 não é "repetição"', () => {
    const flow01 = { folderId: `${base}Flow 01 - Cancelamento` };
    const flow02 = { folderId: `${base}Flow 02 - Consultas` };
    const done = entry({ callId: '8', tool: 'run_collection', args: summarizeArgs(flow01), argsKey: argsKey(flow01), at: 900_000, ms: 60_000 });
    expect(lastIdenticalCallAt([done], 's', 'run_collection', summarizeArgs(flow02), '9', 990_000, argsKey(flow02))).toBeUndefined();
    expect(lastIdenticalCallAt([done], 's', 'run_collection', summarizeArgs(flow01), '9', 990_000, argsKey(flow01))).toBe(960_000);
  });
});

describe('trava do confirmRerun entre sessões', () => {
  const args = 'folderId: "f"';
  const key = argsKey({ folderId: 'f' });
  const now = 1_000_000;

  it('a mesma chamada ainda rodando em OUTRA sessão trava (reconexão depois de TIMEOUT, ou outro agente)', () => {
    const running = entry({ callId: '8', sessionKey: 'antiga', client: 'Claude Code', tool: 'run_collection', args, argsKey: key, at: now - 200_000, outcome: 'timeout', ms: 120_000 });
    // Antes: só olhava a sessão atual — a nova sessão rodava o flow de novo ao mesmo tempo.
    expect(lastIdenticalCallAt([running], 'nova', 'run_collection', args, '9', now, key, 'Azul EngAI')).toBe(now);
  });

  it('terminada há pouco: trava na mesma sessão e no mesmo cliente; outro cliente fica livre', () => {
    const done = entry({ callId: '8', sessionKey: 'antiga', client: 'Claude Code', tool: 'run_collection', args, argsKey: key, at: now - 60_000, ms: 30_000 });
    expect(lastIdenticalCallAt([done], 'nova', 'run_collection', args, '9', now, key, 'Claude Code')).toBe(now - 30_000);
    expect(lastIdenticalCallAt([done], 'nova', 'run_collection', args, '9', now, key, 'Azul EngAI')).toBeUndefined();
  });
});

describe('instruções do servidor listam todos os códigos de erro', () => {
  it('cada código que o MCP devolve aparece nas instructions (antes faltava NOT_ALLOWED)', async () => {
    const { ERROR_CODES } = await import('./mcpCallLog');
    const { MCP_INSTRUCTIONS } = await import('./useMcpServer');
    for (const code of ERROR_CODES) expect(MCP_INSTRUCTIONS, code).toContain(code);
    expect(MCP_INSTRUCTIONS).toMatch(/NOT_ALLOWED.*ask the user.*do not work around it/);
  }, 20_000); // importa o MCP inteiro: lento com a suíte em paralelo
});

describe('TIMEOUT é só a janela do DevFlow que parou de responder', () => {
  it('mensagem que só CITA timeout não vira TIMEOUT (a dica mandaria conferir a janela)', () => {
    // A recusa de passo idêntico cita "before a timeout": antes virava TIMEOUT.
    expect(classifyError('"Flow 01" already has "Order v1" (id: o) with the same method and URL — probably what an earlier call created (e.g. before a timeout). Nothing was created.').code).toBe('VALIDATION');
    // Timeout do servidor remoto (login OAuth): não é a janela do DevFlow.
    expect(classifyError('Token request failed: error sending request: operation timed out').code).toBe('RUNTIME');
    // Os timeouts de verdade continuam TIMEOUT.
    expect(classifyError('The DevFlow window stopped answering (no sign of life for 120 s).').code).toBe('TIMEOUT');
    expect(classifyError('timeout').code).toBe('TIMEOUT');
    expect(classifyError('Load test timed out waiting for the final result.').code).toBe('TIMEOUT');
  });
});

describe('erro de argumento é VALIDATION (a dica do RUNTIME levava ao get_mcp_status)', () => {
  it('as recusas por argumento recebem VALIDATION', () => {
    for (const message of [
      'startAt 99 is out of range (1-9).',
      'stopAfter comes before startAt.',
      'Too many steps (70). Split the flow: at most 60 steps per call.',
      'Too many updates (61): at most 60 per call.',
      '"Order v1" is not a folder. Call list_folders to pick one.',
      '"Order v1" is a request: only folders can be at the top level. Pass targetFolderId.',
      '"Order v1" has an empty URL.',
      '"Flow 01" has no requests to run.',
      'Folder "Flow 01" has no requests.',
      '"Flow 01" only has token steps — there is no request to put under load.',
      '"Order v1" does not use OAuth 2.0 authorization (it uses "bearer").',
      'Nothing to change. Send at least one of: method, url.',
      'Unknown tool "run_flow".',
      '"Order v1" is a gRPC request: edit it in the app.',
    ]) {
      expect(classifyError(message).code, message).toBe('VALIDATION');
    }
  });

  it('o que não é argumento continua fora do VALIDATION', () => {
    expect(classifyError('Sign-in was not completed within 120s. Ask the user to finish the Microsoft login window in DevFlow and call get_oauth2_token again.').code).toBe('NOT_ALLOWED');
    expect(classifyError('"Flow 09" matches 2 folders. Use the folderId of the one you want: a; b').code).toBe('AMBIGUOUS');
  });
});

describe('NOT_FOUND aponta a ferramenta certa', () => {
  it('environment, receita e exemplo têm dica própria (antes: sempre list_folders)', () => {
    expect(classifyError('Environment "5BY5" not found.')).toMatchObject({ code: 'NOT_FOUND', hint: expect.stringMatching(/list_environments/) });
    expect(classifyError('Recipe "b2b-reserva" not found. Available: a, b.')).toMatchObject({ code: 'NOT_FOUND', hint: expect.stringMatching(/ids listed in the message.*list_flow_recipes/) });
    expect(classifyError('Example "x" not found. Call list_examples to get its id.')).toMatchObject({ code: 'NOT_FOUND', hint: expect.stringMatching(/list_examples/) });
    expect(classifyError('Folder "x" not found.').hint).toMatch(/list_folders/);
  });
});

describe('validação de thresholds é VALIDATION', () => {
  it('"is not one of" e "at most N" recebem VALIDATION', () => {
    expect(classifyError('thresholds[0].metric "p95ms" is not one of p50, p90, p95.').code).toBe('VALIDATION');
    expect(classifyError('thresholds: at most 10 thresholds (got 11).').code).toBe('VALIDATION');
  });
});

describe('as últimas mensagens que caíam em RUNTIME', () => {
  it('cada uma recebe o código do que o agente deve fazer', () => {
    const cases: [string, string][] = [
      ['No stored run for "f". Run the folder (run_collection) or ask the user to run it in the app.', 'NOT_FOUND'],
      ['No request tab is open right now. If the request was executed by the Collection Runner, call get_last_run — the result is stored there.', 'NOT_FOUND'],
      ['"Order" has no response in this tab. Check get_last_run first (the Collection Runner may have run it); only then run it with run_request.', 'NOT_FOUND'],
      ['Sign-in was not completed within 120s. Ask the user to finish the Microsoft login window in DevFlow and call get_oauth2_token again.', 'NOT_ALLOWED'],
      ['The Access Token field of "Token" is not a variable. Ask the user to set it to {{variableName}} in the Authorization tab.', 'NOT_ALLOWED'],
      ['"Saved example" is a Saved Example: it moves with its request.', 'VALIDATION'],
      ['headers[0].value is "[redacted — set in DevFlow]" but there is no current value to keep. Use a {{variable}}.', 'VALIDATION'],
      ['empty request reference.', 'VALIDATION'],
    ];
    for (const [message, code] of cases) expect(classifyError(message).code, message).toBe(code);
    expect(classifyError('No stored run for "f".').hint).toMatch(/Nothing to read yet/);
  });
});

describe('tools/call de ferramenta que não existe', () => {
  it('vira erro de protocolo -32602 (spec do MCP), com as ferramentas disponíveis', async () => {
    const { unknownToolError } = await import('./mcpTools');
    expect(unknownToolError('run_collection')).toBeNull();
    const err = unknownToolError('run_flow');
    expect(err).toMatchObject({ code: -32602 });
    expect(err!.message).toMatch(/Unknown tool "run_flow"\. Available: .*run_collection/);
    expect(unknownToolError(undefined)!.message).toMatch(/Unknown tool ""/);
  });
});
