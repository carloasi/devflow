// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, type McpContext } from './mcpTools';
import { validateFlow } from './flowValidation';
import { copyRunnerMarks, loadAlwaysRun, loadStepDelays } from '@/components/CollectionRunner/runnerOptions';
import type { CollectionItem } from '@/app/types/CollectionItem';

// Cópia de flow com as marcas do Runner, e saltos (setNextRequest) que um
// rename ou nome errado quebrava calados.

const req = (id: string, name: string, postResponse = '', preRequest = '') =>
  ({
    id, name, type: 'request', method: 'POST',
    request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest, postResponse } },
  }) as unknown as CollectionItem;

function ctxOf(collections: CollectionItem[]): McpContext {
  const added: CollectionItem[] = [];
  return {
    workspace: 'w', collections, environments: [{ id: 'e', name: 'dev', values: [] } as any], activeEnvironmentName: 'dev',
    tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(async () => {}),
    addCollectionItem: vi.fn(async (_parent: string | null, node: CollectionItem) => { added.push(node); }),
    renameCollectionItem: vi.fn(async () => {}), setEnvironmentVariable: async () => {}, applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(async () => {}), moveCollectionItem: vi.fn(async () => {}), removeCollectionItem: vi.fn(async () => {}),
  };
}

const flow = () => ({ id: 'f', name: 'Flow 01', type: 'folder', item: [req('order', 'Order'), req('checkout', 'Checkout'), req('cancel', 'Cancel')] }) as CollectionItem;
const tree = () => [{ id: 'root', name: 'Flows', type: 'folder', item: [flow()] } as CollectionItem];

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('devflow_runner_always', JSON.stringify(['cancel']));
  localStorage.setItem('devflow_runner_delays', JSON.stringify({ checkout: 3000 }));
});

describe('copiar um flow leva as marcas do Runner (Always run e espera)', () => {
  it('copyRunnerMarks: só o que a origem tem; não sobrescreve o da cópia', () => {
    expect(copyRunnerMarks([['cancel', 'c2'], ['checkout', 'k2'], ['order', 'o2']])).toEqual({ alwaysRun: 1, waits: 1 });
    // Os campos ignorados na comparação vão junto com a cópia.
    localStorage.setItem('devflow_runner_compare_ignored', JSON.stringify({ order: ['at'] }));
    copyRunnerMarks([['order', 'o3']]);
    expect(JSON.parse(localStorage.getItem('devflow_runner_compare_ignored')!)).toEqual({ order: ['at'], o3: ['at'] });
    expect(loadAlwaysRun().has('c2')).toBe(true);
    expect(loadStepDelays().k2).toBe(3000);
    expect(loadAlwaysRun().has('o2')).toBe(false);
  });

  it('duplicate_folder: o Cancel da cópia é limpeza e o Checkout espera 3 s (antes: nenhum dos dois)', async () => {
    const out: any = await executeMcpTool('duplicate_folder', { folderId: 'f' }, ctxOf(tree()));
    const ids = Object.fromEntries(out.steps.map((s: any) => [s.name, s.id]));
    expect(loadAlwaysRun().has(ids.Cancel)).toBe(true);
    expect(loadStepDelays()[ids.Checkout]).toBe(3000);
    expect(out.runnerMarks).toMatchObject({ alwaysRun: 1, waits: 1 });
  });

  it('duplicate_request e o duplicateFrom do create_flow também', async () => {
    const one: any = await executeMcpTool('duplicate_request', { requestId: 'cancel' }, ctxOf(tree()));
    expect(loadAlwaysRun().has(one.requestId)).toBe(true);
    const ctx = ctxOf(tree());
    await executeMcpTool('create_flow', { name: 'Flow 02', parentFolderId: 'root', steps: [{ duplicateFrom: 'checkout' }, { duplicateFrom: 'cancel' }] }, ctx);
    const created = (ctx.addCollectionItem as any).mock.calls.at(-1)[1] as CollectionItem;
    const [checkout, cancel] = created.item!;
    expect(loadStepDelays()[checkout.id]).toBe(3000);
    expect(loadAlwaysRun().has(cancel.id)).toBe(true);
  });
});

describe('saltos do setNextRequest', () => {
  it('validate_flow: alvo que não é nome de passo é erro', () => {
    const report = validateFlow([req('a', '01 - Search'), req('b', '02 - Poll', 'pm.execution.setNextRequest("Search")')], []);
    const problem = report.steps[1].problems.find(p => p.code === 'next-request-target');
    expect(problem?.level).toBe('error');
    expect(problem?.message).toMatch(/setNextRequest\("Search"\) points to no step/);
    const ok = validateFlow([req('a', '01 - Search'), req('b', '02 - Poll', 'pm.execution.setNextRequest("01 - Search"); pm.execution.setNextRequest(null)')], []);
    expect(ok.steps[1].problems.some(p => p.code === 'next-request-target')).toBe(false);
  });

  it('validate_flow: variável lida por script sem ninguém gravar é aviso (um contador "|| 0" é legítimo)', () => {
    const report = validateFlow(
      [req('a', 'Search', 'pm.environment.set("attempt", Number(pm.environment.get("attempt") || 0) + 1)'), req('b', 'Pay', 'const id = pm.environment.get("orderId")')],
      []
    );
    // O próprio passo grava o que lê: não reclama.
    expect(report.steps[0].problems.filter(p => p.code === 'script-reads-missing')).toEqual([]);
    const missing = report.steps[1].problems.find(p => p.code === 'script-reads-missing');
    expect(missing).toMatchObject({ level: 'warning', variable: 'orderId' });
  });

  it('rename_item avisa quem salta pro nome antigo', async () => {
    const withJump = [{ id: 'root', name: 'Flows', type: 'folder', item: [{ id: 'f', name: 'Flow', type: 'folder', item: [req('s', 'Search'), req('p', 'Poll', 'pm.execution.setNextRequest("Search")')] }] } as CollectionItem];
    const out: any = await executeMcpTool('rename_item', { itemId: 's', name: '01 - Search' }, ctxOf(withJump));
    expect(out.warning).toMatch(/"Poll" call setNextRequest\("Search"\).*Update them to "01 - Search"/);
    const plain: any = await executeMcpTool('rename_item', { itemId: 'p', name: '02 - Poll' }, ctxOf(withJump));
    expect(plain.warning).toBeUndefined();
  });

  it('postman.setNextRequest (API antiga, o runtime aceita) também é conferido', async () => {
    const report = validateFlow([req('a', 'A', 'postman.setNextRequest("Nao existe");'), req('b', 'B')], []);
    // Antes: passava como ok e só quebrava no meio do run.
    expect(report.steps[0].problems.map(p => p.code)).toContain('next-request-target');
    const withJump = [{ id: 'root', name: 'Flows', type: 'folder', item: [{ id: 'f', name: 'Flow', type: 'folder', item: [req('s', 'Search'), req('p', 'Poll', "postman.setNextRequest('Search')")] }] } as CollectionItem];
    const out: any = await executeMcpTool('rename_item', { itemId: 's', name: '01 - Search' }, ctxOf(withJump));
    expect(out.warning).toMatch(/"Poll" call setNextRequest\("Search"\)/);
  });

  it('validate_flow numa pasta com vários flows: salto só vale dentro do flow (como no run)', async () => {
    const suite = [{ id: 'suite', name: 'Suite', type: 'folder', item: [
      req('tok', 'Token', 'pm.execution.setNextRequest("Y")'),
      { id: 'a', name: 'Flow A', type: 'folder', item: [req('x', 'X', 'pm.execution.setNextRequest("Y")'), req('z', 'Z', 'pm.execution.setNextRequest("X")')] },
      { id: 'b', name: 'Flow B', type: 'folder', item: [req('y', 'Y', 'pm.execution.setNextRequest("Token")')] },
    ] } as CollectionItem];
    const out: any = await executeMcpTool('validate_flow', { folderId: 'suite' }, ctxOf(suite));
    // Passo de flow não salta para a raiz (o run também não acha).
    expect(out.steps.find((s: any) => s.name === 'Y').problems.map((p: any) => p.code)).toContain('next-request-target');
    const codes = (name: string) => out.steps.find((s: any) => s.name === name).problems.map((p: any) => p.code);
    // Antes: ok true — e no run o X parava com "no step with that exact name".
    expect(out.ok).toBe(false);
    expect(codes('X')).toContain('next-request-target');
    expect(out.steps.find((s: any) => s.name === 'X').problems[0].message).toMatch(/"Y" is a step of "Flow B", not of this flow/);
    expect(codes('Z')).not.toContain('next-request-target');
    // Passo solto na raiz é do run inteiro: salta para qualquer flow.
    expect(codes('Token')).not.toContain('next-request-target');
  });

  it('validate_flow avisa de salto para nome repetido no flow (cai sempre no primeiro)', () => {
    const report = validateFlow([req('a', 'Poll', 'pm.execution.setNextRequest("Search")'), req('s1', 'Search'), req('s2', 'Search')], []);
    const problem = report.steps[0].problems.find(p => p.code === 'next-request-ambiguous');
    expect(problem).toMatchObject({ level: 'warning' });
    expect(problem!.message).toMatch(/2 steps.*step 2/);
  });

  it('create_flow copiando a MESMA origem várias vezes: cada cópia mantém o próprio salto (não vira loop pro 1º passo)', async () => {
    // "Insert Passenger" salta pra si mesma (padrão real: AirSearch v3 "hoje"/"amanhã" no
    // recipe b2b-reserva-partida-24h copiam a mesma origem 2x). Sem a correção, as 3 cópias
    // ficavam todas apontando pro nome da 1ª copiada.
    const ctx = ctxOf([{ id: 'ref', name: 'Reference', type: 'folder', item: [req('src', 'Insert Passenger', 'pm.execution.setNextRequest("Insert Passenger");')] } as CollectionItem]);
    await executeMcpTool(
      'create_flow',
      { name: 'Flow', steps: [{ duplicateFrom: 'src' }, { duplicateFrom: 'src' }, { duplicateFrom: 'src' }] },
      ctx
    );
    const created = (ctx.addCollectionItem as any).mock.calls[0][1] as CollectionItem;
    const [p1, p2, p3] = created.item!;
    expect(p1.request!.scripts!.postResponse).toContain(`setNextRequest("${p1.name}")`);
    expect(p2.request!.scripts!.postResponse).toContain(`setNextRequest("${p2.name}")`);
    expect(p3.request!.scripts!.postResponse).toContain(`setNextRequest("${p3.name}")`);
  });

  const jumpTree = () =>
    [{ id: 'root', name: 'Flows', type: 'folder', item: [
      { id: 'f', name: 'Flow', type: 'folder', item: [req('s', 'Search'), req('p', 'Poll', 'pm.execution.setNextRequest("Search")'), req('c', 'Checkout')] },
      { id: 'other', name: 'Outro', type: 'folder', item: [] },
    ] } as CollectionItem];

  it('delete_item avisa quem saltava para o passo apagado (antes: nada)', async () => {
    const out: any = await executeMcpTool('delete_item', { itemId: 's', confirmName: 'Search' }, ctxOf(jumpTree()));
    expect(out.warning).toMatch(/"Poll" call setNextRequest\("Search"\).*no step/);
    const plain: any = await executeMcpTool('delete_item', { itemId: 'c', confirmName: 'Checkout' }, ctxOf(jumpTree()));
    expect(plain.warning).toBeUndefined();
  });

  it('update_requests avisa como o update_request (antes: só ok)', async () => {
    const out: any = await executeMcpTool('update_requests', { updates: [{ requestId: 's', name: '01 - Search' }] }, ctxOf(jumpTree()));
    expect(out.warnings?.join(' ')).toMatch(/"Poll" call setNextRequest\("Search"\).*Update them to "01 - Search"/);
    // O salto corrigido no mesmo lote não gera aviso.
    const fixed: any = await executeMcpTool(
      'update_requests',
      { updates: [{ requestId: 's', name: '01 - Search' }, { requestId: 'p', postResponseScript: 'pm.execution.setNextRequest("01 - Search")' }] },
      ctxOf(jumpTree())
    );
    expect(fixed.warnings).toBeUndefined();
  });

  it('set_request_script avisa de salto para passo que não existe, e grava assim mesmo', async () => {
    const ctx = ctxOf(jumpTree());
    const out: any = await executeMcpTool('set_request_script', { requestId: 'p', phase: 'postResponse', code: 'postman.setNextRequest("Serch")' }, ctx);
    expect(out.ok).toBe(true);
    expect(ctx.setRequestScript).toHaveBeenCalled();
    expect(out.warning).toMatch(/"Serch".*"Search"/);
    const good: any = await executeMcpTool(
      'set_request_script',
      { requestId: 'p', phase: 'postResponse', code: 'pm.execution.setNextRequest("Search"); pm.execution.setNextRequest(null);' },
      ctxOf(jumpTree())
    );
    expect(good.warning).toBeUndefined();
  });

  it('move_item para fora do flow avisa; mover dentro do mesmo flow não', async () => {
    const out: any = await executeMcpTool('move_item', { itemId: 's', targetFolderId: 'other' }, ctxOf(jumpTree()));
    expect(out.warning).toMatch(/"Poll" call setNextRequest\("Search"\)/);
    const same: any = await executeMcpTool('move_item', { itemId: 's', targetFolderId: 'f', position: 2 }, ctxOf(jumpTree()));
    expect(same.warning).toBeUndefined();
  });
});

describe('get_mcp_status com cliente desatualizado', () => {
  it('avisa quando a configuração de um cliente não pôde ser atualizada', async () => {
    localStorage.setItem('devflow_mcp_sync_failures', JSON.stringify([{ client: 'claude', error: 'claude not found', at: 1 }]));
    const out: any = await executeMcpTool('get_mcp_status', {}, ctxOf(tree()));
    expect(out.advice.join(' ')).toMatch(/Claude Code could not be updated .*claude not found.*old token/);
  });
});

describe('variável vazia no environment', () => {
  const step = (id: string, name: string, url: string, post = '') =>
    ({ ...req(id, name, post), request: { ...(req(id, name, post) as any).request, url } }) as CollectionItem;

  it('validateFlow avisa (empty-variable) só do que o flow consome, ninguém produz e está vazio', () => {
    const steps = [
      step('a', 'Login', '{{urlUser}}/login', 'pm.environment.set("token", pm.response.json().t);'),
      step('b', 'Order', '{{urlOrder}}/o?t={{token}}&k={{apiKey}}'),
    ];
    // urlOrder vazia: aviso. token vazio no env, mas o Login produz: sem aviso. apiKey preenchida: sem aviso.
    const report = validateFlow(steps, ['urlUser', 'urlOrder', 'token', 'apiKey'], { emptyEnvNames: ['urlOrder', 'token', 'notUsed'] });
    const problems = report.steps[1].problems.filter(p => p.code === 'empty-variable');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ level: 'warning', variable: 'urlOrder' });
    expect(report.emptyVariables).toEqual(['urlOrder']);
    expect(report.ok).toBe(true);
  });

  it('validate_flow usa o environment: o note manda o usuário preencher (sem valor nenhum na resposta)', async () => {
    const tree = [{ id: 'f', name: 'Flow', type: 'folder', item: [step('b', 'Order', '{{urlOrder}}/o')] } as CollectionItem];
    const ctx = ctxOf(tree);
    ctx.environments = [{ id: 'e', name: 'dev', values: [{ key: 'urlOrder', value: '   ', enabled: true }] } as any];
    const out: any = await executeMcpTool('validate_flow', { folderId: 'f', environment: 'dev' }, ctx);
    // Antes: ok sem aviso — e o run falhava com "Invalid URL".
    expect(out.emptyVariables).toEqual(['urlOrder']);
    expect(out.note).toMatch(/empty in "dev": urlOrder.*the user fills them/);
  });
});

describe('set_request_script numa request aberta com edição não salva', () => {
  it('a resposta avisa (o editor do usuário fica como está; o Save junta)', async () => {
    const tree = [{ id: 'f', name: 'Flow', type: 'folder', item: [req('p', 'Poll')] } as CollectionItem];
    const ctx = ctxOf(tree);
    ctx.tabs = [{ id: 'p', isDirty: true } as any];
    const out: any = await executeMcpTool('set_request_script', { requestId: 'p', phase: 'postResponse', code: 'console.log(1)' }, ctx);
    expect(out.openWithUnsavedChanges).toMatch(/unsaved changes.*Save merges it/);
    ctx.tabs = [{ id: 'p', isDirty: false } as any];
    const clean: any = await executeMcpTool('set_request_script', { requestId: 'p', phase: 'postResponse', code: 'console.log(2)' }, ctx);
    expect(clean.openWithUnsavedChanges).toBeUndefined();
  });
});

describe('validate_flow entende a API antiga postman.*', () => {
  const step = (id: string, name: string, url: string, post = '') =>
    ({ ...req(id, name, post), request: { ...(req(id, name, post) as any).request, url } }) as CollectionItem;

  it('postman.setEnvironmentVariable/setGlobalVariable produzem; getEnvironmentVariable lê; "" é reset', () => {
    const report = validateFlow(
      [
        step('a', 'Login', 'http://x/login', 'postman.setEnvironmentVariable("token", pm.response.json().t);\npostman.setGlobalVariable(\'tenant\', "a");\npostman.setEnvironmentVariable("order", "");'),
        step('b', 'Order', 'http://x/o?t={{token}}&tn={{tenant}}&o={{order}}', 'var c = postman.getEnvironmentVariable("counter");'),
      ],
      ['base']
    );
    // Antes: token e tenant "faltando" (e o agente mandava criar), e a leitura do counter não era vista.
    expect(report.steps[0].produces).toEqual(['token', 'tenant']);
    expect(report.missingVariables).toEqual(['order']);
    expect(report.steps[1].problems.find(p => p.code === 'script-reads-missing')?.variable).toBe('counter');
  });
});
