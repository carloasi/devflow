import { compareRuns, stepRan, type BodyDiff, type StepComparison } from '@/components/CollectionRunner/runPairCompare';
import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import { loadIgnoredFields } from '@/components/CollectionRunner/runnerOptions';
import type { StoredRun } from '@/components/CollectionRunner/runHistory';

// ─────────────────────────────────────────────────────────────────────────
// A comparação entre dois environments pro agente: a mesma da aba Compare do
// Runner (mesmas regras, mesmos campos ignorados), só com o que difere. Os
// passos iguais vão na contagem: o corpo deles não ajuda e enche o contexto.
//
// Os valores já vêm do runPairCompare sem segredo. O dado pessoal sai depois,
// no personalData: ele reconhece o campo pelo "path" ao lado de first/second.
// ─────────────────────────────────────────────────────────────────────────

const VALUE_MAX = 300;

const cut = (text: string | undefined) =>
  text !== undefined && text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX)}… (${text.length} characters)` : text;

function fieldsOf(diffs: BodyDiff[], max: number) {
  return {
    list: diffs.slice(0, max).map(d => ({
      path: d.path,
      // Ausente num lado: diz isso, em vez de deixar a chave de fora.
      first: d.a === undefined ? '(not there)' : cut(d.a),
      second: d.b === undefined ? '(not there)' : cut(d.b),
      ...(d.kind === 'type' ? { differentType: true } : {}),
    })),
    more: Math.max(0, diffs.length - max),
  };
}

// stepRan já é false pra "pulado pelo script" (ver runPairCompare.ts) — checar
// skipped antes, senão os dois viravam "did not run" pro agente, igual um que
// nem chegou a rodar (mesma distinção que RunComparePanel.tsx já faz).
const statusOf = (e: RunEntry | undefined) =>
  e?.outcome?.skipped ? 'skipped by the script' : stepRan(e) ? e.outcome.httpStatus ?? e.outcome.status : 'did not run';

function describeStep(s: StepComparison, maxFields: number) {
  const body = fieldsOf(s.body.diffs, maxFields);
  const headers = s.headers?.diffs.length ? fieldsOf(s.headers.diffs, maxFields).list : undefined;
  const sentDiffs = s.sent ? [s.sent.method, s.sent.url, ...s.sent.body.diffs].filter((d): d is BodyDiff => !!d && !d.noise) : [];
  const sent = fieldsOf(sentDiffs, Math.min(10, maxFields));
  return {
    request: s.name,
    ...(s.rowLabel ? { dataRow: s.rowLabel } : s.iteration > 1 ? { iteration: s.iteration } : {}),
    result: s.result === 'onlyA' ? 'only in first' : s.result === 'onlyB' ? 'only in second' : s.result === 'partial' ? 'partly compared' : s.result === 'failedBoth' ? 'failed in both, in the same way' : 'different',
    status: { first: statusOf(s.a), second: statusOf(s.b) },
    ...(s.error ? { error: { first: cut(s.error.a) ?? null, second: cut(s.error.b) ?? null } } : {}),
    ...(s.tests.length
      ? {
          tests: s.tests.slice(0, maxFields).map(t => ({
            name: t.name,
            first: t.a ?? 'did not run',
            second: t.b ?? 'did not run',
            ...(t.message ? { message: cut(t.message) } : {}),
          })),
        }
      : {}),
    ...(body.list.length ? { body: body.list } : {}),
    ...(body.more ? { moreBodyDifferences: body.more } : {}),
    ...(s.body.textDiffers ? { bodyNote: 'The bodies are not JSON on both sides and differ as text. Read them with get_last_run (second run) or in DevFlow.' } : {}),
    ...(s.body.partial ? { partialNote: 'Only part of a response was kept: there may be other differences.' } : {}),
    ...(headers ? { responseHeaders: headers } : {}),
    ...(sent.list.length ? { sentDifferences: sent.list } : {}),
    ...(s.time ? { responseTimeMs: { first: s.a!.outcome!.responseTime, second: s.b!.outcome!.responseTime } } : {}),
  };
}

/** first = o run de referência, second = o que rodou depois, no outro environment. */
export function describeComparison(first: StoredRun, second: StoredRun, lean = false) {
  const { steps, summary } = compareRuns(first.entries, second.entries, loadIgnoredFields());
  const maxSteps = lean ? 10 : 40;
  const maxFields = lean ? 8 : 25;
  const differing = steps.filter(s => s.result !== 'equal' && s.result !== 'notRun');
  const ignored = steps.reduce((n, s) => n + s.body.ignored.length + (s.headers?.ignored.length ?? 0), 0);
  return {
    first: { environment: first.environmentName ?? null, finishedAt: first.finishedAt },
    second: { environment: second.environmentName ?? null, finishedAt: second.finishedAt },
    summary: {
      steps: summary.total,
      equal: summary.equal,
      different: summary.different,
      failedInBoth: summary.failedBoth,
      partlyCompared: summary.partial,
      onlyInFirst: summary.onlyA,
      onlyInSecond: summary.onlyB,
      notRun: summary.notRun,
    },
    ...(ignored ? { ignoredByUser: `${ignored} difference(s) in fields the user chose to ignore` } : {}),
    differences: differing.slice(0, maxSteps).map(s => describeStep(s, maxFields)),
    ...(differing.length > maxSteps ? { moreSteps: differing.length - maxSteps } : {}),
    note: 'Generated ids, times that only follow when each run happened, secrets and environment addresses are expected to differ and are not listed. "sentDifferences" is what the request sent differently: it may explain the rest, and does not count as a difference.',
  };
}
