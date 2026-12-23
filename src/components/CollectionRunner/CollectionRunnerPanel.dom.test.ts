// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { isRequestShortcut } from '@/lib/requestShortcuts';

// Tela do Runner com as requests de mentira: parar na falha, limpeza
// (Always run), modo isolado e comparação com o run anterior.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// O painel inteiro é desenhado a cada teste: com a suíte toda em paralelo, os
// 5 s padrão estouram (e o teste cortado no meio atrapalha o seguinte).
vi.setConfig({ testTimeout: 30_000 });

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@/components/CodeEditor', () => ({ CodeEditor: () => null }));
// O bloco (Monaco) não desenha aqui; as props dele ficam guardadas pros testes.
const jsonBlocks = vi.hoisted(() => [] as any[]);
vi.mock('./JsonBlock', () => ({ JsonBlock: (props: any) => { jsonBlocks.push(props); return null; } }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark', themeId: 'dark' }) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => 'C:/dados.csv'), save: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-fs', () => ({ readTextFile: vi.fn(async () => ['caso', 'c1', 'c2', 'c3'].join('\n')), writeTextFile: vi.fn(async () => {}) }));
const runStored = vi.hoisted(() => ({ listener: (_run: unknown) => {} }));
vi.mock('./runHistory', () => ({
  onRunStored: vi.fn(listener => { runStored.listener = listener; return () => {}; }),
  saveLastRun: vi.fn(async () => {}),
  loadLastRun: vi.fn(async () => null),
  clearLastRun: vi.fn(async () => {}),
  saveCompareBase: vi.fn(async () => {}),
  loadCompareBase: vi.fn(async () => null),
  clearCompareBase: vi.fn(async () => {}),
}));

const patchEnvironmentVariables = vi.fn();
// Valores do environment: um teste pode trocá-los (edição feita no Pause).
const envValues: { key: string; value: string; enabled: boolean }[] = [];
// A lista de environments e o selecionado no app: um teste pode trocá-los
// (troca de workspace com o Runner aberto). null = a lista padrão, com o 'env'.
const envState = vi.hoisted(() => ({ list: null as any[] | null, selected: 'env' as string | null }));
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({
    environments: envState.list ?? [{ id: 'env', name: '5by5', values: envValues }],
    selectedEnvId: envState.selected,
    patchEnvironmentVariables,
  }),
}));

// Status por passo, trocável entre os testes.
let statusOf: Record<string, number> = {};
// Campos extras por passo (skipped, nextRequest), trocáveis entre os testes.
let extraOf: Record<string, Record<string, unknown>> = {};
const calls: string[] = [];
// Environment com que cada envio saiu (na ordem de calls).
const envs: Record<string, string>[] = [];
// A request (item) com que cada envio saiu (na ordem de calls).
const sentItems: any[] = [];
// Passo que só termina quando o teste manda (pra dar tempo de pausar).
let gateOf: Partial<Record<string, Promise<void>>> = {};
// Chamada uma vez por linha desenhada: conta quantas vezes a lista é refeita.
const rowDraws = vi.hoisted(() => ({ count: 0 }));
vi.mock('./runCompare', async original => {
  const real: any = await original();
  return { ...real, compareStep: (...args: any[]) => { rowDraws.count++; return real.compareStep(...args); } };
});
vi.mock('./runCollectionRequest', async original => {
  const real: any = await original();
  return {
    ...real,
    runCollectionRequest: vi.fn(async (item: any, env: Record<string, string>) => {
      calls.push(item.name);
      envs.push(env);
      sentItems.push(item);
      if (gateOf[item.name]) await gateOf[item.name];
      return {
        itemId: item.id, status: 'success', httpStatus: statusOf[item.name] ?? 200, responseTime: 10,
        tests: [], envAfter: { ...env, [`set_${item.name}`]: '1' }, logs: [], variablesSet: [],
        ...(extraOf[item.name] ?? {}),
      };
    }),
  };
});

import { CollectionRunnerPanel } from './CollectionRunnerPanel';
import { runCollectionRequest } from './runCollectionRequest';
import type { CollectionItem } from '@/app/types/CollectionItem';

const req = (id: string, name: string) =>
  ({ id, name, type: 'request', method: 'POST', request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none' } }) as unknown as CollectionItem;
const flow = { id: 'flow', name: 'Flow', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay'), req('c', 'Cancel')] } as CollectionItem;

let container: HTMLDivElement;
let root: Root;

async function render(folder: CollectionItem = flow) {
  await act(async () => {
    root.render(React.createElement(CollectionRunnerPanel, { item: folder, open: true, onClose: () => {} }));
  });
}
const byText = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('button, label')].find(el => el.textContent?.trim() === text)!;
const checkbox = (label: string) => byText(label).querySelector('input') as HTMLInputElement;

async function run() {
  await act(async () => {
    byText('Run').click();
  });
  // O laço é assíncrono: deixa as promessas assentarem.
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
}

/** Run que o aviso de variável faltando segurou: confirma no "Run anyway". */
async function runAnyway() {
  await run();
  await act(async () => {
    byText('Run anyway').click();
  });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  localStorage.clear();
  // Estes testes olham o passo aberto dentro da linha (o layout "inline");
  // o painel ao lado tem os próprios testes.
  localStorage.setItem("devflow_runner_layout", "inline");
  calls.length = 0;
  envs.length = 0;
  sentItems.length = 0;
  statusOf = {};
  extraOf = {};
  envValues.splice(0, envValues.length, { key: 'base', value: 'x', enabled: true });
  envState.list = null;
  envState.selected = 'env';
  patchEnvironmentVariables.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Runner: parar na falha, limpeza, isolado e comparação', () => {
  it('Stop on failure para no Order; o Cancel marcado como Always run roda mesmo assim', async () => {
    await render();
    // Marca o Cancel como limpeza (o botão aparece no checklist).
    const cancelRow = [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Cancel'));
    await act(async () => cancelRow!.querySelector<HTMLButtonElement>('button[title^="Mark as cleanup"]')!.click());
    // Stop on failure já vem ligado.
    expect(checkbox('Stop on failure').checked).toBe(true);
    statusOf = { Order: 500 };
    await run();
    expect(calls).toEqual(['Order', 'Cancel']);
    expect(document.body.textContent).toContain('Stopped on failure at');
    expect(document.body.textContent).toContain('cleanup');
  });

  it('Isolated não grava no environment; desligado grava', async () => {
    await render();
    await act(async () => checkbox('Isolated').click());
    await run();
    expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
    expect(patchEnvironmentVariables).not.toHaveBeenCalled();

  });

  it('checklist: botão de Run individual manda só aquela request, sem mexer nas outras', async () => {
    await render();
    const orderRow = [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Order'));
    await act(async () => orderRow!.querySelector<HTMLButtonElement>('button[title^="Run only this request"]')!.click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(calls).toEqual(['Order']);
    expect(orderRow!.textContent).toContain('200');
    expect(patchEnvironmentVariables).toHaveBeenCalled();
    // O checklist continua intacto — nenhuma outra request rodou, e o Run
    // completo (depois) ainda manda todo mundo.
    calls.length = 0;
    await run();
    expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
  });

  it('o segundo run mostra o que mudou em relação ao primeiro', async () => {
    await render();
    await run();
    statusOf = { Pay: 500 };
    // Run again volta ao checklist; o Run seguinte compara com o anterior.
    await act(async () => byText('Edit steps').click());
    await run();
    expect(document.body.textContent).toContain('regression');
    expect(document.body.textContent).toMatch(/1 regression/);
  });
});

describe('Runner: filtro, Rerun failed, setNextRequest, skip e vários flows', () => {
  const visibleNames = () =>
    [...document.querySelectorAll<HTMLElement>('[id^="runner-row-"]')].map(r => r.querySelector('span.truncate')?.textContent?.trim());

  it('Failures mostra só o que falhou; Rerun failed refaz a partir do primeiro que falhou', async () => {
    await render();
    statusOf = { Pay: 500 };
    await run();
    expect(visibleNames()).toEqual(['Order', 'Pay', 'Cancel']);
    await act(async () => byText('Failures 1').click());
    expect(visibleNames()).toEqual(['Pay']);
    calls.length = 0;
    statusOf = {};
    await act(async () => byText('Rerun failed').click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(calls).toEqual(['Pay', 'Cancel']);
  });

  it('setNextRequest pula passos; skipRequest marca a linha como skipped', async () => {
    extraOf = { Order: { nextRequest: 'Cancel' } };
    await render();
    await run();
    expect(calls).toEqual(['Order', 'Cancel']);
    // O Pay, pulado pelo salto, não fica pendente: conta como feito (sem envio).
    expect(document.body.textContent).toContain('3/3 requests');
    const payRow = document.getElementById('runner-row-b-1')!;
    expect(payRow.textContent).toContain('skipped');
    calls.length = 0;
    extraOf = { Pay: { skipped: true } };
    await act(async () => byText('Edit steps').click());
    await run();
    expect(document.body.textContent).toContain('skipped');
  });

  it('Ctrl+Enter roda o fluxo e não é da request aberta atrás dele', async () => {
    await render();
    const answers: boolean[] = [];
    const listener = (e: Event) => answers.push(isRequestShortcut(e));
    window.addEventListener('keydown', listener);
    await act(async () => {
      document.querySelector('[role="dialog"]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
      );
    });
    window.removeEventListener('keydown', listener);
    expect(calls.length).toBeGreaterThan(0);
    expect(answers).toEqual([false]);
  });

  it('Enter num botão é do botão, não abre a linha selecionada', async () => {
    extraOf = { Order: { fullResponseBody: '{"marcaDaResposta":1}', responseBodySnippet: '{"marcaDaResposta":1}', resolvedUrl: 'http://x' } };
    await render();
    await run();
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    const html = byText('Reports');
    await act(async () => {
      html.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    // A linha não abriu (o atalho não tomou o Enter do botão)…
    expect(row.textContent).not.toContain('http://x');
    // …mas Enter fora de botão abre a linha selecionada.
    await act(async () => {
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(row.textContent).toContain('http://x');
  });

  it('pasta com vários flows: agrupa e o Stop on failure para só o flow que falhou', async () => {
    const us = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Login'), req('d', 'Check')] },
      ],
    } as unknown as CollectionItem;
    await render(us);
    // Stop on failure já vem ligado.
    expect(checkbox('Stop on failure').checked).toBe(true);
    statusOf = { Order: 500 };
    await run();
    expect(calls).toEqual(['Order', 'Login', 'Check']);
    expect(document.body.textContent).toContain('Cenário 01');
    expect(document.body.textContent).toContain('flows 1/2 passed');
    // A faixa diz o que aconteceu: os outros flows seguiram.
    expect(document.body.textContent).toContain('the other flows continued');
  });
});

describe('Runner: clicar num teste abre o script na linha do pm.test', () => {
  it('abre a seção Scripts da linha, no Pre-request quando o teste é de lá', async () => {
    const withScripts = {
      ...flow,
      item: [
        {
          ...req('a', 'Order'),
          request: {
            url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none',
            scripts: { preRequest: 'pm.test("Crédito menor", () => {});', postResponse: '\n\npm.test("Pagamento aprovado", () => {});' },
          },
        },
      ],
    } as unknown as CollectionItem;
    extraOf = {
      Order: {
        tests: [
          { name: 'Crédito menor', passed: false, message: 'expected 1 to be above 2', phase: 'pre-request' },
          { name: 'Pagamento aprovado', passed: false, message: 'x', phase: 'post-response' },
        ],
      },
    };
    await render(withScripts);
    await run();
    const row = document.getElementById('runner-row-a-1')!;
    // Abre a linha (falhou: tem o que mostrar).
    await act(async () => (row.firstElementChild as HTMLElement).click());
    const card = [...row.querySelectorAll<HTMLElement>('[role="button"]')].find(el => el.textContent?.includes('Crédito menor'))!;
    expect(card).toBeTruthy();
    await act(async () => card.click());
    const scripts = document.getElementById('runner-scripts-a-1') as HTMLDetailsElement;
    expect(scripts.open).toBe(true);
    const activeTab = [...scripts.querySelectorAll('button')].find(b => b.className.includes('bg-[#097bed]/20'));
    expect(activeTab?.textContent).toBe('Pre-request');
    // O do Post-response troca a aba.
    const card2 = [...row.querySelectorAll<HTMLElement>('[role="button"]')].find(el => el.textContent?.includes('Pagamento aprovado'))!;
    await act(async () => card2.click());
    const active2 = [...scripts.querySelectorAll('button')].find(b => b.className.includes('bg-[#097bed]/20'));
    expect(active2?.textContent).toBe('Post-response');
  });
});

describe('Runner: refazer só o que dá pra refazer direito', () => {
  it('vários flows: Rerun failed refaz só os flows que falharam, do começo', async () => {
    const us = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Login'), req('d', 'Check')] },
      ],
    } as unknown as CollectionItem;
    await render(us);
    statusOf = { Pay: 500 };
    await run();
    calls.length = 0;
    statusOf = {};
    await act(async () => byText('Rerun failed').click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    // Só o Cenário 01 (que falhou), desde o Order — o Cenário 02 não roda de novo.
    expect(calls).toEqual(['Order', 'Pay']);
  });

  it('run restaurado de uma tabela de dados, sem o arquivo carregado: não deixa refazer', async () => {
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-25T10:00:00Z',
      entries: [
        {
          id: 'a-1', itemId: 'a', iteration: 1, rowIndex: 0, rowLabel: 'caso 1', name: 'Order', state: 'success',
          outcome: { itemId: 'a', status: 'success', httpStatus: 500, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [] },
        },
      ],
    });
    await render();
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    const rerun = byText('Rerun failed') as HTMLButtonElement;
    expect(rerun.disabled).toBe(true);
    expect(rerun.title).toMatch(/Load the data file again/);
    calls.length = 0;
    const runFromHere = document.querySelector<HTMLButtonElement>('#runner-row-a-1 button[title^="Load the data file again"]');
    expect(runFromHere?.disabled).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('Runner: outro arquivo de dados carregado depois do run', () => {
  it('com o mesmo número de linhas: não refaz com os valores de outro caso', async () => {
    const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
    const one = { ...flow, item: [req('a', 'Order')] } as unknown as CollectionItem;
    await render(one);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    await act(async () => document.querySelector<HTMLButtonElement>('button[title="Remove the data file"]')!.click());
    (readTextFile as any).mockResolvedValueOnce(['caso', 'x1', 'x2', 'x3'].join('\n'));
    await act(async () => byText('Choose file').click());
    await settle();
    const runFromHere = document.querySelector<HTMLButtonElement>('#runner-row-a-1 button[title^="Load the data file again"]');
    expect(runFromHere?.disabled).toBe(true);
  });
});

describe('Runner: layout novo — Options, filtros, detalhe ao lado', () => {
  const visibleNames = () =>
    [...document.querySelectorAll<HTMLElement>('[id^="runner-row-"]')].map(r => r.querySelector('span.truncate')?.textContent?.trim());

  it('Options guarda iterações, delay e retry; o botão conta o que mudou; Esc fecha só ele', async () => {
    await render();
    const button = byText('Options');
    const panel = document.querySelector<HTMLElement>('[aria-label="Run options"]')!;
    expect(panel.hidden).toBe(true);
    await act(async () => button.click());
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('input[aria-label="Iterations"]')).not.toBeNull();
    expect(panel.textContent).toContain('Stop on failure');
    const isolated = [...panel.querySelectorAll('label')].find(l => l.textContent?.includes('Isolated'))!.querySelector('input')!;
    await act(async () => isolated.click());
    expect(button.textContent).toContain('Options · 1');
    const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => { isolated.dispatchEvent(key); });
    expect(panel.hidden).toBe(true);
    expect(document.querySelector('[aria-label="Run options"]')).not.toBeNull();
  });

  it('filtros com contagem: Failures, Passed e Skipped (só quando há)', async () => {
    await render();
    // Order pulado, Pay falha e o run para: o Cancel fica pendente (só em All).
    statusOf = { Pay: 500 };
    extraOf = { Order: { skipped: true } };
    await run();
    expect(byText('All 3')).toBeTruthy();
    await act(async () => byText('Skipped 1').click());
    expect(visibleNames()).toEqual(['Order']);
    await act(async () => byText('Passed 0').click());
    expect(visibleNames()).toEqual([]);
    await act(async () => byText('Failures 1').click());
    expect(visibleNames()).toEqual(['Pay']);
  });

  it('o passo aberto aparece ao lado da lista; ↑↓ trocam o passo; o botão volta ao modo dentro da lista', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    await render();
    statusOf = { Pay: 500 };
    await run();
    const detail = () => document.querySelector<HTMLElement>('[data-step-detail]')!;
    // Terminou com falha e nada estava aberto: abre a primeira falha.
    const pay = document.getElementById('runner-row-b-1')!;
    expect(pay.getAttribute('aria-current')).toBe('true');
    expect(detail().textContent).toContain('HTTP 500');
    // O conteúdo não fica dentro da linha.
    expect(pay.textContent).not.toContain('HTTP 500');
    expect(document.querySelector('aside[aria-label="Step detail"]')!.textContent).toContain('Pay');
    // Abas: falhou, abre em Tests; Response mostra o corpo e some o motivo.
    const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent?.startsWith(name));
    expect(tab('Tests')!.getAttribute('aria-selected')).toBe('true');
    expect(tab('Request')).toBeTruthy();
    await act(async () => tab('Request')!.click());
    expect(tab('Request')!.getAttribute('aria-selected')).toBe('true');
    expect(detail().textContent).not.toContain('HTTP 500');
    await act(async () => tab('Tests')!.click());
    // ↓ vai pro Cancel e o detalhe acompanha.
    const panelRoot = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await act(async () => { panelRoot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    expect(document.getElementById('runner-row-c-1')!.getAttribute('aria-current')).toBe('true');
    // Volta ao modo dentro da lista: a escolha fica salva.
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Show the step detail beside the list"]')!.click());
    expect(document.querySelector('aside[aria-label="Step detail"]')).toBeNull();
    expect(localStorage.getItem('devflow_runner_layout')).toBe('inline');
  });
});

describe('Runner: detalhe ao lado — o painel nunca fica vazio', () => {
  const aside = () => document.querySelector<HTMLElement>('aside[aria-label="Step detail"]')!;
  const open = (id: string) => act(async () => (document.getElementById(id)!.firstElementChild as HTMLElement).click());
  beforeEach(() => localStorage.setItem('devflow_runner_layout', 'side'));

  it('filtro que esconde o passo aberto: volta o convite, sem abas órfãs; em All ele reaparece', async () => {
    await render();
    statusOf = { Pay: 500 };
    await run();
    await open('runner-row-a-1');
    expect(aside().querySelector('[role="tab"]')).not.toBeNull();
    await act(async () => byText('Failures 1').click());
    expect(aside().querySelector('[role="tab"]')).toBeNull();
    expect(aside().textContent).toContain('Choose a step');
    await act(async () => byText('All 3').click());
    expect(aside().querySelector('[role="tab"]')).not.toBeNull();
  });

  it('clicar na linha do tempo abre o passo, mesmo escondido pela busca', async () => {
    await render();
    await run();
    const search = document.querySelector<HTMLInputElement>('input[placeholder^="Find a step"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Cancel');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.getElementById('runner-row-a-1')).toBeNull();
    const track = document.querySelector<HTMLButtonElement>('button[aria-label="Run timeline"]')!;
    track.getBoundingClientRect = () => ({ left: 0, width: 300, top: 0, height: 10, right: 300, bottom: 10, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const [id, pos] = track.dataset.steps!.split(' ')[0].split('@');
    const [left, width] = pos.split(':').map(Number);
    await act(async () => track.dispatchEvent(new MouseEvent('click', { clientX: (left + width / 2) * 3, bubbles: true })));
    expect(document.getElementById('runner-row-' + id)?.getAttribute('aria-current')).toBe('true');
  });

  it('passo pulado mostra o que tem; passo no ar diz que está enviando', async () => {
    extraOf = { Order: { skipped: true } };
    await render();
    await run();
    await open('runner-row-a-1');
    expect(document.querySelector('[data-step-detail]')!.textContent).not.toBe('');
    extraOf = {};
    let release = () => {};
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    await act(async () => byText('Edit steps').click());
    await run();
    expect(aside().textContent).toMatch(/Sending/);
    await act(async () => release());
    await settleDetail();
    gateOf = {};
  });
  const settleDetail = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
});

describe('Runner: Run again em um clique', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const again = async () => { await act(async () => byText('Run again').click()); await settle(); };
  const stored = (id: string, name: string, iteration = 1, extra: object = {}) => ({
    id: id + '-' + iteration, itemId: id, iteration, name, method: 'POST', state: 'success', ...extra,
    outcome: { itemId: id, status: 'success', httpStatus: 200, responseTime: 5, tests: [], envAfter: {}, logs: [], variablesSet: [] },
  });
  const restore = async (entries: object[], extra: object = {}) => {
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({ collectionId: 'flow', collectionName: 'Flow', finishedAt: new Date().toISOString(), startedAt: new Date().toISOString(), environmentId: 'env', entries, ...extra });
    await render();
    await settle();
  };

  it('roda direto os mesmos passos, e compara com o resultado que estava na tela', async () => {
    await render();
    await act(async () => document.querySelector<HTMLInputElement>('#runner-row-c-1 input[type="checkbox"]')!.click());
    statusOf = { Pay: 500 };
    await run();
    expect(calls).toEqual(['Order', 'Pay']);
    calls.length = 0;
    statusOf = {};
    await again();
    expect(calls).toEqual(['Order', 'Pay']);
    expect(document.body.textContent).toMatch(/1 fixed/);
  });

  it('run guardado: só os passos dele, com as iterações dele; Edit steps volta ao checklist', async () => {
    await restore([stored('a', 'Order'), stored('a', 'Order', 2)]);
    await again();
    expect(calls).toEqual(['Order', 'Order']);
    await act(async () => byText('Edit steps').click());
    expect(document.body.textContent).toContain('3/3 selected');
  });

  it('com arquivo de dados: as mesmas linhas; trocado o arquivo, não oferece', async () => {
    await render({ ...flow, item: [req('a', 'Order')] } as unknown as CollectionItem);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    expect(calls).toHaveLength(3);
    calls.length = 0;
    await again();
    expect(calls).toHaveLength(3);
    await act(async () => document.querySelector<HTMLButtonElement>('button[title="Remove the data file"]')!.click());
    expect(byText('Run again')).toBeUndefined();
  });

  it('guardado incompleto, ou com linhas de um arquivo não carregado: só o Edit steps', async () => {
    await restore([stored('a', 'Order')], { truncated: true });
    expect(byText('Run again')).toBeUndefined();
    expect(byText('Edit steps')).toBeTruthy();
    await act(async () => root.unmount());
    root = createRoot(container);
    await restore([stored('a', 'Order', 1, { rowIndex: 0, rowLabel: 'c1' })]);
    expect(byText('Run again')).toBeUndefined();
  });

  it('run guardado incompleto continua marcado ao remover e ao rodar de novo a partir de um passo', async () => {
    const { saveLastRun } = await import('./runHistory');
    const last = () => (saveLastRun as any).mock.calls.at(-1)[0];
    await restore([stored('a', 'Order'), stored('b', 'Pay')], { truncated: true });
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-b-1 button[aria-label^="Remove Pay"]')!.click());
    expect(last().truncated).toBe(true);
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-a-1 button[title^="Run from here"]')!.click());
    await settle();
    expect(calls).toEqual(['Order']);
    expect(last().truncated).toBe(true);
    expect(document.body.textContent).toContain('too large to store');
    // Um run inteiro novo é completo.
    await act(async () => byText('Edit steps').click());
    await run();
    expect(last().truncated).toBeUndefined();
  });
});

describe('Runner: a primeira falha abre em Tests', () => {
  it('mesmo quando a última aba olhada era outra', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    await render();
    await run();
    const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent?.startsWith(name))!;
    await act(async () => (document.getElementById('runner-row-a-1')!.firstElementChild as HTMLElement).click());
    await act(async () => tab('Request').click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close the step detail"]')!.click());
    await act(async () => byText('Edit steps').click());
    statusOf = { Pay: 500 };
    await run();
    expect(document.getElementById('runner-row-b-1')!.getAttribute('aria-current')).toBe('true');
    expect(tab('Tests').getAttribute('aria-selected')).toBe('true');
  });
});

describe('Runner: run longo, vários flows e linhas de dados', () => {
  const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
  const flows = {
    id: 'flow', name: 'Flow', type: 'folder',
    item: [
      req('t', 'Token'),
      { id: 'f1', name: 'Cancelamento', type: 'folder', item: [req('a1', 'Order'), req('b1', 'Pay')] },
      { id: 'f2', name: 'Feliz', type: 'folder', item: [req('a2', 'Order'), req('b2', 'Refund')] },
    ],
  } as unknown as CollectionItem;
  const headers = () => [...document.querySelectorAll('[data-group-header]')].map(h => h.textContent);

  it('cada passo redesenha só as linhas que mudaram, não a lista inteira', async () => {
    const steps = 40;
    await render({ ...flow, item: Array.from({ length: steps }, (_, i) => req('r' + i, 'Step ' + i)) } as unknown as CollectionItem);
    rowDraws.count = 0;
    await run();
    for (let i = 0; i < 300 && !byText('Run again'); i++) await settle(1);
    expect(calls).toHaveLength(steps);
    // Refazer tudo a cada passo dá mais de 40 × 40 × 2 = 3200.
    expect(rowDraws.count).toBeLessThan(steps * 25);
  });

  it('a linha reaproveitada usa o estado de agora: remover um passo e depois outro tira os dois', async () => {
    await render();
    await run();
    for (const name of ['Order', 'Pay']) {
      await act(async () => document.querySelector<HTMLButtonElement>(`[id^="runner-row-"] button[aria-label^="Remove ${name}"]`)!.click());
    }
    const { saveLastRun } = await import('./runHistory');
    expect((saveLastRun as any).mock.calls.at(-1)[0].entries.map((e: any) => e.name)).toEqual(['Cancel']);
  });

  it('o caso vai no cabeçalho do grupo, junto do flow, e não cortado depois do nome', async () => {
    await render(flows);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    await settle(40);
    expect(headers().slice(0, 3)).toEqual([expect.stringMatching(/^c1$/), expect.stringMatching(/^Cancelamento· c1/), expect.stringMatching(/^Feliz· c1/)]);
    expect(headers().some(h => /^Feliz· c3/.test(h!))).toBe(true);
    expect(document.getElementById('runner-row-t-2')!.textContent).not.toContain('c2');
  });

  it('checklist: um cabeçalho por flow, que marca e desmarca o flow inteiro', async () => {
    await render(flows);
    const box = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="Select the flow ${name}"]`)!;
    await act(async () => box('Feliz').click());
    expect(document.body.textContent).toContain('3/5 selected');
    await act(async () => document.querySelector<HTMLInputElement>('#runner-row-b1-1 input[type="checkbox"]')!.click());
    expect(box('Cancelamento').indeterminate).toBe(true);
    await run();
    expect(calls).toEqual(['Token', 'Order']);
  });

  it('"Only" no cabeçalho do flow: marca só os passos dele, desmarca o resto (inclusive fora dos flows)', async () => {
    await render(flows);
    const only = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-group-header] button')]
        .find(b => b.closest('[data-group-header]')?.textContent?.includes(name))!;
    await act(async () => only('Cancelamento').click());
    expect(document.body.textContent).toContain('2/5 selected');
    await run();
    expect(calls).toEqual(['Order', 'Pay']);
  });

  it('"Run" no cabeçalho do flow: roda só os passos daquele flow na hora, sem precisar marcar nada nem clicar no Run de cima', async () => {
    await render(flows);
    const runFlow = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-group-header] button[title="Run only this flow now"]')]
        .find(b => b.closest('[data-group-header]')?.textContent?.includes(name))!;
    await act(async () => runFlow('Feliz').click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(calls).toEqual(['Order', 'Refund']);
  });

  it('Pause no flow em execução: espera o passo no ar terminar e não manda o próximo até o Resume', async () => {
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await render(flows);
      const groupHeader = (name: string) => [...document.querySelectorAll<HTMLElement>('[data-group-header]')].find(h => h.textContent?.includes(name))!;
      const runFlow = (name: string) => groupHeader(name).querySelector<HTMLButtonElement>('button[title="Run only this flow now"]')!;
      await act(async () => runFlow('Cancelamento').click());
      await settle();
      // Order está no ar (gateOf); pausa antes dele terminar.
      await act(async () => groupHeader('Cancelamento').querySelector<HTMLButtonElement>('button[title^="Pause"]')!.click());
      release();
      await settle();
      // Order terminou, mas o Pay não sai com o flow pausado.
      expect(calls).toEqual(['Order']);
      await act(async () => groupHeader('Cancelamento').querySelector<HTMLButtonElement>('button[title="Resume this flow"]')!.click());
      await settle();
      expect(calls).toEqual(['Order', 'Pay']);
    } finally {
      gateOf = {};
    }
  });

  it('Stop no flow em execução: cancela a request no ar e não manda o próximo passo', async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await render(flows);
      const groupHeader = (name: string) => [...document.querySelectorAll<HTMLElement>('[data-group-header]')].find(h => h.textContent?.includes(name))!;
      const runFlow = (name: string) => groupHeader(name).querySelector<HTMLButtonElement>('button[title="Run only this flow now"]')!;
      await act(async () => runFlow('Cancelamento').click());
      await settle();
      await act(async () => groupHeader('Cancelamento').querySelector<HTMLButtonElement>('button[title^="Stop"]')!.click());
      expect(invoke).toHaveBeenCalledWith('cancel_http_request', expect.objectContaining({ requestId: expect.any(String) }));
      release();
      await settle();
      expect(calls).toEqual(['Order']);
    } finally {
      gateOf = {};
    }
  });

  it('"Run" de dois flows em sequência roda os dois, com a lista inteira continuando na tela', async () => {
    await render(flows);
    const runFlow = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-group-header] button[title="Run only this flow now"]')]
        .find(b => b.closest('[data-group-header]')?.textContent?.includes(name))!;
    await act(async () => runFlow('Cancelamento').click());
    await act(async () => runFlow('Feliz').click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(calls.sort()).toEqual(['Order', 'Order', 'Pay', 'Refund'].sort());
    // Nenhum dos dois flows some da tela — não houve troca pra uma tela só de resultados.
    expect(headers().map(h => h)).toEqual(expect.arrayContaining([expect.stringContaining('Cancelamento'), expect.stringContaining('Feliz')]));
  });

  it('"Run" do cabeçalho do flow para no passo que falhou, sem seguir pro próximo', async () => {
    statusOf = { Order: 500 };
    await render(flows);
    const runFlow = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-group-header] button[title="Run only this flow now"]')]
        .find(b => b.closest('[data-group-header]')?.textContent?.includes(name))!;
    await act(async () => runFlow('Cancelamento').click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(calls).toEqual(['Order']);
  });

  it('"Run" do cabeçalho do flow: nada marcado naquele flow não manda nada', async () => {
    await render(flows);
    const box = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="Select the flow ${name}"]`)!;
    await act(async () => box('Feliz').click());
    const runFlow = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-group-header] button[title="Run only this flow now"]')]
        .find(b => b.closest('[data-group-header]')?.textContent?.includes(name))!;
    await act(async () => runFlow('Feliz').click());
    expect(calls).toEqual([]);
  });

  it('aviso de parada: o flow e quantas vezes, em vez do nome repetido', async () => {
    statusOf = { Pay: 500 };
    await render(flows);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    await settle(40);
    expect(document.body.textContent).toContain('Stopped on failure at Cancelamento / Pay (×3)');
  });
});

describe('Runner: salto que não dá pra cumprir', () => {
  it('o passo que pediu falha, com o motivo, e a limpeza roda', async () => {
    const { saveLastRun } = await import('./runHistory');
    extraOf = { Order: { nextRequest: 'Nome errado' } };
    await render();
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-c-1 button[title*="lways run"]')!.click());
    // Com a opção desligada também: não há como saber qual seria o próximo.
    await act(async () => checkbox('Stop on failure').click());
    await run();
    expect(calls).toEqual(['Order', 'Cancel']);
    expect(document.body.textContent).toContain('1 failed');
    expect(document.body.textContent).toContain('Stopped on failure at Order (setNextRequest("Nome errado")');
    const { junitRequestsOf } = await import('./runJUnit');
    const junit = junitRequestsOf((saveLastRun as any).mock.calls.at(-1)[0].entries);
    expect(junit[0].failure).toContain('no step with that exact name');
  });
});

describe('Runner: valor digitado no aviso de variável faltando', () => {
  it('"Save and run" grava e usa o que foi digitado, mesmo sem clicar em Add', async () => {
    const order = { ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, url: 'http://x/{{orderId}}' } };
    await render({ ...flow, item: [order] } as unknown as CollectionItem);
    await run();
    expect(calls).toEqual([]);
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Value of orderId"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '42');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => byText('Save and run').click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(patchEnvironmentVariables).toHaveBeenCalledWith('env', {}, { orderId: '42' });
    expect(envs[0].orderId).toBe('42');
  });
});

describe('Runner: Request e Response juntos no painel', () => {
  const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
  const view = () => document.querySelector<HTMLElement>('[data-io-view]');
  const open = (id: string) => act(async () => (document.getElementById(id)!.firstElementChild as HTMLElement).click());
  beforeEach(() => localStorage.setItem('devflow_runner_layout', 'side'));
  const withBody = { ...flow, item: [
    { ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"x":1}', bodyType: 'raw' } }, req('b', 'Pay'), req('c', 'Cancel'),
  ] } as unknown as CollectionItem;

  it('uma aba só, com os dois blocos enchendo o painel', async () => {
    extraOf = { Order: { fullResponseBody: '{"id":42}', sentHeaders: { accept: '*/*' } } };
    await render(withBody);
    await run();
    jsonBlocks.length = 0;
    await open('runner-row-a-1');
    expect(tabs().map(t => t.textContent)).toContain('Request / Response');
    expect(tabs().some(t => t.textContent === 'Response')).toBe(false);
    expect(view()!.textContent).toContain('Payload');
    expect(view()!.textContent).toContain('Response');
    // O payload e a resposta ocupam a altura do bloco, e não a do texto.
    expect(jsonBlocks.filter(b => b.fill).map(b => b.value.replace(/\s/g, ''))).toEqual(expect.arrayContaining(['{"x":1}', '{"id":42}']));
  });

  it('sem corpo na resposta, o lado dela diz por quê; sem payload, os headers vêm abertos', async () => {
    extraOf = { Order: { sentHeaders: { accept: '*/*' } }, Pay: { status: 'error', errorMessage: 'connection refused', httpStatus: undefined } };
    await render();
    await act(async () => checkbox('Stop on failure').click());
    await run();
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close the step detail"]')?.click());
    await open('runner-row-a-1');
    expect(view()!.textContent).toContain('The response has no body.');
    expect(view()!.querySelector('details')!.open).toBe(true);
    await open('runner-row-b-1');
    await act(async () => tabs().find(t => t.textContent?.startsWith('Request'))!.click());
    expect(view()!.textContent).toContain('connection refused');
  });

  it('Request, Both ou Response: mostra só o escolhido, e a escolha fica salva', async () => {
    extraOf = { Order: { fullResponseBody: '{"id":42}' } };
    await render(withBody);
    await run();
    await open('runner-row-a-1');
    const blocks = () => ['Payload', 'Response'].filter(name => view()!.textContent!.includes(name));
    expect(blocks()).toEqual(['Payload', 'Response']);
    await act(async () => byText('Response').click());
    expect(blocks()).toEqual(['Response']);
    await act(async () => byText('Request').click());
    expect(blocks()).toEqual(['Payload']);
    expect(localStorage.getItem('devflow_runner_io_view')).toBe('request');
    await act(async () => byText('Both').click());
    expect(blocks()).toEqual(['Payload', 'Response']);
    // O seletor é desta aba.
    await act(async () => tabs().find(t => t.textContent === 'Scripts')!.click());
    expect(document.querySelector('[aria-label="Show in the panel"]')).toBeNull();
  });

  it('lado a lado, a divisória muda a largura das colunas; estreito ou um só, não há divisória', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
    const bar = () => document.querySelector<HTMLElement>('[aria-label="Resize Request and Response"]');
    const mouse = (target: EventTarget, type: string, x: number) =>
      act(async () => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x })); });
    try {
      extraOf = { Order: { fullResponseBody: '{"id":42}' } };
      await render(withBody);
      await run();
      await open('runner-row-a-1');
      view()!.getBoundingClientRect = () => ({ left: 100, width: 1000, top: 0, height: 400, right: 1100, bottom: 400, x: 100, y: 0, toJSON() {} }) as DOMRect;
      await mouse(bar()!, 'mousedown', 600);
      await mouse(window, 'mousemove', 400);
      await mouse(window, 'mouseup', 400);
      expect(localStorage.getItem('devflow_runner_io_split')).toBe('0.3');
      await act(async () => byText('Response').click());
      expect(bar()).toBeNull();
      await act(async () => byText('Both').click());
      expect(bar()).not.toBeNull();
      width.mockReturnValue(500);
      await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Show the step detail beside the list"]')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Show the step detail beside the list"]')!.click());
      expect(view()).not.toBeNull();
      expect(bar()).toBeNull();
    } finally {
      width.mockRestore();
    }
  });

  it('dentro da lista, continuam com a altura do conteúdo', async () => {
    localStorage.setItem('devflow_runner_layout', 'inline');
    extraOf = { Order: { fullResponseBody: '{"id":42}' } };
    await render(withBody);
    await run();
    jsonBlocks.length = 0;
    await open('runner-row-a-1');
    expect(view()).toBeNull();
    expect(jsonBlocks.length).toBeGreaterThan(0);
    expect(jsonBlocks.some(b => b.fill)).toBe(false);
  });
});

describe('Runner: aba Scripts', () => {
  const openScripts = async (id: string) => {
    await act(async () => (document.getElementById(id)!.firstElementChild as HTMLElement).click());
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === 'Scripts')!.click());
  };
  const phase = () => [...document.querySelectorAll<HTMLElement>('[id^="runner-scripts-"] button')].find(b => b.className.includes('bg-[#097bed]/20'))?.textContent;

  it('Ask Claude: o token da resposta e o gravado em variável não vão pro chat', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    const ask = vi.fn();
    const fake = 'FAKE-TOKEN-123456';
    extraOf = { Order: {
      fullResponseBody: '{"order":42,"access_token":"' + fake + '","echo":"' + fake + '"}',
      envAfter: { token: fake }, variablesSet: [{ key: 'token', value: fake, phase: 'post-response' }],
      tests: [{ name: 'has token', passed: false, message: 'got ' + fake }],
    } };
    await act(async () => root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {}, onAskAiAboutScript: ask } as any)));
    await run();
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === 'Scripts')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[title^="Ask Claude"]')!.click());
    const text = ask.mock.calls[0][0] as string;
    expect(text).not.toContain(fake);
    // O resto, que é o que ajuda a explicar, continua.
    expect(text).toContain('"order":42');
    expect(text).toContain('has token');
  });

  it('abre na fase que tem código, ou na que quebrou', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    const withScripts = (id: string, name: string, preRequest: string, postResponse: string) =>
      ({ ...req(id, name), request: { ...(req(id, name) as any).request, scripts: { preRequest, postResponse } } });
    extraOf = { Both: { scriptError: 'Post-response script error: x' } };
    await render({ ...flow, item: [withScripts('a', 'OnlyPost', '', 'pm.test()'), withScripts('b', 'Pre', 'let a', 'let b'), withScripts('c', 'Both', 'let a', 'let b')] } as unknown as CollectionItem);
    await run();
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close the step detail"]')?.click());
    await openScripts('runner-row-a-1');
    expect(phase()).toBe('Post-response');
    await openScripts('runner-row-b-1');
    expect(phase()).toBe('Pre-request');
    await openScripts('runner-row-c-1');
    expect(phase()).toBe('Post-response');
  });

  it('ao lado já vem aberta; dentro da lista continua recolhida', async () => {
    extraOf = { Pay: { tests: [{ name: 'ok', passed: true }] } };
    localStorage.setItem('devflow_runner_layout', 'side');
    await render();
    await run();
    await act(async () => (document.getElementById('runner-row-a-1')!.firstElementChild as HTMLElement).click());
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === 'Scripts')!.click());
    const scripts = () => document.querySelector<HTMLDetailsElement>('[id^="runner-scripts-"]')!;
    expect(scripts().open).toBe(true);
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Show the step detail beside the list"]')!.click());
    await act(async () => (document.getElementById('runner-row-b-1')!.firstElementChild as HTMLElement).click());
    expect(scripts().open).toBe(false);
  });
});

describe('Runner: coluna faltando no arquivo e variável lida por script', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const open = async (json: string) => {
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    (readTextFile as any).mockResolvedValueOnce(json);
    await act(async () => byText('Choose file').click());
    await settle();
  };
  const order = { ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, url: 'http://x/{{valor}}', scripts: { preRequest: 'pm.environment.get("orderId")', postResponse: '' } } };

  it('avisa ao carregar, e o Check segura o run em vez de mandar {{valor}} literal', async () => {
    const { toast } = await import('sonner');
    const warn = vi.spyOn(toast, 'warning');
    envValues.push({ key: 'orderId', value: '7', enabled: true });
    await render({ ...flow, item: [order] } as unknown as CollectionItem);
    await open('[{"caso":"c1","valor":10},{"caso":"c2"}]');
    expect(warn.mock.calls[0][1]?.description).toContain('Row 2 has no "valor"');
    await run();
    expect(calls).toEqual([]);
    expect(document.querySelector('input[aria-label="Value of valor"]')).not.toBeNull();
    warn.mockRestore();
  });

  const openPreviewRow = async (itemId: string) => {
    const row = document.getElementById(`runner-row-${itemId}-1`)!;
    await act(async () => (row.firstElementChild as HTMLElement).click());
    return row;
  };

  it('o checklist mostra a variável que só o script lê, marcada', async () => {
    envValues.push({ key: 'orderId', value: '7', enabled: true });
    await render({ ...flow, item: [order] } as unknown as CollectionItem);
    const setup = await openPreviewRow('a');
    const row = [...setup.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('orderId:'))!;
    expect(row.value).toBe('7');
    expect(row.parentElement!.textContent).toContain('script');
  });

  it('o checklist mostra a URL crua com o chip da variável, igual à tela de depois do run', async () => {
    envValues.push({ key: 'valor', value: '10', enabled: true });
    await render({ ...flow, item: [order] } as unknown as CollectionItem);
    const setup = await openPreviewRow('a');
    expect(setup.textContent).toContain('URL');
    const chip = [...setup.querySelectorAll<HTMLElement>('span[title]')].find(s => s.textContent === '{{valor}}')!;
    expect(chip.title).toContain('valor = 10');
  });

  it('clicar no item do checklist abre a edição, sem mexer no checkbox', async () => {
    await render({ ...flow, item: [order] } as unknown as CollectionItem);
    const row = document.getElementById('runner-row-a-1')!;
    const checkbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.checked).toBe(true);
    const header = row.firstElementChild as HTMLElement;
    expect(header.textContent).toContain('Order');
    await act(async () => header.click());
    expect(checkbox.checked).toBe(true);
    expect(document.getElementById('runner-row-a-1')!.textContent).toContain('URL');
  });

  it('o checklist mostra os scripts pre-request/post-response, editáveis igual à tela de depois do run', async () => {
    const onUpdateRequestScript = vi.fn();
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: { ...flow, item: [order] }, open: true, onClose: () => {}, onUpdateRequestScript }));
    });
    const setup = await openPreviewRow('a');
    expect(setup.textContent).toContain('Scripts');
    expect(setup.textContent).toContain('Pre-request');
    expect(setup.textContent).toContain('Post-response');
  });
});

describe('Runner: run mais novo feito pelo agente', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const runOf = (finishedAt: string, names: [string, string][], collectionId = 'flow') => ({
    collectionId, collectionName: 'Flow', finishedAt, environmentName: 'QA', environmentId: 'env',
    entries: names.map(([id, name]) => ({ id: id + '-1', itemId: id, iteration: 1, name, method: 'POST', state: 'success',
      outcome: { itemId: id, status: 'success', httpStatus: 200, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [] } })),
  });
  const remove = (name: string) => act(async () => document.querySelector<HTMLButtonElement>(`[id^="runner-row-"] button[aria-label^="Remove ${name}"]`)!.click());

  it('mexer no run da tela não grava por cima dele; "Load it" o traz', async () => {
    const { loadLastRun, saveLastRun, clearLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce(runOf('2026-12-12T10:00:00Z', [['a', 'Order'], ['b', 'Pay']]));
    await render();
    await settle();
    (saveLastRun as any).mockClear();
    (clearLastRun as any).mockClear();
    const newer = runOf('2026-12-12T11:00:00Z', [['a', 'Order'], ['c', 'Cancel']]);
    // De outra pasta: não é com este Runner.
    await act(async () => runStored.listener(runOf('2026-12-12T11:00:00Z', [], 'outra')));
    expect(document.body.textContent).not.toContain('A newer run');
    await act(async () => runStored.listener(newer));
    expect(document.body.textContent).toContain('A newer run of this folder finished at');
    await remove('Pay');
    await remove('Order');
    expect(saveLastRun).not.toHaveBeenCalled();
    expect(clearLastRun).not.toHaveBeenCalled();
    (loadLastRun as any).mockResolvedValueOnce(newer);
    await act(async () => byText('Load it').click());
    await settle();
    expect(document.body.textContent).not.toContain('A newer run');
  });

  it('um run novo daqui volta a ser o guardado', async () => {
    const { saveLastRun } = await import('./runHistory');
    await render();
    await act(async () => runStored.listener(runOf('2026-12-12T11:00:00Z', [['a', 'Order']])));
    (saveLastRun as any).mockClear();
    await run();
    expect(saveLastRun).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain('A newer run');
    await remove('Pay');
    expect(saveLastRun).toHaveBeenCalledTimes(2);
  });
});

describe('Runner: request gRPC', () => {
  it('vem desmarcada e não entra nem com "selecionar tudo"', async () => {
    const grpc = { ...req('g', 'GetOrder'), protocol: 'grpc', method: undefined, grpc: { target: 'x', method: 'm', message: '{}' } };
    await render({ ...flow, item: [req('a', 'Order'), grpc, req('b', 'Pay')] } as unknown as CollectionItem);
    const box = document.querySelector<HTMLInputElement>('#runner-row-g-1 input[type="checkbox"]')!;
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect(document.getElementById('runner-row-g-1')!.textContent).toContain('not run here');
    expect(document.body.textContent).toContain('2/3 selected');
    const all = () => [...document.querySelectorAll('label')].find(l => l.textContent?.includes('selected'))!.querySelector('input')!;
    expect(all().checked).toBe(true);
    await act(async () => all().click());
    await act(async () => all().click());
    expect(document.body.textContent).toContain('2/3 selected');
    await run();
    expect(calls).toEqual(['Order', 'Pay']);
  });
});

describe('Runner: o pedido de pausa aparece na hora', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  /** Um run com a request do passo presa até o teste soltar. */
  const holdAt = async (name: string) => {
    let release = () => {};
    gateOf = { [name]: new Promise<void>(r => { release = r; }) };
    await render();
    await run();
    return async () => { await act(async () => release()); await settle(); };
  };
  afterEach(() => { gateOf = {}; });

  it('"Pausing…" e o que se espera; depois, "Paused" com o próximo passo', async () => {
    const answer = await holdAt('Order');
    await act(async () => byText('Pause').click());
    const button = byText('Pausing…') as HTMLButtonElement;
    // Clicar de novo, por dúvida, não desfaz nem repete.
    expect(button.disabled).toBe(true);
    expect(document.body.textContent).toContain('Pausing — waiting for Order to answer');
    await answer();
    expect(calls).toEqual(['Order']);
    expect(document.body.textContent).toContain('Paused · 1/3 done — Resume continues from Pay');
    expect(byText('Pausing…')).toBeUndefined();
    await act(async () => byText('Resume').click());
    await settle();
    expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
  });

  it('"Keep running" desiste da pausa', async () => {
    const answer = await holdAt('Order');
    await act(async () => byText('Pause').click());
    await act(async () => byText('Keep running').click());
    expect(byText('Pause')).toBeTruthy();
    await answer();
    expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
  });

  it('pedida no último passo: o run termina inteiro, sem ficar preso em "Pausing…"', async () => {
    const answer = await holdAt('Cancel');
    await act(async () => byText('Pause').click());
    await answer();
    expect(byText('Resume')).toBeUndefined();
    expect(byText('Run again')).toBeTruthy();
    const { saveLastRun } = await import('./runHistory');
    expect((saveLastRun as any).mock.calls.at(-1)[0].entries.every((e: any) => e.outcome)).toBe(true);
    expect(byText('Pausing…')).toBeUndefined();
  });
});

describe('Runner: Stop não abre o passo cancelado', () => {
  it('a primeira falha só abre sozinha quando o run termina por si', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    const { REQUEST_CANCELLED } = await import('./runCollectionRequest');
    let release = () => {};
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    extraOf = { Order: { status: 'error', errorMessage: REQUEST_CANCELLED, httpStatus: undefined } };
    try {
      await render();
      await run();
      await act(async () => byText('Stop').click());
      await act(async () => release());
      for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
      expect(document.getElementById('runner-row-a-1')!.textContent).toContain('Cancelled (Stop)');
      expect(document.querySelector('[aria-current="true"]')).toBeNull();
    } finally {
      gateOf = {};
    }
  });
});

describe('Runner: Esc com o detalhe ao lado', () => {
  it('o primeiro Esc fecha o detalhe; o segundo, o Runner', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    const onClose = vi.fn();
    await act(async () => root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose })));
    statusOf = { Pay: 500 };
    await run();
    const opened = () => document.querySelector('[id^="runner-row-"][aria-current="true"]')?.id;
    expect(opened()).toBe('runner-row-b-1');
    const esc = () => act(async () => {
      byText('Reports').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    await esc();
    expect(opened()).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
    await esc();
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Runner: tamanho da janela e da lista', () => {
  const box = (el: Element, left: number, top: number, width: number, height: number) => {
    el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
  };
  const mouse = (target: EventTarget, type: string, x: number, y = 0) =>
    act(async () => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })); });
  const dialog = () => document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;

  it('puxar o canto muda o tamanho, que fica salvo; duplo clique volta ao padrão; maximizar ocupa a janela', async () => {
    await render();
    box(dialog(), window.innerWidth / 2 - 300, window.innerHeight / 2 - 200, 600, 400);
    const corner = document.querySelector('[data-resize-edge="se"]')!;
    await mouse(corner, 'mousedown', 0, 0);
    await mouse(window, 'mousemove', 50, 30);
    await mouse(window, 'mouseup', 50, 30);
    // O happy-dom descarta o min(…) do style: o que se confere é o salvo.
    expect(JSON.parse(localStorage.getItem('devflow_runner_size')!)).toMatchObject({ width: 700, height: 460 });

    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Maximize"]')!.click());
    expect(JSON.parse(localStorage.getItem('devflow_runner_size')!)).toMatchObject({ width: 700, maximized: true });
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Restore the size"]')!.click());
    expect(JSON.parse(localStorage.getItem('devflow_runner_size')!).maximized).toBeUndefined();

    await mouse(corner, 'dblclick', 0);
    expect(localStorage.getItem('devflow_runner_size')).toBeNull();
  });

  it('a divisória só existe com o detalhe ao lado, e muda a largura da lista', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    await render();
    const handle = () => document.querySelector<HTMLElement>('[aria-label="Resize the list"]');
    // Antes do run, a pré-visualização também usa o detalhe ao lado — mesmo layout de depois.
    expect(handle()).not.toBeNull();
    await run();
    const list = document.querySelector<HTMLElement>('[data-runner-scroll]')!;
    expect(list.style.width).toBe('54%');
    box(list.parentElement!, 100, 0, 1000, 400);
    await mouse(handle()!, 'mousedown', 640);
    await mouse(window, 'mousemove', 500);
    await mouse(window, 'mouseup', 500);
    expect(list.style.width).toBe('40%');
    expect(localStorage.getItem('devflow_runner_split')).toBe('0.4');
    // Não passa do mínimo da lista (300 px).
    await act(async () => { handle()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); });
    expect(list.style.width).toBe('30%');
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Show the step detail beside the list"]')!.click());
    expect(handle()).toBeNull();
    expect(list.style.width).toBe('');
  });
});

describe('Runner: campo Iterations', () => {
  it('apagar pra digitar outro número não volta a 1 (o "5" não vira "15")', async () => {
    await render();
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Iterations"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = async (v: string) => act(async () => { setter.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await type('');
    expect(input.value).toBe('');
    await type('5');
    expect(input.value).toBe('5');
    // Vazio e sai do campo: volta o último número válido.
    await type('');
    await act(async () => { input.focus(); input.blur(); });
    expect(input.value).toBe('5');
    await type('99');
    await act(async () => { input.focus(); input.blur(); });
    expect(input.value).toBe('50');
  });
});

describe('Runner: rodapé', () => {
  it('a linha do tempo leva ao passo; os relatórios ficam num menu só', async () => {
    await render();
    await run();
    const track = document.querySelector<HTMLButtonElement>('button[aria-label="Run timeline"]')!;
    // Trilha de 300 px; o Pay é o segundo dos três passos.
    track.getBoundingClientRect = () => ({ left: 0, width: 300, top: 0, height: 10, right: 300, bottom: 10, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const { buildWaterfall } = await import('./runWaterfall');
    const scrolled: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { scrolled.push(this.id); };
    try {
      // O meio do segmento do Pay (posição e largura em % da trilha).
      const [left, width] = track.dataset.steps!.split(' ')[1].split('@')[1].split(':').map(Number);
      const payAt = (left + width / 2) * 3;
      await act(async () => track.dispatchEvent(new MouseEvent('mousemove', { clientX: payAt, bubbles: true })));
      expect(document.querySelector('[role="tooltip"]')?.textContent).toMatch(/^Pay — started at \+/);
      // Recua a mesma fração em que está: no começo da trilha encosta à
      // esquerda, no fim à direita (antes saía cortada da janela).
      const tip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
      expect(tip.style.transform).toBe('translateX(-' + tip.style.left + ')');
      await act(async () => track.dispatchEvent(new MouseEvent('click', { clientX: payAt, bubbles: true })));
      await act(async () => { await new Promise(r => setTimeout(r, 30)); });
      expect(scrolled).toContain('runner-row-b-1');
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
    // Cada request com a sua cor, nas barrinhas da lista também.
    const bar = (id: string) => (document.querySelector(`#runner-row-${id} span[style*="left"]`) as HTMLElement | null)?.style.background;
    expect(new Set(['a-1', 'b-1', 'c-1'].map(bar)).size).toBe(3);
    expect(byText('HTML')).toBeUndefined();
    await act(async () => byText('Reports').click());
    const items = [...document.querySelectorAll('[role="menuitem"]')].map(i => i.querySelector('span span')?.textContent);
    expect(items).toEqual(['HTML report', 'JSON export', 'JUnit XML']);
    const { save } = await import('@tauri-apps/plugin-dialog');
    (save as any).mockClear();
    await act(async () => (document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[2]).click());
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect((save as any).mock.calls[0][0].title).toBe('Export JUnit report');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // Esc com o menu aberto fecha o menu e deixa o Runner aberto.
    const onClose = vi.fn();
    await act(async () => { root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose })); });
    await act(async () => byText('Reports').click());
    await act(async () => { byText('Reports').focus(); byText('Reports').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // Sem o menu, o Esc fecha o Runner como antes.
    await act(async () => { byText('Reports').focus(); byText('Reports').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Runner: Stop send na espera entre tentativas', () => {
  it('para na hora, sem esperar o fim da espera do Retry', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ retries: 3 }));
    extraOf = { Order: { resolvedUrl: 'http://x' } };
    await render();
    await run();
    calls.length = 0;
    extraOf = { Order: { resolvedUrl: 'http://x', status: 'error', httpStatus: undefined, errorMessage: 'operation timed out', sentMethod: 'GET' } };
    try {
      const row = document.getElementById('runner-row-a-1')!;
      await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await act(async () => row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!.click());
      await act(async () => { await new Promise(r => setTimeout(r, 50)); });
      // Primeira tentativa feita; esperando 1 s pra segunda.
      expect(calls).toEqual(['Order']);
      const started = Date.now();
      await act(async () => byText('Stop send').click());
      await vi.waitFor(() => expect(byText('Stop send')).toBeUndefined(), { timeout: 3000, interval: 20 });
      expect(Date.now() - started).toBeLessThan(600);
      expect(calls).toEqual(['Order']);
    } finally {
      extraOf = {};
    }
  });
});

describe('Runner: cor de cada request', () => {
  it('escolhida na bolinha da linha, vale na barra e fica guardada; Automatic volta', async () => {
    await render();
    await run();
    const bar = (id: string) => (document.querySelector(`#runner-row-${id} span[style*="left"]`) as HTMLElement).style.background;
    const before = bar('a-1');
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Color of Order in the timeline"]')!.click());
    const swatch = document.querySelector<HTMLButtonElement>('[role="dialog"][aria-label="Choose a color"] button[aria-label="#22d3ee"]')!;
    await act(async () => swatch.click());
    expect(bar('a-1')).not.toBe(before);
    expect(JSON.parse(localStorage.getItem('devflow_runner_request_colors')!)).toEqual({ a: '#22d3ee' });
    // A linha não abriu com o clique na bolinha.
    expect(document.getElementById('runner-row-a-1')!.textContent).not.toContain('http://');
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Color of Order in the timeline"]')!.click());
    await act(async () => byText('Automatic').click());
    expect(bar('a-1')).toBe(before);
    expect(localStorage.getItem('devflow_runner_request_colors')).toBeNull();
    // Perto do fim da lista: abre pra cima; com espaço, pra baixo.
    const rect = (bottom: number) => () => ({ bottom, top: bottom - 10, left: 0, right: 10, width: 10, height: 10, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const scroller = document.querySelector<HTMLElement>('[data-runner-scroll]')!;
    const dot = document.querySelector<HTMLButtonElement>('button[aria-label="Color of Pay in the timeline"]')!;
    scroller.getBoundingClientRect = rect(500);
    dot.getBoundingClientRect = rect(450);
    await act(async () => dot.click());
    expect(document.querySelector('[aria-label="Choose a color"]')!.getAttribute('data-upward')).toBe('true');
    await act(async () => dot.click());
    dot.getBoundingClientRect = rect(100);
    await act(async () => dot.click());
    expect(document.querySelector('[aria-label="Choose a color"]')!.hasAttribute('data-upward')).toBe(false);
  });
});

describe('Runner: "Add as expected" na resposta de um passo', () => {
  it('grava no Post-response da request do passo o status e o código de erro da resposta', async () => {
    const body = '{"notifications":[{"code":"InvalidField.CompanyName","message":"The \'CompanyName\' has a maximum length 64 characters."}]}';
    statusOf = { Order: 400 };
    extraOf = { Order: { fullResponseBody: body, responseBodySnippet: body, responseSize: body.length, resolvedUrl: 'http://x' } };
    const onUpdateRequestScript = vi.fn();
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {}, onUpdateRequestScript }));
    });
    await run();
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const add = [...row.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Add as expected')!;
    expect(add).toBeTruthy();
    await act(async () => add.click());
    expect(onUpdateRequestScript).toHaveBeenCalledTimes(1);
    const [requestId, phase, script] = onUpdateRequestScript.mock.calls[0];
    expect([requestId, phase]).toEqual(['a', 'postResponse']);
    expect(script).toContain('400');
    expect(script).toContain('InvalidField.CompanyName');
  });

  it('resposta cortada (só um pedaço guardado): o botão fica desligado', async () => {
    const body = '{"notifications":[';
    extraOf = { Order: { fullResponseBody: body, responseBodySnippet: body, responseSize: 5000, resolvedUrl: 'http://x' } };
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {}, onUpdateRequestScript: vi.fn() }));
    });
    await run();
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const add = [...row.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Add as expected') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
  });
});

describe('Runner: remover passos, Refresh e Discard', () => {
  const removeButton = (name: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${name} from this run"]`)!;
  const refresh = () => document.querySelector<HTMLButtonElement>('button[title^="Reload all the steps"]')!;

  it('remover um passo da lista: ele não roda; o Refresh traz todos de volta', async () => {
    await render();
    await act(async () => removeButton('Pay').click());
    expect(document.body.textContent).toContain('1 removed');
    expect(document.body.textContent).toContain('2/2 selected');
    await run();
    expect(calls).toEqual(['Order', 'Cancel']);

    // Remover também depois de executar: a linha sai dos resultados.
    await act(async () => removeButton('Cancel').click());
    expect(document.getElementById('runner-row-c-1')).toBeNull();
    expect(document.body.textContent).toContain('2 removed');

    await act(async () => refresh().click());
    expect(document.body.textContent).not.toContain('removed');
    calls.length = 0;
    await act(async () => byText('Edit steps').click());
    expect(document.body.textContent).toContain('3/3 selected');
    await run();
    expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
  });

  it('Discard aparece no run restaurado ao abrir e também depois de uma execução', async () => {
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      finishedAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      entries: [{ id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success',
        outcome: { itemId: 'a', status: 'success', httpStatus: 200, responseTime: 5, tests: [], envAfter: {}, logs: [], variablesSet: [] } }],
    });
    await render();
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(document.body.textContent).toContain('Last run');
    expect(byText('Discard')).toBeTruthy();

    await act(async () => byText('Edit steps').click());
    await run();
    expect(byText('Discard')).toBeTruthy();
    // Descarta tem confirmação: primeiro clique só avisa, segundo confirma.
    await act(async () => byText('Discard').click());
    await act(async () => byText('Click to confirm').click());
    expect(document.body.textContent).toContain('3/3 selected');
  });

  it('Discard no run restaurado ao abrir: apaga o guardado e volta à lista', async () => {
    const { loadLastRun, clearLastRun } = await import('./runHistory');
    (clearLastRun as any).mockClear();
    (loadLastRun as any).mockResolvedValueOnce({
      finishedAt: new Date().toISOString(),
      entries: [{ id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success',
        outcome: { itemId: 'a', status: 'success', httpStatus: 200, responseTime: 5, tests: [], envAfter: {}, logs: [], variablesSet: [] } }],
    });
    await render();
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    await act(async () => byText('Discard').click());
    await act(async () => byText('Click to confirm').click());
    expect(clearLastRun).toHaveBeenCalledWith('flow');
    expect(document.body.textContent).not.toContain('Last run');
    expect(document.body.textContent).toContain('3/3 selected');
  });
});

describe('Runner: remover com o run pausado ou já guardado', () => {
  const removeButton = (name: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${name} from this run"]`)!;
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('passo removido com o run pausado NÃO roda no Resume', async () => {
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await render();
      await act(async () => { byText('Run').click(); });
      await settle();
      // Order está em andamento: pausa (para antes do Pay)…
      await act(async () => byText('Pause').click());
      release();
      await settle();
      expect(byText('Resume')).toBeTruthy();
      // …remove o Pay e retoma.
      await act(async () => removeButton('Pay').click());
      await act(async () => byText('Resume').click());
      await settle();
      expect(calls).toEqual(['Order', 'Cancel']);
      expect(document.getElementById('runner-row-b-1')).toBeNull();
    } finally {
      gateOf = {};
    }
  });

  it('remover depois de rodar atualiza o run guardado (a linha não volta ao reabrir)', async () => {
    const { saveLastRun } = await import('./runHistory');
    await render();
    await run();
    (saveLastRun as any).mockClear();
    await act(async () => removeButton('Cancel').click());
    expect(saveLastRun).toHaveBeenCalledTimes(1);
    const stored = (saveLastRun as any).mock.calls[0][0];
    expect(stored.entries.map((e: any) => e.name)).toEqual(['Order', 'Pay']);
  });
});

describe('Runner: run restaurado — reenviar um passo e Add as expected com dados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const openRow = async (id: string) => {
    const row = document.getElementById(id)!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    return row;
  };
  const restored = (entry: Record<string, unknown>) => ({
    collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-25T10:00:00Z', startedAt: '2026-11-25T09:59:00Z',
    entries: [{ id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success', ...entry }],
  });

  it('reenviar só um passo de um run restaurado conta como execução: a faixa "Last run" sai e o Discard continua', async () => {
    const withBody = {
      ...flow,
      item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"x":1}', bodyType: 'raw' } }, req('b', 'Pay')],
    } as unknown as CollectionItem;
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce(
      restored({ outcome: { itemId: 'a', status: 'success', httpStatus: 200, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [], resolvedUrl: 'http://x' } })
    );
    await render(withBody);
    await settle();
    expect(document.body.textContent).toContain('Last run');
    expect(byText('Discard')).toBeTruthy();
    const row = await openRow('runner-row-a-1');
    const send = row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!;
    await act(async () => send.click());
    await settle();
    expect(calls).toEqual(['Order']);
    expect(document.body.textContent).not.toContain('Last run');
    expect(byText('Discard')).toBeTruthy();
  });

  it('Add as expected numa linha de dados: o primeiro clique avisa, o segundo grava', async () => {
    const body = '{"notifications":[{"code":"Caso1.Erro"}]}';
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce(
      restored({
        rowIndex: 0, rowLabel: 'caso 1',
        outcome: { itemId: 'a', status: 'success', httpStatus: 400, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [], fullResponseBody: body, responseBodySnippet: body, responseSize: body.length },
      })
    );
    const onUpdateRequestScript = vi.fn();
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {}, onUpdateRequestScript }));
    });
    await settle();
    const row = await openRow('runner-row-a-1');
    const add = () => [...row.querySelectorAll('button')].find(b => /Add as expected|click to confirm/.test(b.textContent ?? ''))!;
    expect(add().title).toMatch(/shared by every data row/);
    await act(async () => add().click());
    expect(onUpdateRequestScript).not.toHaveBeenCalled();
    expect(add().textContent).toContain('Applies to every data row — click to confirm');
    await act(async () => add().click());
    expect(onUpdateRequestScript).toHaveBeenCalledTimes(1);
    expect(onUpdateRequestScript.mock.calls[0][2]).toContain('Caso1.Erro');
  });
});

describe('Runner: "Add as expected" em resposta sem corpo', () => {
  it('passo 204 (sem corpo): o botão fica no bloco da URL e grava só o teste de status', async () => {
    statusOf = { Order: 204 };
    extraOf = { Order: { resolvedUrl: 'http://x/journey/1' } };
    const onUpdateRequestScript = vi.fn();
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {}, onUpdateRequestScript }));
    });
    await run();
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const add = [...row.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Add as expected')!;
    expect(add).toBeTruthy();
    expect(add.title).toMatch(/no body/);
    await act(async () => add.click());
    const script = onUpdateRequestScript.mock.calls[0][2] as string;
    expect(script).toContain('Status code is 204');
    expect(script).not.toContain('expected fields');
  });
});

describe('Runner: "Add as expected" quando o corpo não foi guardado', () => {
  it('run restaurado sem o corpo (mas com tamanho > 0): o botão fica desligado, não grava só o status', async () => {
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-25T10:00:00Z',
      entries: [{
        id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success',
        outcome: { itemId: 'a', status: 'success', httpStatus: 400, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [], responseSize: 812, resolvedUrl: 'http://x' },
      }],
    });
    const onUpdateRequestScript = vi.fn();
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {}, onUpdateRequestScript }));
    });
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const add = [...row.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Add as expected') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toMatch(/was not kept/);
  });
});

describe('Runner: Run from here e Run again — casos que quebravam', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const ok = (itemId: string) => ({ itemId, status: 'success', httpStatus: 500, responseTime: 1, tests: [], envAfter: {}, logs: [], variablesSet: [] });

  it('run restaurado com uma request que saiu da pasta: Run from here marca erro nela e o run termina', async () => {
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-25T10:00:00Z',
      entries: [
        { id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success', outcome: ok('a') },
        { id: 'z-1', itemId: 'z', iteration: 1, name: 'Apagada', method: 'POST', state: 'success', outcome: ok('z') },
      ],
    });
    await render();
    await settle();
    const runFromHere = document.querySelector<HTMLButtonElement>('#runner-row-a-1 button[title^="Run from here"]')!;
    await act(async () => runFromHere.click());
    await settle();
    expect(calls).toEqual(['Order']);
    expect(document.getElementById('runner-row-z-1')!.textContent).toContain('no longer in this folder');
    // Não ficou preso "rodando": o rodapé de fim de run voltou.
    expect(byText('Run again')).toBeTruthy();
    expect(document.querySelector('[aria-label="Running"]')).toBeNull();
  });

  it('só algumas linhas de dados: Run from here manda os valores da MESMA linha', async () => {
    const one = { ...flow, item: [req('a', 'Order')] } as CollectionItem;
    await render(one);
    await act(async () => byText('Choose file').click());
    await settle();
    // Deixa a linha 1 (c1) de fora: rodam a 2 (c2) e a 3 (c3).
    await act(async () => document.querySelector<HTMLButtonElement>('button[title="Choose which rows run"]')!.click());
    const firstRow = [...document.querySelectorAll<HTMLLabelElement>('label')].find(l => l.textContent?.includes('c1'))!;
    await act(async () => firstRow.querySelector('input')!.click());
    await run();
    expect(envs.map(e => e.caso)).toEqual(['c2', 'c3']);
    envs.length = 0;
    calls.length = 0;
    const runFromHere = document.querySelector<HTMLButtonElement>('#runner-row-a-1 button[title^="Run from here"]')!;
    await act(async () => runFromHere.click());
    await settle();
    // Antes: a linha era deduzida da iteração e saía c1, c2.
    expect(envs.map(e => e.caso)).toEqual(['c2', 'c3']);
  });

  it('Run again some enquanto um passo é reenviado sozinho', async () => {
    const withBody = {
      ...flow,
      item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"x":1}', bodyType: 'raw' } }],
    } as unknown as CollectionItem;
    extraOf = { Order: { resolvedUrl: 'http://x' } };
    await render(withBody);
    await run();
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      const row = document.getElementById('runner-row-a-1')!;
      await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await act(async () => row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!.click());
      await settle();
      expect(byText('Run again')).toBeUndefined();
      release();
      await settle();
      expect(byText('Run again')).toBeTruthy();
    } finally {
      gateOf = {};
    }
  });
});

describe('Runner: fechar no meio, Resume com o script novo e variável sem environment', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('fechar o painel com o run no ar para o run: nada mais é enviado nem gravado, e ele fica guardado', async () => {
    const { saveLastRun } = await import('./runHistory');
    (saveLastRun as any).mockClear();
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await render();
      await act(async () => { byText('Run').click(); });
      await settle();
      // Fecha como o AppLayout fecha: item null, open false.
      await act(async () => {
        root.render(React.createElement(CollectionRunnerPanel, { item: null, open: false, onClose: () => {} }));
      });
      release();
      await settle();
      expect(calls).toEqual(['Order']);
      expect(patchEnvironmentVariables).not.toHaveBeenCalled();
      expect(saveLastRun).toHaveBeenCalled();
      const stored = (saveLastRun as any).mock.calls.at(-1)[0];
      expect(stored.collectionId).toBe('flow');
      expect(stored.entries.map((e: any) => e.state)).toEqual(['pending', 'pending', 'pending']);
      // Reabrir: nenhum run fantasma — o Run fica livre e roda uma vez só.
      calls.length = 0;
      await render();
      await settle();
      await run();
      expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
    } finally {
      gateOf = {};
    }
  });

  it('script editado durante o Pause vale no Resume', async () => {
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await render();
      await act(async () => { byText('Run').click(); });
      await settle();
      await act(async () => byText('Pause').click());
      release();
      await settle();
      // A árvore muda (o script do Pay editado no Runner, como faz o AppLayout).
      const edited = {
        ...flow,
        item: flow.item!.map(r =>
          r.id === 'b' ? { ...r, request: { ...(r as any).request, scripts: { postResponse: 'pm.test("novo", () => {})' } } } : r
        ),
      } as CollectionItem;
      await render(edited);
      await act(async () => byText('Resume').click());
      await settle();
      expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
      expect(sentItems[1].request.scripts?.postResponse).toContain('novo');
    } finally {
      gateOf = {};
    }
  });

  it('sem environment: a caixa da variável fica desligada e diz o porquê', async () => {
    extraOf = { Order: { usedVariables: ['base'], resolvedUrl: 'http://x' } };
    await render();
    await run();
    const select = [...document.querySelectorAll<HTMLSelectElement>('select')].find(s => s.textContent?.includes('No Environment'))!;
    await act(async () => {
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const input = [...row.querySelectorAll<HTMLInputElement>('input')].find(i => i.title.includes('environment'))!;
    expect(input.disabled).toBe(true);
    expect(input.title).toMatch(/Choose an environment/);
    expect(row.textContent).toContain('No environment selected');
  });
});

describe('Runner: setNextRequest com vários flows e limpeza; Resume com tabela de dados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const us = () =>
    ({
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Login'), req('b', 'Order')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Login'), req('d', 'Check')] },
      ],
    }) as unknown as CollectionItem;

  it('setNextRequest(null) encerra só o flow do passo: o outro flow roda', async () => {
    extraOf = { Order: { nextRequest: null } };
    await render(us());
    await run();
    expect(calls).toEqual(['Login', 'Order', 'Login', 'Check']);
    expect(sentItems.map(s => s.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('setNextRequest("Login") salta pro Login do MESMO flow, não pro do outro cenário', async () => {
    // Só o primeiro Check pede o salto; o segundo segue normal.
    let asked = false;
    extraOf = {};
    Object.defineProperty(extraOf, 'Check', {
      enumerable: true,
      get: () => {
        if (asked) return {};
        asked = true;
        return { nextRequest: 'Login' };
      },
    });
    await render(us());
    await run();
    expect(sentItems.map(s => s.id)).toEqual(['a', 'b', 'c', 'd', 'c', 'd']);
  });

  it('setNextRequest(null) não pula o passo de limpeza (Always run)', async () => {
    await render();
    const cancelRow = [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Cancel'));
    await act(async () => cancelRow!.querySelector<HTMLButtonElement>('button[title^="Mark as cleanup"]')!.click());
    extraOf = { Order: { nextRequest: null } };
    await run();
    // O Pay é pulado pelo salto; o Cancel (limpeza) roda.
    expect(calls).toEqual(['Order', 'Cancel']);
    expect(document.getElementById('runner-row-b-1')!.textContent).toContain('skipped');
  });

  it('variável corrigida no Pause vale nas linhas de dados seguintes', async () => {
    const one = { ...flow, item: [req('a', 'Order')] } as CollectionItem;
    await render(one);
    await act(async () => byText('Choose file').click());
    await settle();
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await act(async () => { byText('Run').click(); });
      await settle();
      await act(async () => byText('Pause').click());
      release();
      gateOf = {};
      await settle();
      // A pessoa corrige a variável no environment durante o Pause.
      envValues[0] = { key: 'base', value: 'corrigido', enabled: true };
      await render(one);
      await act(async () => byText('Resume').click());
      await settle();
      expect(envs.map(e => `${e.caso}:${e.base}`)).toEqual(['c1:x', 'c2:corrigido', 'c3:corrigido']);
      // O que a linha 1 gravou não vaza pras seguintes.
      expect(envs[1].set_Order).toBeUndefined();
    } finally {
      gateOf = {};
    }
  });
});

describe('Runner: laço com setNextRequest e "Stop entire run"', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  /** O Order volta a si mesmo nas primeiras `turns` voltas, com o status dado. */
  const polling = (turns: number, status: number) => {
    let n = 0;
    extraOf = {};
    Object.defineProperty(extraOf, 'Order', {
      enumerable: true,
      get: () => (++n <= turns ? { httpStatus: status, nextRequest: 'Order' } : {}),
    });
  };

  it('a linha conta as voltas e as que falharam', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ stopOnFailure: false }));
    polling(2, 500);
    await render();
    await run();
    expect(calls).toEqual(['Order', 'Order', 'Order', 'Pay', 'Cancel']);
    // Antes: só a última volta aparecia, verde.
    expect(document.getElementById('runner-row-a-1')!.textContent).toContain('×3 · 2 failed');
    expect(document.getElementById('runner-row-b-1')!.textContent).not.toContain('×');
  });

  it('Pause no salto de volta ao 1º passo: o Resume mantém o que a linha gravou', async () => {
    const one = { ...flow, item: [req('a', 'Order')] } as CollectionItem;
    await render(one);
    await act(async () => byText('Choose file').click());
    await settle();
    polling(1, 200);
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await act(async () => { byText('Run').click(); });
      await settle();
      await act(async () => byText('Pause').click());
      release();
      gateOf = {};
      await settle();
      // O que o passo gravou já chegou no environment (aqui a gravação é de mentira).
      envValues.push({ key: 'set_Order', value: '1', enabled: true });
      await render(one);
      await act(async () => byText('Resume').click());
      await settle();
      expect(envs.map(e => e.caso)).toEqual(['c1', 'c1', 'c2', 'c3']);
      // Antes: undefined na segunda volta (o contador do polling recomeçava).
      expect(envs[1].set_Order).toBe('1');
      expect(envs[2].set_Order).toBeUndefined();
    } finally {
      gateOf = {};
    }
  });

  it('"Stop entire run" não diz que os outros flows continuaram', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ stopOnFailure: true, stopAllOnFailure: true }));
    statusOf = { Order: 500 };
    await render({
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Um', type: 'folder', item: [req('a', 'Order')] },
        { id: 'f2', name: 'Dois', type: 'folder', item: [req('b', 'Pay')] },
      ],
    } as unknown as CollectionItem);
    await run();
    expect(calls).toEqual(['Order']);
    expect(document.body.textContent).toContain('the rest stayed pending');
    expect(document.body.textContent).not.toContain('the other flows continued');
  });
});

describe('Runner: limpeza depois do Stop', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('oferece os passos "Always run" que faltaram e manda só eles, com o que o run deixou', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ isolated: true }));
    await render();
    const cancelRow = [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Cancel'));
    await act(async () => cancelRow!.querySelector<HTMLButtonElement>('button[title^="Mark as cleanup"]')!.click());
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await act(async () => { byText('Run').click(); });
      await settle();
      expect(byText('Run cleanup')).toBeUndefined();
      await act(async () => byText('Stop').click());
      release();
      gateOf = {};
      await settle();
      expect(calls).toEqual(['Order']);
      expect(document.body.textContent).toContain('Stopped before 1 cleanup step');
      await act(async () => byText('Run cleanup').click());
      await settle();
      expect(calls).toEqual(['Order', 'Cancel']);
      // Isolado: o id criado pelo Order só existe no run.
      expect(envs[1].set_Order).toBe('1');
      expect(document.getElementById('runner-row-c-1')!.textContent).toContain('cleanup');
      expect(byText('Run cleanup')).toBeUndefined();
    } finally {
      gateOf = {};
    }
  });

  it('passo cancelado no ar não passa nada adiante; o que a pessoa corrigiu depois do Stop, sim', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ isolated: true }));
    await render();
    const cancelRow = [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Cancel'));
    await act(async () => cancelRow!.querySelector<HTMLButtonElement>('button[title^="Mark as cleanup"]')!.click());
    // O Pay grava no Pre-request e é interrompido no ar.
    extraOf = { Pay: { status: 'error', errorMessage: 'Request cancelled by user', envAfter: { set_Order: 'do passo cancelado' } } };
    let release!: () => void;
    gateOf = { Pay: new Promise<void>(r => { release = r; }) };
    try {
      await act(async () => { byText('Run').click(); });
      await settle();
      await act(async () => byText('Stop').click());
      release();
      gateOf = {};
      await settle();
      envValues[0] = { key: 'base', value: 'corrigido', enabled: true };
      await render();
      await act(async () => byText('Run cleanup').click());
      await settle();
      expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
      expect(envs[2]).toMatchObject({ set_Order: '1', base: 'corrigido' });
    } finally {
      gateOf = {};
    }
  });

  it('Stop sem passo de limpeza marcado não oferece nada', async () => {
    await render();
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await act(async () => { byText('Run').click(); });
      await settle();
      await act(async () => byText('Stop').click());
      release();
      await settle();
      expect(byText('Run cleanup')).toBeUndefined();
    } finally {
      gateOf = {};
    }
  });
});

describe('Runner: polling no Run do flow', () => {
  it('conta as voltas e as que falharam, como no Run de cima', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ stopOnFailure: false }));
    let n = 0;
    extraOf = {};
    Object.defineProperty(extraOf, 'Order', { enumerable: true, get: () => (++n <= 2 ? { httpStatus: 500, nextRequest: 'Order' } : {}) });
    await render({
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Um', type: 'folder', item: [req('a', 'Order')] },
        { id: 'f2', name: 'Dois', type: 'folder', item: [req('b', 'Pay')] },
      ],
    } as unknown as CollectionItem);
    await act(async () => document.querySelector<HTMLButtonElement>('button[title="Run only this flow now"]')!.click());
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
    expect(calls).toEqual(['Order', 'Order', 'Order']);
    expect(document.getElementById('runner-row-a-1')!.textContent).toContain('×3 · 2 failed');
  });
});

describe('Runner: cookies por linha da tabela de dados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const jars = () => vi.mocked(runCollectionRequest).mock.calls.slice(from).map(([, , options]) => options!);
  let from = 0;
  const two = { ...flow, item: [req('a', 'Order'), req('b', 'Pay')] } as CollectionItem;
  const hereButton = (id: string) => document.getElementById(id)!.querySelector<HTMLButtonElement>('button[title^="Run from here"]')!;

  it('cada linha tem os seus, partindo dos do app; Run from here no meio segue com os da linha', async () => {
    await render(two);
    await act(async () => byText('Choose file').click());
    await settle();
    from = vi.mocked(runCollectionRequest).mock.calls.length;
    await run();
    await settle();
    const first = jars();
    expect(first).toHaveLength(6);
    expect(first.every(o => o.cookieJar && o.cookieJarFromApp)).toBe(true);
    // Os dois passos da linha juntos; três linhas, três potes.
    expect([0, 2, 4].every(i => first[i].cookieJar === first[i + 1].cookieJar)).toBe(true);
    expect(new Set(first.map(o => o.cookieJar)).size).toBe(3);

    from += 6;
    await act(async () => hereButton('runner-row-b-2').click());
    await settle();
    const again = jars();
    expect(again).toHaveLength(3);
    // O Pay da linha 2 continua a sessão dela; a linha 3, refeita do início, recomeça.
    expect(again[0].cookieJar).toBe(first[2].cookieJar);
    expect(again[1].cookieJar).toBe(again[2].cookieJar);
    expect(first.map(o => o.cookieJar)).not.toContain(again[1].cookieJar);
  });

  it('Isolated: um pote pro run inteiro, partindo dos cookies do app', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ isolated: true }));
    from = vi.mocked(runCollectionRequest).mock.calls.length;
    await render(two);
    await run();
    expect(jars()).toHaveLength(2);
    expect(jars()[0]).toMatchObject({ cookieJar: jars()[1].cookieJar, cookieJarFromApp: true });
  });

  it('sem tabela, os cookies são os do app, como no Send', async () => {
    from = vi.mocked(runCollectionRequest).mock.calls.length;
    await render(two);
    await run();
    expect(jars()).toHaveLength(2);
    expect(jars().every(o => o.cookieJar === undefined)).toBe(true);
  });
});

describe('Runner: variável que vem da tabela de dados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('o chip, a caixa e a tabela Variables mostram o valor da linha, não o environment', async () => {
    const one = {
      ...flow,
      item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, url: 'http://x/{{caso}}' } }],
    } as unknown as CollectionItem;
    extraOf = { Order: { usedVariables: ['caso'], resolvedUrl: 'http://x/c1' } };
    await render(one);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    expect(envs[0].caso).toBe('c1');
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    // Antes: 'caso is not defined in this environment'.
    const chip = [...row.querySelectorAll<HTMLElement>('span')].find(s => s.textContent === '{{caso}}')!;
    expect(chip.title).toMatch(/^caso = c1 — from the data file/);
    // Antes: caixa vazia e editável (gravava no environment, que a linha cobre).
    const input = [...row.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.includes('caso:'))!;
    expect(input.value).toBe('c1');
    expect(input.disabled).toBe(true);
    expect(row.textContent).toContain('[data]');
    // Antes: 'from environment' (o aviso de valor velho).
    await act(async () => byText('Variables').click());
    const tableRow = [...document.querySelectorAll('tr')].find(tr => tr.firstElementChild?.textContent === 'caso')!;
    expect(tableRow.textContent).toContain('from data file');
    expect(tableRow.textContent).not.toContain('from environment');
  });
});

describe('Runner: coluna da tabela no Payload', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('o bloco Payload lê o valor da linha e não deixa editar a coluna no environment', async () => {
    const one = {
      ...flow,
      item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"caso":"{{caso}}","b":"{{base}}"}', bodyType: 'raw' } }],
    } as unknown as CollectionItem;
    extraOf = { Order: { usedVariables: ['caso', 'base'], resolvedUrl: 'http://x' } };
    await render(one);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    jsonBlocks.length = 0;
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const payload = jsonBlocks.filter(p => String(p.value).includes('{{caso}}')).at(-1)!;
    expect(payload).toBeTruthy();
    // Antes: variableValue era só o environment (caso → undefined, "not defined").
    expect(payload.variableValue('caso')).toBe('c1');
    expect(payload.fromData?.('caso')).toBe(true);
    // A do environment continua editável.
    expect(payload.variableValue('base')).toBe('x');
    expect(payload.fromData?.('base')).toBe(false);
  });
});

describe('Runner: tabela de dados por pasta, Stop do Send e request nova', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const close = async () => {
    await act(async () => { root.render(React.createElement(CollectionRunnerPanel, { item: null, open: false, onClose: () => {} })); });
  };
  const stepCheckbox = (name: string) =>
    [...document.querySelectorAll<HTMLDivElement>('div[id^="runner-row-"]')].find(d => d.textContent?.includes(name) && !d.textContent?.includes('selected'))!.querySelector('input[type="checkbox"]') as HTMLInputElement;

  it('abrir OUTRA pasta não leva o arquivo de dados; reabrir a mesma, sim', async () => {
    await render();
    await act(async () => byText('Choose file').click());
    await settle();
    await close();
    await render();
    await settle();
    expect(document.body.textContent).toContain('dados.csv');
    await close();
    const other = { id: 'other', name: 'Outra pasta', type: 'folder', item: [req('z', 'Health')] } as unknown as CollectionItem;
    await render(other);
    await settle();
    expect(document.body.textContent).not.toContain('dados.csv');
    await run();
    // Antes: Health três vezes, com caso = c1, c2, c3 da outra pasta.
    expect(calls).toEqual(['Health']);
    expect(envs[0].caso).toBeUndefined();
  });

  it('o Send de um passo sozinho tem Stop: cancela a request no ar e a linha fica com o resultado de antes', async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    const { runCollectionRequest } = await import('./runCollectionRequest');
    extraOf = { Order: { resolvedUrl: 'http://x' } };
    // O Send fica no bloco Payload: a request precisa de body.
    const withBody = {
      ...flow,
      item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"x":1}', bodyType: 'raw' } }],
    } as unknown as CollectionItem;
    await render(withBody);
    await run();
    patchEnvironmentVariables.mockClear();
    (invoke as any).mockClear();
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      const row = document.getElementById('runner-row-a-1')!;
      await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await act(async () => row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!.click());
      await settle();
      // Antes: nenhum Stop enquanto o passo era enviado.
      await act(async () => byText('Stop send').click());
      const sentId = (runCollectionRequest as any).mock.calls.at(-1)[2]?.requestId;
      expect(sentId).toBeTruthy();
      expect(invoke).toHaveBeenCalledWith('cancel_http_request', { requestId: sentId });
      // O Rust devolve a request como cancelada.
      extraOf = { Order: { status: 'error', httpStatus: undefined, errorMessage: 'Request cancelled by user' } };
      release();
      await settle();
      expect(patchEnvironmentVariables).not.toHaveBeenCalled();
      expect(document.getElementById('runner-row-a-1')!.textContent).not.toContain('cancelled');
      expect(byText('Stop send')).toBeUndefined();
      expect(byText('Run again')).toBeTruthy();
    } finally {
      gateOf = {};
    }
  });

  it('request que aparece na pasta com o Runner aberto entra marcada; a desmarcada continua de fora', async () => {
    await render();
    await settle();
    await act(async () => stepCheckbox('Pay').click());
    const grown = { ...flow, item: [...flow.item!, req('n', 'Nova')] } as CollectionItem;
    await render(grown);
    await settle();
    expect(document.body.textContent).toContain('3/4 selected');
    await run();
    // Antes: só Order e Cancel — a Nova ficava desmarcada sem aviso.
    expect(calls).toEqual(['Order', 'Cancel', 'Nova']);
  });
});

describe('Runner: alterar variáveis e payload antes de rodar', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const withValues = {
    ...flow,
    item: [
      {
        ...req('a', 'Order'),
        request: { ...(req('a', 'Order') as any).request, url: '{{base}}/orders', body: '{"id":"{{orderId}}"}', bodyType: 'raw' },
      },
      req('b', 'Pay'),
    ],
  } as unknown as CollectionItem;

  it('variável que um passo anterior grava: no checklist, "set by", não vermelho', async () => {
    const chained = {
      ...flow,
      item: [
        { ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, scripts: { preRequest: '', postResponse: 'pm.environment.set("orderId", pm.response.json().id)' } } },
        { ...req('b', 'Pay'), request: { ...(req('b', 'Pay') as any).request, url: '{{base}}/orders/{{orderId}}' } },
      ],
    } as unknown as CollectionItem;
    await render(chained);
    await settle();
    const payRow = document.getElementById('runner-row-b-1')!;
    await act(async () => (payRow.firstElementChild as HTMLElement).click());
    const orderId = [...payRow.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('orderId:'))!;
    expect(orderId.placeholder).toBe('set by Order during the run');
    expect(orderId.className).not.toMatch(/red/);
    // Sem o Order no run, falta de verdade.
    await act(async () => document.querySelector<HTMLInputElement>('#runner-row-a-1 input[type="checkbox"]')!.click());
    expect(orderId.placeholder).toMatch(/not set/);
  });

  it('abre o passo no checklist: a variável grava no environment e o payload editado vai no Run', async () => {
    const { runCollectionRequest } = await import('./runCollectionRequest');
    await render(withValues);
    await settle();
    const setup = document.getElementById('runner-row-a-1')!;
    await act(async () => (setup.firstElementChild as HTMLElement).click());
    const inputs = [...setup.querySelectorAll<HTMLInputElement>('input')];
    const base = inputs.find(i => i.parentElement?.textContent?.startsWith('base:'))!;
    const orderId = inputs.find(i => i.parentElement?.textContent?.startsWith('orderId:'))!;
    expect(base.value).toBe('x');
    expect(orderId.placeholder).toMatch(/not set/);

    // Variável: digita e sai do campo → grava no environment do Runner.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(base, 'http://novo');
      base.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { base.focus(); base.blur(); });
    expect(patchEnvironmentVariables).toHaveBeenCalledWith('env', { base: 'x' }, { base: 'http://novo' });

    // Payload: o bloco é editável e o Run manda o editado.
    const payload = jsonBlocks.filter(p => p.value === '{"id":"{{orderId}}"}').at(-1)!;
    expect(typeof payload.onChange).toBe('function');
    await act(async () => payload.onChange('{"id":"{{orderId}}","extra":1}'));
    expect(document.getElementById('runner-row-a-1')!.textContent).toContain('edited');
    // {{orderId}} não existe no environment: o Run avisa antes de rodar.
    await runAnyway();
    const call = (runCollectionRequest as any).mock.calls.filter((c: any[]) => c[0].id === 'a').at(-1);
    expect(call[2].bodyOverride).toBe('{"id":"{{orderId}}","extra":1}');
  });
});

describe('Runner: editar um passo que ainda não rodou, na lista de resultados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('"Last run" com os passos pendentes (0/N): a linha abre com as variáveis e o payload', async () => {
    const withValues = {
      ...flow,
      item: [
        {
          ...req('a', 'Order'),
          request: { ...(req('a', 'Order') as any).request, url: '{{base}}/orders', body: '{"id":"{{orderId}}"}', bodyType: 'raw' },
        },
      ],
    } as unknown as CollectionItem;
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-27T08:53:00Z',
      entries: [{ id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'pending' }],
    });
    await render(withValues);
    await settle();
    expect(document.body.textContent).toContain('0/1 requests');
    const row = document.getElementById('runner-row-a-1')!;
    // Antes: sem resultado, a linha não abria.
    await act(async () => (row.firstElementChild as HTMLElement).click());
    const base = [...row.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('base:'))!;
    expect(base).toBeTruthy();
    expect(base.value).toBe('x');
    expect(jsonBlocks.some(p => p.value === '{"id":"{{orderId}}"}' && typeof p.onChange === 'function')).toBe(true);
  });
});

describe('Runner: variável editada com o run no ar', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('o passo pendente editado sai com o valor novo, ainda neste run', async () => {
    const f = {
      ...flow,
      item: [req('a', 'Order'), { ...req('b', 'Pay'), request: { ...(req('b', 'Pay') as any).request, url: '{{base}}/pay' } }],
    } as unknown as CollectionItem;
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await render(f);
      await act(async () => { byText('Run').click(); });
      await settle();
      // Com o Order no ar, abre o Pay (pendente) e corrige a variável.
      const payRow = document.getElementById('runner-row-b-1')!;
      await act(async () => (payRow.firstElementChild as HTMLElement).click());
      const base = [...payRow.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('base:'))!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(base, 'corrigido');
        base.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { base.focus(); base.blur(); });
      expect(patchEnvironmentVariables).toHaveBeenCalledWith('env', { base: 'x' }, { base: 'corrigido' });
      release();
      gateOf = {};
      await settle();
      // Antes: o Pay saía com base = x (a cópia do início do run).
      expect(calls).toEqual(['Order', 'Pay']);
      expect(envs[1].base).toBe('corrigido');
    } finally {
      gateOf = {};
    }
  });
});

describe('Runner: Ctrl+Enter com valor digitado e flow no Copy failures', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('Ctrl+Enter numa caixa de variável grava o valor e o primeiro passo já sai com ele', async () => {
    const f = { ...flow, item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, url: '{{base}}/x' } }] } as unknown as CollectionItem;
    await render(f);
    await settle();
    const setup = document.getElementById('runner-row-a-1')!;
    await act(async () => (setup.firstElementChild as HTMLElement).click());
    const base = [...setup.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('base:'))!;
    await act(async () => { base.focus(); });
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(base, 'novo');
      base.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { base.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); });
    await settle();
    expect(calls).toEqual(['Order']);
    // Antes: o primeiro passo saía com base = x (o valor só era gravado no blur).
    expect(envs[0].base).toBe('novo');
    expect(patchEnvironmentVariables).toHaveBeenCalledWith('env', { base: 'x' }, { base: 'novo' });
    // E só uma vez: o blur de quando o campo some não grava de novo.
    expect(patchEnvironmentVariables.mock.calls.filter(c => c[1]?.base === 'x' && c[2]?.base === 'novo' && Object.keys(c[2]).length === 1)).toHaveLength(1);
  });

  it('Copy failures diz o flow de cada falha', async () => {
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
    const us = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Login'), req('b', 'Pay')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Login'), req('d', 'Check')] },
      ],
    } as unknown as CollectionItem;
    statusOf = { Pay: 500 };
    await render(us);
    await run();
    await act(async () => byText('Copy 1 failure').click());
    await settle();
    expect(copied).toContain('Cenário 01 / POST Pay');
  });
});

describe('Runner: passo reenviado depois do run', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('fica marcado como reenviado, e o run guardado mantém o fim do RUN', async () => {
    const { saveLastRun } = await import('./runHistory');
    const withBody = {
      ...flow,
      item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"x":1}', bodyType: 'raw' } }],
    } as unknown as CollectionItem;
    extraOf = { Order: { resolvedUrl: 'http://x' } };
    await render(withBody);
    await run();
    const runFinishedAt = (saveLastRun as any).mock.calls.at(-1)[0].finishedAt;
    // Reenvia "minutos depois".
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(Date.parse(runFinishedAt) + 10 * 60_000));
    try {
      const row = document.getElementById('runner-row-a-1')!;
      await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await act(async () => row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!.click());
      await settle();
    } finally {
      vi.useRealTimers();
    }
    const stored = (saveLastRun as any).mock.calls.at(-1)[0];
    expect(stored.entries[0].resent).toBe(true);
    // Antes: o fim guardado era o do reenvio, 10 min depois.
    expect(stored.finishedAt).toBe(runFinishedAt);
  });
});

describe('Runner: Esc', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const esc = async (el: HTMLElement) => {
    // cancelable, como o keydown de verdade: sem isso o preventDefault não vale.
    await act(async () => { el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  };

  it('num campo é do campo (não fecha o Runner); fora dele fecha, menos com um run no ar', async () => {
    const onClose = vi.fn();
    const f = { ...flow, item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, url: '{{base}}/x' } }] } as unknown as CollectionItem;
    const show = async () => act(async () => { root.render(React.createElement(CollectionRunnerPanel, { item: f, open: true, onClose })); });
    await show();
    await settle();

    // Caixa de variável do checklist: antes fechava o Runner.
    await act(async () => (document.getElementById('runner-row-a-1')!.firstElementChild as HTMLElement).click());
    const base = [...document.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('base:'))!;
    await esc(base);
    expect(onClose).not.toHaveBeenCalled();

    // Com o run no ar: o Esc fora de campo não fecha (fechar pararia o run).
    let release!: () => void;
    gateOf = { Order: new Promise<void>(r => { release = r; }) };
    try {
      await act(async () => { byText('Run').click(); });
      await settle();
      await esc(document.querySelector<HTMLElement>('[role="dialog"]')!);
      expect(onClose).not.toHaveBeenCalled();
      release();
      gateOf = {};
      await settle();
    } finally {
      gateOf = {};
    }

    // Busca com texto: o Esc limpa a busca e o Runner fica aberto.
    const search = document.querySelector<HTMLInputElement>('input[placeholder^="Find a step"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(search, 'Ord');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await esc(search);
    expect(search.value).toBe('');
    expect(onClose).not.toHaveBeenCalled();

    // Parado e fora de campo: o Esc fecha, como sempre.
    await esc(document.querySelector<HTMLElement>('[role="dialog"]')!);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Runner: espera por passo', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('marcada com o Runner aberto no flow vale também na pasta pai', async () => {
    const cenario = { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Order'), req('b', 'Checkout'), req('c', 'Status')] } as unknown as CollectionItem;
    const us = { id: 'us', name: 'US', type: 'folder', item: [cenario] } as unknown as CollectionItem;
    const checkoutRow = () => [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Checkout'))!;
    await render(cenario);
    await settle();
    await act(async () => checkoutRow().querySelector<HTMLButtonElement>('button[title="Wait a specific time after this request"]')!.click());
    await settle();
    expect(checkoutRow().querySelector('input[type="number"]')).toBeTruthy();
    await act(async () => { root.render(React.createElement(CollectionRunnerPanel, { item: null, open: false, onClose: () => {} })); });
    await render(us);
    await settle();
    // Antes: guardada pela pasta do flow, sumia na pasta da US.
    expect(checkoutRow().querySelector('input[type="number"]')).toBeTruthy();
  });
});

describe('Runner: passo de token com tabela de dados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('faz login uma vez: o token vale nas próximas linhas', async () => {
    // Como o passo real: só faz login quando o environment não tem {{msal}}.
    let logins = 0;
    Object.defineProperty(extraOf, 'Token', {
      enumerable: true,
      configurable: true,
      get: () => {
        const env = envs[envs.length - 1];
        if (env.msal) return {};
        logins++;
        return { envAfter: { ...env, msal: 'tok' }, variablesSet: [{ key: 'msal', value: 'tok', phase: 'post-response' }] };
      },
    });
    const tokenStep = { ...req('t', 'Token'), request: { ...(req('t', 'Token') as any).request, url: '', auth: { type: 'oauth2' } } };
    const f = { ...flow, item: [tokenStep, req('a', 'Order')] } as unknown as CollectionItem;
    await render(f);
    await act(async () => byText('Choose file').click());
    await settle();
    await run();
    // Antes: 3 logins (um por linha).
    expect(logins).toBe(1);
    expect(envs.filter((_, i) => calls[i] === 'Order').map(e => `${e.caso}:${e.msal}`)).toEqual(['c1:tok', 'c2:tok', 'c3:tok']);
    // O resto que uma linha grava continua sem vazar pra outra.
    expect(envs[3].set_Order).toBeUndefined();
  });
});

describe('Runner: passo solto na raiz de uma pasta com flows', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const us = () =>
    ({
      id: 'us', name: 'US', type: 'folder',
      item: [
        req('t', 'Token'),
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Order'), req('x', 'Cancel 01')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Check')] },
        req('z', 'Report'),
      ],
    }) as unknown as CollectionItem;

  it('falhou com Stop on failure: o run para; só a limpeza da raiz roda, não a dos cenários', async () => {
    localStorage.setItem('devflow_runner_always', JSON.stringify(['x', 'z']));
    statusOf = { Token: 500 };
    await render(us());
    await settle();
    await run();
    // Antes: Token, Order, Cancel 01, Check, Report — os cenários seguiam.
    expect(calls).toEqual(['Token', 'Report']);
    expect(document.body.textContent).not.toContain('the other flows continued');
  });

  it('falha dentro de um flow continua parando só aquele flow', async () => {
    statusOf = { Order: 500 };
    await render(us());
    await settle();
    await run();
    expect(calls).toEqual(['Token', 'Order', 'Check', 'Report']);
    expect(document.body.textContent).toContain('the other flows continued');
  });
});

describe('Runner: Rerun failed numa pasta com flows e passo na raiz', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('refaz o passo da raiz (o Token) junto dos flows que falharam, e não os que passaram', async () => {
    const us = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        req('t', 'Token'),
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Order')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Check')] },
        { id: 'f3', name: 'Cenário 03', type: 'folder', item: [req('d', 'Status')] },
      ],
    } as unknown as CollectionItem;
    await render(us);
    await settle();
    await act(async () => checkbox('Stop on failure').click());
    // O Token falha e dois cenários caem com 401; o terceiro passa.
    statusOf = { Token: 500, Order: 401, Check: 401 };
    await run();
    calls.length = 0;
    statusOf = {};
    await act(async () => byText('Rerun failed').click());
    await settle();
    // Antes: só Order e Check — sem refazer o Token.
    expect(calls).toEqual(['Token', 'Order', 'Check']);
  });
});

describe('Runner: passo da raiz depois dos flows na lista de resultados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('ganha um cabeçalho próprio, em vez de parecer do último flow', async () => {
    const us = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        req('t', 'Token'),
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [req('a', 'Order')] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [req('c', 'Check')] },
        req('z', 'Report'),
      ],
    } as unknown as CollectionItem;
    statusOf = { Report: 500 };
    await render(us);
    await settle();
    await run();
    const list = document.getElementById('runner-row-z-1')!.parentElement!;
    const order = [...list.children].map(c => (c.id ? c.id.replace('runner-row-', '') : c.textContent?.trim().split('·')[0].trim()));
    // Antes: ... Cenário 02, c-1, z-1 — o Report dentro do Cenário 02.
    expect(order).toEqual(['t-1', 'Cenário 01', 'a-1', 'Cenário 02', 'c-1', 'Outside the flows', 'z-1']);
    // O Token, antes dos flows, continua sem cabeçalho.
    expect(list.querySelectorAll('[data-root-header]')).toHaveLength(1);
  });
});

describe('Runner: o environment some com o Runner aberto', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const f = () =>
    ({ ...flow, item: [{ ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, url: '{{base}}/x' } }] }) as unknown as CollectionItem;
  const baseInput = () =>
    [...document.querySelectorAll<HTMLInputElement>('input')].find(i => i.parentElement?.textContent?.startsWith('base:'))!;

  it('troca de workspace: passa pro environment do app, e a variável grava nele', async () => {
    await render(f());
    await settle();
    // O workspace novo tem outro environment, que é o selecionado no app.
    envState.list = [{ id: 'env2', name: 'Outro WS', values: [{ key: 'base', value: 'y', enabled: true }] }];
    envState.selected = 'env2';
    await render(f());
    await settle();
    await act(async () => (document.getElementById('runner-row-a-1')!.firstElementChild as HTMLElement).click());
    expect(baseInput().value).toBe('y');
    expect(document.body.textContent).toContain('Editing writes to “Outro WS”');
    await run();
    // Antes: o run saía sem variáveis (o id morto do environment antigo).
    expect(envs[0].base).toBe('y');
  });

  it('sem environment nenhum pra cair: as caixas de variável ficam desligadas, em vez de gravar no vazio', async () => {
    await render(f());
    await settle();
    envState.list = [{ id: 'env3', name: 'Outro', values: [] }];
    envState.selected = null;
    await render(f());
    await settle();
    await act(async () => (document.getElementById('runner-row-a-1')!.firstElementChild as HTMLElement).click());
    // Antes: ligada, dizendo "Editing writes to “the environment”".
    expect(baseInput().disabled).toBe(true);
    expect(document.body.textContent).toContain('No environment selected');
  });
});

describe('Runner: "Accept as expected" numa linha de dados', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('o primeiro clique avisa que vale pra todas as linhas; o segundo grava', async () => {
    const withTest = {
      ...flow,
      item: [
        {
          ...req('a', 'Order'),
          request: {
            ...(req('a', 'Order') as any).request,
            scripts: { preRequest: '', postResponse: 'pm.test("Status", function () { pm.expect(pm.response.code).to.equal(200); });' },
          },
        },
      ],
    } as unknown as CollectionItem;
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-27T10:00:00Z',
      entries: [
        {
          id: 'a-1', itemId: 'a', iteration: 1, rowIndex: 0, rowLabel: 'caso 1', name: 'Order', method: 'POST', state: 'success',
          outcome: {
            itemId: 'a', status: 'success', httpStatus: 400, responseTime: 1, envAfter: {}, logs: [], variablesSet: [], resolvedUrl: 'http://x',
            tests: [{ name: 'Status', passed: false, message: 'expected 400 to equal 200', phase: 'post-response' }],
          },
        },
      ],
    });
    const onUpdateRequestScript = vi.fn();
    await act(async () => {
      root.render(React.createElement(CollectionRunnerPanel, { item: withTest, open: true, onClose: () => {}, onUpdateRequestScript }));
    });
    await settle();
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const accept = () => [...row.querySelectorAll('button')].find(b => /Accept as expected|click to confirm/.test(b.textContent ?? ''))!;
    expect(accept().title).toMatch(/shared by every data row/);
    await act(async () => accept().click());
    // Antes: gravava direto, valendo pra todas as linhas.
    expect(onUpdateRequestScript).not.toHaveBeenCalled();
    expect(accept().textContent).toContain('Applies to every data row — click to confirm');
    await act(async () => accept().click());
    expect(onUpdateRequestScript).toHaveBeenCalledTimes(1);
    expect(onUpdateRequestScript.mock.calls[0][2]).toContain('.to.equal(400)');
  });
});

describe('Runner: Isolated — refazer um passo depois de corrigir a variável', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const f = () =>
    ({
      ...flow,
      item: [req('a', 'Order'), { ...req('b', 'Pay'), request: { ...(req('b', 'Pay') as any).request, url: '{{base}}/pay', body: '{"x":1}', bodyType: 'raw' } }],
    }) as unknown as CollectionItem;
  const runIsolatedWithPayFailing = async () => {
    extraOf = { Pay: { resolvedUrl: 'http://x/pay' } };
    await render(f());
    await settle();
    await act(async () => checkbox('Isolated').click());
    statusOf = { Pay: 500 };
    await run();
    // A pessoa corrige {{base}} no environment depois do run.
    envValues[0] = { key: 'base', value: 'corrigido', enabled: true };
    await render(f());
    await settle();
    envs.length = 0;
    calls.length = 0;
    statusOf = {};
  };

  it('Run from here sai com o valor corrigido, mantendo o que o run gerou', async () => {
    await runIsolatedWithPayFailing();
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-b-1 button[title^="Run from here"]')!.click());
    await settle();
    // Antes: base = x (a foto do run).
    expect(envs[0].base).toBe('corrigido');
    // O que o Order gravou no run (isolado, fora do environment) continua.
    expect(envs[0].set_Order).toBe('1');
  });

  it('Send do passo sozinho também', async () => {
    await runIsolatedWithPayFailing();
    const row = document.getElementById('runner-row-b-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await act(async () => row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!.click());
    await settle();
    expect(envs[0].base).toBe('corrigido');
    expect(envs[0].set_Order).toBe('1');
  });

  it('com várias iterações, Run from here no começo da segunda mantém o que a primeira gerou', async () => {
    await render(f());
    await settle();
    await act(async () => checkbox('Isolated').click());
    const iterations = document.querySelector<HTMLInputElement>('input[type="number"][max="50"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(iterations, '2');
      iterations.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await run();
    envs.length = 0;
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-a-2 button[title^="Run from here"]')!.click());
    await settle();
    // Antes: partia do environment salvo, sem o set_Pay que a iteração 1 gerou.
    expect(envs[0].set_Pay).toBe('1');
  });
});

describe('Runner: Isolated — refazer um passo de um run restaurado (Runner reaberto)', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('a variável corrigida depois vale; o que o run gravou continua vindo dele', async () => {
    localStorage.setItem('devflow_runner_options', JSON.stringify({ stopOnFailure: true, retries: 0, isolated: true }));
    // Corrigida no environment depois do run.
    envValues[0] = { key: 'base', value: 'corrigido', enabled: true };
    envValues.push({ key: 'set_Order', value: 'velho-do-environment', enabled: true });
    const f = {
      ...flow,
      item: [req('a', 'Order'), { ...req('b', 'Pay'), request: { ...(req('b', 'Pay') as any).request, url: '{{base}}/pay' } }],
    } as unknown as CollectionItem;
    const outcome = (id: string, status: number, extra: Record<string, unknown> = {}) => ({
      itemId: id, status: 'success', httpStatus: status, responseTime: 1, tests: [], logs: [], variablesSet: [],
      envAfter: { base: 'x', set_Order: 'do-run' }, ...extra,
    });
    const { loadLastRun } = await import('./runHistory');
    (loadLastRun as any).mockResolvedValueOnce({
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-11-27T10:00:00Z',
      entries: [
        {
          id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success',
          outcome: outcome('a', 200, { variablesSet: [{ key: 'set_Order', value: 'do-run', phase: 'post-response' }] }),
        },
        { id: 'b-1', itemId: 'b', iteration: 1, name: 'Pay', method: 'POST', state: 'success', outcome: outcome('b', 500) },
      ],
    });
    await render(f);
    await settle();
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-b-1 button[title^="Run from here"]')!.click());
    await settle();
    // Antes: base = x (a foto do run restaurado).
    expect(envs[0].base).toBe('corrigido');
    // O que o Order gravou no run segue vindo do run, não do environment.
    expect(envs[0].set_Order).toBe('do-run');
  });
});

describe('Runner: Isolated e o passo de token', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('o token do passo de token vai pro environment (só ele): o próximo run não faz login de novo', async () => {
    let logins = 0;
    Object.defineProperty(extraOf, 'Token', {
      enumerable: true, configurable: true,
      get: () => {
        const env = envs[envs.length - 1];
        if (env.msal) return {};
        logins++;
        return { envAfter: { ...env, msal: 'tok' }, variablesSet: [{ key: 'msal', value: 'tok', phase: 'post-response' }] };
      },
    });
    // O environment de verdade ganha o que o Runner gravar.
    patchEnvironmentVariables.mockImplementation((_id: string, _before: any, after: Record<string, string>) => {
      for (const [key, value] of Object.entries(after)) envValues.push({ key, value, enabled: true });
    });
    try {
      const tokenStep = { ...req('t', 'Token'), request: { ...(req('t', 'Token') as any).request, url: '', auth: { type: 'oauth2' } } };
      const f = { ...flow, item: [tokenStep, req('a', 'Order')] } as unknown as CollectionItem;
      await render(f);
      await settle();
      await act(async () => checkbox('Isolated').click());
      await run();
      // Só o token foi gravado — o set_Order do Order (dado do run) não.
      expect(patchEnvironmentVariables).toHaveBeenCalledTimes(1);
      expect(patchEnvironmentVariables.mock.calls[0][2]).toEqual({ msal: 'tok' });
      await act(async () => byText('Edit steps').click());
      await render(f);
      await run();
      // Antes: 2 logins (um por run).
      expect(logins).toBe(1);
    } finally {
      patchEnvironmentVariables.mockImplementation(() => {});
    }
  });
});

describe('Runner: Discard e a comparação com o run anterior', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('depois do Discard, o run seguinte não é comparado com um run antigo', async () => {
    await render();
    await settle();
    statusOf = { Pay: 500 };
    await run();
    await act(async () => byText('Edit steps').click());
    statusOf = {};
    await run();
    expect(document.body.textContent).toMatch(/1 fixed/);
    await act(async () => byText('Discard').click());
    await settle();
    await run();
    // Antes: "1 fixed" de novo, comparado com o run de dois runs atrás.
    expect(document.body.textContent).not.toMatch(/fixed|regression/);
  });
});

describe('Runner: Pause durante a espera depois de um passo', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

  it('o Resume espera o resto da espera antes do próximo passo', async () => {
    await render();
    await settle();
    // 1000 ms depois do Order (o botão de espera do passo, com o delay global 0).
    const orderRow = [...document.querySelectorAll<HTMLElement>('div.group')].find(d => d.textContent?.includes('Order'))!;
    await act(async () => orderRow.querySelector<HTMLButtonElement>('button[title="Wait a specific time after this request"]')!.click());
    await act(async () => { byText('Run').click(); });
    await settle();
    // O Order já foi; o Pause chega no meio da espera.
    await act(async () => byText('Pause').click());
    await act(async () => { await sleep(250); });
    await settle();
    expect(calls).toEqual(['Order']);
    await act(async () => byText('Resume').click());
    await settle();
    // Antes: o Pay saía na hora do Resume (o resto da espera se perdia).
    expect(calls).toEqual(['Order']);
    await act(async () => { await sleep(1100); });
    await settle();
    expect(calls).toEqual(['Order', 'Pay', 'Cancel']);
  }, 10_000);
});

describe('Runner: reenviar sozinho um passo sem body', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('um GET sem body tem Send, e ele reenvia só aquele passo', async () => {
    const getReq = { ...req('a', 'Status'), method: 'GET' } as unknown as CollectionItem;
    const f = { ...flow, item: [getReq, req('b', 'Order')] } as unknown as CollectionItem;
    extraOf = { Status: { resolvedUrl: 'http://x/status' } };
    statusOf = { Status: 503 };
    await render(f);
    await settle();
    await act(async () => checkbox('Stop on failure').click());
    await run();
    calls.length = 0;
    statusOf = {};
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    // Antes: sem body não havia Send — só o Run from here, que refazia o Order também.
    const send = row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!;
    expect(send).toBeTruthy();
    await act(async () => send.click());
    await settle();
    expect(calls).toEqual(['Status']);
  });
});

describe('Runner: tabela de dados sem Isolated — o passo refeito fica na própria linha', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const two = { ...flow, item: [req('a', 'Order'), req('b', 'Pay')] } as CollectionItem;
  // O environment salvo recebe o que cada passo grava, como no app.
  const applyPatch = (_id: string, before: Record<string, string>, after: Record<string, string>) => {
    for (const [k, v] of Object.entries(after)) {
      if (before[k] === v) continue;
      const i = envValues.findIndex(e => e.key === k);
      if (i >= 0) envValues[i] = { key: k, value: v, enabled: true };
      else envValues.push({ key: k, value: v, enabled: true });
    }
  };
  // O Order grava (como um script) o que `writes` devolver pra linha.
  const orderWrites = async (writes: (env: Record<string, string>) => Record<string, string>, gate?: (env: Record<string, string>) => Promise<void> | undefined) => {
    const { runCollectionRequest } = await import('./runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>) => {
      await gate?.(env);
      const out = await real(item, env);
      if (item.name !== 'Order') return out;
      const set = writes(env);
      return { ...out, envAfter: { ...out.envAfter, ...set }, variablesSet: Object.entries(set).map(([key, value]) => ({ key, value, phase: 'post-response' })) };
    });
    patchEnvironmentVariables.mockImplementation(applyPatch);
    return () => {
      (runCollectionRequest as any).mockImplementation(real);
      patchEnvironmentVariables.mockImplementation(() => {});
    };
  };

  it('Run from here no Pay da linha 2 manda o orderId que o Order da linha 2 gravou', async () => {
    const restore = await orderWrites(env => ({ orderId: `pedido-${env.caso}` }));
    try {
      await render(two);
      await act(async () => byText('Choose file').click());
      await settle();
      await run();
      envs.length = 0;
      calls.length = 0;
      envValues.push({ key: 'base2', value: 'ajustado', enabled: true });
      await render(two);
      await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-b-2 button[title^="Run from here"]')!.click());
      await settle();
      expect(calls[0]).toBe('Pay');
      // Antes: pedido-c3 — o que a ÚLTIMA linha deixou no environment salvo.
      expect(envs[0].orderId).toBe('pedido-c2');
      expect(envs[0].caso).toBe('c2');
      // O que a pessoa mudou no environment depois do run continua valendo.
      expect(envs[0].base2).toBe('ajustado');
    } finally {
      restore();
    }
  });

  it('Pause/Resume no meio da linha 2 não traz o que só a linha 1 gravou', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const restore = await orderWrites(
      (env): Record<string, string> => (env.caso === 'c1' ? { soDaLinha1: 'vazou' } : {}),
      env => (env.caso === 'c2' && !env.set_Order ? gate : undefined)
    );
    try {
      await render(two);
      await act(async () => byText('Choose file').click());
      await settle();
      await act(async () => { byText('Run').click(); });
      await settle();
      // O Order da linha 2 está no ar: o Pause vale antes do Pay dela.
      await act(async () => byText('Pause').click());
      release();
      await settle();
      // A pessoa corrige uma variável durante o Pause.
      envValues[0] = { key: 'base', value: 'corrigido', enabled: true };
      await render(two);
      await act(async () => byText('Resume').click());
      await settle();
      const payRow2 = envs.filter(e => e.caso === 'c2')[1];
      // Antes: 'vazou' — o Resume relia o environment salvo inteiro.
      expect(payRow2.soDaLinha1).toBeUndefined();
      expect(payRow2.set_Order).toBe('1');
      expect(payRow2.base).toBe('corrigido');
    } finally {
      restore();
    }
  });
});

describe('Runner: setNextRequest em run longo e Send de outra linha com o run pausado', () => {
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };

  it('50 iterações com setNextRequest em cada passo rodam até o fim (o limite é por iteração)', async () => {
    const five = { ...flow, item: [req('a', 'S1'), req('b', 'S2'), req('c', 'S3'), req('d', 'S4'), req('e', 'S5')] } as CollectionItem;
    extraOf = { S1: { nextRequest: 'S2' }, S2: { nextRequest: 'S3' }, S3: { nextRequest: 'S4' }, S4: { nextRequest: 'S5' }, S5: { nextRequest: null } };
    await render(five);
    const iterations = document.querySelector<HTMLInputElement>('input[type="number"][max="50"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(iterations, '50');
      iterations.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { byText('Run').click(); });
    // Até o run terminar (o rodapé "Run again" volta) — um número fixo de
    // voltas não bastava com a máquina carregada (a suíte inteira em paralelo).
    for (let i = 0; i < 5000 && !byText('Run again'); i++) await act(async () => { await Promise.resolve(); });
    // Antes: parava em 201/250 com "setNextRequest loop — more than 200 jumps".
    expect(calls.length).toBe(250);
    expect(document.body.textContent).not.toContain('setNextRequest loop');
  }, 30_000);

  it('um laço de verdade dentro da iteração continua sendo pego', async () => {
    extraOf = { Pay: { nextRequest: 'Pay' } };
    await render();
    await run();
    for (let i = 0; i < 300; i++) await act(async () => { await Promise.resolve(); });
    expect(document.body.textContent).toContain('setNextRequest loop');
  });

  it('Send do Order da linha 1 com o run pausado na linha 3: o Pay da linha 3 segue com o pedido da linha 3', async () => {
    const two = { ...flow, item: [req('a', 'Order'), req('b', 'Pay')] } as CollectionItem;
    const { runCollectionRequest } = await import('./runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    // O environment salvo recebe o que cada passo grava, como no app.
    patchEnvironmentVariables.mockImplementation((_id: string, before: Record<string, string>, after: Record<string, string>) => {
      for (const [k, v] of Object.entries(after)) {
        if (before[k] === v) continue;
        const i = envValues.findIndex(e => e.key === k);
        if (i >= 0) envValues[i] = { key: k, value: v, enabled: true };
        else envValues.push({ key: k, value: v, enabled: true });
      }
    });
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    let gated = false;
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>) => {
      if (item.name === 'Order' && env.caso === 'c3' && !gated) {
        gated = true;
        await gate;
      }
      const out = await real(item, env);
      if (item.name !== 'Order') return out;
      const orderId = `pedido-${env.caso}`;
      return { ...out, resolvedUrl: 'http://x', envAfter: { ...out.envAfter, orderId }, variablesSet: [{ key: 'orderId', value: orderId, phase: 'post-response' }] };
    });
    try {
      await render(two);
      await act(async () => byText('Choose file').click());
      await settle();
      await act(async () => { byText('Run').click(); });
      await settle();
      // O Order da linha 3 está no ar: o Pause vale antes do Pay dela.
      await act(async () => byText('Pause').click());
      release();
      await settle();
      await render(two);
      const row = document.getElementById('runner-row-a-1')!;
      await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await act(async () => row.querySelector<HTMLButtonElement>('button[title="Send only this request again"]')!.click());
      await settle();
      await render(two);
      await act(async () => byText('Resume').click());
      await settle();
      const payRow3 = envs.at(-1)!;
      expect(calls.at(-1)).toBe('Pay');
      expect(payRow3.caso).toBe('c3');
      // Antes: pedido-c1 — o que o Order reenviado da linha 1 gravou.
      expect(payRow3.orderId).toBe('pedido-c3');
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
      patchEnvironmentVariables.mockImplementation(() => {});
    }
  });
});

describe('Runner: tabela de dados com setNextRequest voltando ao 1º passo da linha', () => {
  const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

  it('o polling mantém o que a linha gravou e termina; a linha seguinte recomeça', async () => {
    const two = { ...flow, item: [req('a', 'Search'), req('b', 'Poll')] } as CollectionItem;
    const { runCollectionRequest } = await import('./runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    // Search conta as tentativas; Poll volta pro Search até a 2ª.
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>) => {
      const out = await real(item, env);
      if (item.name === 'Search') {
        const attempt = String(Number(env.attempt ?? 0) + 1);
        return { ...out, envAfter: { ...out.envAfter, attempt }, variablesSet: [{ key: 'attempt', value: attempt, phase: 'post-response' }] };
      }
      return Number(env.attempt) < 2 ? { ...out, nextRequest: 'Search' } : out;
    });
    try {
      await render(two);
      await act(async () => byText('Choose file').click());
      await settle();
      await act(async () => { byText('Run').click(); });
      await settle(100);
      // Antes: o salto de volta zerava a linha, o attempt ficava sempre 1 e
      // o run girava até o limite de saltos (402 envios).
      expect(calls).toEqual(['Search', 'Poll', 'Search', 'Poll', 'Search', 'Poll', 'Search', 'Poll', 'Search', 'Poll', 'Search', 'Poll']);
      expect(envs.map(e => `${e.caso}:${e.attempt ?? '-'}`)).toEqual([
        'c1:-', 'c1:1', 'c1:1', 'c1:2',
        'c2:-', 'c2:1', 'c2:1', 'c2:2',
        'c3:-', 'c3:1', 'c3:1', 'c3:2',
      ]);
      expect(document.body.textContent).not.toContain('setNextRequest loop');
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
    }
  });
});

describe('Runner: Payload e Response mostram os números como foram', () => {
  it('id grande e decimal não são arredondados na linha aberta', async () => {
    extraOf = {
      Order: {
        resolvedUrl: 'http://x', sentBody: '{"pnr":12345678901234567891}',
        fullResponseBody: '{"bookingId":98765432109876543210,"total":99.90}',
        responseBodySnippet: '{"bookingId":98765432109876543210,"total":99.90}',
      },
    };
    await render();
    await run();
    jsonBlocks.length = 0;
    const row = document.getElementById('runner-row-a-1')!;
    await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const shown = jsonBlocks.map(p => p.value as string);
    // Antes: 12345678901234567000, 98765432109876540000 e 99.9.
    expect(shown).toContain('{\n  "pnr": 12345678901234567891\n}');
    expect(shown).toContain('{\n  "bookingId": 98765432109876543210,\n  "total": 99.90\n}');
  });
});

describe('Runner: chips de um passo já executado mostram o valor com que ele saiu', () => {
  it('Isolated: o chip do {{set_Order}} no Pay mostra o valor enviado, não "not defined"', async () => {
    const pay = { ...(req('b', 'Pay') as any), request: { ...(req('b', 'Pay') as any).request, url: 'http://x/pay/{{set_Order}}' } };
    const f = { ...flow, item: [req('a', 'Order'), pay] } as CollectionItem;
    const { runCollectionRequest } = await import('./runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    // Como o real: o valor de cada variável lida, no envio.
    (runCollectionRequest as any).mockImplementation(async (item: any, e: Record<string, string>) => {
      const out = await real(item, e);
      return item.name === 'Pay'
        ? { ...out, resolvedUrl: `http://x/pay/${e.set_Order}`, usedVariables: ['set_Order'], usedValues: { set_Order: e.set_Order } }
        : out;
    });
    try {
      await render(f);
      await act(async () => checkbox('Isolated').click());
      // {{set_Order}} vem do mock, não de um script: o aviso não tem como saber.
      await runAnyway();
      const row = document.getElementById('runner-row-b-1')!;
      await act(async () => row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await act(async () => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      const chip = [...row.querySelectorAll<HTMLElement>('span[title]')].find(s => s.textContent === '{{set_Order}}')!;
      // Antes: "set_Order is not defined in this environment" — e a request saiu com 1.
      expect(chip.title).toBe('set_Order = 1 · environment now: (not set)');
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
    }
  });
});

describe('Runner: Pause logo depois de um passo que grava (a gravação chega depois do render)', () => {
  const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

  it('o paymentId da linha 1 não vai pras linhas seguintes; a edição feita no Pause vai', async () => {
    const two = { ...flow, item: [req('a', 'Order'), req('b', 'Pay')] } as CollectionItem;
    const { runCollectionRequest } = await import('./runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    // Como o setState do EnvironmentContext: a gravação aparece depois (no render).
    patchEnvironmentVariables.mockImplementation((_id: string, before: Record<string, string>, after: Record<string, string>) => {
      setTimeout(() => {
        for (const [k, v] of Object.entries(after)) {
          if (before[k] === v) continue;
          const i = envValues.findIndex(e => e.key === k);
          if (i >= 0) envValues[i] = { key: k, value: v, enabled: true };
          else envValues.push({ key: k, value: v, enabled: true });
        }
      }, 0);
    });
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>) => {
      if (item.name === 'Pay' && env.caso === 'c1') await gate;
      const out = await real(item, env);
      if (item.name !== 'Pay') return out;
      const paymentId = `pay-${env.caso}`;
      return { ...out, envAfter: { ...out.envAfter, paymentId }, variablesSet: [{ key: 'paymentId', value: paymentId, phase: 'post-response' }] };
    });
    try {
      await render(two);
      await act(async () => byText('Choose file').click());
      await settle();
      await act(async () => { byText('Run').click(); });
      await settle();
      // O Pay da linha 1 está no ar: o Pause vale logo depois dele.
      await act(async () => byText('Pause').click());
      release();
      await settle();
      await act(async () => { await new Promise(r => setTimeout(r, 20)); });
      // A pessoa corrige uma variável durante o Pause.
      envValues[0] = { key: 'base', value: 'corrigido', enabled: true };
      await render(two);
      await act(async () => byText('Resume').click());
      await settle(30);
      expect(calls).toEqual(['Order', 'Pay', 'Order', 'Pay', 'Order', 'Pay']);
      // Antes: as linhas 2 e 3 saíam com paymentId = pay-c1.
      expect(envs.slice(2).map(e => `${e.caso}:${e.paymentId ?? '-'}:${e.base}`)).toEqual([
        'c2:-:corrigido', 'c2:-:corrigido', 'c3:-:corrigido', 'c3:-:corrigido',
      ]);
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
      patchEnvironmentVariables.mockImplementation(() => {});
    }
  });
});

describe('Runner: Rerun failed com vários flows e tabela de dados', () => {
  const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

  it('refaz só o flow que falhou em cada linha (mais os passos da raiz)', async () => {
    const us = {
      id: 'us', name: 'US', type: 'folder', item: [
        req('t', 'Token'),
        { id: 'fa', name: 'Cenário A', type: 'folder', item: [req('a1', 'A')] },
        { id: 'fb', name: 'Cenário B', type: 'folder', item: [req('b1', 'B')] },
      ],
    } as CollectionItem;
    const { runCollectionRequest } = await import('./runCollectionRequest');
    const real = (runCollectionRequest as any).getMockImplementation();
    let failing = true;
    (runCollectionRequest as any).mockImplementation(async (item: any, env: Record<string, string>) => {
      const out = await real(item, env);
      const bad = failing && ((item.name === 'A' && env.caso === 'c1') || (item.name === 'B' && env.caso === 'c2'));
      return bad ? { ...out, httpStatus: 500 } : out;
    });
    try {
      await render(us);
      await act(async () => byText('Choose file').click());
      await settle();
      await run();
      expect(calls.map((c, i) => `${c}@${envs[i].caso}`)).toEqual(['Token@c1', 'A@c1', 'B@c1', 'Token@c2', 'A@c2', 'B@c2', 'Token@c3', 'A@c3', 'B@c3']);
      calls.length = 0;
      envs.length = 0;
      failing = false;
      await act(async () => byText('Rerun failed').click());
      await settle(30);
      // Antes: Token@c1, A@c1, B@c1, Token@c2, A@c2, B@c2 — B@c1 e A@c2 tinham passado.
      expect(calls.map((c, i) => `${c}@${envs[i].caso}`)).toEqual(['Token@c1', 'A@c1', 'Token@c2', 'B@c2']);
    } finally {
      (runCollectionRequest as any).mockImplementation(real);
    }
  });
});

describe('Runner: abrir outra pasta não herda filtro, busca e iterações da anterior', () => {
  const close = async () => {
    await act(async () => { root.render(React.createElement(CollectionRunnerPanel, { item: null as any, open: false, onClose: () => {} })); });
  };
  const setIterationsTo = async (value: string) => {
    const input = document.querySelector<HTMLInputElement>('input[type="number"][max="50"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const iterationsShown = () => document.querySelector<HTMLInputElement>('input[type="number"][max="50"]')!.value;
  const other = { id: 'other', name: 'Outra', type: 'folder', item: [req('x', 'Reserva'), req('y', 'Busca')] } as CollectionItem;

  it('filtro "Failures" ligado numa pasta não esconde o run da outra', async () => {
    statusOf = { Pay: 500 };
    await render();
    await run();
    await act(async () => byText('Failures 1').click());
    await close();
    statusOf = {};
    await render(other);
    await run();
    // Antes: nenhuma linha, só "No failures in this run.".
    expect([...document.querySelectorAll('[id^="runner-row-"]')].map(r => r.id)).toEqual(['runner-row-x-1', 'runner-row-y-1']);
  });

  it('as iterações de uma pasta não valem na outra; reabrir a mesma mantém', async () => {
    await render();
    await setIterationsTo('5');
    await close();
    await render();
    expect(iterationsShown()).toBe('5');
    await close();
    await render(other);
    expect(iterationsShown()).toBe('1');
    await run();
    // Antes: 5 iterações — 10 envios, 5 reservas.
    expect(calls).toEqual(['Reserva', 'Busca']);
  });
});

describe('Runner: o run guardado diz se foi Isolated (pro get_last_run / explain_failure do MCP)', () => {
  it('Isolated ligado grava isolated: true; desligado, false', async () => {
    const { saveLastRun } = await import('./runHistory');
    await render();
    await act(async () => checkbox('Isolated').click());
    await run();
    expect((saveLastRun as any).mock.calls.at(-1)[0].isolated).toBe(true);
    await act(async () => checkbox('Isolated').click());
    await act(async () => byText('Edit steps').click());
    await run();
    expect((saveLastRun as any).mock.calls.at(-1)[0].isolated).toBe(false);
  });
});

describe('Runner: Run confere as variáveis antes de rodar', () => {
  const missing = () => ({
    ...flow,
    item: [
      { ...req('a', 'Order'), request: { ...(req('a', 'Order') as any).request, body: '{"pnr":"{{recordLocator}}"}', bodyType: 'raw' } },
      req('b', 'Pay'),
    ],
  }) as unknown as CollectionItem;

  it('variável que não existe segura o run e mostra qual e onde; Cancel não roda', async () => {
    await render(missing());
    await run();
    expect(calls).toEqual([]);
    expect(document.body.textContent).toContain('The run was not started');
    expect(document.body.textContent).toContain('{{recordLocator}}');
    expect(document.body.textContent).toContain('not in environment · Body');
    await act(async () => byText('Cancel').click());
    expect(calls).toEqual([]);
  });

  it('Add grava a variável no environment do run com o valor digitado', async () => {
    await render(missing());
    await run();
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Value of recordLocator"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'ABC123');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => byText('Add').click());
    expect(patchEnvironmentVariables).toHaveBeenCalledWith('env', {}, { recordLocator: 'ABC123' });
    expect(calls).toEqual([]);
  });

  it('Add all missing grava todas as que faltam (vazias, sem valor digitado)', async () => {
    await render(missing());
    await run();
    await act(async () => byText('Add all missing to 5by5').click());
    expect(patchEnvironmentVariables).toHaveBeenCalledWith('env', {}, { recordLocator: '' });
  });

  it('Run anyway roda com os mesmos passos', async () => {
    await render(missing());
    await runAnyway();
    expect(calls).toEqual(['Order', 'Pay']);
  });

  it('gravada por script de um passo anterior não segura o run', async () => {
    const order = req('a', 'Order') as any;
    const f = {
      ...flow,
      item: [
        { ...order, request: { ...order.request, scripts: { preRequest: '', postResponse: 'pm.environment.set("pnr", "X")' } } },
        { ...req('b', 'Pay'), request: { ...(req('b', 'Pay') as any).request, url: 'http://x/{{pnr}}' } },
      ],
    } as unknown as CollectionItem;
    await render(f);
    await run();
    expect(calls).toEqual(['Order', 'Pay']);
  });
});

describe('▶ da linha e Run do flow (antes do run)', () => {
  const two = {
    id: 'us', name: 'US', type: 'folder',
    item: [
      { id: 'f1', name: 'F1', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay'), req('d', 'Clean')] },
      { id: 'f2', name: 'F2', type: 'folder', item: [req('c', 'Other')] },
    ],
  } as unknown as CollectionItem;
  const settle = async () => { for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); }); };
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('[id^="runner-row-"]')].find(d => d.textContent?.includes(name))!;
  const play = (name: string) => row(name).querySelector<HTMLButtonElement>('button[title^="Run only this request"]')!;
  const flowRun = () => document.querySelector<HTMLButtonElement>('[data-group-header] button[title="Run only this flow now"]')!;
  const mainRun = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'Run' && !b.title)!;
  const click = async (el: HTMLElement) => { await act(async () => el.click()); await settle(); };
  const hold = (name: string) => {
    let open!: () => void;
    gateOf = { [name]: new Promise<void>(r => { open = r; }) };
    return async () => { open(); await settle(); };
  };
  const cancels = async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    return vi.mocked(invoke).mock.calls.filter(c => c[0] === 'cancel_http_request').length;
  };
  afterEach(() => { gateOf = {}; });

  it.each([['▶', () => play('Order')], ['Run do flow', flowRun]])('%s usa o environment e o Isolated escolhidos agora', async (_name, button) => {
    envState.list = ['dev', 'prod'].map(id => ({ id, name: id, values: [{ key: 'host', value: id, enabled: true }] }));
    envState.selected = 'dev';
    await render(two);
    await settle();
    const select = [...document.querySelectorAll('select')].find(s => s.textContent?.includes('prod'))!;
    await act(async () => { select.value = 'prod'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    await click(button());
    expect(envs[0].host).toBe('prod');
    expect(patchEnvironmentVariables.mock.calls[0][0]).toBe('prod');
    patchEnvironmentVariables.mockClear();
    await click(checkbox('Isolated'));
    await click(button());
    expect(patchEnvironmentVariables).not.toHaveBeenCalled();
  });

  it('fechar o Runner cancela o flow: nada mais é enviado nem gravado, e reabrir vem livre', async () => {
    const release = hold('Order');
    await render(two);
    await settle();
    await click(flowRun());
    const before = await cancels();
    await act(async () => root.render(React.createElement(CollectionRunnerPanel, { item: null, open: false, onClose: () => {} })));
    expect(await cancels()).toBeGreaterThan(before);
    await release();
    expect(calls).toEqual(['Order']);
    expect(patchEnvironmentVariables).not.toHaveBeenCalled();
    await render(two);
    await settle();
    expect(mainRun().disabled).toBe(false);
    expect(flowRun().disabled).toBe(false);
  });

  it('com o flow no ar, o Run de cima e o ▶ dos passos dele ficam travados', async () => {
    const release = hold('Order');
    await render(two);
    await settle();
    await click(flowRun());
    expect(mainRun().disabled).toBe(true);
    expect(play('Pay').disabled).toBe(true);
    await click(mainRun());
    expect(calls).toEqual(['Order']);
    await release();
    expect(calls).toEqual(['Order', 'Pay', 'Clean']);
    expect(mainRun().disabled).toBe(false);
  });

  it('run guardado que chega com o flow no ar não esconde o Stop dele', async () => {
    const { loadLastRun } = await import('./runHistory');
    let load!: (run: unknown) => void;
    vi.mocked(loadLastRun).mockReturnValueOnce(new Promise(r => { load = r as typeof load; }));
    const release = hold('Order');
    await render(two);
    await settle();
    await click(flowRun());
    const now = new Date().toISOString();
    load({ collectionId: 'us', collectionName: 'US', finishedAt: now, startedAt: now, environmentId: 'env', entries: [{ id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', state: 'pending' }] });
    await settle();
    expect(document.querySelector('button[title^="Stop this flow"]')).toBeTruthy();
    await release();
  });

  it('▶ no ar trava o Run e tem Stop; cancelado, não grava', async () => {
    const { REQUEST_CANCELLED } = await import('./runCollectionRequest');
    const release = hold('Order');
    extraOf = { Order: { status: 'error', errorMessage: REQUEST_CANCELLED, httpStatus: undefined } };
    await render(two);
    await settle();
    await click(play('Order'));
    expect(mainRun().disabled).toBe(true);
    expect(flowRun().disabled).toBe(true);
    const before = await cancels();
    await click(row('Order').querySelector<HTMLButtonElement>('button[aria-label="Stop Order"]')!);
    expect(await cancels()).toBe(before + 1);
    await release();
    expect(patchEnvironmentVariables).not.toHaveBeenCalled();
    expect(mainRun().disabled).toBe(false);
  });

  const markCleanup = () => click(row('Clean').querySelector<HTMLButtonElement>('button[title^="Mark as cleanup"]')!);

  it('setNextRequest(null) encerra o flow, mas a limpeza roda', async () => {
    extraOf = { Order: { nextRequest: null } };
    await render(two);
    await settle();
    await markCleanup();
    await click(flowRun());
    expect(calls).toEqual(['Order', 'Clean']);
  });

  it('setNextRequest salta pelo nome; nome que não existe para o flow com o motivo', async () => {
    extraOf = { Order: { nextRequest: 'Clean' } };
    await render(two);
    await settle();
    await click(flowRun());
    expect(calls).toEqual(['Order', 'Clean']);
    calls.length = 0;
    extraOf = { Order: { nextRequest: 'Nada' } };
    await click(flowRun());
    expect(calls).toEqual(['Order']);
    await click(row('Order').querySelector<HTMLElement>('.cursor-pointer')!);
    expect(document.body.textContent).toContain('no step with that exact name');
  });

  it('segue o Stop on failure: ligado, só a limpeza roda; desligado, continua', async () => {
    statusOf = { Order: 500 };
    await render(two);
    await settle();
    await markCleanup();
    await click(flowRun());
    expect(calls).toEqual(['Order', 'Clean']);
    calls.length = 0;
    await click(checkbox('Stop on failure'));
    await click(flowRun());
    expect(calls).toEqual(['Order', 'Pay', 'Clean']);
  });
});
