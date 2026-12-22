'use client'

import { useMemo, useState } from 'react'
import { ArrowUpRight, Braces, Code2, FileJson, Undo2 } from 'lucide-react'
import type { CollectionItem } from '@/app/types/CollectionItem'
import { scriptOnlyReads } from '@/lib/missingVariables'
import { collectVariableNames } from './runCollectionRequest'
import { JsonBlock } from './JsonBlock'
import { VariableText } from './VariableText'
import { CodeEditor } from '../CodeEditor'

// ─────────────────────────────────────────────────────────────────────────
// Um passo aberto no checklist do Runner, ANTES de rodar: as {{variáveis}}
// que a request usa (com o valor do environment, editável) e o payload
// (editável só neste Runner). Antes só dava pra mexer nisso depois de
// executar — e um flow que cria reserva não deveria precisar rodar uma vez
// com o valor errado pra deixar corrigir.
//
// Usa as mesmas peças da linha de resultado: o rascunho de variável que grava
// no environment ao sair do campo, e o rascunho de payload por request que o
// Run, o Run again e o Send já usam (ver payloadOverride.ts).
// ─────────────────────────────────────────────────────────────────────────

interface Props {
  request: CollectionItem
  /** Id da OCORRÊNCIA desta request no run (entry.id, tipo "reqId-2"), NÃO
   *  entry.itemId (esse é sempre igual a request.id — o mesmo pra toda
   *  ocorrência da mesma request salva). A mesma request pode aparecer mais
   *  de uma vez no run, e cada uma precisa do próprio rascunho de variável —
   *  ver o draftKey da view de depois do run, que já usa entry.id. */
  entryId: string
  /** URL crua (template), pra editar igual à tela de depois do run. */
  rawUrl: string
  /** Troca o token clicado ("{{antiga}}") por outra variável no texto da URL
   *  — "switch to variable list" do popover. Ausente = sem edição ali. */
  onReplaceToken?: (oldToken: string, newKey: string, offset: number) => void
  /** Body cru (template) da request; vazio quando ela não manda body. */
  rawBody: string
  bodyDraft: string | undefined
  bodyEdited: boolean
  onBodyDraft: (value: string | undefined) => void
  /** Nome do environment do Runner; null quando nenhum está escolhido. */
  envName: string | null
  envId: string | null
  valueOf: (key: string) => string | undefined
  /** Colunas da tabela de dados carregada: o valor vem de cada linha. */
  dataColumns: string[]
  /** Variável → o passo do run que a grava antes desta (ver variablesSetBefore). */
  setByEarlier?: Record<string, string>
  drafts: Record<string, string | undefined>
  savedKey: string | null
  onDraft: (draftKey: string, value: string | undefined) => void
  onCommitDraft: (draftKey: string, key: string) => void
  onCommitVariable: (key: string, value: string) => void
  /** Grava o script no passo — ausente = sem edição de script aqui. */
  onUpdateRequestScript?: (requestId: string, phase: 'preRequest' | 'postResponse', value: string) => void
}

export function StepSetup({
  request, entryId, rawUrl, onReplaceToken, rawBody, bodyDraft, bodyEdited, onBodyDraft, envName, envId, valueOf, dataColumns, setByEarlier = {},
  drafts, savedKey, onDraft, onCommitDraft, onCommitVariable, onUpdateRequestScript,
}: Props) {
  const [scriptPhase, setScriptPhase] = useState<'preRequest' | 'postResponse'>(
    !request.request?.scripts?.preRequest?.trim() && request.request?.scripts?.postResponse?.trim() ? 'postResponse' : 'preRequest'
  )
  const variables = useMemo(
    () => (request.request ? collectVariableNames(request.request, request.method) : []),
    [request]
  )
  // Também as que só os scripts leem: pra mudar o valor delas era preciso ir
  // ao painel de Environment.
  const scriptReads = useMemo(() => new Set(scriptOnlyReads(request)), [request])
  const allVariables = useMemo(
    () => [...variables, ...[...scriptReads].filter(key => !variables.includes(key))],
    [variables, scriptReads]
  )
  const isDataColumn = (key: string) => dataColumns.includes(key)

  return (
    <div className="ml-8 mr-2 mb-1.5 flex flex-col gap-2 rounded-md border border-pm-border bg-pm-hover p-2">
      {rawUrl.trim() && (
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">
            <ArrowUpRight size={10} /> URL
          </span>
          <VariableText
            text={rawUrl}
            valueOf={valueOf}
            fromData={isDataColumn}
            onCommit={onCommitVariable}
            activeEnvId={envId}
            onReplaceToken={onReplaceToken}
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">
          <Braces size={10} /> Variables
        </span>
        {allVariables.length === 0 ? (
          <span className="text-[11px] text-pm-text-muted">This request uses no {'{{variables}}'}.</span>
        ) : (
          <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
            {allVariables.map(key => {
              const draftKey = `setup:${entryId}:${key}`
              const fromData = isDataColumn(key)
              const live = valueOf(key)
              const shown = fromData ? '' : drafts[draftKey] ?? live ?? ''
              // Gravada por um passo anterior do run: não falta, chega na hora.
              const setBy = live === undefined && drafts[draftKey] === undefined ? setByEarlier[key] : undefined
              const missing = !!envName && !fromData && !setBy && live === undefined && drafts[draftKey] === undefined
              return (
                <div key={key} className="flex items-center gap-1.5 font-mono text-[11px]">
                  <span className="shrink-0 text-[#63b3ed]">{key}:</span>
                  {scriptReads.has(key) && (
                    <span
                      title="Read by a script of this request (pm.environment.get), not by a field"
                      className="shrink-0 rounded bg-pm-bg px-1 text-[9.5px] text-pm-text-muted"
                    >
                      script
                    </span>
                  )}
                  <input
                    value={shown}
                    placeholder={fromData ? 'from the data file (each row)' : setBy ? `set by ${setBy} during the run` : missing ? 'not set in this environment' : ''}
                    onChange={e => onDraft(draftKey, e.target.value)}
                    onBlur={() => onCommitDraft(draftKey, key)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                      // Esc desfaz o que foi digitado. Quem impede o Runner de
                      // fechar é o onEscapeKeyDown do painel (o Radix escuta o
                      // Esc na captura, antes deste campo).
                      if (e.key === 'Escape') {
                        e.nativeEvent.stopImmediatePropagation()
                        onDraft(draftKey, undefined)
                      }
                    }}
                    spellCheck={false}
                    disabled={!envName || fromData}
                    title={
                      fromData
                        ? 'A column of the data file: each row brings its own value. Change it in the file.'
                        : !envName
                          ? 'Choose an environment above to edit this variable'
                          : `Editing writes to "${envName}"`
                    }
                    className={`min-w-0 flex-1 rounded border bg-pm-bg px-1.5 py-0.5 text-[11px] outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                      savedKey === draftKey
                        ? 'border-[#4ff09d]/60 text-[#4ff09d]'
                        : missing
                          ? 'border-red-500/40 text-pm-text placeholder:text-red-300/60'
                          : 'border-pm-border text-pm-text-secondary focus:border-[#f26b3a]/60'
                    }`}
                  />
                </div>
              )
            })}
          </div>
        )}
        <span className="text-[10px] text-pm-text-muted/70">
          {envName
            ? <>Editing writes to &ldquo;{envName}&rdquo; — the run uses it.</>
            : 'No environment selected — choose one above to edit these variables.'}
        </span>
      </div>

      {rawBody.trim() && (
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">
            <FileJson size={10} /> Payload
            {bodyEdited && (
              <button
                onClick={() => onBodyDraft(undefined)}
                title="Discard the edit and go back to the payload saved in the request"
                className="ml-auto flex items-center gap-1 normal-case tracking-normal font-normal text-pm-text-muted hover:text-pm-text cursor-pointer"
              >
                <Undo2 size={10} /> Reset
              </button>
            )}
          </span>
          <JsonBlock
            value={bodyDraft ?? rawBody}
            maxHeight={224}
            variableValue={valueOf}
            fromData={isDataColumn}
            onCommitVariable={onCommitVariable}
            activeEnvId={envId}
            onChange={next => onBodyDraft(next)}
          />
          <span className="text-[10px] text-pm-text-muted/70">
            {bodyEdited
              ? 'Edited in the Runner — Run, Send and every iteration here use it until Reset; the saved request is unchanged.'
              : 'Edit to use a different payload in this Runner only — the saved request is unchanged.'}
          </span>
        </div>
      )}

      {onUpdateRequestScript && (
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-pm-text-muted">
            <Code2 size={10} /> Scripts
          </span>
          <div className="flex gap-1">
            {(['preRequest', 'postResponse'] as const).map(phase => (
              <button
                key={phase}
                onClick={() => setScriptPhase(phase)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                  scriptPhase === phase ? 'bg-[#097bed]/20 text-[#097bed]' : 'text-pm-text-muted hover:text-pm-text'
                }`}
              >
                {phase === 'preRequest' ? 'Pre-request' : 'Post-response'}
              </button>
            ))}
          </div>
          <div className="h-56 rounded border border-pm-border overflow-hidden">
            <CodeEditor
              key={`${request.id}-${scriptPhase}`}
              value={request.request?.scripts?.[scriptPhase] ?? ''}
              onChange={value => onUpdateRequestScript(request.id, scriptPhase, value)}
            />
          </div>
          <span className="text-[10px] text-pm-text-muted/70">Saved to the request — the next Send or Run uses it.</span>
        </div>
      )}
    </div>
  )
}
