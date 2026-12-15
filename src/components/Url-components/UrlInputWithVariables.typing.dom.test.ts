// @vitest-environment happy-dom
// Barra de URL: digitar {{variável}}, destaque/tooltip e colar cURL.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ParsedCurlRequest } from '@/lib/curlParser';
import { UrlInputWithVariables } from './UrlInputWithVariables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const env = {
  id: 'e', name: 'Dev',
  values: [
    { key: 'baseUrl', value: '{{protocol}}://x', enabled: true },
    { key: 'host', value: '{{scheme}}://h', enabled: true },
    { key: 'scheme', value: 'https', enabled: true },
    { key: 'token', value: 't', enabled: true },
    { key: 'token', value: 't2', enabled: true },
    { key: 'off', value: 'v', enabled: false },
    { key: 'empty', value: '', enabled: true },
  ],
};
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({
    activeEnv: env, updateEnvironment() {}, patchEnvironmentVariables() {}, getPreviousVariableValue: () => undefined,
    recordPreviousVariableValue() {}, seedPreviousVariableValueIfMissing() {}, getVariableValueHistory: () => [],
    removeVariableValueFromHistory() {}, clearVariableValueHistory() {},
  }),
}));

let box: HTMLElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(async () => { vi.useRealTimers(); await act(async () => root.unmount()); document.body.innerHTML = ''; });

const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const urlInput = () => box.querySelector('.url-var-input') as HTMLInputElement;
const search = () => document.querySelector<HTMLInputElement>('input[placeholder="Search variable..."]');
const setVal = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.setSelectionRange(value.length, value.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (el: Element, key: string) => act(async () => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
});

function Host({ initial, out, onPasteCurl }: { initial: string; out: string[]; onPasteCurl?: (r: ParsedCurlRequest) => void }) {
  const [v, setV] = React.useState(initial);
  return React.createElement(UrlInputWithVariables, {
    value: v, onPasteCurl, onChange: (x: string) => { out.push(x); setV(x); },
  });
}
const mount = (initial: string, out: string[] = [], onPasteCurl?: (r: ParsedCurlRequest) => void) =>
  act(async () => root.render(React.createElement(Host, { initial, out, onPasteCurl })));
const chip = (text: string) =>
  [...box.querySelectorAll('span')].find(s => s.textContent === text && s.className.includes('cursor-pointer'))!;
const isRed = (text: string) => chip(text).className.includes('e06c75');

async function openList(url: string, out: string[] = []) {
  await mount(url, out);
  urlInput().focus();
  await setVal(urlInput(), `${url}{{`);
  await wait(40);
  expect(search()).not.toBeNull();
}

describe('digitar {{variável}} na barra', () => {
  it('"token}}" digitado depois do "{{" insere {{token}}', async () => {
    const out: string[] = [];
    await openList('http://h/', out);
    await setVal(search()!, 'token}}');
    expect(out.at(-1)).toBe('http://h/{{token}}');
    expect(search()).toBeNull();
  });

  it('nome que não existe também entra, fechado', async () => {
    const out: string[] = [];
    await openList('http://h/', out);
    await setVal(search()!, 'novo}');
    expect(out.at(-1)).toBe('http://h/{{novo}}');
  });

  it('Esc fecha a lista e devolve o foco à URL', async () => {
    await openList('http://h/');
    await press(search()!, 'Escape');
    await wait(40);
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(urlInput());
  });

  it('fechada a lista, continuar digitando o nome não a reabre', async () => {
    const out: string[] = [];
    await openList('http://h/', out);
    await press(search()!, 'Escape');
    await wait(40);
    await setVal(urlInput(), 'http://h/{{t');
    await setVal(urlInput(), 'http://h/{{to');
    expect(search()).toBeNull();
    expect(out.at(-1)).toBe('http://h/{{to');
  });
});

describe('destaque das variáveis', () => {
  it('{{$guid}} resolve no envio: azul', async () => {
    await mount('{{$guid}}/x');
    expect(isRed('{{$guid}}')).toBe(false);
  });

  it('valor com variável inexistente dentro: vermelho', async () => {
    await mount('{{baseUrl}}/x');
    expect(isRed('{{baseUrl}}')).toBe(true);
  });

  it('valor com variável existente dentro: azul', async () => {
    await mount('{{host}}/x');
    expect(isRed('{{host}}')).toBe(false);
  });

  it('tooltip diz desabilitada, vazia e o valor resolvido', async () => {
    vi.useFakeTimers();
    await mount('{{off}}/{{empty}}/{{host}}');
    const tips: string[] = [];
    for (const t of ['{{off}}', '{{empty}}', '{{host}}']) {
      await act(async () => { chip(t).dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
      await act(async () => { vi.advanceTimersByTime(400); });
      tips.push(document.querySelector('.break-all')?.textContent ?? '');
      await act(async () => { chip(t).dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); });
    }
    expect(tips).toEqual(['Disabled in Dev', 'Empty value', 'https://h']);
  });
});

describe('lista de variáveis', () => {
  const options = () => [...document.querySelectorAll('[data-suggestion-index]')].map(b => b.textContent);
  it('mostra uma linha por nome (a primeira habilitada, que é a enviada)', async () => {
    await openList('http://h/');
    await setVal(search()!, 'token');
    expect(options()).toEqual(['Etokent']);
  });

  it('oferece as dinâmicas, e escolher uma insere {{$guid}}', async () => {
    const out: string[] = [];
    await openList('http://h/', out);
    await setVal(search()!, '$gu');
    expect(options()[0]).toBe('D$guiddynamic');
    await press(search()!, 'Enter');
    expect(out.at(-1)).toBe('http://h/{{$guid}}');
  });
});

describe('path param sem valor na aba', () => {
  it('não pega valor de abas antigas do localStorage', async () => {
    localStorage.setItem('postman_clone_tabs', JSON.stringify([{ id: 't1', params: [{ key: 'id', value: '9' }] }]));
    localStorage.setItem('postman_clone_active_tab', 't1');
    try {
      await mount('http://h/:id');
      expect(isRed(':id')).toBe(true);
    } finally {
      localStorage.clear();
    }
  });
});

describe('colar cURL', () => {
  const paste = (text: string) => act(async () => {
    const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    e.clipboardData = { getData: () => text };
    urlInput().dispatchEvent(e);
  });

  it('entrega a request lida e não cola o comando na URL', async () => {
    const out: string[] = [];
    const got: ParsedCurlRequest[] = [];
    await mount('', out, r => got.push(r));
    await paste("curl -X POST 'https://api.x/y?a=1' \\\n  -H 'X-A: 1'");
    expect(got).toHaveLength(1);
    expect(got[0].method).toBe('POST');
    expect(got[0].url).toBe('https://api.x/y?a=1');
    expect(out).toEqual([]);
  });

  it('texto que não é cURL não é interceptado', async () => {
    const got: ParsedCurlRequest[] = [];
    await mount('', [], r => got.push(r));
    await paste('https://api.x/curl?q=1');
    expect(got).toEqual([]);
  });
});
