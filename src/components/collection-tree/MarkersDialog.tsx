'use client'

import { useMemo, useRef, useState } from 'react'
import { Check, Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useLanguage } from '@/lib/i18n/language'
import { MarkerGlyph } from './MarkerGlyph'
import {
  MARKER_COLORS,
  MAX_MARKER_NAME,
  type Marker,
  createMarker,
  deleteMarker,
  pickColor,
  recolorMarker,
  renameMarker,
} from '@/lib/markers'

// ─────────────────────────────────────────────────────────────────────────
// Gerenciar o catálogo de marcadores do workspace.
//
// O menu da árvore cria e aplica; o que NÃO cabe lá é o que exige ver o
// catálogo inteiro de uma vez — renomear sem colidir com outro nome, e
// apagar sabendo quantos itens vão perder a marca.
//
// Criar é pelo campo do topo, que também busca: digita, escolhe a cor nas
// bolinhas (sempre à vista — a paleta em popover abria cortada na borda do
// diálogo) e Enter. Mais os atalhos de marcadores comuns, a um clique.
//
// O fundo é bg-pm-surface explícito: o bg-popover do DialogContent não
// existe no tema do app e deixava o diálogo transparente.
// ─────────────────────────────────────────────────────────────────────────

interface Props {
  open: boolean
  catalog: Marker[]
  /** Quantos nós da árvore usam cada marcador. */
  counts: Map<string, number>
  onChange: (catalog: Marker[]) => void
  /** Apagar tira o marcador do catálogo E da árvore — daí o callback separado. */
  onDelete: (markerId: string) => void
  onClose: () => void
}

const QUICK: Record<string, string[]> = {
  'pt-BR': ['Testado', 'Em andamento', 'Revisar', 'Bloqueado', 'Bug'],
  en: ['Tested', 'In progress', 'To review', 'Blocked', 'Bug'],
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function MarkersDialog({ open, catalog, counts, onChange, onDelete, onClose }: Props) {
  const language = useLanguage()
  const [query, setQuery] = useState('')
  const [newColor, setNewColor] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [recoloring, setRecoloring] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)
  const [justCreated, setJustCreated] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Fechar esquece o que estava em andamento: reabrir começa limpo.
  const close = () => {
    setQuery('')
    setNewColor(null)
    setEditing(null)
    setRecoloring(null)
    setConfirmingDelete(null)
    onClose()
  }

  const suggested = useMemo(() => pickColor(catalog), [catalog])
  const color = newColor ?? suggested
  const clean = query.trim()
  const exact = clean ? catalog.find(m => sameName(m.name, clean)) : undefined
  const canCreate = !!clean && !exact
  const shown = clean ? catalog.filter(m => m.name.toLowerCase().includes(clean.toLowerCase())) : catalog
  const quick = (QUICK[language] ?? QUICK.en).filter(name => !catalog.some(m => sameName(m.name, name)))

  // Nome que colide com OUTRO marcador: o renameMarker recusa em silêncio
  // (devolve o catálogo intacto), então o aviso tem que vir daqui — senão a
  // caixa fecha e parece que gravou.
  const collides = useMemo(() => {
    const name = draftName.trim()
    if (!name) return false
    return catalog.some(m => m.id !== editing && sameName(m.name, name))
  }, [draftName, catalog, editing])

  const commitRename = () => {
    if (!editing || collides || !draftName.trim()) {
      setEditing(null)
      return
    }
    onChange(renameMarker(catalog, editing, draftName))
    setEditing(null)
  }

  const create = (name: string, withColor?: string) => {
    if (!name.trim()) return
    try {
      const result = createMarker(catalog, name, { color: withColor })
      if (!result.existed) {
        onChange(result.catalog)
        setJustCreated(result.marker.id)
        setTimeout(() => setJustCreated(current => (current === result.marker.id ? null : current)), 1400)
      }
    } catch {
      return
    }
    setQuery('')
    setNewColor(null)
    inputRef.current?.focus()
  }

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) close() }}>
      <DialogContent
        showCloseButton={false}
        // Esc desfaz o que está em andamento antes de fechar: rename, busca.
        onEscapeKeyDown={e => {
          if (editing) {
            e.preventDefault()
            setEditing(null)
          } else if (confirmingDelete || recoloring) {
            e.preventDefault()
            setConfirmingDelete(null)
            setRecoloring(null)
          } else if (query) {
            e.preventDefault()
            setQuery('')
          }
        }}
        onOpenAutoFocus={e => {
          e.preventDefault()
          inputRef.current?.focus()
        }}
        className="max-w-[480px] gap-0 overflow-hidden border border-pm-border bg-pm-surface p-0 text-pm-text shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] sm:max-w-[480px]"
      >
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
          <DialogTitle className="flex items-baseline gap-2 text-[14px] font-semibold text-pm-text">
            Markers
            <span className="text-[11px] font-normal text-pm-text-muted">{catalog.length}</span>
          </DialogTitle>
          <button
            onClick={close}
            aria-label="Close"
            className="flex size-7 items-center justify-center rounded-md text-pm-text-muted transition-colors hover:bg-pm-hover hover:text-pm-text"
          >
            <X size={15} />
          </button>
        </div>

        {/* Buscar ou criar */}
        <div className="px-4 pb-3">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-pm-text-muted" />
            <input
              ref={inputRef}
              value={query}
              maxLength={MAX_MARKER_NAME}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && canCreate) {
                  e.preventDefault()
                  create(clean, color)
                }
                if (e.key === 'Escape' && query) {
                  // Esc com texto limpa a busca; sem texto, fecha (Dialog).
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                }
              }}
              placeholder="Find or create a marker…"
              spellCheck={false}
              className="h-9 w-full rounded-lg border border-pm-border bg-pm-bg pl-8 pr-16 text-[12.5px] text-pm-text outline-none transition-colors placeholder:text-pm-text-muted/70 focus:border-[#f26b3a]/70 focus:ring-2 focus:ring-[#f26b3a]/15"
            />
            {canCreate && (
              <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-pm-border bg-pm-surface px-1.5 py-0.5 font-sans text-[10px] text-pm-text-muted">
                Enter
              </kbd>
            )}
          </div>

          {/* Nome novo: a cor fica à vista, e o botão mostra como vai ficar. */}
          {canCreate && (
            <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-pm-border px-2.5 py-2 animate-in fade-in-0 duration-100">
              <button
                type="button"
                onClick={() => create(clean, color)}
                className="flex min-w-0 items-center gap-2 rounded-md bg-[#f26b3a] px-2.5 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-[#e05a2a]"
              >
                <Plus size={13} />
                <span className="truncate">Create</span>
                <span className="flex min-w-0 items-center gap-1 rounded bg-black/20 px-1.5 py-px font-medium">
                  <MarkerGlyph color={color} size={11} className="shrink-0" />
                  <span className="max-w-[140px] truncate">{clean}</span>
                </span>
              </button>
              <Swatches value={color} onPick={setNewColor} />
            </div>
          )}

          {/* Atalhos de marcadores comuns que ainda não existem. */}
          {!clean && quick.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-1 text-[10.5px] text-pm-text-muted">
                <Sparkles size={11} />
                Quick add
              </span>
              {quick.map((name, i) => {
                const c = MARKER_COLORS[(catalog.length + i) % MARKER_COLORS.length]
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => create(name, c)}
                    className="flex h-6 items-center gap-1 rounded-full border border-pm-border px-2 text-[11px] text-pm-text-secondary transition-colors hover:border-pm-text-muted/50 hover:bg-pm-hover hover:text-pm-text"
                  >
                    <MarkerGlyph color={c} size={10} className="shrink-0" />
                    {name}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Catálogo */}
        <div className="max-h-[340px] overflow-y-auto border-t border-pm-border px-2 py-2">
          {catalog.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center">
              <MarkerGlyph color={suggested} size={22} />
              <p className="text-[12.5px] font-medium text-pm-text">No markers yet</p>
              <p className="max-w-[300px] text-[11.5px] text-pm-text-muted">
                Type a name above and press Enter, or pick one of the quick ones. Then mark items from the tree menu.
              </p>
            </div>
          ) : shown.length === 0 ? (
            <p className="px-2 py-4 text-center text-[11.5px] text-pm-text-muted">No marker matches “{clean}”.</p>
          ) : (
            shown.map(marker => {
              const used = counts.get(marker.id) ?? 0

              if (confirmingDelete === marker.id) {
                return (
                  <div
                    key={marker.id}
                    className="my-0.5 flex items-center gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.07] px-2.5 py-2 text-[12px] animate-in fade-in-0 duration-100"
                  >
                    <Trash2 size={13} className="shrink-0 text-red-500" />
                    <span className="min-w-0 flex-1 text-pm-text">
                      {/* O número é o ponto: apagar um marcador usado em 40
                          itens desfaz 40 marcações de uma vez. O Ctrl+Z da
                          árvore traz tudo de volta, mas só até fechar o app. */}
                      Delete <strong>{marker.name}</strong>
                      {used > 0 && <span className="text-pm-text-secondary">{` and remove it from ${used} item${used === 1 ? '' : 's'}`}</span>}?
                    </span>
                    <button
                      autoFocus
                      onClick={() => setConfirmingDelete(null)}
                      className="h-6 shrink-0 rounded-md border border-pm-border bg-pm-surface px-2.5 text-pm-text-secondary hover:bg-pm-hover hover:text-pm-text"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        onDelete(marker.id)
                        onChange(deleteMarker(catalog, marker.id))
                        setConfirmingDelete(null)
                      }}
                      className="h-6 shrink-0 rounded-md bg-red-500 px-2.5 font-semibold text-white hover:bg-red-600"
                    >
                      Delete
                    </button>
                  </div>
                )
              }

              return (
                <div key={marker.id}>
                  <div
                    className={`group flex h-9 items-center gap-2.5 rounded-lg px-2 transition-colors hover:bg-pm-hover ${
                      justCreated === marker.id ? 'bg-[#f26b3a]/10' : ''
                    }`}
                  >
                    <button
                      onClick={() => setRecoloring(r => (r === marker.id ? null : marker.id))}
                      title="Change color"
                      aria-expanded={recoloring === marker.id}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-pm-bg"
                    >
                      <MarkerGlyph color={marker.color} size={14} />
                    </button>

                    {editing === marker.id ? (
                      <input
                        autoFocus
                        value={draftName}
                        maxLength={MAX_MARKER_NAME}
                        onChange={e => setDraftName(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={e => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            e.stopPropagation()
                            setEditing(null)
                          }
                        }}
                        spellCheck={false}
                        className={`h-7 min-w-0 flex-1 rounded-md border bg-pm-bg px-2 text-[12.5px] text-pm-text outline-none ${
                          collides ? 'border-red-500/70' : 'border-pm-border focus:border-[#f26b3a]/60'
                        }`}
                      />
                    ) : (
                      <span
                        onDoubleClick={() => {
                          setEditing(marker.id)
                          setDraftName(marker.name)
                        }}
                        title="Double-click to rename"
                        className="min-w-0 flex-1 truncate text-[12.5px] text-pm-text"
                      >
                        {marker.name}
                      </span>
                    )}

                    {editing === marker.id && collides ? (
                      <span className="shrink-0 text-[10.5px] text-red-400">name already used</span>
                    ) : (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] tabular-nums ${
                          used === 0 ? 'text-pm-text-muted/70' : 'bg-pm-hover text-pm-text-secondary group-hover:bg-pm-bg'
                        }`}
                      >
                        {used === 0 ? 'unused' : `${used} item${used === 1 ? '' : 's'}`}
                      </span>
                    )}

                    <button
                      onClick={() => {
                        setEditing(marker.id)
                        setDraftName(marker.name)
                      }}
                      title="Rename"
                      className="flex size-6 shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-pm-bg focus:opacity-100 group-hover:opacity-100"
                    >
                      <Pencil size={12} className="text-pm-text-muted" />
                    </button>
                    <button
                      onClick={() => setConfirmingDelete(marker.id)}
                      title="Delete"
                      className="flex size-6 shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-red-500/15 focus:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 size={12} className="text-red-400" />
                    </button>
                  </div>

                  {/* Paleta na própria lista, embaixo da linha — nada de
                      popover que abre cortado na borda do diálogo. */}
                  {recoloring === marker.id && (
                    <div className="mb-1 ml-10 mt-0.5 animate-in fade-in-0 duration-100">
                      <Swatches
                        value={marker.color}
                        onPick={c => {
                          onChange(recolorMarker(catalog, marker.id, c))
                          setRecoloring(null)
                        }}
                      />
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        <div className="border-t border-pm-border px-4 py-2 text-[10.5px] text-pm-text-muted">
          Click a color to change it · double-click a name to rename
        </div>
      </DialogContent>
    </Dialog>
  )
}

// As dez cores lado a lado: escolher é um clique, sem abrir nada.
function Swatches({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Color" className="flex flex-wrap items-center gap-1.5">
      {MARKER_COLORS.map(c => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          aria-label={c}
          onClick={() => onPick(c)}
          className={`flex size-[18px] items-center justify-center rounded-full transition-transform hover:scale-110 ${
            c === value ? 'ring-2 ring-pm-text/70 ring-offset-2 ring-offset-pm-surface' : ''
          }`}
          style={{ backgroundColor: c }}
        >
          {c === value && <Check size={10} strokeWidth={3} className="text-black/70" />}
        </button>
      ))}
    </div>
  )
}
