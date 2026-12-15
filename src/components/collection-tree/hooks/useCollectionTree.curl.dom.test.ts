// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { useCollectionTree } from './useCollectionTree';
import { parseCurl } from '@/lib/curlParser';
import { findNodeById } from '../utils/tree.utils';

// Import cURL pelo menu da árvore: a request salva tem que chamar o mesmo
// endereço, com a mesma autenticação, que o comando colado.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function importCurl(cmd: string): CollectionItem {
  let items: CollectionItem[] = [{ id: 'C', name: 'C', type: 'folder', item: [] } as CollectionItem];
  let api: ReturnType<typeof useCollectionTree> | null = null;
  const Harness = () => {
    api = useCollectionTree({ items, onUpdateItems: next => { items = next } });
    return null;
  };
  const root = createRoot(document.createElement('div'));
  act(() => root.render(React.createElement(Harness)));
  let id = '';
  act(() => { id = api!.actions.createRequestFromCurl('C', parseCurl(cmd)) });
  act(() => root.unmount());
  return findNodeById(items, id)!;
}

describe('Import cURL na árvore', () => {
  it('mantém a query como veio: um & codificado continua dentro do valor', () => {
    const r = importCurl(`curl 'https://api.x.com/search?q=a%26b&page=1'`);
    expect(r.request!.url).toBe('https://api.x.com/search?q=a%26b&page=1');
    expect(r.request!.urlexport.raw).toBe(r.request!.url);
    expect(new URL(r.request!.url).searchParams.get('q')).toBe('a&b');
  });

  it('URL com variável também fica igual', () => {
    const r = importCurl(`curl '{{baseUrl}}/orders?status=open%20now'`);
    expect(r.request!.url).toBe('{{baseUrl}}/orders?status=open%20now');
  });

  it('-u usuário:senha vira Basic Auth', () => {
    const r = importCurl(`curl -u USERNAME:PASSWORD https://api.x.com/me`);
    expect(r.request!.auth).toMatchObject({ type: 'basic', username: 'USERNAME', password: 'PASSWORD' });
  });

  it('query params não viram variáveis de caminho', () => {
    const r = importCurl(`curl 'https://api.x.com/search?q=1'`);
    expect(r.request!.urlexport.variable).toEqual([]);
  });

  it('nome curto: método e caminho, não a URL inteira', () => {
    expect(importCurl(`curl -X POST 'https://api.x.com/v1/orders?x=1'`).name).toBe('POST /v1/orders');
    expect(importCurl(`curl '{{baseUrl}}/orders'`).name).toBe('GET /orders');
  });
});
