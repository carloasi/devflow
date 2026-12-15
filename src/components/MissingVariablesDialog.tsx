'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, ListChecks, Play, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { CollectionItem } from '@/app/types/CollectionItem'
import type { Environment } from '@/app/types/Environment'
import { buildEnvMap } from '@/lib/envMap'
import { checkMissingVariables, LOCATION_LABEL } from '@/lib/missingVariables'

// ─────────────────────────────────────────────────────────────────────────
// "Check variables": as {{variáveis}} e os pm.environment.get() das
// requests que não existem no environment escolhido. Abre pelo menu da
// pasta e pelo Runner; o environment pode ser trocado aqui dentro pra
// comparar (dev tem, stg não tem).
// ─────────────────────────────────────────────────────────────────────────

const METHOD_COLORS: Record<string, string> = {
  GET: '#10b981', POST: '#f59e0b', PUT: '#3b82f6', PATCH: '#a855f7', DELETE: '#ef4444', gRPC: '#06b6d4',
}

interface Props {
  open: boolean
  /** Nome da pasta (ou do run) no título. */
  title: string
  /** Requests na ordem em que rodam. */
  requests: CollectionItem[]
  environments: Environment[]
  initialEnvId: string | null
  /** Nomes que existem sem estar no environment (colunas da tabela de dados). */
  extraAvailable?: string[]
  /** Valores que valem por cima do environment (edições do Runner ainda não gravadas). */
  envOverrides?: Record<string, string>
  /** Aberto pelo Run: mostra o aviso, trava o environment (é o do run) e oferece rodar assim mesmo. */
  onRunAnyway?: (typed: Record<string, string>) => void
  onOpenRequest?: (request: CollectionItem) => void
  /**
   * Grava a variável no environment (cria, reativa a desabilitada com esse
   * nome ou preenche a vazia). Ausente = o diálogo só lista.
   */
  onSetVariable?: (envId: string, key: string, value: string) => void
  onClose: () => void
}

export function MissingVariablesDialog(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={open => { if (!open) props.onClose() }}>
      {/* key: reabrir começa no environment de agora. */}
      {props.open && <Content key={props.initialEnvId ?? 'none'} {...props} />}
    </Dialog>
  )
}

function Content({ title, requests, environments, initialEnvId, extraAvailable, envOverrides, onRunAnyway, onOpenRequest, onSetVariable, onClose }: Props) {
  const [envId, setEnvId] = useState<string | null>(initialEnvId)
  const env = environments.find(e => e.id === envId)
  const report = useMemo(
    () => checkMissingVariables(requests, { ...buildEnvMap(env?.values), ...envOverrides }, { extraAvailable }),
    [requests, env, extraAvailable, envOverrides]
  )
  const byId = useMemo(() => new Map(requests.map(r => [r.id, r])), [requests])
  const ok = report.missingCount === 0 && report.emptyCount === 0
  // Valor digitado por NOME: a mesma variável aparece em várias requests, e
  // a caixa de todas mostra o mesmo rascunho.
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const canSet = !!onSetVariable && !!env

  const setVariable = (key: string) => {
    if (!onSetVariable || !env) return
    const value = drafts[key] ?? ''
    onSetVariable(env.id, key, value)
    setDrafts(prev => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)))
    toast.success(`${key} saved in ${env.name}`, value ? undefined : { description: 'Empty value — fill it in before running.' })
  }

  const addAllMissing = () => {
    if (!onSetVariable || !env) return
    for (const key of report.missingKeys) onSetVariable(env.id, key, drafts[key] ?? '')
    toast.success(`${report.missingKeys.length} variable(s) added to ${env.name}`)
    setDrafts({})
  }

  const copyNames = async () => {
    try {
      await navigator.clipboard.writeText(report.missingKeys.join('\n'))
      toast.success(`${report.missingKeys.length} variable name(s) copied`)
    } catch {
      toast.error("Couldn't copy")
    }
  }

  return (
    <DialogContent
      showCloseButton={false}
      aria-describedby={undefined}
      className="flex max-h-[82vh] max-w-[720px] flex-col gap-0 overflow-hidden border border-pm-border bg-pm-surface p-0 text-pm-text shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] sm:max-w-[720px]"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-pm-border px-4 py-3">
        <ListChecks size={15} className="text-pm-text-muted" />
        <DialogTitle className="min-w-0 truncate text-[14px] font-semibold text-pm-text">{title}</DialogTitle>
        <span className="shrink-0 text-[11px] text-pm-text-muted">· Check variables</span>
        <button
          onClick={onClose}
          aria-label="Close"
          className="ml-auto flex size-7 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text"
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-pm-border px-4 py-2">
        <label className="text-[11px] text-pm-text-muted" htmlFor="missing-vars-env">Environment</label>
        <select
          id="missing-vars-env"
          value={envId ?? ''}
          disabled={!!onRunAnyway}
          title={onRunAnyway ? 'The run environment — change it in the Runner' : undefined}
          onChange={e => setEnvId(e.target.value || null)}
          className="h-7 max-w-[220px] rounded-md border border-pm-border bg-pm-surface px-2 text-xs text-pm-text outline-none focus:border-[#f26b3a]/60 disabled:opacity-60"
        >
          <option value="">No Environment</option>
          {environments.map(e => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
        <span className="ml-auto text-[11px] text-pm-text-muted">
          {report.checkedRequests} request{report.checkedRequests === 1 ? '' : 's'} checked
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {onRunAnyway && report.missingCount > 0 && (
          <p className="mb-2 text-[12px] text-pm-text">
            The run was not started: some requests use variables that do not exist in this environment and would be sent as literal <code className="font-mono">{'{{name}}'}</code>.
          </p>
        )}
        {report.checkedRequests === 0 ? (
          <p className="text-[12px] text-pm-text-muted">No requests to check.</p>
        ) : ok ? (
          <div className="flex items-center gap-2 rounded-md border border-emerald-700/40 bg-emerald-900/20 px-3 py-2 text-[12px] text-emerald-300">
            <CheckCircle2 size={14} className="shrink-0" />
            Every variable used in the body, URL, headers, auth and scripts exists in {env ? <b>{env.name}</b> : 'this run'}.
          </div>
        ) : (
          <>
            <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-700/40 bg-amber-900/20 px-3 py-2 text-[12px] text-amber-200">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                {report.missingCount > 0 && (
                  <>
                    <b>{report.missingKeys.length}</b> variable{report.missingKeys.length === 1 ? '' : 's'} missing
                    {env ? <> in <b>{env.name}</b></> : ' (no environment selected)'}
                  </>
                )}
                {report.missingCount > 0 && report.emptyCount > 0 && ' · '}
                {report.emptyCount > 0 && <>{report.emptyCount} empty</>}
                {' '}— in {report.requests.length} of {report.checkedRequests} requests.
              </span>
            </div>

            <ol className="flex flex-col gap-2">
              {report.requests.map(r => {
                const item = byId.get(r.requestId)
                return (
                  <li key={r.requestId} className="rounded-md border border-pm-border">
                    <div className="flex items-center gap-2 border-b border-pm-border px-3 py-1.5">
                      <span className="w-10 shrink-0 text-[10px] font-bold" style={{ color: METHOD_COLORS[r.method ?? ''] ?? '#888' }}>
                        {r.method ?? 'GET'}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-pm-text">{r.name}</span>
                      {onOpenRequest && item && (
                        <button
                          type="button"
                          onClick={() => { onOpenRequest(item); onClose() }}
                          title="Open the request"
                          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-pm-text-muted hover:bg-pm-hover hover:text-pm-text"
                        >
                          <ExternalLink size={11} /> Open
                        </button>
                      )}
                    </div>
                    <ul className="flex flex-col py-1">
                      {r.problems.map(p => (
                        <li key={p.key} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-1">
                          <code className={`rounded px-1.5 py-0.5 font-mono text-[11.5px] ${
                            p.kind === 'missing' ? 'bg-red-900/30 text-red-300' : 'bg-amber-900/30 text-amber-300'
                          }`}>
                            {`{{${p.key}}}`}
                          </code>
                          <span className="text-[11px] text-pm-text-muted">
                            {p.kind === 'missing' ? 'not in environment' : 'empty value'} · {p.where.map(w => LOCATION_LABEL[w]).join(', ')}
                          </span>
                          {canSet && (
                            <form
                              className="ml-auto flex items-center gap-1"
                              onSubmit={e => { e.preventDefault(); setVariable(p.key) }}
                            >
                              <input
                                value={drafts[p.key] ?? ''}
                                onChange={e => setDrafts(prev => ({ ...prev, [p.key]: e.target.value }))}
                                placeholder="value"
                                aria-label={`Value of ${p.key}`}
                                className="h-6 w-40 rounded border border-pm-border bg-pm-surface px-1.5 font-mono text-[11px] text-pm-text outline-none focus:border-[#f26b3a]/60"
                              />
                              <button
                                type="submit"
                                title={`${p.kind === 'missing' ? 'Add' : 'Set'} ${p.key} in ${env!.name}`}
                                className="flex h-6 items-center gap-1 rounded border border-pm-border px-2 text-[11px] text-pm-text-secondary hover:border-[#f26b3a]/60 hover:text-pm-text"
                              >
                                <Plus size={11} /> {p.kind === 'missing' ? 'Add' : 'Set'}
                              </button>
                            </form>
                          )}
                          {p.setLaterBy.length > 0 && (
                            <span className="w-full pl-0.5 text-[11px] text-pm-text-muted/80">
                              Set by a script only after this step: {p.setLaterBy.join(', ')}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                )
              })}
            </ol>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-pm-border px-4 py-2.5">
        {onSetVariable && !env && report.missingKeys.length > 0 && (
          <span className="mr-auto text-[11px] text-pm-text-muted">Select an environment to add the variables.</span>
        )}
        {canSet && report.missingKeys.length > 0 && (
          <button
            type="button"
            onClick={addAllMissing}
            title="Adds every missing variable to the environment, with the value typed (or empty)"
            className="mr-auto flex h-7 items-center gap-1.5 rounded-md border border-pm-border px-3 text-xs text-pm-text-secondary hover:border-[#f26b3a]/60 hover:text-pm-text"
          >
            <Plus size={12} /> Add all missing to {env!.name}
          </button>
        )}
        {report.missingKeys.length > 0 && (
          <button
            type="button"
            onClick={() => void copyNames()}
            className="flex h-7 items-center gap-1.5 rounded-md border border-pm-border px-3 text-xs text-pm-text-secondary hover:border-[#f26b3a]/60 hover:text-pm-text"
          >
            <Copy size={12} /> Copy missing names
          </button>
        )}
        {onRunAnyway ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="h-7 rounded-md border border-pm-border px-3 text-xs text-pm-text-secondary hover:border-[#f26b3a]/60 hover:text-pm-text"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                // O valor digitado sem clicar em Add também vale: antes era
                // descartado, e a request saía com {{nome}} literal. Vai junto
                // pro run porque o environment da tela ainda não o mostra.
                const typed = canSet ? Object.fromEntries(Object.entries(drafts).filter(([, value]) => value !== '')) : {}
                for (const [key, value] of Object.entries(typed)) onSetVariable!(env!.id, key, value)
                onClose()
                onRunAnyway(typed)
              }}
              className="flex h-7 items-center gap-1.5 rounded-md bg-[#f26b3a] px-3 text-xs font-semibold text-white hover:bg-[#f26b3a]/90"
            >
              <Play size={12} /> {Object.values(drafts).some(Boolean) && canSet ? 'Save and run' : report.missingCount > 0 ? 'Run anyway' : 'Run'}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="h-7 rounded-md bg-[#f26b3a] px-3 text-xs font-semibold text-white hover:bg-[#f26b3a]/90"
          >
            Close
          </button>
        )}
      </div>
    </DialogContent>
  )
}
