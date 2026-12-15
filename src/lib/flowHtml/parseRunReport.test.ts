import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildRunHtmlReport } from '@/lib/runHtmlReport';
import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import { isRunReport, parseRunReport } from './parseRunReport';

// O relatório que o Collection Runner exporta, lido de volta como pasta de requests.

function entry(id: string, name: string, outcome: Partial<NonNullable<RunEntry['outcome']>> | null, extra: Partial<RunEntry> = {}): RunEntry {
  return {
    id, itemId: id, iteration: 1, name, method: 'POST', state: outcome ? 'success' : 'pending',
    ...(outcome
      ? {
          outcome: {
            itemId: id, status: 'success', httpStatus: 201, responseTime: 120, tests: [], envAfter: {}, logs: [], variablesSet: [],
            resolvedUrl: 'https://api.test/orders?a=1&b=2', sentMethod: 'POST', fullResponseBody: '{"ok":true}',
            ...outcome,
          },
        }
      : {}),
    ...extra,
  } as RunEntry;
}

const report = (entries: RunEntry[], extra: Partial<Parameters<typeof buildRunHtmlReport>[0]> = {}) =>
  buildRunHtmlReport({ collectionName: 'RB-12 <Compat> & "v1"', environmentName: 'env-tst', entries, isFailure: () => false, failureReason: () => '', ...extra });

describe('relatório de run → pasta de requests', () => {
  it('cada passo vira uma request como foi enviada, com a resposta como exemplo e os testes na documentação', () => {
    const html = report([
      entry('a', '01 - Login', {
        sentHeaders: { 'User-Agent': 'DevFlowRuntime/1.0.0', Accept: '*/*', 'Content-type': 'application/json', 'X-Trace': 'abc', Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefgh' },
        sentBody: '{"user":"ana","note":"<b>&</b>"}',
        tests: [{ name: 'criou (201)', passed: true, message: '' }, { name: 'tem id', passed: false, message: 'expected x' }],
      }),
      entry('b', '02 - Get', { sentMethod: 'GET', httpStatus: 404, resolvedUrl: 'https://api.test/orders/9', fullResponseBody: 'not found' }, { method: 'GET' }),
    ], { descriptionOf: id => (id === 'a' ? 'Abre a sessão.' : undefined) });
    expect(isRunReport(html)).toBe(true);

    const { collection, warnings } = parseRunReport(html);
    expect(collection!.name).toBe('RB-12 <Compat> & "v1"');
    expect(collection!.description).toMatch(/run report\. Environment: env-tst/);
    const [login, get] = collection!.item!;

    expect(login).toMatchObject({ name: '01 - Login', type: 'request', method: 'POST' });
    expect(login.request).toMatchObject({ url: 'https://api.test/orders?a=1&b=2', bodyType: 'raw' });
    expect(JSON.parse(login.request!.body!)).toEqual({ user: 'ana', note: '<b>&</b>' });
    // Os headers que o DevFlow põe sozinho ficam de fora; o de credencial veio mascarado.
    expect(login.request!.headers).toEqual([
      { key: 'X-Trace', value: 'abc', enabled: true },
      { key: 'Authorization', value: '•••', enabled: true },
    ]);
    expect(login.description).toBe('Abre a sessão.\n\nTests in the imported run:\n- ✓ criou (201)\n- ✗ tem id');
    expect(login.item).toEqual([
      expect.objectContaining({ type: 'example', name: '201 Created', example: expect.objectContaining({ code: 201, body: '{\n  "ok": true\n}' }) }),
    ]);

    expect(get).toMatchObject({ name: '02 - Get', method: 'GET', request: { url: 'https://api.test/orders/9', bodyType: 'none', body: '' } });
    expect(get.item![0].example).toMatchObject({ code: 404, status: 'Not Found', body: 'not found' });

    expect(warnings.join(' ')).toMatch(/1 request\(s\) have secret values hidden/);
    expect(warnings.join(' ')).toMatch(/Scripts are not in the report/);
  });

  it('vários flows viram subpastas; linhas de dados viram exemplos da mesma request; passo que não rodou vem só com o nome', () => {
    const html = report(
      [
        entry('a', 'Login', {}, { rowLabel: 'linha 1' }),
        entry('a2', 'Login', { httpStatus: 400, fullResponseBody: '{"erro":1}' }, { rowLabel: 'linha 2' }),
        entry('c', 'Pedido', null),
      ],
      { groupOf: e => (e.id === 'c' ? 'Cenário B' : 'Cenário A') }
    );
    const { collection, warnings } = parseRunReport(html);
    const [a, b] = collection!.item!;
    expect(a).toMatchObject({ name: 'Cenário A', type: 'folder' });
    expect(a.item!.map(i => i.name)).toEqual(['Login']);
    expect(a.item![0].item!.map(e => e.name)).toEqual(['201 Created · linha 1', '400 Bad Request · linha 2']);
    expect(b.item![0]).toMatchObject({ name: 'Pedido', method: 'POST', request: { url: '' } });
    expect(b.item![0].item).toBeUndefined();
    expect(warnings.join(' ')).toMatch(/1 step\(s\) did not run/);
  });

  it('corpo cortado no relatório: o aviso diz, e a marca de corte não entra na request', () => {
    const { collection, warnings } = parseRunReport(report([entry('a', 'Big', { sentBody: `{"x":"${'a'.repeat(12_000)}"}` })]));
    expect(collection!.item![0].request!.body).not.toMatch(/more characters/);
    expect(warnings.join(' ')).toMatch(/1 step\(s\) had a body or response cut short/);
  });

  it('outro HTML não é importado', () => {
    expect(isRunReport('<html><body><h1>Oi</h1></body></html>')).toBe(false);
    expect(parseRunReport('<html></html>')).toEqual({ collection: null, warnings: ['This HTML is not a DevFlow run report.'] });
  });

  const real = 'C:/Users/CarlosSilva/Downloads/RB-12.html';
  it.runIf(existsSync(real))('o RB-12.html de verdade', () => {
    const { collection, warnings } = parseRunReport(readFileSync(real, 'utf8'));
    const items = collection!.item!;
    expect(items).toHaveLength(23);
    expect(items.every(i => i.type === 'request' && i.request!.url.startsWith('https://') && i.item?.length === 1)).toBe(true);
    expect(items[0].request!.headers.some(h => h.key === 'User-Agent')).toBe(false);
    expect(items[22].request!.url).toContain('?departureBegin=2027-01-03T00:00:00.000&departureEnd=');
    for (const i of items) if (i.request!.body) JSON.parse(i.request!.body.replace(/"•••"/g, '""'));
    console.log(warnings.join('\n'));
  });
});
