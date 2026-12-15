import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { executeMcpTool, type McpContext } from './mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { buildFolderDocsPrompt, docSummary } from '@/lib/docsPrompt';
import { buildRunHtmlReport } from '@/lib/runHtmlReport';
import { replaceNodeFields } from './treeEdit';

const req = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({
    id, name, type: 'request', method: 'POST',
    request: { url: '{{base}}/x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
    ...extra,
  }) as unknown as CollectionItem;

function ctxOf(collections: CollectionItem[]): McpContext {
  return {
    workspace: 'w', collections,
    environments: [{ id: 'e', name: '5by5', values: [{ key: 'base', value: 'x', enabled: true }] } as any],
    activeEnvironmentName: '5by5', tabs: [], activeTabId: null, consoleLogs: [],
    setRequestScript: vi.fn(), addCollectionItem: vi.fn(async () => {}), renameCollectionItem: vi.fn(),
    setEnvironmentVariable: vi.fn(), applyEnvironmentChanges: vi.fn(async () => {}),
    updateCollectionItem: vi.fn(async () => {}), moveCollectionItem: vi.fn(), removeCollectionItem: vi.fn(),
  } as unknown as McpContext;
}

describe('MCP: documentação das requests (aba Docs)', () => {
  it('get_request devolve a documentação', async () => {
    const out: any = await executeMcpTool('get_request', { requestId: 'a' }, ctxOf([req('a', 'Order', { description: '## Cria a order' })]));
    expect(out.description).toBe('## Cria a order');
    const empty: any = await executeMcpTool('get_request', { requestId: 'a' }, ctxOf([req('a', 'Order')]));
    expect(empty.description).toBe('');
  });

  it('update_request grava e apaga a documentação', async () => {
    const ctx = ctxOf([req('a', 'Order')]);
    const out: any = await executeMcpTool('update_request', { requestId: 'a', description: 'Cria a order' }, ctx);
    expect(out.changed).toEqual(['description']);
    expect((ctx.updateCollectionItem as any).mock.calls[0][1].description).toBe('Cria a order');
    const ctx2 = ctxOf([req('a', 'Order', { description: 'velha' })]);
    await executeMcpTool('update_request', { requestId: 'a', description: '' }, ctx2);
    expect('description' in (ctx2.updateCollectionItem as any).mock.calls[0][1]).toBe(false);
  });

  it('create_request e os passos do create_flow aceitam a documentação', async () => {
    const folder = { id: 'f', name: 'Flows', type: 'folder', item: [] } as unknown as CollectionItem;
    const ctx = ctxOf([folder]);
    await executeMcpTool('create_request', { folderId: 'f', name: 'Login', url: '{{base}}/login', description: 'Gera o token' }, ctx);
    expect((ctx.addCollectionItem as any).mock.calls[0][1].description).toBe('Gera o token');

    const ctx2 = ctxOf([{ ...folder, item: [req('src', 'Order v2')] } as CollectionItem]);
    await executeMcpTool(
      'create_flow',
      { name: 'Flow 09', parentFolderId: 'f', steps: [{ copyFrom: 'src', description: 'Cria a reserva' }, { name: 'Pay', url: '{{base}}/pay', description: 'Paga' }] },
      ctx2
    );
    const created = (ctx2.addCollectionItem as any).mock.calls.map((c: any) => c[1]);
    const flow = created.find((n: any) => n.type === 'folder') ?? created[0];
    const steps = flow.item ?? created.filter((n: any) => n.type === 'request');
    expect(steps.map((s: any) => s.description)).toEqual(['Cria a reserva', 'Paga']);
  });
});

describe('resumo e pergunta da documentação da pasta', () => {
  it('docSummary pega a primeira frase de TEXTO — título, código e tabela não são resumo', () => {
    expect(docSummary('## Para que serve\nCria a **order** com [link](http://x).')).toBe('Cria a order com link.');
    expect(docSummary('# Order v2\n\n```json\n{"a": 1}\n```\n\n| Campo | Tipo |\n| --- | --- |\n\nReserva os assentos.')).toBe('Reserva os assentos.');
    // Template sem nada preenchido: sem texto, vale o primeiro título.
    expect(docSummary('## Para que serve\n\n\n## Autenticação\n')).toBe('Para que serve');
    expect(docSummary('> **Atenção:** usa o token v1')).toBe('Atenção: usa o token v1');
    expect(docSummary('- [ ] gerar o token')).toBe('gerar o token');
    expect(docSummary('---\n\n- **Gera** o token MSAL')).toBe('Gera o token MSAL');
    expect(docSummary(undefined)).toBe('');
  });

  it('docSummary tira só a ênfase — "_" de snake_case e {{variáveis}} fica', () => {
    expect(docSummary('Grava o {{record_locator}} e o access_token.')).toBe('Grava o {{record_locator}} e o access_token.');
    expect(docSummary('Usa _sempre_ o __token__ e o `{{bearer_token}}`, *nunca* o ~~v0~~.')).toBe('Usa sempre o token e o {{bearer_token}}, nunca o v0.');
  });

  it('a pergunta do flow lista os passos com o resumo de cada um', () => {
    const prompt = buildFolderDocsPrompt({
      name: 'Flow 05',
      steps: [{ name: 'Token v1', method: 'POST', url: '{{urlAuthorization}}/api/v1/token', summary: 'Gera o token' }],
      language: 'pt-BR',
    });
    expect(prompt).toContain('1. POST Token v1 — {{urlAuthorization}}/api/v1/token — Gera o token');
    expect(prompt).toContain('português do Brasil');
  });

  it('o relatório HTML traz a primeira frase da documentação de cada passo', () => {
    const html = buildRunHtmlReport({
      collectionName: 'Flow',
      entries: [
        {
          id: 'e1', itemId: 'a', iteration: 1, name: 'Order', state: 'success',
          outcome: { itemId: 'a', status: 'success', httpStatus: 201, responseTime: 10, tests: [], envAfter: {}, logs: [], variablesSet: [] },
        } as any,
      ],
      isFailure: () => false,
      failureReason: () => '',
      descriptionOf: id => (id === 'a' ? '## Cria a reserva\nDetalhes…' : undefined),
    });
    expect(html).toContain('<p class="doc">Detalhes…</p>');
  });
});

describe('MCP: apagar a doc apaga de verdade (o app troca os campos, não junta por cima)', () => {
  // O mesmo caminho do app: updateCollectionItem grava com replaceNodeFields.
  function liveCtx(initial: CollectionItem[]) {
    const state = { tree: initial };
    const ctx = ctxOf(state.tree);
    (ctx as any).updateCollectionItem = vi.fn(async (id: string, item: CollectionItem) => {
      state.tree = replaceNodeFields(state.tree, id, item);
    });
    return { ctx, state };
  }

  it('update_request com description "" tira a doc da request', async () => {
    const { ctx, state } = liveCtx([req('a', 'Order', { description: 'velha' })]);
    await executeMcpTool('update_request', { requestId: 'a', description: '' }, ctx);
    expect('description' in state.tree[0]).toBe(false);
  });

  it('set_folder_docs "" tira a doc da pasta; os passos são os da árvore de AGORA', async () => {
    const folder = { id: 'f', name: 'Flow', type: 'folder', description: 'doc', item: [req('a', '01 - Token')] } as unknown as CollectionItem;
    const { ctx, state } = liveCtx([folder]);
    // Um passo renomeado no app depois de a ferramenta ler a árvore:
    state.tree = [{ ...folder, item: [req('a', '01 - Token MSAL')] } as CollectionItem];
    await executeMcpTool('set_folder_docs', { folderId: 'f', description: '' }, ctx);
    expect('description' in state.tree[0]).toBe(false);
    expect(state.tree[0].item![0].name).toBe('01 - Token MSAL');
  });

  it('replaceNodeFields: troca os campos, mantém o id e os filhos atuais', () => {
    const tree = [{ id: 'root', name: 'R', type: 'folder', item: [req('a', 'A', { description: 'x', item: [{ id: 'ex', name: 'Ex', type: 'example' }] })] }] as unknown as CollectionItem[];
    const out = replaceNodeFields(tree, 'a', { ...req('a', 'A2'), item: [] } as CollectionItem);
    const node = out[0].item![0];
    expect(node.name).toBe('A2');
    expect(node.description).toBeUndefined();
    expect(node.item!.map(c => c.id)).toEqual(['ex']);
  });
});

describe('MCP: documentação da pasta (flow/suíte)', () => {
  const folderOf = (extra: Record<string, unknown> = {}) =>
    ({ id: 'f', name: 'Flows', type: 'folder', item: [req('src', 'Order v2')], ...extra }) as unknown as CollectionItem;

  it('create_folder e create_flow gravam a doc da pasta nova', async () => {
    const ctx = ctxOf([folderOf()]);
    await executeMcpTool('create_folder', { name: 'Flow 10', parentFolderId: 'f', description: 'Objetivo: reserva paga' }, ctx);
    expect((ctx.addCollectionItem as any).mock.calls[0][1].description).toBe('Objetivo: reserva paga');

    const ctx2 = ctxOf([folderOf()]);
    await executeMcpTool('create_flow', { name: 'Flow 11', parentFolderId: 'f', description: '## Objetivo\nCancelar', steps: [{ copyFrom: 'src' }] }, ctx2);
    const flow = (ctx2.addCollectionItem as any).mock.calls.map((c: any) => c[1]).find((n: any) => n.type === 'folder');
    expect(flow.description).toBe('## Objetivo\nCancelar');
    expect(flow.item[0].description).toBeUndefined(); // a doc é da pasta, não do passo
  });

  it('list_folders devolve a doc; set_folder_docs grava e "" apaga', async () => {
    const ctx = ctxOf([folderOf({ description: 'Doc do flow' })]);
    const list: any = await executeMcpTool('list_folders', {}, ctx);
    expect(list.folders[0]).toMatchObject({ id: 'f', description: 'Doc do flow' });

    const out: any = await executeMcpTool('set_folder_docs', { folderId: 'f', description: 'Nova doc' }, ctx);
    expect(out.docs).toBe('updated');
    expect((ctx.updateCollectionItem as any).mock.calls[0]).toEqual(['f', expect.objectContaining({ description: 'Nova doc', item: expect.any(Array) })]);

    await executeMcpTool('set_folder_docs', { folderId: 'f', description: '' }, ctx);
    expect('description' in (ctx.updateCollectionItem as any).mock.calls[1][1]).toBe(false);

    await expect(executeMcpTool('set_folder_docs', { folderId: 'src', description: 'x' }, ctx)).rejects.toThrow(/not found|not a folder/); // request não é pasta
  });
});
