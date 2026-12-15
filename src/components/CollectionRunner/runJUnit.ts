import type { JUnitRequest } from '@/lib/junitReport';
import { makeRunRedactor } from '@/lib/runRedaction';
import type { RunEntry } from './runCollectionRequest';
import { failureReason, hasFailureReason, requestFailed } from './runVerdict';

// ─────────────────────────────────────────────────────────────────────────
// As linhas do Runner no formato do JUnit — o mesmo veredito da tela:
// - a falha da request (não respondeu, script quebrou, status de erro sem
//   asserção) é um caso; asserção que falhou é o caso dela, e só ele —
//   antes as duas entravam e uma falha contava duas vezes;
// - passo pulado com teste falhando é falha, não <skipped> (o CI ficava
//   verde com a linha vermelha na tela);
// - o caso diz a linha da tabela e o flow, como a tela;
// - sem segredo: o arquivo vai pro CI e fica no artefato do pipeline. Passa
//   pela mesma limpeza do relatório HTML, do Export e do "Copy failure"
//   (antes o token da resposta e o ?api_key= da URL saíam inteiros).
// ─────────────────────────────────────────────────────────────────────────

export function junitRequestsOf(entries: RunEntry[], groupOf: (e: RunEntry) => string | undefined = () => undefined): JUnitRequest[] {
  const r = makeRunRedactor(entries);
  const tests = (e: RunEntry) =>
    (e.outcome?.tests ?? []).map(t => ({ ...t, name: r.text(t.name), message: r.text(t.message) }));
  return entries.map(e => {
    const base = { name: e.name, method: e.method, iteration: e.iteration, rowLabel: e.rowLabel === undefined ? undefined : r.text(e.rowLabel), group: groupOf(e) };
    if (!e.outcome) {
      return { ...base, durationMs: 0, tests: [], skipped: 'Not run — the run stopped before this step' };
    }
    if (e.outcome.skipped && !hasFailureReason(e)) {
      return {
        ...base,
        durationMs: 0,
        tests: tests(e),
        skipped:
          e.outcome.skipReason === 'setNextRequest'
            ? 'Skipped — a pm.execution.setNextRequest jumped over this step'
            : 'Skipped — pm.execution.skipRequest() in the Pre-request',
      };
    }
    return {
      ...base,
      durationMs: e.outcome.responseTime,
      tests: tests(e),
      failure: requestFailed(e.outcome) ? r.text(failureReason(e)) : undefined,
      httpStatus: e.outcome.httpStatus,
      resolvedUrl: e.outcome.resolvedUrl === undefined ? undefined : r.text(e.outcome.resolvedUrl),
    };
  });
}
