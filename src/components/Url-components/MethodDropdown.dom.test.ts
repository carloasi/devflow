// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MethodDropdown } from './MethodDropdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const render = (method: string, onChange: (m: string) => void = () => {}) => {
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => root.render(React.createElement(MethodDropdown, { activeTab: { method }, updateActiveTab: d => onChange(d.method) })));
  return box;
};
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('MethodDropdown', () => {
  it('mostra o método que vai ser enviado, mesmo fora da lista', () => {
    expect(render('OPTIONS').textContent).toBe('OPTIONS');
    act(() => root.unmount());
    expect(render('PROPFIND').textContent).toBe('PROPFIND');
  });

  it('HEAD e OPTIONS podem ser escolhidos', () => {
    const picked: string[] = [];
    const box = render('GET', m => picked.push(m));
    for (const name of ['HEAD', 'OPTIONS']) {
      act(() => box.querySelector('button')!.click());
      act(() => [...box.querySelectorAll('button')].slice(1).find(b => b.textContent === name)!.click());
    }
    expect(picked).toEqual(['HEAD', 'OPTIONS']);
  });
});
