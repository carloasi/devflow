'use client'

import { useMemo } from 'react'
import { Minus, Plus } from 'lucide-react'
import {
  ANIMATION_LIMITS, ANIMATION_MOTIONS, ANIMATION_PRESETS, ANIMATION_SHAPES, animationStyle, MAX_ANIMATION_COLORS, MAX_PATH,
  readAnimation, type ThemeAnimation,
} from '@/lib/themeAnimation'

const FIELD = 'h-7 px-2 rounded-md bg-pm-hover border border-pm-border text-pm-text outline-none focus:border-pm-accent'
const SLIDERS = { count: 'Amount', size: 'Size', speed: 'Speed', opacity: 'Opacity' } as const
const label = (id: string) => (id[0].toUpperCase() + id.slice(1)).replace('-', ' ')

/** Por que esta animação não pode ser usada; null = está certa. */
export function animationProblem(animation?: ThemeAnimation): string | null {
  try {
    if (animation) readAnimation(animation)
    return null
  } catch (err) {
    return (err as Error).message
  }
}

interface Props {
  value?: ThemeAnimation
  background: string
  onChange: (value?: ThemeAnimation) => void
}

export function AnimationEditor({ value, background, onChange }: Props) {
  const problem = animationProblem(value)
  const preview = useMemo(() => value && !animationProblem(value) ? animationStyle(value) : null, [value])
  const set = (change: Partial<ThemeAnimation>) => onChange({ ...value!, ...change })
  const chip = (on: boolean) =>
    `h-6 px-2.5 rounded-full border text-[11px] cursor-pointer ${on ? 'border-pm-accent text-pm-text' : 'border-pm-border text-pm-text-secondary hover:bg-pm-hover'}`

  return (
    <fieldset className="mt-3 border-t border-pm-border pt-3">
      <legend className="float-left w-full mb-1.5 text-pm-text-secondary">Animation</legend>
      <div className="clear-both flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={!value} onClick={() => onChange(undefined)} className={chip(!value)}>From base theme</button>
        {Object.entries(ANIMATION_PRESETS).map(([name, preset]) => (
          <button key={name} type="button" aria-pressed={value === preset} onClick={() => onChange(preset)} className={chip(value === preset)}>{name}</button>
        ))}
      </div>

      {value && (
        <>
          <div aria-hidden="true" className="relative mt-2 h-32 overflow-hidden rounded-md border border-pm-border" style={{ background }}>
            {preview && <div className="own-fx-preview" style={preview} />}
          </div>

          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
            <label className="flex flex-col gap-1 text-pm-text-secondary">
              Shape
              <select value={value.shape} onChange={e => set({ shape: e.target.value as ThemeAnimation['shape'] })} className={`${FIELD} cursor-pointer`}>
                {ANIMATION_SHAPES.map(id => <option key={id} value={id}>{id === 'custom' ? 'My drawing (SVG path)' : label(id)}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-pm-text-secondary">
              Movement
              <select value={value.motion} onChange={e => set({ motion: e.target.value as ThemeAnimation['motion'] })} className={`${FIELD} cursor-pointer`}>
                {ANIMATION_MOTIONS.map(id => <option key={id} value={id}>{label(id)}</option>)}
              </select>
            </label>
            {value.shape === 'custom' && (
              <label className="col-span-2 flex flex-col gap-1 text-pm-text-secondary">
                SVG path, drawn in a box from -12 to 12
                <input
                  value={value.path ?? ''}
                  maxLength={MAX_PATH}
                  placeholder="M0-10L10 8H-10z"
                  onChange={e => set({ path: e.target.value })}
                  className={`${FIELD} font-mono`}
                />
              </label>
            )}
            {(Object.keys(SLIDERS) as (keyof typeof SLIDERS)[]).map(key => (
              <label key={key} className="flex items-center gap-2 text-pm-text-secondary">
                <span className="w-12">{SLIDERS[key]}</span>
                <input
                  type="range"
                  min={ANIMATION_LIMITS[key][0]}
                  max={ANIMATION_LIMITS[key][1]}
                  value={value[key]}
                  onChange={e => set({ [key]: Number(e.target.value) })}
                  className="min-w-0 flex-1 cursor-pointer"
                  style={{ accentColor: 'var(--color-pm-accent)' }}
                />
              </label>
            ))}
            <div className="col-span-2 flex items-center gap-2 text-pm-text-secondary">
              Colors
              {value.colors.map((color, i) => (
                <input
                  key={i}
                  type="color"
                  aria-label={`Animation color ${i + 1}`}
                  value={color}
                  onChange={e => set({ colors: value.colors.map((c, j) => j === i ? e.target.value : c) })}
                  className="h-6 w-9 rounded border border-pm-border bg-transparent cursor-pointer"
                />
              ))}
              {value.colors.length < MAX_ANIMATION_COLORS && (
                <button type="button" aria-label="Add color" onClick={() => set({ colors: [...value.colors, value.colors[0]] })} className="cursor-pointer hover:text-pm-text"><Plus size={14} /></button>
              )}
              {value.colors.length > 1 && (
                <button type="button" aria-label="Remove color" onClick={() => set({ colors: value.colors.slice(0, -1) })} className="cursor-pointer hover:text-pm-text"><Minus size={14} /></button>
              )}
            </div>
          </div>
          {problem && <p role="alert" className="mt-1 text-[11px] text-[#e06c75]">{problem}</p>}
        </>
      )}
    </fieldset>
  )
}
