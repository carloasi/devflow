// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Comparar dois environments pelo MCP: run_collection com compareWithLastRun e
// get_last_run com comparison.

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    get = async (k: string) => data.get(k);
    set = async (k: string, v: unknown) => { data.set(k, v); };
    delete = async (k: string) => data.delete(k);
    keys = async () => [...data.keys()];
  },
}));

const sent: { name: string; env: Record<string, string>; cookieJar?: string }[] = [];
vi.mock('@/components/CollectionRunner/runCollectionRequest', async original => ({
  ...(await original<object>()),
  runCollectionRequest: vi.fn(async (item: { id: string; name: string }, env: Record<string, string>, options: { cookieJar?: string }) => {
    sent.push({ name: item.name, env, cookieJar: options.cookieJar });
    const body = JSON.stringify(item.name === 'Order' ? { total: env.where === 'dev' ? 10 : 12, secretToken: `token-${env.apiKey}` } : { ok: true });
    return {
      itemId: item.id, status: 'success', httpStatus: 200, responseTime: 1, tests: [], logs: [], variablesSet: [],
      envAfter: { ...env, [`made_${item.name}`]: `by-${env.where}` }, fullResponseBody: body, responseSize: body.length,
    };
  }),
}));

import { executeMcpTool, type McpContext } from './mcpTools';
import { loadLastRun, saveLastRun } from '@/components/CollectionRunner/runHistory';
import type { CollectionItem } from '@/app/types/CollectionItem';

const req = (id: string, name: string) =>
  ({
    id, name, type: 'request', method: 'POST',
    request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none', scripts: { preRequest: '', postResponse: '' } },
  }) as unknown as CollectionItem;
const env = (id: string, name: string) => ({
  id, name, values: Object.entries({ where: id, apiKey: `chave-de-${id}-123` }).map(([key, value]) => ({ key, value, enabled: true, type: 'default' })),
});
const applyEnvironmentChanges = vi.fn(async () => {});
const ctx = () =>
  ({
    workspace: 'w',
    collections: [{ id: 'f', name: 'Flow', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay')] }],
    environments: [env('dev', 'DEV'), env('qa', 'QA'), env('prod', 'PROD')],
    activeEnvironmentName: 'DEV',
    tabs: [], activeTabId: null, consoleLogs: [], applyEnvironmentChanges,
  }) as unknown as McpContext;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (tool: string, args: object): Promise<any> => executeMcpTool(tool, args as any, ctx());
const compare = (args: object = {}) => call('run_collection', { folderId: 'f', environment: 'QA', compareWithLastRun: true, ...args });

beforeEach(() => {
  data.clear();
  localStorage.clear();
  sent.length = 0;
  applyEnvironmentChanges.mockClear();
});

describe('run_collection com compareWithLastRun', () => {
  it('roda no outro environment isolado, com cookies próprios, e diz só o que difere', async () => {
    await call('run_collection', { folderId: 'f' });
    applyEnvironmentChanges.mockClear();
    const out = await compare();
    expect(out.comparison).toMatchObject({
      first: { environment: 'DEV' }, second: { environment: 'QA' },
      summary: { steps: 2, equal: 1, different: 1 },
      differences: [{ request: 'Order', body: [{ path: 'total', first: '10', second: '12' }] }],
    });
    const second = sent.slice(2);
    expect(second.map(s => s.env.where)).toEqual(['qa', 'qa']);
    expect(second.some(s => Object.values(s.env).includes('by-dev'))).toBe(false);
    expect(second[0].cookieJar).toBeTruthy();
    expect(second[1].cookieJar).toBe(second[0].cookieJar);
    expect(sent[0].cookieJar).toBeUndefined();
    expect(out.isolated).toBe(true);
    expect(applyEnvironmentChanges).not.toHaveBeenCalled();
    expect(JSON.stringify(out)).not.toContain('chave-de-');
  });

  it('só os passos do primeiro run', async () => {
    await call('run_collection', { folderId: 'f' });
    const last = (await loadLastRun('f'))!;
    await saveLastRun({ ...last, entries: last.entries.filter(e => e.itemId === 'a') });
    sent.length = 0;
    const out = await compare();
    expect(sent.map(s => s.name)).toEqual(['Order']);
    expect(out.range).toBeUndefined();
  });

  it('não envia o passo que o primeiro run não chegou a rodar', async () => {
    await call('run_collection', { folderId: 'f', stopAfter: 1 });
    sent.length = 0;
    const out = await compare();
    expect(sent.map(s => s.name)).toEqual(['Order']);
    expect(out.comparison.summary).toMatchObject({ steps: 2, different: 1, notRun: 1, onlyInSecond: 0 });
  });

  it('run que começou no meio, ou guardado sem todos os passos, é recusado', async () => {
    await call('run_collection', { folderId: 'f', startAt: 2 });
    sent.length = 0;
    await expect(compare()).rejects.toThrow(/did not start from the first step/);
    await call('run_collection', { folderId: 'f' });
    await saveLastRun({ ...(await loadLastRun('f'))!, truncated: true });
    sent.length = 0;
    await expect(compare()).rejects.toThrow(/too large to keep/);
    expect(sent).toEqual([]);
  });

  it('o que não dá pra comparar é recusado antes de enviar', async () => {
    await expect(compare()).rejects.toThrow(/no stored run to compare/);
    await call('run_collection', { folderId: 'f' });
    const last = (await loadLastRun('f'))!;
    sent.length = 0;
    await expect(compare({ environment: undefined })).rejects.toThrow(/needs "environment"/);
    await expect(compare({ environment: 'DEV' })).rejects.toThrow(/already in "DEV"/);
    await expect(compare({ startAt: 2 })).rejects.toThrow(/without startAt/);
    // Produção continua precisando da confirmação de sempre.
    await expect(compare({ environment: 'PROD' })).rejects.toThrow(/looks like production/);
    await saveLastRun({ ...last, entries: last.entries.map((e, i) => ({ ...e, environmentId: i ? 'qa' : 'dev' })) });
    await expect(compare({ environment: 'QA' })).rejects.toThrow(/mixes steps/);
    await saveLastRun({ ...last, entries: last.entries.map(e => ({ ...e, rowIndex: 0, rowLabel: 'caso 1' })) });
    await expect(compare()).rejects.toThrow(/data file/);
    expect(sent).toEqual([]);
  });
});

describe('get_last_run com comparison', () => {
  it('lê a última comparação sem rodar nada; sem comparação, diz como fazer', async () => {
    await call('run_collection', { folderId: 'f' });
    expect(await call('get_last_run', { folderId: 'f', comparison: true })).toMatchObject({
      comparison: null, note: expect.stringContaining('compareWithLastRun'),
    });
    const made = await compare();
    sent.length = 0;
    const read = await call('get_last_run', { folderId: 'f', comparison: true });
    expect(read.comparison).toEqual(made.comparison);
    expect(sent).toEqual([]);
    // Outro run depois: o par não vale mais.
    await call('run_collection', { folderId: 'f', environment: 'QA' });
    expect((await call('get_last_run', { folderId: 'f', comparison: true })).comparison).toBeNull();
  });
});
