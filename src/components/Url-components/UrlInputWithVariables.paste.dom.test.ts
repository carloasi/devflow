// @vitest-environment happy-dom
// Barra de URL: colar com espaço nas pontas, "$ curl …" e Ctrl+Space.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ParsedCurlRequest } from '@/lib/curlParser';
import { UrlInputWithVariables, looksLikeCurl } from './UrlInputWithVariables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const env = { id: 'e', name: 'Dev', values: [{ key: 'token', value: 't', enabled: true }] };
vi.mock('@/components/EnvironmentContext', () => ({
  useEnvironment: () => ({
    activeEnv: env, updateEnvironment() {}, patchEnvironmentVariables() {}, setVariableValue() {},
    getPreviousVariableValue: () => undefined, recordPreviousVariableValue() {}, seedPreviousVariableValueIfMissing() {},
    getVariableValueHistory: () => [], removeVariableValueFromHistory() {}, clearVariableValueHistory() {},
  }),
}));

let box: HTMLElement;
let root: Root;
beforeEach(() => { box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const urlInput = () => box.querySelector('.url-var-input') as HTMLInputElement;
const search = () => document.querySelector<HTMLInputElement>('input[placeholder="Search variable..."]');
function Host({ initial, out, onPasteCurl, trim = true }: { initial: string; out: string[]; onPasteCurl?: (r: ParsedCurlRequest) => void; trim?: boolean }) {
  const [v, setV] = React.useState(initial);
  return React.createElement(UrlInputWithVariables, { value: v, onPasteCurl, trimOnPaste: trim, onChange: (x: string) => { out.push(x); setV(x); } });
}
const mount = (initial: string, out: string[] = [], onPasteCurl?: (r: ParsedCurlRequest) => void, trim = true) =>
  act(async () => root.render(React.createElement(Host, { initial, out, onPasteCurl, trim })));
const paste = async (text: string) => {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { getData: () => text };
  await act(async () => { urlInput().dispatchEvent(e); });
  return e;
};

describe('colar', () => {
  it('URL com espaço e quebra nas pontas entra sem eles, no lugar do cursor', async () => {
    const out: string[] = [];
    await mount('', out);
    expect((await paste('  http://h/a?x=1 \n')).defaultPrevented).toBe(true);
    expect(out).toEqual(['http://h/a?x=1']);
  });

  it('URL sem espaço nas pontas fica com o colar normal do navegador', async () => {
    const out: string[] = [];
    await mount('', out);
    expect((await paste('http://h/a?x=1')).defaultPrevented).toBe(false);
  });

  it('sem trimOnPaste (senha, header…), o espaço colado fica', async () => {
    const out: string[] = [];
    await mount('', out, undefined, false);
    expect((await paste(' minha senha ')).defaultPrevented).toBe(false);
  });

  it('"$ curl …" (com o prompt) também é cURL', async () => {
    const got: ParsedCurlRequest[] = [];
    await mount('', [], r => got.push(r));
    await paste('$ curl https://api.x/y');
    expect(got.map(r => r.url)).toEqual(['https://api.x/y']);
    expect(looksLikeCurl('$curl https://x')).toBe(false);
  });
});

describe('Ctrl+Space', () => {
  it('abre a lista fora de um "{{" e insere {{nome}} no cursor', async () => {
    const out: string[] = [];
    await mount('http://h/a', out);
    urlInput().focus();
    urlInput().setSelectionRange(9, 9);
    await act(async () => {
      urlInput().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await wait(40);
    expect(search()).not.toBeNull();
    await act(async () => { search()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(out.at(-1)).toBe('http://h/{{token}}a');
  });
});
