import { describe, expect, it } from 'vitest';
import { buildFlowSteps } from './buildFlowSteps';
import type { CollectionItem } from '@/app/types/CollectionItem';

// O teste de carga manda o token do OAuth 2.0 como o Send.
describe('buildFlowSteps e OAuth 2.0', () => {
  const step = (oauth2: { key: string; value: string; enabled: boolean }[]) =>
    buildFlowSteps([
      {
        id: 'o', name: 'Order', type: 'request', method: 'GET',
        request: { url: 'http://x/orders', urlexport: { host: [], path: [], raw: '' }, headers: [], auth: { type: 'oauth2', oauth2 } },
      } as unknown as CollectionItem,
    ])[0];

  it('com token, vai como bearer', () => {
    expect(step([{ key: 'accessToken', value: '{{msal}}', enabled: true }]).auth).toMatchObject({ type: 'bearer', token: '{{msal}}' });
  });

  it('com outro prefixo, vai como header da request', () => {
    const s = step([
      { key: 'accessToken', value: 'abc', enabled: true },
      { key: 'headerPrefix', value: 'Token', enabled: true },
    ]);
    expect(s.headers).toContainEqual({ key: 'Authorization', value: 'Token abc', enabled: true });
  });
});

describe('buildFlowSteps leva os dois scripts', () => {
  it('pre-request vai junto do post-response (antes só o post-response ia pro motor)', () => {
    const [step] = buildFlowSteps([
      {
        id: 'q', name: 'Quote', type: 'request', method: 'POST',
        request: {
          url: 'http://x/quote', urlexport: { host: [], path: [], raw: '' }, headers: [], body: '{"d":"{{flowDeparture}}"}', bodyType: 'raw',
          scripts: { preRequest: 'pm.environment.set("flowDeparture", "2027-01-01");', postResponse: 'pm.environment.set("q", "1");' },
        },
      } as unknown as CollectionItem,
    ]);
    expect(step.preRequestScript).toContain('flowDeparture');
    expect(step.postResponseScript).toContain('"q"');
  });
});

describe('a request vai pro motor de carga como o Runner a manda', () => {
  const item = (request: Record<string, unknown>) =>
    ({ id: 'x', name: 'x', type: 'request', method: 'POST', request }) as unknown as CollectionItem;

  it('GraphQL: variables vão como objeto (antes: string, recusada pelo servidor)', () => {
    const body = JSON.stringify({ query: 'query Q($id: ID!) { order(id: $id) { id } }', variables: '{ "id": "{{orderId}}", }' });
    const [step] = buildFlowSteps([item({ url: 'http://h/graphql', bodyType: 'graphql', body })]);
    // O motor troca {{orderId}}; o resultado é JSON com variables objeto.
    const sent = JSON.parse(step.body!.replace('{{orderId}}', 'A1'));
    expect(sent).toEqual({ query: 'query Q($id: ID!) { order(id: $id) { id } }', variables: { id: 'A1' } });
    // Sem variables: objeto vazio.
    const [empty] = buildFlowSteps([item({ url: 'http://h/graphql', bodyType: 'graphql', body: JSON.stringify({ query: '{ ping }', variables: '' }) })]);
    expect(JSON.parse(empty.body!)).toEqual({ query: '{ ping }', variables: {} });
  });

  it('JSON sem comentário nem vírgula sobrando (antes: ia cru, 400 no servidor)', () => {
    const [step] = buildFlowSteps([item({ url: 'http://h/x', bodyType: 'raw', body: '{\n  // comentário\n  "a": "{{v}}",\n  "u": "http://x",\n}' })]);
    expect(JSON.parse(step.body!)).toEqual({ a: '{{v}}', u: 'http://x' });
    // Texto que não é JSON passa intacto.
    const [form] = buildFlowSteps([item({ url: 'http://h/x', bodyType: 'raw', body: 'redirect=http://x' })]);
    expect(form.body).toBe('redirect=http://x');
  });

  it('query codificada, {{…}} e :param preservados (antes: "+" chegava como espaço)', () => {
    const [step] = buildFlowSteps([
      item({
        url: '{{base}}/orders/:id?from=2026-12-02T10:00:00+03:00&email=a+b@x.com&ref=:id&q={{q}}',
        bodyType: 'none',
        urlexport: { variable: [{ key: 'id', value: '{{orderId}}', enabled: true }] },
      }),
    ]);
    // ":id" só é path param no caminho (lib/pathParams, pathEnd): na query
    // ("ref=:id") é texto e vai codificado, como no Send e no Runner.
    expect(step.url).toBe('{{base}}/orders/{{orderId}}?from=2026-12-02T10%3A00%3A00%2B03%3A00&email=a%2Bb%40x.com&ref=%3Aid&q={{q}}');
    expect(step.pathParams).toEqual([]);
  });
});

describe('nome do passo vai pro motor', () => {
  it('identifica o passo nos erros de script do resumo', () => {
    const [step] = buildFlowSteps([
      { id: 'q', name: 'Create quote', type: 'request', method: 'POST', request: { url: 'http://h/q', bodyType: 'none' } } as unknown as CollectionItem,
    ]);
    expect(step.name).toBe('Create quote');
  });
});
