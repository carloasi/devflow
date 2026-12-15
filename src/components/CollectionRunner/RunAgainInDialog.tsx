'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, GitCompareArrows, Play, ShieldCheck, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { CollectionItem } from '@/app/types/CollectionItem'
import type { Environment } from '@/app/types/Environment'
import { buildEnvMap } from '@/lib/envMap'
import { checkMissingVariables } from '@/lib/missingVariables'
import { isTokenStep } from '@/lib/oauth2Token'
import { looksLikeProduction } from '@/lib/productionEnv'

// ─────────────────────────────────────────────────────────────────────────
// "Run again in…": refaz em OUTRO environment o run que está na tela, pra
// comparar os dois. Sempre confirma: o flow é enviado de novo, e os passos
// que criam dados (pedido, pagamento) criam outra vez, agora lá.
//
// Com pickFirst ("Run and compare…") ainda não há run: escolhe os dois
// environments, e os dois são enviados, um depois do outro.
// ─────────────────────────────────────────────────────────────────────────

export interface RerunStep {
  request: CollectionItem
  /** Não rodou no run de referência (parou numa falha, por exemplo). */
  wasPending: boolean
}

interface Props {
  open: boolean
  title: string
  /** Escolhe também o primeiro environment (baseEnvId é só a sugestão). */
  pickFirst?: boolean
  /** Environment do run de referência: não entra na lista. */
  baseEnvId: string | null
  baseLabel: string
  /** Os envios do novo run, na ordem (um passo por iteração ou linha de dados). */
  steps: RerunStep[]
  environments: Environment[]
  initialEnvId: string | null
  extraAvailable?: string[]
  onRun: (envId: string, firstEnvId: string | null) => void
  onClose: () => void
}

export function RunAgainInDialog(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={open => { if (!open) props.onClose() }}>
      {props.open && <Content {...props} />}
    </Dialog>
  )
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function Content({ title, pickFirst = false, baseEnvId: initialFirstId, baseLabel, steps, environments, initialEnvId, extraAvailable, onRun, onClose }: Props) {
  const [baseEnvId, setBaseEnvId] = useState(initialFirstId)
  const first = pickFirst ? environments.find(e => e.id === baseEnvId) : undefined
  const choices = environments.filter(e => e.id !== baseEnvId)
  const [envId, setEnvId] = useState<string>(() =>
    choices.some(e => e.id === initialEnvId) ? initialEnvId! : choices.length === 1 ? choices[0].id : ''
  )
  // A confirmação vale pro environment em que foi dada, não pro próximo escolhido.
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const env = choices.find(e => e.id === envId)
  // Os que vão receber envios agora, na ordem.
  const targets = [first, env].filter((e): e is Environment => !!e)
  const production = targets.filter(e => looksLikeProduction(e.name))

  const requests = useMemo(() => {
    const byId = new Map(steps.map(s => [s.request.id, s.request]))
    return [...byId.values()]
  }, [steps])
  const writes = steps.filter(s => !/^(GET|HEAD|OPTIONS)$/i.test(s.request.method ?? 'GET') && !isTokenStep(s.request.request)).length
  const pending = steps.filter(s => s.wasPending).length
  const missing = targets
    .map(e => ({ env: e, keys: checkMissingVariables(requests, buildEnvMap(e.values), { extraAvailable }).missingKeys }))
    .filter(m => m.keys.length > 0)
  const blocked = !env || (pickFirst && !first) || steps.length === 0 || production.some(e => !confirmed.has(e.id))

  return (
    <DialogContent
      showCloseButton={false}
      aria-describedby={undefined}
      className="flex max-h-[82vh] flex-col gap-0 overflow-hidden border border-pm-border bg-pm-surface p-0 text-pm-text ring-0 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] sm:max-w-[480px]"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-pm-border px-4 py-3">
        <GitCompareArrows size={15} className="shrink-0 text-pm-text-muted" />
        <DialogTitle className="min-w-0 truncate text-[14px] font-semibold text-pm-text">
          {pickFirst ? 'Run in two environments and compare' : 'Run again in another environment'}
        </DialogTitle>
        <button
          onClick={onClose}
          aria-label="Close"
          className="ml-auto flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text"
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 text-[12px]">
        <p className="text-pm-text-secondary">
          {pickFirst ? (
            <>Runs <b className="text-pm-text">{title}</b> in the first environment, then the same steps in the second, and compares the two.</>
          ) : (
            <>
              Sends the same steps of <b className="text-pm-text">{title}</b> again and compares the result with the run in{' '}
              <b className="text-pm-text">{baseLabel}</b>.
            </>
          )}
        </p>

        {pickFirst && (
          <div className="flex items-center gap-2">
            <label htmlFor="run-first-env" className="w-20 shrink-0 text-pm-text-muted">First</label>
            <select
              id="run-first-env"
              value={first?.id ?? ''}
              onChange={e => setBaseEnvId(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-pm-border bg-pm-surface px-2 text-xs text-pm-text outline-none focus:border-[#f26b3a]/60"
            >
              <option value="" disabled>Choose an environment…</option>
              {environments.map(e => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
          </div>
        )}

        <div className="flex items-center gap-2">
          <label htmlFor="run-again-env" className="w-20 shrink-0 text-pm-text-muted">{pickFirst ? 'Second' : 'Environment'}</label>
          <select
            id="run-again-env"
            value={env?.id ?? ''}
            onChange={e => setEnvId(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded-md border border-pm-border bg-pm-surface px-2 text-xs text-pm-text outline-none focus:border-[#f26b3a]/60"
          >
            <option value="" disabled>Choose an environment…</option>
            {choices.map(e => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        </div>

        <div className="rounded-md border border-pm-border px-3 py-2 text-pm-text-secondary">
          {plural(steps.length, 'request')} will be sent{pickFirst && ' to each environment'}
          {writes > 0 && <> — <b className="text-amber-400">{writes} can create or change data</b> {pickFirst ? 'in each' : 'there'} (POST, PUT, PATCH, DELETE)</>}.
          {pending > 0 && (
            <div className="mt-1 text-pm-text-muted">
              {plural(pending, 'step')} did not run in {baseLabel} and will be tried here too.
            </div>
          )}
        </div>

        {missing.map(m => (
          <div key={m.env.id} className="flex items-start gap-2 rounded-md border border-amber-700/40 bg-amber-900/20 px-3 py-2 text-amber-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">
              {plural(m.keys.length, 'variable')} missing in <b>{m.env.name}</b>:{' '}
              <span className="font-mono text-[11px]">{m.keys.join(', ')}</span>
            </span>
          </div>
        ))}

        {production.map(target => (
          <label key={target.id} className="flex cursor-pointer items-start gap-2 rounded-md border border-red-800/60 bg-red-900/30 px-3 py-2 text-red-200">
            <input
              type="checkbox"
              checked={confirmed.has(target.id)}
              onChange={e => {
                const next = new Set(confirmed)
                if (e.target.checked) next.add(target.id)
                else next.delete(target.id)
                setConfirmed(next)
              }}
              className="mt-0.5 accent-[#f26b3a]"
            />
            <span>
              <b>{target.name}</b> looks like production: orders, payments and cancellations there are real. I want to run it there.
            </span>
          </label>
        ))}

        <p className="flex items-start gap-1.5 text-[11px] text-pm-text-muted">
          <ShieldCheck size={12} className="mt-px shrink-0 text-[#4ff09d]" />
          {pickFirst ? 'Both start with no cookies. The first otherwise runs like the Run button; the second runs isolated' : 'Runs isolated, starting with no cookies (the first run used the ones the app had)'}: only the variables saved in that environment, and nothing the scripts set is saved (except the token of a token step). The environment selected in the app does not change.
        </p>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-pm-border px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="h-7 cursor-pointer rounded-md border border-pm-border px-3 text-xs text-pm-text-secondary hover:border-[#f26b3a]/60 hover:text-pm-text"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={blocked}
          onClick={() => { if (env) onRun(env.id, first?.id ?? null) }}
          className="flex h-7 max-w-[240px] cursor-pointer items-center gap-1.5 rounded-md bg-[#f26b3a] px-3 text-xs font-semibold text-white hover:bg-[#f26b3a]/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play size={12} className="shrink-0" />
          <span className="truncate">{env ? `${missing.length > 0 ? 'Run anyway' : 'Run'} in ${targets.map(e => e.name).join(', then ')}` : 'Run'}</span>
        </button>
      </div>
    </DialogContent>
  )
}
