import { describe, expect, it } from 'vitest';
import { buildJUnitXml } from '@/lib/junitReport';
import { buildRunCompareHtml } from '@/lib/runCompareHtml';
import { buildRunHtmlReport } from '@/lib/runHtmlReport';
import { makeRunRedactor } from '@/lib/runRedaction';
import { buildRunReport } from '@/lib/runReport';
import { describeComparison } from '@/mcp/runComparison';
import type { RunEntry } from './runCollectionRequest';
import type { StoredRun } from './runHistory';
import { junitRequestsOf } from './runJUnit';
import { failureReason, hasFailureReason } from './runVerdict';

// Tudo que sai do Runner (relatórios, Copy failures, a comparação pro agente)
// não pode levar segredo. Aqui um valor secreto é posto em cada campo de um
// passo, cru e como ele fica dentro de uma URL e de um JSON, e procurado em
// cada saída. Um campo novo num relatório que esqueça a limpeza cai aqui.

const json = (text: string) => JSON.stringify(text).slice(1, -1);
const html = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const WRITTEN: Record<string, (s: string) => string> = { raw: s => s, url: encodeURIComponent, json };

/** Valores de mentira. O segundo muda de forma em URL, JSON e HTML. */
const SECRETS: Record<string, string> = { accessToken: 'tok_9f8e7d6c5b4a', password: 'p@ss"w\\d/1+x <y>&', apiKey: 'k3y-AAAA-bbbb-1234' };

const PLACES = {
  path: x => ({ resolvedUrl: `http://api/x/${x}/y` }),
  query: x => ({ resolvedUrl: `http://api/x?q=${x}&b=1` }),
  header: x => ({ sentHeaders: { 'X-Trace': `a ${x} b` } }),
  sentBody: x => ({ sentBody: `{"field":"${x}"}` }),
  response: x => ({ responseBodySnippet: `{"echo":"${x}"}` }),
  testName: x => ({ tests: [{ name: `has ${x}`, passed: false, message: 'no' }] }),
  testMessage: x => ({ tests: [{ name: 'has', passed: false, message: `expected ${x}` }] }),
  error: x => ({ status: 'error', errorMessage: `failed for ${x}` }),
  scriptError: x => ({ scriptError: `boom ${x}` }),
  log: x => ({ logs: [{ level: 'log', message: `log ${x}` }] }),
  rowLabel: () => ({}),
} satisfies Record<string, (x: string) => object>;

function entryWith(key: string, place: keyof typeof PLACES, text: string, extra: object = {}): RunEntry {
  return {
    id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success',
    ...(place === 'rowLabel' ? { rowIndex: 0, rowLabel: `case ${text}` } : {}),
    outcome: {
      itemId: 'a', status: 'success', httpStatus: 500, responseTime: 5, resolvedUrl: 'http://api/x', sentMethod: 'POST', sentHeaders: {}, sentBody: '',
      responseBodySnippet: '{}', responseHeaders: {}, tests: [], logs: [], variablesSet: [], envAfter: { [key]: SECRETS[key], base: 'http://api' },
      ...PLACES[place](text), ...extra,
    },
  } as unknown as RunEntry;
}

const stored = (entry: RunEntry) => ({ collectionId: 'c', collectionName: 'C', finishedAt: '2026-12-12T10:00:00Z', entries: [entry] }) as StoredRun;

function outputs(entry: RunEntry, other: RunEntry): Record<string, string> {
  const input = { collectionName: 'C', entries: [entry], isFailure: hasFailureReason, failureReason };
  return {
    json: JSON.stringify(buildRunReport(input)),
    html: buildRunHtmlReport(input),
    junit: buildJUnitXml({ suiteName: 'C', requests: junitRequestsOf([entry]) }),
    copyFailures: makeRunRedactor([entry]).text(failureReason(entry)),
    compareHtml: buildRunCompareHtml({ collectionName: 'C', a: { label: 'A', entries: [entry] }, b: { label: 'B', entries: [other] }, ignored: {} }),
    compareMcp: JSON.stringify(describeComparison(stored(entry), stored(other), false)),
  };
}

describe('segredo em tudo que sai do Runner', () => {
  for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[]) {
    it(`em ${place}`, () => {
      for (const [key, secret] of Object.entries(SECRETS)) {
        for (const [form, write] of Object.entries(WRITTEN)) {
          const text = write(secret);
          const out = outputs(entryWith(key, place, text), entryWith(key, place, text, { httpStatus: 200 }));
          // Como o valor pode aparecer depois de o relatório o escrever.
          const written = [secret, encodeURIComponent(secret), json(secret), json(json(secret))];
          const forms = [...written, ...written.map(html), ...written.map(json)];
          for (const [name, content] of Object.entries(out)) {
            expect(forms.some(f => content.includes(f)), `${name}: ${key}, ${form}`).toBe(false);
          }
        }
      }
    });
  }

  it('o que não é segredo continua nos relatórios', () => {
    const out = outputs(entryWith('accessToken', 'path', 'visible-42'), entryWith('accessToken', 'path', 'visible-42'));
    expect(out.json).toContain('visible-42');
    expect(out.html).toContain('visible-42');
    expect(out.copyFailures).toContain('visible-42');
  });

  it('cvv e pin, curtos demais pra trocar no texto, somem da lista de variáveis', () => {
    const entry = entryWith('accessToken', 'path', 'x', { variablesSet: [{ key: 'cvv', value: '737', phase: 'post-response' }, { key: 'count', value: '12', phase: 'post-response' }] });
    const report = outputs(entry, entry).json;
    expect(report).not.toContain('737');
    expect(report).toContain('"count"');
    expect(report).toContain('"12"');
  });
});
