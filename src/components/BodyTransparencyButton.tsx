'use client'

import { Blend } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { setBodyTransparency, useBodyTransparency } from '@/lib/bodyTransparency'

// Perto do que os temas com arte já deixam passar: ponto de partida do controle.
const START = 15

export function BodyTransparencyButton() {
  const transparency = useBodyTransparency()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Body transparency"
          aria-label="Body transparency"
          className="h-6 w-6 shrink-0 flex items-center justify-center rounded-md text-pm-text-muted hover:text-pm-text hover:bg-pm-hover transition-colors cursor-pointer"
        >
          <Blend size={13} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 border border-pm-border bg-pm-surface text-pm-text">
        <label className="flex flex-col gap-2 text-xs font-medium">
          <span className="flex justify-between">
            Body transparency
            <span className="tabular-nums text-pm-text-muted">{transparency === null ? 'Skin default' : `${transparency}%`}</span>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={transparency ?? START}
            onChange={e => setBodyTransparency(Number(e.target.value))}
            className="w-full cursor-pointer"
            style={{ accentColor: 'var(--color-pm-accent)' }}
          />
        </label>
        <p className="text-[11px] text-pm-text-muted">
          For the request and the response. Higher shows more of the theme animation or your image behind the text.
        </p>
        <button
          type="button"
          disabled={transparency === null}
          onClick={() => setBodyTransparency(null)}
          className="self-end h-6 px-2 rounded-md text-[11px] font-medium text-pm-text-secondary border border-pm-border hover:bg-pm-hover transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
        >
          Reset
        </button>
      </PopoverContent>
    </Popover>
  )
}
