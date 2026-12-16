import { describe, expect, it } from 'vitest';
import { buildRunCompareHtml } from './runCompareHtml';
import type { RunEntry, RunItemOutcome } from '@/components/CollectionRunner/runCollectionRequest';

const step = (id: string, body: unknown, outcome: Partial<RunItemOutcome> = {}): RunEntry => {
  const text = JSON.stringify(body);
  return {
    id: `${id}-1`, itemId: id, iteration: 1, name: id, method: 'POST', state: 'success',
    outcome: {
      itemId: id, status: 'success', httpStatus: 200, responseTime: 10, tests: [], envAfter: {}, logs: [], variablesSet: [],
      fullResponseBody: text, responseSize: new TextEncoder().encode(text).length, ...outcome,
    },
  };
};
const html = (a: RunEntry[], b: RunEntry[], ignored: Record<string, string[]> = {}) =>
  buildRunCompareHtml({ collectionName: 'Flow', a: { label: 'DEV', entries: a }, b: { label: 'QA', entries: b }, ignored });

describe('relatório HTML da comparação', () => {
  it('traz o resumo, o status dos dois lados e os campos que diferem', () => {
    const out = html(
      [step('order', { total: 10 }), step('pay', {})],
      [step('order', { total: 12 }, { httpStatus: 201 }), { id: 'pay-1', itemId: 'pay', iteration: 1, name: 'pay', state: 'pending' }],
    );
    expect(out).toContain('DEV → QA');
    expect(out).toContain('200 → 201');
    expect(out).toMatch(/<th>total<\/th><td>10<\/td><td>12<\/td>/);
    expect(out).toContain('only in DEV');
    expect(out).toContain('200 → not run');
  });

  it('nenhum segredo sai no arquivo, nem no que foi enviado', () => {
    const side = (secret: string) =>
      step('x', { password: `p-${secret}`, note: `uses ${secret}`, n: secret.length }, {
        envAfter: { apiKey: secret }, resolvedUrl: `https://api/x?api_key=${secret}`, sentMethod: 'POST', sentBody: `{"clientSecret":"${secret}"}`,
        tests: [{ name: 't', passed: secret.endsWith('1'), message: `got ${secret}` }],
      });
    const out = html([side('segredo-de-dev-1')], [side('segredo-do-ambiente-qa-2')]);
    expect(out).not.toContain('segredo-d');
    expect(out).toMatch(/<th>n<\/th>/);
  });

  it('falha nos dois aparece dita, com o erro de cada lado', () => {
    const bad = (errorMessage: string) => step('x', {}, { status: 'error', httpStatus: undefined, errorMessage });
    const out = html([bad('timeout 1')], [bad('timeout 2')]);
    expect(out).toContain('failed in both');
    expect(out).toContain('DEV: timeout 1');
  });

  it('o que a API devolve não vira HTML', () => {
    const out = html([step('<b>x</b>', { v: '<script>alert(1)</script>' })], [step('<b>x</b>', { v: '<img src=x onerror=alert(1)>' })]);
    expect(out).not.toContain('<script>alert');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<b>x</b>');
  });

  it('campo ignorado não conta, mas aparece dito', () => {
    const out = html([step('x', { at: 'a' })], [step('x', { at: 'b' })], { x: ['at'] });
    expect(out).toContain('1 difference ignored by the user');
    expect(out).toContain('class="step equal"');
  });

  it('passo pulado com teste falhando não aparece como "skipped" no status', () => {
    const skippedButFailed = step('x', {}, { skipped: true, tests: [{ name: 't', passed: false, message: 'oops' }] });
    const out = html([skippedButFailed], [step('x', {})]);
    expect(out).not.toContain('>skipped<');
    expect(out).toContain('200 → 200');
  });
});
