// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { QueryParam } from '@/app/types/QueryParam';
import { UrlInputWithVariables } from './UrlInputWithVariables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const env = {
  id: 'e', name: 'Dev',
  values: [{ key: 'baseUrl', value: 'http://x', enabled: true }, { key: 'token', value: 't', enabled: true }],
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
beforeEach(() => {
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

type Props = React.ComponentProps<typeof UrlInputWithVariables>;
const render = (tab: string, props: Props) =>
  act(async () => root.render(React.createElement(UrlInputWithVariables, { key: tab, ...props })));
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const token = (text: string, n = 0) =>
  [...box.querySelectorAll('span')].filter(s => s.textContent === text && s.className.includes('cursor-pointer'))[n];
const popoverInput = () =>
  [...document.querySelectorAll('input')].find(i => !i.className.includes('url-var-input')) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const param = (id: string, value: string): QueryParam => ({ id, key: 'id', value, enabled: true }) as QueryParam;

async function pickToken(url: string, text: string, n = 0) {
  const out: string[] = [];
  await render('a', { value: url, onChange: v => out.push(v), params: [param('1', '5')] });
  (box.querySelector('.url-var-input') as HTMLInputElement).setSelectionRange(url.length, url.length);
  await click(token(text, n));
  await click(document.querySelector('[title^="Switch to the variable"]'));
  await wait(30);
  await click([...document.querySelectorAll('[data-suggestion-index]')].find(b => b.textContent!.includes('token')));
  return out;
}

describe('UrlInputWithVariables — lista de variáveis', () => {
  it('aberta a partir de um :param, troca só o :param', async () => {
    expect(await pickToken('{{baseUrl}}/users/:id', ':id')).toEqual(['{{baseUrl}}/users/{{token}}']);
  });
  it('troca a variável clicada, não a primeira com o mesmo nome', async () => {
    expect(await pickToken('http://h/{{baseUrl}}/{{baseUrl}}', '{{baseUrl}}', 1)).toEqual(['http://h/{{baseUrl}}/{{token}}']);
  });
});

describe('UrlInputWithVariables — troca de aba com o popover aberto', () => {
  const twoTabs = () => {
    const a: QueryParam[][] = [];
    const b: QueryParam[][] = [];
    return {
      a, b,
      openA: () => render('a', { value: 'http://a/:id', onChange() {}, params: [param('1', '111')], onPathParamsChange: p => a.push(p) }),
      openB: () => render('b', { value: 'http://b/:id', onChange() {}, params: [param('2', '999')], onPathParamsChange: p => b.push(p) }),
    };
  };

  it('fecha o popover e grava na aba de origem o que faltava', async () => {
    const t = twoTabs();
    await t.openA();
    await click(token(':id'));
    await type(popoverInput(), '222');
    await t.openB();
    await wait(300);
    expect(popoverInput()).toBeUndefined();
    expect(t.a.map(p => p[0].value)).toEqual(['222']);
    expect(t.b).toEqual([]);
  });

  it('Esc desfaz, e trocar de aba depois não regrava o que foi desfeito', async () => {
    const t = twoTabs();
    await t.openA();
    await click(token(':id'));
    await type(popoverInput(), '222');
    await act(async () => { popoverInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await t.openB();
    expect(t.a.map(p => p[0].value)).toEqual(['111']);
  });
});
