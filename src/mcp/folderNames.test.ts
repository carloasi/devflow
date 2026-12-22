// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

// Uma chamada repetida (depois de um TIMEOUT em que o app criou a pasta, ou um
// "tente de novo") criava outra pasta com o mesmo nome no mesmo lugar — e dali
// em diante todo uso por caminho falhava com "matches 2 folders".

const req = (id: string, name: string) =>
  ({
    id, name, type: 'request', method: 'GET',
    request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
  }) as unknown as CollectionItem;

const tree = (): CollectionItem[] => [
  { id: 'root', name: 'Method Flows - Claude', type: 'folder', item: [
    { id: 'f9', name: 'Flow 09 - Reserva paga', type: 'folder', item: [req('a', 'Token v1')] },
  ] } as CollectionItem,
];

function ctxOf(): McpContext {
  return {
    workspace: 'w', collections: tree(), environments: [], tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(async () => {}), addCollectionItem: vi.fn(async () => {}), renameCollectionItem: vi.fn(async () => {}),
    setEnvironmentVariable: async () => {}, applyEnvironmentChanges: vi.fn(async () => {}), updateCollectionItem: vi.fn(async () => {}),
    moveCollectionItem: vi.fn(async () => {}), removeCollectionItem: vi.fn(async () => {}),
  };
}

const DUP = /A folder named "Flow 09 - Reserva paga" already exists in "Method Flows - Claude" \(id: f9, 1 request\).*Nothing was created/;

describe('pasta com nome repetido no mesmo lugar é recusada', () => {
  it('create_folder e create_flow (maiúsculas e espaços não contam)', async () => {
    const ctx = ctxOf();
    await expect(executeMcpTool('create_folder', { name: 'Flow 09 - Reserva paga', parentFolderId: 'root' }, ctx)).rejects.toThrow(DUP);
    await expect(
      executeMcpTool('create_flow', { name: '  flow 09 - RESERVA PAGA ', parentFolderId: 'root', steps: [{ duplicateFrom: 'a' }] }, ctx)
    ).rejects.toThrow(/already exists/);
    expect(ctx.addCollectionItem).not.toHaveBeenCalled();
  });

  it('na raiz também', async () => {
    await expect(executeMcpTool('create_folder', { name: 'Method Flows - Claude' }, ctxOf())).rejects.toThrow(/already exists at the top level/);
  });

  it('duplicate_folder com name repetido recusa; sem name, o nome livre continua valendo', async () => {
    const ctx = ctxOf();
    await expect(executeMcpTool('duplicate_folder', { folderId: 'f9', name: 'Flow 09 - Reserva paga' }, ctx)).rejects.toThrow(DUP);
    const out: any = await executeMcpTool('duplicate_folder', { folderId: 'f9' }, ctx);
    expect(out.ok).toBe(true);
  });

  it('create_flow_from_recipe com name repetido: vira blocker (o dryRun mostra), nada é criado', async () => {
    const ctx = ctxOf();
    const out: any = await executeMcpTool(
      'create_flow_from_recipe',
      {
        id: 'grupos-cotacao-pedido',
        answers: { auth: 'msal', route: 'SDU → GRU', pax: '10', orderUrl: 'Sim' },
        name: 'Flow 09 - Reserva paga',
        parentFolderId: 'root',
        dryRun: true,
      },
      ctx
    );
    expect(out.blockers.join(' ')).toMatch(/already exists in "Method Flows - Claude"/);
    expect(ctx.addCollectionItem).not.toHaveBeenCalled();
  });

  it('nome novo, ou o mesmo nome em outra pasta, continua criando', async () => {
    const ctx = ctxOf();
    expect(((await executeMcpTool('create_folder', { name: 'Flow 10 - Outro', parentFolderId: 'root' }, ctx)) as any).ok).toBe(true);
    expect(((await executeMcpTool('create_folder', { name: 'Flow 09 - Reserva paga', parentFolderId: 'f9' }, ctx)) as any).ok).toBe(true);
  });

  it('name com "/" cria pasta aninhada (mkdir -p): cria os níveis que faltam, reaproveita os que já existem', async () => {
    const ctx = ctxOf();
    const out: any = await executeMcpTool('create_folder', { name: 'Sub A / Sub B / Sub C', parentFolderId: 'root' }, ctx);
    expect(out.ok).toBe(true);
    expect(out.name).toBe('Sub C');
    expect(out.parent).toBe('Sub B');
    // 3 chamadas: "Sub A", "Sub B" (criadas no caminho) e "Sub C" (a folha).
    expect(ctx.addCollectionItem).toHaveBeenCalledTimes(3);

    // De novo, mas com "Sub A" já existindo no mesmo lugar (criada na chamada
    // acima, só que addCollectionItem é mock e não grava — simula reusando a
    // mesma pasta "f9", que já existe de verdade na árvore de teste).
    const ctx2 = ctxOf();
    const out2: any = await executeMcpTool('create_folder', { name: 'Flow 09 - Reserva paga / Sub X', parentFolderId: 'root' }, ctx2);
    expect(out2.ok).toBe(true);
    expect(out2.parent).toBe('Flow 09 - Reserva paga');
    // Só 1 chamada: "Flow 09 - Reserva paga" (f9) já existia, reaproveitada —
    // só "Sub X" é criada de verdade.
    expect(ctx2.addCollectionItem).toHaveBeenCalledTimes(1);
  });

  it('name aninhado com o último segmento repetido continua recusando (mesma regra de sempre)', async () => {
    const nested: CollectionItem[] = [
      { id: 'root', name: 'Root', type: 'folder', item: [
        { id: 'a', name: 'A', type: 'folder', item: [
          { id: 'b', name: 'B', type: 'folder', item: [] },
        ] },
      ] } as CollectionItem,
    ];
    const ctx: McpContext = { ...ctxOf(), collections: nested };
    // "A" já existe (reaproveitada); "B" também já existe DENTRO dela — o
    // último segmento segue a mesma regra de sempre, não cria duplicata.
    await expect(
      executeMcpTool('create_folder', { name: 'A / B', parentFolderId: 'root' }, ctx)
    ).rejects.toThrow(/already exists in "A" \(id: b/);
    expect(ctx.addCollectionItem).not.toHaveBeenCalled();
  });
});

describe('passo idêntico repetido (retry depois de TIMEOUT) é recusado', () => {
  const flowTree = (): CollectionItem[] => [
    { id: 'flow', name: 'Flow 01', type: 'folder', item: [
      { ...req('tg', 'Token v1'), method: 'GET' } as CollectionItem,
      req('o', 'Order v1'),
    ] } as CollectionItem,
  ];
  const ctxWith = () => ({ ...ctxOf(), collections: flowTree() });

  it('create_request com mesmo nome, método e URL na pasta: recusa com o id; allowDuplicate cria', async () => {
    const ctx = ctxWith();
    await expect(
      executeMcpTool('create_request', { folderId: 'flow', name: 'order v1', method: 'GET', url: 'http://x' }, ctx)
    ).rejects.toThrow(/"Order v1" \(id: o\) with the same method and URL.*allowDuplicate/);
    expect(ctx.addCollectionItem).not.toHaveBeenCalled();
    const ok: any = await executeMcpTool('create_request', { folderId: 'flow', name: 'Order v1', method: 'GET', url: 'http://x', allowDuplicate: true }, ctx);
    expect(ok.ok).toBe(true);
  });

  it('mesmo nome com outro método ou outra URL continua (Token v1 POST/GET convivem)', async () => {
    const ctx = ctxWith();
    expect(((await executeMcpTool('create_request', { folderId: 'flow', name: 'Token v1', method: 'POST', url: 'http://x' }, ctx)) as any).ok).toBe(true);
    expect(((await executeMcpTool('create_request', { folderId: 'flow', name: 'Order v1', method: 'GET', url: 'http://y' }, ctx)) as any).ok).toBe(true);
  });

  it('duplicate_request com name igual a um passo idêntico recusa; sem name, cria a cópia', async () => {
    const ctx = ctxWith();
    await expect(executeMcpTool('duplicate_request', { requestId: 'o', name: 'Order v1' }, ctx)).rejects.toThrow(/already has "Order v1"/);
    expect(((await executeMcpTool('duplicate_request', { requestId: 'o' }, ctx)) as any).ok).toBe(true);
  });
});

describe('allowDuplicate é só do create_request/duplicate_request', () => {
  it('não aparece nos campos do update_request nem dos passos do create_flow (lá seria recusado)', async () => {
    const { MCP_TOOLS } = await import('./mcpTools');
    for (const name of ['update_request', 'create_flow']) {
      expect(JSON.stringify(MCP_TOOLS.find(t => t.name === name)!.inputSchema), name).not.toContain('allowDuplicate');
    }
    expect(JSON.stringify(MCP_TOOLS.find(t => t.name === 'create_request')!.inputSchema)).toContain('allowDuplicate');
  });
});

describe('update_requests anuncia os mesmos campos do update_request', () => {
  it('cada item do lote declara requestId + os campos do update_request (antes: só requestId)', async () => {
    const { MCP_TOOLS } = await import('./mcpTools');
    const single = Object.keys((MCP_TOOLS.find(t => t.name === 'update_request')!.inputSchema as any).properties).sort();
    const item = (MCP_TOOLS.find(t => t.name === 'update_requests')!.inputSchema as any).properties.updates.items;
    expect(Object.keys(item.properties).sort()).toEqual(single);
    expect(item.required).toEqual(['requestId']);
  });
});

describe('nome de environment sem diferenciar maiúsculas', () => {
  it('"5BY5" acha o "5by5"; dois parecidos é AMBIGUOUS; nenhum continua NOT_FOUND', async () => {
    const ctx: any = { ...ctxOf(), environments: [{ id: 'e', name: '5by5', values: [] }] };
    const out: any = await executeMcpTool('validate_flow', { folderId: 'f9', environment: '5BY5' }, ctx);
    // Antes: Environment "5BY5" not found.
    expect(out.environment).toBe('5by5');
    ctx.environments = [{ id: 'a', name: 'Dev', values: [] }, { id: 'b', name: 'dev', values: [] }];
    await expect(executeMcpTool('validate_flow', { folderId: 'f9', environment: 'DEV' }, ctx)).rejects.toThrow(/"DEV" is ambiguous.*"Dev", "dev"/);
    expect(((await executeMcpTool('validate_flow', { folderId: 'f9', environment: 'dev' }, ctx)) as any).environment).toBe('dev');
    await expect(executeMcpTool('validate_flow', { folderId: 'f9', environment: 'prod' }, ctx)).rejects.toThrow(/Environment "prod" not found/);
  });
});

describe('renomear para um nome que já existe no mesmo lugar', () => {
  const twoFlows = (): CollectionItem[] => [
    { id: 'root', name: 'Method Flows - Claude', type: 'folder', item: [
      { id: 'f9', name: 'Flow 09 - Reserva paga', type: 'folder', item: [req('a', 'Token v1'), req('b', 'Order v1')] },
      { id: 'f10', name: 'Flow 10 - Outro', type: 'folder', item: [] },
    ] } as CollectionItem,
  ];
  const ctx2 = () => ({ ...ctxOf(), collections: twoFlows() });

  it('pasta: recusa (rename_item), mas mudar só maiúsculas da própria pasta vale', async () => {
    const ctx = ctx2();
    await expect(executeMcpTool('rename_item', { itemId: 'f10', name: 'flow 09 - reserva paga' }, ctx)).rejects.toThrow(/already exists in "Method Flows - Claude" \(id: f9/);
    expect(ctx.renameCollectionItem).not.toHaveBeenCalled();
    expect(((await executeMcpTool('rename_item', { itemId: 'f9', name: 'FLOW 09 - Reserva paga' }, ctx)) as any).ok).toBe(true);
  });

  it('request: renomeia, mas avisa que saltos e startAt por esse nome ficam ambíguos (rename_item, update_request, update_requests)', async () => {
    const one: any = await executeMcpTool('rename_item', { itemId: 'b', name: 'Token v1' }, ctx2());
    expect(one.ok).toBe(true);
    expect(one.warning).toMatch(/Another step of "Flow 09 - Reserva paga" is already named "Token v1".*ambiguous/);
    const upd: any = await executeMcpTool('update_request', { requestId: 'b', name: 'Token v1' }, ctx2());
    expect(upd.warning).toMatch(/already named "Token v1"/);
    const many: any = await executeMcpTool('update_requests', { updates: [{ requestId: 'b', name: 'Token v1' }] }, ctx2());
    expect(many.warnings.join(' ')).toMatch(/already named "Token v1"/);
    const fine: any = await executeMcpTool('rename_item', { itemId: 'b', name: 'Order v2' }, ctx2());
    expect(fine.warning).toBeUndefined();
  });
});

describe('mover para onde já existe o mesmo nome', () => {
  const tree = (): CollectionItem[] => [
    { id: 'root', name: 'Root', type: 'folder', item: [{ id: 'f9', name: 'Flow 09', type: 'folder', item: [req('a', 'Token v1'), req('c', 'Order v1')] }] } as CollectionItem,
    { id: 'other', name: 'Other', type: 'folder', item: [{ id: 'g', name: 'Flow 09', type: 'folder', item: [] }, req('b', 'Token v1')] } as CollectionItem,
  ];
  const ctx3 = () => ({ ...ctxOf(), collections: tree() });

  it('pasta com nome repetido no destino: recusa (antes: ok, e depois "matches 2 folders")', async () => {
    const ctx = ctx3();
    await expect(executeMcpTool('move_item', { itemId: 'g', targetFolderId: 'root' }, ctx)).rejects.toThrow(/already exists in "Root" \(id: f9/);
    expect(ctx.moveCollectionItem).not.toHaveBeenCalled();
  });

  it('request com nome repetido no flow de destino: move e avisa; reordenar no mesmo flow não avisa', async () => {
    const moved: any = await executeMcpTool('move_item', { itemId: 'b', targetFolderId: 'f9' }, ctx3());
    expect(moved.ok).toBe(true);
    expect(moved.warning).toMatch(/Another step of "Flow 09" is already named "Token v1"/);
    const same: any = await executeMcpTool('move_item', { itemId: 'c', targetFolderId: 'f9', position: 1 }, ctx3());
    expect(same.warning).toBeUndefined();
  });
});
