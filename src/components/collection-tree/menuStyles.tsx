'use client'

// ─────────────────────────────────────────────────────────────────────────
// Visual comum dos menus da árvore — o de clique direito (TreeContextMenu)
// e o "…" de cada linha (TreeActionMenu). Antes cada um tinha a sua altura
// de linha, fonte, sombra (nenhuma) e jeito de mostrar atalho; abrir um e
// depois o outro parecia app diferente.
//
// Só tokens do tema (pm-*): os menus precisam acompanhar claro, escuro e
// os temas de alto contraste sem cor fixa.
// ─────────────────────────────────────────────────────────────────────────

import type { ReactNode } from 'react'
import { ChevronLeft, Trash2, Undo2 } from 'lucide-react'

/** Caixa do menu: borda fina, cantos maiores e sombra em duas camadas (perto + longe). */
export const MENU_SURFACE = [
  'rounded-xl border border-pm-border bg-pm-surface p-1',
  'text-pm-text-secondary outline-none ring-0',
  'shadow-[0_16px_40px_-12px_rgba(0,0,0,0.5),0_4px_12px_-4px_rgba(0,0,0,0.25)]',
].join(' ')

/** Entrada: fade + leve zoom, a partir do ponto de origem. */
export const MENU_ENTER = 'animate-in fade-in-0 zoom-in-95 duration-100'

/**
 * Linha do menu. Altura fixa (28px) pra lista ficar alinhada mesmo quando
 * uma linha tem selo, atalho ou contador. O destaque segue o FOCO (o mouse
 * leva o foco junto, como no Radix): assim mouse e teclado nunca acendem
 * duas linhas ao mesmo tempo. Linha que não é item de menu (ex. botões da
 * lista de marcadores) soma MENU_HOVER.
 */
export const MENU_ITEM = [
  'group relative flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left',
  'text-[12.5px] font-medium leading-none',
  'cursor-pointer select-none outline-none border-none ring-0',
  'transition-colors duration-75',
  'focus:bg-pm-hover focus:text-pm-text',
  'data-[highlighted]:bg-pm-hover data-[highlighted]:text-pm-text',
  'data-[open=true]:bg-pm-hover data-[open=true]:text-pm-text',
  'data-[state=open]:bg-pm-hover data-[state=open]:text-pm-text',
  'disabled:cursor-not-allowed disabled:opacity-40',
  'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40',
].join(' ')

export const MENU_HOVER = 'hover:bg-pm-hover hover:text-pm-text'

/** Ícone da linha: apagado em repouso, acende junto com a linha. */
export const MENU_ICON = [
  'size-3.5 shrink-0 text-pm-text-muted transition-colors duration-75',
  'group-hover:text-pm-text group-focus:text-pm-text',
  'group-data-[highlighted]:text-pm-text group-data-[open=true]:text-pm-text group-data-[state=open]:text-pm-text',
].join(' ')

/** Linha destrutiva: vermelha sempre, fundo vermelho suave no destaque. */
// O `!` passa por cima do destaque cinza que vem no MENU_ITEM.
export const MENU_DANGER = [
  'text-red-500! focus:bg-red-500/10! data-[highlighted]:bg-red-500/10!',
].join(' ')

/** Confirmação destrutiva: o único botão "cheio" do menu. */
export const MENU_DANGER_SOLID = [
  'font-semibold text-white! bg-red-500/85 focus:bg-red-500! data-[highlighted]:bg-red-500!',
].join(' ')

export const MENU_SEPARATOR = '-mx-1 my-1 h-px bg-pm-border'

/** Título de seção ("Run", "New"…): pequeno, em caixa alta, sem clique. */
export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div
      role="presentation"
      className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-pm-text-muted/80 select-none"
    >
      {children}
    </div>
  )
}

/**
 * Atalho à direita da linha, em "teclas" (Ctrl, C). No Mac o rótulo já
 * vem junto ("⌘C") e fica numa tecla só.
 */
export function MenuKbd({ label, auto = true, tone = 'muted' }: { label: string; auto?: boolean; tone?: 'muted' | 'danger' }) {
  const keys = label.length > 1 && label.includes('+') ? label.split('+').filter(Boolean) : [label]
  const color =
    tone === 'danger'
      ? 'border-red-500/30 text-red-500/80'
      : 'border-pm-border text-pm-text-muted group-focus:text-pm-text-secondary group-data-[highlighted]:text-pm-text-secondary'
  return (
    <span className={`${auto ? 'ml-auto ' : ''}flex shrink-0 items-center gap-0.5 pl-4`}>
      {keys.map((key, i) => (
        <kbd
          key={i}
          className={`inline-flex h-4 min-w-4 items-center justify-center rounded-[4px] border bg-pm-bg/60 px-1 font-sans text-[10px] font-medium leading-none ${color}`}
        >
          {key}
        </kbd>
      ))}
    </span>
  )
}

/** Contador à direita (ex. quantas requests a pasta abre). */
export function MenuCount({ value }: { value: number | string }) {
  return (
    <span className="ml-auto shrink-0 rounded-full bg-pm-hover px-1.5 py-px text-[10.5px] font-medium tabular-nums text-pm-text-muted group-focus:bg-pm-bg/60 group-data-[highlighted]:bg-pm-bg/60">
      {value}
    </span>
  )
}

/**
 * Cabeçalho de uma vista interna (Markers, Description): voltar à esquerda,
 * título no meio, informação extra à direita. Não é uma linha de ação —
 * por isso tem cara de cabeçalho, não de item.
 */
export function MenuViewHeader({ title, meta }: { title: ReactNode; meta?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-pm-border text-pm-text-muted group-focus:text-pm-text group-data-[highlighted]:text-pm-text">
        <ChevronLeft size={12} />
      </span>
      <span className="min-w-0 truncate text-[12px] font-semibold text-pm-text">{title}</span>
      {meta && <span className="ml-auto shrink-0 pl-2 text-[10.5px] font-normal text-pm-text-muted">{meta}</span>}
    </span>
  )
}

// ── Confirmação de delete ──
//
// Um cartão no lugar do menu, em vez de duas linhas "Cancel / Confirm
// deletion" soltas na lista: diz O QUE vai sumir (nome, quanto tem dentro),
// que dá pra desfazer, e põe as duas saídas lado a lado. Cancelar nasce com
// o foco — dois Enter sem querer não apagam nada.

export const CONFIRM_CANCEL_BTN = [
  'inline-flex h-7 items-center justify-center rounded-md border border-pm-border bg-pm-surface px-3',
  'text-[12px] font-medium text-pm-text-secondary outline-none cursor-pointer select-none transition-colors duration-75',
  'hover:bg-pm-hover hover:text-pm-text focus:bg-pm-hover focus:text-pm-text focus:ring-2 focus:ring-pm-text-muted/25',
  'data-[highlighted]:bg-pm-hover data-[highlighted]:text-pm-text',
].join(' ')

export const CONFIRM_DELETE_BTN = [
  'inline-flex h-7 items-center justify-center gap-1.5 rounded-md bg-red-500 px-3',
  'text-[12px] font-semibold text-white outline-none cursor-pointer select-none transition-colors duration-75',
  'hover:bg-red-600 focus:bg-red-600 focus:ring-2 focus:ring-red-500/40 data-[highlighted]:bg-red-600',
].join(' ')

const shortName = (name: string) => (name.length > 42 ? `${name.slice(0, 41)}…` : name)

interface DeleteTarget {
  name?: string
  type?: string
  item?: DeleteTarget[]
}

function countInside(items: DeleteTarget[] | undefined): { requests: number; folders: number } {
  let requests = 0
  let folders = 0
  for (const child of items ?? []) {
    if (child.type === 'folder') {
      folders++
      const inner = countInside(child.item)
      requests += inner.requests
      folders += inner.folders
    } else {
      requests++
    }
  }
  return { requests, folders }
}

/** Título e explicação da confirmação, a partir do que está na mira. */
export function deleteCopy(target: DeleteTarget | null, count: number, hasFolder: boolean): { title: string; description?: string } {
  if (count > 1 || !target) {
    return {
      title: `Delete ${count} items?`,
      description: hasFolder ? 'Folders go with everything inside them.' : undefined,
    }
  }
  const name = shortName(target.name ?? '')
  if (target.type !== 'folder') return { title: `Delete “${name}”?` }
  const { requests, folders } = countInside(target.item)
  if (requests + folders === 0) return { title: `Delete folder “${name}”?`, description: 'The folder is empty.' }
  const parts = [
    requests ? `${requests} ${requests === 1 ? 'request' : 'requests'}` : '',
    folders ? `${folders} ${folders === 1 ? 'subfolder' : 'subfolders'}` : '',
  ].filter(Boolean)
  return { title: `Delete folder “${name}”?`, description: `Everything inside goes too: ${parts.join(' and ')}.` }
}

/** O cartão. Os botões vêm de fora: no menu "…" são itens do Radix, no de clique direito são botões comuns. */
export function MenuDeleteConfirm({
  title,
  description,
  cancel,
  confirm,
}: {
  title: string
  description?: string
  cancel: ReactNode
  confirm: ReactNode
}) {
  return (
    <div
      role="group"
      aria-label={title}
      className="m-0.5 w-[260px] max-w-full rounded-lg border border-red-500/25 bg-red-500/[0.06] p-2.5 animate-in fade-in-0 zoom-in-95 duration-100"
    >
      <div className="flex gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-red-500">
          <Trash2 size={14} />
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="break-words text-[12.5px] font-semibold leading-snug text-pm-text">{title}</p>
          {description && <p className="mt-1 text-[11.5px] leading-snug text-pm-text-secondary">{description}</p>}
          <p className="mt-1 flex items-center gap-1 text-[11px] text-pm-text-muted">
            <Undo2 size={11} className="shrink-0" />
            You can undo it right after.
          </p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1.5">
        {cancel}
        {confirm}
      </div>
    </div>
  )
}
