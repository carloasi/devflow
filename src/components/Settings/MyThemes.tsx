'use client'

import { useState } from 'react'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { catalogColors, customThemeCard, MAX_NAME, newCustomThemeId, type CustomTheme } from '@/lib/customThemes'
import { useTheme } from '../ThemeContext'
import { ThemeEditor } from './ThemeEditor'
import { ThemePreviewCard } from './ThemePreviewCard'

const ICON_CLASS = 'grid h-6 w-6 place-items-center rounded text-pm-text-muted hover:bg-pm-hover hover:text-pm-text cursor-pointer'

export function MyThemes() {
  const { customThemes, themeId, effectiveThemeId, syncWithSystem, setThemeId, deleteCustomTheme } = useTheme()
  const [editing, setEditing] = useState<CustomTheme | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  // Tema novo parte do que está na tela.
  const create = () => {
    const mine = customThemes.find(t => t.id === effectiveThemeId)
    const base = mine?.base ?? effectiveThemeId
    setEditing({ id: newCustomThemeId(), name: 'My theme', base, colors: mine?.colors ?? catalogColors(base), animation: mine?.animation })
  }

  return (
    <div className="mt-3">
      <div className="flex items-center justify-between">
        <h4 className="text-[11.5px] font-medium text-pm-text-muted">My themes</h4>
        {!editing && (
          <button
            type="button"
            onClick={create}
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium text-pm-text-secondary border border-pm-border hover:bg-pm-hover transition-colors cursor-pointer"
          >
            <Plus size={12} /> Create theme
          </button>
        )}
      </div>

      {editing ? (
        <ThemeEditor key={editing.id} initial={editing} onClose={() => setEditing(null)} />
      ) : (
        <div className="mt-1 grid grid-cols-3 gap-2">
          {customThemes.map(theme => (
            <div key={theme.id} className="flex flex-col">
              <ThemePreviewCard
                theme={customThemeCard(theme)}
                selected={!syncWithSystem && themeId === theme.id}
                disabled={syncWithSystem}
                comingSoon={false}
                onSelect={() => setThemeId(theme.id)}
              />
              {deleting === theme.id ? (
                <div className="flex gap-2 px-2 text-[11px]">
                  <button type="button" autoFocus onClick={() => { deleteCustomTheme(theme.id); setDeleting(null) }} className="text-red-500 cursor-pointer hover:underline">
                    Delete theme
                  </button>
                  <button type="button" onClick={() => setDeleting(null)} className="text-pm-text-muted cursor-pointer hover:underline">Keep</button>
                </div>
              ) : (
                <div className="flex gap-0.5 px-1">
                  <button type="button" title="Edit" aria-label={`Edit ${theme.name}`} onClick={() => setEditing(theme)} className={ICON_CLASS}><Pencil size={12} /></button>
                  <button
                    type="button"
                    title="Duplicate"
                    aria-label={`Duplicate ${theme.name}`}
                    onClick={() => setEditing({ ...theme, id: newCustomThemeId(), name: `${theme.name} copy`.slice(0, MAX_NAME) })}
                    className={ICON_CLASS}
                  >
                    <Copy size={12} />
                  </button>
                  <button type="button" title="Delete" aria-label={`Delete ${theme.name}`} onClick={() => setDeleting(theme.id)} className={ICON_CLASS}><Trash2 size={12} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
