'use client'

import { useEffect, useState } from 'react'
import {
  catalogColors, COLOR_KEYS, hardToRead, MAX_NAME, saveCustomTheme, THEME_COLORS,
  type CustomTheme, type ThemeColors,
} from '@/lib/customThemes'
import { useTheme } from '../ThemeContext'
import { AnimationEditor, animationProblem } from './AnimationEditor'

interface Props {
  initial: CustomTheme
  onClose: () => void
}

// Editor de um tema do usuário. O app inteiro serve de prévia; fechar sem salvar
// volta ao tema que estava em uso.
export function ThemeEditor({ initial, onClose }: Props) {
  const { themes, previewTheme } = useTheme()
  const [draft, setDraft] = useState(initial)
  const [failed, setFailed] = useState(false)
  const warnings = hardToRead(draft.colors)

  const ready = !animationProblem(draft.animation)

  useEffect(() => { if (ready) previewTheme(draft) }, [draft, ready, previewTheme])
  useEffect(() => () => previewTheme(null), [previewTheme])

  // Troca só as cores que o usuário ainda não mexeu.
  const changeBase = (base: string) => {
    const from = catalogColors(draft.base)
    const to = catalogColors(base)
    const colors = Object.fromEntries(COLOR_KEYS.map(key => [key, draft.colors[key] === from[key] ? to[key] : draft.colors[key]])) as ThemeColors
    setDraft({ ...draft, base, colors })
  }

  return (
    <form
      className="mt-3 rounded-md border border-pm-border p-3 text-[12px] text-pm-text"
      onSubmit={e => {
        e.preventDefault()
        if (saveCustomTheme({ ...draft, name: draft.name.trim() || 'My theme' })) onClose()
        else setFailed(true)
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-pm-text-secondary">
          Name
          <input
            autoFocus
            value={draft.name}
            maxLength={MAX_NAME}
            onChange={e => setDraft({ ...draft, name: e.target.value })}
            className="h-7 px-2 rounded-md bg-pm-hover border border-pm-border text-pm-text outline-none focus:border-pm-accent"
          />
        </label>
        <label className="flex flex-col gap-1 text-pm-text-secondary">
          Based on
          <select
            value={draft.base}
            onChange={e => changeBase(e.target.value)}
            className="h-7 px-2 rounded-md bg-pm-hover border border-pm-border text-pm-text outline-none focus:border-pm-accent cursor-pointer"
          >
            {themes.map(t => <option key={t.id} value={t.id}>{t.name}{t.motion ? ' (animated)' : ''}</option>)}
          </select>
        </label>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
        {COLOR_KEYS.map(key => (
          <label key={key} className="flex items-center gap-2 cursor-pointer">
            <input
              type="color"
              value={draft.colors[key]}
              onChange={e => setDraft({ ...draft, colors: { ...draft.colors, [key]: e.target.value } })}
              className="h-6 w-9 shrink-0 rounded border border-pm-border bg-transparent cursor-pointer"
            />
            {THEME_COLORS[key]}
          </label>
        ))}
      </div>

      <AnimationEditor value={draft.animation} background={draft.colors.bg} onChange={animation => setDraft({ ...draft, animation })} />

      <p className="mt-3 text-[11px] text-pm-text-muted">
        The background art comes from the base theme and keeps its own colors. Your animation replaces only the part that moves.
      </p>
      {warnings.length > 0 && (
        <p role="status" className="mt-1 text-[11px] text-[#d9822b]">Hard to read: {warnings.join(', ')}.</p>
      )}
      {failed && <p role="alert" className="mt-1 text-[11px] text-[#e06c75]">Could not save the theme: the app storage is full.</p>}

      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="h-7 px-3 rounded-md border border-pm-border text-pm-text-secondary hover:bg-pm-hover cursor-pointer">
          Cancel
        </button>
        <button type="submit" disabled={!ready} className="h-7 px-3 rounded-md bg-pm-accent text-white font-medium cursor-pointer hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed">
          Save theme
        </button>
      </div>
    </form>
  )
}
