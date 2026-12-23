import type { RunEntry } from '@/components/CollectionRunner/runCollectionRequest';
import { buildWaterfall, durationLabel, formatDuration } from '@/components/CollectionRunner/runWaterfall';
import { passesLabel } from '@/components/CollectionRunner/runVerdict';
import { makeRunRedactor } from './runRedaction';
import { docSummary } from './docsPrompt';
import { prettyJsonText } from './prettyJson';

// ─────────────────────────────────────────────────────────────────────────
// Relatório de evidência de um run, em HTML de arquivo único: abre em
// qualquer navegador, imprime em PDF e anexa no caso de teste / User Story.
// O JSON e o JUnit servem pra máquina; este é pra quem revisa.
//
// Sem segredo: o valor de toda variável secreta do run vira {{nome}}, header
// de credencial vira •••, e o resto passa pela limpeza de texto (Bearer,
// JWT, ?api_key=…).
// ─────────────────────────────────────────────────────────────────────────

export interface RunHtmlInput {
  collectionName: string;
  environmentName?: string;
  startedAt?: string;
  finishedAt?: string;
  entries: RunEntry[];
  isFailure: (e: RunEntry) => boolean;
  failureReason: (e: RunEntry) => string;
  /** Documentação (aba Docs) da request do passo — a primeira frase vai no relatório. */
  descriptionOf?: (itemId: string) => string | undefined;
  /** Flow (subpasta) do passo, quando o run tem vários — "Login" existe em cada um. */
  groupOf?: (e: RunEntry) => string | undefined;
}

const BODY_MAX = 10_000;

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Evidência: o número que o servidor devolveu, exatamente — JSON.parse
// arredondava um id grande (…543210 → …540000) e 99.90 virava 99.9.
const pretty = prettyJsonText;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text);

export function buildRunHtmlReport(input: RunHtmlInput): string {
  const ran = input.entries.filter(e => e.outcome);
  const r = makeRunRedactor(input.entries);
  const clean = r.text;
  const failed = ran.filter(input.isFailure).length;
  const tests = ran.flatMap(e => e.outcome!.tests);
  const testsPassed = tests.filter(t => t.passed).length;
  const waterfall = buildWaterfall(input.entries);
  const title = `${input.collectionName} — run report`;

  const stepHtml = input.entries
    .map((e, i) => {
      const o = e.outcome;
      const bad = !!o && input.isFailure(e);
      const seg = waterfall.segments.get(e.id);
      // Pulado mas com motivo de falha (teste do pre-request, scriptError): é
      // falha, não skipped — senão escondia o status/erro de verdade atrás do
      // rótulo, bem no passo que a seção já marca "bad" (ver runJUnit.ts).
      const status = !o ? 'not run' : o.skipped && !bad ? 'skipped' : o.status === 'error' ? 'error' : String(o.httpStatus ?? '');
      const suffix = e.rowLabel ? ` · ${clean(e.rowLabel)}` : '';
      const flow = input.groupOf?.(e);
      const prefix = flow ? `${flow} / ` : '';
      const headers = Object.entries(r.headers(o?.sentHeaders))
        .map(([k, v]) => `${esc(k)}: ${esc(v)}`)
        .join('\n');
      const testRows = (o?.tests ?? [])
        .map(
          t =>
            `<li class="${t.passed ? 'ok' : 'ko'}">${t.passed ? '✓' : '✗'} ${esc(clean(t.name))}${t.phase === 'pre-request' ? ' <small>(pre-request)</small>' : ''}${
              !t.passed && t.message ? `<div class="msg">${esc(clean(t.message))}</div>` : ''
            }</li>`
        )
        .join('');
      const body = o?.fullResponseBody ?? o?.responseBodySnippet ?? '';
      return `
<section class="step ${bad ? 'bad' : o ? 'good' : 'pending'}">
  <header>
    <span class="n">${i + 1}</span>
    <span class="m">${esc(e.method ?? '')}</span>
    <span class="name">${esc(prefix)}${esc(e.name)}${esc(suffix)}</span>
    <span class="st">${esc(status)}</span>
    <span class="t">${o ? esc(formatDuration(o.responseTime)) : ''}${(o?.attempts ?? 1) > 1 ? ` · ${o!.attempts} tries` : ''}${e.earlier ? ` · ${passesLabel(e)}` : ''}</span>
  </header>
  ${(() => {
    const doc = docSummary(input.descriptionOf?.(e.itemId));
    return doc ? `<p class="doc">${esc(clean(doc))}</p>` : '';
  })()}
  ${seg ? `<div class="bar"><i style="left:${seg.left.toFixed(2)}%;width:max(3px,${seg.width.toFixed(2)}%)"></i></div>` : ''}
  ${bad ? `<pre class="reason">${esc(clean(input.failureReason(e)))}</pre>` : ''}
  ${testRows ? `<ul class="tests">${testRows}</ul>` : ''}
  ${
    o && !o.skipped
      ? `<details${bad ? ' open' : ''}><summary>Request</summary><pre>${esc(o.sentMethod ?? e.method ?? '')} ${esc(clean(o.resolvedUrl))}\n${headers}${
          o.sentBody ? `\n\n${esc(cut(pretty(clean(o.sentBody)), BODY_MAX))}` : ''
        }</pre></details>
  <details${bad ? ' open' : ''}><summary>Response</summary><pre>${esc(cut(pretty(clean(body)), BODY_MAX))}</pre></details>`
      : ''
  }
</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --ok:#16a34a; --ko:#dc2626; --muted:#6b7280; --line:#e5e7eb; --accent:#f26b3a; }
  * { box-sizing: border-box; }
  body { font: 13px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; color:#111827; margin:0; padding:24px; max-width:1100px; margin-inline:auto; }
  h1 { font-size:20px; margin:0 0 4px; }
  .meta { color:var(--muted); margin-bottom:16px; }
  .cards { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:20px; }
  .card { border:1px solid var(--line); border-radius:10px; padding:10px 14px; min-width:120px; }
  .card b { display:block; font-size:18px; }
  .card.ko b { color:var(--ko); } .card.ok b { color:var(--ok); }
  .step { border:1px solid var(--line); border-left:4px solid var(--ok); border-radius:8px; padding:10px 12px; margin:10px 0; break-inside:avoid; }
  .step.bad { border-left-color:var(--ko); background:#fef2f2; }
  .step.pending { border-left-color:var(--line); color:var(--muted); }
  .step header { display:flex; gap:10px; align-items:baseline; }
  .n { color:var(--muted); width:22px; text-align:right; } .m { font-weight:700; color:var(--accent); width:56px; }
  .doc { margin:4px 0 0 32px; color:var(--muted); font-size:12px; }
  .name { flex:1; font-weight:600; } .st { font-weight:700; } .t { color:var(--muted); }
  .bar { position:relative; height:6px; background:#f3f4f6; border-radius:4px; margin:8px 0 4px 32px; overflow:hidden; }
  .bar i { position:absolute; top:0; bottom:0; background:var(--ok); border-radius:4px; }
  .bad .bar i { background:var(--ko); }
  .tests { list-style:none; padding:0; margin:6px 0 0 32px; }
  .tests li.ok { color:var(--ok); } .tests li.ko { color:var(--ko); font-weight:600; }
  .msg { font:11px/1.4 ui-monospace, Consolas, monospace; color:#7f1d1d; font-weight:400; margin-left:14px; }
  pre { font:11px/1.45 ui-monospace, Consolas, monospace; background:#f9fafb; border:1px solid var(--line); border-radius:6px; padding:8px; white-space:pre-wrap; word-break:break-word; margin:6px 0 0 32px; }
  pre.reason { background:#fff; border-color:#fecaca; color:#7f1d1d; }
  details { margin-left:32px; } details pre { margin-left:0; }
  summary { cursor:pointer; color:var(--muted); margin-top:6px; }
  footer { color:var(--muted); font-size:11px; margin-top:24px; }
  @media print { body { padding:0; } summary { display:none; } details::details-content { content-visibility:visible; display:block; } }
</style>
<script>
  // Impressão (o PDF de evidência): abre todos os blocos. Só CSS não basta —
  // o navegador esconde o conteúdo de um <details> fechado mesmo com
  // display:block, e o PDF saía sem a Request e a Response dos passos que
  // passaram. Depois de imprimir, volta como estava.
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
<h1>${esc(input.collectionName)}</h1>
<div class="meta">${esc(input.environmentName ? `Environment: ${input.environmentName} · ` : '')}${esc(
    input.startedAt ? `Started ${new Date(input.startedAt).toLocaleString()}` : ''
  )}${esc(input.finishedAt ? ` · Finished ${new Date(input.finishedAt).toLocaleString()}` : '')}</div>
<div class="cards">
  <div class="card"><span>Requests</span><b>${ran.length}/${input.entries.length}</b></div>
  <div class="card ${failed ? 'ko' : 'ok'}"><span>Failed</span><b>${failed}</b></div>
  <div class="card ${testsPassed < tests.length ? 'ko' : 'ok'}"><span>Tests</span><b>${testsPassed}/${tests.length}</b></div>
  <div class="card"><span>Duration</span><b>${esc(durationLabel(waterfall))}</b></div>
</div>
${stepHtml}
<footer>Generated by DevFlow on ${esc(new Date().toLocaleString())}. Secret values are hidden ({{variable}} / •••).</footer>
</body>
</html>`;
}
