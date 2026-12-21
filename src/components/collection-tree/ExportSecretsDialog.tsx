'use client'

import React, { useMemo, useState } from 'react'
import { ArrowUpRight, KeyRound, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import type { CollectionItem } from '@/app/types/CollectionItem'
import { findingKey, scanTree, type SecretFinding } from '@/lib/secretScan'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useDraggableDialog } from '@/components/helper/useDraggableDialog'

interface Props {
  /**
   * O item a exportar, lido AO VIVO da árvore (não uma cópia de quando o
   * export foi pedido): a varredura é refeita a cada mudança, então corrigir
   * uma request com o diálogo aberto tira o achado da lista na hora.
   * `null` = nenhum export pendente (diálogo fechado).
   */
  item: CollectionItem | null
  /** Abre o achado na árvore, sem fechar o diálogo. */
  onOpenItem: (id: string) => void
  onCancel: () => void
  onExport: (item: CollectionItem) => void
  /** Exporta a árvore com cada achado esvaziado (ver applySecretActions 'clear'). */
  onExportWithoutSecrets: (item: CollectionItem) => void
}

function locationLabel(f: SecretFinding): string {
  const where = (() => {
    switch (f.location.type) {
      case 'header': return f.location.key
      case 'exampleHeader': return `example response · ${f.location.key}`
      case 'oauth2': return `oauth2 · ${f.location.key}`
      default: return `auth · ${f.location.field}`
    }
  })()
  // Cópia da request guardada no example: a request já foi corrigida, falta
  // o example — sem dizer isso a linha parecia a mesma request de novo.
  return f.inExampleRequest ? `example request · ${where}` : where
}

/**
 * Aviso de credencial literal antes de um Export. Dialog arrastável (não
 * AlertDialog) de propósito: clicar num achado abre o item na árvore SEM
 * fechar, pra revisar vários sem reabrir a tela toda vez — e pra isso dar
 * certo com a árvore por baixo, precisa dar pra tirar o diálogo do caminho.
 */
export function ExportSecretsDialog({ item, onOpenItem, onCancel, onExport, onExportWithoutSecrets }: Props) {
  const drag = useDraggableDialog()
  // Achado sendo conferido — pela identidade (request + local), não pelo
  // nome nem pela posição: vários têm o mesmo nome, e a posição muda quando
  // um achado acima some.
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  const findings = useMemo(() => {
    if (!item) return []
    // Mesma request com dois headers de mesmo nome: desempata pela ordem,
    // pra cada linha ter chave própria.
    const seen = new Map<string, number>()
    return scanTree([item]).map(f => {
      const base = findingKey(f)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      return { finding: f, key: n === 0 ? base : `${base}#${n}` }
    })
  }, [item])

  const count = findings.length
  // Tudo corrigido com o diálogo aberto: em vez de fechar e já abrir o
  // "salvar como" sozinho (o usuário pode estar no meio de outra coisa),
  // o diálogo vira um "pode exportar" e o botão perde o tom de alerta.
  const allClear = !!item && count === 0

  return (
    <Dialog
      open={!!item}
      modal={false}
      onOpenChange={(open) => {
        if (!open) {
          setSelectedKey(null)
          onCancel()
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        showOverlay={false}
        aria-describedby={undefined}
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        {...drag.contentProps}
        className="bg-pm-bg border border-pm-border text-pm-text sm:max-w-md p-0 flex flex-col overflow-hidden rounded-lg gap-0"
      >
        <div
          {...drag.handleProps}
          onDoubleClick={drag.reset}
          title="Drag to move — double-click to recenter"
          className="h-11 shrink-0 flex items-center gap-1.5 px-4 border-b border-pm-border select-none"
        >
          {allClear
            ? <ShieldCheck size={14} className="text-emerald-400 shrink-0" />
            : <ShieldAlert size={14} className="text-amber-400 shrink-0" />}
          <DialogTitle className="text-[13px] font-semibold text-pm-text flex-1 truncate">
            {allClear
              ? 'No hard-coded credentials left'
              : count === 1
                ? '1 hard-coded credential found'
                : `${count} hard-coded credentials found`}
          </DialogTitle>
          <button
            onClick={() => { setSelectedKey(null); onCancel() }}
            className="h-6 w-6 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {allClear ? (
          <div className="px-4 pt-3 pb-3">
            <p className="text-[11.5px] text-pm-text-secondary leading-relaxed">
              Every credential in this export is now a <code className="text-[10.5px] rounded bg-pm-hover px-1 py-px">{'{{variable}}'}</code> —
              it is safe to export.
            </p>
          </div>
        ) : (
          <>
            <div className="px-4 pt-3 pb-1">
              <p className="text-[11.5px] text-pm-text-secondary leading-relaxed">
                This export would include a token, key or password written straight into a
                request instead of a <code className="text-[10.5px] rounded bg-pm-hover px-1 py-px">{'{{variable}}'}</code> —
                anyone who imports the file gets the real value.
              </p>
            </div>

            <div className="mx-4 mb-2 max-h-52 overflow-y-auto rounded-lg border border-pm-border divide-y divide-pm-border/60">
              {findings.map(({ finding: f, key }) => {
                const selected = key === selectedKey
                return (
                  <button
                    key={key}
                    type="button"
                    data-finding={key}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => { setSelectedKey(key); onOpenItem(f.requestId) }}
                    title={`Open "${f.requestName}" in the tree`}
                    className={`group flex w-full items-start gap-2 px-3 py-2 text-left cursor-pointer transition-colors border-l-2 ${
                      selected
                        ? 'bg-amber-500/10 border-l-amber-400'
                        : 'border-l-transparent hover:bg-pm-hover'
                    }`}
                  >
                    {f.expired === true ? (
                      <ShieldAlert size={13} className="mt-0.5 shrink-0 text-pm-text-muted" />
                    ) : (
                      <KeyRound size={13} className="mt-0.5 shrink-0 text-amber-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className={`text-[11.5px] truncate ${selected ? 'text-pm-text font-semibold' : 'text-pm-text'}`}>
                        {f.requestName}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-mono text-pm-text-secondary">{locationLabel(f)}</span>
                        <span className="text-[10px] font-mono text-pm-text-muted">{f.preview}</span>
                        {f.expired === true && (
                          <span className="text-[9.5px] rounded-sm bg-pm-border px-1 text-pm-text-muted">
                            expired {f.expiredDaysAgo}d ago
                          </span>
                        )}
                      </div>
                    </div>
                    <ArrowUpRight
                      size={12}
                      className={`mt-0.5 shrink-0 text-pm-text-muted transition-opacity ${
                        selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    />
                  </button>
                )
              })}
            </div>

            <p className="px-4 pb-3 text-[10.5px] text-pm-text-muted">
              Click one to open it in the tree — this stays open so you can check more than one.
              Fixed ones drop off the list as you save them. To fix them all at once, open{' '}
              <strong className="text-pm-text-secondary">Settings → Security</strong> and
              extract them into environment variables.
            </p>
          </>
        )}

        <div className="h-12 shrink-0 flex items-center justify-end gap-2 px-4 border-t border-pm-border">
          <button
            onClick={() => { setSelectedKey(null); onCancel() }}
            className="h-7 px-3 rounded-md text-xs font-medium border border-pm-border text-pm-text-secondary hover:bg-pm-hover transition-colors cursor-pointer"
          >
            Cancel
          </button>
          {!allClear && (
            <button
              onClick={() => {
                if (item) onExportWithoutSecrets(item)
                setSelectedKey(null)
              }}
              title="Empties every credential found above before exporting — same as 'clear' for each"
              className="h-7 px-3 rounded-md text-xs font-medium border border-pm-border text-pm-text-secondary hover:bg-pm-hover transition-colors cursor-pointer"
            >
              Export without secrets
            </button>
          )}
          <button
            onClick={() => {
              if (item) onExport(item)
              setSelectedKey(null)
            }}
            className={`h-7 px-3 rounded-md text-xs font-semibold text-white transition-colors cursor-pointer ${
              allClear ? 'bg-pm-accent hover:opacity-90' : 'bg-amber-500 hover:bg-amber-400'
            }`}
          >
            {allClear ? 'Export' : 'Export anyway'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
