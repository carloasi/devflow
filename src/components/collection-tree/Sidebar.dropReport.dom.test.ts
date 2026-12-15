// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { buildRunHtmlReport } from '@/lib/runHtmlReport';

const importEnvironment = vi.hoisted(() => vi.fn());
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({ activeEnv: null, environments: [], importEnvironment }),
}));

interface Notice { kind: string; title: string; lines: string }
const notices = vi.hoisted(() => [] as unknown[]) as Notice[];
vi.mock('sonner', () => {
  // A descrição é um <div> com as linhas: guarda só o texto dele.
  const make = (kind: string) => (title: string, opts?: { description?: { props: { children: string } } }) => {
    notices.push({ kind, title, lines: opts?.description?.props.children ?? '' });
  };
  return { toast: Object.assign(make('default'), { error: make('error'), warning: make('warning'), success: make('success'), info: make('info') }) };
});

import Sidebar from './Sidebar';

// Arrastar o relatório de run (HTML) pra barra lateral cria a pasta de requests.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  notices.length = 0;
  importEnvironment.mockClear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function mount() {
  let collections: CollectionItem[] = [];
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const setCollections = vi.fn((next: React.SetStateAction<CollectionItem[]>) => {
    collections = typeof next === 'function' ? next(collections) : next;
  });
  act(() => {
    root!.render(React.createElement(Sidebar, { collections: [], setCollections, onRequestSelect: () => {} } as never));
  });
  return { container, get collections() { return collections; } };
}

async function drop(container: HTMLElement, file: File) {
  const target = container.firstElementChild as HTMLElement;
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
  await act(async () => {
    target.dispatchEvent(event);
    await new Promise(r => setTimeout(r, 50));
  });
}

const report = buildRunHtmlReport({
  collectionName: 'RB-12',
  entries: [
    {
      id: 'a', itemId: 'a', iteration: 1, name: '01 - Token', method: 'POST', state: 'success',
      outcome: {
        itemId: 'a', status: 'success', httpStatus: 201, responseTime: 50, tests: [], envAfter: {}, logs: [], variablesSet: [],
        resolvedUrl: 'https://api.test/token', sentMethod: 'POST', fullResponseBody: '{"ok":true}',
      },
    },
  ],
  isFailure: () => false,
  failureReason: () => '',
});

describe('arrastar um relatório de run pra barra lateral', () => {
  it('cria a pasta com as requests e avisa o que falta', async () => {
    const view = mount();
    await drop(view.container, new File([report], 'RB-12.html', { type: 'text/html' }));
    expect(view.collections.map(c => c.name)).toEqual(['RB-12']);
    expect(view.collections[0].item![0]).toMatchObject({ name: '01 - Token', method: 'POST', request: { url: 'https://api.test/token' } });
    expect(notices).toEqual([{ kind: 'warning', title: 'Imported "RB-12"', lines: expect.stringMatching(/Scripts are not in the report/) }]);
  });

  it('outro HTML não cria nada e diz de onde vem o relatório', async () => {
    const view = mount();
    await drop(view.container, new File(['<html><body>oi</body></html>'], 'pagina.html', { type: 'text/html' }));
    expect(view.collections).toEqual([]);
    expect(notices).toMatchObject([{ kind: 'error', title: '"pagina.html" is not a DevFlow run report' }]);
  });
});

describe('arrastar um arquivo que não dá pra importar', () => {
  it('diz qual e o que serve, em vez de ignorar calado', async () => {
    const view = mount();
    await drop(view.container, new File(['a: 1'], 'api.yaml'));
    await drop(view.container, new File(['x'], 'foto.png'));
    expect(view.collections).toEqual([]);
    expect(notices).toMatchObject([
      { kind: 'error', title: 'Can\'t import "api.yaml"', lines: expect.stringMatching(/YAML is not supported/) },
      { kind: 'error', title: 'Can\'t import "foto.png"', lines: expect.stringMatching(/\.json/) },
    ]);
  });

  it('JSON quebrado: diz o nome do arquivo', async () => {
    const view = mount();
    await drop(view.container, new File(['{'], 'ruim.json'));
    expect(notices).toMatchObject([{ kind: 'error', title: 'Could not read "ruim.json"' }]);
  });
});


describe('botão Import Collection', () => {
  async function pick(container: HTMLElement, name: string, body: unknown, accept = '.json,.har,.html') {
    const input = container.querySelector<HTMLInputElement>(`input[accept="${accept}"]`)!;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([JSON.stringify(body)], name)] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 50));
    });
  }

  it('com um arquivo de environment, importa o environment e avisa', async () => {
    const view = mount();
    await pick(view.container, 'env.json', { name: 'Dev', values: [{ key: 'a', value: '1', enabled: true }], _postman_variable_scope: 'environment' });
    expect(importEnvironment).toHaveBeenCalledWith(expect.objectContaining({ name: 'Dev' }));
    expect(view.collections).toEqual([]);
    expect(notices).toMatchObject([{ kind: 'success', title: 'Environment "Dev" imported' }]);
  });

  it('"Import Environment" também avisa que importou', async () => {
    const view = mount();
    await pick(view.container, 'env.json', { name: 'Dev', values: [{ key: 'a', value: '1', enabled: true }], _postman_variable_scope: 'environment' }, '.json');
    expect(importEnvironment).toHaveBeenCalledTimes(1);
    expect(notices).toMatchObject([{ kind: 'success', title: 'Environment "Dev" imported' }]);
  });

  it('com um JSON qualquer, avisa no app (não na janela do sistema)', async () => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const view = mount();
    await pick(view.container, 'outro.json', { foo: 1 });
    expect(alert).not.toHaveBeenCalled();
    expect(notices).toMatchObject([{ kind: 'error', title: 'No collection or environment found in "outro.json"' }]);
    vi.unstubAllGlobals();
  });
});
