'use client'

import { Braces, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { RunVariable } from './runVariables'
import { RunVariablesTable } from './RunVariablesTable'

// Modal com todas as variáveis do run (quem gravou, quem usou, valor) — a
// opção que aparece no resumo de fim de run, ao lado de "Rerun failed" e dos
// relatórios. É um Dialog irmão do Dialog do Runner (ver comentário em
// CollectionRunnerPanel.tsx): modal={false} não sobe camada sozinho.

interface Props {
  open: boolean
  /** Nome do run (a request/pasta rodada), pro título. */
  title: string
  variables: RunVariable[]
  onClose: () => void
}

export function RunVariablesDialog({ open, title, variables, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex max-h-[82vh] max-w-[720px] flex-col gap-0 overflow-hidden border border-pm-border bg-pm-surface p-0 text-pm-text shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] sm:max-w-[720px]"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-pm-border px-4 py-3">
          <Braces size={15} className="text-pm-text-muted" />
          <DialogTitle className="min-w-0 truncate text-[14px] font-semibold text-pm-text">{title}</DialogTitle>
          <span className="shrink-0 text-[11px] text-pm-text-muted">· Variables</span>
          <button
            onClick={onClose}
            aria-label="Close"
            className="ml-auto flex size-7 items-center justify-center rounded-md text-pm-text-muted hover:bg-pm-hover hover:text-pm-text"
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <RunVariablesTable variables={variables} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
