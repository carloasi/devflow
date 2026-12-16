// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { buildRunHtmlReport } from './runHtmlReport';
import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';

// Relatório de evidência impresso em PDF: os blocos Request/Response dos
// passos que PASSARAM vêm fechados, e um <details> fechado não imprime o
// conteúdo nem com CSS. O relatório os abre na hora de imprimir.

const passed: RunEntry = {
  id: 'a-1', itemId: 'a', iteration: 1, name: 'Order', method: 'POST', state: 'success',
  outcome: {
    itemId: 'a', status: 'success', httpStatus: 200, responseTime: 10, tests: [], envAfter: {}, logs: [], variablesSet: [],
    resolvedUrl: 'https://api.test/orders', sentMethod: 'POST', sentBody: '{"id":1}', fullResponseBody: '{"ok":true}',
  },
};

function render(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const listeners: Record<string, () => void> = {};
  const fakeWindow = { addEventListener: (name: string, fn: () => void) => { listeners[name] = fn; } };
  for (const script of doc.querySelectorAll('script')) {
    new Function('window', 'document', script.textContent ?? '')(fakeWindow, doc);
  }
  return { doc, listeners };
}

describe('relatório HTML impresso', () => {
  it('abre a Request e a Response de todo passo ao imprimir, e fecha de novo depois', () => {
    const html = buildRunHtmlReport({
      collectionName: 'Flow', entries: [passed], isFailure: () => false, failureReason: () => '',
    });
    const { doc, listeners } = render(html);
    const details = [...doc.querySelectorAll('details')];
    expect(details.length).toBe(2);
    expect(details.every(d => !d.open)).toBe(true);
    expect(listeners.beforeprint).toBeTypeOf('function');
    listeners.beforeprint();
    expect(details.every(d => d.open)).toBe(true);
    listeners.afterprint();
    expect(details.every(d => !d.open)).toBe(true);
  });

  it('o nome do passo traz o flow, quando o run tem vários', () => {
    const html = buildRunHtmlReport({
      collectionName: 'US', entries: [passed], isFailure: () => false, failureReason: () => '',
      groupOf: () => 'Cenário 02',
    });
    expect(new DOMParser().parseFromString(html, 'text/html').querySelector('.step .name')!.textContent).toBe('Cenário 02 / Order');
  });
});

describe('relatório HTML: passo pulado com motivo de falha', () => {
  it('não rotula "skipped" um passo que o isFailure diz que falhou', () => {
    const skippedButFailed: RunEntry = {
      ...passed,
      outcome: { ...passed.outcome!, skipped: true, skipReason: 'skipRequest' },
    };
    const html = buildRunHtmlReport({
      collectionName: 'Flow', entries: [skippedButFailed], isFailure: () => true, failureReason: () => 'Pre-request script threw',
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('.step')!.className).toContain('bad');
    expect(doc.querySelector('.st')!.textContent).not.toBe('skipped');
  });

  it('rotula "skipped" um passo pulado sem motivo de falha', () => {
    const skipped: RunEntry = { ...passed, outcome: { ...passed.outcome!, skipped: true } };
    const html = buildRunHtmlReport({
      collectionName: 'Flow', entries: [skipped], isFailure: () => false, failureReason: () => '',
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('.st')!.textContent).toBe('skipped');
  });
});

describe('relatório HTML: corpos como foram enviados e recebidos', () => {
  it('número grande e decimal saem exatos no payload e na resposta', () => {
    const entry: RunEntry = {
      ...passed,
      outcome: { ...passed.outcome!, sentBody: '{"pnr":12345678901234567891}', fullResponseBody: '{"bookingId":98765432109876543210,"total":99.90}' },
    };
    const html = buildRunHtmlReport({ collectionName: 'Flow', entries: [entry], isFailure: () => false, failureReason: () => '' });
    const text = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
    // Antes: 12345678901234567000, 98765432109876540000 e 99.9.
    expect(text).toContain('"pnr": 12345678901234567891');
    expect(text).toContain('"bookingId": 98765432109876543210');
    expect(text).toContain('"total": 99.90');
  });
});
