'use client'

import { memo, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { RunEntry } from './runCollectionRequest'
import { durationLabel, formatDuration, type Waterfall } from './runWaterfall'
import { popoverSide, type PopoverSide } from '@/lib/popoverSide'
import { hasFailureReason } from './runVerdict'

// ─────────────────────────────────────────────────────────────────────────
// Peças do rodapé do Runner: a linha do tempo do run inteiro e o menu dos
// relatórios. Antes era uma linha só com o placar, o mais lento e sete
// botões — numa janela comum o texto quebrava e os botões também.
// ─────────────────────────────────────────────────────────────────────────

const shortName = (name: string) => name.replace(/^\d+\s*-\s*/, '')

// Uma cor por request, na ordem em que aparecem: vizinhos nunca repetem, e a
// mesma request em outra iteração fica com a mesma cor. Sem vermelho — ele é
// de quem falhou.
const PALETTE = ['#60a5fa', '#c084fc', '#22d3ee', '#fb923c', '#f472b6', '#2dd4bf', '#facc15', '#818cf8', '#a3e635', '#e879f9', '#38bdf8', '#fdba74'];
export const FAILED_COLOR = '#ff7b7b';

export const REQUEST_PALETTE: readonly string[] = PALETTE;

/**
 * A cor de cada request: a escolhida pela pessoa ou, sem escolha, a próxima
 * da paleta (pulando as já escolhidas, pra não repetir a de um vizinho).
 */
export function requestColors(entries: Pick<RunEntry, 'itemId'>[], chosen: Record<string, string> = {}): Map<string, string> {
  const colors = new Map<string, string>();
  const taken = new Set(Object.values(chosen).map(c => c.toLowerCase()));
  let next = 0;
  for (const e of entries) {
    if (colors.has(e.itemId)) continue;
    if (chosen[e.itemId]) {
      colors.set(e.itemId, chosen[e.itemId]);
      continue;
    }
    // Pula as escolhidas enquanto houver outra livre na paleta.
    let tries = 0;
    while (taken.has(PALETTE[next % PALETTE.length]) && tries++ < PALETTE.length) next++;
    colors.set(e.itemId, PALETTE[next % PALETTE.length]);
    next++;
  }
  return colors;
}

/**
 * A bolinha com a cor da request, na linha do resultado: clicar abre a paleta.
 * "Automatic" volta à cor que o Runner dá.
 */
export function ColorPicker({
  color,
  chosen,
  name,
  onChoose,
}: {
  color: string
  chosen: boolean
  name: string
  onChoose: (color: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  // Nas últimas linhas da lista, a paleta abre pra cima: pra baixo ficava cortada.
  const [upward, setUpward] = useState(false)
  const [side, setSide] = useState<PopoverSide>('right')
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <span ref={box} className="relative hidden shrink-0 sm:inline-flex" data-reports-open={open ? 'true' : undefined} onClick={e => e.stopPropagation()}>
      <button
        type="button"
        aria-label={`Color of ${shortName(name)} in the timeline`}
        title="Color of this request in the timeline — click to change"
        onClick={e => {
          const scroller = e.currentTarget.closest('[data-runner-scroll]') ?? document.documentElement
          const room = scroller.getBoundingClientRect().bottom - e.currentTarget.getBoundingClientRect().bottom
          setUpward(room < 110)
          setSide(popoverSide(e.currentTarget, scroller, 148, 'right'))
          setOpen(v => !v)
        }}
        className="h-2.5 w-2.5 cursor-pointer rounded-full ring-1 ring-black/30 hover:scale-125 transition-transform"
        style={{ background: color }}
      />
      {open && (
        <span role="dialog" aria-label="Choose a color" className={`absolute ${side === 'right' ? 'right-0' : 'left-0'} z-30 flex w-[148px] flex-col gap-1.5 rounded-md border border-pm-border bg-pm-surface p-2 shadow-lg ${upward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`} data-upward={upward ? 'true' : undefined}>
          <span className="grid grid-cols-6 gap-1.5">
            {PALETTE.map(c => (
              <button
                key={c}
                type="button"
                aria-label={c}
                title={c}
                onClick={() => {
                  onChoose(c)
                  setOpen(false)
                }}
                className={`h-4 w-4 cursor-pointer rounded-full hover:scale-110 transition-transform ${c.toLowerCase() === color.toLowerCase() ? 'ring-2 ring-pm-text' : ''}`}
                style={{ background: c }}
              />
            ))}
          </span>
          {chosen && (
            <button
              type="button"
              onClick={() => {
                onChoose(null)
                setOpen(false)
              }}
              className="cursor-pointer text-left text-[10.5px] text-pm-text-muted hover:text-pm-text"
            >
              Automatic
            </button>
          )}
        </span>
      )}
    </span>
  )
}

/** O passo sob a posição `fraction` (0–1) da trilha; perto de um fino, ele. */
export function segmentAt(waterfall: Waterfall, fraction: number, slackPercent = 0.6): string | null {
  const x = fraction * 100;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const [id, seg] of waterfall.segments) {
    const distance = x < seg.left ? seg.left - x : x > seg.left + seg.width ? x - seg.left - seg.width : 0;
    // Em cima de dois (um passo que começou antes de o outro terminar), vence
    // o mais fino: o largo dá pra apontar em outro ponto, o fino não.
    if (distance < bestDistance || (distance === bestDistance && best !== null && seg.width < waterfall.segments.get(best)!.width)) {
      best = id;
      bestDistance = distance;
    }
  }
  return bestDistance <= slackPercent ? best : null;
}

/**
 * O run inteiro numa trilha: cada passo onde começou e quanto durou. A cor é a da
 * request (uma por request), vermelho = falhou. Clicar leva ao passo na lista.
 *
 * Um elemento só, pintado com um gradiente: um botão por passo deixava um run
 * de 150 passos seis vezes mais lento (a trilha redesenha a cada passo).
 */
export const RunTimeline = memo(TimelineView)

function TimelineView({
  entries,
  waterfall,
  colors: chosenColors,
  onPick,
}: {
  entries: RunEntry[]
  waterfall: Waterfall
  /** A cor de cada request (ver requestColors); sem ela, a automática. */
  colors?: Map<string, string>
  onPick: (entryId: string) => void
}) {
  const byId = useMemo(() => new Map(entries.map(e => [e.id, e])), [entries])
  const autoColors = useMemo(() => (chosenColors ? null : requestColors(entries)), [entries, chosenColors])
  const colors = chosenColors ?? autoColors!
  const background = useMemo(() => {
    const stops: string[] = []
    for (const [id, seg] of waterfall.segments) {
      const entry = byId.get(id)
      const color = !entry ? 'transparent' : hasFailureReason(entry) ? FAILED_COLOR : colors.get(entry.itemId)!
      const end = `max(${seg.left + seg.width}%, calc(${seg.left}% + 3px))`
      // Um fio escuro no fim de cada passo separa os vizinhos.
      stops.push(`transparent ${seg.left}%`, `${color} ${seg.left}%`, `${color} calc(${end} - 1px)`, `rgba(0,0,0,0.45) calc(${end} - 1px)`, `transparent ${end}`)
    }
    return `linear-gradient(to right, ${stops.join(', ')})`
  }, [waterfall, byId, colors])
  // A dica é nossa, não o title: o title nativo não se atualiza enquanto o
  // mouse anda sobre o mesmo elemento, e mostraria sempre o primeiro passo.
  const [hover, setHover] = useState<{ id: string; x: number } | null>(null)
  if (waterfall.segments.size < 2) return null
  const slowest = waterfall.slowestId ? byId.get(waterfall.slowestId) : undefined
  const fractionOf = (e: ReactMouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return box.width > 0 ? Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) : null
  }
  const at = (e: ReactMouseEvent<HTMLElement>) => {
    const fraction = fractionOf(e)
    return fraction === null ? null : segmentAt(waterfall, fraction)
  }
  const describe = (id: string | null) => {
    const entry = id ? byId.get(id) : undefined
    const seg = id ? waterfall.segments.get(id) : undefined
    if (!entry || !seg) return 'Run timeline — point at a step to see it, click to go to it'
    return `${shortName(entry.name)} — started at +${formatDuration(seg.startMs)}, took ${formatDuration(seg.durationMs)} (${Math.round(seg.share * 100)}% of the run)${hasFailureReason(entry) ? ' · failed' : ''}`
  }
  return (
    <div className="flex items-center gap-3">
      <div className="relative min-w-0 flex-1">
        <button
          type="button"
          aria-label="Run timeline"
          aria-description={describe(null)}
          onMouseMove={e => {
            const id = at(e)
            const x = fractionOf(e)
            setHover(id && x !== null ? { id, x } : null)
          }}
          onMouseLeave={() => setHover(null)}
          onClick={e => {
            const id = at(e)
            if (id) onPick(id)
          }}
          className="block h-2.5 w-full cursor-pointer rounded-full bg-pm-border/40"
          style={{ backgroundImage: background }}
          data-steps={[...waterfall.segments].map(([id, s]) => `${id}@${s.left.toFixed(3)}:${s.width.toFixed(3)}`).join(' ')}
        />
        {hover && (
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-full z-20 mb-1.5 max-w-[min(320px,100%)] truncate whitespace-nowrap rounded border border-pm-border bg-pm-surface px-2 py-1 text-[10.5px] text-pm-text shadow-lg"
            // Desliza com o mouse: encostada à esquerda no começo da trilha,
            // centrada no meio, à direita no fim — nunca sai da janela, seja
            // qual for a largura do texto.
            style={{ left: `${hover.x * 100}%`, transform: `translateX(-${hover.x * 100}%)` }}
          >
            {describe(hover.id)}
          </div>
        )}
      </div>
      <span className="shrink-0 whitespace-nowrap tabular-nums">
        {durationLabel(waterfall)}
        {slowest && (
          <button
            type="button"
            onClick={() => onPick(slowest.id)}
            title="The slowest step — click to go to it"
            className="ml-2 inline-flex max-w-[220px] cursor-pointer items-center gap-1 align-bottom text-pm-text-secondary hover:text-pm-text"
          >
            <span className="text-pm-text-muted">slowest</span>
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: hasFailureReason(slowest) ? FAILED_COLOR : colors.get(slowest.itemId) }} />
            <span className="truncate">{shortName(slowest.name)}</span>
            <span>{formatDuration(waterfall.segments.get(slowest.id)!.durationMs)}</span>
          </button>
        )}
      </span>
    </div>
  )
}

export interface ReportItem {
  label: string
  description: string
  icon: ReactNode
  onSelect: () => void
}

/** HTML, Export e JUnit num botão só: são três formatos do mesmo resultado. */
export function ReportsMenu({ items }: { items: ReportItem[] }) {
  const [open, setOpen] = useState(false)
  const [side, setSide] = useState<PopoverSide>('right')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={box} className="relative" data-reports-open={open ? 'true' : undefined}>
      <button
        type="button"
        onClick={e => {
          setSide(popoverSide(e.currentTarget, e.currentTarget.closest('[data-slot="dialog-content"]'), 288, 'right'))
          setOpen(v => !v)
        }}
        aria-expanded={open}
        title="Save this result as a report"
        className="flex cursor-pointer items-center gap-1 whitespace-nowrap text-pm-text-muted transition-colors hover:text-pm-text"
      >
        Reports <ChevronDown size={11} />
      </button>
      {open && (
        <div role="menu" className={`absolute bottom-full ${side === 'right' ? 'right-0' : 'left-0'} z-20 mb-2 w-72 rounded-md border border-pm-border bg-pm-surface p-1 shadow-lg`}>
          {items.map(item => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                item.onSelect()
              }}
              className="flex w-full cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-pm-hover"
            >
              <span className="mt-0.5 text-pm-text-muted">{item.icon}</span>
              <span>
                <span className="block text-[11.5px] text-pm-text">{item.label}</span>
                <span className="block text-[10.5px] leading-snug text-pm-text-muted">{item.description}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
