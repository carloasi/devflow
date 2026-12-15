// @vitest-environment happy-dom
// Barra de URL: popover de variável (desabilitada, dinâmica, onde grava),
// "}" depois de inserir pela busca, clique na URL com a lista aberta e
// ":nome" na query.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UrlInputWithVariables } from './UrlInputWithVariables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: { fn: string; arg: unknown }[] = [];
const env: { id: string; name: string; isDirty?: boolean; values: { key: string; value: string; enabled: boolean; type?: string }[] } = {
  id: 'e', name: 'Dev',
  values: [
    { key: 'token', value: 't', enabled: true },
    { key: 'off', value: 'guardado', enabled: false },
    { key: 'apiKey', value: 's3cr3t', enabled: true, type: 'secret' },
  ],
};
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({
    activeEnv: env,
    updateEnvironment: (arg: unknown) => calls.push({ fn: 'updateEnvironment', arg }),
    patchEnvironmentVariables: (...arg: unknown[]) => calls.push({ fn: 'patch', arg }),
    setVariableValue: (...arg: unknown[]) => calls.push({ fn: 'setVariableValue', arg }),
    markEnvironmentSynced: (...arg: unknown[]) => calls.push({ fn: 'markEnvironmentSynced', arg }),
    getPreviousVariableValue: () => undefined,
    recordPreviousVariableValue() {}, seedPreviousVariableValueIfMissing() {}, getVariableValueHistory: () => [],
    removeVariableValueFromHistory() {}, clearVariableValueHistory() {},
  }),
}));

let box: HTMLElement;
let root: Root;
beforeEach(() => { calls.length = 0; env.isDirty = false; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const urlInput = () => box.querySelector('.url-var-input') as HTMLInputElement;
const search = () => document.querySelector<HTMLInputElement>('input[placeholder="Search variable..."]');
const setVal = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.setSelectionRange(value.length, value.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const keydown = async (el: Element, key: string) => {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(async () => { el.dispatchEvent(ev); });
  return ev;
};
function Host({ initial, out }: { initial: string; out: string[] }) {
  const [v, setV] = React.useState(initial);
  return React.createElement(UrlInputWithVariables, { value: v, onChange: (x: string) => { out.push(x); setV(x); } });
}
const mount = (initial: string, out: string[] = []) =>
  act(async () => root.render(React.createElement(Host, { initial, out })));
const chip = (text: string) =>
  [...box.querySelectorAll('span')].find(s => s.textContent === text && s.className.includes('cursor-pointer'));
const popoverInput = () =>
  [...document.querySelectorAll('input')].find(i => !i.className.includes('url-var-input')) as HTMLInputElement | undefined;
const writes = () => calls.filter(c => c.fn !== 'updateEnvironment');

describe('popover de variável', () => {
  it('editar o valor grava com setVariableValue (marca o environment como alterado)', async () => {
    await mount('{{token}}/x');
    await act(async () => { chip('{{token}}')!.click(); });
    await setVal(popoverInput()!, 'novo');
    await wait(300);
    expect(writes()).toEqual([{ fn: 'setVariableValue', arg: ['e', 'token', 'novo'] }]);
  });

  it('desabilitada: mostra o valor guardado, travado, e não grava nada', async () => {
    await mount('{{off}}/x');
    await act(async () => { chip('{{off}}')!.click(); });
    expect(popoverInput()!.value).toBe('guardado');
    expect(popoverInput()!.readOnly).toBe(true);
    expect(document.body.textContent).toContain('Disabled in Dev');
    await setVal(popoverInput()!, 'x');
    await wait(300);
    expect(writes()).toEqual([]);
  });

  it('desabilitada: "Enable" habilita a entrada, com o valor que ela tinha', async () => {
    await mount('{{off}}/x');
    await act(async () => { chip('{{off}}')!.click(); });
    const enable = [...document.querySelectorAll('button')].find(b => b.textContent === 'Enable')!;
    await act(async () => { enable.click(); });
    const update = calls.find(c => c.fn === 'updateEnvironment')!.arg as typeof env;
    expect(update.values.find(v => v.key === 'off')).toEqual({ key: 'off', value: 'guardado', enabled: true });
  });

  it('{{$guid}}: clicar não abre campo de valor (digitar criaria "$guid" no environment)', async () => {
    await mount('{{$guid}}/x');
    await act(async () => { chip('{{$guid}}')!.click(); });
    expect(popoverInput()).toBeUndefined();
  });

  it('secret: input escondido (type password) até clicar em "Reveal value"', async () => {
    await mount('{{apiKey}}/x');
    await act(async () => { chip('{{apiKey}}')!.click(); });
    expect(popoverInput()!.type).toBe('password');
    const reveal = [...document.querySelectorAll('button')].find(b => b.title === 'Reveal value')!;
    await act(async () => { reveal.click(); });
    expect(popoverInput()!.type).toBe('text');
  });

  it('variável sem type (default) não vira password', async () => {
    await mount('{{token}}/x');
    await act(async () => { chip('{{token}}')!.click(); });
    expect(popoverInput()!.type).toBe('text');
    expect([...document.querySelectorAll('button')].some(b => b.title === 'Reveal value')).toBe(false);
  });
});

describe('Esc no popover', () => {
  const typeThenEsc = async () => {
    await mount('{{token}}/x');
    await act(async () => { chip('{{token}}')!.click(); });
    await setVal(popoverInput()!, 'novo');
    await wait(300);
    await keydown(popoverInput()!, 'Escape');
  };

  it('environment sem alterações ao abrir volta a ficar sem alterações', async () => {
    await typeThenEsc();
    expect(writes().map(c => c.fn)).toEqual(['setVariableValue', 'setVariableValue', 'markEnvironmentSynced']);
    expect(writes()[1].arg).toEqual(['e', 'token', 't']);
  });

  it('environment que já tinha alterações continua com elas', async () => {
    env.isDirty = true;
    await typeThenEsc();
    expect(writes().map(c => c.fn)).toEqual(['setVariableValue', 'setVariableValue']);
  });
});

describe('lista de variáveis', () => {
  async function openList(out: string[]) {
    await mount('http://h/a', out);
    urlInput().focus();
    await setVal(urlInput(), 'http://h/a{{');
    await wait(40);
    expect(search()).not.toBeNull();
  }

  it('o "}" que chega na URL logo depois de "token}" é descartado, só uma vez', async () => {
    await openList([]);
    await setVal(search()!, 'token}');
    await wait(40);
    expect(document.activeElement).toBe(urlInput());
    expect((await keydown(urlInput(), 'Shift')).defaultPrevented).toBe(false);
    expect((await keydown(urlInput(), '}')).defaultPrevented).toBe(true);
    expect((await keydown(urlInput(), '}')).defaultPrevented).toBe(false);
  });

  it('"token}}" colado de uma vez não descarta o próximo "}"', async () => {
    await openList([]);
    await setVal(search()!, 'token}}');
    await wait(40);
    expect((await keydown(urlInput(), '}')).defaultPrevented).toBe(false);
  });

  it('clicar na URL com a lista aberta fecha a lista', async () => {
    const out: string[] = [];
    await openList(out);
    await act(async () => { urlInput().dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(search()).toBeNull();
  });
});

describe('":nome" na query', () => {
  it('não é destacado como path param', async () => {
    await mount('http://h/:id?next=/:id');
    const chips = [...box.querySelectorAll('span')].filter(s => s.textContent === ':id' && s.className.includes('cursor-pointer'));
    expect(chips).toHaveLength(1);
  });

  it('tooltip de path param sem valor em inglês', async () => {
    vi.useFakeTimers();
    try {
      await mount('http://h/:id');
      await act(async () => { chip(':id')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
      await act(async () => { vi.advanceTimersByTime(400); });
      expect(document.querySelector('.break-all')?.textContent).toBe('No value for :id');
    } finally {
      vi.useRealTimers();
    }
  });
});
