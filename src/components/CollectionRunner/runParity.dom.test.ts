// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// A tela (runFrom do painel) e o run_collection do MCP têm cada um o seu laço.
// Aqui flows sorteados — sempre os mesmos, pela semente — rodam nos dois, e os
// envios (ordem e variáveis) têm que ser iguais. Uma regra mudada só num lado
// aparece aqui. Também: pausar e retomar, "Run from here" e linhas de dados não
// mudam o que cada passo recebe.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.setConfig({ testTimeout: 120_000 });

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => 'C:/dados.csv'), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ readTextFile: vi.fn(async () => 'caso\nc1\nc2\nc3'), writeTextFile: vi.fn() }));
vi.mock('@/components/CodeEditor', () => ({ CodeEditor: () => null }));
vi.mock('./JsonBlock', () => ({ JsonBlock: () => null }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark', themeId: 'dark' }) }));
vi.mock('@/components/EnvironmentContext', () => {
  const value = { environments: [{ id: 'env', name: 'DEV', values: [] }], selectedEnvId: 'env', patchEnvironmentVariables: () => {} };
  return { useEnvironment: () => value };
});
const data = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    get = async (k: string) => data.get(k);
    set = async (k: string, v: unknown) => { data.set(k, v); };
    delete = async (k: string) => data.delete(k);
    keys = async () => [...data.keys()];
  },
}));
const send = vi.hoisted(() => ({ fn: async (_item: { id: string }, _env: Record<string, string>): Promise<unknown> => undefined }));
vi.mock('./runCollectionRequest', async original => ({
  ...(await original<object>()),
  runCollectionRequest: (item: { id: string }, env: Record<string, string>) => send.fn(item, env),
}));

import { CollectionRunnerPanel } from './CollectionRunnerPanel';
import { saveAlwaysRun } from './runnerOptions';
import { loadLastRun, type StoredRun } from './runHistory';
import { executeMcpTool, type McpContext } from '@/mcp/mcpTools';
import type { CollectionItem } from '@/app/types/CollectionItem';

interface Step {
  id: string;
  name: string;
  /** O que o passo devolve: status, salto, pulo. */
  plan: { httpStatus?: number; nextRequest?: string | null; skipped?: boolean };
  writes: string[];
  deletes: string[];
}
interface Scenario {
  folder: CollectionItem;
  steps: Step[];
  always: Set<string>;
  stopOnFailure: boolean;
}

const request = (id: string, name: string) =>
  ({ id, name, type: 'request', method: 'POST', request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none' } }) as unknown as CollectionItem;

/** Passos soltos na raiz, até dois flows, falhas, saltos, limpeza e variáveis. */
function scenario(seed: number): Scenario {
  let state = seed;
  const random = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  for (let i = 0; i < 5; i++) random();
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
  const steps: Step[] = [];
  const add = () => {
    const id = `s${steps.length}`;
    const name = pick(['Login', 'Order', 'Pay', 'Cancel']) + (random() < 0.5 ? '' : steps.length);
    steps.push({ id, name, plan: {}, writes: [], deletes: [] });
    return request(id, name);
  };
  const item: CollectionItem[] = [];
  if (random() < 0.5) item.push(add());
  const flows = Math.floor(random() * 3);
  for (let f = 0; f < flows; f++) {
    item.push({ id: `f${f}`, name: `Flow ${f}`, type: 'folder', item: Array.from({ length: 1 + Math.floor(random() * 4) }, add) } as CollectionItem);
  }
  if (flows === 0 || random() < 0.4) for (let i = 0, n = 1 + Math.floor(random() * 3); i < n; i++) item.push(add());
  for (const step of steps) {
    if (random() < 0.2) step.plan.httpStatus = 500;
    if (random() < 0.25) step.plan.nextRequest = random() < 0.3 ? null : random() < 0.2 ? 'No such step' : pick(steps).name;
    if (random() < 0.08) step.plan.skipped = true;
    step.writes = ['v1', 'v2', 'v3'].filter(() => random() < 0.4);
    step.deletes = ['v1', 'v2'].filter(() => random() < 0.1);
  }
  return {
    folder: { id: 'flow', name: 'Flow', type: 'folder', item } as CollectionItem,
    steps,
    always: new Set(steps.filter(() => random() < 0.25).map(s => s.id)),
    stopOnFailure: random() < 0.6,
  };
}

/** Servidor de mentira do cenário; devolve a lista do que foi enviado. */
function listen(s: Scenario, onSend: (count: number) => void = () => {}): string[] {
  const sent: string[] = [];
  const jumped = new Set<string>();
  send.fn = async (item, env) => {
    const step = s.steps.find(x => x.id === item.id)!;
    const seen = Object.entries(env).filter(([k]) => k.startsWith('v')).sort().map(([k, v]) => `${k}=${v}`).join(',');
    sent.push(`${item.id}{${seen}}`);
    onSend(sent.length);
    const { nextRequest, ...plan } = step.plan;
    // Cada passo salta uma vez só: senão um salto pra trás não terminaria.
    const jump = nextRequest !== undefined && !jumped.has(item.id) ? { nextRequest } : {};
    jumped.add(item.id);
    const envAfter = { ...env };
    for (const key of step.writes) envAfter[key] = item.id;
    for (const key of step.deletes) delete envAfter[key];
    return { itemId: item.id, status: 'success', responseTime: 1, tests: [], logs: [], variablesSet: [], ...plan, httpStatus: plan.httpStatus ?? 200, ...jump, envAfter };
  };
  return sent;
}

let root: Root;
let container: HTMLDivElement;
const settle = async (turns: number) => { for (let i = 0; i < turns; i++) await act(async () => { await Promise.resolve(); }); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === text);
const click = async (b: HTMLButtonElement | null | undefined) => act(async () => b!.click());
/** Clica e espera o run terminar (ou pausar): o Stop some da barra. */
const clickAndRun = async (b: HTMLButtonElement | null | undefined) => {
  await click(b);
  for (let i = 0; i < 400 && (button('Pause') || button('Pausing…') || i < 2); i++) await settle(2);
};

async function open(s: Scenario) {
  await act(async () => root.unmount());
  root = createRoot(container);
  data.clear();
  localStorage.clear();
  localStorage.setItem('devflow_runner_layout', 'inline');
  localStorage.setItem('devflow_runner_options', JSON.stringify({ stopOnFailure: s.stopOnFailure, retries: 0, isolated: true }));
  saveAlwaysRun(s.always);
  await act(async () => root.render(React.createElement(CollectionRunnerPanel, { item: s.folder, open: true, onClose: () => {} })));
  await settle(4);
}
async function runOnScreen(s: Scenario) {
  await open(s);
  const sent = listen(s);
  await clickAndRun(button('Run'));
  return { sent, run: await loadLastRun('flow') };
}
async function runByMcp(s: Scenario) {
  const sent = listen(s);
  const ctx = {
    workspace: 'w', collections: [s.folder], environments: [{ id: 'env', name: 'DEV', values: [] }], activeEnvironmentName: 'DEV',
    tabs: [], activeTabId: null, consoleLogs: [], applyEnvironmentChanges: async () => {},
  } as unknown as McpContext;
  await executeMcpTool('run_collection', { folderId: 'flow', stopOnFailure: s.stopOnFailure, isolated: true }, ctx);
  return { sent, run: await loadLastRun('flow') };
}
/** O resultado de cada passo: passou, falhou, pulado ou não rodou. */
const verdicts = (run: StoredRun | null) =>
  Object.fromEntries((run?.entries ?? []).map(({ itemId, outcome: o }) => [
    itemId, !o ? 'pending' : o.skipped ? 'skipped' : (o.httpStatus ?? 0) >= 400 || o.scriptError ? 'failed' : 'passed',
  ]));

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const seeds = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
const jumps = (s: Scenario) => s.steps.some(x => x.plan.nextRequest !== undefined);

describe('flows sorteados', () => {
  it('a tela e o MCP enviam o mesmo, e dão o mesmo resultado', async () => {
    let sends = 0;
    for (const seed of seeds(40)) {
      const s = scenario(seed);
      const screen = await runOnScreen(s);
      const mcp = await runByMcp(s);
      expect(mcp.sent, `seed ${seed}`).toEqual(screen.sent);
      expect(verdicts(mcp.run), `seed ${seed}`).toEqual(verdicts(screen.run));
      sends += screen.sent.length;
    }
    // O sorteio não pode ficar vazio sem ninguém notar.
    expect(sends).toBeGreaterThan(80);
  });

  it('pausar e retomar envia o mesmo que rodar direto', async () => {
    let pauses = 0;
    for (const seed of seeds(25)) {
      const s = scenario(seed);
      const { sent: straight } = await runOnScreen(s);
      if (straight.length < 2) continue;
      await open(s);
      const at = 1 + (seed % (straight.length - 1));
      const sent = listen(s, count => { if (count === at) button('Pause')?.click(); });
      await clickAndRun(button('Run'));
      const resume = button('Resume');
      if (resume) {
        pauses++;
        await clickAndRun(resume);
      }
      expect(sent, `seed ${seed}, pausa em ${at}`).toEqual(straight);
    }
    expect(pauses).toBeGreaterThan(5);
  });

  it('"Run from here" envia o mesmo que o run original, do ponto em diante', async () => {
    let checked = 0;
    let afterPending = 0;
    for (const seed of seeds(45)) {
      const drawn = scenario(seed);
      // Saltos e limpeza mudam a ordem de propósito: aí não há "dali em diante".
      const s: Scenario = {
        ...drawn,
        steps: drawn.steps.map(x => ({ ...x, plan: { httpStatus: x.plan.httpStatus } })),
        always: new Set(),
        stopOnFailure: true,
      };
      // Só os que param numa falha com outro flow depois: é onde o passo de
      // antes, na lista, pode não ter rodado (e o refeito saía sem o token).
      const failing = s.steps.findIndex(x => x.plan.httpStatus);
      if (failing < 0 || failing > s.steps.length - 3 || (s.folder.item?.length ?? 0) < 2) continue;
      const { sent, run } = await runOnScreen(s);
      const straight = [...sent];
      const order = run!.entries.map(e => e.itemId);
      const pending = new Set(run!.entries.filter(e => !e.outcome).map(e => e.itemId));
      // De trás pra frente: refazer do fim não mexe nos resultados de antes.
      for (let at = straight.length - 1; at > 0; at--) {
        const id = straight[at].split('{')[0];
        if (pending.has(order[order.indexOf(id) - 1])) afterPending++;
        sent.length = 0;
        await clickAndRun(document.querySelector<HTMLButtonElement>(`#runner-row-${id}-1 button[title^="Run from here"]`));
        expect(sent, `seed ${seed}, de ${id}`).toEqual(straight.slice(at));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(15);
    expect(afterPending).toBeGreaterThan(3);
  });

  it('com arquivo de dados, cada linha envia o mesmo que um run sozinho', async () => {
    for (const seed of seeds(30)) {
      const s = scenario(seed);
      if (jumps(s)) continue;
      const { sent: one } = await runOnScreen(s);
      await open(s);
      await click(button('Choose file'));
      await settle(6);
      const sent = listen(s);
      await clickAndRun(button('Run'));
      expect(sent, `seed ${seed}`).toEqual([...one, ...one, ...one]);
    }
  });
});
