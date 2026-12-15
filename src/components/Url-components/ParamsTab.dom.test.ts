// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { QueryParam } from '@/app/types/QueryParam';

vi.mock('./UrlInputWithVariables', () => ({ UrlInputWithVariables: () => null }));
import { ParamsTab } from './ParamsTab';
import { Tabs } from '../ui/tabs';

// O que a sub-aba Params ajusta sozinha ao abrir (onSync) não é edição: só
// o que a pessoa muda passa pelos onChange.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type State = { tabId: string; url: string; queryParams: QueryParam[]; pathParams: QueryParam[] };
let root: Root;
let container: HTMLDivElement;
let state: State;
let edits: string[];

const draw = () => {
  const merge = (patch: Partial<State>) => { state = { ...state, ...patch }; draw(); };
  root.render(
    React.createElement(Tabs, { value: 'params' } as never, React.createElement(ParamsTab, {
      ...state,
      onSync: (u: { queryParams?: QueryParam[]; params?: QueryParam[] }) =>
        merge({ ...(u.queryParams ? { queryParams: u.queryParams } : {}), ...(u.params ? { pathParams: u.params } : {}) }),
      onUrlChange: (url: string) => { edits.push('url'); merge({ url }); },
      onChangeQueryParams: (queryParams: QueryParam[]) => { edits.push('query'); merge({ queryParams }); },
      onChangePathParams: (pathParams: QueryParam[]) => { edits.push('path'); merge({ pathParams }); },
    }))
  );
};
const open = (patch: Partial<State>) => {
  state = { tabId: 't1', url: '', queryParams: [], pathParams: [], ...patch };
  edits = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(draw);
};
afterEach(() => { act(() => root.unmount()); container.remove(); });
const pairs = (list: QueryParam[]) => list.map(x => `${x.key}=${x.value}`);

describe('ParamsTab', () => {
  it('abrir com query e /:id preenche as duas tabelas, sem contar como edição', () => {
    open({ url: 'http://x/:id?b=1' });
    expect(pairs(state.queryParams)).toEqual(['b=1']);
    expect(pairs(state.pathParams)).toEqual(['id=']);
    expect(edits).toEqual([]);
  });

  it('path variable importada como "id:" mantém o valor', () => {
    open({ url: 'http://x/:id', pathParams: [{ id: 'p', key: 'id:', value: '7', enabled: true }] });
    expect(pairs(state.pathParams)).toEqual(['id=7']);
  });

  it('path variable com hífen mantém o nome e o valor', () => {
    open({ url: 'http://x/:journey-key/b', pathParams: [{ id: 'p', key: 'journey-key', value: '7', enabled: true }] });
    expect(pairs(state.pathParams)).toEqual(['journey-key=7']);
  });

  it('trocar para outra aba com a mesma URL também preenche a tabela', () => {
    open({ url: 'http://x?b=1' });
    act(() => { state = { ...state, tabId: 't2', queryParams: [] }; draw(); });
    expect(pairs(state.queryParams)).toEqual(['b=1']);
  });

  it('desmarcar um parâmetro é edição, e a linha continua na tabela', () => {
    open({ url: 'http://x?b=1' });
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(edits).toEqual(['query', 'url']);
    expect(state.url).toBe('http://x');
    expect(state.queryParams).toMatchObject([{ key: 'b', value: '1', enabled: false }]);
  });
});
