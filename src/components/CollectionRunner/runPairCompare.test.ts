import { describe, expect, it } from 'vitest';
import { compareRuns, displayBody, isMixedRun } from './runPairCompare';
import { compareStep, indexRun } from './runCompare';
import type { RunEntry, RunItemOutcome } from './runCollectionRequest';

type Extra = Partial<RunItemOutcome> & { body?: unknown };

function step(id: string, { body, ...outcome }: Extra = {}, entry: Partial<RunEntry> = {}): RunEntry {
  const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    id: `${id}-1`, itemId: id, iteration: 1, name: id, method: 'POST', state: outcome.status ?? 'success',
    outcome: {
      itemId: id, status: 'success', httpStatus: 200, responseTime: 100, tests: [], envAfter: {}, logs: [], variablesSet: [],
      ...(text !== undefined ? { fullResponseBody: text, responseSize: new TextEncoder().encode(text).length } : {}),
      ...outcome,
    },
    ...entry,
  };
}
const pending = (id: string): RunEntry => ({ id: `${id}-1`, itemId: id, iteration: 1, name: id, state: 'pending' });
// B foi enviado 5 minutos depois de A.
const A_AT = { startedAt: '2026-12-11T10:00:00Z' };
const B_AT = { startedAt: '2026-12-11T10:05:00Z' };
const one = (a: Extra, b: Extra) => compareRuns([step('x', a, A_AT)], [step('x', b, B_AT)]).steps[0];
const noise = (a: Extra, b: Extra) => one(a, b).body.noise.map(d => [d.path, d.noise]);

describe('compareRuns: casar os passos', () => {
  it('igual, diferente e o que só rodou num dos lados', () => {
    const { steps, summary } = compareRuns(
      [step('login'), step('order', { httpStatus: 201 }), step('pay'), pending('cancel'), pending('end')],
      [step('login'), step('order', { httpStatus: 400 }), pending('pay'), step('cancel'), pending('end')],
    );
    expect(steps.map(s => [s.name, s.result])).toEqual([
      ['login', 'equal'], ['order', 'different'], ['pay', 'onlyA'], ['cancel', 'onlyB'], ['end', 'notRun'],
    ]);
    expect(summary).toEqual({ total: 5, equal: 1, different: 1, partial: 0, failedBoth: 0, onlyA: 1, onlyB: 1, notRun: 1 });
  });

  it('pulado não é "rodou": pulado num só aparece como só no outro; nos dois, não rodou', () => {
    const skipped = { skipped: true, httpStatus: undefined };
    expect(one(skipped, {}).result).toBe('onlyB');
    expect(one(skipped, skipped).result).toBe('notRun');
  });

  it('passo que um dos runs não tem fica no lugar dele', () => {
    const { steps } = compareRuns([step('a'), step('b'), step('c')], [step('a'), step('c')]);
    expect(steps.map(s => s.name)).toEqual(['a', 'b', 'c']);
  });

  it('tabela de dados: casa pela linha do arquivo, não pela iteração', () => {
    const row = (rowIndex: number, iteration: number, httpStatus: number) =>
      step('a', { httpStatus }, { id: `a-${iteration}`, rowIndex, iteration });
    const { steps } = compareRuns([row(0, 1, 200), row(6, 2, 400)], [row(6, 1, 400)]);
    expect(steps.map(s => [s.key, s.result])).toEqual([['a#row0', 'onlyA'], ['a#row6', 'failedBoth']]);
  });
});

describe('compareRuns: o que difere em cada passo', () => {
  it('testes: o que passou num e falhou no outro, com a mensagem', () => {
    const s = one(
      { tests: [{ name: 'has id', passed: true, message: '' }, { name: 'Order 123 ok', passed: true, message: '' }] },
      { tests: [{ name: 'has id', passed: false, message: 'expected 1' }, { name: 'Order 987 ok', passed: true, message: '' }] },
    );
    expect(s.tests).toEqual([{ name: 'has id', a: 'passed', b: 'failed', message: 'expected 1' }]);
    expect(s.result).toBe('different');
  });

  it('corpo: campo com outro valor, nulo e ausente contam como diferença', () => {
    const s = one({ body: { status: 'OK', total: 10, tax: 1 } }, { body: { status: 'PENDING', total: null } });
    expect(s.body.diffs.map(d => [d.path, d.kind, d.a, d.b])).toEqual([
      ['status', 'changed', 'OK', 'PENDING'], ['total', 'type', '10', 'null'], ['tax', 'onlyA', '1', undefined],
    ]);
  });

  it('o que muda a cada run não conta: uuid, data com hora, id gravado pelo script, endereço', () => {
    const a = { orderId: 'ORD-111', base: 'https://dev.api.com' };
    const b = { orderId: 'ORD-222', base: 'https://qa.api.com/' };
    const s = one(
      { envAfter: a, body: { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', at: '2026-12-11T10:00:01Z', code: 'ORD-111', link: 'https://dev.api.com/x' } },
      { envAfter: b, body: { id: '9b2504e0-4f89-41d3-9a0c-0305e82c3302', at: '2026-12-11T10:05:09Z', code: 'ORD-222', link: 'https://qa.api.com/x' } },
    );
    expect(s.body.noise.map(d => [d.path, d.noise])).toEqual([['id', 'id'], ['at', 'date'], ['code', 'variable'], ['link', 'address']]);
    expect(s.result).toBe('equal');
  });

  it('mas um id que sumiu, uma data de negócio e um status gravado em variável contam', () => {
    const s = one(
      { envAfter: { status: 'CONFIRMED' }, body: { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', departure: '2026-03-01', due: '2026-03-01T00:00:00', status: 'CONFIRMED' } },
      { envAfter: { status: 'CANCELLED' }, body: { id: null, departure: '2026-03-02', due: '2026-03-02T00:00:00', status: 'CANCELLED' } },
    );
    expect(s.body.noise).toEqual([]);
    expect(s.body.diffs.map(d => d.path)).toEqual(['id', 'departure', 'due', 'status']);
  });

  it('data e hora: só não conta quando acompanha a distância entre os runs', () => {
    // Criado e vencendo na hora do run (com a folga do relógio), em texto e em número.
    expect(noise(
      { body: { createdAt: '2026-12-11T10:00:01.1234567Z', expiresAt: '2026-12-11T07:30:00-03:00', iat: 1797069600, at: 1797069600000 } },
      { body: { createdAt: '2026-12-11T10:05:20Z', expiresAt: '2026-12-11T07:35:00-03:00', iat: 1797069900, at: 1797069900000 } },
    )).toEqual([['createdAt', 'date'], ['expiresAt', 'date'], ['iat', 'date'], ['at', 'date']]);
    // Outro voo: horário diferente é diferença, mesmo no mesmo dia.
    const s = one(
      { body: { departure: '2026-12-20T08:15:00', arrival: '2026-12-20T10:00:00' } },
      { body: { departure: '2026-12-25T19:40:00', arrival: '2026-12-20T10:45:00' } },
    );
    expect(s.body.diffs.map(d => d.path)).toEqual(['departure', 'arrival']);
    expect(s.result).toBe('different');
    // Um id numérico não é horário, mesmo com a distância certa.
    expect(noise({ body: { orderCode: 1797069600000 } }, { body: { orderCode: 1797069900000 } })).toEqual([]);
  });

  it('data criada num passo anterior, com os runs em ritmos diferentes', () => {
    const at = (time: string) => ({ startedAt: `2026-12-11T${time}Z` });
    const { steps } = compareRuns(
      [step('order', {}, at('10:00:00')), step('get', { body: { createdAt: '2026-12-11T10:00:01Z' } }, at('10:00:10'))],
      [step('order', {}, at('11:00:00')), step('get', { body: { createdAt: '2026-12-11T11:00:01Z' } }, at('11:09:00'))],
    );
    expect(steps[1].result).toBe('equal');
  });

  it('variável com nome de id é pela palavra: "paid" e "flightNumber" contam como diferença', () => {
    const run = (key: string, value: string) => ({ envAfter: { [key]: value }, body: { v: value } });
    for (const key of ['orderId', 'order_id', 'orderID', 'recordLocator', 'pnr', 'quoteNumber', 'paymentRef']) {
      expect(noise(run(key, 'AAAA11'), run(key, 'BBBB22')), key).toEqual([['v', 'variable']]);
    }
    for (const key of ['paid', 'isValid', 'flightNumber', 'preference', 'href']) {
      expect(one(run(key, 'AD4050'), run(key, 'AD4060')).result, key).toBe('different');
    }
  });

  it('campo que fala SOBRE a autorização não é segredo; credencial nele continua escondida', () => {
    const s = one({ body: { authorizationStatus: 'APPROVED' } }, { body: { authorizationStatus: 'DENIED' } });
    expect(s.body.diffs).toMatchObject([{ a: 'APPROVED', b: 'DENIED' }]);
    expect(noise({ body: { authorizationType: 'Zx81kQ0pLm22' } }, { body: { authorizationType: 'Qw77aB3cDe44' } })).toEqual([['authorizationType', 'secret']]);
  });

  it('falhar nos dois não é "igual"; erros diferentes são diferença', () => {
    const noReply = (errorMessage: string) => ({ status: 'error' as const, httpStatus: undefined, errorMessage });
    const dns = one(noReply('timeout after 30000 ms'), noReply('dns error'));
    expect([dns.result, dns.error]).toEqual(['different', { a: 'timeout after 30000 ms', b: 'dns error', differs: true }]);
    // O mesmo erro, com o endereço de cada environment.
    expect(one(noReply('timeout: https://dev.api.com/orders/1'), noReply('timeout: https://qa.api.com/orders/22')).result).toBe('failedBoth');
    expect(one({ scriptError: 'x is not defined' }, { scriptError: 'y is not defined' }).result).toBe('different');
    expect(one({ httpStatus: 500 }, { httpStatus: 500 }).result).toBe('failedBoth');
    // 400 esperado pelo teste (caso negativo): passou nos dois.
    const expected = { httpStatus: 400, tests: [{ name: 'is 400', passed: true, message: '' }] };
    expect(one(expected, expected).result).toBe('equal');
  });

  it('a mensagem de erro sai sem segredo', () => {
    const s = one({ envAfter: { apiKey: 'segredo-do-dev-123' }, status: 'error', errorMessage: 'bad key segredo-do-dev-123' }, {});
    expect(s.error!.a).not.toContain('segredo-do-dev-123');
  });

  it('resposta guardada pela metade nunca é "igual"', () => {
    const cut = { fullResponseBody: '{"a":1,"b":', responseSize: 900_000 };
    expect(one(cut, cut).result).toBe('partial');
    const gone = { fullResponseBody: undefined, responseSize: 500 };
    expect(one(gone, gone).result).toBe('partial');
  });

  it('resposta binária igual nos dois lados não é "parcial" (o resumo é curto, o byte count é o do arquivo)', () => {
    const pdf = { fullResponseBody: '[binary — application/pdf, 34 KB]', responseSize: 34_816, binaryBody: { contentType: 'application/pdf', bytes: 34_816 } };
    expect(one(pdf, pdf).result).toBe('equal');
  });

  it('corpo que não é JSON vira diff de texto', () => {
    const s = one({ body: '<a>1</a>' }, { body: '<a>2</a>' });
    expect([s.body.kind, s.body.textDiffers, s.result]).toEqual(['text', true, 'different']);
  });

  it('passo de token: o aviso do app não é corpo de resposta', () => {
    const token = (text: string) => ({ httpStatus: undefined, responseBodySnippet: text });
    expect(one(token('valid for 50 more minute(s).'), token('valid for 12 more minute(s).')).result).toBe('equal');
  });
});

describe('compareRuns: segredos', () => {
  const secretA = 'segredo-do-dev-123';
  const secretB = 'segredo-do-qa-456';

  it('nenhum valor secreto sai na comparação, nem no texto do lado a lado', () => {
    const side = (secret: string, extra: object) => ({
      envAfter: { apiKey: secret },
      body: { password: `p-${secret}`, nested: { clientSecret: `c-${secret}` }, note: `uses ${secret}`, ...extra },
      tests: [{ name: 't', passed: secret === secretA, message: `got ${secret}` }],
    });
    const result = compareRuns(
      [step('x', side(secretA, { only: { token: `t-${secretA}` } }))],
      [step('x', side(secretB, {}))],
    );
    const s = result.steps[0];
    const shown = JSON.stringify([s.body, s.tests, displayBody(s.a, result.redactA), displayBody(s.b, result.redactB)]);
    expect(shown).not.toContain(secretA);
    expect(shown).not.toContain(secretB);
    // Segredo diferente é esperado entre dois environments; o campo a mais, não.
    expect(s.body.noise.every(d => d.noise === 'secret')).toBe(true);
    expect(s.body.diffs.map(d => d.path)).toEqual(['only']);
  });

  it('XML: o valor do elemento secreto também', () => {
    const r = compareRuns([step('x', { body: `<r><Password>${secretA}</Password><b>1</b></r>` })], [step('x', { body: `<r><Password>${secretB}</Password><b>1</b></r>` })]);
    expect(displayBody(r.steps[0].a, r.redactA)).not.toContain(secretA);
    expect(r.steps[0].result).toBe('equal');
  });

  it('"authorizationStatus" com dígito (um código de status real) não é escondido como segredo', () => {
    const r = compareRuns([step('x', { body: { authorizationStatus: 'DECLINED_51' } })], [step('x', { body: { authorizationStatus: 'APPROVED' } })]);
    expect(r.steps[0].body.diffs[0]).toMatchObject({ a: expect.stringContaining('DECLINED_51'), b: expect.stringContaining('APPROVED') });
  });
});

describe('compareRuns: campos ignorados', () => {
  const list = (at: string, n: number) => ({ items: [{ code: 'A', at }, { code: 'B', at, deep: { n } }], note: at });
  const run = (ignored: Record<string, string[]>) =>
    compareRuns([step('x', { body: list('p', 1) })], [step('x', { body: list('q', 2) })], ignored).steps[0];

  it('vale pro campo em todos os itens da lista e sai do resultado', () => {
    const s = run({ x: ['items[*].at', 'note'] });
    expect(s.body.ignored.map(d => d.path)).toEqual(['items[code=A].at', 'items[code=B].at', 'note']);
    expect(s.body.diffs.map(d => [d.path, d.ignoreKey])).toEqual([['items[code=B].deep.n', 'items[*].deep.n']]);
    expect(run({ x: ['items[*].at', 'note', 'items[*].deep'] }).result).toBe('equal');
  });

  it('só na request em que foi marcado, e não em campo com nome parecido', () => {
    expect(run({ outra: ['note'] }).body.ignored).toEqual([]);
    expect(run({ x: ['not'] }).body.ignored).toEqual([]);
  });

  it('ignorar um item a mais da lista não esconde o que muda dentro dos outros', () => {
    const s = compareRuns(
      [step('x', { body: [{ code: 'A', v: 1 }] })],
      [step('x', { body: [{ code: 'A', v: 2 }, { code: 'B', v: 1 }] })],
      { x: ['[*]'] },
    ).steps[0];
    expect(s.body.ignored.map(d => d.path)).toEqual(['[code=B]']);
    expect(s.body.diffs.map(d => d.path)).toEqual(['[code=A].v']);
  });
});

describe('compareRuns: headers da resposta', () => {
  const h = (responseHeaders?: Record<string, string>) => ({ responseHeaders });

  it('conta os que importam, e não os que mudam a cada envio', () => {
    const s = one(
      h({ 'content-type': 'application/json; charset=UTF-8', 'cache-control': 'no-store', date: 'a', 'x-request-id': '1' }),
      h({ 'content-type': 'application/json;charset=utf-8', date: 'b', 'x-request-id': '2' }),
    );
    expect(s.headers!.diffs.map(d => [d.path, d.kind])).toEqual([['cache-control', 'onlyA']]);
    expect(s.result).toBe('different');
  });

  it('dá pra ignorar um header; run antigo, sem headers, não é comparado', () => {
    const a = step('x', h({ 'cache-control': 'no-store' }));
    const b = step('x', h({ 'cache-control': 'public' }));
    expect(compareRuns([a], [b], { x: ['header:cache-control'] }).steps[0].result).toBe('equal');
    expect(one(h(undefined), h({ 'cache-control': 'public' }))).toMatchObject({ headers: undefined, result: 'equal' });
  });

  it('location: o endereço do environment e o id criado no run não contam; outro caminho conta', () => {
    const side = (host: string, orderId: string, path: string) => ({
      envAfter: { base: `https://${host}.api.com`, orderId }, ...h({ location: `https://${host}.api.com/${path}/${orderId}` }),
    });
    expect(one(side('dev', 'ORD-1', 'orders'), side('qa', 'ORD-2', 'orders')).headers!.noise[0].noise).toBe('address');
    expect(one(side('dev', 'ORD-1', 'orders'), side('qa', 'ORD-2', 'carts')).headers!.diffs).toHaveLength(1);
  });
});

describe('compareRuns: o que foi enviado', () => {
  const side = (host: string, sentBody: object) => ({
    envAfter: { base: `https://${host}.api.com` }, resolvedUrl: `https://${host}.api.com/orders`, sentMethod: 'POST', sentBody: JSON.stringify(sentBody),
  });

  it('mostra a diferença do envio sem mudar o resultado do passo, e sem oferecer ignorar', () => {
    const s = one(side('dev', { currency: 'BRL', password: 'senha-dev-1' }), side('qa', { currency: 'USD', password: 'senha-qa-2' }));
    expect(s.result).toBe('equal');
    expect(s.sent!.url?.noise).toBe('address');
    expect(s.sent!.body.diffs).toMatchObject([{ path: 'currency', a: 'BRL', b: 'USD', ignoreKey: undefined }]);
    expect(JSON.stringify(s.sent)).not.toMatch(/senha-/);
  });

  it('corpo enviado cortado em 10 mil caracteres: comparação incompleta', () => {
    const long = { ...side('dev', {}), sentBody: 'x'.repeat(10_000) };
    expect(one(long, long).sent!.body.partial).toBe(true);
  });

  it('passo de token não tem envio guardado', () => {
    expect(one({ httpStatus: undefined }, { httpStatus: undefined }).sent).toBeUndefined();
  });
});

describe('environment de cada passo', () => {
  it('outro environment não é regressão', () => {
    const before = indexRun([step('x', {}, { environmentId: 'dev' })]);
    const failing = (environmentId: string) => step('x', { httpStatus: 500 }, { environmentId });
    expect(compareStep(before, failing('dev'))?.verdict).toBe('regression');
    expect(compareStep(before, failing('qa'))).toBeNull();
  });

  it('isMixedRun: passos de dois environments; run antigo, sem o campo, não é misturado', () => {
    expect(isMixedRun([step('a', {}, { environmentId: 'dev' }), step('b', {}, { environmentId: 'qa' })])).toBe(true);
    expect(isMixedRun([step('a', {}, { environmentId: 'dev' }), pending('b')])).toBe(false);
    expect(isMixedRun([step('a'), step('b')])).toBe(false);
  });
});

describe('compareRuns: tempo do passo de token', () => {
  const token = (ms: number, env: string, extra: Partial<RunItemOutcome> = {}) =>
    ({ id: 't-1', itemId: 't', iteration: 1, name: 'Token', state: 'success', environmentId: env,
      outcome: { itemId: 't', status: 'success', responseTime: ms, tests: [], envAfter: {}, logs: [], variablesSet: [], ...extra } }) as RunEntry;
  it('reaproveitado num lado e login no outro não é "mais lento"; passo comum continua', () => {
    expect(compareRuns([token(2, 'dev', { tokenStep: true })], [token(5200, 'qa', { tokenStep: true })]).steps[0].time).toBeUndefined();
    // Run antigo, sem a marca: o texto do passo diz.
    expect(compareRuns([token(2, 'dev', { responseBodySnippet: 'Reused the token already in {{token}}' })], [token(5200, 'qa', { responseBodySnippet: 'New token stored in {{token}}' })]).steps[0].time).toBeUndefined();
    expect(compareRuns([token(2, 'dev')], [token(5200, 'qa')]).steps[0].time?.direction).toBe('slower');
  });
});
