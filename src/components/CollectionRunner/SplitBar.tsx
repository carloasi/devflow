'use client'

import type { SplitRatio } from '@/components/helper/useSplitRatio'

/** A divisória arrastável do Runner: lista × detalhe, e Request × Response. */
export function SplitBar({ split, label, title }: { split: SplitRatio; label: string; title: string }) {
  return (
    <div
      {...split.handleProps}
      title={title}
      aria-label={label}
      className="group/split relative z-[5] flex w-2 shrink-0 cursor-col-resize items-center justify-center outline-none"
    >
      <div
        className={`absolute inset-y-0 transition-colors ${
          split.dragging
            ? 'w-0.5 bg-[#f26b3a]'
            : 'w-px bg-pm-border group-hover/split:w-0.5 group-hover/split:bg-[#f26b3a]/70 group-focus-visible/split:w-0.5 group-focus-visible/split:bg-[#f26b3a]'
        }`}
      />
      <div className="relative flex flex-col gap-[3px] rounded-sm border border-pm-border bg-pm-bg px-[2px] py-1">
        {[0, 1, 2].map(i => (
          <span key={i} className="block h-[3px] w-[3px] rounded-full bg-pm-text-muted" />
        ))}
      </div>
    </div>
  )
}
