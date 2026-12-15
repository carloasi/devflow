// @vitest-environment happy-dom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./HttpBodyEditor', () => ({ default: () => null }));
import RequestBodyEditor from './RequestBodySelector';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (bodyType: 'raw' | 'graphql', bodyValue: string) => {
  const setBodyValue = vi.fn();
  act(() => root.render(createElement(RequestBodyEditor, { bodyType, setBodyType: () => {}, bodyValue, setBodyValue, tabId: 't' })));
  return setBodyValue;
};
const beautify = () => act(() => [...host.querySelectorAll('button')].find(b => /beautify/i.test(b.textContent ?? ''))!.click());
const graphql = (variables: string) => JSON.stringify({ query: '{ a }', variables });

describe('body com {{variável}} sem aspas', () => {
  it('o Beautify formata e mantém a variável', () => {
    const set = render('raw', '{"n":{{num}},"l":[{{a}},2],"s":"{{x}}"}');
    beautify();
    expect(set).toHaveBeenCalledWith('{\n  "n": {{num}},\n  "l": [\n    {{a}},\n    2\n  ],\n  "s": "{{x}}"\n}');
    expect(host.textContent).not.toContain('Invalid JSON');
  });
  it('JSON quebrado continua acusado', () => {
    const set = render('raw', '{"n": {{num}}, "x" 1}');
    beautify();
    expect(set).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Invalid JSON');
  });
  it('as Variables do GraphQL seguem a regra do envio', () => {
    render('graphql', graphql('{"n": {{num}}, // nota\n "m": 1,}'));
    expect(host.textContent).not.toContain('Invalid JSON');
    render('graphql', graphql('{"n": }'));
    expect(host.textContent).toContain('Invalid JSON');
  });
});
