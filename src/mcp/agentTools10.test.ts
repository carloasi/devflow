import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

// Run do Runner guardado: o passo 2 falhou num teste.
vi.mock('@/components/CollectionRunner/runHistory', () => ({
  loadLastRun: vi.fn(async () => ({
    collectionId: 'f',
    collectionName: 'Flow',
    finishedAt: '2026-11-24T10:00:00Z',
    entries: [
      { id: 'e1', itemId: 'a', iteration: 1, name: 'Login', state: 'success', outcome: { status: 'success', httpStatus: 200, responseTime: 5, tests: [], logs: [], variablesSet: [] } },
      {
        id: 'e2', itemId: 'b', iteration: 1, name: 'Order', state: 'success',
        outcome: { status: 'success', httpStatus: 400, responseTime: 9, tests: [{ name: 'has id', passed: false, message: 'expected undefined' }], logs: [], variablesSet: [], responseBodySnippet: '{"notifications":[{"code":"Order.Invalid"}]}' },
      },
    ],
  })),
  loadAllLastRuns: vi.fn(async () => []),
  // O run_collection grava o próprio run (ver o teste "run_collection grava o run").
  saveLastRun: vi.fn(async () => {}),
}));

vi.mock('@/components/CollectionRunner/runCollectionRequest', async original => {
  const real: any = await original();
  return {
    ...real,
    runCollectionRequest: vi.fn(async (item: any, env: Record<string, string>) => ({
      itemId: item.id, status: 'success', httpStatus: 200, responseTime: 1, tests: [], envAfter: env, logs: [], variablesSet: [],
    })),
  };
});

import { executeMcpTool, McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { affectedIds, permissionDenial, touchedIds, undoEntry, type JournalEntry } from './agentControl';
import { getPrompt, listPrompts } from './mcpPrompts';

const req = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({
    id, name, type: 'request', method: 'POST',
    request: { url: '{{base}}/x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', auth: { type: 'bearer', token: '{{tok}}' }, scripts: { preRequest: '', postResponse: '' }, ...extra },
  }) as unknown as CollectionItem;
const folder = (id: string, name: string, item: CollectionItem[]) => ({ id, name, type: 'folder', item }) as CollectionItem;

function ctxOf(collections: CollectionItem[], envName = '5by5'): McpContext {
  return {
    workspace: 'w', collections,
    environments: [{ id: 'e', name: envName, values: [{ key: 'base', value: 'x', enabled: true }] } as any],
    activeEnvironmentName: envName,
    tabs: [], activeTabId: null,
    consoleLogs: [{ level: 'error', message: 'Order failed', timestamp: 1, requestName: 'Order' }],
    setRequestScript: vi.fn(async () => {}), addCollectionItem: vi.fn(async () => {}), renameCollectionItem: async () => {},
    setEnvironmentVariable: async () => {}, applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(async () => {}), moveCollectionItem: vi.fn(async () => {}), removeCollectionItem: vi.fn(async () => {}),
  };
}

const flow = () => [folder('f', 'Flow', [req('a', 'Login'), req('b', 'Order'), req('c', 'Checkout')])];

describe('trava de produção', () => {
  it('recusa environment com cara de produção sem confirmProduction', async () => {
    await expect(executeMcpTool('run_collection', { folderId: 'f' }, ctxOf(flow(), 'B2B - PROD'))).rejects.toThrow(/looks like production/);
    await expect(executeMcpTool('run_request', { requestId: 'a' }, ctxOf(flow(), 'produção'))).rejects.toThrow(/confirmProduction/);
    const ok: any = await executeMcpTool('run_collection', { folderId: 'f', confirmProduction: true }, ctxOf(flow(), 'B2B - PROD'));
    expect(ok.completed).toBe(3);
    // "product" não é produção.
    const fine: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctxOf(flow(), 'product-dev'));
    expect(fine.completed).toBe(3);
  });
});

describe('rodar só parte do flow', () => {
  it('startAt por nome e stopAfter por posição', async () => {
    const out: any = await executeMcpTool('run_collection', { folderId: 'f', startAt: 'order', stopAfter: 2 }, ctxOf(flow()));
    expect(out.steps.map((s: any) => s.request)).toEqual(['Order']);
    expect(out.range).toEqual({ from: 2, to: 2, of: 3 });
    await expect(executeMcpTool('run_collection', { folderId: 'f', startAt: 'nada' }, ctxOf(flow()))).rejects.toThrow(/matches no step/);
  });
});

describe('duplicate_folder', () => {
  it('copia a pasta inteira com ids novos, ao lado da original', async () => {
    const tree = [folder('root', 'Root', flow())];
    const ctx = ctxOf(tree);
    const out: any = await executeMcpTool('duplicate_folder', { folderId: 'f', name: 'Flow 12' }, ctx);
    const [parentId, copy] = (ctx.addCollectionItem as any).mock.calls[0];
    expect(parentId).toBe('root');
    expect(copy.name).toBe('Flow 12');
    expect(copy.item.map((i: any) => i.name)).toEqual(['Login', 'Order', 'Checkout']);
    expect(copy.item.some((i: any) => ['a', 'b', 'c'].includes(i.id))).toBe(false);
    expect(out.steps).toHaveLength(3);
  });
});

describe('explain_failure', () => {
  it('numa chamada: passo, status, testes, resposta, request, variáveis e console', async () => {
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(flow()));
    expect(out.failed).toBe(true);
    expect(out.step).toMatchObject({ position: 2, name: 'Order', id: 'b' });
    expect(out.status).toBe(400);
    expect(out.failedTests[0].name).toBe('has id');
    expect(out.responseBody).toContain('Order.Invalid');
    expect(out.request.method).toBe('POST');
    expect(out.variables.map((v: any) => v.variable)).toEqual(expect.arrayContaining(['base', 'tok']));
    expect(out.console[0].message).toBe('Order failed');
  });

  it('console = os logs do PRÓPRIO passo no run (o run_collection não escreve no painel Console)', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const base: any = await (loadLastRun as any)('f');
    const run = structuredClone(base);
    run.startedAt = '2026-11-24T09:59:00Z';
    run.entries[1].outcome.logs = [
      { level: 'log', message: 'pre: montando o body', phase: 'pre-request' },
      { level: 'error', message: 'post: data veio vazio', phase: 'post-response' },
    ];
    (loadLastRun as any).mockResolvedValueOnce(run);
    // No painel há um "Order" velho, de outro flow/Send manual: não pode aparecer.
    const ctx = ctxOf(flow());
    ctx.consoleLogs = [{ level: 'log', message: 'Order de ontem', timestamp: Date.parse('2026-11-23T10:00:00Z'), requestName: 'Order' }];
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctx);
    // Antes: só o painel filtrado pelo nome — "Order de ontem", e nada do run.
    expect(out.console.map((l: any) => l.message)).toEqual(['pre: montando o body', 'post: data veio vazio']);
    expect(out.console[1]).toMatchObject({ level: 'error', phase: 'post-response' });
  });

  it('run parado no meio ou guardado cortado não é "tudo passou"', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const base: any = structuredClone(await (loadLastRun as any)('f'));
    const login = base.entries[0];
    (loadLastRun as any).mockResolvedValueOnce({ ...base, entries: [login, { id: 'e2', itemId: 'b', iteration: 1, name: 'Order', state: 'pending' }] });
    const stopped: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(flow()));
    expect(stopped).toMatchObject({ failed: false, incomplete: true, completed: 1, notRun: { count: 1, steps: ['Order'] } });
    expect(stopped.note).toMatch(/NOT a full pass/);
    (loadLastRun as any).mockResolvedValueOnce({ ...base, truncated: true, entries: [login] });
    const cut: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(flow()));
    expect(cut).toMatchObject({ failed: false, incomplete: true, truncated: true });
    expect(cut.note).toMatch(/lost some rows/);
    (loadLastRun as any).mockResolvedValueOnce({ ...base, entries: [login] });
    expect(((await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(flow()))) as any).note).toBe('Every step of the last run passed.');
  });

  it('get_console_logs diz que os runs do MCP não aparecem nele e para onde ir', async () => {
    const { MCP_TOOLS } = await import('./mcpTools');
    expect(MCP_TOOLS.find(t => t.name === 'get_console_logs')!.description).toMatch(/run_collection, run_request\) do not write here.*explain_failure/);
  });

  it('run sem logs guardados: painel só dentro do intervalo do run', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const run = structuredClone(await (loadLastRun as any)('f'));
    run.startedAt = '2026-11-24T09:59:00Z';
    (loadLastRun as any).mockResolvedValueOnce(run);
    const ctx = ctxOf(flow());
    ctx.consoleLogs = [
      { level: 'log', message: 'Order de ontem', timestamp: Date.parse('2026-11-23T10:00:00Z'), requestName: 'Order' },
      { level: 'log', message: 'Order no run', timestamp: Date.parse('2026-11-24T09:59:30Z'), requestName: 'Order' },
    ];
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctx);
    expect(out.console.map((l: any) => l.message)).toEqual(['Order no run']);
  });
});

describe('update_requests', () => {
  it('aplica todas ou nenhuma', async () => {
    const ctx = ctxOf(flow());
    const out: any = await executeMcpTool(
      'update_requests',
      { updates: [{ requestId: 'a', url: '/1' }, { requestId: 'b', url: '/2' }, { requestId: 'a', method: 'GET' }] },
      ctx
    );
    expect(out.updated).toEqual([
      { requestId: 'a', name: 'Login', changed: ['url', 'method'] },
      { requestId: 'b', name: 'Order', changed: ['url'] },
    ]);
    const ctx2 = ctxOf(flow());
    await expect(executeMcpTool('update_requests', { updates: [{ requestId: 'a', url: '/1' }, { requestId: 'x', url: '/2' }] }, ctx2)).rejects.toThrow(
      /Update 2: .*Nothing was changed/
    );
    expect(ctx2.updateCollectionItem).not.toHaveBeenCalled();
  });
});

describe('diário e desfazer', () => {
  const before = flow();
  const after = [folder('f', 'Flow', [req('a', 'Login', { url: '/novo' }), req('c', 'Checkout'), req('n', 'Nova')])]; // edita a, apaga b, cria n
  const entry: JournalEntry = { callId: '7', tool: 'update_request', client: 's', at: 1, before, after, affected: affectedIds(before, after) };

  it('sabe o que a chamada mexeu', () => {
    expect(entry.affected.sort()).toEqual(['a', 'b', 'f', 'n'].sort());
    expect([...touchedIds([entry])].sort()).toEqual(['a', 'b', 'f', 'n'].sort());
  });

  it('desfazer volta cada item — e pula o que alguém mudou depois', () => {
    const undo = undoEntry(after, entry);
    expect(undo.tree).toEqual(before);
    const laterEdit = [folder('f', 'Flow', [req('a', 'Login', { url: '/mexido-depois' }), req('c', 'Checkout'), req('n', 'Nova')])];
    const partial = undoEntry(laterEdit, entry);
    expect(partial.skipped).toContain('a');
    const a = (partial.tree[0].item ?? []).find(i => i.id === 'a')!;
    expect(a.request!.url).toBe('/mexido-depois');
  });

  it('desfazer move_item de subpasta não deixa a pasta de destino como "pulada" à toa', () => {
    const beforeMove = [folder('p1', 'P1', [folder('m', 'M', [req('r', 'R')])]), folder('p2', 'P2', [])];
    const afterMove = [folder('p1', 'P1', []), folder('p2', 'P2', [folder('m', 'M', [req('r', 'R')])])];
    const moveEntry: JournalEntry = { callId: '8', tool: 'move_item', client: 's', at: 1, before: beforeMove, after: afterMove, affected: affectedIds(beforeMove, afterMove) };
    const undo = undoEntry(afterMove, moveEntry);
    expect(undo.tree).toEqual(beforeMove);
    expect(undo.skipped).toEqual([]);
  });
});

describe('permissões', () => {
  it('bloqueia editar e executar quando desligados; ler sempre passa', () => {
    expect(permissionDenial('create_flow', { edit: false, run: true })).toMatch(/Edit the tree/);
    expect(permissionDenial('run_collection', { edit: true, run: false })).toMatch(/Run requests/);
    expect(permissionDenial('get_request', { edit: false, run: false })).toBeNull();
  });
});

describe('prompts do MCP', () => {
  it('lista e monta os atalhos, exigindo os argumentos obrigatórios', () => {
    expect(listPrompts().map(p => p.name)).toEqual(['criar_fluxo', 'criar_suite', 'investigar_falha', 'conferir_conexao']);
    const msg = getPrompt('criar_fluxo', { pedido: 'reserva paga' });
    expect(msg.messages[0].content.text).toContain('reserva paga');
    expect(msg.messages[0].content.text).toContain('create_flow_from_recipe');
    expect(() => getPrompt('criar_fluxo', {})).toThrow(/Missing argument/);
    expect(getPrompt('investigar_falha', {}).messages[0].content.text).toContain('explain_failure');
  });
});

describe('explain_failure: quem produziu a variável', () => {
  it('é o ÚLTIMO passo que grava antes do que falhou, não o primeiro', async () => {
    const setTotal = (id: string, name: string) =>
      req(id, name, { scripts: { preRequest: '', postResponse: 'pm.environment.set("orderTotalAmount", 1);' } });
    const tree = [
      folder('f', 'Flow', [
        setTotal('a', 'Login'),
        req('b', 'Order', { body: '{"amount": {{orderTotalAmount}}}', bodyType: 'raw' }),
      ]),
    ];
    // O passo 2 do run guardado ("Order") é o que falhou; troca o Login por
    // dois produtores pra ver qual é apontado.
    const twoProducers = [
      folder('f', 'Flow', [setTotal('a', '04 - Order v2'), setTotal('c', '16 - Order v1'), tree[0].item![1]]),
    ];
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'f', collectionName: 'Flow', finishedAt: '2026-11-25T10:00:00Z',
      entries: [
        { id: 'e1', itemId: 'a', iteration: 1, name: '04 - Order v2', state: 'success', outcome: { status: 'success', httpStatus: 201, responseTime: 1, tests: [], logs: [], variablesSet: [] } },
        { id: 'e2', itemId: 'c', iteration: 1, name: '16 - Order v1', state: 'success', outcome: { status: 'success', httpStatus: 201, responseTime: 1, tests: [], logs: [], variablesSet: [] } },
        { id: 'e3', itemId: 'b', iteration: 1, name: 'Order', state: 'success', outcome: { status: 'success', httpStatus: 400, responseTime: 1, tests: [{ name: 't', passed: false, message: 'm' }], logs: [], variablesSet: [] } },
      ],
    });
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(twoProducers));
    expect(out.variables.find((v: any) => v.variable === 'orderTotalAmount').producedBy).toBe('16 - Order v1');
  });
});

describe('startAt por nome com nomes repetidos no flow', () => {
  const dup = () => [
    folder('f', 'Flow', [req('a', '01 - Token v1'), req('b', '05 - Payments'), req('c', '12 - Token v1'), req('d', '17 - Payments v1 CF')]),
  ];
  it('nome que combina com mais de um passo é recusado, com as posições', async () => {
    await expect(executeMcpTool('run_collection', { folderId: 'f', startAt: 'Payments' }, ctxOf(dup()))).rejects.toThrow(
      /ambiguous: it matches steps 2 \(05 - Payments\), 4 \(17 - Payments v1 CF\)\. Use the step number/
    );
    await expect(executeMcpTool('run_collection', { folderId: 'f', stopAfter: 'token v1' }, ctxOf(dup()))).rejects.toThrow(/ambiguous/);
  });
  it('nome exato e número funcionam', async () => {
    const byName: any = await executeMcpTool('run_collection', { folderId: 'f', startAt: '17 - Payments v1 CF' }, ctxOf(dup()));
    expect(byName.steps.map((s: any) => s.request)).toEqual(['17 - Payments v1 CF']);
    const byNumber: any = await executeMcpTool('run_collection', { folderId: 'f', startAt: 4 }, ctxOf(dup()));
    expect(byNumber.range).toEqual({ from: 4, to: 4, of: 4 });
  });
  it('o explain_failure já diz o número pro startAt', async () => {
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(flow()));
    expect(out.hint).toContain('"startAt": 2');
  });
});

describe('get_last_run corta respostas grandes', () => {
  it('3000 caracteres por passo que passou, mais no que falhou, e maxBodyChars pede mais', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const big = `{"x":"${'a'.repeat(10_000)}"}`;
    const run = {
      collectionId: 'f', collectionName: 'Flow', finishedAt: '2026-11-25T10:00:00Z',
      entries: [
        { id: 'e1', itemId: 'a', iteration: 1, name: 'Search', state: 'success', outcome: { status: 'success', httpStatus: 200, responseTime: 1, tests: [], logs: [], variablesSet: [], fullResponseBody: big } },
        { id: 'e2', itemId: 'b', iteration: 1, name: 'Pay', state: 'success', outcome: { status: 'success', httpStatus: 500, responseTime: 1, tests: [], logs: [], variablesSet: [], fullResponseBody: big } },
      ],
    };
    (loadLastRun as any).mockResolvedValueOnce(run).mockResolvedValueOnce(run);
    const out: any = await executeMcpTool('get_last_run', { folderId: 'f' }, ctxOf(flow()));
    expect(out.requests[0].responseBody).toHaveLength(3000);
    expect(out.requests[0].responseBodyNote).toMatch(/Cut at 3000 of 10008/);
    expect(out.requests[1].responseBody).toHaveLength(10_008); // falhou: até 20000
    const more: any = await executeMcpTool('get_last_run', { folderId: 'f', maxBodyChars: 50_000 }, ctxOf(flow()));
    expect(more.requests[0].responseBody).toHaveLength(10_008);
  });
});

describe('trava de produção não barra pre-prod / non-prod', () => {
  it('reconhece produção e deixa passar os que dizem que não são', async () => {
    const { looksLikeProduction } = await import('./mcpTools');
    for (const name of ['PROD', 'B2B - prd', 'production', 'Produção', 'api-prod']) expect(looksLikeProduction(name), name).toBe(true);
    for (const name of ['pre-prod', 'Pre Prod', 'non-prod', 'nonprod', 'não-prod', '5by5', 'product-dev', 'preprod']) expect(looksLikeProduction(name), name).toBe(false);
  });
});

describe('explain_failure e get_last_run: o passo certo, a linha da tabela e o flow', () => {
  it('o startAt sugerido é a posição na PASTA, não no run guardado', async () => {
    // A pasta tem um passo que o run da tela não rodou (desmarcado no checklist).
    const tree = [folder('f', 'Flow', [req('s', 'Setup'), req('a', 'Login'), req('b', 'Order'), req('c', 'Checkout')])];
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctxOf(tree));
    expect(out.step).toMatchObject({ position: 3, of: 4, name: 'Order' });
    expect(out.hint).toContain('"startAt": 3');
    // E o número leva mesmo ao Order (antes, startAt 2 refazia o Login).
    const rerun: any = await executeMcpTool('run_collection', { folderId: 'f', startAt: 3, stopAfter: 3 }, ctxOf(tree));
    expect(rerun.steps.map((s: any) => s.request)).toEqual(['Order']);
  });

  it('diz a linha da tabela e o flow; com linha de dados, não sugere o run_collection', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const stored = {
      collectionId: 'us', collectionName: 'US', finishedAt: '2026-11-27T10:00:00Z',
      entries: [
        {
          id: 'b-1', itemId: 'b', iteration: 1, rowIndex: 6, rowLabel: 'passport inválido', name: 'Order', state: 'success',
          outcome: { status: 'success', httpStatus: 500, responseTime: 3, tests: [], logs: [], variablesSet: [] },
        },
      ],
    };
    (loadLastRun as any).mockResolvedValueOnce(stored).mockResolvedValueOnce(stored);
    const tree = [folder('us', 'US', [folder('f1', 'Cenário 01', [req('a', 'Login'), req('b', 'Order')]), folder('f2', 'Cenário 02', [req('c', 'Login')])])];
    const explained: any = await executeMcpTool('explain_failure', { folderId: 'us' }, ctxOf(tree));
    expect(explained.step).toMatchObject({ dataRow: 'passport inválido', flow: 'Cenário 01' });
    expect(explained.hint).not.toContain('startAt');
    expect(explained.hint).toMatch(/data file/);
    const last: any = await executeMcpTool('get_last_run', { folderId: 'us' }, ctxOf(tree));
    expect(last.requests[0]).toMatchObject({ dataRow: 'passport inválido', flow: 'Cenário 01' });
  });
});

describe('explain_failure: startAt só quando o environment ainda tem o que o run gravou', () => {
  const tree = () => [
    folder('f', 'Flow', [
      req('a', 'Order', { scripts: { preRequest: '', postResponse: 'pm.environment.set("recordLocator", pm.response.json().rl)' } }),
      req('c', 'Cancel', { url: '{{base}}/orders/{{recordLocator}}/cancel' }),
    ]),
  ];
  const storedRun = async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'f', collectionName: 'Flow', finishedAt: '2026-11-30T10:00:00Z',
      entries: [
        { id: 'e1', itemId: 'a', iteration: 1, name: 'Order', state: 'success', outcome: { status: 'success', httpStatus: 201, responseTime: 1, tests: [], logs: [], variablesSet: [{ key: 'recordLocator', value: 'NOVO123', phase: 'post-response' }] } },
        { id: 'e2', itemId: 'c', iteration: 1, name: 'Cancel', state: 'success', outcome: { status: 'success', httpStatus: 500, responseTime: 1, tests: [], logs: [], variablesSet: [] } },
      ],
    });
  };

  it('run Isolated (o environment tem o recordLocator de outra reserva): refazer do passo que o produz', async () => {
    await storedRun();
    const ctx = ctxOf(tree());
    (ctx.environments[0] as any).values.push({ key: 'recordLocator', value: 'ANTIGO999', enabled: true });
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctx);
    // Antes: "re-run only from this step … startAt: 2" — o Cancel cancelaria a reserva ANTIGO999.
    expect(out.hint).toMatch(/Do NOT re-run only from this step/);
    expect(out.hint).toContain('{{recordLocator}}');
    expect(out.hint).toContain('"startAt": 1} (Order)');
    // Só o nome da variável, nunca o valor.
    expect(out.hint).not.toContain('ANTIGO999');
    expect(out.hint).not.toContain('NOVO123');
  });

  it('o environment tem o valor do run: continua refazendo só do passo que falhou', async () => {
    await storedRun();
    const ctx = ctxOf(tree());
    (ctx.environments[0] as any).values.push({ key: 'recordLocator', value: 'NOVO123', enabled: true });
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, ctx);
    expect(out.hint).toMatch(/re-run only from this step: run_collection with \{"folderId": "f", "startAt": 2\}/);
  });
});

describe('melhorias do MCP (30/11)', () => {
  const stored = (extra: Record<string, unknown> = {}) => ({
    collectionId: 'f', collectionName: 'Flow', finishedAt: '2026-11-30T10:00:00Z',
    entries: [{ id: 'e1', itemId: 'a', iteration: 1, name: 'Login', state: 'success', outcome: { status: 'success', httpStatus: 200, responseTime: 1, tests: [], logs: [], variablesSet: [], fullResponseBody: 'y'.repeat(2000) } }],
    ...extra,
  });

  it('get_last_run: a nota diz o tamanho que de fato veio (o corte mínimo é 500)', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    (loadLastRun as any).mockResolvedValueOnce(stored());
    const out: any = await executeMcpTool('get_last_run', { folderId: 'f', maxBodyChars: 100 }, ctxOf(flow()));
    expect(out.requests[0].responseBody).toHaveLength(500);
    // Antes: "Cut at 100 of 2000" com 500 caracteres no corpo.
    expect(out.requests[0].responseBodyNote).toMatch(/^Cut at 500 of 2000 characters/);
  });

  it('run Isolated: get_last_run e explain_failure dizem isso', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    (loadLastRun as any).mockResolvedValueOnce(stored({ isolated: true }));
    const last: any = await executeMcpTool('get_last_run', { folderId: 'f' }, ctxOf(flow()));
    expect(last.isolated).toBe(true);
    expect(last.isolatedNote).toMatch(/NOT in the environment/);
    (loadLastRun as any).mockResolvedValueOnce(stored());
    const normal: any = await executeMcpTool('get_last_run', { folderId: 'f' }, ctxOf(flow()));
    expect(normal.isolated).toBeUndefined();
  });

  it('update_request com "name" renomeia (antes: "Nothing to change")', async () => {
    const ctx = ctxOf(flow());
    const renameSpy = vi.fn(async () => {});
    ctx.renameCollectionItem = renameSpy;
    const out: any = await executeMcpTool('update_request', { requestId: 'b', name: '12 - Order/{recordLocator} v1 (conferência final)' }, ctx);
    expect(out).toMatchObject({ ok: true, name: '12 - Order/{recordLocator} v1 (conferência final)', previousName: 'Order', changed: ['name'] });
    expect(renameSpy).toHaveBeenCalledWith('b', '12 - Order/{recordLocator} v1 (conferência final)');
    expect(ctx.updateCollectionItem).not.toHaveBeenCalled();

    // Nome e url juntos: as duas coisas.
    const both: any = await executeMcpTool('update_request', { requestId: 'c', name: 'Checkout v2', url: '{{base}}/v2' }, ctx);
    expect(both.changed).toEqual(['name', 'url']);
    expect(ctx.updateCollectionItem).toHaveBeenCalledTimes(1);

    // Mesmo nome: nada a fazer, sem erro.
    const same: any = await executeMcpTool('update_request', { requestId: 'a', name: 'Login' }, ctx);
    expect(same).toMatchObject({ ok: true, changed: [], note: 'The request already had this name.' });
    await expect(executeMcpTool('update_request', { requestId: 'a', name: '  ' }, ctx)).rejects.toThrow(/name cannot be empty/);
  });

  it('update_requests também renomeia', async () => {
    const ctx = ctxOf(flow());
    const renameSpy = vi.fn(async () => {});
    ctx.renameCollectionItem = renameSpy;
    const out: any = await executeMcpTool('update_requests', { updates: [{ requestId: 'a', name: '01 - Login' }, { requestId: 'b', url: '{{base}}/o' }] }, ctx);
    expect(out.updated).toEqual([
      { requestId: 'a', name: '01 - Login', changed: ['name'] },
      { requestId: 'b', name: 'Order', changed: ['url'] },
    ]);
    expect(renameSpy).toHaveBeenCalledWith('a', '01 - Login');
    expect(ctx.updateCollectionItem).toHaveBeenCalledTimes(1);
  });

  it('list_flow_recipes já diz o próximo passo na primeira resposta', async () => {
    const out: any = await executeMcpTool('list_flow_recipes', {}, ctxOf(flow()));
    expect(Object.keys(out)[0]).toBe('next');
    expect(out.next).toMatch(/get_flow_recipe .*do not call it again/);
    expect(out.recipes.length).toBeGreaterThan(0);
  });
});

describe('sem segredo no console, na resposta da aba e nos trechos da busca (30/11)', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456';

  it('get_console_logs: URL com ?api_key=, JWT, valor de variável secreta e Bearer saem mascarados', async () => {
    const ctx = ctxOf(flow());
    (ctx.environments[0] as any).values.push({ key: 'subscriptionKey', value: 'chave-secreta-123456', enabled: true });
    ctx.consoleLogs = [
      { level: 'error', message: 'GET https://api/x?api_key=SEGREDO987654 — HTTP 401', timestamp: 1, requestName: 'Order', source: 'system' } as any,
      { level: 'log', message: `token=${jwt}`, timestamp: 2, source: 'script' } as any,
      { level: 'log', message: 'key chave-secreta-123456', detail: 'Authorization: Bearer abcdefghijklmnop', timestamp: 3, source: 'script' } as any,
    ];
    const out: any = await executeMcpTool('get_console_logs', {}, ctx);
    const text = JSON.stringify(out);
    for (const secret of ['SEGREDO987654', jwt, 'chave-secreta-123456', 'abcdefghijklmnop']) expect(text).not.toContain(secret);
    expect(out.entries[2].message).toBe('key {{subscriptionKey}}');
    expect(out.entries[0].message).toContain('GET https://api/x?api_key=');
  });

  it('get_response: o access_token do body e o cookie de sessão não vão pro agente; o número grande vem inteiro', async () => {
    const ctx = ctxOf(flow());
    (ctx.environments[0] as any).values.push({ key: 'msal', value: jwt, enabled: true });
    const raw = `{"access_token":"${jwt}","bookingId":98765432109876543210,"total":99.90}`;
    ctx.tabs = [{ id: 'a', name: 'Login', response: { status: 200, headers: { 'set-cookie': 'session=abcdef123456; HttpOnly', 'content-type': 'application/json' }, parsedBody: JSON.parse(raw), rawBody: raw } } as any];
    ctx.activeTabId = 'a';
    const out: any = await executeMcpTool('get_response', {}, ctx);
    expect(out.body).not.toContain(jwt);
    expect(out.headers['set-cookie']).toBe('•••');
    expect(out.headers['content-type']).toBe('application/json');
    // Antes: 98765432109876540000 e 99.9 (o JSON.parse arredondava).
    expect(out.body).toContain('"bookingId": 98765432109876543210');
    expect(out.body).toContain('"total": 99.90');
  });

  it('search_requests: segredo literal no body vira ••• no trecho', async () => {
    const tree = [folder('f', 'Flow', [req('a', 'Login', { body: '{"user":"ana","password":"Senha@Forte123","note":"login do teste"}', bodyType: 'raw' })])];
    const out: any = await executeMcpTool('search_requests', { query: 'login do teste' }, ctxOf(tree));
    expect(out.matches[0].snippet).toContain('"password":"•••"');
    expect(out.matches[0].snippet).not.toContain('Senha@Forte123');
  });

  it('set_request_script: script que não compila é recusado e nada muda', async () => {
    const ctx = ctxOf(flow());
    await expect(
      executeMcpTool('set_request_script', { requestId: 'a', phase: 'postResponse', code: 'pm.test("x", () => { pm.expect(1).to.eql(1) ' }, ctx)
    ).rejects.toThrow(/Post-response script does not compile: .*Nothing was changed/);
    expect(ctx.setRequestScript).not.toHaveBeenCalled();
    await executeMcpTool('set_request_script', { requestId: 'a', phase: 'postResponse', code: 'pm.test("x", () => {})' }, ctx);
    expect(ctx.setRequestScript).toHaveBeenCalledTimes(1);
  });
});

describe('run_collection grava o run, recusa repetir e diz de onde refazer (30/11)', () => {
  const runtime = (sameCallSecondsAgo?: number) =>
    ({ appVersion: 't', port: 1, token: 'current', previousTokenAcceptedUntil: null, otherInstancePort: null, sessions: 1, recentErrors: [], sameCallSecondsAgo }) as any;

  it('o run vira o "último run" da pasta, com todos os passos (os de fora do startAt pendentes)', async () => {
    const { saveLastRun } = await import('@/components/CollectionRunner/runHistory');
    (saveLastRun as any).mockClear();
    await executeMcpTool('run_collection', { folderId: 'f', startAt: 2 }, ctxOf(flow()));
    const stored = (saveLastRun as any).mock.calls.at(-1)[0];
    expect(stored).toMatchObject({ collectionId: 'f', collectionName: 'Flow', environmentName: '5by5', isolated: false });
    // Antes: nada era gravado — o get_last_run continuava sem run (ou com um run antigo da tela).
    expect(stored.entries.map((e: any) => `${e.name}:${e.state}`)).toEqual(['Login:pending', 'Order:success', 'Checkout:success']);
    expect(stored.entries[1]).toMatchObject({ id: 'b-1', itemId: 'b', iteration: 1 });
    expect(stored.entries[1].outcome).toBeDefined();
  });

  it('run_load_test também recusa repetir sem confirmRerun, antes de pegar token ou começar a carga', async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    (invoke as any).mockClear();
    const ctx = ctxOf(flow());
    ctx.mcp = runtime(30);
    // Antes: sem trava — cada repetição criava de novo centenas de reservas.
    await expect(executeMcpTool('run_load_test', { itemId: 'f' }, ctx)).rejects.toThrow(/run_load_test.*30 s ago.*confirmRerun: true/);
    expect(invoke).not.toHaveBeenCalled();
    const { MCP_TOOLS } = await import('./mcpTools');
    const tool = MCP_TOOLS.find(t => t.name === 'run_load_test')!;
    expect((tool.inputSchema as any).properties.confirmRerun).toBeDefined();
    expect(tool.description).toMatch(/creates them hundreds of times/);
    // errorRate é em %, não fração como no k6 (antes não dizia: "< 0.01" exigia zero falhas).
    const thresholdsDoc = (tool.inputSchema as any).properties.thresholds.description;
    expect(thresholdsDoc).toMatch(/errorRate in PERCENT 0–100/);
    expect(thresholdsDoc).toMatch(/in milliseconds/);
  });

  it('run_load_test valida vus/duração/iterações ANTES de pegar token e gravar no environment', async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const [bad, message] of [
      [{ vus: 2.5 }, /vus must be a whole number between 1 and 2000/],
      [{ vus: 5000 }, /vus must be a whole number between 1 and 2000/],
      // Fluxo de várias requests: limite do motor de fluxo (antes só o Rust recusava, depois do login).
      [{ vus: 600 }, /at most 500 VUs run at the same time \(got 600\)/],
      [{ durationSecs: 7200 }, /durationSecs must be a whole number between 1 and 3600/],
      [{ iterationsPerVu: 0.5 }, /iterationsPerVu must be a whole number between 1 and 100000/],
    ] as const) {
      (invoke as any).mockClear();
      const ctx = ctxOf(flow());
      await expect(executeMcpTool('run_load_test', { itemId: 'f', ...bad }, ctx)).rejects.toThrow(message);
      // Antes: o token era pedido (request real) e gravado, e só o Rust recusava.
      expect(invoke).not.toHaveBeenCalled();
      expect(ctx.applyEnvironmentChanges).not.toHaveBeenCalled();
    }
  });

  it('run_load_test soma os VUs de outro teste em andamento ANTES do login', async () => {
    // Antes: só o start recusava, depois do token pedido e gravado.
    const { invoke } = await import('@tauri-apps/api/core');
    (invoke as any).mockClear();
    (invoke as any).mockImplementationOnce(async (cmd: string) => (cmd === 'load_test_flow_vus_in_use' ? 400 : undefined));
    const ctx = ctxOf(flow());
    await expect(executeMcpTool('run_load_test', { itemId: 'f', vus: 200 }, ctx)).rejects.toThrow(/running with 400 VUs.*this one needs 200/);
    expect((invoke as any).mock.calls.map((c: any[]) => c[0])).toEqual(['load_test_flow_vus_in_use']);
    expect(ctx.applyEnvironmentChanges).not.toHaveBeenCalled();
  });

  it('a mesma chamada logo depois é recusada sem confirmRerun (run_collection e run_request)', async () => {
    const ctx = ctxOf(flow());
    ctx.mcp = runtime(30);
    await expect(executeMcpTool('run_collection', { folderId: 'f' }, ctx)).rejects.toThrow(/30 s ago.*creates the data again.*confirmRerun: true/);
    await expect(executeMcpTool('run_request', { requestId: 'a' }, ctx)).rejects.toThrow(/confirmRerun/);
    const ok: any = await executeMcpTool('run_collection', { folderId: 'f', confirmRerun: true }, ctx);
    expect(ok.completed).toBe(3);
    ctx.mcp = runtime(300);
    expect(((await executeMcpTool('run_collection', { folderId: 'f' }, ctx)) as any).completed).toBe(3);
    ctx.mcp = runtime(undefined);
    expect(((await executeMcpTool('run_collection', { folderId: 'f' }, ctx)) as any).completed).toBe(3);
  });

  it('com falha, o resultado já diz de onde refazer — e no Isolated, do passo que produz o que falta', async () => {
    const tree = [
      folder('f', 'Flow', [
        req('a', 'Login'),
        req('b', 'Order', { scripts: { preRequest: '', postResponse: 'pm.environment.set("recordLocator", "X")' } }),
        req('c', 'Cancel', { url: '{{base}}/orders/{{recordLocator}}/cancel' }),
      ]),
    ];
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>) => {
      const out = await real(item, env);
      if (item.id === 'b') return { ...out, envAfter: { ...env, recordLocator: 'NOVO' }, variablesSet: [{ key: 'recordLocator', value: 'NOVO', phase: 'post-response' }] };
      if (item.id === 'c') return { ...out, httpStatus: 500 };
      return out;
    });
    try {
      const normal: any = await executeMcpTool('run_collection', { folderId: 'f', isolated: false }, ctxOf(tree));
      expect(normal.nextStep).toMatch(/re-run only from it: run_collection with \{"folderId": "f", "startAt": 3\}/);
      const isolated: any = await executeMcpTool('run_collection', { folderId: 'f', isolated: true }, ctxOf(tree));
      expect(isolated.nextStep).toMatch(/Isolated.*"startAt": 2\} \(Order\)/);
      (runCollectionRequest as any).mockImplementation(real);
      const passed: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctxOf(tree));
      expect(passed.nextStep).toBeUndefined();
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
    }
  });

  it('get_example: o token do body salvo não vai pro agente', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456';
    const login = { ...req('a', 'Login'), item: [{ id: 'ex', name: '200 OK', type: 'example', request: (req('a', 'Login') as any).request, example: { code: 200, status: 'OK', headers: [], body: `{"access_token":"${jwt}","expires_in":3600}` } }] } as any;
    const out: any = await executeMcpTool('get_example', { exampleId: 'ex' }, ctxOf([folder('f', 'Flow', [login])]));
    expect(out.response.body).not.toContain(jwt);
    expect(out.response.body).toContain('"expires_in":3600');
  });

  it('update_request com campo que não existe: diz qual e onde ele vai, e nada muda', async () => {
    const ctx = ctxOf(flow());
    await expect(executeMcpTool('update_request', { requestId: 'a', script: 'x', url: '{{base}}/y' }, ctx)).rejects.toThrow(
      /Unknown field\(s\): "script" \(use preRequestScript \/ postResponseScript, or set_request_script\).*Nothing was changed/
    );
    expect(ctx.updateCollectionItem).not.toHaveBeenCalled();
  });
});

describe('cancelamento pelo cliente e segredo em docs/listas (30/11)', () => {
  it('run_collection cancelado: não começa o passo seguinte', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    const abort = new AbortController();
    const sent: string[] = [];
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>, options?: any) => {
      sent.push(item.name);
      // O cliente cancela enquanto o Order está no ar.
      if (item.id === 'b') abort.abort();
      expect(options?.signal).toBe(abort.signal);
      return real(item, env);
    });
    try {
      const ctx = { ...ctxOf(flow()), signal: abort.signal };
      const out: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctx);
      // Antes: o Checkout rodava mesmo com o cliente tendo desistido.
      expect(sent).toEqual(['Login', 'Order']);
      expect(out.stopped).toMatch(/Cancelled by the client/);
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
    }
  });

  it('set_folder_docs recusa segredo literal; {{variável}} passa', async () => {
    const ctx = ctxOf(flow());
    await expect(
      executeMcpTool('set_folder_docs', { folderId: 'f', description: 'Login com Authorization: Bearer abcdefghijklmnop123' }, ctx)
    ).rejects.toThrow(/looks like a real secret.*Nothing was changed/);
    expect(ctx.updateCollectionItem).not.toHaveBeenCalled();
    await executeMcpTool('set_folder_docs', { folderId: 'f', description: 'Login com Authorization: Bearer {{token}}' }, ctx);
    expect(ctx.updateCollectionItem).toHaveBeenCalledTimes(1);
  });

  it('list_requests e list_folders mascaram segredo literal da URL e da doc', async () => {
    const tree = [{ ...folder('f', 'Flow', [req('a', 'Login', { url: 'https://api/x?api_key=SEGREDO987654&lang=pt' })]), description: 'senha: {"password":"Senha@123"}' } as any];
    const requests: any = await executeMcpTool('list_requests', {}, ctxOf(tree));
    expect(requests.requests[0].url).toBe('https://api/x?api_key=•••&lang=pt');
    const folders: any = await executeMcpTool('list_folders', {}, ctxOf(tree));
    expect(folders.folders[0].description).not.toContain('Senha@123');
  });
});

describe('execuções sem segredo literal (o que não passou por variável)', () => {
  it('run_request: token opaco no body, api_key literal na URL e Bearer no console saem mascarados', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    (runCollectionRequest as any).mockImplementationOnce(async (item: any, env: any) => ({
      ...(await real(item, env)),
      resolvedUrl: 'https://api/login?api_key=LITERAL123456&lang=pt',
      fullResponseBody: '{"access_token":"opaque-token-1234567890","refresh_token":"r-0987654321","user":"ana"}',
      logs: [{ level: 'log', message: 'Authorization: Bearer opaque-token-1234567890', phase: 'post-response' }],
    }));
    const out: any = await executeMcpTool('run_request', { requestId: 'a' }, ctxOf(flow()));
    const text = JSON.stringify(out);
    // Antes: os três saíam inteiros (só o get_response limpava).
    for (const secret of ['opaque-token-1234567890', 'r-0987654321', 'LITERAL123456']) expect(text).not.toContain(secret);
    // A estrutura fica: dá pra escrever asserção.
    expect(out.body).toContain('"user":"ana"');
    expect(out.resolvedUrl).toBe('https://api/login?api_key=•••&lang=pt');
  });
});

describe('desempenho: respostas menores e escrita sem espera à toa (01/12)', () => {
  it('list_requests em páginas: 100 por padrão, com total e o offset da próxima', async () => {
    const many = Array.from({ length: 130 }, (_, i) => req(`q${i}`, `Request ${i}`));
    const ctx = ctxOf([folder('w', 'Workspace', many)]);
    const first: any = await executeMcpTool('list_requests', {}, ctx);
    expect(first.total).toBe(130);
    expect(first.requests).toHaveLength(100);
    expect(first.note).toMatch(/Showing 1–100 of 130.*offset: 100/);
    const second: any = await executeMcpTool('list_requests', { offset: 100 }, ctx);
    expect(second.requests.map((r: any) => r.name)[0]).toBe('Request 100');
    expect(second.requests).toHaveLength(30);
    expect(second.note).toBeUndefined();
    // Com folderId o teto é maior: um flow inteiro, na ordem.
    const inFolder: any = await executeMcpTool('list_requests', { folderId: 'w' }, ctx);
    expect(inFolder.requests).toHaveLength(130);
  });

  it('run_collection sem detail: flow longo vem resumido (com aviso); curto continua completo', async () => {
    const long = [folder('f', 'Flow', Array.from({ length: 12 }, (_, i) => req(`s${i}`, `Passo ${i}`)))];
    const out: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctxOf(long));
    expect(out.detailNote).toMatch(/Summarized \(more than 10 steps\).*detail: "full"/);
    // Passo que passou: uma linha (sem logs nem corpo).
    expect(out.steps[0].logs).toBeUndefined();
    const full: any = await executeMcpTool('run_collection', { folderId: 'f', detail: 'full', confirmRerun: true }, ctxOf(long));
    expect(full.detailNote).toBeUndefined();
    expect(full.steps[0].logs).toBeDefined();
    const short: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctxOf(flow()));
    expect(short.detailNote).toBeUndefined();
    expect(short.steps[0].logs).toBeDefined();
  });
});

describe('get_last_run resumido, prompts e status com cliente desatualizado (01/12)', () => {
  it('get_last_run de run longo: quem passou numa linha; full: true traz tudo', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const steps = Array.from({ length: 12 }, (_, i) => ({
      id: `e${i}`, itemId: `s${i}`, iteration: 1, name: `Passo ${i}`, state: 'success',
      outcome: { status: 'success', httpStatus: i === 5 ? 500 : 200, responseTime: 1, tests: [], logs: [], variablesSet: [], fullResponseBody: '{"ok":true}' },
    }));
    const stored = { collectionId: 'f', collectionName: 'Flow', finishedAt: '2026-12-01T10:00:00Z', entries: steps };
    (loadLastRun as any).mockResolvedValueOnce(stored);
    const summarized: any = await executeMcpTool('get_last_run', { folderId: 'f' }, ctxOf(flow()));
    expect(summarized.detailNote).toMatch(/Summarized.*full: true/);
    expect(summarized.requests[0]).toEqual({ name: 'Passo 0', iteration: 1, status: 200, verdict: 'passed', tests: '0/0' });
    // A que falhou vem completa.
    expect(summarized.requests[5].responseBody).toBe('{"ok":true}');
    (loadLastRun as any).mockResolvedValueOnce(stored);
    const full: any = await executeMcpTool('get_last_run', { folderId: 'f', full: true }, ctxOf(flow()));
    expect(full.detailNote).toBeUndefined();
    expect(full.requests[0].responseBody).toBe('{"ok":true}');
  });

  it('prompt com argumento que não é texto não quebra', () => {
    const out = getPrompt('criar_fluxo', { pedido: 42 as unknown as string });
    expect(out.messages[0].content.text).toContain('42');
  });
});

describe('valor mascarado ("•••") não volta pra request (01/12)', () => {
  it('URL do list_requests com api_key=•••: o update_request mantém a chave real', async () => {
    const tree = [folder('f', 'Flow', [req('a', 'Login', { url: 'https://api/x?api_key=REAL123456&lang=pt' })])];
    const ctx = ctxOf(tree);
    const listed: any = await executeMcpTool('list_requests', {}, ctx);
    expect(listed.requests[0].url).toContain('api_key=•••');
    await executeMcpTool('update_request', { requestId: 'a', url: listed.requests[0].url.replace('lang=pt', 'lang=en') }, ctx);
    // Antes: api_key=••• era salvo e a chave se perdia.
    expect((ctx.updateCollectionItem as any).mock.calls.at(-1)[1].request.url).toBe('https://api/x?api_key=REAL123456&lang=en');
  });

  it('••• em outro campo (body, ou parâmetro que não existia) é recusado e nada muda', async () => {
    const tree = [folder('f', 'Flow', [req('a', 'Login', { url: 'https://api/x' })])];
    const ctx = ctxOf(tree);
    await expect(executeMcpTool('update_request', { requestId: 'a', body: '{"password":"•••"}' }, ctx)).rejects.toThrow(
      /"body" contains "•••".*not the real one.*Nothing was changed/
    );
    await expect(executeMcpTool('update_request', { requestId: 'a', url: 'https://api/x?token=•••' }, ctx)).rejects.toThrow(/"url" contains "•••"/);
    await expect(executeMcpTool('create_request', { folderId: 'f', name: 'Novo', url: 'https://api/y', body: '{"password":"•••"}' }, ctx)).rejects.toThrow(/contains "•••"/);
    expect(ctx.updateCollectionItem).not.toHaveBeenCalled();
    expect(ctx.addCollectionItem).not.toHaveBeenCalled();
  });

  it('validate_flow acusa ••• já salvo numa request', async () => {
    const tree = [folder('f', 'Flow', [req('a', 'Login', { url: 'https://api/x?api_key=•••' })])];
    const out: any = await executeMcpTool('validate_flow', { folderId: 'f' }, ctxOf(tree));
    const problem = out.steps[0].problems.find((p: any) => p.code === 'masked-value');
    expect(problem).toMatchObject({ level: 'error' });
    expect(problem.message).toMatch(/^url contains "•••"/);
  });

  it('get_request com id de pasta ou de exemplo explica o que usar', async () => {
    await expect(executeMcpTool('get_request', { requestId: 'f' }, ctxOf(flow()))).rejects.toThrow(/is a folder.*list_requests.*"folderId": "f"/);
    const login = { ...req('a', 'Login'), item: [{ id: 'ex', name: '200 OK', type: 'example', example: { code: 200, body: '{}' } }] } as any;
    await expect(executeMcpTool('get_request', { requestId: 'ex' }, ctxOf([folder('f', 'Flow', [login])]))).rejects.toThrow(/Saved Example.*get_example/);
  });
});

describe('trava do "•••" em todas as ferramentas que escrevem', () => {
  it('set_request_script e o bodyPatch de suíte também recusam (antes gravavam)', async () => {
    const ctx = ctxOf(flow());
    await expect(
      executeMcpTool('set_request_script', { requestId: 'a', phase: 'preRequest', code: 'pm.environment.set("apiKey", "•••")' }, ctx)
    ).rejects.toThrow(/"code" contains "•••".*Nothing was changed/);
    expect(ctx.setRequestScript).not.toHaveBeenCalled();
    const base = req('a', 'Login', { body: '{"user":"ana","password":"Real@123"}', bodyType: 'raw' });
    const ctx2 = ctxOf([folder('f', 'Flow', [base])]);
    await expect(
      executeMcpTool('create_flow', { name: 'Suite', parentFolderId: 'f', steps: [{ copyFrom: 'a', name: 'C-01', bodyPatch: { password: '•••' } }] }, ctx2)
    ).rejects.toThrow(/"steps\[0\]\.bodyPatch\.password" contains "•••"/);
    expect(ctx2.addCollectionItem).not.toHaveBeenCalled();
  });

  it('na URL continua mantendo o valor real (a trava central deixa a URL de fora)', async () => {
    const ctx = ctxOf([folder('f', 'Flow', [req('a', 'Login', { url: 'https://api/x?api_key=REAL123456' })])]);
    await executeMcpTool('update_request', { requestId: 'a', url: 'https://api/x?api_key=•••&v=2' }, ctx);
    expect((ctx.updateCollectionItem as any).mock.calls.at(-1)[1].request.url).toBe('https://api/x?api_key=REAL123456&v=2');
  });
});

describe('get_last_run com newerThan', () => {
  it('sem run mais novo: newRun false (em vez do mesmo run); com run novo, o run', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const stored = { collectionId: 'f', collectionName: 'Flow', finishedAt: '2026-12-01T10:00:00Z', entries: [] };
    (loadLastRun as any).mockResolvedValueOnce(stored);
    const same: any = await executeMcpTool('get_last_run', { folderId: 'f', newerThan: '2026-12-01T10:00:00Z' }, ctxOf(flow()));
    expect(same).toMatchObject({ newRun: false, finishedAt: '2026-12-01T10:00:00Z' });
    expect(same.note).toMatch(/Ask the user to run the flow/);
    (loadLastRun as any).mockResolvedValueOnce({ ...stored, finishedAt: '2026-12-01T10:07:00Z' });
    const fresh: any = await executeMcpTool('get_last_run', { folderId: 'f', newerThan: '2026-12-01T10:00:00Z' }, ctxOf(flow()));
    expect(fresh.newRun).toBeUndefined();
    expect(fresh.finishedAt).toBe('2026-12-01T10:07:00Z');
    await expect(executeMcpTool('get_last_run', { folderId: 'f', newerThan: 'ontem' }, ctxOf(flow()))).rejects.toThrow(/ISO date/);
  });
});

describe('run_collection resumido: contadores do summary', () => {
  it('stepsWithoutTests conta certo também no modo resumido (antes: os que passaram sem teste ficavam de fora)', async () => {
    const long = [folder('f', 'Flow', Array.from({ length: 12 }, (_, i) => req(`s${i}`, `Passo ${i}`)))];
    const out: any = await executeMcpTool('run_collection', { folderId: 'f' }, ctxOf(long));
    expect(out.detailNote).toBeDefined();
    expect(out.stepsWithoutTests).toBe(12);
  });
});

describe('motivo da falha: HTTP antes do erro de script', () => {
  it('400 + produtor quebrando: o motivo começa pelo 400 e pelo código da notificação', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    (runCollectionRequest as any).mockImplementationOnce(async (item: any, env: any) => ({
      ...(await real(item, env)), httpStatus: 400, scriptError: "Post-response script error: TypeError: cannot read property 'number' of undefined",
      fullResponseBody: '{"notifications":[{"code":"Quote.Invalid"}]}',
    }));
    const out: any = await executeMcpTool('run_request', { requestId: 'a' }, ctxOf(flow()));
    // Antes: "Script error: … TypeError" — o 400 sumia.
    expect(out.failureReason).toMatch(/^HTTP 400 \(Quote\.Invalid\) — and then the script failed reading the response: .*TypeError/);
  });

  it('200 com script quebrando continua "Script error"', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    (runCollectionRequest as any).mockImplementationOnce(async (item: any, env: any) => ({ ...(await real(item, env)), httpStatus: 200, scriptError: 'Post-response script error: x is not defined' }));
    const out: any = await executeMcpTool('run_request', { requestId: 'a' }, ctxOf(flow()));
    expect(out.failureReason).toMatch(/^Script error: /);
  });
});

describe('prompts prontos seguem o que as ferramentas dizem', () => {
  it('investigar_falha manda refazer como o hint do explain_failure diz (antes: sempre do passo que falhou)', () => {
    const text = getPrompt('investigar_falha', {}).messages[0].content.text;
    expect(text).not.toMatch(/re-run only from the failing step/);
    expect(text).toMatch(/exactly as explain_failure's "hint" says/);
  });

  it('criar_fluxo manda listar também as variáveis vazias (emptyVariables), sem pedir valor', () => {
    const text = getPrompt('criar_fluxo', { pedido: 'reserva paga' }).messages[0].content.text;
    expect(text).toMatch(/emptyVariables/);
    expect(text).toMatch(/never ask for their values/);
  });
});

describe('get_last_run e explain_failure usam o environment do RUN', () => {
  async function setup() {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    const run = structuredClone(await (loadLastRun as any)('f'));
    run.environmentName = '5by5';
    run.entries[1].outcome.responseBodySnippet = '{"echo":"SenhaDoRun123"}';
    (loadLastRun as any).mockResolvedValueOnce(run);
    const ctx = ctxOf(flow());
    // O run foi no 5by5 (com a senha); agora o usuário está no dev, que não a tem.
    ctx.environments = [
      { id: 'e1', name: '5by5', values: [{ key: 'base', value: 'x', enabled: true }, { key: 'b2bPassword', value: 'SenhaDoRun123', enabled: true }] } as any,
      { id: 'e2', name: 'dev', values: [{ key: 'base', value: 'y', enabled: true }] } as any,
    ];
    ctx.activeEnvironmentName = 'dev';
    return ctx;
  }

  it('explain_failure mascara o segredo do environment do run e sugere refazer nele', async () => {
    const out: any = await executeMcpTool('explain_failure', { folderId: 'f' }, await setup());
    // Antes: mascarava pelo "dev" — a senha do 5by5 chegava ao agente.
    expect(JSON.stringify(out)).not.toContain('SenhaDoRun123');
    expect(out.hint).toMatch(/"environment": "5by5"/);
  });

  it('get_last_run também', async () => {
    const out: any = await executeMcpTool('get_last_run', { folderId: 'f', full: true }, await setup());
    expect(JSON.stringify(out)).not.toContain('SenhaDoRun123');
  });
});

describe('run_collection: o refazer sugerido leva o environment pedido', () => {
  it('rodou no "5by5" com o "dev" selecionado: o nextStep inclui "environment": "5by5"', async () => {
    const { runCollectionRequest } = await import('@/components/CollectionRunner/runCollectionRequest');
    (runCollectionRequest as any).mockImplementationOnce(async (item: any, env: Record<string, string>) => ({
      itemId: item.id, status: 'error', errorMessage: 'connection refused', tests: [], envAfter: env, logs: [], variablesSet: [],
    }));
    const ctx = ctxOf(flow());
    ctx.environments = [...ctx.environments, { id: 'd', name: 'dev', values: [] } as any];
    ctx.activeEnvironmentName = 'dev';
    const out: any = await executeMcpTool('run_collection', { folderId: 'f', environment: '5by5' }, ctx);
    // Antes: sem o environment — o refazer rodaria no "dev".
    expect(out.nextStep).toMatch(/"startAt": 1, "environment": "5by5"/);
  });
});

describe('permissões: simulação não é edição', () => {
  it('com "Editar a árvore" desligado, o dryRun da receita passa; criar de verdade continua recusado', () => {
    const off = { edit: false, run: true };
    // Antes: recusado — o agente nem conseguia mostrar o plano ao usuário.
    expect(permissionDenial('create_flow_from_recipe', off, { id: 'x', dryRun: true })).toBeNull();
    expect(permissionDenial('create_flow_from_recipe', off, { id: 'x' })).toMatch(/Edit the tree/);
    expect(permissionDenial('create_flow', off, { dryRun: true })).toMatch(/Edit the tree/);
  });
});

describe('get_last_run e explain_failure aceitam caminho ou nome da pasta', () => {
  it('"Flow" (nome) e o id acham o mesmo run; pasta que não existe mais usa o valor como veio', async () => {
    const { loadLastRun } = await import('@/components/CollectionRunner/runHistory');
    (loadLastRun as any).mockClear();
    await executeMcpTool('explain_failure', { folderId: 'Flow' }, ctxOf(flow()));
    await executeMcpTool('get_last_run', { folderId: 'Flow' }, ctxOf(flow()));
    // Antes: procurava o run pela chave "Flow" e respondia "No stored run".
    expect((loadLastRun as any).mock.calls.map((c: any[]) => c[0])).toEqual(['f', 'f']);
    (loadLastRun as any).mockClear();
    await executeMcpTool('get_last_run', { folderId: 'pasta-apagada-id' }, ctxOf(flow())).catch(() => undefined);
    expect((loadLastRun as any).mock.calls[0][0]).toBe('pasta-apagada-id');
  });
});

describe('run_load_test confere os thresholds antes do token', () => {
  it('métrica, operador, valor e quantidade inválidos são recusados sem login nem gravação', async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const [thresholds, message] of [
      [[{ metric: 'p95ms', operator: '<', value: 800 }], /thresholds\[0\]\.metric "p95ms" is not one of p50, p90, p95, p99, avg, min, max, errorRate, rps/],
      [[{ metric: 'p95', operator: 'less than', value: 800 }], /thresholds\[0\]\.operator "less than" is not one of <, <=, >, >=/],
      [[{ metric: 'p95', operator: '<', value: 'oitocentos' }], /thresholds\[0\]\.value must be a number/],
      [Array.from({ length: 11 }, () => ({ metric: 'p95', operator: '<', value: 1 })), /at most 10 thresholds/],
    ] as const) {
      (invoke as any).mockClear();
      const ctx = ctxOf(flow());
      await expect(executeMcpTool('run_load_test', { itemId: 'f', thresholds }, ctx)).rejects.toThrow(message);
      // Antes: o login era feito e o token gravado, e só o motor recusava.
      expect(invoke).not.toHaveBeenCalled();
      expect(ctx.applyEnvironmentChanges).not.toHaveBeenCalled();
    }
  });
});
