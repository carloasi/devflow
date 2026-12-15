import { describe, expect, it } from 'vitest';
import { diffStrings, parseEqualityFailure } from '@/lib/testFailureDiff';
import { collectRunVariables } from './runVariables';
import { distinctFlows, flowGroupsOf } from './runGroups';
import { buildRunHtmlReport } from '@/lib/runHtmlReport';
import type { CollectionItem } from '@/app/types/CollectionItem';
import type { RunEntry, RunItemOutcome } from './runCollectionRequest';

const outcome = (o: Partial<RunItemOutcome>): RunItemOutcome => ({
  itemId: 'r', status: 'success', httpStatus: 200, responseTime: 10, tests: [], envAfter: {}, logs: [], variablesSet: [], ...o,
});
const entry = (name: string, o: Partial<RunItemOutcome> = {}, extra: Partial<RunEntry> = {}): RunEntry =>
  ({ id: name, itemId: name, iteration: 1, name, method: 'POST', state: 'success', outcome: outcome(o), ...extra }) as RunEntry;

describe('diferença nos testes que falham', () => {
  it('desmonta "expected X to equal Y" e separa o trecho diferente', () => {
    const f = parseEqualityFailure(
      'expected "Credit payment is not enabled for this organization." to equal "Credit payment is not enabled for this organization. Contact your manager."'
    )!;
    expect(f.actual).toBe('Credit payment is not enabled for this organization.');
    const d = diffStrings(f.actual, f.expected);
    expect(d.prefix).toBe('Credit payment is not enabled for this organization.');
    expect(d.actual).toBe('');
    expect(d.expected).toBe(' Contact your manager.');
    expect(diffStrings('Order.Invalid', 'Order.Incompatible')).toEqual({ prefix: 'Order.In', actual: 'valid', expected: 'compatible', suffix: '' });
  });

  it('números e objetos; mensagem que não é igualdade fica como está', () => {
    expect(parseEqualityFailure('expected 400 to equal 201')).toEqual({ actual: '400', expected: '201' });
    expect(parseEqualityFailure('expected {"a":1} to deeply equal {"a":2}')).toEqual({ actual: '{"a":1}', expected: '{"a":2}' });
    expect(parseEqualityFailure('expected -1 to be above -1')).toBeNull();
  });
});

describe('variáveis do run', () => {
  it('quem gravou, quem usou, segredo mascarado e o que vem do environment', () => {
    const vars = collectRunVariables([
      entry('01 - Token', { variablesSet: [{ key: 'bearerToken', value: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefgh', phase: 'post-response' }] }),
      entry('06 - Checkout', { usedVariables: ['bearerToken'], variablesSet: [{ key: 'recordLocator', value: 'RT7T3B', phase: 'post-response' }] }),
      entry('17 - Payments', { usedVariables: ['bearerToken', 'creditRecordLocator'] }),
    ]);
    expect(vars[0]).toMatchObject({ key: 'creditRecordLocator', setBy: null, usedBy: ['17 - Payments'] });
    expect(vars.find(v => v.key === 'bearerToken')).toMatchObject({ setBy: '01 - Token', value: '•••' });
    expect(vars.find(v => v.key === 'recordLocator')).toMatchObject({ setBy: '06 - Checkout', value: 'RT7T3B' });
  });
});

describe('flows dentro da pasta', () => {
  it('cada subpasta do primeiro nível é um flow; request solta na raiz fica de fora', () => {
    const folder = {
      id: 'us', name: 'US', type: 'folder',
      item: [
        { id: 'f1', name: 'Cenário 01', type: 'folder', item: [{ id: 'a', type: 'request' }, { id: 'sub', type: 'folder', item: [{ id: 'b', type: 'request' }] }] },
        { id: 'f2', name: 'Cenário 02', type: 'folder', item: [{ id: 'c', type: 'request' }] },
        { id: 'solta', type: 'request' },
      ],
    } as unknown as CollectionItem;
    const groups = flowGroupsOf(folder);
    expect(groups.get('b')).toEqual({ id: 'f1', name: 'Cenário 01' });
    expect(groups.get('c')?.name).toBe('Cenário 02');
    expect(groups.has('solta')).toBe(false);
    expect(distinctFlows(groups)).toBe(2);
  });
});

describe('relatório de evidência em HTML', () => {
  it('traz passos, testes e placar — e nenhum segredo', () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.segredoAssinatura';
    const html = buildRunHtmlReport({
      collectionName: 'Flow 05 <Cenário 04>',
      environmentName: '5by5',
      entries: [
        entry('01 - Token', {
          envAfter: { bearerToken: token },
          variablesSet: [{ key: 'bearerToken', value: token, phase: 'post-response' }],
          fullResponseBody: JSON.stringify({ data: { token } }),
          sentHeaders: { 'Ocp-Apim-Subscription-Key': 'chave-literal-123', Accept: 'application/json' },
          resolvedUrl: 'http://x/api/v1/token',
        }),
        entry('17 - Payments', {
          httpStatus: 400,
          tests: [{ name: 'Mensagem', passed: false, message: 'expected "a" to equal "b"' }],
          sentHeaders: { Authorization: 'Bearer ' + token },
          fullResponseBody: '{"notifications":[{"code":"Navitaire.Request.Failed"}]}',
        }),
      ],
      isFailure: e => e.name.startsWith('17'),
      failureReason: () => 'HTTP 400',
    });
    expect(html).toContain('Flow 05 &lt;Cenário 04&gt;');
    expect(html).toContain('Navitaire.Request.Failed');
    expect(html).toContain('✗ Mensagem');
    expect(html).toContain('Ocp-Apim-Subscription-Key: •••');
    expect(html).not.toContain('segredoAssinatura');
    expect(html).not.toContain('chave-literal-123');
  });
});
