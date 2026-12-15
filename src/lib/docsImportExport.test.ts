import { describe, expect, it } from 'vitest';
import type { CollectionItem } from '@/app/types/CollectionItem';
import { toPostmanCollection } from './postmanExport';
import { parsePostmanImport } from '@/components/usePostmanImport';
import { parseOpenApi } from './openapiParser';
import { buildFlowData, renderFlowHtml } from './flowHtml/buildFlowHtml';

// A documentação (aba Docs) no export/import do formato Postman v2.1.

const root = {
  id: 'c', name: 'Grupos', type: 'folder', description: 'Doc da collection',
  item: [
    {
      id: 'f', name: 'Flow 05', type: 'folder', description: '## Objetivo\nReserva paga.',
      item: [
        {
          id: 'r', name: 'Order v2', type: 'request', method: 'POST', description: '## Para que serve\nCria a order.\n\n| Campo | Tipo |\n| --- | --- |',
          request: { url: '{{base}}/order', urlexport: { host: [], path: [], raw: '{{base}}/order' }, headers: [], body: '{}', scripts: { preRequest: '', postResponse: '' } },
        },
      ],
    },
  ],
} as unknown as CollectionItem;

describe('Docs no export/import Postman', () => {
  it('ida e volta: collection, pasta e request mantêm a doc', () => {
    const exported = toPostmanCollection(root) as any;
    expect(exported.info.description).toBe('Doc da collection');
    expect(exported.item[0].description).toBe('## Objetivo\nReserva paga.');
    expect(exported.item[0].item[0].description).toContain('| Campo | Tipo |');

    const back = parsePostmanImport(JSON.parse(JSON.stringify(exported)));
    expect(back.collectionDescription).toBe('Doc da collection');
    const folder = back.collections![0];
    expect(folder.description).toBe('## Objetivo\nReserva paga.');
    expect(folder.item![0].description).toBe(root.item![0].item![0].description);
  });

  it('import do Postman com a doc no formato objeto {content, type}', () => {
    const postman = {
      info: { name: 'X', description: { content: 'Doc da X', type: 'text/markdown' }, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [
        { name: 'Pasta', description: { content: 'Doc da pasta', type: 'text/markdown' }, item: [] },
        { name: 'Req', request: { method: 'GET', url: 'https://x', description: { content: 'Doc da req', type: 'text/plain' } } },
      ],
    };
    const result = parsePostmanImport(postman);
    expect(result.collectionDescription).toBe('Doc da X');
    expect(result.collections![0].description).toBe('Doc da pasta');
    expect(result.collections![1].description).toBe('Doc da req');
  });
});

describe('Docs no import de OpenAPI/Swagger', () => {
  const spec = {
    openapi: '3.0.0',
    info: { title: 'Orders API', version: '2.1', description: 'API de **orders** do Portal.' },
    tags: [{ name: 'Orders', description: 'Criar e consultar orders' }, { name: 'Health' }],
    servers: [{ url: 'https://api.x.com' }],
    paths: {
      '/orders/{id}': {
        get: {
          tags: ['Orders'],
          summary: 'Busca uma order',
          description: 'Devolve a order com os passageiros.',
          parameters: [
            { name: 'id', in: 'path', required: true, description: 'Id da order', schema: { type: 'string' } },
            { name: 'expand', in: 'query', description: 'Campos extras | separados por vírgula', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'A order' }, '404': { description: 'Não existe' } },
        },
        post: {
          tags: ['Orders'],
          deprecated: true,
          requestBody: { required: true, description: 'A order a criar', content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '201': { description: 'Criada' } },
        },
      },
      '/health': { get: { tags: ['Health'], responses: { '200': { description: 'ok' } } } },
    },
  };

  it('a request ganha descrição, parâmetros, corpo e respostas; pasta e collection, a doc da tag e da API', () => {
    const { collection } = parseOpenApi(spec);
    expect(collection!.description).toBe('API de **orders** do Portal.\n\nAPI version: `2.1`');
    const orders = collection!.item!.find(f => f.name === 'Orders')!;
    expect(orders.description).toBe('Criar e consultar orders');
    expect(collection!.item!.find(f => f.name === 'Health')!.description).toBeUndefined();

    const get = orders.item!.find(r => r.method === 'GET')!;
    expect(get.description).toContain('Devolve a order com os passageiros.');
    expect(get.description).toContain('`GET /orders/{id}`');
    expect(get.description).toContain('| `id` | path | yes | Id da order |');
    expect(get.description).toContain('| `expand` | query | no | Campos extras \\| separados por vírgula |');
    expect(get.description).toContain('| 404 | Não existe |');

    const post = orders.item!.find(r => r.method === 'POST')!;
    expect(post.description).toMatch(/^> \*\*Deprecated\*\*/);
    expect(post.description).toContain('## Request body\n\nA order a criar\n\nRequired. Content type: `application/json`.');
  });
});

describe('OpenAPI com uma tag só', () => {
  it('a doc da tag vai pra collection (as requests ficam direto nela, sem pasta)', () => {
    const { collection } = parseOpenApi({
      openapi: '3.0.0',
      info: { title: 'Pay', description: 'API de pagamentos.' },
      tags: [{ name: 'Payments', description: 'Cobrar e estornar' }],
      paths: { '/pay': { post: { tags: ['Payments'], responses: { '200': { description: 'ok' } } } } },
    });
    expect(collection!.item![0].type).toBe('request');
    expect(collection!.description).toBe('API de pagamentos.\n\nCobrar e estornar');
  });
});

describe('Docs no runner HTML exportado', () => {
  it('imagem da doc NÃO é carregada no arquivo exportado (fica o texto alternativo, como no app)', () => {
    const data = buildFlowData(
      { ...root.item![0], description: '![diagrama](https://tracker.example.com/p.png?token=abc)' } as CollectionItem,
      { path: ['Grupos'], environments: [{ name: 'dev', envMap: {} }] }
    );
    expect(data.descriptionHtml).not.toContain('<img');
    expect(data.descriptionHtml).not.toContain('tracker.example.com');
    expect(data.descriptionHtml).toContain('[image: diagrama]');
  });

  it('a doc do flow aberta no cabeçalho fixo tem altura máxima e rola', () => {
    const html = renderFlowHtml(
      buildFlowData({ ...root.item![0] } as CollectionItem, { path: ['Grupos'], environments: [{ name: 'dev', envMap: {} }] }),
      { runner: '', moment: '' } as any
    );
    expect(html).toContain('header.top .doc-md { max-height:45vh; overflow:auto; }');
  });

  it('a doc vai formatada (HTML) e com a primeira frase — sem HTML cru do texto', () => {
    const data = buildFlowData(
      { ...root.item![0], description: '## Objetivo\nReserva **paga**.\n\n<img src=x onerror="alert(1)">' } as CollectionItem,
      { path: ['Grupos', 'Flow 05'], environments: [{ name: 'dev', envMap: {} }] }
    );
    expect(data.descriptionSummary).toBe('Reserva paga.');
    expect(data.descriptionHtml).toContain('<h2 id="doc-objetivo">Objetivo</h2>'); // com a âncora do app
    expect(data.descriptionHtml).toContain('<strong>paga</strong>');
    expect(data.descriptionHtml).not.toContain('<img');
    expect(data.steps[0].descriptionHtml).toContain('<table>');
  });
});
