// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// "Run again in…": o mesmo run em outro environment, e a comparação dos dois.
// O que mais importa aqui é o isolamento: nada do primeiro environment pode
// sair no segundo run, e nada que a pessoa escolheu pode mudar sozinho.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// O painel inteiro é desenhado a cada teste: com a suíte toda em paralelo, os
// 5 s padrão estouram (e o teste cortado no meio atrapalha o seguinte).
vi.setConfig({ testTimeout: 30_000 });

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));
vi.mock('@/components/CodeEditor', () => ({ CodeEditor: () => null }));
vi.mock('./JsonBlock', () => ({ JsonBlock: () => null }));
vi.mock('@/components/SideBySideDiff', () => ({ SideBySideDiff: () => null }));
vi.mock('@/components/ThemeContext', () => ({ useTheme: () => ({ effectiveThemeId: 'dark', themeId: 'dark' }) }));
const history = vi.hoisted(() => ({
  last: null as unknown, base: null as unknown,
  saveCompareBase: vi.fn(async () => {}),
  saveLastRun: vi.fn(async () => {}),
}));
vi.mock('./runHistory', () => ({
  onRunStored: () => () => {},
  saveLastRun: history.saveLastRun,
  loadLastRun: vi.fn(async () => history.last),
  clearLastRun: vi.fn(async () => {}),
  saveCompareBase: history.saveCompareBase,
  loadCompareBase: vi.fn(async () => history.base),
  clearCompareBase: vi.fn(async () => {}),
}));

const patchEnvironmentVariables = vi.hoisted(() => vi.fn());
const setSelectedEnvId = vi.hoisted(() => vi.fn());
const envs = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ environments: envs.list, selectedEnvId: 'dev', setSelectedEnvId, patchEnvironmentVariables }),
}));

interface Sent { name: string; env: Record<string, string>; cookieJar?: string }
const sent: Sent[] = [];
/** Status por environment e passo. */
let statusOf: Record<string, number> = {};
/** Segura a resposta do próximo envio até o teste soltar. */
let hold: Promise<void> | null = null;

const files = vi.hoisted(() => ({ written: [] as [string, string][] }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(async (o: { defaultPath: string }) => o.defaultPath), open: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeTextFile: vi.fn(async (path: string, text: string) => { files.written.push([path, text]); }), readTextFile: vi.fn() }));
vi.mock('./runCollectionRequest', async original => {
  const real = await original<typeof import('./runCollectionRequest')>();
  return {
    ...real,
    runCollectionRequest: vi.fn(async (item: { id: string; name: string }, env: Record<string, string>, options: { cookieJar?: string }) => {
      sent.push({ name: item.name, env, cookieJar: options.cookieJar });
      const wait = hold;
      hold = null;
      await wait;
      const httpStatus = statusOf[`${env.where}:${item.name}`] ?? 200;
      const body = JSON.stringify({ where: env.where });
      return {
        itemId: item.id, status: 'success', httpStatus, responseTime: 10, tests: [],
        envAfter: { ...env, [`made_${item.name}`]: `by-${env.where}` }, logs: [], variablesSet: [],
        fullResponseBody: body, responseSize: body.length,
      };
    }),
  };
});

import { CollectionRunnerPanel } from './CollectionRunnerPanel';
import type { CollectionItem } from '@/app/types/CollectionItem';

const req = (id: string, name: string, method = 'POST') =>
  ({ id, name, type: 'request', method, request: { url: 'http://x', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '', bodyType: 'none' } }) as unknown as CollectionItem;
const flow = { id: 'flow', name: 'Flow', type: 'folder', item: [req('a', 'Order'), req('b', 'Pay'), req('c', 'Read', 'GET')] } as CollectionItem;
const env = (id: string, name: string, extra: Record<string, string> = {}) => ({
  id, name, values: Object.entries({ where: id, ...extra }).map(([key, value]) => ({ key, value, enabled: true, type: 'default' })),
});

let container: HTMLDivElement;
let root: Root;
const render = () =>
  act(async () => {
    root.render(React.createElement(CollectionRunnerPanel, { item: flow, open: true, onClose: () => {} }));
  });
const settle = async () => {
  for (let i = 0; i < 15; i++) await act(async () => { await Promise.resolve(); });
};
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === text)!;
const click = async (text: string) => {
  await act(async () => button(text).click());
  await settle();
};
const select = async (el: HTMLSelectElement, value: string) =>
  act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
const dialogSelect = () => document.getElementById('run-again-env') as HTMLSelectElement;
const runnerSelect = () => [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.text === 'No Environment'))!;
const compareText = () => document.querySelector('[data-testid="run-compare"]')?.textContent ?? '';

/** Roda em DEV e refaz em QA. */
async function compareDevWithQa() {
  await render();
  await settle();
  await click('Run');
  await click('Run again in…');
  await select(dialogSelect(), 'qa');
  await click('Run in QA');
}

beforeEach(() => {
  localStorage.clear();
  // Estes testes olham o passo aberto dentro da linha (o layout "inline");
  // o painel ao lado tem os próprios testes.
  localStorage.setItem("devflow_runner_layout", "inline");
  sent.length = 0;
  files.written.length = 0;
  hold = null;
  statusOf = {};
  history.last = null;
  history.base = null;
  history.saveCompareBase.mockClear();
  history.saveLastRun.mockClear();
  patchEnvironmentVariables.mockClear();
  setSelectedEnvId.mockClear();
  envs.list = [env('dev', 'DEV', { onlyDev: 'segredo-dev' }), env('qa', 'QA'), env('prod', 'PROD')];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Run again in…', () => {
  it('o segundo run sai só com as variáveis do outro environment, com cookies próprios e sem gravar nada', async () => {
    await compareDevWithQa();
    expect(sent.map(s => [s.name, s.env.where])).toEqual([
      ['Order', 'dev'], ['Pay', 'dev'], ['Read', 'dev'], ['Order', 'qa'], ['Pay', 'qa'], ['Read', 'qa'],
    ]);
    const second = sent.slice(3);
    for (const s of second) {
      expect(s.env).not.toHaveProperty('onlyDev');
      expect(Object.values(s.env)).not.toContain('by-dev');
    }
    // O que o próprio segundo run grava segue pros passos dele.
    expect(second[1].env.made_Order).toBe('by-qa');
    expect(sent[0].cookieJar).toBeUndefined();
    expect(second[0].cookieJar).toBeTruthy();
    expect(new Set(second.map(s => s.cookieJar)).size).toBe(1);
    // Só o primeiro run (não isolado) gravou, e no environment dele.
    expect(new Set(patchEnvironmentVariables.mock.calls.map(c => c[0]))).toEqual(new Set(['dev']));
  });

  it('não troca o environment do app nem o escolhido no Runner; o Run again volta a ele', async () => {
    await compareDevWithQa();
    expect(setSelectedEnvId).not.toHaveBeenCalled();
    expect(localStorage.getItem('devflow_runner_env')).toBe('dev');
    expect(runnerSelect().value).toBe('qa');
    expect(runnerSelect().disabled).toBe(true);
    await click('Edit steps');
    expect(runnerSelect().value).toBe('dev');
    expect(runnerSelect().disabled).toBe(false);
  });

  it('a janela não muda de tamanho entre Results e Compare; os filtros da lista só aparecem em Results', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    await compareDevWithQa();
    const width = () => document.querySelector('[data-slot="dialog-content"]')!.className.match(/sm:max-w-\S+/g)!.at(-1);
    const filters = () => document.querySelector('[role="group"][aria-label="Show"]');
    const inCompare = width();
    expect(filters()).toBeNull();
    await click('Results');
    expect(width()).toBe(inCompare);
    expect(filters()).not.toBeNull();
  });

  it('"Open in Results" leva ao passo do segundo run; voltando, o passo segue aberto na comparação', async () => {
    localStorage.setItem('devflow_runner_layout', 'side');
    statusOf = { 'qa:Pay': 500 };
    await compareDevWithQa();
    const row = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="run-compare"] button[aria-expanded]')].find(b => b.textContent?.includes(name))!;
    await act(async () => row('Pay').click());
    // Um só: o primeiro run não está em Results.
    expect([...document.querySelectorAll('button')].filter(b => b.textContent === 'Open in Results')).toHaveLength(1);
    await click('Open in Results');
    expect(document.querySelector('[data-testid="run-compare"]')).toBeNull();
    expect(document.querySelector('aside[aria-label="Step detail"]')!.textContent).toContain('HTTP 500');
    await click('Compare');
    expect(row('Pay').getAttribute('aria-expanded')).toBe('true');
    // Passo que não rodou no segundo run não tem o que abrir.
    await act(async () => row('Pay').click());
    await act(async () => row('Read').click());
    expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Open in Results')).toBe(false);
  });

  it('mostra a comparação ao terminar, passo a passo, e guarda o par', async () => {
    statusOf = { 'qa:Pay': 500 };
    await compareDevWithQa();
    // Stop on failure: o Read não rodou em QA.
    expect(compareText()).toContain('1 only in DEV');
    expect(compareText()).toContain('2 different');
    const pay = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="run-compare"] button')].find(b => b.textContent?.includes('Pay'))!;
    expect(pay.textContent).toContain('200 → 500');
    await act(async () => pay.click());
    expect(compareText()).toContain('where');
    // Falhar em outro environment não é "regression".
    await click('Results');
    expect(document.body.textContent).not.toContain('regression');
    expect(history.saveCompareBase).toHaveBeenCalledTimes(1);
    const [id, base, finishedAt] = history.saveCompareBase.mock.calls[0] as unknown as [string, { environmentId: string }, string];
    const last = (history.saveLastRun.mock.calls.at(-1) as unknown as [{ finishedAt: string; environmentId: string }])[0];
    expect([id, base.environmentId, last.environmentId]).toEqual(['flow', 'dev', 'qa']);
    expect(finishedAt).toBe(last.finishedAt);
  });

  it('produção só roda depois de confirmar, e a confirmação não vale pra outro environment', async () => {
    await render();
    await settle();
    await click('Run');
    await click('Run again in…');
    expect([...dialogSelect().options].map(o => o.text)).not.toContain('DEV');
    expect(document.body.textContent).toContain('2 can create or change data');
    await select(dialogSelect(), 'prod');
    expect(button('Run in PROD').disabled).toBe(true);
    await click('Run in PROD');
    expect(sent).toHaveLength(3);
    const confirm = () => [...document.querySelectorAll('label')].find(l => l.textContent?.includes('looks like production'))!.querySelector('input')!;
    await act(async () => confirm().click());
    await select(dialogSelect(), 'qa');
    await select(dialogSelect(), 'prod');
    expect(button('Run in PROD').disabled).toBe(false);
    await click('Run in PROD');
    expect(sent.slice(3).map(s => s.env.where)).toEqual(['prod', 'prod', 'prod']);
  });

  it('refaz só os passos do primeiro run, e não o que está marcado agora', async () => {
    await render();
    await settle();
    await act(async () => document.querySelector<HTMLInputElement>('#runner-row-b-1 input[type="checkbox"]')!.click());
    await click('Run');
    await click('Run again in…');
    await select(dialogSelect(), 'qa');
    await click('Run in QA');
    expect(sent.map(s => s.name)).toEqual(['Order', 'Read', 'Order', 'Read']);
  });

  it('run guardado sem todos os passos: não compara', async () => {
    history.last = {
      collectionId: 'flow', collectionName: 'Flow', finishedAt: '2026-12-11T10:00:00Z', environmentName: 'DEV', environmentId: 'dev', truncated: true,
      entries: [{
        id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success', environmentId: 'dev',
        outcome: { itemId: 'a', status: 'success', httpStatus: 200, responseTime: 5, tests: [], envAfter: {}, logs: [], variablesSet: [] },
      }],
    };
    await render();
    await settle();
    await click('Run again in…');
    expect(dialogSelect()).toBeNull();
    expect(sent).toEqual([]);
  });

  it('passo reenviado em outro environment: o resultado é misturado e não dá pra comparar', async () => {
    await render();
    await settle();
    await click('Run');
    await select(runnerSelect(), 'qa');
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-b-1 button[title^="Run from here"]')!.click());
    await settle();
    await click('Run again in…');
    expect(dialogSelect()).toBeNull();
    expect(sent).toHaveLength(5);
  });

  it('Run from here no segundo run continua no environment dele, com os mesmos cookies e sem gravar', async () => {
    await compareDevWithQa();
    patchEnvironmentVariables.mockClear();
    await click('Results');
    await act(async () => document.querySelector<HTMLButtonElement>('#runner-row-b-1 button[title^="Run from here"]')!.click());
    await settle();
    const redone = sent.slice(6);
    expect(redone.map(s => [s.name, s.env.where])).toEqual([['Pay', 'qa'], ['Read', 'qa']]);
    expect(redone[0].cookieJar).toBe(sent[3].cookieJar);
    expect(redone[0].env.made_Order).toBe('by-qa');
    expect(patchEnvironmentVariables).not.toHaveBeenCalled();
    expect(button('Compare')).toBeTruthy();
  });

  it('Ignore: no passo ou na pasta toda; a linha aberta fica, e dá pra desfazer', async () => {
    await compareDevWithQa();
    const panel = () => document.querySelector('[data-testid="run-compare"]')!;
    const inPanel = (text: string) => [...panel().querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim().startsWith(text))!;
    const press = async (text: string) => act(async () => inPanel(text).click());
    const stored = () => JSON.parse(localStorage.getItem('devflow_runner_compare_ignored') ?? '{}');
    expect(compareText()).toContain('3 different');
    await act(async () => [...panel().querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes('Pay'))!.click());
    await press('Ignore');
    await press('in this step');
    expect(stored()).toEqual({ b: ['where'] });
    expect(compareText()).toContain('2 different');
    // "Differences only" ligado, e o passo agora igual: continua aberto.
    await press('1 difference ignored by you');
    await press('Stop ignoring');
    await press('in this step');
    expect(stored()).toEqual({});
    await press('Ignore');
    await press('in the whole folder');
    expect(stored()).toEqual({ a: ['where'], b: ['where'], c: ['where'] });
    expect(compareText()).toContain('3 equal');
  });

  it('HTML na aba Compare exporta a comparação; em Results, o run', async () => {
    await compareDevWithQa();
    await click('Reports');
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.startsWith('HTML report'))!.click());
    await settle();
    await click('Results');
    await click('Reports');
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.startsWith('HTML report'))!.click());
    await settle();
    await vi.waitFor(() => expect(files.written).toHaveLength(2));
    expect(files.written[0][0]).toContain('.compare-');
    expect(files.written[0][1]).toContain('DEV × QA');
    expect(files.written[0][1]).not.toContain('segredo-dev');
    expect(files.written[1][0]).toContain('.report-');
  });

  describe('Run and compare… (os dois environments de uma vez)', () => {
    const firstSelect = () => document.getElementById('run-first-env') as HTMLSelectElement;
    const openPair = async (first: string, second: string) => {
      await render();
      await settle();
      await click('Run and compare…');
      await select(firstSelect(), first);
      await select(dialogSelect(), second);
    };

    it('roda o primeiro, depois o segundo, e abre a comparação', async () => {
      await openPair('qa', 'dev');
      expect(document.body.textContent).toContain('3 requests will be sent to each environment');
      await click('Run in QA, then DEV');
      await settle();
      expect(sent.map(s => s.env.where)).toEqual(['qa', 'qa', 'qa', 'dev', 'dev', 'dev']);
      // O segundo não recebe nada do primeiro; cada um tem os próprios cookies.
      expect(sent.slice(3).some(s => Object.values(s.env).includes('by-qa'))).toBe(false);
      expect(sent.every(s => !!s.cookieJar)).toBe(true);
      expect([0, 1, 2].map(i => sent[i].cookieJar === sent[0].cookieJar && sent[i + 3].cookieJar === sent[3].cookieJar)).toEqual([true, true, true]);
      expect(sent[3].cookieJar).not.toBe(sent[0].cookieJar);
      expect(new Set(patchEnvironmentVariables.mock.calls.map(c => c[0]))).toEqual(new Set(['qa']));
      expect(compareText()).toContain('QA');
      expect(compareText()).toContain('3 different');
      // O primeiro é o escolhido no Runner; o do app não muda.
      expect(localStorage.getItem('devflow_runner_env')).toBe('qa');
      expect(setSelectedEnvId).not.toHaveBeenCalled();
      const [, base] = history.saveCompareBase.mock.calls[0] as unknown as [string, { environmentId: string; entries: unknown[] }];
      expect([base.environmentId, base.entries.length]).toEqual(['qa', 3]);
      // Um Run comum depois volta aos cookies do app.
      await click('Edit steps');
      await click('Run');
      expect(sent[6].cookieJar).toBeUndefined();
    });

    it('falha no primeiro não impede o segundo; os marcados valem pros dois', async () => {
      statusOf = { 'dev:Order': 500 };
      await render();
      await settle();
      await act(async () => document.querySelector<HTMLInputElement>('#runner-row-b-1 input[type="checkbox"]')!.click());
      await click('Run and compare…');
      await select(dialogSelect(), 'qa');
      await click('Run in DEV, then QA');
      await settle();
      expect(sent.map(s => [s.name, s.env.where])).toEqual([['Order', 'dev'], ['Order', 'qa'], ['Read', 'qa']]);
      expect(compareText()).toContain('1 only in QA');
    });

    it('Stop no primeiro cancela os dois', async () => {
      await openPair('dev', 'qa');
      let release = () => {};
      hold = new Promise<void>(resolve => { release = resolve; });
      await click('Run in DEV, then QA');
      expect(document.body.textContent).toContain('Run 1 of 2');
      await click('Stop');
      await act(async () => release());
      await settle();
      expect(sent.map(s => s.env.where)).toEqual(['dev']);
      expect(document.body.textContent).not.toContain('Run 1 of 2');
      expect(button('Compare')).toBeUndefined();
    });

    it('Pause no último passo do primeiro segura antes do segundo começar', async () => {
      await openPair('dev', 'qa');
      let release = () => {};
      await click('Run in DEV, then QA');
      await settle();
      sent.length = 0;
      // De novo, agora com a request do Read (o último) presa.
      await click('Edit steps');
      for (const id of ['a', 'b']) await act(async () => document.querySelector<HTMLInputElement>(`#runner-row-${id}-1 input[type="checkbox"]`)!.click());
      await click('Run and compare…');
      await select(firstSelect(), 'dev');
      await select(dialogSelect(), 'qa');
      hold = new Promise<void>(resolve => { release = resolve; });
      await click('Run in DEV, then QA');
      await click('Pause');
      await act(async () => release());
      await settle();
      expect(sent.map(s => [s.name, s.env.where])).toEqual([['Read', 'dev']]);
      expect(document.body.textContent).toContain('Paused');
      await click('Resume');
      await settle();
      expect(sent.map(s => [s.name, s.env.where])).toEqual([['Read', 'dev'], ['Read', 'qa']]);
      expect(button('Compare')).toBeTruthy();
    });

    it('segundo run pausado: guarda o primeiro junto, pra reabrir como comparação', async () => {
      await render();
      await settle();
      await click('Run');
      await click('Run again in…');
      await select(dialogSelect(), 'qa');
      let release = () => {};
      hold = new Promise<void>(resolve => { release = resolve; });
      await click('Run in QA');
      await click('Pause');
      await act(async () => release());
      await settle();
      const paused = (history.saveLastRun.mock.calls.at(-1) as unknown as [{ environmentId: string; finishedAt: string }])[0];
      expect(paused.environmentId).toBe('qa');
      const [, base, otherFinishedAt] = history.saveCompareBase.mock.calls.at(-1)! as unknown as [string, { environmentId: string }, string];
      expect([base.environmentId, otherFinishedAt]).toEqual(['dev', paused.finishedAt]);
    });

    it('Pause e Resume no primeiro: o segundo ainda roda depois', async () => {
      await openPair('dev', 'qa');
      let release = () => {};
      hold = new Promise<void>(resolve => { release = resolve; });
      await click('Run in DEV, then QA');
      await click('Pause');
      await act(async () => release());
      await settle();
      expect(sent).toHaveLength(1);
      await click('Resume');
      await settle();
      expect(sent.map(s => s.env.where)).toEqual(['dev', 'dev', 'dev', 'qa', 'qa', 'qa']);
      expect(compareText()).toContain('3 different');
    });

    it('produção em qualquer um dos dois precisa de confirmação', async () => {
      await openPair('prod', 'qa');
      expect(button('Run in PROD, then QA').disabled).toBe(true);
      await act(async () => [...document.querySelectorAll('label')].find(l => l.textContent?.includes('looks like production'))!.querySelector('input')!.click());
      expect(button('Run in PROD, then QA').disabled).toBe(false);
    });
  });

  it('ao reabrir, o par guardado volta com o environment do segundo run', async () => {
    const entry = (where: string) => ({
      id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success', environmentId: where,
      outcome: { itemId: 'a', status: 'success', httpStatus: where === 'dev' ? 200 : 409, responseTime: 5, tests: [], envAfter: {}, logs: [], variablesSet: [] },
    });
    const run = (where: string, name: string) => ({ collectionId: 'flow', collectionName: 'Flow', finishedAt: `2026-12-11T10:00:00Z`, environmentName: name, environmentId: where, entries: [entry(where)] });
    history.last = run('qa', 'QA');
    history.base = run('dev', 'DEV');
    await render();
    await settle();
    expect(runnerSelect().value).toBe('qa');
    await click('Compare');
    expect(compareText()).toContain('200 → 409');
  });
});
