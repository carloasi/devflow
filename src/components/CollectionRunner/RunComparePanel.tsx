'use client'

import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, Columns2, EyeOff } from 'lucide-react'
import { SideBySideDiff } from '@/components/SideBySideDiff'
import { TextDiffView } from '@/components/SyncDiff/TextDiffView'
import { hasFailureReason } from './runVerdict'
import type { RunEntry } from './runCollectionRequest'
import { loadIgnoredFields, saveIgnoredFields, withIgnoredField } from './runnerOptions'
import {
  compareRuns,
  displayBody,
  NOISE_LABEL,
  stepRan,
  type BodyDiff,
  type PairComparison,
  type StepComparison,
  type StepResult,
} from './runPairCompare'

// ─────────────────────────────────────────────────────────────────────────
// A aba Compare do Runner: o mesmo flow em dois environments, passo a passo.
// Tudo que aparece aqui já vem do runPairCompare sem segredo.
// ─────────────────────────────────────────────────────────────────────────

interface Props {
  entriesA: RunEntry[]
  entriesB: RunEntry[]
  labelA: string
  labelB: string
  /** Flow (subpasta) do passo, quando o run tem vários. */
  groupOf?: (entry: RunEntry) => string | undefined
  /** Todas as requests da pasta do run: é onde vale o "ignorar na pasta toda". */
  folderRequestIds: string[]
  /** Passos abertos (chave do passo): quem chama guarda, pra sobreviver à ida a Results. */
  openKeys: Set<string>
  setOpenKeys: Dispatch<SetStateAction<Set<string>>>
  /** Abre o passo do segundo run em Results. */
  onOpenResult: (entryId: string) => void
}

/** Só neste passo, ou em todos os da pasta. */
type IgnoreScope = 'step' | 'folder'
type SetIgnored = (field: string, scope: IgnoreScope, on: boolean) => void

/** Diferenças mostradas de uma vez por passo; uma lista grande não trava a tela. */
const MAX_SHOWN = 100

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function RunComparePanel({ entriesA, entriesB, labelA, labelB, groupOf, folderRequestIds, openKeys, setOpenKeys, onOpenResult }: Props) {
  const [ignored, setIgnored] = useState(loadIgnoredFields)
  const comparison = useMemo(() => compareRuns(entriesA, entriesB, ignored), [entriesA, entriesB, ignored])
  const { steps, summary } = comparison
  const [onlyDifferences, setOnlyDifferences] = useState(true)
  const [sideBySide, setSideBySide] = useState<StepComparison | null>(null)

  // O passo aberto fica: ignorar a última diferença dele o deixa igual, e a
  // linha sumiria debaixo do mouse — junto com o jeito de desfazer.
  const visible = onlyDifferences ? steps.filter(s => s.result !== 'equal' || openKeys.has(s.key)) : steps
  const ignoredCount = steps.reduce((n, s) => n + s.body.ignored.length + (s.headers?.ignored.length ?? 0), 0)
  const setIgnoredFor = (step: StepComparison): SetIgnored => (field, scope, on) => {
    const ids = scope === 'folder' ? folderRequestIds : [(step.b ?? step.a)!.itemId]
    // Parte do que está guardado: outra janela do app pode ter mudado.
    const next = withIgnoredField(loadIgnoredFields(), ids, field, on)
    saveIgnoredFields(next)
    setIgnored(next)
  }
  const manyIterations = steps.some(s => s.iteration > 1 || s.rowLabel)
  const toggle = (key: string) =>
    setOpenKeys(prev => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })

  return (
    <div data-testid="run-compare" className="text-[12px]">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-pm-border bg-pm-bg px-4 py-2 text-[11px] text-pm-text-muted">
        <span className="flex min-w-0 items-center gap-1.5 font-semibold text-pm-text">
          <span className="max-w-[140px] truncate" title={labelA}>{labelA}</span>
          <ArrowRight size={11} className="shrink-0 text-pm-text-muted" />
          <span className="max-w-[140px] truncate" title={labelB}>{labelB}</span>
        </span>
        <span data-testid="run-compare-summary">
          {plural(summary.total, 'step')} · {summary.equal} equal
          {summary.different > 0 && <> · <b className="text-amber-400">{summary.different} different</b></>}
          {summary.failedBoth > 0 && <> · <b className="text-[#ff7b7b]">{summary.failedBoth} failed in both</b></>}
          {summary.partial > 0 && <> · {summary.partial} partly compared</>}
          {summary.onlyA > 0 && <> · {summary.onlyA} only in {labelA}</>}
          {summary.onlyB > 0 && <> · {summary.onlyB} only in {labelB}</>}
          {summary.notRun > 0 && <> · {summary.notRun} not run</>}
          {ignoredCount > 0 && <> · {plural(ignoredCount, 'difference')} ignored</>}
        </span>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={onlyDifferences}
            onChange={e => setOnlyDifferences(e.target.checked)}
            className="accent-[#f26b3a]"
          />
          Differences only
        </label>
      </div>

      {visible.length === 0 ? (
        <p className="px-4 py-8 text-center text-pm-text-muted">
          No differences: the {plural(summary.total, 'step')} gave the same result in both environments.
        </p>
      ) : (
        <ol>
          {visible.map(step => (
            <StepRow
              key={step.key}
              step={step}
              labelA={labelA}
              labelB={labelB}
              group={groupOf?.((step.b ?? step.a)!)}
              showIteration={manyIterations}
              open={openKeys.has(step.key)}
              onToggle={() => toggle(step.key)}
              onSideBySide={() => setSideBySide(step)}
              onOpenResult={onOpenResult}
              comparison={comparison}
              setIgnored={setIgnoredFor(step)}
            />
          ))}
        </ol>
      )}

      {sideBySide && (
        <SideBySideDiff
          title={`${sideBySide.name} — response`}
          subtitle="Secret values are hidden; object keys are sorted"
          before={displayBody(sideBySide.a, comparison.redactA)}
          after={displayBody(sideBySide.b, comparison.redactB)}
          beforeLabel={labelA}
          afterLabel={labelB}
          onClose={() => setSideBySide(null)}
        />
      )}
    </div>
  )
}

const RESULT_BADGE: Record<StepResult, string> = {
  equal: 'bg-[#0f3d2a] text-[#4ff09d]',
  different: 'bg-amber-500/15 text-amber-400',
  partial: 'bg-pm-hover text-pm-text-secondary',
  failedBoth: 'bg-red-900/40 text-[#ff7b7b]',
  onlyA: 'bg-violet-500/15 text-violet-300',
  onlyB: 'bg-violet-500/15 text-violet-300',
  notRun: 'bg-pm-hover text-pm-text-muted',
}

function StepRow({
  step, labelA, labelB, group, showIteration, open, onToggle, onSideBySide, onOpenResult, comparison, setIgnored,
}: {
  step: StepComparison
  labelA: string
  labelB: string
  group?: string
  showIteration: boolean
  open: boolean
  onToggle: () => void
  onSideBySide: () => void
  onOpenResult: (entryId: string) => void
  comparison: PairComparison
  setIgnored: SetIgnored
}) {
  const both = stepRan(step.a) && stepRan(step.b)
  const bodyDiffs = step.body.diffs.length
  const headerDiffs = step.headers?.diffs.length ?? 0
  const badge =
    step.result === 'onlyA' ? `only in ${labelA}`
      : step.result === 'onlyB' ? `only in ${labelB}`
        : step.result === 'notRun' ? 'not run'
          : step.result === 'partial' ? 'partly compared'
          : step.result === 'failedBoth' ? 'failed in both'
            : step.result
  return (
    <li className="border-b border-pm-border/50">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-2 text-left hover:bg-pm-hover"
      >
        {open ? <ChevronDown size={12} className="shrink-0 text-pm-text-muted" /> : <ChevronRight size={12} className="shrink-0 text-pm-text-muted" />}
        <span className="w-11 shrink-0 text-[10px] font-bold text-pm-text-muted">{step.method}</span>
        <span className="min-w-0 flex-1 truncate text-pm-text" title={step.name}>
          {group && <span className="text-pm-text-muted">{group} / </span>}
          {step.name}
          {showIteration && <span className="ml-1.5 text-[10px] text-pm-text-muted">{step.rowLabel ?? `#${step.iteration}`}</span>}
        </span>
        {both && step.statusDiffers && (
          <span className="shrink-0 font-mono text-[11px]">
            <Status entry={step.a} /> <span className="text-pm-text-muted">→</span> <Status entry={step.b} />
          </span>
        )}
        {step.tests.length > 0 && <span className="shrink-0 text-[10.5px] text-pm-text-muted">{plural(step.tests.length, 'test')}</span>}
        {bodyDiffs > 0 && <span className="shrink-0 text-[10.5px] text-pm-text-muted">{plural(bodyDiffs, 'field')}</span>}
        {headerDiffs > 0 && <span className="shrink-0 text-[10.5px] text-pm-text-muted">{plural(headerDiffs, 'header')}</span>}
        {step.time && (
          <span className={`shrink-0 text-[10px] tabular-nums ${step.time.direction === 'slower' ? 'text-amber-400' : 'text-[#4ff09d]/80'}`}>
            {step.time.direction === 'slower' ? '▲' : '▼'} {step.time.now}ms
          </span>
        )}
        <span className={`max-w-[150px] shrink-0 truncate rounded px-1.5 text-[10px] font-semibold ${RESULT_BADGE[step.result]}`}>{badge}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-4 pb-3 pl-9">
          <div className="grid grid-cols-2 gap-2">
            <Side label={labelA} entry={step.a} redact={comparison.redactA.text} />
            <Side label={labelB} entry={step.b} redact={comparison.redactB.text} onOpen={step.b?.outcome ? () => onOpenResult(step.b!.id) : undefined} />
          </div>
          {step.tests.length > 0 && <Tests step={step} labelA={labelA} labelB={labelB} />}
          {both && <Body step={step} labelA={labelA} labelB={labelB} comparison={comparison} onSideBySide={onSideBySide} setIgnored={setIgnored} />}
          {both && <Headers step={step} labelA={labelA} labelB={labelB} setIgnored={setIgnored} />}
          {both && step.sent && <Sent step={step} labelA={labelA} labelB={labelB} comparison={comparison} />}
        </div>
      )}
    </li>
  )
}

function Status({ entry }: { entry?: RunEntry }) {
  const status = entry?.outcome?.httpStatus
  return <span className={entry && hasFailureReason(entry) ? 'text-[#ff7b7b]' : 'text-[#4ff09d]'}>{status ?? (entry?.outcome?.status === 'error' ? 'error' : '—')}</span>
}

function Side({ label, entry, redact, onOpen }: {
  label: string
  entry?: RunEntry
  redact: (text: string) => string
  /** Só do lado que está em Results (o segundo run): leva ao passo inteiro. */
  onOpen?: () => void
}) {
  const o = entry?.outcome
  const error = o?.errorMessage ?? o?.scriptError
  // Pulado mas com motivo de falha (teste do pre-request, scriptError): mostra
  // o Status e o erro também, senão a mensagem sumia atrás de "Skipped by the
  // script" — stepRan é false nos dois casos (ver runPairCompare.ts).
  const ran = stepRan(entry) || (!!entry && hasFailureReason(entry))
  return (
    <div className="min-w-0 rounded-md border border-pm-border px-2.5 py-1.5 text-[11px]">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-pm-text-muted" title={label}>{label}</span>
        {onOpen && (
          <button
            type="button"
            onClick={onOpen}
            title="See this step in Results: request, response, variables and logs"
            className="shrink-0 cursor-pointer text-[10.5px] text-pm-text-muted hover:text-pm-text"
          >
            Open in Results
          </button>
        )}
      </div>
      {ran ? (
        <>
          <div className="text-pm-text">
            <Status entry={entry} /> · {entry!.outcome!.responseTime} ms
            {entry!.outcome!.tests.length > 0 && <> · {entry!.outcome!.tests.filter(t => t.passed).length}/{entry!.outcome!.tests.length} tests</>}
          </div>
          {error && <div className="mt-0.5 break-words text-[#ff7b7b]">{redact(error)}</div>}
        </>
      ) : (
        <div className="text-pm-text-muted">{o?.skipped ? 'Skipped by the script' : 'Did not run'}</div>
      )}
    </div>
  )
}

function Tests({ step, labelA, labelB }: { step: StepComparison; labelA: string; labelB: string }) {
  const word = (state?: string) => state ?? 'did not run'
  return (
    <section>
      <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">Tests</h4>
      <ul className="flex flex-col gap-1">
        {step.tests.map((t, i) => (
          <li key={i} className="text-[11px]">
            <span className="text-pm-text">{t.name}</span>{' '}
            <span className="text-pm-text-muted">— {labelA}: {word(t.a)} · {labelB}: {word(t.b)}</span>
            {t.message && <div className="break-words font-mono text-[10.5px] text-red-300/80">{t.message}</div>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Body({
  step, labelA, labelB, comparison, onSideBySide, setIgnored,
}: {
  step: StepComparison
  labelA: string
  labelB: string
  comparison: PairComparison
  onSideBySide: () => void
  setIgnored: SetIgnored
}) {
  const { body } = step
  const texts = useMemo(
    () => (body.kind === 'text' ? { a: displayBody(step.a, comparison.redactA), b: displayBody(step.b, comparison.redactB) } : null),
    [body.kind, step, comparison]
  )
  return (
    <section>
      <div className="mb-1 flex items-center gap-2">
        <h4 className="text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">Response body</h4>
        {body.kind !== 'none' && (
          <button
            type="button"
            onClick={onSideBySide}
            className="ml-auto flex cursor-pointer items-center gap-1 text-[10.5px] text-pm-text-muted hover:text-pm-text"
          >
            <Columns2 size={11} /> Side by side
          </button>
        )}
      </div>
      {body.partial && (
        <p className="mb-1 text-[11px] text-amber-400/90">
          Only part of a response was kept, so this comparison is incomplete — it does not mean the rest is equal.
        </p>
      )}
      {body.kind === 'none' && !body.partial && <p className="text-[11px] text-pm-text-muted">No body in either response.</p>}
      {texts && (
        <TextDiffView
          before={texts.a}
          after={texts.b}
          beforeLabel={labelA}
          afterLabel={labelB}
          emptyText={body.partial ? 'No difference in the part that was kept.' : 'Same body (hidden values not counted).'}
          collapsedText={count => `${count} equal lines`}
        />
      )}
      {body.kind === 'json' && (
        <>
          {body.diffs.length === 0 ? (
            <p className="text-[11px] text-pm-text-muted">No relevant difference in the body.</p>
          ) : (
            <DiffTable diffs={body.diffs} labelA={labelA} labelB={labelB} setIgnored={setIgnored} />
          )}
          <Noise diffs={body.noise} labelA={labelA} labelB={labelB} />
          <Ignored diffs={body.ignored} labelA={labelA} labelB={labelB} setIgnored={setIgnored} />
        </>
      )}
    </section>
  )
}

/** Um grupo recolhido, com o contador. */
function Group({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        title={title}
        className="flex cursor-pointer items-center gap-1 text-[11px] text-pm-text-muted hover:text-pm-text"
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        {label}
      </button>
      {open && children}
    </div>
  )
}

interface TableProps {
  diffs: BodyDiff[]
  labelA: string
  labelB: string
  setIgnored?: SetIgnored
}

function Noise(props: TableProps) {
  if (props.diffs.length === 0) return null
  return (
    <Group
      label={`${plural(props.diffs.length, 'value')} that always change${props.diffs.length === 1 ? 's' : ''}`}
      title="Generated ids, dates with time, secrets and environment addresses: different in every run, not counted as a difference"
    >
      <DiffTable {...props} />
    </Group>
  )
}

function Ignored(props: TableProps) {
  if (props.diffs.length === 0) return null
  return (
    <Group label={`${plural(props.diffs.length, 'difference')} ignored by you`} title="Fields you chose to ignore — kept on this computer">
      <DiffTable {...props} ignoring />
    </Group>
  )
}

function Headers({ step, labelA, labelB, setIgnored }: { step: StepComparison; labelA: string; labelB: string; setIgnored: SetIgnored }) {
  const { headers } = step
  // Passo sem resposta HTTP (token, erro de rede) não tem o que comparar.
  if (step.a?.outcome?.httpStatus === undefined || step.b?.outcome?.httpStatus === undefined) return null
  // Sem diferença não ocupa lugar na tela.
  if (headers && headers.diffs.length + headers.noise.length + headers.ignored.length === 0) return null
  return (
    <section>
      <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">Response headers</h4>
      {!headers ? (
        <p className="text-[11px] text-pm-text-muted">Not compared: one of the runs is from before headers were kept. Run it again to compare them.</p>
      ) : (
        <>
          {headers.diffs.length > 0 && <DiffTable diffs={headers.diffs} labelA={labelA} labelB={labelB} setIgnored={setIgnored} />}
          <Noise diffs={headers.noise} labelA={labelA} labelB={labelB} />
          <Ignored diffs={headers.ignored} labelA={labelA} labelB={labelB} setIgnored={setIgnored} />
        </>
      )}
    </section>
  )
}

/** O que foi enviado em cada lado: não conta como diferença, explica as da resposta. */
function Sent({ step, labelA, labelB, comparison }: { step: StepComparison; labelA: string; labelB: string; comparison: PairComparison }) {
  const sent = step.sent!
  const simple = [sent.method, sent.url].filter((d): d is BodyDiff => !!d)
  const diffs = [...simple.filter(d => !d.noise), ...sent.body.diffs]
  const noise = [...simple.filter(d => d.noise), ...sent.body.noise]
  if (diffs.length + noise.length === 0 && !sent.body.textDiffers && !sent.body.partial) return null
  const count = diffs.length + (sent.body.textDiffers ? 1 : 0)
  return (
    <section>
      <h4 className="text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">Request sent</h4>
      {sent.body.partial && (
        <p className="mt-1 text-[11px] text-amber-400/90">Only the beginning of the sent body was kept, so this part is incomplete.</p>
      )}
      {count > 0 ? (
        <Group
          label={`${plural(count, 'difference')} in what was sent`}
          title="Not counted as a difference of the step — it may explain why the response changed"
        >
          {diffs.length > 0 && <DiffTable diffs={diffs} labelA={labelA} labelB={labelB} />}
          {sent.body.textDiffers && (
            <TextDiffView
              before={displayBody(step.a, comparison.redactA, 'sent')}
              after={displayBody(step.b, comparison.redactB, 'sent')}
              beforeLabel={labelA}
              afterLabel={labelB}
              emptyText="Same body (hidden values not counted)."
              collapsedText={n => `${n} equal lines`}
            />
          )}
        </Group>
      ) : (
        <p className="mt-1 text-[11px] text-pm-text-muted">
          {sent.body.partial ? 'No relevant difference in the part that was kept.' : 'No relevant difference in what was sent.'}
        </p>
      )}
      <Noise diffs={noise} labelA={labelA} labelB={labelB} />
    </section>
  )
}

/** "Ignore" → neste passo ou na pasta toda. Num campo já ignorado, o contrário. */
function IgnoreButton({ field, ignoring, setIgnored }: { field: string; ignoring: boolean; setIgnored: SetIgnored }) {
  const [asking, setAsking] = useState(false)
  const link = 'cursor-pointer font-sans text-[10px] text-pm-text-muted underline-offset-2 hover:text-pm-text hover:underline'
  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        title={ignoring ? `Compare ${field} again` : `Do not count ${field} as a difference`}
        className={`flex items-center gap-1 ${link}`}
      >
        <EyeOff size={10} /> {ignoring ? 'Stop ignoring' : 'Ignore'}
      </button>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 font-sans text-[10px] text-pm-text-muted">
      <span className="break-all font-mono">{field.replace(/^header:/, '')}</span>
      <button type="button" className={link} onClick={() => setIgnored(field, 'step', !ignoring)}>in this step</button>
      <button type="button" className={link} onClick={() => setIgnored(field, 'folder', !ignoring)}>in the whole folder</button>
      <button type="button" className={link} onClick={() => setAsking(false)}>cancel</button>
    </span>
  )
}

function DiffTable({ diffs, labelA, labelB, setIgnored, ignoring = false }: TableProps & { ignoring?: boolean }) {
  const [all, setAll] = useState(false)
  const shown = all ? diffs : diffs.slice(0, MAX_SHOWN)
  return (
    <>
      <table className="w-full table-fixed text-[11px]">
        <thead className="text-pm-text-muted">
          <tr>
            <th className="w-[34%] pb-1 text-left font-normal">Field</th>
            <th className="truncate pb-1 text-left font-normal">{labelA}</th>
            <th className="truncate pb-1 text-left font-normal">{labelB}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(d => (
            <tr key={`${d.path} ${d.ignoreKey ?? ''}`} className="border-t border-pm-border/40 align-top font-mono">
              <td className="break-all py-1 pr-2 text-pm-text">
                {d.path}
                {d.noise && <span className="block font-sans text-[10px] text-pm-text-muted">{NOISE_LABEL[d.noise]}</span>}
                {d.kind === 'type' && <span className="block font-sans text-[10px] text-amber-400">different type</span>}
                {setIgnored && d.ignoreKey && <IgnoreButton field={d.ignoreKey} ignoring={ignoring} setIgnored={setIgnored} />}
              </td>
              <Value text={d.a} tone="text-rose-200" />
              <Value text={d.b} tone="text-emerald-200" />
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length < diffs.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 cursor-pointer text-[11px] text-pm-text-muted hover:text-pm-text">
          Show the other {diffs.length - shown.length}
        </button>
      )}
    </>
  )
}

function Value({ text, tone }: { text?: string; tone: string }) {
  if (text === undefined) return <td className="py-1 pr-2 font-sans italic text-pm-text-muted">not there</td>
  return (
    <td className="py-1 pr-2">
      <div className={`max-h-40 overflow-y-auto whitespace-pre-wrap break-all ${tone}`}>{text === '' ? '(empty)' : text}</div>
    </td>
  )
}
