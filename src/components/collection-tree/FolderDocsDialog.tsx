'use client'

import { useRef, useState } from 'react'
import { BookOpen, Folder, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { CollectionItem } from '@/app/types/CollectionItem'
import { RequestDocs } from '@/components/RequestDocs'
import { buildFolderDocsPrompt, docSummary } from '@/lib/docsPrompt'
import { getLanguage } from '@/lib/i18n/language'

// ─────────────────────────────────────────────────────────────────────────
// Docs de uma pasta (um flow, uma suíte): o que ela cobre, os pré-requisitos,
// o passo a passo. Pasta não abre em aba — então é um diálogo, com o mesmo
// leitor/editor/"Write with AI" da aba Docs da request e, embaixo, os passos
// com a primeira linha da documentação de cada um.
//
// Diferente da request, salva no próprio diálogo (Save): não há aba pra
// segurar a alteração pendente.
// ─────────────────────────────────────────────────────────────────────────

const METHOD_COLORS: Record<string, string> = {
  GET: '#10b981', POST: '#f59e0b', PUT: '#3b82f6', PATCH: '#a855f7', DELETE: '#ef4444', gRPC: '#06b6d4',
}

/** Método e endereço do passo — o gRPC não tem método HTTP nem URL. */
function stepTarget(step: CollectionItem): { method: string; url: string } {
  if (step.protocol === 'grpc') {
    const target = step.grpc?.target ?? ''
    const method = step.grpc?.method ?? ''
    return { method: 'gRPC', url: [target, method].filter(Boolean).join('/') }
  }
  return { method: step.method ?? 'GET', url: step.request?.url ?? '' }
}

function requestsOf(items: CollectionItem[] | undefined): CollectionItem[] {
  const out: CollectionItem[] = []
  for (const item of items ?? []) {
    if (item.type === 'request') out.push(item)
    else if (item.type === 'folder') out.push(...requestsOf(item.item))
  }
  return out
}

interface Props {
  folder: CollectionItem | null
  onSave: (folderId: string, text: string) => void
  onOpenRequestDocs?: (request: CollectionItem) => void
  onOpenAiPanel?: (prompt: string) => void
  onClose: () => void
}

export function FolderDocsDialog({ folder, onSave, onOpenRequestDocs, onOpenAiPanel, onClose }: Props) {
  return (
    <Dialog open={!!folder} onOpenChange={open => { if (!open) onClose() }}>
      {folder && (
        <FolderDocsContent
          key={folder.id}
          folder={folder}
          onSave={onSave}
          onOpenRequestDocs={onOpenRequestDocs}
          onOpenAiPanel={onOpenAiPanel}
          onClose={onClose}
        />
      )}
    </Dialog>
  )
}

function FolderDocsContent({ folder, onSave, onOpenRequestDocs, onOpenAiPanel, onClose }: Props & { folder: CollectionItem }) {
  const current = folder.description ?? ''
  // O texto de quando o diálogo abriu (ou a última versão aceita): é contra
  // ele que "mudou" é medido — não contra a doc de agora, que um sync ou um
  // agente (MCP) pode trocar com o diálogo aberto.
  const [baseline, setBaseline] = useState(current)
  const [draft, setDraft] = useState(current)
  const steps = requestsOf(folder.item)
  const changed = draft !== baseline
  const changedOutside = current !== baseline
  // Sem edição sua: só passa a mostrar a versão nova.
  if (changedOutside && !changed) {
    setBaseline(current)
    setDraft(current)
  }
  // Com edição: pergunta (Save fica desligado até decidir) — senão o Save
  // gravava o rascunho velho por cima da doc que acabou de chegar.
  const conflict = changedOutside && changed
  const save = () => {
    onSave(folder.id, draft)
    onClose()
  }
  const docsBoxRef = useRef<HTMLDivElement | null>(null)
  // Sair com alteração não salva (ou com um rascunho da IA ainda não
  // inserido) pede confirmação — clicar fora, Esc, X, Cancel ou "Docs" de um
  // passo descartavam o texto sem aviso.
  const [confirmLeave, setConfirmLeave] = useState<null | (() => void)>(null)
  const hasUnsaved = () => changed || !!docsBoxRef.current?.querySelector('[data-docs-ai-draft]')
  const leave = (then: () => void) => {
    if (hasUnsaved()) setConfirmLeave(() => then)
    else then()
  }

  const aiPrompt = () =>
    buildFolderDocsPrompt({
      name: folder.name,
      steps: steps.map(s => ({ name: s.name, ...stepTarget(s), summary: docSummary(s.description) })),
      current: draft,
      language: getLanguage(),
    })

  return (
    <DialogContent
      showCloseButton={false}
      aria-describedby={undefined}
      onEscapeKeyDown={e => {
        e.preventDefault()
        // Esc com o editor DESTE diálogo aberto fecha só o editor (o texto fica
        // no rascunho). Só olha dentro do diálogo: a aba Docs de uma request em
        // edição atrás dele não conta.
        if (docsBoxRef.current?.querySelector('[data-docs-editing]')) return
        if (confirmLeave) setConfirmLeave(null)
        else leave(onClose)
      }}
      onInteractOutside={e => {
        e.preventDefault()
        leave(onClose)
      }}
      onKeyDown={e => {
        // Ctrl+S aqui é o Save do diálogo — o do app salvaria a aba de request
        // ativa (outra coisa) e deixaria a doc da pasta sem salvar.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
          e.preventDefault()
          e.stopPropagation()
          if (changed && !conflict) save()
        }
      }}
      className="flex h-[82vh] max-w-[860px] flex-col gap-0 overflow-hidden border border-pm-border bg-pm-surface p-0 text-pm-text shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] sm:max-w-[860px]"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-pm-border px-4 py-3">
        <Folder size={15} className="text-pm-text-muted" />
        <DialogTitle className="min-w-0 truncate text-[14px] font-semibold text-pm-text">{folder.name}</DialogTitle>
        <span className="text-[11px] text-pm-text-muted">· Docs</span>
        <button
          onClick={() => leave(onClose)}
          aria-label="Close"
          className="ml-auto flex size-7 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text"
        >
          <X size={15} />
        </button>
      </div>

      <div ref={docsBoxRef} className="min-h-0 flex-[3] border-b border-pm-border">
        <RequestDocs
          value={draft}
          onChange={setDraft}
          aiPrompt={aiPrompt}
          // O diálogo é modal: com ele aberto, o painel do Claude ficava travado
          // atrás. Fecha antes (confirmando, se houver texto não salvo).
          onOpenAiPanel={
            onOpenAiPanel
              ? prompt =>
                  leave(() => {
                    onClose()
                    onOpenAiPanel(prompt)
                  })
              : undefined
          }
          template="folder"
          saveHint="Ctrl+S saves the folder docs"
        />
      </div>

      <div className="min-h-0 flex-[2] overflow-y-auto px-4 py-3">
        <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-pm-text-muted">
          Steps · {steps.length}
        </p>
        {steps.length === 0 ? (
          <p className="text-[12px] text-pm-text-muted">This folder has no requests.</p>
        ) : (
          <ol className="flex flex-col gap-0.5">
            {steps.map((step, i) => {
              const summary = docSummary(step.description)
              return (
                <li key={step.id} className="group flex items-baseline gap-2 rounded-md px-2 py-1 hover:bg-pm-hover">
                  <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-pm-text-muted">{i + 1}</span>
                  <span className="w-12 shrink-0 text-[10px] font-bold" style={{ color: METHOD_COLORS[stepTarget(step).method] ?? '#888' }}>
                    {stepTarget(step).method}
                  </span>
                  <span className="min-w-0 shrink-0 max-w-[45%] truncate text-[12px] text-pm-text">{step.name}</span>
                  <span className={`min-w-0 flex-1 truncate text-[11.5px] ${summary ? 'text-pm-text-muted' : 'italic text-pm-text-muted/60'}`}>
                    {summary || 'no docs yet'}
                  </span>
                  {onOpenRequestDocs && (
                    <button
                      type="button"
                      onClick={() =>
                        leave(() => {
                          onOpenRequestDocs(step)
                          onClose()
                        })
                      }
                      title="Open this request's Docs tab"
                      className="flex shrink-0 items-center gap-1 text-[10.5px] text-pm-text-muted opacity-0 transition-opacity hover:text-pm-text group-hover:opacity-100 cursor-pointer"
                    >
                      <BookOpen size={11} /> Docs
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </div>

      {conflict && !confirmLeave && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-amber-500/30 bg-amber-500/[0.07] px-4 py-2.5">
          <span className="mr-auto min-w-0 text-[12px] text-pm-text">
            These docs were changed outside this dialog (a sync or an agent) while you were editing.
          </span>
          <button
            onClick={() => {
              setDraft(current)
              setBaseline(current)
            }}
            className="h-7 rounded-md border border-pm-border px-3 text-[12px] text-pm-text-secondary hover:bg-pm-hover cursor-pointer"
          >
            Load the new version
          </button>
          <button
            onClick={() => setBaseline(current)}
            title="Keep your text — Save will replace the new version with it"
            className="h-7 rounded-md border border-pm-border px-3 text-[12px] text-pm-text hover:bg-pm-hover cursor-pointer"
          >
            Keep mine
          </button>
        </div>
      )}

      {confirmLeave ? (
        <div role="alert" className="flex shrink-0 items-center justify-end gap-2 border-t border-red-500/30 bg-red-500/[0.06] px-4 py-2.5">
          <span className="mr-auto text-[12px] text-pm-text">Discard the changes to these docs? They were not saved.</span>
          <button
            onClick={() => setConfirmLeave(null)}
            autoFocus
            className="h-7 rounded-md border border-pm-border px-3 text-[12px] text-pm-text-secondary hover:bg-pm-hover cursor-pointer"
          >
            Keep editing
          </button>
          <button
            onClick={() => {
              const then = confirmLeave
              setConfirmLeave(null)
              then()
            }}
            className="h-7 rounded-md bg-red-500 px-3 text-[12px] font-semibold text-white hover:bg-red-600 cursor-pointer"
          >
            Discard
          </button>
        </div>
      ) : (
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-pm-border px-4 py-2.5">
        <span className="mr-auto text-[10.5px] text-pm-text-muted">Saved to the folder — it goes with the export and the GitHub sync.</span>
        <button onClick={() => leave(onClose)} className="h-7 rounded-md border border-pm-border px-3 text-[12px] text-pm-text-secondary hover:bg-pm-hover cursor-pointer">
          Cancel
        </button>
        <button
          onClick={save}
          disabled={!changed || conflict}
          title={conflict ? 'The docs changed outside this dialog — choose a version first' : undefined}
          className="h-7 rounded-md bg-[#f26b3a] px-3 text-[12px] font-semibold text-white hover:bg-[#e05a2a] disabled:opacity-40 cursor-pointer"
        >
          Save
        </button>
      </div>
      )}
    </DialogContent>
  )
}
