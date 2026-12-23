'use client'

import { buildJUnitXml } from '@/lib/junitReport'
import { buildRunReport } from '@/lib/runReport'
import { acceptTestExpectation } from '@/lib/acceptTestExpectation'
import { toast } from 'sonner'

import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Play, Pause, Square, X, CheckCircle2, XCircle, ChevronDown, ChevronUp, Copy, Check, Terminal, Braces, Download, FileJson, History, Trash2, ArrowUpRight , Table2, Timer, RotateCw, BadgeCheck, ExternalLink, Sparkles, WandSparkles, Undo2, Pencil, ShieldCheck, Ban, GitCompareArrows, Search, FileText, Layers, CornerDownRight, ListChecks, RefreshCw, SlidersHorizontal, PanelRight, Maximize2, Minimize2 } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { CollectionItem } from '@/app/types/CollectionItem'
import { useEnvironment } from '@/components/EnvironmentContext'
import { invoke } from '@tauri-apps/api/core'
import { flattenRequests, runCollectionRequest, RunEntry, RunItemOutcome, REQUEST_CANCELLED } from './runCollectionRequest'
import { onRunStored, saveLastRun, loadLastRun, clearLastRun, saveCompareBase, loadCompareBase, clearCompareBase, type StoredRun } from './runHistory'
import { safeSetItem, safeRemoveItem } from '@/lib/safeStorage'
import { useDraggableDialog } from '@/components/helper/useDraggableDialog'
import { useResizableDialog, type ResizeEdge } from '@/components/helper/useResizableDialog'
import { useSplitRatio } from '@/components/helper/useSplitRatio'
import { replaceTokenAt, VariableText } from './VariableText'
import { JsonBlock } from './JsonBlock'
import { StepSetup } from './StepSetup'
import { SplitBar } from './SplitBar'
import { CodeEditor } from '@/components/CodeEditor'
import { requestHasBody } from '@/lib/defaultHeaders'
import { matchesStepQuery } from './stepQuery'
import { hasFailureReason, failureReason, isExpectedErrorStatus, outcomeFailed, earlierPasses, passesLabel } from './runVerdict'
import { junitRequestsOf } from './runJUnit'
import { dropOldBodies } from './runMemory'
import { ColorPicker, FAILED_COLOR, ReportsMenu, RunTimeline, requestColors } from './RunFooterParts'
import { cleanupBelongs, makeSameUnit, MAX_NEXT_REQUEST_JUMPS, nextRequestTarget, jumpLoopError, jumpTargetError, withJumpError } from './runFlowRules'
import { buildEnvMap } from '@/lib/envMap';
import { isTokenStep } from '@/lib/oauth2Token'
import type { Environment } from '@/app/types/Environment'
import { describeMissingCells, envForRow, fullColumns, parseDataFile, rowLabel, sameRowLabel, type DataSet } from '@/lib/runnerData'
import { prettyJsonText } from '@/lib/prettyJson'
import { fileStamp } from '@/lib/fileStamp'
import {
  loadAlwaysRun,
  loadIgnoredFields,
  loadStepDelays,
  saveStepDelays,
  loadRunnerOptions,
  MAX_RETRIES,
  saveAlwaysRun,
  saveRunnerOptions,
  DEFAULT_RUNNER_OPTIONS,
  type RunnerOptions,
  loadRequestColors,
  saveRequestColor,
  loadRunnerLayout,
  saveRunnerLayout,
  type RunnerLayout,
  loadRunnerIoView,
  saveRunnerIoView,
  type RunnerIoView,
} from './runnerOptions'
import { runWithRetry } from './runRetry'
import { compareRun, compareStep, indexRun, stepKey, type PreviousRun } from './runCompare'
import { isMixedRun } from './runPairCompare'
import { RunAgainInDialog, type RerunStep } from './RunAgainInDialog'
import { RunComparePanel } from './RunComparePanel'
import { buildWaterfall, formatDuration } from './runWaterfall'
import { collectRunVariables } from './runVariables'
import { RunVariablesTable } from './RunVariablesTable'
import { RunVariablesDialog } from './RunVariablesDialog'
import { MissingVariablesDialog } from '@/components/MissingVariablesDialog'
import { checkMissingVariables, variablesSetBefore } from '@/lib/missingVariables'
import { popoverSide, type PopoverSide } from '@/lib/popoverSide'
import { countedLabels, distinctFlows, flowGroupsOf, type FlowGroup } from './runGroups'
import { buildRunHtmlReport } from '@/lib/runHtmlReport'
import { buildRunCompareHtml } from '@/lib/runCompareHtml'
import { errorCodesOf, expectedResponseTests, withExpectedResponse } from '@/lib/exampleExpectations'
import { makeRunRedactor } from '@/lib/runRedaction'
import { TestFailureDiff } from '@/components/TestFailureDiff'
import { findTestInScripts } from '@/lib/testLocation'
import type { editor as MonacoEditorNS } from 'monaco-editor'
import {
  applyEnvChanges,
  effectiveBodyOverride,
  isBodyEdited,
  prettyBodyPreservingTemplates,
} from './payloadOverride'

// Spinner neutro do Runner: um anel girando, sem o ícone do app (o
// DevFlowSpinner traz a marca no meio e parecia o logo na lista de requests).
function RunSpinner({ size }: { size: number }) {
  return (
    <span
      role="status"
      aria-label="Running"
      className="inline-block shrink-0 rounded-full border-[1.5px] border-pm-border border-t-pm-text-muted animate-spin"
      style={{ width: size, height: size }}
    />
  )
}

/** "Pausing — waiting for Pay to answer · 12 s", com a saída de quem mudou de ideia. */
function PausingNotice({ stepName, onCancel }: { stepName?: string; onCancel: () => void }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const startedAt = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 500)
    return () => clearInterval(timer)
  }, [])
  return (
    <span role="status" className="flex min-w-0 items-center gap-2 text-amber-300">
      <RunSpinner size={10} />
      <span className="truncate">
        <b className="font-semibold">Pausing</b>
        {stepName ? <> — waiting for <span className="text-pm-text">{stepName}</span> to answer</> : '…'}
        {seconds > 0 && <span className="tabular-nums"> · {seconds} s</span>}
        {seconds >= 5 && <span className="text-pm-text-muted"> — Stop cancels it now</span>}
      </span>
      <button type="button" onClick={onCancel} className="shrink-0 cursor-pointer text-pm-text-muted underline hover:text-pm-text">
        Keep running
      </button>
    </span>
  )
}

interface Props {
  item: CollectionItem | null
  open: boolean
  onClose: () => void
  onUpdateRequestScript?: (requestId: string, phase: 'preRequest' | 'postResponse', value: string) => void
  // Usado pelo popover de variável da URL (VariableText) pra trocar um token
  // {{var}} por outro direto dali — "switch to variable list" do popover
  // original. Mesma ideia do onUpdateRequestScript: o Runner só tem o id.
  onUpdateRequestUrl?: (requestId: string, url: string) => void
  // Abre um texto (o script OU a resposta desta linha, cada um com seu
  // próprio botão) numa janela de editor separada, maior — o Runner só
  // manda o conteúdo; quem sabe abrir janela é o AppLayout.
  onOpenTextInNewWindow?: (content: string, title: string, lang?: 'json' | 'javascript') => void
  // Mesma ideia, mas pro painel do Claude: manda a pergunta já pronta (sem
  // enviar sozinho) — quem decide abrir o painel/mandar é o AppLayout.
  onAskAiAboutScript?: (prompt: string) => void
}

const METHOD_COLORS: Record<string, string> = {
  GET: '#6BCB77',
  POST: '#F0883E',
  PUT: '#5BA4CF',
  DELETE: '#E06C75',
  PATCH: '#E5C07B',
}

interface RowVariable {
  key: string;
  /** Fase em que o passo gravou a variável; ausente = ele só leu. */
  phase?: 'pre-request' | 'post-response';
  /** Valor que o run gravou, quando gravou. */
  runValue?: string;
  /** true = o passo APAGOU a variável (pm.environment.unset). */
  removed?: boolean;
}

/**
 * Variáveis que a linha oferece para editar: as que o passo GRAVOU, primeiro,
 * seguidas das que ele apenas LEU.
 *
 * As gravadas vêm antes porque são as que costumam explicar a falha do passo
 * seguinte; as lidas importam porque a request que quebra por causa de um
 * valor errado raramente é a mesma que o produziu.
 */
function mergeRowVariables(entry: RunEntry): RowVariable[] {
  const out: RowVariable[] = []
  const seen = new Set<string>()

  for (const v of entry.outcome?.variablesSet ?? []) {
    if (seen.has(v.key)) continue
    seen.add(v.key)
    out.push({ key: v.key, phase: v.phase, runValue: v.value, removed: v.removed })
  }
  for (const key of entry.outcome?.usedVariables ?? []) {
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key })
  }
  return out
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Data do último run, curta — o ano só aparece quando não é o atual, porque
// a linha é estreita e "2026" não acrescenta nada no uso do dia a dia.
function formatRunTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: sameYear ? undefined : 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// A maioria das APIs devolve JSON numa linha só, que é ilegível numa caixa
// estreita. Formatar aqui evita ter que copiar a resposta pra outro lugar só
// pra conseguir lê-la.
// Sem passar os valores pelo JSON.parse (ver lib/prettyJson): antes um id
// 98765432109876543210 aparecia como …540000 e 99.90 como 99.9.
// JSON cortado (o snippet tem 2000 caracteres) volta como veio: mostrar o
// texto cru é melhor que esconder a resposta.
function prettyBody(body: string): string {
  const trimmed = body.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return body
  return prettyJsonText(body)
}

// O body cru (template) do passo, quando a request manda body — é o que o
// bloco Payload mostra e o que o rascunho editado substitui.
function rawBodyOf(item: CollectionItem | undefined): string {
  const req = item?.request
  return requestHasBody(req?.bodyType, req?.body) ? req?.body ?? '' : ''
}

// Preferências do Runner que valem entre sessões. localStorage, e não o
// store em arquivo: são bytes, e lê-las é síncrono na abertura do painel —
// esperar I/O pra decidir qual environment mostrar piscaria a tela.
// Abaixo disto as barras de cima e o rodapé não cabem com os resultados.
const MIN_HEIGHT = 460

// Lista e detalhe lado a lado: o mínimo de cada um, em px.
const MIN_LIST = 300
const MIN_DETAIL = 340

// Request e Response lado a lado: a partir desta largura do painel, e o mínimo
// de cada coluna, em px. Mais estreito, ficam um sobre o outro.
const IO_SIDE_BY_SIDE = 700
const MIN_IO_COLUMN = 260

// Bordas e cantos por onde a janela muda de tamanho; o canto de baixo à
// direita é desenhado à parte, com o puxador visível.
const RESIZE_HANDLES: { edge: ResizeEdge; className: string }[] = [
  { edge: 'n', className: 'top-0 left-2 right-2 h-1 cursor-ns-resize' },
  { edge: 's', className: 'bottom-0 left-2 right-2 h-1 cursor-ns-resize' },
  { edge: 'e', className: 'right-0 top-2 bottom-2 w-1 cursor-ew-resize' },
  { edge: 'w', className: 'left-0 top-2 bottom-2 w-1 cursor-ew-resize' },
  { edge: 'nw', className: 'top-0 left-0 h-2.5 w-2.5 cursor-nwse-resize' },
  { edge: 'ne', className: 'top-0 right-0 h-2.5 w-2.5 cursor-nesw-resize' },
  { edge: 'sw', className: 'bottom-0 left-0 h-2.5 w-2.5 cursor-nesw-resize' },
]

// Abas do detalhe ao lado: só as que o passo tem.
// 'io': o que foi e o que voltou, juntos, ocupando o painel inteiro.
type DetailTab = 'tests' | 'io' | 'scripts' | 'vars' | 'logs'
const DETAIL_TAB_LABEL: Record<DetailTab, string> = {
  tests: 'Tests', io: 'Request / Response', scripts: 'Scripts', vars: 'Vars', logs: 'Logs',
}
function detailTabsOf(e: RunEntry, source: CollectionItem | undefined): DetailTab[] {
  const o = e.outcome
  const tabs: DetailTab[] = []
  if ((o?.tests.length ?? 0) > 0 || hasFailureReason(e)) tabs.push('tests')
  if (
    source?.request?.url || o?.resolvedUrl || rawBodyOf(source).trim() || o?.sentBody?.trim() ||
    Object.keys(o?.sentHeaders ?? {}).length > 0 || (o?.fullResponseBody || o?.responseBodySnippet)?.trim()
  ) tabs.push('io')
  if (source?.request) tabs.push('scripts')
  if (mergeRowVariables(e).length > 0) tabs.push('vars')
  if ((o?.logs.length ?? 0) > 0) tabs.push('logs')
  return tabs
}

/** O que o "Run again" repete: os passos (e, com tabela, as linhas) da tela. */
interface RunAgainPlan {
  requestIds: Set<string>
  perRow?: Map<number, Set<string>>
  excludedRows?: Set<number>
  times?: number
}

// A fase que abre na aba Scripts: a que quebrou; senão, a que tem código.
function defaultScriptPhase(
  scripts: { preRequest?: string; postResponse?: string } | undefined,
  scriptError: string | undefined
): 'preRequest' | 'postResponse' {
  if (scriptError) return scriptError.startsWith('Pre-request') ? 'preRequest' : 'postResponse'
  return !scripts?.preRequest?.trim() && scripts?.postResponse?.trim() ? 'postResponse' : 'preRequest'
}

/** gRPC ainda não roda no Runner: falhava na hora e parava o flow ali. */
const runsHere = (r: CollectionItem) => r.protocol !== 'grpc'

/** Espera em fatias: o pedido de parar no meio vale na hora. */
const waitUnless = async (ms: number, stopped: () => boolean) => {
  const until = Date.now() + ms
  while (!stopped() && Date.now() < until) await new Promise(res => setTimeout(res, Math.min(100, until - Date.now())))
}

type ResultFilter = 'all' | 'failed' | 'passed' | 'skipped'
const RESULT_FILTERS: ResultFilter[] = ['all', 'failed', 'passed', 'skipped']
const RESULT_FILTER_LABEL: Record<ResultFilter, string> = { all: 'All', failed: 'Failures', passed: 'Passed', skipped: 'Skipped' }
// Passou = rodou e não falhou; pulado = pm.execution.skipRequest/setNextRequest.
// Os que ainda não rodaram só aparecem em All.
function matchesResultFilter(e: RunEntry, filter: ResultFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'failed') return hasFailureReason(e)
  if (!e.outcome || hasFailureReason(e)) return false
  return filter === 'skipped' ? !!e.outcome.skipped : !e.outcome.skipped
}

const ENV_KEY = 'devflow_runner_env'

function loadRunnerEnvId(): string | null {
  try {
    return localStorage.getItem(ENV_KEY)
  } catch {
    return null
  }
}

// As esperas por passo ficam em runnerOptions (por request, lidas também
// pelo run_collection do MCP).

// Destaque de um instante na linha do pm.test aberta a partir de um teste.
function ensureLineFlashStyle() {
  if (typeof document === 'undefined' || document.getElementById('devflow-test-line-flash')) return
  const style = document.createElement('style')
  style.id = 'devflow-test-line-flash'
  style.textContent = '.devflow-test-line-flash { background: rgba(242, 107, 58, 0.22); transition: background 0.4s; }'
  document.head.appendChild(style)
}

// Linha que veio de uma tabela de dados (run atual ou restaurado).
// Lista longa: o navegador só desenha as linhas à vista. A paleta de cor abre pra
// fora da linha, e aí ela volta a ser desenhada inteira.
const LONG_LIST_ROW = '[content-visibility:auto] [contain-intrinsic-size:auto_36px] has-[[data-reports-open]]:[content-visibility:visible]'

// As iterações começam em 1.
const ISOLATED_JAR = 0

const isRowEntry = (entry: Pick<RunEntry, 'rowIndex' | 'rowLabel'>) => entry.rowIndex !== undefined || !!entry.rowLabel

// Linha do arquivo de dados de uma entrada: o índice guardado (linhas
// escolhidas) ou, em run antigo, a própria iteração.
const rowIndexOf = (entry: Pick<RunEntry, 'rowIndex' | 'iteration'>) => entry.rowIndex ?? entry.iteration - 1

export function CollectionRunnerPanel({
  item, open, onClose, onUpdateRequestScript, onUpdateRequestUrl,
  onOpenTextInNewWindow, onAskAiAboutScript,
}: Props) {
  const { environments, selectedEnvId, patchEnvironmentVariables } = useEnvironment()

  // Passos tirados deste Runner (o X da linha): a request continua na
  // collection — só sai desta lista e dos resultados. O Refresh traz todos de
  // volta. Outra pasta aberta começa sem nenhum removido.
  const [removed, setRemoved] = useState<Set<string>>(() => new Set())
  const [removedFor, setRemovedFor] = useState(item?.id)
  if (removedFor !== item?.id) {
    setRemovedFor(item?.id)
    setRemoved(new Set())
  }
  const allRequests = useMemo(() => (item ? flattenRequests(item.item ?? []) : []), [item])
  const requests = useMemo(() => allRequests.filter(r => !removed.has(r.id)), [allRequests, removed])

  const [checked, setChecked] = useState<Record<string, boolean>>({})
  // "Check variables": os passos marcados contra o environment do run.
  // 'beforeRun' = aberto pelo próprio Run, que achou variável faltando e
  // esperou — o diálogo oferece "Run anyway" com os mesmos valores.
  const [checkVarsMode, setCheckVarsMode] = useState<null | 'check' | 'beforeRun'>(null)
  const [pendingRunOverrides, setPendingRunOverrides] = useState<Record<string, string>>({})
  // O "Run again" que o Check variables segurou (null = o Run normal).
  const [pendingAgain, setPendingAgain] = useState<RunAgainPlan | null>(null)
  const checkedRequests = useMemo(() => requests.filter(r => checked[r.id]), [requests, checked])
  // O que cada passo marcado recebe de um passo anterior (o {{orderId}} que o
  // Order cria): o checklist não o pinta de vermelho, como o Check variables.
  const setBeforeByRequest = useMemo(() => variablesSetBefore(checkedRequests), [checkedRequests])
  const [iterations, setIterations] = useState(1)
  // O que está digitado no campo: apagar pra digitar outro número voltava a 1
  // na hora (e "5" virava "15"). Vazio enquanto se digita; o run usa o último
  // número válido, e ao sair do campo ele volta a mostrá-lo.
  const [iterationsText, setIterationsText] = useState<string | null>(null)

  // Tabela de dados: cada linha é uma iteração com suas variáveis.
  // Nasceu de um padrão real — cinco sessões "BPE bloqueio pagamento …"
  // apontando para as MESMAS cinco requests, duplicadas só pra variar um
  // campo (ver lib/runnerData.ts).
  const [dataSet, setDataSet] = useState<DataSet | null>(null)
  const [dataFileName, setDataFileName] = useState('')
  const [dataError, setDataError] = useState<string | null>(null)
  const [delayMs, setDelayMs] = useState(0)
  const [selectedRunEnvId, setRunEnvId] = useState<string | null>(null)
  // O environment escolhido só vale se ainda existir: trocar de workspace ou
  // apagar o environment com o Runner aberto deixava um id morto — o seletor
  // mostrava "No Environment", mas as caixas de variável seguiam ligadas e
  // gravavam num environment que não existe (a edição sumia). Com outros
  // environments na lista, cai no do app (ou em nenhum), como ao abrir.
  const chosenEnvId = selectedRunEnvId && environments.some(e => e.id === selectedRunEnvId) ? selectedRunEnvId : null
  if (open && selectedRunEnvId && !chosenEnvId && environments.length > 0) {
    setRunEnvId(selectedEnvId && environments.some(e => e.id === selectedEnvId) ? selectedEnvId : null)
  }

  // ── "Run again in…": o mesmo run em outro environment ───────────────────
  //
  // compareBase é o run de referência; o que está na tela (entries) é o
  // segundo, que rodou em compareEnvId. Enquanto os dois estão na tela, o
  // environment do painel é o do segundo — as caixas de variável, o Send e o
  // Run from here dele têm que ler e gravar lá. A escolha da pessoa
  // (chosenEnvId) não muda, nem a que fica guardada pra próxima abertura.
  //
  // Se o environment do segundo for apagado, fica SEM nenhum: cair no
  // escolhido mandaria o Run from here pro environment do primeiro run.
  const [compareBase, setCompareBase] = useState<StoredRun | null>(null)
  const [compareEnvId, setCompareEnvId] = useState<string | null>(null)
  const [resultView, setResultView] = useState<'results' | 'compare'>('results')
  const [runAgainInOpen, setRunAgainInOpen] = useState(false)
  // "Run and compare…": escolher os dois environments antes de rodar. Enquanto
  // o primeiro roda, pairNextEnvId é onde o segundo vai rodar em seguida.
  const [runPairOpen, setRunPairOpen] = useState(false)
  const [pairNextEnvId, setPairNextEnvId] = useState<string | null>(null)
  // Pote de cookies do run que está na tela (ver RunCookieJarState em lib.rs):
  // próprio no segundo run e nos dois do "Run and compare…". Vazio = o do app.
  const compareJarRef = useRef<string>('')
  // Tabela de dados: um pote por linha (iteração), como as variáveis. A sessão
  // que um caso abriu não pode fazer o seguinte passar, ou falhar. Isolado sem
  // tabela: um pro run inteiro (ISOLATED_JAR).
  const rowJarsRef = useRef(new Map<number, string>())
  const startJars = (compareJar: string) => {
    compareJarRef.current = compareJar
    rowJarsRef.current = new Map()
  }
  /** Os cookies com que o passo sai; `runJar` = o pote do run comparado. */
  const jarOf = (entry: RunEntry, runJar: string | undefined, isolated: boolean) => {
    if (!isRowEntry(entry) && (runJar || !isolated)) return { cookieJar: runJar }
    const key = isRowEntry(entry) ? entry.iteration : ISOLATED_JAR
    const jar = rowJarsRef.current.get(key) ?? crypto.randomUUID()
    rowJarsRef.current.set(key, jar)
    // Comparando, os dois lados começam sem cookie nenhum.
    return { cookieJar: jar, cookieJarFromApp: !runJar }
  }
  // Passos abertos na comparação: ficam aqui pra ir a Results e voltar sem
  // perder o lugar.
  const [compareOpenKeys, setCompareOpenKeys] = useState<Set<string>>(new Set())
  const leaveCompare = () => {
    setCompareOpenKeys(new Set())
    startJars('')
    setCompareBase(null)
    setCompareEnvId(null)
    setResultView('results')
    setRunAgainInOpen(false)
    setRunPairOpen(false)
    setPairNextEnvId(null)
  }
  // Passo tirado da lista (o X) sai dos dois lados.
  const comparedEntries = useMemo(
    () => (compareBase?.entries ?? []).filter(e => !removed.has(e.itemId)),
    [compareBase, removed]
  )
  const runEnvId = compareBase ? (environments.some(e => e.id === compareEnvId) ? compareEnvId : null) : chosenEnvId

  // Espera por passo, sobrepondo a global. Guardada por collection: "esperar
  // 3s depois do Checkout" é propriedade DAQUELE fluxo, e ter que redigitar
  // a cada abertura é o que faria ninguém usar.
  const [stepDelays, setStepDelays] = useState<Record<string, number>>({})

  // Só grava depois que o painel carregou o que estava guardado. Sem isso, o
  // primeiro render (com os defaults vazios) sobrescreveria o que havia.
  const hydratedRef = useRef(false)

  const setStepDelay = (requestId: string, value: number) =>
    setStepDelays(prev => ({ ...prev, [requestId]: value }))

  const clearStepDelay = (requestId: string) =>
    setStepDelays(prev =>
      Object.fromEntries(Object.entries(prev).filter(([id]) => id !== requestId))
    )
  // Opções que valem entre sessões (e que o run_collection do MCP também lê):
  // parar na falha, refazer falha de infraestrutura, rodar isolado.
  const [options, setOptionsState] = useState<RunnerOptions>(() => loadRunnerOptions())
  const setOptions = (patch: Partial<RunnerOptions>) =>
    setOptionsState(prev => {
      const next = { ...prev, ...patch }
      saveRunnerOptions(next)
      return next
    })
  // Passos de limpeza desta collection ("Always run").
  const [alwaysRun, setAlwaysRunState] = useState<Set<string>>(new Set())
  // O segundo run de uma comparação é sempre isolado: nada dele vai pro
  // environment (menos o token de um passo de token).
  const isolatedRun = options.isolated || compareBase !== null
  const toggleAlwaysRun = (requestId: string) =>
    setAlwaysRunState(prev => {
      const next = new Set(prev)
      if (next.has(requestId)) next.delete(requestId)
      else next.add(requestId)
      saveAlwaysRun(next)
      return next
    })
  // Linhas do arquivo de dados deixadas de fora deste run (índices no arquivo).
  const [excludedRows, setExcludedRows] = useState<Set<number>>(new Set())
  const [rowsPickerOpen, setRowsPickerOpen] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [optionsSide, setOptionsSide] = useState<PopoverSide>('left')
  // A tabela de dados é DESTA pasta: o painel fica montado, e abrir o Runner
  // em outra pasta rodava as requests dela uma vez por linha do arquivo da
  // anterior. Reabrir a mesma pasta mantém o arquivo (fechar passa por
  // item null, que não conta como troca).
  // Resultados: só falhas e busca por nome.
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all')
  const [resultQuery, setResultQuery] = useState('')
  const [dataFor, setDataFor] = useState(item?.id)
  if (item?.id && dataFor !== item.id) {
    setDataFor(item.id)
    if (dataFor !== undefined) {
      setDataSet(null)
      setDataFileName('')
      setDataError(null)
      setExcludedRows(new Set())
      setRowsPickerOpen(false)
      // Também são do run DAQUELA pasta: as iterações (5 de lá viravam 5
      // reservas aqui sem ninguém pedir) e o filtro/busca dos resultados
      // ("Failures" ligado escondia todas as linhas de um run que passou).
      setIterations(1)
      setIterationsText(null)
      setResultFilter('all')
      setResultQuery('')
    }
  }
  // Request que aparece na pasta com o Runner aberto (criada pelo agente ou
  // na árvore) entra marcada, como as outras ao abrir — antes ficava de fora
  // do Run sem aviso. Só as que nunca tiveram marca: a desmarcada continua.
  if (open && requests.some(r => !(r.id in checked))) {
    setChecked(prev => {
      const missing = requests.filter(r => !(r.id in prev))
      return missing.length ? { ...prev, ...Object.fromEntries(missing.map(r => [r.id, runsHere(r)])) } : prev
    })
  }
  // O run que estava na tela antes deste — pra mostrar o que mudou.
  const [previousRun, setPreviousRun] = useState<PreviousRun | null>(null)
  // Por que o run parou antes do fim (Stop on failure), pra dizer na tela.
  // Um nome por parada ("Flow / Pay"); com linhas de dados ele se repete.
  const [stoppedOnFailure, setStoppedOnFailure] = useState<string[] | null>(null)
  // Aquele run parou inteiro ("Stop entire run"): a opção pode mudar depois.
  const [stoppedEntireRun, setStoppedEntireRun] = useState(false)
  // O run da tela terminou num Stop: oferece rodar a limpeza que faltou.
  const [stoppedByUser, setStoppedByUser] = useState(false)
  // Um run desta pasta feito por fora (o agente, pelo MCP) com o Runner aberto:
  // o que está na tela ficou velho. Guardar por cima dele — remover ou reenviar
  // um passo do antigo — apagava o run novo, e o get_last_run respondia sobre o
  // antigo. O ref é pra quem grava; o estado, pra faixa que oferece carregá-lo.
  const newerRunRef = useRef<StoredRun | null>(null)
  const [newerRun, setNewerRunState] = useState<StoredRun | null>(null)
  const setNewerRun = (run: StoredRun | null) => {
    newerRunRef.current = run
    setNewerRunState(run)
  }
  const [ownRuns] = useState(() => new WeakSet<StoredRun>())
  // Pelo id: o objeto da pasta muda a cada edição na árvore.
  const itemId = item?.id
  /** Grava o run da tela. `edited`: é o já guardado com uma mudança, e não um run novo. */
  const storeRun = (run: StoredRun, edited = false) => {
    if (edited && newerRunRef.current) return
    ownRuns.add(run)
    if (!edited) setNewerRun(null)
    void saveLastRun(run)
  }
  useEffect(() => {
    if (!open || !itemId) return
    const off = onRunStored(run => {
      if (run.collectionId !== itemId || ownRuns.has(run)) return
      newerRunRef.current = run
      setNewerRunState(run)
    })
    return () => {
      off()
      newerRunRef.current = null
      setNewerRunState(null)
    }
  }, [open, itemId, ownRuns])
  // Resultados: só falhas, busca por nome, painel de variáveis, linha com foco
  // do teclado (↑↓ Enter).
  // (resultFilter e resultQuery ficam lá em cima, com a troca de pasta.)
  const [showVariables, setShowVariables] = useState(false)
  // Modal de fim de run, com a mesma tabela — pedido separado do toggle
  // acima (que fica no topo da lista, nem sempre visível quando o run acaba).
  const [showVariablesModal, setShowVariablesModal] = useState(false)
  const [focusedEntryId, setFocusedEntryId] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  // Pasta com flows dentro (subpastas do primeiro nível): agrupa o resultado
  // por flow, e o Stop on failure para só o flow que falhou.
  const flowGroups = useMemo(() => flowGroupsOf(item), [item])
  const multiFlow = distinctFlows(flowGroups) > 1
  // O flow de um passo nos relatórios (JUnit, HTML, Export, Copy failures):
  // com vários, "POST 01 - Token v1" existe em cada cenário.
  const flowNameOf = (e: RunEntry) => (multiFlow ? flowGroups.get(e.itemId)?.name : undefined)

  const [entries, setEntries] = useState<RunEntry[]>([])
  const [running, setRunning] = useState(false)
  const stopRef = useRef(false)
  // Id do envio em andamento — o Stop manda o Rust interromper ele.
  const currentRequestIdRef = useRef<string | null>(null)

  // ── Pause/Resume ────────────────────────────────────────────────────────
  //
  // Diferente do Stop, o Pause não cancela a request em andamento — ela
  // termina normalmente, e o laço só não começa a próxima. Tudo que o laço
  // precisa pra continuar de onde parou (as entries da iteração atual, o
  // environment já atualizado pelas requests anteriores, a seleção de
  // linhas/requests congelada no momento do Run) fica neste ref: variáveis
  // locais de handleRun somem quando a função retorna no Pause, então não
  // dá pra confiar nelas pro Resume continuar depois.
  const [paused, setPaused] = useState(false)
  const pauseRef = useRef(false)
  // Pause clicado e ainda não em vigor: a request no ar termina primeiro, e
  // sem mostrar o pedido parecia que o clique não tinha pegado.
  const [pausing, setPausing] = useState(false)
  // Estado (não ref): o rótulo "Paused · X/Y" lê este valor durante o render,
  // e refs não podem ser lidas aí (ver react-hooks/refs).
  const [pausedAtIndex, setPausedAtIndex] = useState(0)
  const runContextRef = useRef<{
    runEntries: RunEntry[];
    selected: CollectionItem[];
    envId: string | null;
    baseEnvMap: Record<string, string>;
    rows: Record<string, string>[] | null;
    environmentName: string | undefined;
    runStartedAt: string;
    envMap: Record<string, string>;
    finalized: Map<string, RunEntry>;
    options: RunnerOptions;
    alwaysRun: Set<string>;
    flowGroups: Map<string, FlowGroup>;
    /** Environment salvo no momento do Pause (pro Resume isolado). */
    envAtPause?: Record<string, string>;
    /** O que o run mandou gravar no environment desde o último Pause
     *  (key → valor; null = apagada). A gravação só aparece em
     *  `environments` depois do render: sem isto a foto do Pause não tinha o
     *  que o último passo gravou, e o Resume tomava isso por edição da pessoa
     *  (levando o paymentId da linha 1 pra base das linhas seguintes). */
    runWrites?: Record<string, string | null>;
    /** Pasta do run — o fechamento grava o run mesmo com o painel já sem `item`. */
    collection: { id: string; name: string };
    /** Variáveis que a pessoa editou com o run no ar (key → valor): o laço
     *  as aplica antes do próximo passo. */
    liveEdits?: Record<string, string>;
    /** O que faltava da espera depois de um passo quando o Pause a
     *  interrompeu — o Resume espera isso antes do próximo passo. */
    resumeWaitMs?: number;
    /** De qual linha de dados é o envMap guardado no Pause. */
    envIteration?: number;
    /** finishRun já fechou este run. */
    finished?: boolean;
    /** "Run again in…": o run com que este é comparado, e os cookies só dele. */
    compareBase?: StoredRun;
    cookieJar?: string;
    /** Ao terminar, abre a comparação. */
    showCompare?: boolean;
    /** "Run and compare…": terminando por inteiro, os mesmos passos rodam aqui. */
    thenRunIn?: string;
    /** Partiu de um run guardado incompleto (linhas cortadas pra caber). */
    truncated?: boolean;
  } | null>(null)
  // Requests de AGORA dentro do laço (closure longa): script, URL e "Add as
  // expected" editados durante um Pause têm que valer no Resume — antes ele
  // seguia a cópia tirada no Run.
  const requestsRef = useRef(requests)
  useEffect(() => {
    requestsRef.current = requests
  }, [requests])
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  // Layout dos resultados: 'side' = lista à esquerda e o passo escolhido à
  // direita (abrir um passo não empurra a lista); 'inline' = a linha abre no
  // lugar, como antes. Fica salvo.
  const [layout, setLayoutState] = useState<RunnerLayout>(() => loadRunnerLayout())
  const setLayout = (next: RunnerLayout) => {
    setLayoutState(next)
    saveRunnerLayout(next)
  }
  const [detailId, setDetailId] = useState<string | null>(null)
  // Espelho pro fim do run, que roda com a tela de quando ele começou.
  const detailIdRef = useRef<string | null>(null)
  useEffect(() => {
    detailIdRef.current = detailId
  }, [detailId])
  // A aba escolhida vale pros próximos passos abertos (olhar a Response de
  // um por um); quando o passo não tem a aba, cai na padrão dele.
  const [detailTab, setDetailTab] = useState<DetailTab | null>(null)
  const [detailEl, setDetailEl] = useState<HTMLDivElement | null>(null)
  // Altura do painel do detalhe: a Response ocupa o que houver, senão
  // aumentar a janela só aumentava o vazio embaixo dela.
  const [detailHeight, setDetailHeight] = useState(0)
  const [detailWidth, setDetailWidth] = useState(0)
  // Aba Request / Response: os dois, ou só um (fica salvo). Lado a lado, a
  // divisória entre eles muda a largura de cada coluna.
  const [ioView, setIoViewState] = useState<RunnerIoView>(() => loadRunnerIoView())
  const setIoView = (view: RunnerIoView) => {
    setIoViewState(view)
    saveRunnerIoView(view)
  }
  const ioSplit = useSplitRatio('devflow_runner_io_split', 0.5, { minLeft: MIN_IO_COLUMN, minRight: MIN_IO_COLUMN })
  // Antes de pintar (layout effect): medindo só no primeiro aviso do observer, o
  // painel nascia empilhado e pulava pras colunas.
  useLayoutEffect(() => {
    if (!detailEl) return
    const measure = () => {
      setDetailHeight(detailEl.clientHeight)
      // offsetWidth: sem a barra de rolagem, que entra e sai com o layout.
      setDetailWidth(detailEl.offsetWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(detailEl)
    return () => observer.disconnect()
  }, [detailEl])
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedBodyId, setCopiedBodyId] = useState<string | null>(null)
  const [copiedReport, setCopiedReport] = useState(false)
  // Quando preenchido, o que está na tela veio do armazenamento, não desta
  // sessão — o painel precisa dizer isso, senão um resultado de ontem passa
  // por recém-executado.
  const [restoredAt, setRestoredAt] = useState<string | null>(null)
  const [restoredTruncated, setRestoredTruncated] = useState(false)
  // Quando e contra qual environment o run que está na tela rodou — vai pro
  // export. Guardado à parte porque o seletor de environment pode ter mudado
  // depois do run.
  const [runMeta, setRunMeta] = useState<{ startedAt?: string; finishedAt?: string; environmentName?: string; environmentId?: string | null; isolated?: boolean }>({})
  const drag = useDraggableDialog()

  // ── Edição das variáveis que o run gravou ──────────────────────────────
  //
  // O caso: o fluxo falhou por causa de um valor que um script extraiu
  // (recordLocator, quoteNumber...). Antes era preciso abrir o painel de
  // Environment, achar a variável no meio das outras e voltar — com o Runner
  // mostrando exatamente quais foram, editar aqui tira o caminho inteiro.
  //
  // O rascunho é por linha (`entryId:key`), e não por key: a mesma variável
  // pode aparecer em vários passos, e um rascunho global faria o que você
  // digita num deles aparecer nos outros.
  const [varDrafts, setVarDrafts] = useState<Record<string, string | undefined>>({})
  const [savedVarKey, setSavedVarKey] = useState<string | null>(null)

  // Variáveis gravadas agora há pouco que o `environments` da tela ainda não
  // mostra (ver noteLiveEdit). Some quando ele muda: aí já tem os valores.
  const freshEditsRef = useRef<Record<string, string>>({})
  // O environment salvo de quando o último run (Run / Run from here) começou.
  // Isolado, refazer um passo parte do que o passo anterior deixou no run —
  // e por cima vai só o que a pessoa mudou no environment DEPOIS disso (antes
  // a variável corrigida depois do run não valia no Run from here/Send).
  const runStartEnvRef = useRef<Record<string, string> | null>(null)
  //
  // Run restaurado (Runner reaberto): a foto do início não vai pro disco. Aí
  // as variáveis que NENHUM passo do run gravou — nem as colunas da tabela de
  // dados — vêm do environment atual (é onde está a correção); as que o run
  // gravou (token, ids) seguem vindo dele.
  const keepRunWrites = (fromRun: Record<string, string>, currentSaved: Record<string, string>) => {
    const keep = new Set<string>(dataSet?.columns ?? [])
    for (const e of entries) for (const v of e.outcome?.variablesSet ?? []) keep.add(v.key)
    const merged = { ...fromRun }
    for (const [key, value] of Object.entries(currentSaved)) if (!keep.has(key)) merged[key] = value
    return merged
  }
  const isolatedStartEnv = (fromRun: Record<string, string>, currentSaved: Record<string, string>) =>
    runStartEnvRef.current ? applyEnvChanges(fromRun, runStartEnvRef.current, currentSaved) : keepRunWrites(fromRun, currentSaved)
  // Tabela de dados SEM Isolated, refazendo do meio de uma linha: o
  // environment salvo tem o que a ÚLTIMA linha gravou (cada passo grava nele)
  // — partir dele mandava o orderId da linha 3 no Pay da linha 2. O que o run
  // grava (e as colunas) vem do passo anterior da MESMA linha; o resto, do
  // environment atual.
  /**
   * O passo de quem se parte pra refazer o de `index`: o último ANTES dele que
   * rodou. O vizinho na lista pode estar pendente (o flow anterior parou numa
   * falha): partindo dele, o passo saía sem o token que o run já tinha obtido.
   */
  const lastRanBefore = (index: number): RunEntry | undefined => {
    for (let i = index - 1; i >= 0; i--) if (entries[i].outcome) return entries[i]
    return undefined
  }
  const startEnvFor = (
    entry: RunEntry,
    previousEntry: RunEntry | undefined,
    baseEnvMap: Record<string, string>,
    row: Record<string, string> | undefined,
    isolated = isolatedRun
  ) => {
    const fromRun = previousEntry?.outcome?.envAfter
    if (fromRun && isolated && (!isRowEntry(entry) || previousEntry!.iteration === entry.iteration)) {
      return isolatedStartEnv(fromRun, baseEnvMap)
    }
    if (fromRun && row && isRowEntry(entry) && previousEntry!.iteration === entry.iteration) {
      return keepRunWrites(fromRun, baseEnvMap)
    }
    return row ? envForRow(baseEnvMap, row) : baseEnvMap
  }
  useEffect(() => {
    freshEditsRef.current = {}
  }, [environments])
  // Espelho síncrono dos rascunhos: o Ctrl+Enter os grava antes de rodar, e o
  // blur que vem depois (o campo some quando o run começa) não pode gravar de
  // novo o que já foi.
  const varDraftsRef = useRef<Record<string, string | undefined>>({})
  const setVarDraft = (draftKey: string, value: string | undefined) => {
    varDraftsRef.current = { ...varDraftsRef.current, [draftKey]: value }
    setVarDrafts(prev => ({ ...prev, [draftKey]: value }))
  }
  // Passos abertos no checklist (antes de rodar): as variáveis que a request
  // usa e o payload, editáveis sem precisar executar primeiro.
  const [setupOpenIds, setSetupOpenIds] = useState<Set<string>>(new Set())
  const toggleSetupOpen = (requestId: string) =>
    setSetupOpenIds(prev => {
      const next = new Set(prev)
      if (next.has(requestId)) next.delete(requestId)
      else next.add(requestId)
      return next
    })

  // Qual fase (Pre-request/Post-response) a seção Scripts mostra, por linha
  // — igual ao rascunho de variável acima, tem que ser por `entry.id`
  // porque várias linhas podem estar expandidas ao mesmo tempo.
  const [scriptTabByEntry, setScriptTabByEntry] = useState<Record<string, 'preRequest' | 'postResponse'>>({})
  // Seção Scripts aberta por linha (controlada: o clique num teste a abre).
  const [scriptsOpenIds, setScriptsOpenIds] = useState<Set<string>>(new Set())
  // Editor de script de cada linha (`entryId:fase`) e a linha a mostrar quando
  // ele montar — o clique num teste pode chegar antes do Monaco carregar.
  const rowScriptEditors = useRef(new Map<string, MonacoEditorNS.IStandaloneCodeEditor>())
  const pendingScriptLine = useRef(new Map<string, number>())

  const revealRowScriptLine = (key: string) => {
    const ed = rowScriptEditors.current.get(key)
    const line = pendingScriptLine.current.get(key)
    if (!ed || line === undefined) return
    pendingScriptLine.current.delete(key)
    requestAnimationFrame(() => {
      const model = ed.getModel()
      if (!model) return
      const target = Math.min(Math.max(1, line), model.getLineCount())
      ed.layout()
      ed.revealLineInCenter(target)
      ed.setSelection({ startLineNumber: target, startColumn: 1, endLineNumber: target, endColumn: model.getLineMaxColumn(target) })
      ensureLineFlashStyle()
      const ids = ed.deltaDecorations([], [
        { range: { startLineNumber: target, startColumn: 1, endLineNumber: target, endColumn: 1 }, options: { isWholeLine: true, className: 'devflow-test-line-flash' } },
      ])
      setTimeout(() => ed.deltaDecorations(ids, []), 1800)
      ed.focus()
    })
  }

  // Clique num teste: abre a seção Scripts da linha no script certo
  // (Pre-request ou Post-response), rola até o pm.test e o destaca — pra
  // editar ali mesmo, sem sair do Runner.
  const openTestInScript = (entry: RunEntry, testIndex: number) => {
    const tests = entry.outcome?.tests ?? []
    const test = tests[testIndex]
    if (!test) return
    const scripts = requests.find(r => r.id === entry.itemId)?.request?.scripts
    const occurrence = tests.slice(0, testIndex).filter(t => t.name === test.name).length
    const location = findTestInScripts(scripts, test.name, occurrence)
    const phase = location?.phase ?? (test.phase === 'pre-request' ? 'preRequest' : 'postResponse')
    setExpandedIds(prev => new Set(prev).add(entry.id))
    setDetailId(entry.id)
    setDetailTab('scripts')
    setScriptsOpenIds(prev => new Set(prev).add(entry.id))
    setScriptTabByEntry(prev => ({ ...prev, [entry.id]: phase }))
    const key = `${entry.id}:${phase}`
    if (location) pendingScriptLine.current.set(key, location.line)
    else {
      toast.info(`Couldn't find pm.test("${test.name}") in the scripts`, {
        description: 'Its name is probably built while the script runs — opened the script anyway.',
      })
    }
    revealRowScriptLine(key)
    setTimeout(() => {
      document.getElementById(`runner-scripts-${entry.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 60)
  }
  // Payload entra CRU por padrão (ver o comentário no bloco de Payload) e
  // Response entra bonito por padrão (prettyBody já roda sempre) — o botão
  // de cada um inverte só o próprio lado, por isso dois mapas separados.
  const [payloadPrettyIds, setPayloadPrettyIds] = useState<Set<string>>(new Set())

  // "Add as expected" na resposta de um passo: igual ao do painel de resposta
  // da request — status, campos do topo e código de erro do body viram testes
  // no Post-response DESTA request (clicar de novo troca o bloco).
  // "Add as expected" numa linha de dados: o primeiro clique só avisa.
  const [confirmExpectedFor, setConfirmExpectedFor] = useState<string | null>(null)
  // O mesmo pro "Accept as expected" de um teste (chave: linha + nome do teste).
  const [confirmAcceptFor, setConfirmAcceptFor] = useState<string | null>(null)
  // E pro "Discard": apaga o run (inclusive o salvo em disco) sem desfazer —
  // só um botão no rodapé do painel, perto de outros sempre visíveis.
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  /**
   * O botão "Add as expected" de um passo. Fica no bloco RESPONSE; quando a
   * resposta não tem corpo (204, um DELETE), no bloco da URL — só com o teste
   * de status.
   */
  const addExpectedButton = (entry: RunEntry, body: string, truncated: boolean, postResponse: string | undefined) => {
    if (!onUpdateRequestScript || entry.outcome?.httpStatus === undefined) return null
    const status = entry.outcome.httpStatus
    const confirming = confirmExpectedFor === entry.id
    return (
      <button
        onClick={e => {
          e.stopPropagation()
          // Com arquivo de dados, o script é o mesmo pra todas as linhas: o
          // esperado DESTA linha valeria pra todas (e as outras falhariam).
          // Pede um segundo clique de confirmação.
          if (entry.rowIndex !== undefined && !confirming) {
            setConfirmExpectedFor(entry.id)
            return
          }
          setConfirmExpectedFor(null)
          addResponseAsExpected(entry.itemId, status, body, postResponse)
        }}
        onBlur={() => setConfirmExpectedFor(prev => (prev === entry.id ? null : prev))}
        disabled={truncated}
        title={
          truncated
            ? body.trim()
              ? 'Only part of this response was kept — send the request to add it as expected'
              : 'The body of this response was not kept in the stored run — send the request again to add it as expected'
            : entry.rowIndex !== undefined
              ? 'Add as expected: the Post-response script is shared by every data row — the expected status and error code of THIS row would apply to all of them'
              : body.trim()
                ? "Add as expected: writes tests for this status, the response fields and the error code in this request's Post-response script"
                : `Add as expected: the response has no body — writes the "Status code is ${status}" test in this request's Post-response script`
        }
        className={`ml-auto flex items-center gap-1 text-[10px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
          confirming ? 'text-amber-400 hover:text-amber-300' : 'text-pm-text-muted hover:text-pm-text'
        }`}
      >
        <ListChecks size={11} /> {confirming ? 'Applies to every data row — click to confirm' : 'Add as expected'}
      </button>
    )
  }
  const addResponseAsExpected = (requestId: string, status: number, body: string, current: string | undefined) => {
    if (!onUpdateRequestScript) return
    let parsed: unknown = body
    try {
      parsed = JSON.parse(body)
    } catch {
      /* texto: fica como veio */
    }
    onUpdateRequestScript(requestId, 'postResponse', withExpectedResponse(current ?? '', expectedResponseTests(status, parsed)))
    const errors = errorCodesOf(parsed)
    toast.success('Expected response added to the Post-response script', {
      description: `Status ${status}${errors ? ` + ${errors.codes.join(', ')}` : ''}. Run again to check it — clicking again replaces this block.`,
    })
  }
  const [responseRawIds, setResponseRawIds] = useState<Set<string>>(new Set())

  // ── Payload editado só nesta execução ────────────────────────────────────
  //
  // Rascunho do body por REQUEST (itemId), em TEMPLATE — ver payloadOverride.ts
  // para a decisão sobre {{variaveis}}. Nunca vai para a collection: a request
  // salva continua igual. Vale para tudo que roda neste painel — Send, Run
  // from here, Run / Run again e todas as iterações — até Reset, Discard ou
  // fechar o painel.
  //
  // Por request, e não por linha: antes era por entry.id e o Run again
  // descartava o rascunho, então "editar o payload e rodar de novo" saía com
  // o body antigo; e a edição feita na iteração #1 não valia na #2.
  // O ref existe porque o laço de runFrom é uma closure longa: editar outra
  // request enquanto o run anda tem que valer quando o laço chegar nela.
  const [bodyDrafts, setBodyDrafts] = useState<Record<string, string>>({})
  // Environments de AGORA dentro do laço (closure longa): o Pause tira uma
  // foto deles pro Resume isolado saber o que a pessoa editou no meio.
  const environmentsRef = useRef(environments)
  useEffect(() => {
    environmentsRef.current = environments
  }, [environments])
  const bodyDraftsRef = useRef(bodyDrafts)
  useEffect(() => {
    bodyDraftsRef.current = bodyDrafts
  }, [bodyDrafts])
  // Antes de qualquer run, a lista mostra o MESMO layout de depois — cada
  // request ainda não enviada é uma "preview entry" (ver previewEntries)
  // cujo resultado vem daqui: "Run" por request ou por flow, fora do laço
  // principal (`busy`/`entries`), por isso dá pra rodar mais de um ao mesmo
  // tempo e a lista inteira continua na tela.
  type QuickResult =
    | { state: 'running'; startedAt: string; earlier?: RunEntry['earlier'] }
    // Sem horário: passo pulado por um setNextRequest, que não foi enviado.
    | { state: 'success' | 'error'; outcome: RunItemOutcome; startedAt?: string; finishedAt?: string; earlier?: RunEntry['earlier'] }
  const [quickResults, setQuickResults] = useState<Record<string, QuickResult>>({})
  // Envios avulsos no ar, por request: pro Stop (e o fechar do painel)
  // cancelarem. Quem não está mais aqui foi abandonado: o painel fechou.
  const quickSendsRef = useRef<Map<string, { requestId: string; abort: AbortController }>>(new Map())
  const quickBusyNow = () => quickSendsRef.current.size > 0 || flowControlRef.current.size > 0
  const stopQuickSend = (itemId: string) => {
    const send = quickSendsRef.current.get(itemId)
    if (!send) return
    invoke('cancel_http_request', { requestId: send.requestId }).catch(() => {})
    // Alcança também o que não é envio HTTP: login OAuth2, script e espera do Retry.
    send.abort.abort()
  }
  // startedAt/finishedAt: pra linha do tempo (buildWaterfall) mostrar o
  // tempo de cada request, igual na tela de depois do run.
  const quickRunOne = async (
    req: CollectionItem,
    envMap: Record<string, string>,
    earlier: Pick<RunEntry, 'earlier'> = {},
    // Isolado: os cookies deste envio (ou do flow) não vão pro app.
    isolatedJar: string = crypto.randomUUID()
  ): Promise<RunItemOutcome> => {
    const startedAt = new Date().toISOString()
    const send = { requestId: crypto.randomUUID(), abort: new AbortController() }
    const { signal } = send.abort
    quickSendsRef.current.set(req.id, send)
    setQuickResults(prev => ({ ...prev, [req.id]: { state: 'running', startedAt, ...earlier } }))
    let outcome: RunItemOutcome
    try {
      outcome = await runWithRetry(
        () => runCollectionRequest(req, envMap, { requestId: send.requestId, bodyOverride: bodyOverrideFor(req), signal, ...(isolatedRun ? { cookieJar: isolatedJar, cookieJarFromApp: true } : {}) }),
        options.retries,
        { shouldStop: () => signal.aborted, retryPut: options.retryPut, wait: ms => waitUnless(ms, () => signal.aborted) }
      )
    } catch (e) {
      outcome = { itemId: req.id, status: 'error', responseTime: 0, tests: [], envAfter: envMap, errorMessage: String((e as Error)?.message ?? e), logs: [], variablesSet: [] }
    }
    // Painel fechado no meio: o resultado não vale nem na tela nem no environment.
    if (quickSendsRef.current.get(req.id) !== send) return outcome
    quickSendsRef.current.delete(req.id)
    // Parado antes da resposta: nada do envio vai pro environment.
    const cancelled = signal.aborted && outcome.status === 'error' && outcome.errorMessage === REQUEST_CANCELLED
    if (cancelled) outcome = { ...outcome, errorMessage: 'Cancelled (Stop)', envAfter: envMap }
    const finished = { state: outcome.status, outcome, startedAt, finishedAt: new Date().toISOString(), ...earlier }
    setQuickResults(prev => ({ ...prev, [req.id]: finished }))
    if (cancelled) return outcome
    if (runEnvId && !isolatedRun) patchEnvironmentVariables(runEnvId, envMap, outcome.envAfter)
    else if (runEnvId) saveTokenStepVariables(runEnvId, req, envMap, outcome)
    return outcome
  }
  const handleQuickRun = async (req: CollectionItem) => {
    if (quickSendsRef.current.has(req.id)) return
    const baseEnv = environments.find(e => e.id === runEnvId)
    await quickRunOne(req, buildEnvMap(baseEnv?.values))
  }
  // "Run" do cabeçalho do flow: os passos marcados DAQUELE flow, em sequência
  // (um depende do que o anterior grava, ex. login → token → chamada), com as
  // regras do Run de cima: setNextRequest, Stop on failure, limpeza, espera e Retry.
  // shortcut: sem linhas de dados, iterações nem checagem de variável
  // faltando — só o Run de cima (handleRun) tem isso. Upgrade: se o usuário
  // pedir essas opções aqui também.
  // resumeSignal: acorda o loop na hora do Resume/Stop, em vez de ficar
  // sondando (polling) — sem ele, pausar atrasaria o Resume em até o
  // intervalo da sondagem.
  type FlowControl = { stopped: boolean; paused: boolean; itemId: string | null; resumeSignal: (() => void) | null }
  const flowControlRef = useRef<Map<string, FlowControl>>(new Map())
  const [runningFlows, setRunningFlows] = useState<Set<string>>(new Set())
  const [pausedFlows, setPausedFlows] = useState<Set<string>>(new Set())
  const handleFlowQuickRun = async (flowId: string, steps: CollectionItem[]) => {
    // Um passo dele já no ar (▶ da linha) sairia duas vezes.
    if (flowControlRef.current.has(flowId) || steps.some(r => quickSendsRef.current.has(r.id))) return
    const ctrl: FlowControl = { stopped: false, paused: false, itemId: null, resumeSignal: null }
    flowControlRef.current.set(flowId, ctrl)
    setRunningFlows(prev => new Set(prev).add(flowId))
    const baseEnv = environments.find(e => e.id === runEnvId)
    let envMap = buildEnvMap(baseEnv?.values)
    let jumps = 0
    // A última volta de cada passo, pra contar as de um setNextRequest em laço.
    const passes = new Map<string, RunEntry>()
    const notePass = (req: CollectionItem, outcome: RunItemOutcome) => {
      const earlier = earlierPasses(passes.get(req.id))
      passes.set(req.id, { id: req.id, itemId: req.id, iteration: 1, name: req.name, state: outcome.status, outcome, ...earlier })
      return earlier
    }
    const flowJar = crypto.randomUUID()
    const runStep = async (req: CollectionItem) => {
      ctrl.itemId = req.id
      const outcome = await quickRunOne(req, envMap, earlierPasses(passes.get(req.id)), flowJar)
      notePass(req, outcome)
      ctrl.itemId = null
      envMap = outcome.envAfter
      return outcome
    }
    for (let idx = 0; idx < steps.length; idx++) {
      if (ctrl.paused && !ctrl.stopped) await new Promise<void>(resolve => { ctrl.resumeSignal = resolve })
      if (ctrl.stopped) break
      const req = steps[idx]
      const outcome = await runStep(req)
      if (ctrl.stopped) break
      // A mesma regra do Run de cima: falha é da asserção, não do status
      // HTTP cru — um 400 esperado (pm.test) não deve parar o flow.
      const failed = options.stopOnFailure && outcomeFailed(outcome)
      const next = failed ? undefined : outcome.nextRequest
      let target = idx + 1
      let jumpError: string | undefined
      if (next !== undefined) {
        target = nextRequestTarget(steps, idx, next, () => true, r => r.name)
        if (++jumps > MAX_NEXT_REQUEST_JUMPS) jumpError = jumpLoopError
        else if (target === -1) jumpError = jumpTargetError(next)
      }
      if (jumpError) {
        const message = jumpError
        setQuickResults(prev => {
          const q = prev[req.id]
          return !q || q.state === 'running' ? prev : { ...prev, [req.id]: { ...q, outcome: withJumpError(q.outcome, message) } }
        })
      }
      // Encerra o flow (falha ou setNextRequest(null)): dos que faltam, só a
      // limpeza ("Always run") roda. Um salto pra frente só marca os pulados.
      const ends = failed || !!jumpError
      for (let k = idx + 1; k < (ends ? steps.length : target) && !ctrl.stopped; k++) {
        const skipped = steps[k]
        if ((ends || next === null) && alwaysRun.has(skipped.id)) await runStep(skipped)
        else if (!ends) {
          const outcome: RunItemOutcome = {
            itemId: skipped.id, status: 'success', responseTime: 0, tests: [], envAfter: envMap,
            logs: [], variablesSet: [], skipped: true, skipReason: 'setNextRequest',
          }
          const earlier = notePass(skipped, outcome)
          setQuickResults(prev => ({ ...prev, [skipped.id]: { state: 'success', outcome, ...earlier } }))
        }
      }
      if (ends) break
      if (target < steps.length) await waitUnless(stepDelays[req.id] ?? delayMs, () => ctrl.stopped)
      idx = target - 1
    }
    // Painel fechado (e talvez reaberto) no meio: a tela já não é deste run.
    if (flowControlRef.current.get(flowId) !== ctrl) return
    flowControlRef.current.delete(flowId)
    setRunningFlows(prev => { const next = new Set(prev); next.delete(flowId); return next })
    setPausedFlows(prev => { if (!prev.has(flowId)) return prev; const next = new Set(prev); next.delete(flowId); return next })
  }
  const toggleFlowPause = (flowId: string) => {
    const ctrl = flowControlRef.current.get(flowId)
    if (!ctrl) return
    ctrl.paused = !ctrl.paused
    if (!ctrl.paused) { ctrl.resumeSignal?.(); ctrl.resumeSignal = null }
    setPausedFlows(prev => {
      const next = new Set(prev)
      if (ctrl.paused) next.add(flowId)
      else next.delete(flowId)
      return next
    })
  }
  const stopFlowQuickRun = (flowId: string) => {
    const ctrl = flowControlRef.current.get(flowId)
    if (!ctrl) return
    ctrl.stopped = true
    ctrl.paused = false
    ctrl.resumeSignal?.()
    ctrl.resumeSignal = null
    if (ctrl.itemId) stopQuickSend(ctrl.itemId)
    setPausedFlows(prev => { if (!prev.has(flowId)) return prev; const next = new Set(prev); next.delete(flowId); return next })
  }
  // Linha rodando sozinha (reexecução de um passo), fora do laço do run.
  const [stepRunningId, setStepRunningId] = useState<string | null>(null)
  // Inclui os envios avulsos (▶ e Run do flow): o Run de cima mandaria os
  // mesmos passos de novo, com dois laços gravando no mesmo environment.
  const busy = running || stepRunningId !== null || runningFlows.size > 0 ||
    Object.values(quickResults).some(q => q.state === 'running')
  // "Stop send" do passo que roda sozinho (fora do laço do run, que tem o
  // próprio stopRef): o pedido de parar e o id do envio no ar.
  const stepStopRef = useRef(false)
  const stepRequestIdRef = useRef<string | null>(null)
  // O Stop também cancela o login de um passo de token (OAuth2), que não é um
  // envio HTTP com id: um sinal por envio, do run e do passo sozinho.
  const runAbortRef = useRef<AbortController | null>(null)
  const stepAbortRef = useRef<AbortController | null>(null)
  const handleStopStep = () => {
    stepStopRef.current = true
    const requestId = stepRequestIdRef.current
    if (requestId) invoke('cancel_http_request', { requestId }).catch(() => {})
    stepAbortRef.current?.abort()
  }

  const setBodyDraft = (itemId: string, value: string | undefined) =>
    setBodyDrafts(prev => {
      const next = { ...prev }
      if (value === undefined) delete next[itemId]
      else next[itemId] = value
      return next
    })

  const bodyOverrideFor = (reqItem: CollectionItem): string | undefined =>
    effectiveBodyOverride(rawBodyOf(reqItem), bodyDraftsRef.current[reqItem.id])

  const currentEnvValue = (key: string): string | undefined =>
    environments.find(e => e.id === runEnvId)?.values.find(v => v.key === key && v.enabled)?.value

  // Gravação direta de uma variável, sem passar por rascunho — usada pelos
  // chips da URL e do payload, que já têm o próprio campo de edição.
  const commitVariable = (key: string, value: string) => {
    if (!runEnvId) return
    patchEnvironmentVariables(runEnvId, { [key]: currentEnvValue(key) ?? '' }, { [key]: value })
    noteLiveEdit(key, value)
  }

  // Run no ar (o laço segue com a cópia do environment que pegou no início):
  // a variável editada agora vale a partir do próximo passo. Antes gravava no
  // environment, mas os passos seguintes saíam com o valor antigo.
  // Isolado: nada do run vai pro environment — menos o token que um passo de
  // token (login OAuth2) obteve. Ele não é dado do caso, e sem isto cada run
  // isolado abria a janela de login da Microsoft de novo (o passo só
  // reaproveita o token que encontra no environment).
  const saveTokenStepVariables = (
    envId: string,
    request: CollectionItem | undefined,
    before: Record<string, string>,
    outcome: { status: string; variablesSet?: { key: string; value: string; removed?: boolean }[] }
  ) => {
    if (!isTokenStep(request?.request) || outcome.status !== 'success') return undefined
    const changes = (outcome.variablesSet ?? []).filter(v => !v.removed)
    if (changes.length === 0) return undefined
    const patch = {
      before: Object.fromEntries(changes.map(v => [v.key, before[v.key] ?? ''])),
      after: Object.fromEntries(changes.map(v => [v.key, v.value])),
    }
    patchEnvironmentVariables(envId, patch.before, patch.after)
    // O que foi gravado (pra foto do Pause, ver runWrites).
    return patch
  }

  // Anota no run o que ele acabou de mandar gravar no environment (ver runWrites).
  const noteRunWrite = (
    ctx: NonNullable<typeof runContextRef.current>,
    before: Record<string, string>,
    after: Record<string, string>
  ) => {
    const writes = { ...(ctx.runWrites ?? {}) }
    for (const [key, value] of Object.entries(after)) if (before[key] !== value) writes[key] = value
    for (const key of Object.keys(before)) if (!(key in after)) writes[key] = null
    ctx.runWrites = writes
  }

  const noteLiveEdit = (key: string, value: string) => {
    // Também vale pro run que começar agora: o Ctrl+Enter num campo grava (no
    // blur do Enter) e roda no mesmo instante, antes de o environment da tela
    // refletir o valor novo — e o primeiro passo saía com o antigo.
    freshEditsRef.current = { ...freshEditsRef.current, [key]: value }
    const ctx = runContextRef.current
    if (!ctx || ctx.finished || !ctx.envId || ctx.envId !== runEnvId) return
    ctx.liveEdits = { ...(ctx.liveEdits ?? {}), [key]: value }
  }

  const commitVarDraft = (draftKey: string, key: string) => {
    const draft = varDraftsRef.current[draftKey]
    if (draft === undefined) return
    const current = currentEnvValue(key)
    // Sai do rascunho de qualquer forma: mantê-lo faria a caixa parar de
    // acompanhar o environment depois de um run novo.
    setVarDraft(draftKey, undefined)
    if (draft === current || !runEnvId) return

    // patchEnvironmentVariables (e não um setEnvironments direto) porque é ele
    // que respeita a entrada HABILITADA quando a key tem duplicatas — a mesma
    // regra que o resto do app usa.
    patchEnvironmentVariables(runEnvId, { [key]: current ?? '' }, { [key]: draft })
    noteLiveEdit(key, draft)
    setSavedVarKey(draftKey)
    setTimeout(() => setSavedVarKey(prev => (prev === draftKey ? null : prev)), 1200)
  }

  /**
   * Grava agora todo valor digitado nas caixas de variável e ainda não salvo
   * (o campo só grava ao perder o foco) e devolve key → valor, pro run que
   * vai começar já sair com eles. O Ctrl+Enter roda sem tirar o foco do campo:
   * antes o primeiro passo ia com o valor antigo.
   */
  const flushVarDrafts = (): Record<string, string> => {
    const edits: Record<string, string> = {}
    for (const [draftKey, value] of Object.entries(varDraftsRef.current)) {
      if (value === undefined) continue
      // `entryId:key` ou `setup:requestId:key` — o nome da variável não tem ':'.
      const key = draftKey.slice(draftKey.lastIndexOf(':') + 1)
      setVarDraft(draftKey, undefined)
      if (value !== currentEnvValue(key)) edits[key] = value
    }
    if (!runEnvId || Object.keys(edits).length === 0) return {}
    const before = Object.fromEntries(Object.keys(edits).map(key => [key, currentEnvValue(key) ?? '']))
    patchEnvironmentVariables(runEnvId, before, edits)
    for (const [key, value] of Object.entries(edits)) noteLiveEdit(key, value)
    return edits
  }

  const toggleExpanded = (id: string) => {
    if (layout === 'side') {
      setDetailId(prev => (prev === id ? null : id))
      return
    }
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  const copyReason = async (entry: RunEntry) => {
    try {
      await navigator.clipboard.writeText(makeRunRedactor(entries).text(failureReason(entry)))
      setCopiedId(entry.id)
      setTimeout(() => setCopiedId(prev => (prev === entry.id ? null : prev)), 1200)
    } catch (e) { console.log('Copy failure reason error:', e) }
  }

  const copyBody = async (entry: RunEntry) => {
    try {
      // Mesmo corpo que a tela mostra — copiar o snippet enquanto o painel
      // exibe o completo entregaria menos do que está à vista.
      await navigator.clipboard.writeText(
        entry.outcome?.fullResponseBody || entry.outcome?.responseBodySnippet || ''
      )
      setCopiedBodyId(entry.id)
      setTimeout(() => setCopiedBodyId(prev => (prev === entry.id ? null : prev)), 1200)
    } catch (e) { console.log('Copy response body error:', e) }
  }

  const removeStep = (requestId: string) => {
    setRemoved(prev => new Set(prev).add(requestId))
    setEntries(prev => prev.filter(e => e.itemId !== requestId))

    // Run pausado: o Resume segue a lista do contexto do run — o passo sai
    // dela também (senão ele rodava no Resume, mandando a request, sem
    // aparecer na tela), e o ponto de retomada desconta o que saiu antes dele.
    const ctx = runContextRef.current
    if (ctx) {
      const removedBefore = ctx.runEntries.slice(0, pausedAtIndex).filter(e => e.itemId === requestId).length
      ctx.runEntries = ctx.runEntries.filter(e => e.itemId !== requestId)
      for (const [id, done] of [...ctx.finalized]) if (done.itemId === requestId) ctx.finalized.delete(id)
      if (removedBefore > 0) setPausedAtIndex(i => Math.max(0, i - removedBefore))
    }

    // O run guardado (o "Last run" de quando o Runner abre) também perde a
    // linha — senão ela voltava ao reabrir.
    if (item && entries.some(e => e.itemId === requestId)) {
      const remaining = entries.filter(e => e.itemId !== requestId)
      if (remaining.length === 0) {
        if (!newerRunRef.current) void clearLastRun(item.id)
      } else
        storeRun({
          collectionId: item.id,
          collectionName: item.name,
          finishedAt: runMeta.finishedAt ?? restoredAt ?? new Date().toISOString(),
          startedAt: runMeta.startedAt,
          environmentName: runMeta.environmentName,
          environmentId: runMeta.environmentId,
          isolated: runMeta.isolated,
          entries: remaining,
          ...(restoredTruncated ? { truncated: true } : {}),
        }, true)
    }
  }
  /** Refresh: todos os passos da pasta de novo (os removidos voltam), todos marcados. */
  const reloadAllSteps = () => {
    setRemoved(new Set())
    setChecked(Object.fromEntries(allRequests.map(r => [r.id, runsHere(r)])))
  }

  const showStoredRun = (stored: StoredRun, base: StoredRun | null) => {
    setStoppedByUser(false)
    if (base && !stored.truncated) {
      startJars(crypto.randomUUID())
      setCompareBase(base)
      setCompareEnvId(stored.environmentId ?? null)
    }
    setEntries(stored.entries)
    setRestoredAt(stored.finishedAt)
    setRestoredTruncated(!!stored.truncated)
    setRunMeta({
      startedAt: stored.startedAt,
      finishedAt: stored.finishedAt,
      environmentName: stored.environmentName,
      environmentId: stored.environmentId,
      isolated: stored.isolated,
    })
  }
  /** Troca o que está na tela pelo run mais novo, feito por fora. */
  const loadNewerRun = async () => {
    if (!item || busy || paused) return
    const stored = await loadLastRun(item.id)
    if (!stored) return
    const base = await loadCompareBase(item.id, stored.finishedAt)
    if ((runContextRef.current && !runContextRef.current.finished) || quickBusyNow()) return
    leaveCompare()
    runContextRef.current = null
    runStartEnvRef.current = null
    setPreviousRun(null)
    setStoppedOnFailure(null)
    setNewerRun(null)
    showStoredRun(stored, base)
  }

  const discardLastRun = () => {
    // O guardado já é outro, mais novo: descarta só o da tela.
    if (item && !newerRunRef.current) {
      void clearLastRun(item.id)
      void clearCompareBase(item.id)
    }
    leaveCompare()
    setEntries([])
    setRestoredAt(null)
    setRestoredTruncated(false)
    setRunMeta({})
    setPaused(false)
    pauseRef.current = false
    runContextRef.current = null
    setBodyDrafts({})
    runStartEnvRef.current = null
    // A referência do "o que mudou" também: sem isto o run seguinte saía
    // comparado com um run de antes do descartado ("fixed" sem motivo).
    setPreviousRun(null)
    setStoppedOnFailure(null)
    setConfirmDiscard(false)
  }

  useEffect(() => {
    if (!open) return
    setChecked(Object.fromEntries(requests.map(r => [r.id, runsHere(r)])))
    setRunning(false)
    stopRef.current = false
    setPaused(false)
    pauseRef.current = false
    runContextRef.current = null

    // Último environment escolhido AQUI, não o selecionado no app: quem roda
    // a collection costuma rodar sempre contra o mesmo ambiente, e não é
    // necessariamente aquele em que se está editando request.
    //
    // Cai no do app quando o guardado não existe mais (environment apagado,
    // ou puxado de outra máquina) — senão o Runner abriria apontando pra um
    // id morto, que resolve variável nenhuma.
    const remembered = loadRunnerEnvId()
    setRunEnvId(
      remembered && environments.some(e => e.id === remembered)
        ? remembered
        : selectedEnvId ?? null
    )

    setStepDelays(loadStepDelays())
    setAlwaysRunState(loadAlwaysRun())
    setPreviousRun(null)
    setStoppedOnFailure(null)
    leaveCompare()
    hydratedRef.current = true

    // Limpa antes de buscar: a leitura virou assíncrona (arquivo, não
    // localStorage), e sem isto o run da collection ANTERIOR ficaria na tela
    // durante o instante da busca.
    setEntries([])
    setRestoredAt(null)
    setRestoredTruncated(false)
    setRunMeta({})
    // Payload editado vale só para a execução que estava na tela.
    setBodyDrafts({})
    runStartEnvRef.current = null
    setStepRunningId(null)
    setQuickResults({})

    // Restaura o último run em vez de deixar a tela vazia: um fluxo de 12
    // requests encadeadas leva meio minuto, e antes fechar o painel sem
    // copiar o relatório significava ter que rodar tudo de novo pra reler
    // um corpo.
    //
    // `cancelled` evita a corrida de abrir, fechar e abrir outra collection
    // antes da primeira leitura terminar.
    let cancelled = false
    if (item) {
      loadLastRun(item.id)
        .then(async stored => {
          if (cancelled || !stored) return
          // Era um "Run again in…"? Volta com o run de referência — junto, pra
          // tela não mostrar por um instante o environment errado.
          const base = await loadCompareBase(item.id, stored.finishedAt)
          // Com um ▶ ou Run de flow já no ar, trocar a lista esconderia o Stop dele.
          if (cancelled || runContextRef.current || quickBusyNow()) return
          showStoredRun(stored, base)
        })
        .catch(e => console.log('Could not restore the last run:', e))
    }
    return () => {
      cancelled = true
      // Fechar o painel (ou abrir outra pasta) com um run no ar ou pausado:
      // o run para aqui e fica guardado como interrompido. Antes ele seguia
      // mandando requests escondido, e ao reabrir o Run ficava liberado —
      // dois runs juntos gravando no mesmo environment.
      const ctx = runContextRef.current
      if (ctx && !ctx.finished) {
        stopRef.current = true
        pauseRef.current = false
        const requestId = currentRequestIdRef.current
        if (requestId) invoke('cancel_http_request', { requestId }).catch(() => {})
        // O login de um passo de token também (não é um envio com id).
        runAbortRef.current?.abort()
        finishRun()
      }
      // Um passo enviado sozinho também para: senão seguia no ar e gravava
      // no environment com o painel já fechado.
      if (stepRequestIdRef.current) handleStopStep()
      // Idem pros ▶ e pros Run de flow. Tirar dos refs é o que faz o
      // resultado atrasado ser ignorado.
      if (quickBusyNow()) {
        for (const flowId of flowControlRef.current.keys()) stopFlowQuickRun(flowId)
        for (const itemId of quickSendsRef.current.keys()) stopQuickSend(itemId)
        flowControlRef.current.clear()
        quickSendsRef.current.clear()
        setRunningFlows(new Set())
        setPausedFlows(new Set())
        setQuickResults(prev => Object.fromEntries(Object.entries(prev).filter(([, q]) => q.state !== 'running')))
      }
      // Desliga o laço antigo de vez: ele confere se o run ainda é o da tela
      // (a reabertura zera o stopRef).
      runContextRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id])

  // Fechar o painel invalida a hidratação: na próxima abertura tudo é lido
  // de novo, e até lá nada pode gravar por cima.
  useEffect(() => {
    if (!open) hydratedRef.current = false
  }, [open])

  useEffect(() => {
    if (!open || !hydratedRef.current) return
    if (chosenEnvId) safeSetItem(ENV_KEY, chosenEnvId)
    else safeRemoveItem(ENV_KEY)
  }, [open, chosenEnvId])

  useEffect(() => {
    if (!open || !hydratedRef.current) return
    saveStepDelays(stepDelays)
  }, [open, stepDelays])

  const selectedCount = useMemo(
    () => requests.filter(r => checked[r.id]).length,
    [requests, checked]
  )

  // As colunas com valor em todas as linhas que vão rodar: só com essas dá pra
  // contar (ver fullColumns).
  const dataColumns = useMemo(
    () => (dataSet ? fullColumns(dataSet, i => !excludedRows.has(i)) : []),
    [dataSet, excludedRows]
  )

  const toggleAll = (value: boolean) => {
    setChecked(Object.fromEntries(requests.map(r => [r.id, value && runsHere(r)])))
  }

  const handlePickDataFile = async () => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({
      multiple: false,
      filters: [{ name: 'Data file', extensions: ['csv', 'json', 'tsv', 'txt'] }],
    })
    if (typeof picked !== 'string') return

    const { readTextFile } = await import('@tauri-apps/plugin-fs')
    let text: string
    try {
      text = await readTextFile(picked)
    } catch (e) {
      setDataError(`Could not read the file: ${(e as Error).message}`)
      return
    }

    const name = picked.split(/[\\/]/).pop() ?? picked
    const parsed = parseDataFile(text, name)
    if (!parsed.ok) {
      setDataSet(null)
      setDataFileName(name)
      setDataError(parsed.error)
      return
    }

    setDataSet(parsed.data)
    setDataFileName(name)
    setDataError(null)
    setExcludedRows(new Set())
    const missingCells = describeMissingCells(parsed.data)
    if (missingCells) {
      toast.warning('Some rows do not have every column', {
        description: `${missingCells} Those rows use the environment value, if there is one.`,
        duration: 12_000,
      })
    }
  }

  const clearDataFile = () => {
    setExcludedRows(new Set())
    setRowsPickerOpen(false)
    setDataSet(null)
    setDataFileName('')
    setDataError(null)
  }

  // Fecha o run: marca como não-rodando/não-pausado, grava o relatório com o
  // que já tinha rodado (as pendentes ficam 'pending' — ver o comentário mais
  // abaixo) e limpa o runMeta com o horário final. Chamado tanto pelo fim
  // natural/Stop do laço em `runFrom` quanto pelo Stop enquanto PAUSADO, caso
  // em que não há laço nenhum rodando pra chegar nesse ponto sozinho.
  // Devolve o run como ficou guardado.
  const finishRun = (): StoredRun | null => {
    const ctx = runContextRef.current
    if (!ctx || ctx.finished) return null
    ctx.finished = true
    setStoppedByUser(stopRef.current)
    setRunning(false)
    setPaused(false)
    setPausing(false)
    // Pausa pedida no último passo: não há o que segurar. Diz, em vez de o run
    // só terminar como se o clique tivesse se perdido.
    if (pauseRef.current && !stopRef.current && !ctx.thenRunIn) toast('The run finished before it could pause')
    const runFinishedAt = new Date().toISOString()
    setPairNextEnvId(null)
    // Com outro run em seguida, quem avisa é o segundo.
    if (!ctx.thenRunIn || stopRef.current) notifyIfAway(ctx)
    setRunMeta({ startedAt: ctx.runStartedAt, finishedAt: runFinishedAt, environmentName: ctx.environmentName, environmentId: ctx.envId, isolated: ctx.options.isolated })
    if (ctx.showCompare) setResultView('compare')

    // Guarda as linhas que não chegaram a rodar (Pause ou Stop no meio) com o
    // estado 'pending' que tinham: sem isso o placar ao reabrir viraria
    // "10/10" e o run interrompido pareceria completo.
    const stored: StoredRun = {
      collectionId: ctx.collection.id,
      collectionName: ctx.collection.name,
      finishedAt: runFinishedAt,
      startedAt: ctx.runStartedAt,
      environmentName: ctx.environmentName,
      isolated: ctx.options.isolated,
      environmentId: ctx.envId,
      entries: ctx.runEntries.map(e => ctx.finalized.get(e.id) ?? e),
      ...(ctx.truncated ? { truncated: true } : {}),
    }
    // Falhou e nenhum passo está aberto: o detalhe mostra a primeira falha —
    // é o que se vai olhar. (Numa comparação, a tela é a da comparação.)
    const firstFailed = stored.entries.find(hasFailureReason)
    // Depois de um Stop, não: a "falha" costuma ser o passo que a pessoa cancelou.
    if (firstFailed && !ctx.compareBase && !ctx.thenRunIn && !stopRef.current) {
      if (!stored.entries.some(e => e.id === detailIdRef.current)) {
        setDetailId(firstFailed.id)
        // Na aba padrão de uma falha (Tests, onde está o motivo), e não na
        // última que se olhou em outro passo.
        setDetailTab(null)
      }
    }
    if (ctx.collection.id) {
      storeRun(stored)
      if (ctx.compareBase) void saveCompareBase(ctx.collection.id, ctx.compareBase, runFinishedAt)
      else void clearCompareBase(ctx.collection.id)
    }
    return stored
  }

  // Continua o laço do run a partir de `startIdx` — usado tanto pelo Run
  // (sempre com startIdx 0, logo depois de montar runContextRef) quanto pelo
  // Resume (com o índice onde o Pause parou). O contexto todo vem do ref
  // porque, no Pause, esta função RETORNA — as variáveis locais de uma
  // chamada anterior já teriam sumido quando o Resume precisar delas.
  // Espera que Stop (e, se pedido, Pause) interrompem na hora.
  // Devolve quanto faltava quando um Pause a interrompeu (0 se esperou tudo
  // ou se foi o Stop).
  const waitInterruptible = async (ms: number, alsoOnPause = false): Promise<number> => {
    const until = Date.now() + ms
    while (!stopRef.current && !(alsoOnPause && pauseRef.current)) {
      const left = until - Date.now()
      if (left <= 0) return 0
      await new Promise(res => setTimeout(res, Math.min(100, left)))
    }
    return !stopRef.current && alsoOnPause && pauseRef.current ? Math.max(0, until - Date.now()) : 0
  }
  // A espera entre passos de um run: se o Pause a interrompe, o que faltava
  // fica guardado — antes o Resume mandava o passo seguinte na hora, e a
  // espera ("3 s pro pedido assentar") se perdia.
  const waitBetweenSteps = async (ctx: NonNullable<typeof runContextRef.current>, ms: number) => {
    const left = await waitInterruptible(ms, true)
    if (left > 0) ctx.resumeWaitMs = left
  }

  // Um passo do run: refeito em falha de infraestrutura (Retry) e gravado no
  // environment — a não ser no modo isolado, em que o que os scripts gravam
  // vale só pro resto deste run.
  const runOneEntry = async (
    ctx: NonNullable<typeof runContextRef.current>,
    entry: RunEntry,
    envMap: Record<string, string>,
    extra: Partial<RunEntry> = {}
  ): Promise<{ done: RunEntry; envMap: Record<string, string>; cancelled: boolean }> => {
    extra = { ...extra, ...earlierPasses(ctx.finalized.get(entry.id)) }
    setEntries(prev => prev.map(e => (e.id === entry.id ? { ...e, ...extra, state: 'running' } : e)))
    // A request de agora (editada no Pause, por exemplo); a cópia do Run só
    // quando ela saiu da pasta no meio.
    const reqItem =
      requestsRef.current.find(r => r.id === entry.itemId) ?? ctx.selected.find(r => r.id === entry.itemId)
    const startedAt = new Date().toISOString()
    // Run abandonado (painel fechado no meio): o laço antigo não pode mais
    // mexer na tela nem no environment.
    const abandoned = () => runContextRef.current !== ctx
    const errorOutcome = (message: string) => ({
      itemId: entry.itemId, status: 'error' as const, responseTime: 0, tests: [],
      errorMessage: message, envAfter: envMap, logs: [], variablesSet: [],
    })
    // Payload editado no Runner vale também no "Run from here": é o
    // caminho natural de quem mudou o body e quer ver o efeito dali pra frente.
    //
    // A request pode não existir mais (run restaurado de uma request apagada
    // ou movida depois): vira um erro na linha. Antes o laço quebrava aqui e o
    // Runner ficava "rodando" para sempre, sem Stop.
    let outcome: Awaited<ReturnType<typeof runCollectionRequest>>
    if (!reqItem) {
      outcome = errorOutcome('This request is no longer in this folder — it was deleted or moved after this run.')
    } else {
      try {
        outcome = await runWithRetry(
          () => {
            const requestId = crypto.randomUUID()
            currentRequestIdRef.current = requestId
            const abort = new AbortController()
            runAbortRef.current = abort
            return runCollectionRequest(reqItem, envMap, { requestId, bodyOverride: bodyOverrideFor(reqItem), signal: abort.signal, ...jarOf(entry, ctx.cookieJar, ctx.options.isolated) })
          },
          ctx.options.retries,
          { shouldStop: () => stopRef.current || abandoned(), wait: async ms => { await waitInterruptible(ms) }, retryPut: ctx.options.retryPut }
        )
      } catch (e) {
        // runCollectionRequest já transforma falha em outcome de erro; isto é
        // só pro run não ficar preso se algo escapar.
        outcome = errorOutcome(String((e as Error)?.message ?? e))
      }
    }
    const finishedAt = new Date().toISOString()
    if (abandoned()) return { done: { ...entry, ...extra }, envMap, cancelled: true }
    currentRequestIdRef.current = null

    // Interrompida pelo Stop: registra como cancelada e não aplica nada
    // dela no environment (nem o que o pre-request gravou).
    if (stopRef.current && outcome.status === 'error' && outcome.errorMessage === REQUEST_CANCELLED) {
      const cancelled: RunEntry = {
        ...entry,
        ...extra,
        state: 'error',
        startedAt,
        finishedAt,
        environmentId: ctx.envId,
        // Nem o que o Pre-request gravou: a limpeza e o Run from here partem daqui.
        outcome: { ...outcome, errorMessage: 'Cancelled (Stop)', envAfter: envMap },
      }
      ctx.finalized.set(entry.id, cancelled)
      setEntries(prev => prev.map(e => (e.id === entry.id ? cancelled : e)))
      return { done: cancelled, envMap, cancelled: true }
    }

    const done: RunEntry = { ...entry, ...extra, state: outcome.status, outcome, startedAt, finishedAt, environmentId: ctx.envId }
    ctx.finalized.set(entry.id, done)
    const trimmed = dropOldBodies(ctx.finalized, entry.id)
    setEntries(prev => prev.map(e => (e.id === entry.id ? done : trimmed.get(e.id) ?? e)))
    if (ctx.envId && !ctx.options.isolated) {
      patchEnvironmentVariables(ctx.envId, envMap, outcome.envAfter)
      noteRunWrite(ctx, envMap, outcome.envAfter)
    } else if (ctx.envId) {
      const patch = saveTokenStepVariables(ctx.envId, reqItem, envMap, outcome)
      if (patch) noteRunWrite(ctx, patch.before, patch.after)
    }
    return { done, envMap: outcome.envAfter, cancelled: false }
  }

  // Run longo terminou com o app em segundo plano: pisca o ícone na barra de
  // tarefas e deixa um aviso com o placar pra quando a pessoa voltar.
  const notifyIfAway = (ctx: NonNullable<typeof runContextRef.current>) => {
    const tookMs = Date.now() - Date.parse(ctx.runStartedAt)
    if (!(tookMs >= 15_000) || typeof document === 'undefined' || document.hasFocus()) return
    const ran = ctx.runEntries.map(e => ctx.finalized.get(e.id)).filter((e): e is RunEntry => !!e)
    const failedCount = ran.filter(hasFailureReason).length
    const incomplete = ran.length < ctx.runEntries.length
    const title = failedCount > 0
      ? `Run finished · ${failedCount} failed`
      : incomplete ? 'Run stopped before the end' : 'Run finished · all passed'
    const description = `${item?.name ?? 'Collection'} — ${ran.length}/${ctx.runEntries.length} requests`
    if (failedCount > 0) toast.error(title, { description, duration: 30_000 })
    else if (incomplete) toast.warning(title, { description, duration: 30_000 })
    else toast.success(title, { description, duration: 30_000 })
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow, UserAttentionType }) => getCurrentWindow().requestUserAttention(UserAttentionType.Informational))
      .catch(() => {})
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body: description })
    } catch {
      // Sem notificação do sistema: o aviso e o ícone piscando bastam.
    }
  }

  const runFrom = async (startIdx: number) => {
    const ctx = runContextRef.current
    if (!ctx) return
    const { runEntries, rows } = ctx
    let envMap = ctx.envMap
    // Flows independentes no mesmo run: a falha de um não impede os outros.
    const flowOf = (e: RunEntry) => ctx.flowGroups.get(e.itemId)?.id ?? ''
    const multiFlowRun = new Set(runEntries.map(flowOf)).size > 1
    // A unidade que um passo encerra ou em que salta: a iteração e, com vários
    // flows, o flow dele — os outros flows são independentes. Um passo solto
    // na raiz é do run inteiro (ver makeSameUnit).
    const sameUnit = makeSameUnit<RunEntry>(flowOf, multiFlowRun, (a, b) => a.iteration === b.iteration)
    const isCleanupOf = (e: RunEntry, of: RunEntry) => ctx.alwaysRun.has(e.itemId) && cleanupBelongs(flowOf, multiFlowRun, e, of)
    // pm.execution.setNextRequest: um laço sem fim de saltos vira falha. A
    // conta é POR ITERAÇÃO (cada linha da tabela é uma): somada no run
    // inteiro, 50 iterações de um flow que salta em cada passo passavam de
    // 200 e o run parava no meio como "loop". Um laço de verdade fica preso
    // numa iteração só — e continua pego.
    let jumps = 0
    let jumpsIteration: number | undefined
    // De qual linha (iteração) é o envMap. Resume / Run from here no meio de
    // uma linha: o envMap que chega já é dela (o do passo anterior).
    // O Resume traz a dela: num salto de volta ao 1º passo (polling), o passo
    // anterior na lista é de outra linha, ou nem existe.
    let envIteration: number | undefined = ctx.envIteration ?? (startIdx > 0 ? runEntries[startIdx - 1].iteration : undefined)

    setRunning(true)
    setPaused(false)
    setPausing(false)

    // Resume: o que faltava da espera interrompida pelo Pause vem antes do
    // próximo passo (um novo Pause no meio dela guarda o resto de novo).
    const pendingWait = ctx.resumeWaitMs ?? 0
    ctx.resumeWaitMs = 0
    if (pendingWait > 0 && !stopRef.current) await waitBetweenSteps(ctx, pendingWait)

    for (let idx = startIdx; idx < runEntries.length; idx++) {
      // Painel fechado no meio: o run já foi fechado e guardado lá.
      if (runContextRef.current !== ctx) return
      if (stopRef.current) break

      // Pause: a request anterior já terminou e teve seu resultado aplicado
      // normalmente — só não deixa esta próxima começar. Guarda o ponto
      // exato (índice + environment já atualizado) pro Resume continuar daqui.
      if (pauseRef.current) {
        ctx.envMap = envMap
        ctx.envIteration = envIteration
        const savedEnv = ctx.envId ? environmentsRef.current.find(e => e.id === ctx.envId) : undefined
        // A foto do salvo, com o que o run mandou gravar por cima: a
        // gravação do último passo ainda não chegou em `environments` (ver
        // runWrites), e sem ela o Resume a tomava por edição da pessoa.
        if (savedEnv) {
          const snapshot = buildEnvMap(savedEnv.values)
          for (const [key, value] of Object.entries(ctx.runWrites ?? {})) {
            if (value === null) delete snapshot[key]
            else snapshot[key] = value
          }
          ctx.envAtPause = snapshot
        } else {
          ctx.envAtPause = undefined
        }
        ctx.runWrites = undefined
        setPausedAtIndex(idx)
        setRunning(false)
        setPausing(false)
        setPaused(true)

        // Grava o que já rodou até aqui (igual ao finishRun) MESMO pausado:
        // sem isso, o get_last_run do MCP não via nada deste run enquanto
        // pausado e voltava com o último run SALVO de outra collection —
        // quem perguntasse "analise o teste que está na tela" recebia o
        // resultado de um teste diferente.
        if (item) {
          const pausedAt = new Date().toISOString()
          storeRun({
            collectionId: item.id,
            collectionName: item.name,
            finishedAt: pausedAt,
            startedAt: ctx.runStartedAt,
            environmentName: ctx.environmentName,
            environmentId: ctx.envId,
            isolated: ctx.options.isolated,
            entries: ctx.runEntries.map(e => ctx.finalized.get(e.id) ?? e),
            ...(ctx.truncated ? { truncated: true } : {}),
          })
          // O segundo run de uma comparação, pausado: guarda o primeiro junto,
          // como no fim. Sem isto, reaberto, ele voltava como um run comum do
          // outro environment, e o Run from here rodava no environment do
          // Runner — passos de QA misturados com DEV.
          if (ctx.compareBase) void saveCompareBase(item.id, ctx.compareBase, pausedAt)
          else void clearCompareBase(item.id)
        }
        return
      }

      const entry = runEntries[idx]

      // Variável editada com o run no ar: vale daqui pra frente — também nas
      // próximas linhas da tabela de dados (a base delas). Numa coluna da
      // linha, a linha continua valendo, como no Run.
      if (ctx.liveEdits && Object.keys(ctx.liveEdits).length > 0) {
        const edits = ctx.liveEdits
        ctx.liveEdits = undefined
        ctx.baseEnvMap = { ...ctx.baseEnvMap, ...edits }
        const row = rows ? rows[rowIndexOf(entry)] : undefined
        envMap = { ...envMap }
        for (const [key, value] of Object.entries(edits)) {
          if (!row || !Object.prototype.hasOwnProperty.call(row, key)) envMap[key] = value
        }
      }

      // Primeira request da linha: o ambiente recomeça da base, com a linha
      // por cima. Sem isso o que a linha 1 gravou via script vazaria pra
      // linha 2, e o resultado passaria a depender da ordem — um caso
      // passando por causa do anterior é pior que um caso falhando.
      // "Entrou numa linha nova" é o envMap ser de OUTRA linha — não o passo
      // anterior NA LISTA ser de outra: um setNextRequest que volta ao 1º
      // passo da linha (polling) caía nessa regra e zerava o que a linha
      // tinha gravado (o contador da tentativa voltava a 1 e o laço não
      // terminava).
      if (rows && entry.iteration !== envIteration) {
        envMap = envForRow(ctx.baseEnvMap, rows[rowIndexOf(entry)])
      }
      envIteration = entry.iteration

      const result = await runOneEntry(ctx, entry, envMap)
      if (result.cancelled) break
      envMap = result.envMap

      // Tabela de dados: cada linha recomeça da base do Run, pro que uma linha
      // grava não vazar pra outra — mas o token que um passo de token (login
      // OAuth2) obteve não é dado do caso. Sem isto cada linha fazia login de
      // novo (dez casos, dez janelas da Microsoft).
      if (rows && result.done.outcome?.status === 'success' && result.done.outcome.variablesSet.length > 0) {
        const stepRequest =
          requestsRef.current.find(r => r.id === entry.itemId) ?? ctx.selected.find(r => r.id === entry.itemId)
        if (isTokenStep(stepRequest?.request)) {
          ctx.baseEnvMap = {
            ...ctx.baseEnvMap,
            ...Object.fromEntries(result.done.outcome.variablesSet.filter(v => !v.removed).map(v => [v.key, v.value])),
          }
        }
      }

      // pm.execution.setNextRequest("nome") / (null): salta dentro da iteração.
      // Com vários flows, o salto fica no flow do passo: o (null) encerrava
      // os outros flows sem rodá-los (e o placar dizia "passed"), e um nome
      // repetido ("Login") levava pro flow de outro cenário.
      // (Mesma regra do run_collection do MCP — ver runFlowRules.)
      const next = result.done.outcome?.nextRequest
      let target = -1
      let jumpError: string | undefined
      if (next !== undefined && !(ctx.options.stopOnFailure && hasFailureReason(result.done))) {
        if (entry.iteration !== jumpsIteration) {
          jumpsIteration = entry.iteration
          jumps = 0
        }
        target = nextRequestTarget(runEntries, idx, next, sameUnit, e => e.name)
        if (++jumps > MAX_NEXT_REQUEST_JUMPS) jumpError = jumpLoopError
        else if (target === -1) jumpError = jumpTargetError(next)
      }
      if (jumpError && result.done.outcome) {
        const failedStep: RunEntry = { ...result.done, outcome: withJumpError(result.done.outcome, jumpError) }
        ctx.finalized.set(failedStep.id, failedStep)
        setEntries(prev => prev.map(e => (e.id === failedStep.id ? failedStep : e)))
      }

      // Stop on failure: o resto fica pendente — menos os passos de limpeza
      // ("Always run") que faltam nesta iteração, que rodam agora pra não
      // deixar reserva, journey ou crédito pendurado no ambiente.
      // Um salto que não dá pra cumprir para do mesmo jeito, com a opção
      // ligada ou não: não há como saber qual seria o próximo passo.
      if (jumpError || (ctx.options.stopOnFailure && hasFailureReason(result.done))) {
        const flowName = multiFlowRun ? ctx.flowGroups.get(entry.itemId)?.name : undefined
        const label = `${flowName ? `${flowName} / ` : ''}${entry.name}${jumpError ? ` (${jumpError})` : ''}`
        setStoppedOnFailure(prev => [...(prev ?? []), label])
        setStoppedEntireRun(!!ctx.options.stopAllOnFailure)
        let j = idx + 1
        for (; j < runEntries.length && sameUnit(runEntries[j], entry); j++) {
          if (stopRef.current) break
          if (!isCleanupOf(runEntries[j], entry)) continue
          const cleanup = await runOneEntry(ctx, runEntries[j], envMap, { cleanup: true })
          if (cleanup.cancelled) break
          envMap = cleanup.envMap
        }
        // Vários flows, ou casos de uma tabela de dados: são independentes —
        // só este para, e o próximo segue (o caso da tabela recomeça do
        // environment base com a linha dele; o flow, com o environment como
        // está — cada flow costuma começar pelo próprio login).
        // Um passo solto na raiz não é um flow: a falha dele para o run (ou,
        // com tabela, a linha).
        // "Stop entire run": a pessoa quer que QUALQUER falha pare tudo, não
        // só o flow/linha onde ela aconteceu.
        const independent = !ctx.options.stopAllOnFailure && (!!rows || (multiFlowRun && flowOf(entry) !== ''))
        if (independent && j < runEntries.length && !stopRef.current) {
          idx = j - 1
          continue
        }
        break
      }

      if (next !== undefined) {
        // Os passos pulados pra frente não ficam "pendentes": rodar terminou
        // pra eles, só que sem envio — senão o placar parecia incompleto e o
        // flow nunca contava como passado. O (null) encerra a unidade como
        // uma parada: os passos de limpeza ("Always run") rodam mesmo assim.
        let cancelledInJump = false
        for (let k = idx + 1; k < target && k < runEntries.length; k++) {
          if (stopRef.current) break
          if (next === null && isCleanupOf(runEntries[k], entry)) {
            const cleanup = await runOneEntry(ctx, runEntries[k], envMap, { cleanup: true })
            if (cleanup.cancelled) {
              cancelledInJump = true
              break
            }
            envMap = cleanup.envMap
            continue
          }
          const jumped: RunEntry = {
            ...runEntries[k],
            ...earlierPasses(ctx.finalized.get(runEntries[k].id)),
            state: 'success',
            outcome: {
              itemId: runEntries[k].itemId, status: 'success', responseTime: 0, tests: [], envAfter: envMap,
              logs: [], variablesSet: [], skipped: true, skipReason: 'setNextRequest',
            },
          }
          ctx.finalized.set(jumped.id, jumped)
          setEntries(prev => prev.map(e => (e.id === jumped.id ? jumped : e)))
        }
        if (cancelledInJump) break
        const wait = stepDelays[entry.itemId] ?? delayMs
        if (wait > 0 && target < runEntries.length && !stopRef.current) await waitBetweenSteps(ctx, wait)
        idx = target - 1
        continue
      }

      // A espera do passo manda na global quando existe — inclusive quando
      // é 0, que é como se diz "nesta aqui não espera". Em fatias: Stop ou
      // Pause no meio da espera valem na hora.
      const wait = stepDelays[entry.itemId] ?? delayMs
      if (wait > 0 && idx < runEntries.length - 1 && !stopRef.current) {
        await waitBetweenSteps(ctx, wait)
      }
    }

    if (runContextRef.current !== ctx) return
    const stored = finishRun()
    // Stop no primeiro cancela os dois: o segundo criaria dados de novo.
    if (ctx.thenRunIn && stored && !stopRef.current) {
      const env = environmentsRef.current.find(e => e.id === ctx.thenRunIn)
      // Pausa pedida no último passo do primeiro: vale antes do segundo —
      // senão ele começava a criar dados com a pessoa achando que pausou.
      if (env) await startSecondRun(stored, env, ctx, pauseRef.current)
      else toast.error('The second run did not start', { description: 'Its environment no longer exists.' })
    }
  }

  // envOverrides: valores recém-gravados que o environment da tela ainda não
  // reflete (o Ctrl+Enter grava os rascunhos e roda na mesma hora).
  // onlyPerRow: linha do arquivo → as requests que rodam NELA (o Rerun failed
  // com vários flows: só o flow que falhou em cada linha).
  const handleRun = async (
    excludedOverride?: unknown,
    onlyRequestIds?: Set<string>,
    envOverrides: Record<string, string> = {},
    onlyPerRow?: Map<number, Set<string>>,
    pair?: { envId: string; thenRunIn: string },
    times = iterations
  ) => {
    if (busy) return
    // onClick passa o evento: só um Set vale como linhas escolhidas.
    const excluded = excludedOverride instanceof Set ? (excludedOverride as Set<number>) : excludedRows
    const selected = requests.filter(r => checked[r.id] && (!onlyRequestIds || onlyRequestIds.has(r.id)))
    if (selected.length === 0) return

    // O payload editado NÃO é descartado aqui: "editar e rodar de novo" é o
    // uso principal (antes o Run again limpava o rascunho e mandava o body
    // antigo). A linha mostra "edited" e o Reset volta ao salvo.

    const envId = pair?.envId ?? runEnvId
    const baseEnv = environments.find(e => e.id === envId)
    // As edições recentes são do environment que estava escolhido.
    if (envId !== runEnvId) freshEditsRef.current = {}
    // buildEnvMap, e não um Object.fromEntries local: ele descarta as
    // duplicatas desabilitadas (ver DuplicateVariablePicker) e, quando há mais
    // de uma habilitada, fica com a MESMA entrada em que a escrita mexe. O
    // Runner tem que resolver variável igual ao resto do app.
    const baseEnvMap: Record<string, string> = { ...buildEnvMap(baseEnv?.values), ...freshEditsRef.current, ...envOverrides }
    runStartEnvRef.current = baseEnvMap

    // Com tabela, a quantidade de iterações é o número de linhas: cada uma é
    // um caso, e inventar um número à parte só criaria combinação sem
    // sentido ("3 iterações sobre 5 linhas").
    const rows = dataSet?.rows ?? null
    // Só as linhas marcadas: "refazer o caso 3 e o 7" sem editar o arquivo.
    const rowIndexes = rows ? rows.map((_, i) => i).filter(i => !excluded.has(i)) : null
    if (rowIndexes && rowIndexes.length === 0) return
    const totalIterations = rowIndexes ? rowIndexes.length : times

    const runEntries: RunEntry[] = []
    for (let i = 1; i <= totalIterations; i++) {
      const rowIndex = rowIndexes ? rowIndexes[i - 1] : undefined
      const label = rows && rowIndex !== undefined ? rowLabel(rows[rowIndex], dataSet!.columns, rowIndex, rows) : undefined
      const onlyHere = onlyPerRow && rowIndex !== undefined ? onlyPerRow.get(rowIndex) : undefined
      for (const req of selected) {
        if (onlyHere && !onlyHere.has(req.id)) continue
        runEntries.push({
          id: `${req.id}-${i}`,
          itemId: req.id,
          iteration: i,
          rowLabel: label,
          rowIndex,
          name: req.name,
          method: req.method,
          state: 'pending',
        })
      }
    }

    const runStartedAt = new Date().toISOString()
    const environmentName = baseEnv?.name

    startJars(pair ? crypto.randomUUID() : '')
    runContextRef.current = {
      runEntries,
      selected,
      envId,
      baseEnvMap,
      rows,
      environmentName,
      runStartedAt,
      envMap: baseEnvMap,
      finalized: new Map(),
      options,
      alwaysRun,
      flowGroups,
      collection: { id: item?.id ?? '', name: item?.name ?? '' },
      // Os dois lados começam sem cookie: com a sessão que o app já tinha, o
      // primeiro passava e o segundo falhava por um motivo que não é do environment.
      ...(pair ? { thenRunIn: pair.thenRunIn, cookieJar: compareJarRef.current } : {}),
    }
    setPairNextEnvId(pair?.thenRunIn ?? null)

    // O que estava na tela vira a referência do "o que mudou" (vindo do
    // checklist, vale a que o Run again guardou).
    if (entries.length > 0) setPreviousRun(indexRun(entries))
    setStoppedOnFailure(null)
    setEntries(runEntries)
    setRestoredAt(null)
    setRestoredTruncated(false)
    setRunMeta({ startedAt: runStartedAt, environmentName, environmentId: envId, isolated: options.isolated })
    stopRef.current = false
    pauseRef.current = false

    await runFrom(0)
  }

  // ── "Run again in…" ─────────────────────────────────────────────────────

  // O run de referência: o que está na tela — ou, com uma comparação aberta, o
  // primeiro dela (escolher um terceiro environment compara com o mesmo run).
  // Run antigo só tem o NOME do environment.
  const compareWith: StoredRun | null =
    compareBase ??
    (item && entries.length > 0
      ? {
          collectionId: item.id,
          collectionName: item.name,
          startedAt: runMeta.startedAt,
          finishedAt: runMeta.finishedAt ?? '',
          environmentName: runMeta.environmentName,
          environmentId:
            runMeta.environmentId !== undefined
              ? runMeta.environmentId
              : environments.find(e => e.name === runMeta.environmentName)?.id ?? null,
          isolated: runMeta.isolated,
          entries,
        }
      : null)
  const envLabel = (name: string | undefined) => name ?? 'No environment'

  // Os envios do segundo run: os MESMOS passos e linhas do primeiro, e não o
  // que está marcado no checklist agora. Na ordem da pasta (o run do MCP
  // guarda na ordem em que executou), um por passo + iteração.
  const rerunPlan = (base: StoredRun | null, inFolder: CollectionItem[]) => {
    const order = new Map(inFolder.map((r, i) => [r.id, i]))
    const byKey = new Map<string, RunEntry>()
    for (const e of base?.entries ?? []) if (order.has(e.itemId)) byKey.set(stepKey(e), e)
    return [...byKey.values()].sort((a, b) => a.iteration - b.iteration || order.get(a.itemId)! - order.get(b.itemId)!)
  }

  const rerunSteps = (): RerunStep[] =>
    rerunPlan(compareWith, requests).map(e => ({ request: requests.find(r => r.id === e.itemId)!, wasPending: !e.outcome }))

  const openRunAgainIn = () => {
    if (busy || paused || !compareWith) return
    if (isMixedRun(compareWith.entries)) {
      toast.error('This result mixes steps from different environments', {
        description: 'Some steps were sent again in another environment. Run the whole flow once and then compare.',
      })
      return
    }
    if (restoredTruncated) {
      toast.error('This stored result is incomplete', {
        description: 'It was too large to keep in full and some steps were dropped. Run the flow again and then compare.',
      })
      return
    }
    const rowEntries = compareWith.entries.filter(isRowEntry)
    const sameRows = rowEntries.every(e => {
      const row = dataSet?.rows[rowIndexOf(e)]
      return !!row && (!e.rowLabel || sameRowLabel(e.rowLabel, row, dataSet!.columns, rowIndexOf(e), dataSet!.rows))
    })
    if (!sameRows) {
      toast.error('Load the same data file again to compare', {
        description: 'This run used rows of a data file that is not loaded now, or that changed.',
      })
      return
    }
    setRunAgainInOpen(true)
  }

  const runAgainIn = async (envId: string) => {
    const env = environments.find(e => e.id === envId)
    if (busy || paused || !compareWith || !env) return
    setRunAgainInOpen(false)
    await startSecondRun(compareWith, env, { options, alwaysRun, flowGroups, rows: dataSet?.rows ?? null })
  }

  // O primeiro vira o environment escolhido no Runner, como no seletor; o
  // segundo é temporário (ver compareEnvId).
  const runPair = (secondId: string, firstId: string | null) => {
    if (busy || paused || !firstId) return
    setRunPairOpen(false)
    setRunEnvId(firstId)
    void handleRun(undefined, undefined, {}, undefined, { envId: firstId, thenRunIn: secondId })
  }

  // Os envios de cada lado do "Run and compare…": os marcados, por linha ou iteração.
  const pairSteps = (): RerunStep[] => {
    const times = dataSet ? dataSet.rows.length - excludedRows.size : iterations
    return Array.from({ length: Math.max(0, times) }, () => checkedRequests.map(request => ({ request, wasPending: false }))).flat()
  }

  // Chamado também do fim do laço do primeiro run, com a tela de quando ele
  // começou: o que pode ter mudado desde então vem por parâmetro ou por ref.
  const startSecondRun = async (
    base: StoredRun,
    env: Environment,
    setup: Pick<NonNullable<typeof runContextRef.current>, 'options' | 'alwaysRun' | 'flowGroups' | 'rows'>,
    startPaused = false
  ) => {
    const requests = requestsRef.current
    const runEntries: RunEntry[] = rerunPlan(base, requests).map(e => ({
      id: `${e.itemId}-${e.iteration}`,
      itemId: e.itemId,
      iteration: e.iteration,
      rowLabel: e.rowLabel,
      rowIndex: e.rowIndex,
      name: requests.find(r => r.id === e.itemId)?.name ?? e.name,
      method: e.method,
      state: 'pending',
    }))
    if (runEntries.length === 0) return

    // Só o que está salvo NESTE environment: as edições recentes
    // (freshEditsRef) são do outro, e misturá-las levaria um valor dele pra cá.
    freshEditsRef.current = {}
    const baseEnvMap = buildEnvMap(env.values)
    runStartEnvRef.current = baseEnvMap
    startJars(crypto.randomUUID())
    const runStartedAt = new Date().toISOString()
    runContextRef.current = {
      runEntries,
      selected: requests,
      envId: env.id,
      baseEnvMap,
      rows: runEntries.some(isRowEntry) ? setup.rows : null,
      environmentName: env.name,
      runStartedAt,
      envMap: baseEnvMap,
      finalized: new Map(),
      options: { ...setup.options, isolated: true },
      alwaysRun: setup.alwaysRun,
      flowGroups: setup.flowGroups,
      collection: { id: base.collectionId, name: base.collectionName },
      compareBase: base,
      cookieJar: compareJarRef.current,
      showCompare: true,
    }

    setCompareBase(base)
    setCompareOpenKeys(new Set())
    setCompareEnvId(env.id)
    setResultView('results')
    setPreviousRun(null)
    setStoppedOnFailure(null)
    setEntries(runEntries)
    setRestoredAt(null)
    setRestoredTruncated(false)
    setRunMeta({ startedAt: runStartedAt, environmentName: env.name, environmentId: env.id, isolated: true })
    stopRef.current = false
    pauseRef.current = startPaused

    await runFrom(0)
  }

  const handlePause = () => {
    pauseRef.current = true
    setPausing(true)
  }
  /** Desiste da pausa pedida, antes de ela valer. */
  const cancelPause = () => {
    pauseRef.current = false
    setPausing(false)
  }

  const handleResume = async () => {
    if (busy) return
    stopRef.current = false
    pauseRef.current = false
    // Variável editada enquanto pausado ("Editing writes to … — the next run
    // picks it up") tem que valer no Resume. Antes ele seguia do environment
    // copiado no Run, e a edição só pegava num run novo. O environment atual
    // já tem tudo o que os passos rodados gravaram (cada passo grava nele),
    // então relê-lo não perde nada; a linha de dados vai por cima, como no Run.
    //
    // Sem environment escolhido não há onde a edição tenha ido — e o que os
    // passos gravaram só existe no contexto do run: aí não relê nada. A base
    // das PRÓXIMAS linhas de dados (ctx.baseEnvMap) fica a do Run: trocá-la
    // pelo atual levaria o que a linha 1 gravou pra linha 2.
    //
    // Isolado: o que os passos gravaram NÃO está no environment (só no
    // contexto do run) — reler apagaria o token e os ids de até agora.
    const ctx = runContextRef.current
    const env = ctx?.envId ? environments.find(e => e.id === ctx.envId) : undefined
    if (ctx && env && !ctx.options.isolated) {
      const current = buildEnvMap(env.values)
      const next = ctx.runEntries[pausedAtIndex]
      const row = ctx.rows && next ? ctx.rows[rowIndexOf(next)] : undefined
      // Tabela de dados: o salvo tem também o que as OUTRAS linhas gravaram —
      // relê-lo levava pra linha 2 a variável que só a linha 1 gravou. Aí a
      // linha continua do próprio estado, e por cima vai só o que mudou
      // durante o Pause (a coluna da linha segue valendo, como no Run).
      ctx.envMap = row
        ? envForRow(ctx.envAtPause ? applyEnvChanges(ctx.envMap, ctx.envAtPause, current) : current, row)
        : current
    } else if (ctx && env && ctx.options.isolated && ctx.envAtPause) {
      // Isolado: o run guarda o próprio estado, mas a variável que a pessoa
      // corrigiu durante o Pause tem que valer — só ela vai por cima.
      const current = buildEnvMap(env.values)
      const before = ctx.envAtPause
      const merged = { ...ctx.envMap }
      for (const key of new Set([...Object.keys(before), ...Object.keys(current)])) {
        if (before[key] === current[key]) continue
        if (key in current) merged[key] = current[key]
        else delete merged[key]
      }
      ctx.envMap = merged
    }
    // Tabela de dados: cada linha nova recomeça de ctx.baseEnvMap — sem isto
    // a variável corrigida no Pause valia só até a virada da linha, e as
    // seguintes saíam com o valor antigo. Só o que mudou DURANTE o Pause
    // vai pra base (não o que os passos gravaram, que não pode vazar de uma
    // linha pra outra).
    if (ctx && env && ctx.envAtPause) {
      ctx.baseEnvMap = applyEnvChanges(ctx.baseEnvMap, ctx.envAtPause, buildEnvMap(env.values))
    }
    await runFrom(pausedAtIndex)
  }

  // Diferente do Resume (que só continua de onde o Pause parou), este deixa
  // escolher QUALQUER linha já exibida — um run inteiro, um pausado ou um
  // interrompido — e refaz dali pra frente. As linhas ANTES do ponto
  // escolhido ficam como estavam (não são refeitas); o environment de
  // partida é o ATUAL (buildEnvMap), não um reconstruído: é o que essas
  // linhas mantidas já gravaram de verdade, mais qualquer ajuste manual
  // feito nesse meio tempo pelo painel de Environment.
  const handleRunFrom = async (entryId: string) => {
    if (busy) return
    const startIdx = entries.findIndex(e => e.id === entryId)
    if (startIdx === -1) return
    if (dataMissing) {
      toast.error('Load the data file again to rerun these rows', {
        description: 'It is not loaded, or the loaded one has other rows. Without it the requests would go without the row values, or with the values of another case.',
      })
      return
    }

    const envId = runEnvId
    const baseEnv = environments.find(e => e.id === envId)
    const baseEnvMap: Record<string, string> = buildEnvMap(baseEnv?.values)
    const environmentName = baseEnv?.name
    const runStartedAt = new Date().toISOString()
    const rows = dataSet?.rows ?? null

    // Mantém o resultado de quem já rodou antes do ponto escolhido; dali pra
    // frente volta a 'pending' — é o que vai ser refeito agora.
    const runEntries: RunEntry[] = entries.map((e, idx) =>
      idx < startIdx
        ? e
        : {
            id: e.id, itemId: e.itemId, iteration: e.iteration,
            // rowIndex junto do rótulo: sem ele a linha do arquivo era deduzida
            // da iteração, e com só algumas linhas escolhidas ia o valor de outra.
            rowIndex: e.rowIndex, rowLabel: e.rowLabel,
            name: e.name, method: e.method, state: 'pending',
          }
    )

    const finalized = new Map<string, RunEntry>()
    for (let i = 0; i < startIdx; i++) finalized.set(runEntries[i].id, runEntries[i])

    // Reentrar no meio de uma linha de dados (tabela): a primeira request
    // dessa linha já teria aplicado a sobreposição da linha por cima do
    // environment base — sem isso, o laço só faz essa troca na PRIMEIRA
    // request da linha (ver runFrom), e reentrar depois dela deixaria a
    // sobreposição de fora.
    //
    // Isolado: o environment salvo não tem o que os passos anteriores
    // gravaram — parte do que o passo anterior (mesma linha) deixou.
    const startEntry = runEntries[startIdx]
    const previousEntry = lastRanBefore(startIdx)
    // A linha retomada no meio segue com a sessão que já abriu; as refeitas
    // desde o primeiro passo recomeçam.
    const resumedRow = runEntries[startIdx - 1]?.iteration
    for (const e of runEntries.slice(startIdx)) if (e.iteration !== resumedRow) rowJarsRef.current.delete(e.iteration)
    if (startIdx === 0) rowJarsRef.current.delete(ISOLATED_JAR)
    // Sem tabela, o run isolado segue com o environment de uma iteração pra
    // outra — o passo anterior vale mesmo sendo de outra iteração (o token dela).
    const startEnvMap = startEnvFor(startEntry, previousEntry, baseEnvMap, rows ? rows[rowIndexOf(startEntry)] : undefined)
    runStartEnvRef.current = baseEnvMap

    runContextRef.current = {
      runEntries,
      selected: requests,
      envId,
      baseEnvMap,
      rows,
      environmentName,
      runStartedAt,
      envMap: startEnvMap,
      finalized,
      options: { ...options, isolated: isolatedRun },
      alwaysRun,
      flowGroups,
      collection: { id: item?.id ?? '', name: item?.name ?? '' },
      ...(compareBase ? { compareBase } : {}),
      // Refeito a partir de um run guardado incompleto: as linhas cortadas
      // continuam faltando.
      ...(restoredTruncated ? { truncated: true } : {}),
      cookieJar: compareJarRef.current || undefined,
    }

    setPreviousRun(indexRun(entries))
    setStoppedOnFailure(null)
    setEntries(runEntries)
    setRestoredAt(null)
    setRunMeta({ startedAt: runStartedAt, environmentName, environmentId: envId, isolated: isolatedRun })
    stopRef.current = false
    pauseRef.current = false

    await runFrom(startIdx)
  }

  // Reexecuta SÓ esta linha — com o payload editado, quando houver — e deixa
  // as outras como estão. O environment de partida é o atual (o mesmo
  // raciocínio do handleRunFrom): já tem o token e o que os passos anteriores
  // gravaram. Os scripts do passo rodam como num run normal, e o que eles
  // gravarem vai pro environment do mesmo jeito.
  const handleRunStep = async (entryId: string) => {
    if (busy) return
    const entry = entries.find(e => e.id === entryId)
    const reqItem = entry && requests.find(r => r.id === entry.itemId)
    if (!entry || !reqItem) return
    if (dataMissing && isRowEntry(entry)) {
      toast.error('Load the data file again to rerun this row', {
        description: 'It is not loaded, or the loaded one has other rows. Without it the request would go without the row values, or with the values of another case.',
      })
      return
    }

    const envId = runEnvId
    const baseEnv = environments.find(e => e.id === envId)
    const baseEnvMap: Record<string, string> = buildEnvMap(baseEnv?.values)
    const row = dataSet?.rows?.[rowIndexOf(entry)]
    const entryIndex = entries.findIndex(e => e.id === entryId)
    const previousEntry = lastRanBefore(entryIndex)
    // Parte do que o passo anterior (mesma linha) deixou, como no Run from here.
    const envMap = startEnvFor(entry, previousEntry, baseEnvMap, row)

    setPreviousRun(indexRun(entries))
    setStepRunningId(entryId)
    // Reenviar um passo também é uma execução desta sessão: o resultado deixa
    // de ser o "Last run" restaurado (a faixa sai).
    setRestoredAt(null)
    setEntries(prev => prev.map(e => (e.id === entryId ? { ...e, state: 'running' } : e)))

    const startedAt = new Date().toISOString()
    let outcome: Awaited<ReturnType<typeof runCollectionRequest>>
    stepStopRef.current = false
    try {
      outcome = await runWithRetry(
        () => {
          // Com id, o "Stop send" consegue interromper a request no ar.
          const requestId = crypto.randomUUID()
          stepRequestIdRef.current = requestId
          const abort = new AbortController()
          stepAbortRef.current = abort
          return runCollectionRequest(reqItem, envMap, { requestId, bodyOverride: bodyOverrideFor(reqItem), signal: abort.signal, ...jarOf(entry, compareJarRef.current || undefined, isolatedRun) })
        },
        options.retries,
        {
          shouldStop: () => stepStopRef.current,
          retryPut: options.retryPut,
          // Em fatias: o "Stop send" no meio da espera vale na hora.
          wait: ms => waitUnless(ms, () => stepStopRef.current),
        }
      )
    } catch (e) {
      // runCollectionRequest já transforma falha em outcome de erro; isto é
      // só pra linha não ficar girando para sempre se algo escapar.
      outcome = {
        itemId: reqItem.id, status: 'error', responseTime: 0, tests: [],
        errorMessage: String((e as Error)?.message ?? e), envAfter: envMap, logs: [], variablesSet: [],
      }
    } finally {
      setStepRunningId(null)
      stepRequestIdRef.current = null
    }
    const finishedAt = new Date().toISOString()

    // Parado ("Stop send", ou o painel fechado no meio): a linha volta ao
    // resultado que tinha, e nada do envio interrompido vale — nem no
    // environment, nem no run guardado.
    // (Se a resposta chegou antes de o Stop valer, o envio aconteceu: o
    // resultado entra normalmente.)
    if (stepStopRef.current && outcome.status === 'error' && outcome.errorMessage === REQUEST_CANCELLED) {
      setEntries(prev => prev.map(e => (e.id === entryId ? entry : e)))
      toast('Send stopped', { description: 'The row keeps its previous result.' })
      return
    }

    // resent: o horário deste envio não é do run (ver buildWaterfall).
    const done: RunEntry = { ...entry, earlier: undefined, state: outcome.status, outcome, startedAt, finishedAt, environmentId: envId, resent: true }
    setEntries(prev => prev.map(e => (e.id === entryId ? done : e)))
    if (envId && !isolatedRun) patchEnvironmentVariables(envId, envMap, outcome.envAfter)
    else if (envId) saveTokenStepVariables(envId, reqItem, envMap, outcome)

    // Run pausado: o Resume continua do contexto guardado, que precisa ver
    // este resultado e o que o passo gravou (ex.: um token novo).
    const ctx = runContextRef.current
    if (ctx) {
      if (ctx.runEntries.some(e => e.id === entryId)) ctx.finalized.set(entryId, done)
      // Tabela de dados: só o passo da linha em que o run parou muda o estado
      // dela. Reenviar o Order da linha 1 com o run pausado na 3 levava o
      // orderId da linha 1 pro Pay da linha 3.
      const resumesAt = ctx.runEntries[pausedAtIndex]
      if (!ctx.rows || !isRowEntry(entry) || resumesAt?.iteration === entry.iteration) {
        ctx.envMap = applyEnvChanges(ctx.envMap, envMap, outcome.envAfter)
      }
      // O que o passo gravou no environment não é edição da pessoa: entra
      // na foto do Pause, pra que o Resume não o leve pra base das próximas
      // linhas de dados.
      if (ctx.envAtPause && envId && envId === ctx.envId && !isolatedRun) {
        ctx.envAtPause = applyEnvChanges(ctx.envAtPause, envMap, outcome.envAfter)
      }
    }

    if (item) {
      storeRun({
        collectionId: item.id,
        collectionName: item.name,
        // O fim do RUN, quando há um: o reenvio minutos depois esticava a
        // duração do Export (fim do reenvio − início do run).
        finishedAt: runMeta.finishedAt ?? finishedAt,
        startedAt: runMeta.startedAt ?? startedAt,
        environmentName: runMeta.environmentName ?? baseEnv?.name,
        environmentId: runMeta.environmentId !== undefined ? runMeta.environmentId : envId,
        isolated: runMeta.isolated ?? options.isolated,
        entries: entries.map(e => (e.id === entryId ? done : e)),
        ...(restoredTruncated ? { truncated: true } : {}),
      }, true)
    }
  }

  // Depois de um Stop: os passos de limpeza ("Always run") que faltaram, só dos
  // flows e linhas que chegaram a mandar algo.
  const cleanupLeft = (() => {
    const ctx = runContextRef.current
    if (!stoppedByUser || !ctx?.finished || busy || paused) return []
    const flowOf = (e: RunEntry) => ctx.flowGroups.get(e.itemId)?.id ?? ''
    const multi = new Set(ctx.runEntries.map(flowOf)).size > 1
    const sent = entries.filter(e => e.outcome && !e.outcome.skipped)
    return entries.filter(
      e => e.state === 'pending' && ctx.alwaysRun.has(e.itemId) &&
        sent.some(s => s.iteration === e.iteration && cleanupBelongs(flowOf, multi, e, s))
    )
  })()
  const handleRunCleanup = async () => {
    const ctx = runContextRef.current
    if (!ctx || cleanupLeft.length === 0) return
    ctx.finished = false
    stopRef.current = false
    pauseRef.current = false
    setRunning(true)
    const saved = ctx.envId ? buildEnvMap(environments.find(e => e.id === ctx.envId)?.values) : undefined
    let envMap: Record<string, string> = {}
    let iteration: number | undefined
    for (const entry of cleanupLeft) {
      // Parte do que o último passo enviado deixou (o da linha, com tabela): é
      // lá que está a reserva a cancelar. Com o que a pessoa corrigiu depois do
      // Stop, como no Run from here.
      const last = [...ctx.finalized.values()]
        .filter(e => e.finishedAt && (!isRowEntry(entry) || e.iteration === entry.iteration))
        .reduce<RunEntry | undefined>((a, b) => (a && a.finishedAt! > b.finishedAt! ? a : b), undefined)
      if (iteration === undefined || (ctx.rows && iteration !== entry.iteration)) {
        envMap = saved
          ? startEnvFor(entry, last, saved, ctx.rows?.[rowIndexOf(entry)], ctx.options.isolated)
          : last?.outcome?.envAfter ?? ctx.envMap
      }
      iteration = entry.iteration
      const result = await runOneEntry(ctx, entry, envMap, { cleanup: true })
      if (runContextRef.current !== ctx) return
      envMap = result.envMap
      if (result.cancelled || stopRef.current) break
    }
    finishRun()
  }

  const handleStop = () => {
    stopRef.current = true
    pauseRef.current = false
    setPausing(false)

    // Pausado não tem nenhum laço do runFrom rodando pra notar o stopRef e
    // fechar o run sozinho — fecha aqui mesmo, com o que já tinha rodado.
    if (paused) {
      finishRun()
      return
    }

    // Interrompe também a request que está no ar (antes ela ia até o fim e o
    // resultado ainda era aplicado ao environment).
    const requestId = currentRequestIdRef.current
    if (requestId) invoke('cancel_http_request', { requestId }).catch(() => {})
    // O login de um passo de token também (não é um envio com id).
    runAbortRef.current?.abort()
  }

  // Linha do tempo em cascata: onde cada passo começou e quanto durou,
  // numa trilha que representa o run inteiro (ver runWaterfall).
  const waterfall = useMemo(() => buildWaterfall(entries), [entries])
  const slowestEntry = waterfall.slowestId ? entries.find(e => e.id === waterfall.slowestId) : undefined
  // A cor de cada request, a mesma da linha do tempo do rodapé.
  const [chosenColors, setChosenColors] = useState<Record<string, string>>(() => loadRequestColors())
  const stepColors = useMemo(() => requestColors(entries, chosenColors), [entries, chosenColors])
  const chooseColor = (requestId: string, color: string | null) => setChosenColors(saveRequestColor(requestId, color))
  const changes = useMemo(() => compareRun(previousRun, entries), [previousRun, entries])

  // Run da tela veio de uma tabela de dados que não está carregada agora
  // (painel reaberto, arquivo trocado): refazer mandaria as requests sem os
  // valores da linha.
  // Outro arquivo com linhas suficientes também conta: a linha sairia com os
  // valores de outro caso, sem aviso. O rótulo (a 1ª coluna) diz se é o mesmo.
  const dataMissing = entries.some(e => {
    if (!isRowEntry(e)) return false
    const row = dataSet?.rows[rowIndexOf(e)]
    return !row || (!!e.rowLabel && !sameRowLabel(e.rowLabel, row, dataSet!.columns, rowIndexOf(e), dataSet!.rows))
  })

  // Antes de qualquer run: uma entry "pendente" por request, pro mesmo
  // layout/painel da lista de resultados renderizar a tela de antes do run
  // também — sem duplicar o código da linha. Nunca passa por setEntries:
  // Run again, storeRun e o get_last_run do MCP continuam vendo só runs de
  // verdade. O resultado de cada uma vem do Run individual/por flow acima
  // (quickResults), nunca do laço principal.
  const previewEntries = useMemo<RunEntry[]>(() => requests.map(req => {
    const q = quickResults[req.id]
    return {
      id: `${req.id}-1`,
      itemId: req.id,
      iteration: 1,
      name: req.name,
      method: runsHere(req) ? req.method : 'gRPC',
      state: !q ? 'pending' : q.state === 'running' ? 'running' : q.outcome.status,
      outcome: q && q.state !== 'running' ? q.outcome : undefined,
      startedAt: q?.startedAt,
      earlier: q?.earlier,
      finishedAt: q && q.state !== 'running' ? q.finishedAt : undefined,
    }
  }), [requests, quickResults])
  const listEntries = entries.length > 0 ? entries : previewEntries
  const longList = listEntries.length > 200

  // Filtro e busca só mudam o que se VÊ; o run, o placar e os exports
  // continuam com tudo.
  const visibleEntries = useMemo(() => {
    return listEntries.filter(
      e =>
        matchesResultFilter(e, resultFilter) &&
        matchesStepQuery(e, resultQuery, multiFlow ? flowGroups.get(e.itemId)?.name : undefined)
    )
  }, [listEntries, resultFilter, resultQuery, multiFlow, flowGroups])

  // Placar de cada flow (por iteração), pro cabeçalho do grupo.
  const flowStats = useMemo(() => {
    const stats = new Map<string, { total: number; done: number; failed: number }>()
    if (!multiFlow) return stats
    for (const e of listEntries) {
      const flow = flowGroups.get(e.itemId)
      if (!flow) continue
      const key = `${flow.id}#${e.iteration}`
      const s = stats.get(key) ?? { total: 0, done: 0, failed: 0 }
      s.total++
      if (e.state === 'success' || e.state === 'error') s.done++
      if (hasFailureReason(e)) s.failed++
      stats.set(key, s)
    }
    return stats
  }, [listEntries, flowGroups, multiFlow])
  const flowsPassed = useMemo(() => {
    let passed = 0
    let total = 0
    for (const s of flowStats.values()) {
      if (s.done === 0) continue
      total++
      if (s.failed === 0 && s.done === s.total) passed++
    }
    return { passed, total }
  }, [flowStats])

  const runVariables = useMemo(
    () => (showVariables || showVariablesModal ? collectRunVariables(listEntries, dataSet?.columns) : []),
    [listEntries, showVariables, showVariablesModal, dataSet]
  )

  // Refaz só o que falhou: com tabela, as linhas que falharam; sem, a partir
  // do primeiro passo que falhou.
  const handleRerunFailed = async () => {
    if (busy) return
    const failedNow = entries.filter(hasFailureReason)
    if (failedNow.length === 0) return
    if (dataMissing) {
      toast.error('Load the data file again to rerun these rows')
      return
    }
    // Vários flows: só os que falharam, cada um do começo — refazer a partir
    // da primeira falha até o fim rodava de novo os flows que tinham passado
    // (e criava as reservas deles outra vez).
    const failedFlows = multiFlow
      ? new Set(failedNow.map(e => flowGroups.get(e.itemId)?.id).filter((id): id is string => !!id))
      : null
    // Os passos soltos na raiz (o Token antes dos cenários, um encerramento
    // depois) entram junto: são a preparação de todos os flows. Antes ficavam
    // de fora — mesmo o Token que tinha falhado —, e os flows refeitos caíam
    // de novo com 401 ou rodavam com o token velho.
    const onlyRequests =
      failedFlows && failedFlows.size > 0
        ? new Set(
            requests
              .filter(r => {
                const flow = flowGroups.get(r.id)
                return !flow || failedFlows.has(flow.id)
              })
              .map(r => r.id)
          )
        : undefined
    const failedRows = new Set(failedNow.map(e => e.rowIndex).filter((i): i is number => i !== undefined))
    if (dataSet && failedRows.size > 0) {
      const excluded = new Set(dataSet.rows.map((_, i) => i).filter(i => !failedRows.has(i)))
      // Vários flows com tabela: em cada linha, só o flow que falhou NELA (e
      // os passos da raiz). Antes cruzava as listas — A falhou na linha 1 e B
      // na 2, e refazia A e B nas duas, criando de novo o que tinha passado.
      // Passo da raiz que falhou refaz a linha inteira.
      let onlyPerRow: Map<number, Set<string>> | undefined
      if (multiFlow) {
        onlyPerRow = new Map()
        for (const e of failedNow) {
          if (e.rowIndex === undefined) continue
          const failedFlow = flowGroups.get(e.itemId)?.id
          const ids = onlyPerRow.get(e.rowIndex) ?? new Set<string>()
          for (const r of requests) {
            const flow = flowGroups.get(r.id)?.id
            if (!flow || !failedFlow || flow === failedFlow) ids.add(r.id)
          }
          onlyPerRow.set(e.rowIndex, ids)
        }
      }
      setExcludedRows(excluded)
      setPreviousRun(indexRun(entries))
      await handleRun(excluded, onlyRequests, {}, onlyPerRow)
      return
    }
    if (onlyRequests) {
      setPreviousRun(indexRun(entries))
      await handleRun(undefined, onlyRequests)
      return
    }
    await handleRunFrom(failedNow[0].id)
  }

  const comparing = !!compareBase && resultView === 'compare' && !busy && !paused && entries.length > 0
  // O painel do lado também antes do run: a pré-visualização usa o mesmo
  // detalhe lateral da lista de resultados (a comparação usa a largura toda).
  const sideDetail = layout === 'side' && listEntries.length > 0 && !comparing
  // Lista e detalhe lado a lado não cabem na largura mínima da lista sozinha.
  const minWidth = sideDetail ? MIN_LIST + MIN_DETAIL + 80 : 560
  const resize = useResizableDialog('devflow_runner_size', { minWidth, minHeight: MIN_HEIGHT })
  const split = useSplitRatio('devflow_runner_split', 0.54, { minLeft: MIN_LIST, minRight: MIN_DETAIL })
  const toggleMaximized = () => {
    // Maximizado ocupa a tela toda: o deslocamento do arrasto o tiraria dela.
    if (!resize.maximized) drag.reset()
    resize.toggleMaximized()
  }
  // Dos visíveis: o conteúdo é desenhado pela linha da lista, e um passo que o
  // filtro esconde deixava as abas sem nada embaixo.
  const detailEntry = sideDetail ? visibleEntries.find(e => e.id === detailId) : undefined
  const detailTabs = detailEntry?.outcome ? detailTabsOf(detailEntry, requests.find(r => r.id === detailEntry.itemId)) : []
  // Falhou: abre nos testes (o motivo está lá); senão, na resposta.
  const activeDetailTab: DetailTab | undefined =
    detailTab && detailTabs.includes(detailTab)
      ? detailTab
      : detailEntry && hasFailureReason(detailEntry) && detailTabs.includes('tests')
        ? 'tests'
        : detailTabs.includes('io') ? 'io' : detailTabs[0]
  // O passo aberto fica à vista na lista (a primeira falha, num run longo).
  useEffect(() => {
    if (detailEntry) document.getElementById(`runner-row-${detailEntry.id}`)?.scrollIntoView({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailEntry?.id])
  // Linhas já desenhadas (ver rowDeps na lista) e as ações delas: um elemento
  // reaproveitado é de um render antigo, e a função que ele capturou também
  // seria — rodaria com o environment e os resultados de antes.
  const [rowCache] = useState(() => new Map<string, { deps: unknown[]; element: React.ReactNode }>())
  const rowActions = useRef({ toggle: toggleExpanded, runFrom: handleRunFrom, remove: removeStep, color: chooseColor, quickRun: handleQuickRun, flowRun: handleFlowQuickRun })
  useLayoutEffect(() => {
    rowActions.current = { toggle: toggleExpanded, runFrom: handleRunFrom, remove: removeStep, color: chooseColor, quickRun: handleQuickRun, flowRun: handleFlowQuickRun }
  })
  useEffect(() => {
    rowCache.clear()
  }, [rowCache, item?.id, open])
  const inDetail = (id: string, node: React.ReactNode) =>
    !sideDetail ? node : detailEl && detailId === id ? createPortal(node, detailEl) : null

  const exportHtml = async () => {
    // Na aba Compare, o relatório é o da comparação.
    const html = comparing ? buildRunCompareHtml({
      collectionName: item?.name ?? 'Collection run',
      a: { label: envLabel(compareBase.environmentName), startedAt: compareBase.startedAt, finishedAt: compareBase.finishedAt, entries: comparedEntries },
      b: { label: envLabel(runMeta.environmentName), startedAt: runMeta.startedAt, finishedAt: runMeta.finishedAt, entries },
      ignored: loadIgnoredFields(),
      groupOf: flowNameOf,
    }) : buildRunHtmlReport({
      collectionName: item?.name ?? 'Collection run',
      environmentName: runMeta.environmentName,
      startedAt: runMeta.startedAt,
      finishedAt: runMeta.finishedAt,
      entries,
      isFailure: hasFailureReason,
      failureReason: e => failureReason(e),
      descriptionOf: itemId => requests.find(r => r.id === itemId)?.description,
      groupOf: flowNameOf,
    })
    const stamp = fileStamp(runMeta.startedAt)
    try {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeTextFile } = await import('@tauri-apps/plugin-fs')
      const filePath = await save({
        title: comparing ? 'Export comparison report' : 'Export evidence report',
        defaultPath: `${(item?.name ?? 'run').replace(/[\\/:*?"<>|]/g, '-')}.${comparing ? 'compare' : 'report'}-${stamp}.html`,
        filters: [{ name: 'HTML', extensions: ['html'] }],
      })
      if (filePath) {
        await writeTextFile(filePath, html)
        toast.success(comparing ? 'Comparison report saved' : 'Evidence report saved', { description: filePath })
      }
    } catch (e) { console.log('HTML report export error:', e) }
  }

  // Run (botão e Ctrl+Enter): antes de criar qualquer dado, confere se as
  // variáveis dos passos marcados existem. Faltando, não roda — mostra quais
  // e deixa rodar assim mesmo. Vazias não seguram o run: às vezes é de
  // propósito. Os reruns (falhas, a partir de um passo) não passam por aqui:
  // o run que eles refazem já passou.
  const startRun = (envOverrides: Record<string, string> = {}, again: RunAgainPlan | null = null, onlyRequestIds?: Set<string>) => {
    if (busy || paused || compareBase) return
    const env = environments.find(e => e.id === runEnvId)
    const overrides = { ...freshEditsRef.current, ...envOverrides }
    const pool = again ? checkedRequests.filter(r => again.requestIds.has(r.id)) : checkedRequests
    const report = checkMissingVariables(
      onlyRequestIds ? pool.filter(r => onlyRequestIds.has(r.id)) : pool,
      { ...buildEnvMap(env?.values), ...overrides },
      { extraAvailable: dataColumns }
    )
    if (report.missingCount > 0) {
      setPendingRunOverrides(overrides)
      setPendingAgain(again)
      setCheckVarsMode('beforeRun')
      return
    }
    void launch(envOverrides, again, onlyRequestIds)
  }
  const launch = (envOverrides: Record<string, string>, again: RunAgainPlan | null, onlyRequestIds?: Set<string>) =>
    again
      ? handleRun(again.excludedRows, onlyRequestIds ? new Set([...again.requestIds].filter(id => onlyRequestIds.has(id))) : again.requestIds, envOverrides, again.perRow, undefined, again.times)
      : handleRun(undefined, onlyRequestIds, envOverrides)

  // "Run again": os MESMOS passos que estão na tela, de uma vez — depois de um
  // "Rerun failed", só os flows refeitos; o Run de cima roda os marcados. null
  // quando não dá pra repetir direito (comparação, run pausado, guardado
  // incompleto, arquivo de dados que não está carregado): aí só o Edit steps.
  const runAgainPlan = (): RunAgainPlan | null => {
    if (entries.length === 0 || paused || compareBase || restoredTruncated || dataMissing) return null
    const requestIds = new Set(entries.map(e => e.itemId))
    if (!checkedRequests.some(r => requestIds.has(r.id))) return null
    const rowEntries = entries.filter(isRowEntry)
    if (rowEntries.length === 0) {
      // Guardado: as iterações do campo são as padrão, não as daquele run.
      return { requestIds, ...(restoredAt ? { times: Math.max(...entries.map(e => e.iteration)) } : {}) }
    }
    const perRow = new Map<number, Set<string>>()
    for (const e of rowEntries) {
      const ids = perRow.get(rowIndexOf(e)) ?? new Set<string>()
      ids.add(e.itemId)
      perRow.set(rowIndexOf(e), ids)
    }
    return {
      requestIds,
      perRow,
      // As linhas escolhidas agora no seletor valem; num run guardado, as dele.
      ...(restoredAt && dataSet
        ? { excludedRows: new Set(dataSet.rows.map((_, i) => i).filter(i => excludedRows.has(i) || !perRow.has(i))) }
        : {}),
    }
  }

  /** Volta ao checklist; o que estava na tela segue como referência do "o que mudou". */
  const editSteps = () => {
    setPreviousRun(indexRun(entries))
    setStoppedOnFailure(null)
    setEntries([])
    setRestoredAt(null)
    setRestoredTruncated(false)
    setRunMeta({})
    setPaused(false)
    pauseRef.current = false
    runContextRef.current = null
    leaveCompare()
  }

  // Atalhos: Ctrl+Enter roda · F só falhas · / busca · ↑↓ andam · Enter abre.
  const handleRunnerKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable || !!target.closest('.monaco-editor')
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      // O que está digitado numa caixa de variável vale neste run.
      if (!busy && !paused) startRun(flushVarDrafts())
      return
    }
    // Na comparação não há a lista que os atalhos abaixo percorrem.
    if (typing || comparing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault()
      setResultFilter(f => (f === 'failed' ? 'all' : 'failed'))
    } else if (e.key === '/') {
      e.preventDefault()
      searchRef.current?.focus()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && visibleEntries.length > 0) {
      e.preventDefault()
      const at = visibleEntries.findIndex(v => v.id === (focusedEntryId ?? detailId))
      const nextIndex =
        at === -1 ? (e.key === 'ArrowDown' ? 0 : visibleEntries.length - 1)
          : Math.min(visibleEntries.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))
      const id = visibleEntries[nextIndex].id
      setFocusedEntryId(id)
      if (layout === 'side') setDetailId(id)
      document.getElementById(`runner-row-${id}`)?.scrollIntoView({ block: 'nearest' })
      // A seta clicada fica com o foco: o Enter vale pra linha em que as setas
      // do teclado estão, e não pra dela.
    } else if (e.key === 'Enter' && focusedEntryId && (!/^(BUTTON|A|SUMMARY)$/.test(target.tagName) || target.dataset.rowToggle)) {
      e.preventDefault()
      toggleExpanded(focusedEntryId)
    }
  }

  // O que o botão Options resume: cada opção fora do padrão conta uma.
  const optionsChanges = [
    !dataSet && iterations !== 1 ? `${iterations} iterations` : null,
    delayMs > 0 ? `${delayMs} ms delay` : null,
    options.stopOnFailure !== DEFAULT_RUNNER_OPTIONS.stopOnFailure ? (options.stopOnFailure ? 'stop on failure' : 'keeps going after a failure') : null,
    options.stopAllOnFailure !== DEFAULT_RUNNER_OPTIONS.stopAllOnFailure ? 'stop entire run' : null,
    options.retries !== DEFAULT_RUNNER_OPTIONS.retries ? `retry ${options.retries}×` : null,
    options.isolated !== DEFAULT_RUNNER_OPTIONS.isolated ? 'isolated' : null,
  ].filter((x): x is string => !!x)
  const optionsChanged = optionsChanges.length
  const optionsSummary = optionsChanged > 0
    ? `Iterations, delay, retry, stop on failure, isolated — changed: ${optionsChanges.join(', ')}`
    : 'Iterations, delay, retry, stop on failure, isolated — all at their defaults'

  const summary = useMemo(() => {
    const done = entries.filter(e => e.state === 'success' || e.state === 'error')
    // Antes só contava state === 'error' (falha de transporte/rede) — deixava
    // de fora requests que responderam com 4xx/5xx ou cujo script quebrou,
    // que na prática também são "falhas" pro usuário.
    const failedRequests = done.filter(hasFailureReason).length
    const testsTotal = done.reduce((acc, e) => acc + (e.outcome?.tests.length ?? 0), 0)
    const testsPassed = done.reduce(
      (acc, e) => acc + (e.outcome?.tests.filter(t => t.passed).length ?? 0),
      0
    )
    return { done: done.length, total: entries.length, failedRequests, testsTotal, testsPassed }
  }, [entries])

  const failedEntries = useMemo(() => entries.filter(hasFailureReason), [entries])

  // Num run restaurado o campo Iterations mostra o valor atual (1), mas as
  // linhas podem vir de um run de 3 — usar o campo apagaria os rótulos "#2"
  // e "#3" e deixaria as repetições indistinguíveis. O que vale é o que as
  // linhas dizem.
  const shownIterations = useMemo(
    () => entries.reduce((max, e) => Math.max(max, e.iteration), 1),
    [entries]
  )

  const exportJUnit = async () => {
    const xml = buildJUnitXml({
      suiteName: item?.name ?? 'Collection run',
      // Todas as linhas: as que não rodaram (o run parou antes) e as que
      // o script pulou saem como <skipped> — ver runJUnit.
      requests: junitRequestsOf(entries, flowNameOf),
    })
    try {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeTextFile } = await import('@tauri-apps/plugin-fs')
      const filePath = await save({
        title: 'Export JUnit report',
        defaultPath: `${(item?.name ?? 'run').replace(/[\\/:*?"<>|]/g, '-')}.run-${fileStamp(runMeta.startedAt)}.junit.xml`,
        filters: [{ name: 'JUnit XML', extensions: ['xml'] }],
      })
      if (filePath) await writeTextFile(filePath, xml)
    } catch (e) { console.log('JUnit export error:', e) }
  }

  // Clique na linha do tempo: leva ao passo (mostrando todos, se o filtro o escondia).
  const pickTimelineEntry = (id: string) => {
    if (!visibleEntries.some(v => v.id === id)) {
      setResultFilter('all')
      setResultQuery('')
    }
    setFocusedEntryId(id)
    if (layout === 'side') setDetailId(id)
    requestAnimationFrame(() => document.getElementById(`runner-row-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  // Da comparação pro passo inteiro, em Results (que mostra o segundo run).
  const openInResults = (id: string) => {
    setResultView('results')
    setResultFilter('all')
    setResultQuery('')
    setFocusedEntryId(id)
    setDetailId(id)
    if (layout === 'inline') setExpandedIds(prev => new Set(prev).add(id))
    requestAnimationFrame(() => document.getElementById(`runner-row-${id}`)?.scrollIntoView({ block: 'nearest' }))
  }

  const copyFailureReport = async () => {
    // Vai pra um chat ou card: sem token nem chave (ver runRedaction).
    const r = makeRunRedactor(entries)
    const report = failedEntries
      .map(e => {
        const suffix = e.rowLabel ? ` [${e.rowLabel}]` : shownIterations > 1 ? ` (#${e.iteration})` : ''
        const flow = flowNameOf(e)
        const label = `${flow ? `${flow} / ` : ''}${e.method ?? ''} ${e.name}${suffix}`.trim()
        return r.text(`${label}\n${failureReason(e)}`)
      })
      .join('\n\n---\n\n')
    try {
      await navigator.clipboard.writeText(report)
      setCopiedReport(true)
      setTimeout(() => setCopiedReport(false), 1500)
    } catch (e) { console.log('Copy failure report error:', e) }
  }

  const exportRun = async () => {
    const report = buildRunReport({
      collectionName: item?.name ?? 'Collection run',
      environmentName: runMeta.environmentName,
      startedAt: runMeta.startedAt,
      finishedAt: runMeta.finishedAt,
      entries,
      isFailure: hasFailureReason,
      failureReason: e => failureReason(e),
      groupOf: flowNameOf,
    })
    // Data e hora no nome: exports do mesmo fluxo se acumulam na pasta, e
    // sem isso um sobrescreveria o outro.
    const stamp = fileStamp(report.startedAt)
    try {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeTextFile } = await import('@tauri-apps/plugin-fs')
      const filePath = await save({
        title: 'Export run',
        defaultPath: `${(item?.name ?? 'run').replace(/[\\/:*?"<>|]/g, '-')}.run-${stamp}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      if (filePath) await writeTextFile(filePath, JSON.stringify(report, null, 2))
    } catch (e) { console.log('Run export error:', e) }
  }

  if (!item) return null

  return (
    // modal={false}: com o padrão do Radix, o resto da tela fica inerte —
    // foco preso e cliques bloqueados —, e o painel do Claude ficava
    // inutilizável enquanto este modal estivesse aberto. Agora ele flutua
    // sobre o app sem desligá-lo.
    <Dialog open={open} modal={false} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent
        showCloseButton={false}
        showOverlay={false}
        // Clique fora NÃO fecha: estes modais seguram trabalho (um run em
        // andamento, uma seleção de mudanças) e ficam abertos junto da
        // árvore, então o clique fora é quase sempre pra olhar outra coisa —
        // não pra descartar. Fecha só no X ou no Esc.
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        // O Radix escuta o Esc no documento, na CAPTURA — antes de qualquer
        // campo. Sem isto o Esc pra limpar a busca, desfazer uma variável ou
        // fechar algo no editor fechava o Runner inteiro (e, com um run no ar,
        // o fechamento para o run). Num campo o Esc é dele; com um run no ar,
        // pausado ou um Send em andamento, fecha só pelo X.
        onEscapeKeyDown={e => {
          const target = e.target as HTMLElement | null
          const inField =
            !!target &&
            (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable || !!target.closest('.monaco-editor'))
          // Com o menu Reports aberto, o Esc fecha só ele.
          const menuOpen = !!document.querySelector('[data-reports-open="true"]')
          // Com um passo aberto ao lado, o Esc fecha o detalhe; o próximo, o Runner.
          if (!inField && !menuOpen && detailEntry) {
            e.preventDefault()
            setDetailId(null)
            return
          }
          if (inField || menuOpen || busy || paused) e.preventDefault()
        }}
        onKeyDown={handleRunnerKeyDown}
        // minWidth: o tamanho guardado no checklist pode ser estreito demais
        // pra lista com o detalhe ao lado.
        style={{ ...drag.contentProps.style, ...resize.style, minWidth: `min(${minWidth}px, calc(100vw - 32px))`, ...(resize.style.height ? { minHeight: `min(${MIN_HEIGHT}px, calc(100vh - 32px))` } : {}) }}
        // O DialogContent base vem com "ring-1 ring-foreground/10" do preset
        // shadcn importado em globals.css — sem token "pm-*" próprio, esse
        // "foreground" cai no cinza quase branco do tema shadcn padrão,
        // sobrando como um halo claro em volta do painel escuro. ring-0
        // cancela isso (border-pm-border já dá o contorno certo).
        className={`bg-pm-bg border border-pm-border ring-0 text-pm-text ${
          // Altura fixa com o detalhe ao lado: pelo conteúdo, a janela pulava
          // de tamanho a cada passo ou aba.
          // A comparação fica do mesmo tamanho: alternar Results e Compare
          // fazia a janela encolher e crescer.
          layout === 'side' && listEntries.length > 0 ? 'sm:max-w-5xl h-[78vh]' : 'sm:max-w-2xl'
        } max-h-[85vh] p-0 flex flex-col overflow-hidden rounded-lg gap-0 ${resize.resizing || split.dragging || ioSplit.dragging ? 'select-none' : ''}`}
      >
        {RESIZE_HANDLES.map(({ edge, className }) => (
          <div
            key={edge}
            data-resize-edge={edge}
            {...resize.handleProps(edge)}
            title="Drag to resize — double-click for the default size"
            className={`absolute z-40 hover:bg-[#f26b3a]/30 ${className}`}
          />
        ))}
        <div
          data-resize-edge="se"
          {...resize.handleProps('se')}
          title="Drag to resize — double-click for the default size"
          className="absolute bottom-0 right-0 z-40 h-3.5 w-3.5 cursor-nwse-resize"
        >
          <svg viewBox="0 0 10 10" className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 text-pm-text-muted/70">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </div>
        {/* Header — também a alça de arrastar: um run longo costuma precisar
            ficar visível junto da request que está sendo depurada. */}
        <div
          {...drag.handleProps}
          onDoubleClick={drag.reset}
          title="Drag to move — double-click to recenter"
          className="h-12 shrink-0 flex items-center justify-between px-4 border-b border-pm-border select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Play size={14} className="text-[#f26b3a] shrink-0" />
            <DialogTitle className="text-sm font-semibold truncate text-pm-text">
              Run: {item.name}
            </DialogTitle>
            {removed.size > 0 && (
              <span className="shrink-0 text-[11px] text-pm-text-muted">
                · {removed.size} removed
              </span>
            )}
          </div>
          <button
            onClick={reloadAllSteps}
            onDoubleClick={e => e.stopPropagation()}
            disabled={busy}
            aria-label="Reload all the steps"
            title={
              removed.size > 0
                ? `Reload all the steps of the folder (${removed.size} removed come back)`
                : 'Reload all the steps of the folder'
            }
            className="ml-auto mr-1 h-7 w-7 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RefreshCw size={14} />
          </button>
          <button
            onClick={toggleMaximized}
            onDoubleClick={e => e.stopPropagation()}
            title={resize.maximized ? 'Restore the size' : 'Maximize'}
            aria-label={resize.maximized ? 'Restore the size' : 'Maximize'}
            className="mr-1 h-7 w-7 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
          >
            {resize.maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            onClick={onClose}
            aria-label="Close"
            className="h-7 w-7 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        {requests.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-pm-text-muted py-16">
            {allRequests.length > 0 ? (
              <>
                <p className="text-xs">All the steps were removed from this run.</p>
                <button
                  onClick={reloadAllSteps}
                  className="flex items-center gap-1 text-xs text-pm-text-secondary hover:text-pm-text cursor-pointer"
                >
                  <RefreshCw size={12} /> Reload all the steps
                </button>
              </>
            ) : (
              <p className="text-xs">This folder has no requests.</p>
            )}
          </div>
        ) : (
          <>
            {/* Config */}
            <div className="px-4 py-3 border-b border-pm-border flex flex-wrap items-center gap-3 shrink-0">
              {/* Tabela de dados: um caso por linha, em vez de duplicar o
                  fluxo inteiro pra variar um campo. */}
              <div className="flex items-center gap-1.5">
                <label className="text-[11px] text-pm-text-muted">Data</label>
                {dataSet ? (
                  <div className="relative flex items-center gap-1.5 h-7 px-2 rounded-md bg-pm-surface border border-pm-border">
                    <Table2 size={12} className="text-[#4ff09d] shrink-0" />
                    <span className="text-[11px] text-pm-text max-w-[150px] truncate" title={dataFileName}>
                      {dataFileName}
                    </span>
                    {/* Escolher linhas: refazer só os casos 3 e 7 sem editar o arquivo. */}
                    <button
                      onClick={() => setRowsPickerOpen(o => !o)}
                      disabled={running || paused}
                      title="Choose which rows run"
                      className={`text-[10px] shrink-0 rounded px-1 cursor-pointer border-none bg-transparent hover:bg-pm-hover disabled:opacity-50 ${
                        excludedRows.size > 0 ? 'text-[#f26b3a] font-semibold' : 'text-pm-text-muted'
                      }`}
                    >
                      {excludedRows.size > 0
                        ? `${dataSet.rows.length - excludedRows.size}/${dataSet.rows.length} rows`
                        : `${dataSet.rows.length} row${dataSet.rows.length === 1 ? '' : 's'}`}{' '}
                      · {dataSet.columns.length} col{dataSet.columns.length === 1 ? '' : 's'}
                      <ChevronDown size={10} className="ml-0.5 inline" />
                    </button>
                    {rowsPickerOpen && (
                      <>
                        <div className="fixed inset-0 z-20" onClick={() => setRowsPickerOpen(false)} />
                        <div className="absolute left-0 top-8 z-30 w-[280px] rounded-lg border border-pm-border bg-pm-surface p-1.5 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.5)]">
                          <div className="flex items-center gap-2 px-1.5 pb-1.5 text-[10.5px] text-pm-text-muted">
                            <span className="flex-1">Rows to run</span>
                            <button onClick={() => setExcludedRows(new Set())} className="hover:text-pm-text cursor-pointer">All</button>
                            <button
                              onClick={() => setExcludedRows(new Set(dataSet.rows.map((_, i) => i)))}
                              className="hover:text-pm-text cursor-pointer"
                            >
                              None
                            </button>
                          </div>
                          <div className="max-h-[260px] overflow-y-auto">
                            {dataSet.rows.map((row, i) => (
                              <label key={i} className="flex items-center gap-2 rounded px-1.5 py-1 text-[11px] text-pm-text-secondary hover:bg-pm-hover cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={!excludedRows.has(i)}
                                  onChange={e =>
                                    setExcludedRows(prev => {
                                      const next = new Set(prev)
                                      if (e.target.checked) next.delete(i)
                                      else next.add(i)
                                      return next
                                    })
                                  }
                                  className="accent-[#f26b3a]"
                                />
                                <span className="w-6 shrink-0 text-right tabular-nums text-pm-text-muted">{i + 1}</span>
                                <span className="truncate">{rowLabel(row, dataSet.columns, i, dataSet.rows)}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                    <button
                      onClick={clearDataFile}
                      disabled={running || paused}
                      title="Remove the data file"
                      className="shrink-0 text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer border-none bg-transparent disabled:opacity-40"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={handlePickDataFile}
                    disabled={running || paused}
                    title="Run the flow once per row of a CSV or JSON file — each column becomes a variable"
                    className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-pm-surface border border-pm-border text-[11px] text-pm-text-secondary hover:text-pm-text hover:border-[#f26b3a]/60 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Table2 size={12} />
                    Choose file
                  </button>
                )}
              </div>

              {dataError && (
                <span className="text-[10.5px] text-rose-400 max-w-[260px]" title={dataError}>
                  {dataError}
                </span>
              )}

              <div className="flex items-center gap-1.5">
                <label className="text-[11px] text-pm-text-muted">Environment</label>
                <select
                  value={runEnvId ?? ''}
                  aria-label="Environment"
                  disabled={running || paused || !!compareBase}
                  title={compareBase ? 'The environment of the second run being compared — click Edit steps to choose another one' : undefined}
                  onChange={e => setRunEnvId(e.target.value || null)}
                  className="h-7 px-2 rounded-md bg-pm-surface border border-pm-border text-xs text-pm-text outline-none focus:border-[#f26b3a]/60 disabled:opacity-50 max-w-[160px]"
                >
                  <option value="">No Environment</option>
                  {environments.map(env => (
                    <option key={env.id} value={env.id}>
                      {env.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Options: o que se ajusta uma vez e fica (iterações, espera,
                  retry, parar na falha, isolado). Fora da barra, que ficava
                  amontoada; o botão diz quantas estão fora do padrão. O
                  conteúdo fica montado (só escondido) — os atalhos e o
                  Ctrl+Enter continuam lendo os mesmos campos. */}
              <div
                className="relative"
                data-reports-open={optionsOpen ? 'true' : undefined}
                onKeyDown={e => {
                  if (e.key === 'Escape' && optionsOpen) {
                    e.stopPropagation()
                    setOptionsOpen(false)
                  }
                }}
              >
                <button
                  onClick={e => {
                    setOptionsSide(popoverSide(e.currentTarget, e.currentTarget.closest('[data-slot="dialog-content"]'), 300, 'left'))
                    setOptionsOpen(o => !o)
                  }}
                  aria-expanded={optionsOpen}
                  title={optionsSummary}
                  className={`flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-pm-surface border text-[11px] transition-colors cursor-pointer ${
                    optionsChanged > 0 ? 'border-[#f26b3a]/50 text-pm-text' : 'border-pm-border text-pm-text-secondary hover:text-pm-text'
                  }`}
                >
                  <SlidersHorizontal size={12} />
                  Options{optionsChanged > 0 ? ` · ${optionsChanged}` : ''}
                  <ChevronDown size={10} />
                </button>
                {optionsOpen && <div className="fixed inset-0 z-20" onClick={() => setOptionsOpen(false)} />}
                <div
                  role="dialog"
                  aria-label="Run options"
                  hidden={!optionsOpen}
                  className={`absolute ${optionsSide === 'left' ? 'left-0' : 'right-0'} top-8 z-30 w-[300px] flex-col gap-2.5 rounded-lg border border-pm-border bg-pm-surface p-3 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.6)] flex`}
                >
                  <div className="flex items-center gap-1.5">
                    <label className="text-[11px] text-pm-text-muted">Iterations</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={dataSet ? dataSet.rows.length - excludedRows.size : iterationsText ?? iterations}
                      aria-label="Iterations"
                      // Com tabela, quem manda é o número de linhas: cada uma é um
                      // caso, e um número à parte criaria combinação sem sentido.
                      disabled={running || paused || !!dataSet}
                      title={dataSet ? 'One iteration per row of the data file' : undefined}
                      onChange={e => {
                        setIterationsText(e.target.value)
                        const n = Math.trunc(Number(e.target.value))
                        if (e.target.value.trim() && n >= 1) setIterations(Math.min(50, n))
                      }}
                      onBlur={() => setIterationsText(null)}
                      className="w-14 h-7 px-2 rounded-md bg-pm-surface border border-pm-border text-xs text-pm-text outline-none focus:border-[#f26b3a]/60 disabled:opacity-50"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="text-[11px] text-pm-text-muted">Delay (ms)</label>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      value={delayMs}
                      aria-label="Delay between requests, in milliseconds"
                      disabled={running || paused}
                      onChange={e => setDelayMs(Math.max(0, Number(e.target.value) || 0))}
                      className="w-16 h-7 px-2 rounded-md bg-pm-surface border border-pm-border text-xs text-pm-text outline-none focus:border-[#f26b3a]/60 disabled:opacity-50"
                    />
                  </div>

                  {/* Opções que valem entre sessões (o run_collection do MCP
                      também as lê). */}
                  <label
                    className="flex items-center gap-1.5 text-[11px] text-pm-text-muted cursor-pointer"
                    title="Stop at the first step that fails — the rest stays pending, except the steps marked “Always run” (cleanup)"
                  >
                    <input
                      type="checkbox"
                      checked={options.stopOnFailure}
                      disabled={running || paused}
                      onChange={e => setOptions(
                        // Desliga junto: senão "Stop entire run" fica marcado e cinza,
                        // escondido, e reaparece ligado se "Stop on failure" voltar.
                        e.target.checked ? { stopOnFailure: true } : { stopOnFailure: false, stopAllOnFailure: false }
                      )}
                      className="accent-[#f26b3a]"
                    />
                    Stop on failure
                  </label>
                  {(multiFlow || !!dataSet) && (
                    <label
                      className="flex items-center gap-1.5 text-[11px] text-pm-text-muted cursor-pointer"
                      title="By default, a failed flow (or data row) only stops itself — the next, independent one still runs. Turn this on to stop the whole run at the first failure, like a lone step at the root."
                    >
                      <input
                        type="checkbox"
                        checked={options.stopAllOnFailure}
                        disabled={running || paused || !options.stopOnFailure}
                        onChange={e => setOptions({ stopAllOnFailure: e.target.checked })}
                        className="accent-[#f26b3a]"
                      />
                      Stop entire run
                    </label>
                  )}
                  <div
                    className="flex items-center gap-1.5"
                    title="Redo a step that failed because of the network or the gateway (timeout, connection error, 502, 503, 504) or asked to slow down (429, waiting what Retry-After says, up to 30 s). A 4xx, a 500 or a failed test is never redone — the service answered. A POST or PATCH is redone only when it never reached the server (DNS, connection refused): after a timeout or a 502/503/504 it may have created the order or payment."
                  >
                    <label className="text-[11px] text-pm-text-muted">Retry</label>
                    <select
                      value={options.retries}
                      aria-label="Retry"
                      disabled={running || paused}
                      onChange={e => setOptions({ retries: Number(e.target.value) })}
                      className="h-7 px-1.5 rounded-md bg-pm-surface border border-pm-border text-xs text-pm-text outline-none focus:border-[#f26b3a]/60 disabled:opacity-50"
                    >
                      {Array.from({ length: MAX_RETRIES + 1 }, (_, n) => (
                        <option key={n} value={n}>{n === 0 ? 'Off' : `${n}×`}</option>
                      ))}
                    </select>
                    {options.retries > 0 && (
                      <label
                        className="flex items-center gap-1 text-[11px] text-pm-text-muted cursor-pointer"
                        title="Also redo a PUT after a timeout or a 502/503/504. A PUT usually replaces the same record, so repeating it is safe — turn this off if your API creates records with PUT; then a PUT is redone only when it never reached the server, like a POST."
                      >
                        <input
                          type="checkbox"
                          checked={options.retryPut}
                          disabled={running || paused}
                          onChange={e => setOptions({ retryPut: e.target.checked })}
                          className="accent-[#f26b3a]"
                        />
                        PUT too
                      </label>
                    )}
                  </div>
                  <label
                    className="flex items-center gap-1.5 text-[11px] text-pm-text-muted cursor-pointer"
                    title="Variables set by the scripts count only during this run — the saved environment does not change (except the token a token step gets, so the next run reuses it instead of signing in again). Cookies the run receives are not kept either"
                  >
                    <input
                      type="checkbox"
                      checked={options.isolated}
                      disabled={running || paused}
                      onChange={e => setOptions({ isolated: e.target.checked })}
                      className="accent-[#f26b3a]"
                    />
                    Isolated
                  </label>

                </div>
              </div>

              <div className="ml-auto flex items-center gap-2">
                {running && (
                  <>
                    {/* Pedida, não é clicável: quem clica de novo por dúvida
                        não pode desfazer a pausa sem querer (isso é o "Keep
                        running" da faixa). Largura fixa: o Stop não sai do lugar. */}
                    <button
                      onClick={handlePause}
                      disabled={pausing}
                      title={pausing ? 'Pause requested — it holds as soon as the request in flight ends' : 'Finish the request in flight, then hold — Resume picks up from the next one'}
                      className={`flex min-w-[88px] items-center justify-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold border transition-colors ${
                        pausing
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 cursor-default'
                          : 'bg-pm-surface border-pm-border text-pm-text-secondary hover:text-pm-text hover:border-[#f26b3a]/60 cursor-pointer'
                      }`}
                    >
                      <Pause size={12} className={pausing ? 'animate-pulse' : ''} /> {pausing ? 'Pausing…' : 'Pause'}
                    </button>
                    <button
                      onClick={handleStop}
                      className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-red-900/40 border border-red-800/60 text-red-300 hover:bg-red-900/60 transition-colors cursor-pointer"
                    >
                      <Square size={12} /> Stop
                    </button>
                  </>
                )}
                {/* Send de um passo sozinho: antes não havia como pará-lo, e
                    o Runner ficava ocupado até a resposta (ou o timeout). */}
                {!running && stepRunningId && (
                  <button
                    onClick={handleStopStep}
                    title="Stop the request being sent — the row keeps its previous result"
                    className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-red-900/40 border border-red-800/60 text-red-300 hover:bg-red-900/60 transition-colors cursor-pointer"
                  >
                    <Square size={12} /> Stop send
                  </button>
                )}
                {!running && paused && (
                  <>
                    <button
                      onClick={handleResume}
                      className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-[#f26b3a] text-white hover:bg-[#f26b3a]/90 transition-colors cursor-pointer"
                    >
                      <Play size={12} /> Resume
                    </button>
                    <button
                      onClick={handleStop}
                      title="Give up on resuming — keep the results so far"
                      className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-red-900/40 border border-red-800/60 text-red-300 hover:bg-red-900/60 transition-colors cursor-pointer"
                    >
                      <Square size={12} /> Stop
                    </button>
                  </>
                )}
                {!running && !paused && (
                  <button
                    onClick={() => { setPendingRunOverrides({ ...freshEditsRef.current }); setCheckVarsMode('check') }}
                    disabled={selectedCount === 0}
                    title="Check that every variable used by the selected requests (body, URL, headers, auth and scripts) exists in the run environment"
                    className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-pm-surface border border-pm-border text-pm-text-secondary hover:text-pm-text hover:border-[#f26b3a]/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ListChecks size={12} /> Check variables
                  </button>
                )}
                {!busy && !paused && entries.length === 0 && environments.length > 1 && (
                  <button
                    onClick={() => { flushVarDrafts(); setRunPairOpen(true) }}
                    disabled={selectedCount === 0 || (!!dataSet && excludedRows.size >= dataSet.rows.length)}
                    title="Run the selected requests in two environments, one after the other, and compare the results"
                    className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-pm-surface border border-pm-border text-pm-text-secondary hover:text-pm-text hover:border-[#f26b3a]/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <GitCompareArrows size={12} /> Run and compare…
                  </button>
                )}
                {!running && !paused && (
                  <button
                    onClick={() => startRun()}
                    disabled={selectedCount === 0 || busy || !!compareBase || (!!dataSet && excludedRows.size >= dataSet.rows.length)}
                    title={compareBase ? 'Two runs are being compared — use Edit steps or Run again in… below' : undefined}
                    className="flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold bg-[#f26b3a] text-white hover:bg-[#f26b3a]/90 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Play size={12} /> Run
                  </button>
                )}
              </div>
            </div>

            {/* Leitor de tela: o fim do run, que só aparecia nas cores da lista. */}
            <div role="status" className="sr-only">
              {!busy && !paused && !restoredAt && entries.length > 0 &&
                `Run finished: ${summary.done} of ${summary.total} done, ${summary.failedRequests} failed`}
            </div>

            {newerRun && !busy && !paused && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-pm-border bg-[#f26b3a]/[0.07] text-[11px] text-pm-text-muted">
                <History size={11} className="shrink-0 text-[#f26b3a]" />
                <span className="min-w-0 truncate">
                  A newer run of this folder finished at {formatRunTime(newerRun.finishedAt)}
                  {newerRun.environmentName ? <> in {newerRun.environmentName}</> : null} — started outside this window (Claude, by MCP).
                </span>
                <button
                  onClick={() => void loadNewerRun()}
                  className="ml-auto shrink-0 cursor-pointer text-[#f26b3a] hover:text-[#ff8a5c]"
                >
                  Load it
                </button>
              </div>
            )}

            {/* Um resultado restaurado é indistinguível de um recém-executado
                olhando só as linhas; sem esta faixa, um run de ontem passa por
                run de agora. */}
            {(restoredAt || restoredTruncated) && !running && entries.length > 0 && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-pm-border bg-pm-hover/40 text-[11px] text-pm-text-muted">
                <History size={11} className="shrink-0" />
                <span className="truncate">
                  Last run{restoredAt ? <> · {formatRunTime(restoredAt)}</> : null}
                  {restoredTruncated && (
                    <span className="text-amber-400/90"> · too large to store in full, some rows were dropped</span>
                  )}
                </span>
              </div>
            )}

            {/* Progresso: quantos já foram e qual está indo — antes só dava pra
                saber olhando a lista rolar. */}
            {running && entries.length > 0 && (() => {
              const done = entries.filter(e => e.state === 'success' || e.state === 'error').length
              const current = entries.find(e => e.state === 'running')
              const pct = Math.round((done / entries.length) * 100)
              return (
                <div className="shrink-0 px-4 py-1.5 border-b border-pm-border" data-run-progress>
                  <div className="mb-1 flex items-center gap-2 text-[11px] text-pm-text-muted">
                    {pausing ? (
                      <PausingNotice stepName={current?.name} onCancel={cancelPause} />
                    ) : (
                      <span className="truncate">
                        Running {Math.min(done + 1, entries.length)} of {entries.length}
                        {current ? <> · <span className="text-pm-text-secondary">{current.name}</span></> : null}
                      </span>
                    )}
                    <span className="ml-auto tabular-nums">{pct}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Run progress"
                    aria-valuemin={0}
                    aria-valuemax={entries.length}
                    aria-valuenow={done}
                    className="h-1 overflow-hidden rounded-full bg-pm-hover"
                  >
                    <div className={`h-full rounded-full transition-[width] duration-300 ${pausing ? 'bg-amber-400' : 'bg-[#f26b3a]'}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })()}

            {paused && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-amber-500/30 bg-amber-500/10 text-[11px] text-pm-text-secondary">
                <Pause size={11} className="shrink-0 text-amber-400" />
                <span className="truncate">
                  <b className="font-semibold text-amber-300">Paused</b> · {pausedAtIndex}/{entries.length} done — Resume continues
                  {entries[pausedAtIndex] ? <> from <span className="text-pm-text">{entries[pausedAtIndex].name}</span></> : ' from the next request'}
                </span>
              </div>
            )}

            {listEntries.length > 0 && (
              <div
                className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-1.5 border-b border-pm-border"
                title="Shortcuts: Ctrl+Enter run · F failures only · / search · ↑↓ move · Enter expand"
              >
                {compareBase && !busy && !paused && (
                  <div className="flex items-center rounded-md border border-pm-border p-0.5">
                    {(['results', 'compare'] as const).map(value => (
                      <button
                        key={value}
                        onClick={() => setResultView(value)}
                        title={value === 'compare' ? `${envLabel(compareBase.environmentName)} → ${envLabel(runMeta.environmentName)}` : `The run in ${envLabel(runMeta.environmentName)}`}
                        className={`flex h-5 items-center gap-1 rounded px-2 text-[11px] cursor-pointer transition-colors ${
                          resultView === value ? 'bg-pm-hover text-pm-text' : 'text-pm-text-muted hover:text-pm-text'
                        }`}
                      >
                        {value === 'compare' && <GitCompareArrows size={10} />}
                        {value === 'compare' ? 'Compare' : 'Results'}
                      </button>
                    ))}
                  </div>
                )}
                {/* Filtros, busca e o painel ao lado são da lista de resultados:
                    na comparação (que tem o "Differences only") não faziam nada. */}
                {!comparing && (<>
                <div className="flex items-center rounded-md border border-pm-border p-0.5" role="group" aria-label="Show">
                  {RESULT_FILTERS.map(value => {
                    const count = value === 'all' ? listEntries.length : listEntries.filter(e => matchesResultFilter(e, value)).length
                    // Skipped só aparece quando há algum: quase nunca há.
                    if (value === 'skipped' && count === 0 && resultFilter !== 'skipped') return null
                    return (
                      <button
                        key={value}
                        onClick={() => setResultFilter(value)}
                        aria-pressed={resultFilter === value}
                        className={`flex h-5 items-center gap-1 rounded px-2 text-[11px] cursor-pointer transition-colors ${
                          resultFilter === value ? 'bg-pm-hover text-pm-text' : 'text-pm-text-muted hover:text-pm-text'
                        }`}
                      >
                        {value === 'failed' && count > 0 && <span className="size-1.5 rounded-full bg-[#ff7b7b]" aria-hidden />}
                        {`${RESULT_FILTER_LABEL[value]} ${count}`}
                      </button>
                    )
                  })}
                </div>
                <div className="relative w-44">
                  <Search size={11} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-pm-text-muted" />
                  <input
                    ref={searchRef}
                    value={resultQuery}
                    onChange={e => setResultQuery(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Escape' && resultQuery) { e.stopPropagation(); setResultQuery('') } }}
                    placeholder="Find a step…  ( / )"
                    title="Name, flow, case, method, status (422 or 4xx) or URL — several words must all match"
                    className="h-6 w-full rounded-md border border-pm-border bg-pm-surface pl-6 pr-2 text-[11px] text-pm-text outline-none focus:border-[#f26b3a]/60"
                  />
                </div>
                {multiFlow && flowsPassed.total > 0 && (
                  <span className="flex items-center gap-1 text-[11px] text-pm-text-muted">
                    <Layers size={11} />
                    flows {flowsPassed.passed}/{flowsPassed.total} passed
                  </span>
                )}
                </>)}
                {!comparing && <button
                  onClick={() => setLayout(layout === 'side' ? 'inline' : 'side')}
                  aria-pressed={layout === 'side'}
                  aria-label="Show the step detail beside the list"
                  title={layout === 'side' ? 'Detail beside the list — click to open steps inside the list instead' : 'Steps open inside the list — click to show the detail beside it'}
                  className={`ml-auto flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] cursor-pointer transition-colors ${
                    layout === 'side' ? 'border-[#f26b3a]/50 text-pm-text bg-pm-hover' : 'border-pm-border text-pm-text-muted hover:text-pm-text'
                  }`}
                >
                  <PanelRight size={11} />
                </button>}
                <button
                  onClick={() => setShowVariables(v => !v)}
                  aria-pressed={showVariables}
                  title="Every variable of this run: who set it, who used it, its value (secrets hidden)"
                  className={`${comparing ? 'ml-auto ' : ''}flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] cursor-pointer transition-colors ${
                    showVariables ? 'border-[#f26b3a]/50 text-pm-text bg-pm-hover' : 'border-pm-border text-pm-text-muted hover:text-pm-text'
                  }`}
                >
                  <Braces size={11} /> Variables
                </button>
              </div>
            )}
            {showVariables && listEntries.length > 0 && (
              <div className="shrink-0 max-h-56 overflow-y-auto border-b border-pm-border px-4 py-2">
                <RunVariablesTable variables={runVariables} />
              </div>
            )}

            {stoppedOnFailure && !running && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-pm-border bg-red-500/[0.06] text-[11px] text-pm-text-muted">
                <Ban size={11} className="shrink-0 text-[#ff7b7b]" />
                <span className="truncate" title={countedLabels(stoppedOnFailure, Infinity)}>
                  Stopped on failure at <span className="text-pm-text">{countedLabels(stoppedOnFailure)}</span>
                  {(() => {
                    // O que de fato aconteceu depois: com vários flows ou com
                    // tabela de dados, os outros seguiram.
                    const cleanupRan = entries.some(e => e.cleanup)
                    // Falha num passo solto na raiz (fora dos flows) para tudo.
                    const stoppedAtRoot = entries.some(e => hasFailureReason(e) && !flowGroups.get(e.itemId))
                    const others = stoppedEntireRun
                      ? 'the rest stayed pending'
                      : multiFlow && !stoppedAtRoot
                      ? 'the other flows continued'
                      : entries.some(e => e.rowIndex !== undefined)
                        ? 'the next rows continued'
                        : 'the rest stayed pending'
                    return ` — ${cleanupRan ? 'cleanup steps (Always run) ran; ' : ''}${others}`
                  })()}
                </span>
              </div>
            )}
            {cleanupLeft.length > 0 && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-pm-border bg-pm-hover/40 text-[11px] text-pm-text-muted">
                <ShieldCheck size={11} className="shrink-0 text-[#4ff09d]" />
                <span className="truncate" title={cleanupLeft.map(e => e.name).join(', ')}>
                  Stopped before {cleanupLeft.length} cleanup step{cleanupLeft.length === 1 ? '' : 's'} (Always run)
                </span>
                <button
                  onClick={() => void handleRunCleanup()}
                  title="Send only the cleanup steps, with the values this run left"
                  className="ml-auto shrink-0 cursor-pointer text-[#f26b3a] hover:text-[#ff8a5c]"
                >
                  Run cleanup
                </button>
              </div>
            )}
            {pairNextEnvId && (running || paused) && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-pm-border bg-pm-hover/40 text-[11px] text-pm-text-muted">
                <GitCompareArrows size={11} className="shrink-0 text-[#f26b3a]" />
                <span className="truncate">
                  Run 1 of 2 · {envLabel(runMeta.environmentName)} — next, the same steps in {envLabel(environments.find(e => e.id === pairNextEnvId)?.name)}. Stop cancels both.
                </span>
              </div>
            )}
            {isolatedRun && (running || paused) && (
              <div className="shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-pm-border bg-pm-hover/40 text-[11px] text-pm-text-muted">
                <ShieldCheck size={11} className="shrink-0 text-[#4ff09d]" />
                <span className="truncate">Isolated run — variables set by the scripts are not saved to the environment (only the token from a token step is)</span>
              </div>
            )}

            {/* Checklist ou resultados */}
            <div ref={split.containerRef} className="flex flex-1 min-h-[120px] overflow-hidden">
            <div
              data-runner-scroll
              // @container: com a lista estreita, a barrinha de tempo da linha
              // some antes de o nome do passo sumir.
              className={`@container min-w-0 overflow-y-auto ${sideDetail ? 'shrink-0' : 'flex-1'}`}
              style={
                sideDetail
                  ? { width: `${split.ratio * 100}%`, minWidth: `min(${MIN_LIST}px, 50%)`, maxWidth: `max(50%, calc(100% - ${MIN_DETAIL}px))` }
                  : undefined
              }
            >
              {comparing ? (
                <RunComparePanel
                  entriesA={comparedEntries}
                  entriesB={entries}
                  labelA={envLabel(compareBase.environmentName)}
                  labelB={envLabel(runMeta.environmentName)}
                  groupOf={flowNameOf}
                  folderRequestIds={allRequests.map(r => r.id)}
                  openKeys={compareOpenKeys}
                  setOpenKeys={setCompareOpenKeys}
                  onOpenResult={openInResults}
                />
              ) : (
                <div className="flex flex-col gap-1 p-2">
                  {entries.length === 0 && (
                    <label className="flex items-center gap-2 text-[11px] text-pm-text-muted cursor-pointer px-2 py-1.5">
                      <input
                        type="checkbox"
                        checked={selectedCount > 0 && selectedCount === requests.filter(runsHere).length}
                        onChange={e => toggleAll(e.target.checked)}
                        className="accent-[#f26b3a]"
                      />
                      {selectedCount}/{requests.length} selected
                    </label>
                  )}
                  {visibleEntries.length === 0 && (
                    <p className="px-2 py-6 text-center text-[11px] text-pm-text-muted">
                      {resultFilter !== 'all' && !resultQuery ? `No ${RESULT_FILTER_LABEL[resultFilter].toLowerCase()} steps in this run.` : 'No step matches the filter.'}
                    </p>
                  )}
                  {visibleEntries.map((entry, visibleIndex) => {
                    const flow = multiFlow ? flowGroups.get(entry.itemId) : undefined
                    const previousVisible = visibleEntries[visibleIndex - 1]
                    const showFlowHeader =
                      !!flow &&
                      (!previousVisible ||
                        flowGroups.get(previousVisible.itemId)?.id !== flow.id ||
                        previousVisible.iteration !== entry.iteration)
                    // Passo solto na raiz logo depois das linhas de um flow (um
                    // "Report"/"Cleanup" depois dos cenários): sem um cabeçalho
                    // próprio ele parecia ser do último flow — e a falha dele
                    // não entrava no placar daquele cabeçalho.
                    const showRootHeader =
                      multiFlow && !flow && !!previousVisible && !!flowGroups.get(previousVisible.itemId)
                    // O caso (linha do arquivo ou iteração) vai no cabeçalho do
                    // grupo: depois do nome da request ele era cortado, e não
                    // dava pra saber de qual caso era o passo.
                    const caseLabel = entry.rowLabel ?? (shownIterations > 1 ? `Iteration ${entry.iteration}` : null)
                    const showCaseHeader =
                      !!caseLabel && !showFlowHeader && !showRootHeader && previousVisible?.iteration !== entry.iteration
                    const flowStat = flow ? flowStats.get(`${flow.id}#${entry.iteration}`) : undefined
                    const isExpanded = sideDetail ? detailId === entry.id : expandedIds.has(entry.id)
                    const isCurrent = sideDetail && detailId === entry.id
                    const seg = waterfall.segments.get(entry.id)
                    // Linha fechada que não mudou: devolve o MESMO elemento, e o
                    // React pula ela inteira. Refazer todas a cada passo punha
                    // um run de 650 passos a 3 por segundo. Entra aqui tudo que
                    // uma linha fechada mostra; os botões passam pelo rowActions,
                    // que tem sempre as funções de agora. A barra de tempo vale
                    // com 1% de folga: a escala muda um pouco a cada passo.
                    const rowDeps: unknown[] = [
                      entry, showFlowHeader, showRootHeader, showCaseHeader, caseLabel, visibleIndex === 0,
                      flow?.name, flowStat?.done, flowStat?.total, flowStat?.failed,
                      focusedEntryId === entry.id, sideDetail, busy, paused, dataMissing, previousRun,
                      requests, bodyDrafts[entry.itemId], stepColors.get(entry.itemId), !!chosenColors[entry.itemId],
                      seg ? `${Math.round(seg.left)}:${Math.round(seg.width)}` : null,
                      waterfall.slowestId === entry.id && waterfall.segments.size > 1,
                      // Antes do run, a linha também muda com marcação, delay,
                      // limpeza e Run do flow — sem entrar aqui, a linha em
                      // cache não redesenhava ao marcar/desmarcar. O cabeçalho
                      // do flow (nesta linha, se for a primeira dele) depende
                      // da marcação e do envio de TODOS os passos do flow, não só desta.
                      checked[entry.itemId], stepDelays[entry.itemId], alwaysRun.has(entry.itemId),
                      flow ? runningFlows.has(flow.id) : false,
                      flow ? pausedFlows.has(flow.id) : false,
                      showFlowHeader && flow
                        ? requests.filter(r => flowGroups.get(r.id)?.id === flow.id).map(r => `${checked[r.id] ? 1 : 0}${quickResults[r.id]?.state ?? ''}`).join()
                        : null,
                    ]
                    const cachedRow = isExpanded ? undefined : rowCache.get(entry.id)
                    if (cachedRow && cachedRow.deps.every((d, i) => Object.is(d, rowDeps[i]))) return cachedRow.element
                    const tests = entry.outcome?.tests ?? []
                    const testsPassed = tests.filter(t => t.passed).length
                    const failed = hasFailureReason(entry)
                    const scriptLogs = entry.outcome?.logs ?? []
                    const variablesSet = entry.outcome?.variablesSet ?? []
                    const variablesRemovedCount = variablesSet.filter(v => v.removed).length
                    const variablesSetCount = variablesSet.length - variablesRemovedCount
                    // Não é só falha que pode expandir — uma request de sucesso
                    // com console.log(...) ou pm.environment.set(...) nos
                    // scripts também precisa dar pra abrir e ver o que foi
                    // logado/atribuído, sem precisar do Console global (que
                    // mistura tudo de todas as requests do app) ou abrir o
                    // painel de Environment pra conferir o valor.
                    // Teste falhando também abre a linha: sem isso dava pra ver "2/3" e não ter
                    // como descobrir qual asserção quebrou.
                    const hasFailedTest = tests.some(t => !t.passed)
                    // O corpo da resposta abre a linha mesmo numa request que
                    // deu 200 e passou em tudo: ver o que a API devolveu é
                    // metade do motivo de rodar o fluxo.
                    // fullResponseBody primeiro: o snippet é um recorte de 2000
                    // caracteres feito pro texto da falha, não pra leitura. Um
                    // run restaurado pode só ter o snippet (ver runHistory).
                    const responseBody = entry.outcome?.fullResponseBody || entry.outcome?.responseBodySnippet
                    const shownBytes = responseBody ? new TextEncoder().encode(responseBody).length : 0
                    const totalBytes = entry.outcome?.responseSize
                    const bodyTruncated = totalBytes !== undefined && totalBytes > shownBytes
                    // 4xx/5xx que as asserções declararam esperado — passa,
                    // mas não é um 200 e a linha não deve fingir que é.
                    const expectedError = isExpectedErrorStatus(entry)
                    const sentHeaderEntries = Object.entries(entry.outcome?.sentHeaders ?? {})
                    // O texto cru vem da collection, não do histórico do run:
                    // guardá-lo duplicaria o que já está na árvore, e é a
                    // árvore que a edição altera.
                    const source = requests.find(r => r.id === entry.itemId)
                    // Ainda sem run de verdade: a mesma linha, mas com os
                    // controles de ANTES de rodar (marcar, delay, Run
                    // individual) no lugar de Run from here.
                    const isPreview = entries.length === 0
                    const flowSteps = isPreview && flow ? requests.filter(r => runsHere(r) && flowGroups.get(r.id)?.id === flow.id) : []
                    const flowSending = flowSteps.some(r => quickResults[r.id]?.state === 'running')
                    const flowChecked = flowSteps.filter(r => checked[r.id]).length
                    const stepDelay = stepDelays[entry.itemId]
                    const scriptableRequest = source?.request
                    const rawUrl = source?.request?.url ?? ''
                    const rawBody = rawBodyOf(source)
                    const bodyDraft = bodyDrafts[entry.itemId]
                    const bodyEdited = !!rawBody.trim() && isBodyEdited(rawBody, bodyDraft)
                    // Variáveis desta linha: as que o passo gravou mais as que
                    // ele leu. Sem as lidas, a request que FALHA por causa de
                    // um valor errado não oferecia onde corrigi-lo — só a que
                    // o tinha gravado, passos antes.
                    const editableVars = mergeRowVariables(entry)
                    // Linha de uma tabela de dados: as colunas dela vencem o
                    // environment (envForRow). Sem isto o chip de {{caso}}
                    // dizia "not defined" com a request saindo com o valor
                    // da linha — e editar ali gravava no environment, que a
                    // linha cobre de novo no próximo envio.
                    const rowValues =
                      isRowEntry(entry) && dataSet && rowIndexOf(entry) < dataSet.rows.length
                        ? dataSet.rows[rowIndexOf(entry)]
                        : undefined
                    const rowValueOf = (key: string) =>
                      rowValues && Object.prototype.hasOwnProperty.call(rowValues, key) ? rowValues[key] : undefined
                    const liveValueOf = (key: string) => rowValueOf(key) ?? currentEnvValue(key)
                    // Passo que já saiu: os chips mostram o valor com que ELE
                    // saiu. O environment salvo enganava — no Isolated não tem
                    // o que o run gravou ("not defined" com a request saindo
                    // com o valor), e com tabela tem o da última linha. A
                    // edição continua partindo do (e gravando no) environment.
                    // (Uma {{variável}} que o passo não leu — digitada agora no
                    // payload editado — fica com o valor atual.)
                    const usedValues = entry.outcome?.usedValues
                    const usedNames = entry.outcome?.usedVariables ?? []
                    const chipValueOf = usedValues
                      ? (key: string) =>
                          !usedNames.includes(key)
                            ? liveValueOf(key)
                            : Object.prototype.hasOwnProperty.call(usedValues, key) ? usedValues[key] : undefined
                      : liveValueOf
                    const chipEnvValueOf = usedValues ? liveValueOf : undefined
                    // Passo que ainda não rodou (run parado, pausado, ou um
                    // "Last run" interrompido): abre com a mesma edição do
                    // checklist — as variáveis e o payload —, em vez de não
                    // abrir por não ter resultado.
                    const notRunYet = !entry.outcome && entry.state === 'pending' && !!source
                    const canExpand =
                      notRunYet ||
                      failed || hasFailedTest || tests.length > 0 || scriptLogs.length > 0 ||
                      editableVars.length > 0 || !!responseBody?.trim() || !!entry.outcome?.resolvedUrl ||
                      // Ao lado, todo passo que terminou abre (um pulado também).
                      (sideDetail && !!entry.outcome)
                    const tabOn = (tab: DetailTab) => !sideDetail || activeDetailTab === tab
                    // Request e Response enchendo o painel: lado a lado se ele é
                    // largo, um sobre o outro se é estreito. Na lista (inline),
                    // os blocos continuam empilhados, com a altura do conteúdo.
                    const io = sideDetail && activeDetailTab === 'io'
                    const showRequest = tabOn('io') && (!io || ioView !== 'response')
                    const showResponse = tabOn('io') && (!io || ioView !== 'request')
                    const ioColumns = io && ioView === 'both' && detailWidth >= IO_SIDE_BY_SIDE
                    const hasPayload = !!(rawBody?.trim() || entry.outcome?.sentBody?.trim())
                    const groupHeader = `sticky top-0 z-10 flex items-center gap-1.5 bg-pm-bg px-1 py-0.5 text-[11px] font-semibold ${visibleIndex > 0 ? 'mt-2' : ''}`
                    const element = (
                      <Fragment key={entry.id}>
                      {showFlowHeader && flow && (
                        <div data-group-header className={`group ${groupHeader} text-pm-text-secondary`}>
                          {isPreview ? (
                            <label
                              title="Select or clear every step of this flow"
                              className="flex flex-1 min-w-0 cursor-pointer items-center gap-1.5"
                            >
                              <input
                                type="checkbox"
                                aria-label={`Select the flow ${flow.name}`}
                                checked={flowSteps.length > 0 && flowChecked === flowSteps.length}
                                ref={el => { if (el) el.indeterminate = flowChecked > 0 && flowChecked < flowSteps.length }}
                                onChange={e => {
                                  const on = e.target.checked
                                  setChecked(prev => ({ ...prev, ...Object.fromEntries(flowSteps.map(r => [r.id, on])) }))
                                }}
                                className="accent-[#f26b3a]"
                              />
                              <Layers size={12} className="shrink-0 text-pm-text-muted" />
                              <span className="truncate" title={flow.name}>{flow.name}</span>
                              <span className="shrink-0 font-normal text-pm-text-muted">{flowChecked}/{flowSteps.length}</span>
                            </label>
                          ) : (
                            <>
                              <Layers size={12} className="shrink-0 text-pm-text-muted" />
                              <span className="truncate" title={flow.name}>{flow.name}</span>
                            </>
                          )}
                          {caseLabel && <span className="max-w-[55%] shrink-0 truncate font-normal text-[#4ff09d]/80" title={caseLabel}>· {caseLabel}</span>}
                          {flowStat && (
                            <span className={`shrink-0 font-normal ${flowStat.failed ? 'text-[#ff7b7b]' : 'text-pm-text-muted'}`}>
                              · {flowStat.done}/{flowStat.total}{flowStat.failed ? ` · ${flowStat.failed} failed` : ''}
                            </span>
                          )}
                          {isPreview && runningFlows.has(flow.id) ? (
                            <>
                              <button
                                type="button"
                                title={pausedFlows.has(flow.id) ? 'Resume this flow' : 'Pause this flow — it stops after the request in the air finishes'}
                                onClick={() => toggleFlowPause(flow.id)}
                                className="shrink-0 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-amber-400 cursor-pointer hover:bg-pm-hover"
                              >
                                {pausedFlows.has(flow.id) ? <Play size={10} /> : <Pause size={10} />}
                                {pausedFlows.has(flow.id) ? 'Resume' : 'Pause'}
                              </button>
                              <button
                                type="button"
                                title="Stop this flow — cancels the request in the air"
                                onClick={() => stopFlowQuickRun(flow.id)}
                                className="shrink-0 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#ff7b7b] cursor-pointer hover:bg-pm-hover"
                              >
                                <Square size={10} /> Stop
                              </button>
                            </>
                          ) : isPreview ? (
                            <>
                              <button
                                type="button"
                                title="Select only this flow's steps, clearing every other flow"
                                onClick={() => {
                                  const inFlow = new Set(flowSteps.map(r => r.id))
                                  setChecked(() => Object.fromEntries(requests.map(r => [r.id, inFlow.has(r.id)])))
                                }}
                                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-pm-text-muted opacity-0 cursor-pointer hover:bg-pm-hover hover:text-pm-text group-hover:opacity-100 focus-visible:opacity-100"
                              >
                                Only
                              </button>
                              <button
                                type="button"
                                title="Run only this flow now"
                                disabled={flowChecked === 0 || flowSending}
                                onClick={() => void rowActions.current.flowRun(flow.id, flowSteps.filter(r => checked[r.id]))}
                                className={`shrink-0 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#f26b3a] opacity-0 hover:bg-pm-hover group-hover:opacity-100 focus-visible:opacity-100 ${
                                  flowChecked === 0 || flowSending ? 'cursor-not-allowed !opacity-40' : 'cursor-pointer'
                                }`}
                              >
                                <Play size={10} /> Run
                              </button>
                            </>
                          ) : null}
                        </div>
                      )}
                      {/* "Running X of Y" do flow, no modelo do Run de cima —
                          mas por flow: aqui cada um roda seu próprio, em
                          paralelo com os outros. Com a linha do tempo de
                          cada request embaixo, igual a tela de depois do
                          run; continua ali depois de terminar, pra olhar
                          os tempos. */}
                      {showFlowHeader && flow && isPreview && flowSteps.some(r => quickResults[r.id]) && (() => {
                        const steps = flowSteps.filter(r => checked[r.id])
                        const done = steps.filter(r => quickResults[r.id] && quickResults[r.id].state !== 'running').length
                        const current = steps.find(r => quickResults[r.id]?.state === 'running')
                        const pct = steps.length ? Math.round((done / steps.length) * 100) : 0
                        const flowEntries = steps.map(r => previewEntries.find(e => e.itemId === r.id)).filter((e): e is RunEntry => !!e)
                        const flowWaterfall = buildWaterfall(flowEntries)
                        return (
                          <div className="px-2 pb-1.5 flex flex-col gap-1.5" data-run-progress>
                            <div className="flex items-center gap-2 text-[11px] text-pm-text-muted">
                              <span className="truncate">
                                {runningFlows.has(flow.id)
                                  ? <>Running {Math.min(done + 1, steps.length)} of {steps.length}</>
                                  : <>{done}/{steps.length} done</>}
                                {current ? <> · <span className="text-pm-text-secondary">{current.name}</span></> : null}
                              </span>
                              <span className="ml-auto tabular-nums">{pct}%</span>
                            </div>
                            <div
                              role="progressbar"
                              aria-label={`Run progress for ${flow.name}`}
                              aria-valuemin={0}
                              aria-valuemax={steps.length}
                              aria-valuenow={done}
                              className="h-1 overflow-hidden rounded-full bg-pm-hover"
                            >
                              <div className="h-full rounded-full transition-[width] duration-300 bg-[#f26b3a]" style={{ width: `${pct}%` }} />
                            </div>
                            <RunTimeline entries={flowEntries} waterfall={flowWaterfall} onPick={pickTimelineEntry} />
                          </div>
                        )
                      })()}
                      {showRootHeader && (
                        <div
                          data-root-header
                          title="Steps directly in the folder, outside any flow subfolder"
                          className={`${groupHeader} text-pm-text-muted`}
                        >
                          <Layers size={12} className="shrink-0 opacity-50" />
                          <span className="truncate">Outside the flows</span>
                          {caseLabel && <span className="max-w-[55%] shrink-0 truncate font-normal text-[#4ff09d]/80" title={caseLabel}>· {caseLabel}</span>}
                        </div>
                      )}
                      {showCaseHeader && (
                        <div data-group-header className={`${groupHeader} text-[#4ff09d]/80`}>
                          <span className="truncate" title={caseLabel ?? undefined}>{caseLabel}</span>
                        </div>
                      )}
                      <div
                        id={`runner-row-${entry.id}`}
                        onMouseDown={() => setFocusedEntryId(entry.id)}
                        className={`group rounded-md border ${
                          failed ? 'bg-[#2a1414]/40 border-red-900/40' : 'bg-pm-hover/50 border-pm-border/70'
                        } ${longList && !isExpanded ? LONG_LIST_ROW : ''} scroll-mt-8 ${focusedEntryId === entry.id || isCurrent ? 'ring-1 ring-[#f26b3a]/60' : ''}`}
                        aria-current={isCurrent ? 'true' : undefined}
                      >
                        <div
                          className={`relative flex items-center gap-2.5 px-2.5 py-2 ${canExpand ? 'cursor-pointer' : ''}`}
                          onClick={() => canExpand && rowActions.current.toggle(entry.id)}
                        >

                          {isPreview && source && (
                            <input
                              type="checkbox"
                              checked={!!checked[entry.itemId]}
                              aria-label={`Run ${entry.name}`}
                              disabled={!runsHere(source)}
                              title={runsHere(source) ? undefined : 'The Runner does not run gRPC yet — invoke it from its own tab'}
                              onClick={e => e.stopPropagation()}
                              onChange={e => setChecked(prev => ({ ...prev, [entry.itemId]: e.target.checked }))}
                              className="accent-[#f26b3a] shrink-0"
                            />
                          )}
                          {entry.state === 'pending' && (
                            <div className="w-3.5 h-3.5 rounded-full border border-pm-border shrink-0" />
                          )}
                          {entry.state === 'running' && (
                            <RunSpinner size={14} />
                          )}
                          {entry.state === 'success' && !failed && (
                            <CheckCircle2 size={14} className="text-[#4ff09d] shrink-0" />
                          )}
                          {(entry.state === 'error' || (entry.state === 'success' && failed)) && (
                            <XCircle size={14} className="text-[#ff7b7b] shrink-0" />
                          )}

                          <span
                            className="text-[10px] font-bold w-10 text-right shrink-0"
                            style={{ color: METHOD_COLORS[entry.method ?? ''] ?? '#888' }}
                          >
                            {entry.method}
                          </span>

                          {/* Nome, medidas e selos quebram de linha quando a
                              lista é estreita: em linha única o nome sumia e
                              os últimos selos ("script error") saíam da linha. */}
                          <div data-row-main className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 @xl:flex-nowrap">
                          <span className="min-w-[110px] flex-1 truncate text-xs text-pm-text-secondary" title={caseLabel ? `${entry.name} · ${caseLabel}` : entry.name}>
                            {entry.name}
                          </span>
                          {isPreview && source && !runsHere(source) && (
                            <span className="shrink-0 rounded bg-pm-bg px-1.5 text-[10px] text-pm-text-muted">not run here</span>
                          )}

                          {/* Cascata: a trilha é o run inteiro; o segmento é
                              onde este passo começou e quanto durou. Vermelho =
                              falhou; senão, a cor da
                              request, a mesma da linha do tempo do rodapé. */}
                          {/* Numa linha só, as medidas vão por último: com os selos
                              depois delas, a barra e o tempo mudavam de lugar
                              conforme o passo tinha selo ou não. */}
                          <span className="flex min-w-0 max-w-full items-center gap-2.5 empty:hidden @xl:order-2 @xl:shrink-0">
                          {waterfall.segments.has(entry.id) && (
                            <ColorPicker
                              color={stepColors.get(entry.itemId)!}
                              chosen={!!chosenColors[entry.itemId]}
                              name={entry.name}
                              onChoose={color => rowActions.current.color(entry.itemId, color)}
                            />
                          )}
                          {(() => {
                            const isSlowest = waterfall.slowestId === entry.id && waterfall.segments.size > 1
                            return (
                              <span
                                className="relative hidden h-2 w-16 shrink-0 overflow-hidden rounded-full bg-pm-border/50 @md:block @2xl:w-32"
                                title={
                                  seg
                                    ? `Started at +${formatDuration(seg.startMs)} · took ${formatDuration(seg.durationMs)} (${Math.round(seg.share * 100)}% of the run)${isSlowest ? ' · slowest step' : ''}`
                                    : undefined
                                }
                              >
                                {seg && (
                                  <span
                                    className="absolute inset-y-0 rounded-full"
                                    style={{
                                      left: `${seg.left}%`,
                                      width: `max(3px, ${seg.width}%)`,
                                      background: failed ? FAILED_COLOR : stepColors.get(entry.itemId),
                                    }}
                                  />
                                )}
                                {entry.state === 'running' && (
                                  <span className="absolute inset-0 animate-pulse rounded-full bg-[#f26b3a]/35" />
                                )}
                              </span>
                            )
                          })()}

                          {entry.outcome?.status === 'success' && (
                            <span
                              // Âmbar, nem verde nem vermelho: o 4xx era o
                              // resultado pretendido, mas esconder que houve um
                              // 4xx tornaria o fluxo negativo indistinguível de
                              // um caminho feliz na hora de ler o relatório.
                              title={expectedError ? 'Expected error: this request’s tests assert this status' : undefined}
                              data-status-badge
                              className={`shrink-0 rounded px-1.5 py-px text-[11px] font-semibold tabular-nums ${
                                expectedError
                                  ? 'bg-amber-500/15 text-amber-400'
                                  : entry.outcome.httpStatus && entry.outcome.httpStatus < 300 && !failed
                                    ? 'bg-[#4ff09d]/12 text-[#4ff09d]'
                                    : entry.outcome.httpStatus && entry.outcome.httpStatus < 400 && !failed
                                      ? 'bg-pm-bg text-pm-text-secondary'
                                      : 'bg-[#ff7b7b]/15 text-[#ff7b7b]'
                              }`}
                            >
                              {entry.outcome.httpStatus}
                            </span>
                          )}
                          {entry.outcome?.status === 'error' && (
                            <span className="min-w-0 max-w-[160px] truncate text-[11px] text-[#ff7b7b]" title={entry.outcome.errorMessage}>
                              {entry.outcome.errorMessage}
                            </span>
                          )}
                          {entry.outcome && (
                            <span className="shrink-0 text-right text-[11px] text-pm-text-muted tabular-nums @md:w-14">
                              {entry.outcome.responseTime}ms
                            </span>
                          )}
                          </span>
                          <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 empty:hidden @xl:order-1 @xl:justify-end">
                          {(entry.outcome?.attempts ?? 1) > 1 && (
                            <span
                              title="Redone after a network/gateway failure (Retry)"
                              className="flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-bold bg-amber-500/15 text-amber-400 shrink-0"
                            >
                              <RotateCw size={9} /> {entry.outcome!.attempts} tries
                            </span>
                          )}
                          {entry.earlier && (
                            <span
                              title="Ran more than once in this run (setNextRequest); the row shows the last pass"
                              className="px-1.5 py-0 rounded text-[10px] font-bold bg-amber-500/15 text-amber-400 shrink-0"
                            >
                              {passesLabel(entry)}
                            </span>
                          )}
                          {entry.outcome?.skipped && (
                            <span
                              title={
                                entry.outcome?.skipReason === 'setNextRequest'
                                  ? 'Not sent: a pm.execution.setNextRequest jumped over this step'
                                  : 'Not sent: pm.execution.skipRequest() in the Pre-request'
                              }
                              className="px-1.5 py-0 rounded text-[10px] font-bold bg-pm-bg text-pm-text-muted shrink-0"
                            >
                              skipped
                            </span>
                          )}
                          {entry.outcome?.nextRequest !== undefined && (
                            <span
                              title="pm.execution.setNextRequest in the script"
                              className="flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-semibold bg-pm-bg text-pm-text-muted shrink-0 max-w-[140px] truncate"
                            >
                              <CornerDownRight size={9} className="shrink-0" />
                              {entry.outcome.nextRequest === null ? 'end iteration' : entry.outcome.nextRequest}
                            </span>
                          )}
                          {entry.cleanup && (
                            <span
                              title="Cleanup step (Always run): ran after the run stopped on a failure"
                              className="flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-bold bg-[#0f3d2a] text-[#4ff09d] shrink-0"
                            >
                              <ShieldCheck size={9} /> cleanup
                            </span>
                          )}
                          {(() => {
                            const change = compareStep(previousRun, entry)
                            if (!change) return null
                            return (
                              <>
                                {change.verdict && (
                                  <span
                                    title={change.verdict === 'regression' ? 'Passed in the previous run, fails now' : 'Failed in the previous run, passes now'}
                                    className={`px-1.5 py-0 rounded text-[10px] font-bold shrink-0 ${
                                      change.verdict === 'regression' ? 'bg-[#3d1a1a] text-[#ff7b7b]' : 'bg-[#0f3d2a] text-[#4ff09d]'
                                    }`}
                                  >
                                    {change.verdict === 'regression' ? 'regression' : 'fixed'}
                                  </span>
                                )}
                                {change.time && (
                                  <span
                                    title={`Previous run: ${change.time.before} ms`}
                                    className={`text-[10px] tabular-nums shrink-0 ${change.time.direction === 'slower' ? 'text-amber-400' : 'text-[#4ff09d]/80'}`}
                                  >
                                    {change.time.direction === 'slower' ? '▲' : '▼'} was {change.time.before}ms
                                  </span>
                                )}
                              </>
                            )
                          })()}
                          {tests.length > 0 && (
                            <span
                              className={`px-1.5 py-0 rounded text-[10px] font-bold tabular-nums ${
                                testsPassed === tests.length
                                  ? 'bg-[#0f3d2a] text-[#4ff09d]'
                                  : 'bg-[#3d1a1a] text-[#ff7b7b]'
                              }`}
                            >
                              {testsPassed}/{tests.length}
                            </span>
                          )}
                          {entry.outcome?.scriptError && (
                            <span className="px-1.5 py-0 rounded text-[10px] font-bold bg-[#3d1a1a] text-[#ff7b7b] shrink-0">
                              script error
                            </span>
                          )}
                          {scriptLogs.length > 0 && (
                            <span
                              title={`${scriptLogs.length} console log${scriptLogs.length === 1 ? '' : 's'} from this request's scripts`}
                              className="flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-bold tabular-nums bg-pm-hover text-pm-text-muted shrink-0"
                            >
                              <Terminal size={10} />
                              {scriptLogs.length}
                            </span>
                          )}
                          {variablesSet.length > 0 && (
                            <span
                              title={
                                // Apagadas contam separado: um passo de limpeza
                                // que apaga 28 variáveis aparecia como "28" num
                                // chip que diz "set", e era a leitura errada.
                                [
                                  variablesSetCount > 0 && `${variablesSetCount} set`,
                                  variablesRemovedCount > 0 && `${variablesRemovedCount} deleted`,
                                ]
                                  .filter(Boolean)
                                  .join(' · ') + " by this request's scripts"
                              }
                              className={`flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-bold tabular-nums shrink-0 ${
                                variablesRemovedCount > 0
                                  ? 'bg-[#3d1515] text-red-300'
                                  : 'bg-[#0f2e3d] text-[#63b3ed]'
                              }`}
                            >
                              <Braces size={10} />
                              {variablesSetCount > 0 && variablesSetCount}
                              {variablesRemovedCount > 0 && (
                                <span className={variablesSetCount > 0 ? 'pl-1' : ''}>
                                  −{variablesRemovedCount}
                                </span>
                              )}
                            </span>
                          )}
                          {/* Qualquer linha já exibida — não só onde o Pause
                              parou — vira um ponto de partida: refaz dali
                              pra frente, mantendo o resultado das anteriores.
                              Também disponível pausado: permite retomar de
                              uma linha diferente da que parou, não só da
                              próxima (handleRunFrom já reseta o pause). */}
                          {bodyEdited && (
                            <span
                              title="Payload edited in the Runner — used by every run here until Reset; the saved request is unchanged"
                              className="flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-bold bg-amber-500/15 text-amber-400 shrink-0"
                            >
                              <Pencil size={9} /> edited
                            </span>
                          )}
                          </span>
                          </div>
                          {/* Lista estreita: por cima da linha, só com o mouse
                              nela — sem reservar espaço que falta ao nome. */}
                          <span className="flex shrink-0 items-center gap-2.5 empty:hidden @max-md:absolute @max-md:right-7 @max-md:top-1.5 @max-md:rounded @max-md:border @max-md:border-pm-border @max-md:bg-pm-surface @max-md:px-1.5 @max-md:py-1 @max-md:opacity-0 @max-md:group-hover:opacity-100 @max-md:focus-within:opacity-100">
                          {!busy && !isPreview && (
                            <button
                              onClick={e => { e.stopPropagation(); rowActions.current.runFrom(entry.id) }}
                              disabled={dataMissing}
                              title={
                                dataMissing
                                  ? 'Load the data file again to rerun — without it the rows would go without their values'
                                  : (paused ? 'Resume from here — restart from this request' : 'Run from here — redo this request and everything after it') +
                                    (bodyEdited ? ' (with the edited payload)' : '')
                              }
                              className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-pm-text-muted hover:text-[#f26b3a] transition-opacity cursor-pointer disabled:cursor-not-allowed disabled:hover:text-pm-text-muted"
                            >
                              <RotateCw size={12} />
                            </button>
                          )}
                          {/* Antes de rodar: manda só esta request agora, com o
                              environment de agora — sem esperar o Run completo. */}
                          {isPreview && source && runsHere(source) && entry.state === 'running' && !(flow && runningFlows.has(flow.id)) && (
                            <button
                              onClick={e => { e.stopPropagation(); stopQuickSend(entry.itemId) }}
                              aria-label={`Stop ${entry.name}`}
                              title="Stop this request — cancels the send in the air"
                              className="shrink-0 text-[#ff7b7b] cursor-pointer"
                            >
                              <Square size={12} />
                            </button>
                          )}
                          {isPreview && source && runsHere(source) && entry.state !== 'running' && (
                            <button
                              onClick={e => { e.stopPropagation(); void rowActions.current.quickRun(source) }}
                              // Com o flow rodando, ele mesmo vai mandar (ou já mandou) este passo.
                              disabled={!!flow && runningFlows.has(flow.id)}
                              title="Run only this request now, with the current environment"
                              className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-pm-text-muted hover:text-[#f26b3a] transition-opacity cursor-pointer disabled:cursor-not-allowed"
                            >
                              <Play size={12} />
                            </button>
                          )}
                          {isPreview && source && (
                            stepDelay === undefined ? (
                              <button
                                onClick={e => { e.stopPropagation(); setStepDelay(entry.itemId, delayMs > 0 ? delayMs : 1000) }}
                                title="Wait a specific time after this request"
                                className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-pm-text-muted hover:text-pm-text transition-opacity cursor-pointer"
                              >
                                <Timer size={12} />
                              </button>
                            ) : (
                              <span
                                className="flex shrink-0 items-center gap-1 rounded border border-pm-border bg-pm-bg pl-1.5 text-[10px] text-pm-text-muted"
                                title="Wait after this request, instead of the run delay"
                                onClick={e => e.stopPropagation()}
                              >
                                <Timer size={11} className="shrink-0 text-[#f26b3a]" />
                                <input
                                  type="number"
                                  min={0}
                                  step={100}
                                  value={stepDelay}
                                  aria-label={`Wait after ${entry.name}, in milliseconds`}
                                  onChange={e => setStepDelay(entry.itemId, Math.max(0, Number(e.target.value) || 0))}
                                  className="w-12 bg-transparent py-0.5 text-right text-[11px] tabular-nums text-pm-text outline-none"
                                />
                                <span className="pr-1">ms</span>
                                <button
                                  onClick={() => clearStepDelay(entry.itemId)}
                                  title="Use the run delay for this request"
                                  className="flex size-5 items-center justify-center rounded-r text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                                >
                                  <X size={11} />
                                </button>
                              </span>
                            )
                          )}
                          {isPreview && source && (
                            <button
                              onClick={e => { e.stopPropagation(); toggleAlwaysRun(entry.itemId) }}
                              title={
                                alwaysRun.has(entry.itemId)
                                  ? 'Always run (cleanup): runs even when the run stops on a failure before it — click to turn off'
                                  : 'Mark as cleanup: always run, even when the run stops on a failure before it'
                              }
                              className={`shrink-0 transition-opacity cursor-pointer ${
                                alwaysRun.has(entry.itemId) ? 'text-[#4ff09d]' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-pm-text-muted hover:text-pm-text'
                              }`}
                            >
                              <ShieldCheck size={13} />
                            </button>
                          )}
                          {!busy && (
                            <button
                              onClick={e => { e.stopPropagation(); rowActions.current.remove(entry.itemId) }}
                              aria-label={`Remove ${entry.name} from this run`}
                              title="Remove from this run — the request stays in the collection (Refresh brings it back)"
                              className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-pm-text-muted hover:text-[#ff7b7b] transition-opacity cursor-pointer"
                            >
                              <X size={12} />
                            </button>
                          )}
                          </span>
                          {canExpand && (
                            // O clique é o da linha (sobe até ela); o botão dá foco e nome.
                            <button type="button" data-row-toggle="true" onFocus={() => setFocusedEntryId(entry.id)} aria-expanded={isExpanded} aria-label={`Details of ${entry.name}`} className="shrink-0 cursor-pointer text-pm-text-muted">
                              {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            </button>
                          )}
                        </div>

                        {inDetail(entry.id, <>
                        {canExpand && isExpanded && notRunYet && source && (
                          <StepSetup
                            request={source}
                            entryId={entry.id}
                            rawUrl={rawUrl}
                            onReplaceToken={
                              onUpdateRequestUrl &&
                              ((oldToken, newKey, offset) =>
                                onUpdateRequestUrl(entry.itemId, replaceTokenAt(rawUrl, oldToken, offset, newKey)))
                            }
                            rawBody={rawBody}
                            bodyDraft={bodyDraft}
                            bodyEdited={bodyEdited}
                            onBodyDraft={value => setBodyDraft(entry.itemId, value)}
                            envId={runEnvId}
                            envName={runEnvId ? environments.find(e => e.id === runEnvId)?.name ?? 'the environment' : null}
                            valueOf={currentEnvValue}
                            dataColumns={dataColumns}
                            setByEarlier={setBeforeByRequest.get(entry.itemId)}
                            drafts={varDrafts}
                            savedKey={savedVarKey}
                            onDraft={setVarDraft}
                            onCommitDraft={commitVarDraft}
                            onCommitVariable={commitVariable}
                            onUpdateRequestScript={onUpdateRequestScript}
                          />
                        )}
                        {canExpand && isExpanded && !notRunYet && (
                          <div
                            data-io-view={io ? 'true' : undefined}
                            ref={ioColumns ? ioSplit.containerRef : undefined}
                            // Margem, e não padding: a divisória mede este container.
                            className={
                              !io ? 'px-2.5 pb-2.5 pt-0.5 flex flex-col gap-2'
                                : `mx-2.5 mb-2.5 grid grid-cols-1 ${
                                    ioColumns ? 'min-h-[280px]' : ioView === 'both' ? 'min-h-[560px] grid-rows-2 gap-2' : 'min-h-[280px] grid-rows-1'
                                  }`
                            }
                            // 18: as folgas de cima e de baixo. O mínimo (maior com os
                            // dois empilhados) faz o painel rolar em vez de espremer.
                            style={io ? {
                              height: detailHeight - 18,
                              ...(ioColumns ? { gridTemplateColumns: `${ioSplit.ratio * 100}% 8px minmax(0, 1fr)`, gridTemplateRows: 'minmax(0, 1fr)' } : {}),
                            } : undefined}
                          >
                            {/* Antes a linha só mostrava "2/3": dava pra ver que
                                algo falhou, mas não QUAL asserção — justamente
                                o que se precisa saber. */}
                            {tabOn('tests') && tests.length > 0 && (
                              <div className="rounded-md border border-pm-border bg-pm-hover/60 p-2 flex flex-col gap-1">
                                {tests.map((t, i) => (
                                  // Cada teste é clicável: abre o script na linha
                                  // do pm.test. Os que falharam ganham um cartão
                                  // próprio, pra não se misturarem.
                                  <div
                                    key={i}
                                    role="button"
                                    tabIndex={0}
                                    onClick={e => { e.stopPropagation(); openTestInScript(entry, i) }}
                                    onKeyDown={e => {
                                      if (e.key !== 'Enter' && e.key !== ' ') return
                                      e.preventDefault()
                                      e.stopPropagation()
                                      openTestInScript(entry, i)
                                    }}
                                    title="Open this test in the script"
                                    className={`group/test flex items-start gap-1.5 text-[11px] rounded-md cursor-pointer outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[#f26b3a]/60 ${
                                      t.passed
                                        ? 'px-1.5 py-0.5 hover:bg-pm-bg/60'
                                        : 'border border-red-900/40 bg-[#2a1414]/40 px-2 py-1.5 hover:border-red-700/60 hover:bg-[#2a1414]/70'
                                    }`}
                                  >
                                    <span className={`mt-px shrink-0 font-bold ${t.passed ? 'text-[#4ff09d]' : 'text-[#ff7b7b]'}`}>
                                      {t.passed ? '✓' : '✗'}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <span className={t.passed ? 'text-pm-text-secondary' : 'text-pm-text'}>{t.name}</span>
                                      {t.phase === 'pre-request' && (
                                        <span
                                          title="This pm.test is in the Pre-request script"
                                          className="ml-1.5 rounded bg-pm-bg px-1 py-px align-middle text-[9px] font-semibold uppercase tracking-wide text-pm-text-muted"
                                        >
                                          Pre-request
                                        </span>
                                      )}
                                      {!t.passed && t.message && (
                                        <>
                                          <TestFailureDiff message={t.message} />
                                          {/* A API às vezes responde algo diferente do que a
                                              asserção previa de propósito — "Order.Incompatible"
                                              não é bug, é a API dizendo que esse método não serve
                                              pra esse pedido. Em vez de reabrir o editor e caçar a
                                              linha certa, isto reescreve o pm.test(...) sozinho pra
                                              aceitar o valor que chegou (ver acceptTestExpectation). */}
                                          {onUpdateRequestScript && (
                                            <button
                                              onClick={e => {
                                                e.stopPropagation()
                                                // Linha de dados: o script é o mesmo pra todas, e o valor
                                                // que veio NESTA linha passaria a valer pra todas (e as
                                                // outras falhariam). Como no "Add as expected", o primeiro
                                                // clique só avisa.
                                                const acceptKey = `${entry.id}:${t.name}`
                                                if (entry.rowIndex !== undefined && confirmAcceptFor !== acceptKey) {
                                                  setConfirmAcceptFor(acceptKey)
                                                  return
                                                }
                                                setConfirmAcceptFor(null)
                                                const scripts = scriptableRequest?.scripts
                                                // O teste sabe de qual script veio; sem a informação
                                                // (run antigo), tenta o Post-response e depois o Pre-request.
                                                const attempt =
                                                  t.phase === 'pre-request'
                                                    ? scripts?.preRequest && { phase: 'preRequest' as const, script: scripts.preRequest }
                                                    : (scripts?.postResponse && { phase: 'postResponse' as const, script: scripts.postResponse }) ||
                                                      (scripts?.preRequest && { phase: 'preRequest' as const, script: scripts.preRequest })
                                                const updated = attempt && acceptTestExpectation(attempt.script, t.name, t.message)
                                                if (attempt && updated) {
                                                  onUpdateRequestScript(entry.itemId, attempt.phase, updated)
                                                  toast.success('Test updated — accepted as the expected result.', {
                                                    description: 'Run it again to see it pass.',
                                                  })
                                                } else {
                                                  toast.error('Could not update the script automatically.', {
                                                    description: 'Edit the Post-response script below to accept this result.',
                                                  })
                                                }
                                              }}
                                              onBlur={() => setConfirmAcceptFor(prev => (prev === `${entry.id}:${t.name}` ? null : prev))}
                                              className={`mt-1 inline-flex items-center gap-1 h-5 px-1.5 rounded text-[10px] font-semibold cursor-pointer border transition-colors ${
                                                confirmAcceptFor === `${entry.id}:${t.name}`
                                                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                                                  : 'border-[#4ff09d]/30 bg-[#4ff09d]/10 text-[#4ff09d] hover:bg-[#4ff09d]/20 hover:border-[#4ff09d]/50'
                                              }`}
                                              title={
                                                entry.rowIndex !== undefined
                                                  ? 'Accept as expected: the script is shared by every data row — the value of THIS row would apply to all of them'
                                                  : 'Update the test script so this exact result is treated as expected from now on'
                                              }
                                            >
                                              <BadgeCheck size={11} />{' '}
                                              {confirmAcceptFor === `${entry.id}:${t.name}` ? 'Applies to every data row — click to confirm' : 'Accept as expected'}
                                            </button>
                                          )}
                                        </>
                                      )}
                                    </div>
                                    <span className="ml-1 mt-px flex shrink-0 items-center gap-1 text-[10px] text-pm-text-muted opacity-0 transition-opacity group-hover/test:opacity-100 group-focus-visible/test:opacity-100">
                                      <CornerDownRight size={10} /> script
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {tabOn('tests') && failed && (
                              <div className="rounded-md border border-pm-border bg-pm-hover p-2 flex flex-col gap-1.5">
                                {/* Sem o corpo: ele aparece logo abaixo, na
                                    seção Response. O texto copiado continua
                                    trazendo tudo, porque lá não há tela junto. */}
                                <pre className="whitespace-pre-wrap break-words text-[11px] font-mono text-red-300/90 max-h-64 overflow-y-auto">
                                  {failureReason(entry, false)}
                                </pre>
                                <button
                                  onClick={e => { e.stopPropagation(); copyReason(entry) }}
                                  className="self-start flex items-center gap-1 text-[10px] text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                                >
                                  {copiedId === entry.id ? <Check size={11} className="text-[#4ff09d]" /> : <Copy size={11} />}
                                  {copiedId === entry.id ? 'Copied' : 'Copy reason'}
                                </button>
                              </div>
                            )}

                            {/* O que foi ENVIADO. Quando a resposta vem errada,
                                a primeira pergunta é o que entrou — e antes
                                isso só dava pra reconstruir abrindo a request
                                e resolvendo as variáveis de cabeça. */}
                            {/* URL e payload em blocos separados, e com o
                                texto CRU: ver {{variavel}} é o que permite
                                corrigir o valor errado ali mesmo — resolvida,
                                a URL não diz de onde cada pedaço veio. */}
                            {showRequest && (
                            <div className={io ? 'flex min-h-0 flex-col gap-2 overflow-y-auto' : 'contents'}>
                            {(rawUrl || entry.outcome?.resolvedUrl) && (
                              <div className="shrink-0 rounded-md border border-pm-border bg-pm-hover p-2 flex flex-col gap-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="flex items-center gap-1 text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide">
                                    <ArrowUpRight size={10} /> URL
                                  </span>
                                  <span
                                    className="text-[10px] font-bold"
                                    style={{ color: METHOD_COLORS[entry.outcome?.sentMethod ?? entry.method ?? ''] ?? '#888' }}
                                  >
                                    {entry.outcome?.sentMethod ?? entry.method}
                                  </span>
                                  {/* Resposta sem corpo (204, DELETE): não há bloco
                                      RESPONSE — o "Add as expected" (só o status) fica aqui. */}
                                  {/* Sem corpo mas com tamanho > 0: o corpo existia e não foi
                                      guardado no run restaurado (ver trimRunForStorage) — aí o
                                      botão fica desligado, em vez de gravar só o status. */}
                                  <div className="ml-auto flex items-center gap-2">
                                    {!responseBody?.trim() && scriptableRequest && addExpectedButton(entry, '', bodyTruncated, scriptableRequest.scripts?.postResponse)}
                                    {/* Reenviar só este passo: aqui, e não no bloco Payload,
                                        pra valer também num passo sem body (GET, DELETE) —
                                        antes a única saída era o Run from here, que refaz
                                        o resto do flow (e cria pedido/pagamento de novo). */}
                                    {!busy && source && (
                                      <button
                                        onClick={e => { e.stopPropagation(); isPreview ? void handleQuickRun(source) : handleRunStep(entry.id) }}
                                        disabled={dataMissing && isRowEntry(entry)}
                                        title={
                                          dataMissing && isRowEntry(entry)
                                            ? 'Load the data file again to rerun this row'
                                            : bodyEdited
                                              ? 'Send only this request again, with the edited payload'
                                              : 'Send only this request again'
                                        }
                                        className="flex items-center gap-1 h-5 px-1.5 rounded text-[10px] font-semibold cursor-pointer border border-[#f26b3a]/40 bg-[#f26b3a]/10 text-[#f26b3a] hover:bg-[#f26b3a]/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                      >
                                        <Play size={10} /> Send
                                      </button>
                                    )}
                                    {stepRunningId === entry.id && <RunSpinner size={12} />}
                                  </div>
                                </div>

                                {rawUrl ? (
                                  <VariableText
                                    text={rawUrl}
                                    valueOf={chipValueOf}
                                    envValueOf={chipEnvValueOf}
                                    fromData={key => rowValueOf(key) !== undefined}
                                    onCommit={commitVariable}
                                    activeEnvId={runEnvId}
                                    onReplaceToken={
                                      onUpdateRequestUrl &&
                                      ((oldToken, newKey, offset) =>
                                        // Na ocorrência clicada (antes: sempre a primeira).
                                        onUpdateRequestUrl(entry.itemId, replaceTokenAt(rawUrl, oldToken, offset, newKey)))
                                    }
                                  />
                                ) : (
                                  // Request apagada depois do run: sem o texto
                                  // cru sobra a URL resolvida, sem chips.
                                  <span className="font-mono text-[10.5px] text-pm-text-secondary break-all">
                                    {entry.outcome?.resolvedUrl}
                                  </span>
                                )}

                                {!!entry.outcome?.resolvedUrl && rawUrl && rawUrl !== entry.outcome.resolvedUrl && (
                                  <span className="font-mono text-[10px] text-pm-text-muted/70 break-all">
                                    → {entry.outcome.resolvedUrl}
                                  </span>
                                )}
                              </div>
                            )}

                            {hasPayload && (
                              <div
                                className={`rounded-md border bg-pm-hover p-2 flex flex-col gap-1.5 ${io ? 'min-h-[120px] flex-1' : ''} ${
                                  bodyEdited ? 'border-amber-500/50' : 'border-pm-border'
                                }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="flex items-center gap-1 text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide">
                                    <ArrowUpRight size={10} /> Payload
                                  </span>
                                  {bodyEdited && (
                                    <span className="flex items-center gap-0.5 text-[10px] font-semibold text-amber-400">
                                      <Pencil size={9} /> edited
                                    </span>
                                  )}
                                  {!!rawBody.trim() && (
                                    <div className="ml-auto flex items-center gap-2.5">
                                      {bodyEdited && (
                                        <button
                                          onClick={e => { e.stopPropagation(); setBodyDraft(entry.itemId, undefined) }}
                                          disabled={entry.state === 'running'}
                                          title="Discard the edit and go back to the payload saved in the request"
                                          className="flex items-center gap-1 text-[10px] text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                          <Undo2 size={11} /> Reset
                                        </button>
                                      )}
                                      <button
                                        onClick={e => {
                                          e.stopPropagation()
                                          // Com rascunho, formatar É mexer no
                                          // texto que está sendo editado; sem
                                          // ele, só alterna a exibição do salvo.
                                          if (bodyDraft !== undefined) {
                                            setBodyDraft(entry.itemId, prettyBodyPreservingTemplates(bodyDraft))
                                            return
                                          }
                                          setPayloadPrettyIds(prev => {
                                            const next = new Set(prev)
                                            if (next.has(entry.id)) next.delete(entry.id); else next.add(entry.id)
                                            return next
                                          })
                                        }}
                                        title={
                                          bodyDraft !== undefined
                                            ? 'Pretty-print the edited JSON'
                                            : payloadPrettyIds.has(entry.id) ? 'Show raw (as stored in the request)' : 'Pretty-print this JSON'
                                        }
                                        className={`flex items-center gap-1 text-[10px] transition-colors cursor-pointer ${
                                          bodyDraft === undefined && payloadPrettyIds.has(entry.id) ? 'text-[#097bed]' : 'text-pm-text-muted hover:text-pm-text'
                                        }`}
                                      >
                                        <WandSparkles size={11} />{' '}
                                        {bodyDraft === undefined && payloadPrettyIds.has(entry.id) ? 'Pretty' : 'Prettify'}
                                      </button>
                                    </div>
                                  )}
                                </div>
                                {rawBody.trim() ? (
                                  // Cru por padrão: é o que está guardado na
                                  // request, e reformatar sem pedir mostraria
                                  // um payload diferente do que o editor de
                                  // Body mostra. Bonito é opt-in, ver o botão
                                  // acima — mantém os {{tokens}} clicáveis
                                  // (prettyBodyPreservingTemplates só reindenta).
                                  //
                                  // Editável: o que se digita vira o rascunho
                                  // desta linha (template, com {{vars}} — ver
                                  // payloadOverride.ts) e é o que o Send / Run
                                  // from here mandam. Travado só enquanto a
                                  // própria linha está no ar.
                                  <>
                                    <JsonBlock
                                      value={
                                        bodyDraft ??
                                        (payloadPrettyIds.has(entry.id) ? prettyBodyPreservingTemplates(rawBody) : rawBody)
                                      }
                                      maxHeight={224}
                                      fill={io}
                                      // Coluna da tabela de dados: o valor da
                                      // linha, como no chip da URL.
                                      variableValue={chipValueOf}
                                      envValueOf={chipEnvValueOf}
                                      fromData={key => rowValueOf(key) !== undefined}
                                      onCommitVariable={commitVariable}
                                      activeEnvId={runEnvId}
                                      onChange={entry.state === 'running' ? undefined : next => setBodyDraft(entry.itemId, next)}
                                    />
                                    {bodyEdited && (
                                      <span className="text-[10px] text-pm-text-muted">
                                        Edited in the Runner — Send, Run again and every iteration here use it until Reset;
                                        the saved request is unchanged. {'{{variables}}'} are resolved from the current
                                        environment when sent.
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  // Request apagada depois do run: sobra o que
                                  // foi enviado, já resolvido — sem variável
                                  // para clicar.
                                  <JsonBlock value={prettyBody(entry.outcome!.sentBody!)} maxHeight={224} fill={io} />
                                )}
                              </div>
                            )}

                            {!!sentHeaderEntries.length && (
                              // Sem payload (GET), os headers já vêm abertos: é o
                              // que há pra ver do envio.
                              <details open={(io && !hasPayload) || undefined} className="shrink-0 rounded-md border border-pm-border bg-pm-hover p-2">
                                <summary className="cursor-pointer text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide">
                                  {sentHeaderEntries.length} header{sentHeaderEntries.length === 1 ? '' : 's'} sent
                                </summary>
                                <div className={`mt-1.5 flex flex-col gap-0.5 ${io && !hasPayload ? '' : 'max-h-40 overflow-y-auto'}`}>
                                  {sentHeaderEntries.map(([key, value]) => (
                                    <div key={key} className="flex items-start gap-1.5 font-mono text-[10px]">
                                      <span className="text-[#63b3ed] shrink-0">{key}:</span>
                                      <span className="text-pm-text-muted break-all">{value}</span>
                                    </div>
                                  ))}
                                </div>
                              </details>
                            )}
                            </div>
                            )}
                            {ioColumns && (
                              <SplitBar split={ioSplit} label="Resize Request and Response" title="Drag to resize the columns — double-click for the default" />
                            )}

                            {/* Editar o script aqui dispensa abrir a aba da
                                request — ela já está aberta justamente para
                                comparar com o que o run fez. */}
                            {tabOn('scripts') && scriptableRequest && (() => {
                              const activePhase = scriptTabByEntry[entry.id] ?? defaultScriptPhase(scriptableRequest.scripts, entry.outcome?.scriptError)
                              const activeScript = scriptableRequest.scripts?.[activePhase] ?? ''
                              // Autossuficiente mesmo com o MCP desligado: em vez de
                              // pedir pro Claude ir buscar o run, já manda o script,
                              // o placar dos testes e um recorte da resposta direto
                              // no texto — é tudo que já está na tela.
                              const buildAiPrompt = () => {
                                const r = makeRunRedactor(entries)
                                const label = activePhase === 'preRequest' ? 'pre-request' : 'post-response'
                                const parts = [
                                  `Explique o resultado deste script de ${label} da request "${entry.name}"` +
                                    (entry.rowLabel ? ` (${entry.rowLabel})` : '') + '.',
                                  '',
                                  'Script:',
                                  '```js',
                                  activeScript || '(vazio)',
                                  '```',
                                ]
                                if (entry.outcome) {
                                  parts.push(
                                    '',
                                    `Resposta: HTTP ${entry.outcome.httpStatus ?? entry.outcome.errorMessage ?? '?'} em ${entry.outcome.responseTime}ms`
                                  )
                                }
                                if (tests.length > 0) {
                                  parts.push('', 'Testes:', ...tests.map(t =>
                                    `${t.passed ? '✓' : '✗'} ${t.name}${!t.passed && t.message ? ` — ${t.message}` : ''}`
                                  ))
                                }
                                if (entry.outcome?.scriptError) {
                                  parts.push('', `Erro no script: ${entry.outcome.scriptError}`)
                                }
                                if (responseBody) {
                                  parts.push('', 'Corpo da resposta (pode estar truncado):', r.text(responseBody).slice(0, 2000))
                                }
                                // Vai pro chat: sem token nem chave, como no
                                // Copy failures. O corpo é limpo ANTES do corte,
                                // pra um segredo na borda não escapar pela metade.
                                return r.text(parts.join('\n'))
                              }

                              return (
                                <details
                                  id={`runner-scripts-${entry.id}`}
                                  // Na aba Scripts já vem aberto: recolhido, a aba
                                  // pedia um segundo clique pra mostrar algo.
                                  open={sideDetail || scriptsOpenIds.has(entry.id)}
                                  onToggle={e => {
                                    if (sideDetail) return
                                    const isOpen = (e.currentTarget as HTMLDetailsElement).open
                                    setScriptsOpenIds(prev => {
                                      if (prev.has(entry.id) === isOpen) return prev
                                      const next = new Set(prev)
                                      if (isOpen) next.add(entry.id)
                                      else next.delete(entry.id)
                                      return next
                                    })
                                  }}
                                  className="rounded-md border border-pm-border bg-pm-hover p-2"
                                >
                                  <summary
                                    onClick={e => { if (sideDetail) e.preventDefault() }}
                                    className={`flex items-center text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide ${sideDetail ? 'list-none' : 'cursor-pointer'}`}
                                  >
                                    <span className="flex-1">Scripts</span>
                                    {onOpenTextInNewWindow && (
                                      <button
                                        onClick={e => {
                                          e.preventDefault()
                                          e.stopPropagation()
                                          const phaseLabel = activePhase === 'preRequest' ? 'Pre-request' : 'Post-response'
                                          onOpenTextInNewWindow(activeScript, `${phaseLabel} script — ${entry.name}`, 'javascript')
                                        }}
                                        title="Open this script in a new window"
                                        className="normal-case font-normal p-0.5 rounded text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                                      >
                                        <ExternalLink size={11} />
                                      </button>
                                    )}
                                    {onAskAiAboutScript && (
                                      <button
                                        onClick={e => { e.preventDefault(); e.stopPropagation(); onAskAiAboutScript(buildAiPrompt()) }}
                                        title="Ask Claude about this script's result"
                                        className="normal-case font-normal p-0.5 ml-0.5 rounded text-pm-text-muted hover:text-[#f26b3a] transition-colors cursor-pointer"
                                      >
                                        <Sparkles size={11} />
                                      </button>
                                    )}
                                  </summary>
                                  <div className="mt-1.5 flex flex-col gap-1.5" onClick={e => e.stopPropagation()}>
                                    <div className="flex gap-1">
                                      {(['preRequest', 'postResponse'] as const).map(phase => {
                                        const active = activePhase === phase
                                        return (
                                          <button
                                            key={phase}
                                            onClick={() => setScriptTabByEntry(prev => ({ ...prev, [entry.id]: phase }))}
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                                              active
                                                ? 'bg-[#097bed]/20 text-[#097bed]'
                                                : 'text-pm-text-muted hover:text-pm-text'
                                            }`}
                                          >
                                            {phase === 'preRequest' ? 'Pre-request' : 'Post-response'}
                                          </button>
                                        )
                                      })}
                                    </div>
                                    {/* 130: o título, Pre/Post, a nota embaixo e as folgas. */}
                                    <div
                                      className="h-56 rounded border border-pm-border overflow-hidden"
                                      style={sideDetail ? { height: Math.max(160, detailHeight - 130) } : undefined}
                                    >
                                      <CodeEditor
                                        key={`${entry.id}-${activePhase}`}
                                        value={activeScript}
                                        onChange={value => onUpdateRequestScript?.(entry.itemId, activePhase, value)}
                                        onMount={editorInstance => {
                                          const key = `${entry.id}:${activePhase}`
                                          rowScriptEditors.current.set(key, editorInstance)
                                          editorInstance.onDidDispose(() => {
                                            if (rowScriptEditors.current.get(key) === editorInstance) rowScriptEditors.current.delete(key)
                                          })
                                          revealRowScriptLine(key)
                                        }}
                                      />
                                    </div>
                                    <span className="text-[10px] text-pm-text-muted">
                                      Saved to the request — the next Send or Run uses it.
                                    </span>
                                  </div>
                                </details>
                              )
                            })()}

                            {io && showResponse && !responseBody?.trim() && (
                              <div className="flex min-h-0 flex-col gap-1 overflow-y-auto rounded-md border border-pm-border bg-pm-hover p-2">
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide">
                                  <FileJson size={10} /> Response
                                </span>
                                <p className={`m-auto max-w-[90%] break-words px-4 text-center text-[11px] ${entry.outcome?.errorMessage ? 'text-[#ff7b7b]' : 'text-pm-text-muted'}`}>
                                  {entry.outcome?.errorMessage
                                    ?? (entry.outcome?.skipped ? 'Not sent, so there is no response.'
                                      : bodyTruncated ? 'The body was not kept in the stored run — send the request again to see it.'
                                        : 'The response has no body.')}
                                </p>
                              </div>
                            )}
                            {showResponse && !!responseBody?.trim() && (
                              <div className={`rounded-md border border-pm-border bg-pm-hover p-2 flex flex-col gap-1 ${io ? 'min-h-0' : ''}`}>
                                <div className="flex items-center gap-2 mb-0.5">
                                  <span className="flex items-center gap-1 text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide">
                                    <FileJson size={10} /> Response
                                  </span>
                                  {entry.outcome?.responseSize !== undefined && (
                                    <span className="text-[10px] text-pm-text-muted/70 tabular-nums">
                                      {formatBytes(entry.outcome.responseSize)}
                                    </span>
                                  )}
                                  {scriptableRequest && addExpectedButton(entry, responseBody, bodyTruncated, scriptableRequest.scripts?.postResponse)}
                                  <button
                                    onClick={e => {
                                      e.stopPropagation()
                                      setResponseRawIds(prev => {
                                        const next = new Set(prev)
                                        if (next.has(entry.id)) next.delete(entry.id); else next.add(entry.id)
                                        return next
                                      })
                                    }}
                                    title={responseRawIds.has(entry.id) ? 'Pretty-print this JSON' : 'Show raw (exactly as received)'}
                                    className={`${onUpdateRequestScript && scriptableRequest && entry.outcome?.httpStatus !== undefined ? '' : 'ml-auto '}flex items-center gap-1 text-[10px] transition-colors cursor-pointer ${
                                      responseRawIds.has(entry.id) ? 'text-pm-text-muted hover:text-pm-text' : 'text-[#097bed]'
                                    }`}
                                  >
                                    <WandSparkles size={11} /> {responseRawIds.has(entry.id) ? 'Prettify' : 'Pretty'}
                                  </button>
                                  {onOpenTextInNewWindow && (
                                    <button
                                      onClick={e => {
                                        e.stopPropagation()
                                        const shown = responseRawIds.has(entry.id) ? responseBody : prettyBody(responseBody)
                                        onOpenTextInNewWindow(shown, `Response — ${entry.name}`, 'json')
                                      }}
                                      title="Open this response in a new window"
                                      className="flex items-center text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                                    >
                                      <ExternalLink size={11} />
                                    </button>
                                  )}
                                  <button
                                    onClick={e => { e.stopPropagation(); copyBody(entry) }}
                                    className="flex items-center gap-1 text-[10px] text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                                  >
                                    {copiedBodyId === entry.id ? <Check size={11} className="text-[#4ff09d]" /> : <Copy size={11} />}
                                    {copiedBodyId === entry.id ? 'Copied' : 'Copy'}
                                  </button>
                                </div>
                                <JsonBlock
                                  value={responseRawIds.has(entry.id) ? responseBody : prettyBody(responseBody)}
                                  maxHeight={288}
                                  fill={io}
                                />
                                {/* Só quando é recorte de verdade, e dizendo
                                    quanto ficou de fora: o aviso fixo de "2000
                                    caracteres" aparecia até em resposta inteira. */}
                                {bodyTruncated && (
                                  <span className="text-[10px] text-pm-text-muted/70">
                                    Showing {formatBytes(shownBytes)} of {formatBytes(totalBytes!)}.
                                  </span>
                                )}
                              </div>
                            )}

                            {tabOn('vars') && editableVars.length > 0 && (
                              <div className="rounded-md border border-pm-border bg-pm-hover p-2 flex flex-col gap-1">
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide mb-0.5">
                                  <Braces size={10} /> Variables
                                </span>
                                <div className={`flex flex-col gap-1 ${sideDetail ? '' : 'max-h-64 overflow-y-auto'}`}>
                                  {editableVars.map((v, i) => {
                                    const draftKey = `${entry.id}:${v.key}`
                                    // O que está na caixa: o rascunho, se
                                    // houver, senão o valor que o environment
                                    // tem AGORA — que pode já não ser o que o
                                    // script gravou naquele run.
                                    const live = currentEnvValue(v.key)
                                    // Coluna da tabela que o passo só leu: o
                                    // valor é o da linha, e se muda no arquivo.
                                    const dataValue = v.phase ? undefined : rowValueOf(v.key)
                                    const shown = dataValue ?? varDrafts[draftKey] ?? live ?? v.runValue ?? ''
                                    // Só compara quando o passo gravou algo: numa
                                    // variável que ele apenas leu não há 'antes'
                                    // deste run pra divergir.
                                    const changed = v.runValue !== undefined && (live ?? v.runValue) !== v.runValue
                                    return (
                                      <div key={i} className="flex items-start gap-1.5 text-[11px] font-mono">
                                        <span
                                          className={`shrink-0 pt-1 ${v.removed ? 'text-red-400' : 'text-pm-text-muted/70'}`}
                                          title={
                                            v.removed
                                              ? 'Deleted by this request (pm.environment.unset)'
                                              : v.phase
                                                ? 'Set by this request'
                                                : dataValue !== undefined
                                                  ? 'Read by this request — from the data file row'
                                                  : 'Read by this request'
                                          }
                                        >
                                          [{v.removed ? 'del' : v.phase ? (v.phase === 'pre-request' ? 'pre' : 'post') : dataValue !== undefined ? 'data' : 'in'}]
                                        </span>
                                        <span className="text-[#63b3ed] shrink-0 pt-1">{v.key}:</span>
                                        <input
                                          value={shown}
                                          onChange={e => setVarDraft(draftKey, e.target.value)}
                                          onBlur={() => commitVarDraft(draftKey, v.key)}
                                          onKeyDown={e => {
                                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                                            // Esc devolve o valor vigente em vez
                                            // de fechar o modal: dentro de um
                                            // campo, desfazer é o que se espera.
                                            //
                                            // stopImmediatePropagation no evento
                                            // NATIVO: o Radix escuta keydown no
                                            // document, e o stopPropagation do
                                            // React só interrompe a propagação
                                            // sintética — o modal fecharia
                                            // mesmo assim.
                                            if (e.key === 'Escape') {
                                              e.nativeEvent.stopImmediatePropagation()
                                              setVarDraft(draftKey, undefined)
                                            }
                                          }}
                                          onClick={e => e.stopPropagation()}
                                          spellCheck={false}
                                          // Sem environment não há onde gravar: antes a
                                          // caixa aceitava o valor e o descartava calada.
                                          // Da tabela de dados: a linha vence o
                                          // environment — gravar lá não mudaria o
                                          // próximo envio.
                                          disabled={!runEnvId || dataValue !== undefined}
                                          title={
                                            dataValue !== undefined
                                              ? 'From the data file row — the row wins over the environment. Change it in the file and load it again.'
                                              : !runEnvId
                                              ? 'Choose an environment above to edit this variable'
                                              : v.removed
                                              ? `This request deleted it. It held: ${v.runValue}. Type a value to put it back.`
                                              : changed
                                                ? `This run set: ${v.runValue}`
                                                : 'Edit to change the environment variable, then Run again'
                                          }
                                          className={`flex-1 min-w-0 rounded border bg-pm-bg px-1.5 py-0.5 font-mono text-[11px] outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
                                            savedVarKey === draftKey
                                              ? 'border-[#4ff09d]/60 text-[#4ff09d]'
                                              : v.removed
                                                ? 'border-red-500/40 text-red-300/80 line-through decoration-red-400/50'
                                                : changed
                                                  ? 'border-amber-500/50 text-pm-text'
                                                  : 'border-pm-border text-pm-text-secondary focus:border-[#f26b3a]/60'
                                          }`}
                                        />
                                      </div>
                                    )
                                  })}
                                </div>
                                <span className="text-[10px] text-pm-text-muted/70">
                                  {runEnvId
                                    ? <>Editing writes to &ldquo;{environments.find(e => e.id === runEnvId)?.name ?? 'the environment'}&rdquo; — the next run picks it up.</>
                                    : 'No environment selected — choose one above to edit these variables.'}
                                </span>
                              </div>
                            )}

                            {tabOn('logs') && scriptLogs.length > 0 && (
                              <div className="rounded-md border border-pm-border bg-pm-hover p-2 flex flex-col gap-1">
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-pm-text-muted uppercase tracking-wide mb-0.5">
                                  <Terminal size={10} /> Console
                                </span>
                                <div className={`flex flex-col gap-1 ${sideDetail ? '' : 'max-h-64 overflow-y-auto'}`}>
                                  {scriptLogs.map((log, i) => (
                                    <div key={i} className="flex items-start gap-1.5 text-[11px] font-mono">
                                      <span className="text-pm-text-muted/70 shrink-0">
                                        [{log.phase === 'pre-request' ? 'pre' : 'post'}]
                                      </span>
                                      <span
                                        className={`whitespace-pre-wrap break-words ${
                                          log.level === 'error'
                                            ? 'text-red-300'
                                            : log.level === 'warn'
                                              ? 'text-amber-300'
                                              : log.level === 'info'
                                                ? 'text-[#63b3ed]'
                                                : 'text-pm-text-secondary'
                                        }`}
                                      >
                                        {log.message}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        </>)}
                      </div>
                      </Fragment>
                    )
                    if (isExpanded) rowCache.delete(entry.id)
                    else rowCache.set(entry.id, { deps: rowDeps, element })
                    return element
                  })}
                </div>
              )}
            </div>
            {sideDetail && (
              <SplitBar split={split} label="Resize the list" title="Drag to resize the list — double-click for the default" />
            )}
            {sideDetail && (
              <aside
                aria-label="Step detail"
                className="flex min-w-0 flex-1 flex-col bg-pm-bg"
              >
                {(() => {
                  const selected = detailEntry
                  if (!selected) {
                    return (
                      <p className="m-auto max-w-[220px] px-4 text-center text-[11px] text-pm-text-muted">
                        Choose a step on the left to see its tests, request, response and logs. ↑↓ move between steps.
                      </p>
                    )
                  }
                  const status = selected.outcome?.httpStatus
                  return (
                    <div className="flex shrink-0 items-center gap-2 border-b border-pm-border px-3 py-2">
                      <span className="text-[10px] font-bold" style={{ color: METHOD_COLORS[selected.method ?? ''] ?? '#888' }}>
                        {selected.method}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-pm-text">
                        {selected.name}
                        {selected.rowLabel && <span className="font-normal text-[#4ff09d]/80"> · {selected.rowLabel}</span>}
                      </span>
                      {status !== undefined && (
                        <span className={`shrink-0 text-[11px] font-semibold tabular-nums ${hasFailureReason(selected) ? 'text-[#ff7b7b]' : 'text-pm-text-secondary'}`}>
                          {status}
                        </span>
                      )}
                      <button
                        onClick={() => setDetailId(null)}
                        aria-label="Close the step detail"
                        className="shrink-0 rounded p-0.5 text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )
                })()}
                {detailEntry && !detailEntry.outcome && detailEntry.state === 'running' && (
                  <p className="flex items-center gap-2 px-3 py-3 text-[11px] text-pm-text-muted">
                    <RunSpinner size={12} /> Sending… the result shows here when it arrives.
                  </p>
                )}
                {detailEntry?.outcome?.skipped && (
                  <p className="shrink-0 border-b border-pm-border px-3 py-2 text-[11px] text-pm-text-muted">
                    {detailEntry.outcome.skipReason === 'setNextRequest'
                      ? 'Not sent: a pm.execution.setNextRequest jumped over this step.'
                      : 'Not sent: pm.execution.skipRequest() in the Pre-request.'}
                  </p>
                )}
                {detailEntry && detailTabs.length > 0 && (
                  <div role="tablist" aria-label="Step detail" className="flex shrink-0 flex-wrap gap-x-0.5 border-b border-pm-border px-2">
                    {detailTabs.map(tab => {
                      const o = detailEntry.outcome!
                      const passed = o.tests.filter(t => t.passed).length
                      const badge =
                        tab === 'tests' && o.tests.length > 0 ? `${passed}/${o.tests.length}`
                          : tab === 'logs' ? String(o.logs.length)
                            : tab === 'vars' ? String(mergeRowVariables(detailEntry).length)
                              : null
                      const bad = tab === 'tests' && hasFailureReason(detailEntry)
                      return (
                        <button
                          key={tab}
                          role="tab"
                          aria-selected={activeDetailTab === tab}
                          onClick={() => setDetailTab(tab)}
                          className={`-mb-px flex shrink-0 items-center gap-1 border-b-2 px-2 py-1.5 text-[11px] cursor-pointer transition-colors ${
                            activeDetailTab === tab ? 'border-[#f26b3a] text-pm-text' : 'border-transparent text-pm-text-muted hover:text-pm-text'
                          }`}
                        >
                          {DETAIL_TAB_LABEL[tab]}
                          {badge !== null && (
                            <span className={`tabular-nums ${bad ? 'text-[#ff7b7b]' : 'text-pm-text-muted'}`}>{badge}</span>
                          )}
                        </button>
                      )
                    })}
                    {activeDetailTab === 'io' && (
                      <div role="group" aria-label="Show in the panel" className="my-1 ml-auto flex shrink-0 items-center rounded-md border border-pm-border p-0.5">
                        {([['request', 'Request'], ['both', 'Both'], ['response', 'Response']] as const).map(([view, label]) => (
                          <button
                            key={view}
                            type="button"
                            onClick={() => setIoView(view)}
                            aria-pressed={ioView === view}
                            title={view === 'both' ? 'Show the request and the response together' : `Show only the ${view}`}
                            className={`h-4.5 cursor-pointer rounded px-1.5 text-[10.5px] transition-colors ${
                              ioView === view ? 'bg-pm-hover text-pm-text' : 'text-pm-text-muted hover:text-pm-text'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div ref={setDetailEl} data-step-detail role={detailTabs.length > 0 ? 'tabpanel' : undefined} className={`@container min-h-0 flex-1 overflow-y-auto pt-2 ${detailEntry ? '' : 'hidden'}`} />
              </aside>
            )}
            </div>

            {/* Summary footer — também alça de arrastar: se o cabeçalho ficar
                fora de alcance (modal mais alto que a janela), esta barra,
                na outra ponta do modal, costuma continuar visível. Os botões
                dentro continuam clicáveis — o mesmo guard do cabeçalho exclui
                `button/input/select/textarea/a` do início do arrasto. */}
            {entries.length > 0 && (
              <div
                // Só onMouseDown/style — não o `ref`: ele é o mesmo objeto do
                // cabeçalho, que precisa continuar apontando SÓ pra lá (é o
                // que a medição "nasceu fora da tela" usa, e essa barra some
                // quando `entries` está vazio, o cabeçalho nunca).
                onMouseDown={drag.handleProps.onMouseDown}
                style={drag.handleProps.style}
                onDoubleClick={drag.reset}
                title="Drag to move — double-click to recenter"
                className="shrink-0 flex flex-col gap-1.5 px-4 pt-2 pb-2.5 border-t border-pm-border text-[11px] text-pm-text-muted select-none"
              >
                <RunTimeline entries={entries} waterfall={waterfall} colors={stepColors} onPick={pickTimelineEntry} />
                {/* Janela estreita: as ações descem pra segunda linha, em vez de
                    cortar o placar. */}
                <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className="max-w-full truncate whitespace-nowrap">
                  {summary.done}/{summary.total} requests
                  {summary.failedRequests > 0 && (
                    <span className="text-[#ff7b7b]"> · {summary.failedRequests} failed</span>
                  )}
                  {summary.testsTotal > 0 && (
                    <span>
                      {' '}
                      · tests {summary.testsPassed}/{summary.testsTotal}
                    </span>
                  )}
                  {/* Com a linha do tempo em cima, o tempo e o mais lento ficam lá. */}
                  {waterfall.segments.size === 1 && <span> · {formatDuration(waterfall.totalMs)}</span>}
                  {(changes.regressions > 0 || changes.fixed > 0) && (
                    <span title="Compared with the run that was on screen before this one">
                      {' '}·{' '}
                      <GitCompareArrows size={10} className="inline -mt-px" />{' '}
                      {changes.regressions > 0 && <span className="text-[#ff7b7b]">{changes.regressions} regression{changes.regressions === 1 ? '' : 's'}</span>}
                      {changes.regressions > 0 && changes.fixed > 0 && ', '}
                      {changes.fixed > 0 && <span className="text-[#4ff09d]">{changes.fixed} fixed</span>}
                    </span>
                  )}
                </span>
                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  {!running && !paused && !compareBase && failedEntries.length > 0 && (
                    <button
                      onClick={handleRerunFailed}
                      disabled={busy || dataMissing}
                      title={
                        dataMissing
                          ? 'Load the data file again to rerun the rows that failed'
                          : entries.some(e => e.rowIndex !== undefined) && dataSet
                            ? 'Run again only the data rows that failed'
                            : multiFlow
                              ? 'Run again only the flows that failed, each from its first step'
                              : 'Run again from the first step that failed'
                      }
                      className="flex items-center gap-1 whitespace-nowrap text-[#f26b3a] hover:text-[#ff8a5c] transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <RotateCw size={11} /> Rerun failed
                    </button>
                  )}
                  {!running && summary.failedRequests > 0 && (
                    <button
                      onClick={copyFailureReport}
                      className="flex items-center gap-1 whitespace-nowrap text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                    >
                      {copiedReport ? <Check size={11} className="text-[#4ff09d]" /> : <Copy size={11} />}
                      {copiedReport ? 'Copied' : `Copy ${summary.failedRequests} failure${summary.failedRequests === 1 ? '' : 's'}`}
                    </button>
                  )}
                  {!running && summary.done > 0 && (
                    <button
                      onClick={() => setShowVariablesModal(true)}
                      title="Every variable of this run: who set it, who used it, its value (secrets hidden)"
                      className="flex items-center gap-1 whitespace-nowrap text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer"
                    >
                      <Braces size={11} /> Variables
                    </button>
                  )}
                  {!running && summary.done > 0 && (
                    <ReportsMenu
                      items={[
                        {
                          label: 'HTML report',
                          description: comparing
                            ? 'What differs between the two environments, step by step — secrets hidden. Prints to PDF.'
                            : 'Every step with request, response, tests and timeline — secrets hidden. Prints to PDF.',
                          icon: <FileText size={12} />,
                          onSelect: () => void exportHtml(),
                        },
                        {
                          label: 'JSON export',
                          description: 'The whole flow: each step with request, response, tests, variables and when it ran — secrets hidden.',
                          icon: <Download size={12} />,
                          onSelect: () => void exportRun(),
                        },
                        {
                          label: 'JUnit XML',
                          description: 'The format CI tools read natively.',
                          icon: <Download size={12} />,
                          onSelect: () => void exportJUnit(),
                        },
                      ]}
                    />
                  )}
                  {/* Discard sempre que há resultado na tela: o run
                      restaurado ao abrir o Runner e o que acabou de rodar. */}
                  {!busy && entries.length > 0 && (
                    <button
                      onClick={() => {
                        // Apaga o run salvo em disco sem desfazer — pede um
                        // segundo clique de confirmação (mesmo padrão do
                        // "Add as expected"/"Accept as expected" acima).
                        if (!confirmDiscard) {
                          setConfirmDiscard(true)
                          return
                        }
                        discardLastRun()
                      }}
                      onBlur={() => setConfirmDiscard(false)}
                      title={
                        confirmDiscard
                          ? 'Deletes the stored run too, with no undo — click again to confirm'
                          : 'Discard this result (also the stored one) and go back to the list'
                      }
                      className={`flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                        confirmDiscard ? 'text-amber-400 hover:text-amber-300' : 'text-pm-text-muted hover:text-pm-text'
                      }`}
                    >
                      <Trash2 size={11} /> {confirmDiscard ? 'Click to confirm' : 'Discard'}
                    </button>
                  )}
                  <span className="h-4 w-px bg-pm-border" aria-hidden />
                  {!busy && !paused && summary.done > 0 && (
                    <button
                      onClick={openRunAgainIn}
                      disabled={!environments.some(e => e.id !== compareWith?.environmentId)}
                      title={
                        environments.some(e => e.id !== compareWith?.environmentId)
                          ? 'Run the same steps in another environment and compare the two results'
                          : 'There is no other environment to compare with'
                      }
                      className="flex items-center gap-1 whitespace-nowrap text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <GitCompareArrows size={11} /> Run again in…
                    </button>
                  )}
                  {/* !busy, e não !running: com um Send no ar, voltar ao
                      checklist e o fim do envio regravava o run antigo. */}
                  {!busy && (() => {
                    const again = runAgainPlan()
                    const primary = 'whitespace-nowrap rounded-md border border-[#f26b3a]/50 px-2.5 py-1 text-[#f26b3a] hover:bg-[#f26b3a]/10 transition-colors cursor-pointer'
                    return (
                      <>
                        <button
                          onClick={editSteps}
                          title="Back to the list of steps: choose what runs, edit values and payloads"
                          className={again ? 'flex items-center gap-1 whitespace-nowrap text-pm-text-muted hover:text-pm-text transition-colors cursor-pointer' : primary}
                        >
                          Edit steps
                        </button>
                        {again && (
                          <button onClick={() => startRun({}, again)} title="Run the steps shown here again, now" className={primary}>
                            Run again
                          </button>
                        )}
                      </>
                    )
                  })()}
                </div>
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
      {/* Dentro do Dialog do Runner: um Dialog irmão, fora dele, ficaria
          atrás do painel (modal={false} não sobe camada). */}
      <RunVariablesDialog
        open={open && showVariablesModal}
        title={item?.name ?? 'Run'}
        variables={runVariables}
        onClose={() => setShowVariablesModal(false)}
      />
      <MissingVariablesDialog
        open={open && checkVarsMode !== null}
        title={item?.name ?? 'Run'}
        requests={pendingAgain && checkVarsMode === 'beforeRun' ? checkedRequests.filter(r => pendingAgain.requestIds.has(r.id)) : checkedRequests}
        environments={environments}
        initialEnvId={runEnvId}
        extraAvailable={dataColumns}
        envOverrides={pendingRunOverrides}
        onSetVariable={(envId, key, value) => {
          patchEnvironmentVariables(envId, {}, { [key]: value })
          // O valor de antes, guardado quando o aviso abriu, não pode vencer este.
          setPendingRunOverrides(prev => (key in prev ? { ...prev, [key]: value } : prev))
        }}
        onRunAnyway={checkVarsMode === 'beforeRun' ? typed => void launch({ ...pendingRunOverrides, ...typed }, pendingAgain) : undefined}
        onClose={() => setCheckVarsMode(null)}
      />
      <RunAgainInDialog
        open={open && runAgainInOpen && !!compareWith}
        title={item.name}
        baseEnvId={compareWith?.environmentId ?? null}
        baseLabel={envLabel(compareWith?.environmentName)}
        steps={runAgainInOpen ? rerunSteps() : []}
        environments={environments}
        initialEnvId={compareEnvId}
        extraAvailable={dataColumns}
        onRun={envId => void runAgainIn(envId)}
        onClose={() => setRunAgainInOpen(false)}
      />
      <RunAgainInDialog
        open={open && runPairOpen}
        pickFirst
        title={item.name}
        baseEnvId={chosenEnvId}
        baseLabel=""
        steps={runPairOpen ? pairSteps() : []}
        environments={environments}
        initialEnvId={null}
        extraAvailable={dataColumns}
        onRun={runPair}
        onClose={() => setRunPairOpen(false)}
      />
    </Dialog>
  )
}
