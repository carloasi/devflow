'use client'

import { useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import {
  ACCEPTED_SKIN_IMAGE_TYPES,
  MAX_VISIBILITY,
  MIN_VISIBILITY,
  removeSkinImage,
  setSkinImage,
  setSkinImageVisibility,
  useSkinImage,
} from '@/lib/skinImage'

const BUTTON_CLASS =
  'flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium text-pm-text-secondary border border-pm-border hover:bg-pm-hover transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-wait'

export function SkinImageControls() {
  const { url, visibility } = useSkinImage()
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<string | null | void>) => {
    setBusy(true)
    try {
      setError((await action()) ?? null)
    } catch (err) {
      console.error('Erro na imagem de fundo:', err)
      setError('Could not remove the image.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 rounded-md border border-pm-border p-3">
      <div className="flex items-center gap-3">
        <div
          className="h-14 w-24 shrink-0 rounded border border-pm-border bg-pm-surface bg-cover bg-center"
          style={url ? { backgroundImage: `url("${url}")` } : undefined}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className={BUTTON_CLASS}>
            <ImagePlus size={12} /> {url ? 'Replace image' : 'Choose image'}
          </button>
          {url && (
            <button type="button" disabled={busy} onClick={() => void run(removeSkinImage)} className={BUTTON_CLASS}>
              <Trash2 size={12} /> Remove
            </button>
          )}
        </div>
      </div>

      {url && (
        <label className="mt-3 flex items-center gap-3 text-[11.5px] text-pm-text-secondary">
          Image visibility
          <input
            type="range"
            min={MIN_VISIBILITY}
            max={MAX_VISIBILITY}
            value={visibility}
            onChange={e => setSkinImageVisibility(Number(e.target.value))}
            className="flex-1 cursor-pointer"
            style={{ accentColor: 'var(--color-pm-accent)' }}
          />
          <span className="w-9 text-right tabular-nums">{visibility}%</span>
        </label>
      )}

      <p className="mt-2 text-[11px] text-pm-text-muted">
        Works with any skin. PNG, JPEG or WebP. Stays on this computer. Lower the visibility if text gets hard to read.
      </p>
      {error && <p role="alert" className="mt-1 text-[11px] text-[#e06c75]">{error}</p>}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_SKIN_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0]
          // Zera o input: escolher o mesmo arquivo de novo não dispara change.
          e.target.value = ''
          if (file) void run(() => setSkinImage(file))
        }}
      />
    </div>
  )
}
