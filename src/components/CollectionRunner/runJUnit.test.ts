import { describe, expect, it } from 'vitest';
import { buildJUnitXml } from '@/lib/junitReport';
import { junitRequestsOf } from './runJUnit';
import type { RunEntry, RunItemOutcome } from './runCollectionRequest';

// As linhas do Runner no JUnit: mesma contagem da tela, passo pulado que
// falhou conta como falha, e o caso diz a linha da tabela e o flow.

const outcome = (o: Partial<RunItemOutcome> = {}): RunItemOutcome => ({
  itemId: 'a', status: 'success', httpStatus: 200, responseTime: 5, tests: [], envAfter: {}, logs: [], variablesSet: [], ...o,
});
const entry = (o: Partial<RunEntry> = {}, out: Partial<RunItemOutcome> = {}): RunEntry =>
  ({ id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success', outcome: outcome(out), ...o }) as RunEntry;
const counts = (entries: RunEntry[], groupOf?: (e: RunEntry) => string | undefined) =>
  buildJUnitXml({ suiteName: 's', requests: junitRequestsOf(entries, groupOf) }).match(/tests="\d+" failures="\d+" errors="0" skipped="\d+"/)?.[0];

describe('JUnit do Runner', () => {
  it('uma asserção que falha conta uma falha só', () => {
    expect(counts([entry({}, { tests: [{ name: 'tem id', passed: false, message: 'x' }] })])).toBe('tests="1" failures="1" errors="0" skipped="0"');
  });

  it('a request que não respondeu continua sendo o caso dela', () => {
    expect(counts([entry({}, { status: 'error', httpStatus: undefined, errorMessage: 'dns error' })])).toBe('tests="1" failures="1" errors="0" skipped="0"');
  });

  it('500 sem asserção é falha; 400 declarado pela asserção não é', () => {
    expect(counts([entry({}, { httpStatus: 500 })])).toBe('tests="1" failures="1" errors="0" skipped="0"');
    expect(counts([entry({}, { httpStatus: 400, tests: [{ name: 'bloqueia', passed: true, message: '' }] })])).toBe('tests="1" failures="0" errors="0" skipped="0"');
  });

  it('passo pulado com teste falhando é falha, não <skipped>', () => {
    const skipped = entry({}, {
      httpStatus: undefined, skipped: true, skipReason: 'skipRequest',
      tests: [{ name: 'tem crédito', passed: false, message: 'sem crédito', phase: 'pre-request' }],
    });
    expect(counts([skipped])).toBe('tests="1" failures="1" errors="0" skipped="0"');
    // Pulado sem falha continua <skipped>.
    expect(counts([entry({}, { httpStatus: undefined, skipped: true, skipReason: 'skipRequest' })])).toBe('tests="1" failures="0" errors="0" skipped="1"');
  });

  it('sem segredo: o token da resposta e o ?api_key= da URL não vão pro arquivo do CI', () => {
    const leaky = entry({}, {
      httpStatus: 401,
      envAfter: { token: 'SEGREDO123abc' },
      variablesSet: [{ key: 'token', value: 'SEGREDO123abc', phase: 'post-response' }],
      responseBodySnippet: '{"echo":"Bearer SEGREDO123abc"}',
      resolvedUrl: 'https://api/x?api_key=CHAVE999',
      // Do Pre-request: o 401 continua sendo a falha da request (com o body e
      // a URL no motivo), e a mensagem do teste também sai limpa.
      tests: [{ name: 'não vaza', passed: false, message: 'veio SEGREDO123abc', phase: 'pre-request' }],
    });
    const xml = buildJUnitXml({ suiteName: 's', requests: junitRequestsOf([leaky]) });
    expect(xml).not.toContain('SEGREDO123abc');
    expect(xml).not.toContain('CHAVE999');
    expect(xml).toContain('HTTP 401');
  });

  it('o caso traz a linha da tabela e o flow', () => {
    const xml = buildJUnitXml({
      suiteName: 's',
      requests: junitRequestsOf(
        [entry({ rowLabel: 'passport válido', rowIndex: 6 }), entry({ id: 'c-1', itemId: 'c', name: 'Login', iteration: 1 })],
        e => (e.itemId === 'c' ? 'Cenário 02' : 'Cenário 01')
      ),
    });
    expect(xml).toContain('classname="Cenário 01 / POST Order [passport válido]"');
    expect(xml).toContain('classname="Cenário 02 / POST Login"');
  });
});
