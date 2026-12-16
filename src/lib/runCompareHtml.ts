import {
  compareRuns, displayBody, NOISE_LABEL, stepRan,
  type BodyDiff, type StepComparison, type StepResult,
} from '@/components/CollectionRunner/runPairCompare';
import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import type { IgnoredFields } from '@/components/CollectionRunner/runnerOptions';
import { hasFailureReason } from '@/components/CollectionRunner/runVerdict';
import { formatDuration } from '@/components/CollectionRunner/runWaterfall';

// ─────────────────────────────────────────────────────────────────────────
// A comparação entre dois environments em HTML de arquivo único, pra anexar
// num card ou mandar pra outra equipe. Mesmo conteúdo da aba Compare: tudo
// passa pelo runPairCompare, que já devolve os textos sem segredo.
// ─────────────────────────────────────────────────────────────────────────

export interface CompareSide {
  label: string;
  startedAt?: string;
  finishedAt?: string;
  entries: RunEntry[];
}

export interface RunCompareHtmlInput {
  collectionName: string;
  a: CompareSide;
  b: CompareSide;
  ignored: IgnoredFields;
  /** Flow (subpasta) do passo, quando o run tem vários. */
  groupOf?: (e: RunEntry) => string | undefined;
}

const VALUE_MAX = 2_000;
const BODY_MAX = 10_000;
/** Linhas por tabela: duas listas bem diferentes geram milhares. */
const ROWS_MAX = 300;

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function buildRunCompareHtml({ collectionName, a, b, ignored, groupOf }: RunCompareHtmlInput): string {
  const { steps, summary, redactA, redactB } = compareRuns(a.entries, b.entries, ignored);
  const title = `${collectionName} — ${a.label} × ${b.label}`;

  const cell = (value: string | undefined) => (value === undefined ? '<td class="none">not there</td>' : `<td>${esc(cut(value, VALUE_MAX))}</td>`);
  const table = (diffs: BodyDiff[]) => `
  <table><thead><tr><th>Field</th><th>${esc(a.label)}</th><th>${esc(b.label)}</th></tr></thead><tbody>${diffs
    .slice(0, ROWS_MAX)
    .map(
      d =>
        `<tr><th>${esc(d.path)}${d.kind === 'type' ? '<small>different type</small>' : ''}${
          d.noise ? `<small>${esc(NOISE_LABEL[d.noise])}</small>` : ''
        }</th>${cell(d.a)}${cell(d.b)}</tr>`
    )
    .join('')}</tbody></table>${diffs.length > ROWS_MAX ? `<p class="note">… and ${diffs.length - ROWS_MAX} more.</p>` : ''}`;
  const folded = (label: string, diffs: BodyDiff[]) =>
    diffs.length ? `<details><summary>${esc(label)}</summary>${table(diffs)}</details>` : '';
  const texts = (step: StepComparison, which: 'response' | 'sent') => `
  <div class="two"><div><b>${esc(a.label)}</b><pre>${esc(cut(displayBody(step.a, redactA, which), BODY_MAX))}</pre></div>
  <div><b>${esc(b.label)}</b><pre>${esc(cut(displayBody(step.b, redactB, which), BODY_MAX))}</pre></div></div>`;

  const badge: Record<StepResult, string> = {
    equal: 'equal',
    different: 'different',
    partial: 'partly compared',
    failedBoth: 'failed in both',
    notRun: 'not run',
    onlyA: `only in ${a.label}`,
    onlyB: `only in ${b.label}`,
  };
  const status = (e: RunEntry | undefined) => {
    const o = e?.outcome;
    if (!o) return 'not run';
    // Pulado mas com motivo de falha (teste do pre-request, scriptError): é
    // falha, não skipped — senão escondia o erro atrás do rótulo (ver runJUnit.ts).
    if (o.skipped && !(e && hasFailureReason(e))) return 'skipped';
    return String(o.httpStatus ?? (o.status === 'error' ? 'error' : 'ok'));
  };

  const details = (step: StepComparison): string => {
    if (!stepRan(step.a) || !stepRan(step.b)) return '';
    const { body, headers, sent } = step;
    const noise = [...body.noise, ...(headers?.noise ?? [])];
    const ignoredDiffs = [...body.ignored, ...(headers?.ignored ?? [])];
    const parts: string[] = [];
    if (step.error) {
      parts.push(
        `<h3>Error</h3><ul><li>${esc(a.label)}: ${esc(cut(step.error.a ?? 'no error', VALUE_MAX))}</li><li>${esc(b.label)}: ${esc(cut(step.error.b ?? 'no error', VALUE_MAX))}</li></ul>`
      );
    }
    if (step.tests.length) {
      const items = step.tests.map(
        t =>
          `<li>${esc(t.name)}: <b>${t.a ?? 'did not run'}</b> → <b>${t.b ?? 'did not run'}</b>${
            t.message ? `<pre>${esc(cut(t.message, VALUE_MAX))}</pre>` : ''
          }</li>`
      );
      parts.push(`<h3>Tests</h3><ul>${items.join('')}</ul>`);
    }
    if (body.partial) parts.push('<p class="note">Only part of the response was kept, so the comparison of this step is incomplete.</p>');
    if (body.diffs.length) parts.push(`<h3>Response body</h3>${table(body.diffs)}`);
    if (body.textDiffers) parts.push(`<h3>Response body</h3>${texts(step, 'response')}`);
    if (headers?.diffs.length) parts.push(`<h3>Response headers</h3>${table(headers.diffs)}`);
    parts.push(folded(`${plural(noise.length, 'value')} expected to change in every run`, noise));
    parts.push(folded(`${plural(ignoredDiffs.length, 'difference')} ignored by the user`, ignoredDiffs));
    if (sent) {
      const diffs = [sent.method, sent.url, ...sent.body.diffs].filter((d): d is BodyDiff => !!d && !d.noise);
      parts.push(folded(`${plural(diffs.length, 'difference')} in the request sent (not counted)`, diffs));
      if (sent.body.textDiffers) parts.push(`<details><summary>Body sent (not counted)</summary>${texts(step, 'sent')}</details>`);
    }
    return parts.filter(Boolean).join('\n  ');
  };

  const stepHtml = steps
    .map((step, i) => {
      const flow = groupOf?.((step.b ?? step.a)!);
      const suffix = step.rowLabel ? ` · ${step.rowLabel}` : step.iteration > 1 ? ` · #${step.iteration}` : '';
      const time = step.time
        ? `<span class="t">${esc(formatDuration(step.a!.outcome!.responseTime))} → ${esc(formatDuration(step.b!.outcome!.responseTime))}</span>`
        : '';
      return `
<section class="step ${step.result}">
  <header>
    <span class="n">${i + 1}</span>
    <span class="m">${esc(step.method ?? '')}</span>
    <span class="name">${esc(flow ? `${flow} / ` : '')}${esc(step.name)}${esc(suffix)}</span>
    <span class="st">${esc(status(step.a))} → ${esc(status(step.b))}</span>
    ${time}
    <span class="badge">${esc(badge[step.result])}</span>
  </header>
  ${details(step)}
</section>`;
    })
    .join('\n');

  const when = (side: CompareSide) => {
    const at = side.startedAt ?? side.finishedAt;
    return `${side.label}${at ? ` (${new Date(at).toLocaleString()})` : ''}`;
  };
  const card = (label: string, n: number, cls = '') => `<div class="card ${cls}"><span>${esc(label)}</span><b>${n}</b></div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --ok:#16a34a; --diff:#b45309; --only:#7c3aed; --muted:#6b7280; --line:#e5e7eb; --accent:#f26b3a; }
  * { box-sizing:border-box; }
  body { font:13px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; color:#111827; background:#fff; margin:0; padding:24px; max-width:1100px; margin-inline:auto; }
  h1 { font-size:20px; margin:0 0 4px; } h3 { font-size:11px; margin:10px 0 4px; color:var(--muted); }
  .meta, .t, .n { color:var(--muted); } .meta { margin-bottom:16px; }
  .cards { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:20px; }
  .card { border:1px solid var(--line); border-radius:10px; padding:10px 14px; min-width:110px; }
  .card b { display:block; font-size:18px; } .card.diff b { color:var(--diff); } .card.failed b { color:#dc2626; }
  .step { border:1px solid var(--line); border-left:4px solid var(--line); border-radius:8px; padding:10px 12px; margin:10px 0; }
  .step.equal { border-left-color:var(--ok); } .step.different { border-left-color:var(--diff); } .step.failedBoth { border-left-color:#dc2626; }
  .step.onlyA, .step.onlyB { border-left-color:var(--only); }
  .step header { display:flex; gap:10px; align-items:baseline; flex-wrap:wrap; }
  .n { width:22px; text-align:right; } .m { font-weight:700; color:var(--accent); width:56px; }
  .name { flex:1; font-weight:600; } .st { font-weight:700; } .badge { color:var(--muted); }
  .different .badge { color:var(--diff); font-weight:600; }
  .step > :not(header) { margin-left:32px; }
  .step > table { width:calc(100% - 32px); }
  table { border-collapse:collapse; width:100%; table-layout:fixed; font:11px/1.45 ui-monospace, Consolas, monospace; }
  th, td { border:1px solid var(--line); padding:4px 6px; text-align:left; vertical-align:top; font-weight:400; white-space:pre-wrap; overflow-wrap:anywhere; }
  thead th { background:#f9fafb; font-weight:600; } th small { display:block; color:var(--muted); } .none { color:var(--muted); font-style:italic; }
  pre { font:11px/1.45 ui-monospace, Consolas, monospace; background:#f9fafb; border:1px solid var(--line); border-radius:6px; padding:8px; white-space:pre-wrap; overflow-wrap:anywhere; margin:4px 0 0; }
  .two { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:8px; } ul { padding-left:16px; } .note { color:var(--diff); }
  summary { cursor:pointer; color:var(--muted); margin-top:6px; }
  footer { color:var(--muted); font-size:11px; margin-top:24px; }
  @media print { body { padding:0; } }
</style>
<script>
  // Impressão: abre os blocos recolhidos (só CSS não basta) e depois os fecha.
  (function () {
    var opened = [];
    window.addEventListener('beforeprint', function () {
      document.querySelectorAll('details:not([open])').forEach(function (d) { d.open = true; opened.push(d); });
    });
    window.addEventListener('afterprint', function () {
      opened.forEach(function (d) { d.open = false; });
      opened = [];
    });
  })();
</script>
</head>
<body>
<h1>${esc(collectionName)}</h1>
<div class="meta">${esc(when(a))} → ${esc(when(b))}</div>
<div class="cards">
  ${card('Steps', summary.total)}
  ${card('Equal', summary.equal)}
  ${card('Different', summary.different, summary.different ? 'diff' : '')}
  ${summary.failedBoth ? card('Failed in both', summary.failedBoth, 'failed') : ''}
  ${summary.partial ? card('Partly compared', summary.partial) : ''}
  ${summary.onlyA ? card(`Only in ${a.label}`, summary.onlyA) : ''}
  ${summary.onlyB ? card(`Only in ${b.label}`, summary.onlyB) : ''}
  ${summary.notRun ? card('Not run', summary.notRun) : ''}
</div>
${stepHtml}
<footer>Generated by DevFlow on ${esc(new Date().toLocaleString())}. Secret values are hidden ({{variable}} / •••).</footer>
</body>
</html>`;
}
