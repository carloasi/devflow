'use client'

import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, Check } from 'lucide-react'

interface Props {
  activeTab: {
    method: string
  }
  updateActiveTab: (data: { method: string }) => void
}

type MethodConfig = {
  label: string
  color: string
  bgActive: string
  bgHover: string
  description: string
}

const METHODS_CONFIG: Record<string, MethodConfig> = {
  GET: {
    label: 'GET',
    color: 'text-green-500',
    bgActive: 'bg-green-500/10 text-green-500',
    bgHover: 'hover:bg-green-500/5',
    description: '',
  },
  POST: {
    label: 'POST',
    color: 'text-orange-500',
    bgActive: 'bg-orange-500/10 text-orange-500',
    bgHover: 'hover:bg-orange-500/5',
    description: '',
  },
  PUT: {
    label: 'PUT',
    color: 'text-sky-400',
    bgActive: 'bg-sky-400/10 text-sky-400',
    bgHover: 'hover:bg-sky-400/5',
    description: '',
  },
  PATCH: {
    label: 'PATCH',
    color: 'text-gray-400',
    bgActive: 'bg-gray-400/10 text-gray-400',
    bgHover: 'hover:bg-gray-400/5',
    description: '',
  },
  DELETE: {
    label: 'DELETE',
    color: 'text-red-500',
    bgActive: 'bg-red-500/10 text-red-500',
    bgHover: 'hover:bg-red-500/5',
    description: '',
  },
  HEAD: {
    label: 'HEAD',
    color: 'text-purple-400',
    bgActive: 'bg-purple-400/10 text-purple-400',
    bgHover: 'hover:bg-purple-400/5',
    description: '',
  },
  OPTIONS: {
    label: 'OPTIONS',
    color: 'text-pm-text-muted',
    bgActive: 'bg-pm-hover text-pm-text',
    bgHover: 'hover:bg-pm-hover',
    description: '',
  },
}

const METHOD_NAMES = Object.keys(METHODS_CONFIG)

/**
 * Método digitado no campo "Custom": um token HTTP (letras, dígitos, "-" e
 * "_"), em maiúsculas — o Rust aceita qualquer um (Method::from_bytes).
 * null = não serve.
 */
export function customMethodName(text: string): string | null {
  const name = text.trim().toUpperCase()
  return /^[A-Z][A-Z0-9_-]*$/.test(name) ? name : null
}

export function MethodDropdown({ activeTab, updateActiveTab }: Props) {
  const [isOpen, setIsOpen] = useState(false)
  // Linha destacada pelas setas (índice em METHOD_NAMES).
  const [highlight, setHighlight] = useState(0)
  const [custom, setCustom] = useState('')
  const dropdownRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const customRef = useRef<HTMLInputElement>(null)
  const currentMethod = activeTab.method?.toUpperCase() || 'GET'
  // Método fora da lista (veio de import): mostra o nome dele, que é o que vai
  // ser enviado — nunca "GET".
  const currentColor = METHODS_CONFIG[currentMethod]?.color ?? 'text-pm-text-muted'

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Método fora da lista (PROPFIND, vindo de import ou do campo custom):
  // abre com ele no campo custom, focado, e nada destacado na lista. Antes o
  // destaque caía no GET, e o Enter pra "manter" trocava o método.
  const focusCustomOnOpenRef = useRef(false)
  const open = () => {
    const index = METHOD_NAMES.indexOf(currentMethod)
    setHighlight(index)
    setCustom(index < 0 ? currentMethod : '')
    focusCustomOnOpenRef.current = index < 0
    setIsOpen(true)
  }

  useEffect(() => {
    if (!isOpen || !focusCustomOnOpenRef.current) return
    focusCustomOnOpenRef.current = false
    customRef.current?.focus()
    customRef.current?.select()
  }, [isOpen])

  // Fecha e devolve o foco ao botão, pra seguir no teclado (Tab vai pra URL).
  const close = () => {
    setIsOpen(false)
    triggerRef.current?.focus()
  }

  const choose = (method: string) => {
    // O mesmo método não é edição: marcaria a request como alterada à toa.
    if (method !== currentMethod) updateActiveTab({ method })
    close()
  }

  // Teclado no botão: setas/Enter/Espaço abrem; aberto, as setas andam na
  // lista, Enter escolhe e Esc fecha. Antes só dava com o mouse.
  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!isOpen) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault()
        open()
      }
      return
    }
    const count = METHOD_NAMES.length
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(i => (i + 1) % count) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(i => (i <= 0 ? count - 1 : i - 1)) }
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      // Nada destacado (método custom): Enter mantém o que está.
      if (highlight < 0) close()
      else choose(METHOD_NAMES[highlight])
    }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    // Tab leva ao campo do método custom (antes fechava a lista, e o campo
    // ficava fora do alcance do teclado); Shift+Tab sai e fecha.
    else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); customRef.current?.focus() }
    else if (e.key === 'Tab') setIsOpen(false)
  }

  const customName = customMethodName(custom)

  return (
    <div ref={dropdownRef} className="relative inline-block text-left select-none">
      {/* GATILHO DO DROPDOWN */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (isOpen ? setIsOpen(false) : open())}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`
          flex items-center justify-between gap-1
          h-8 px-2.5 rounded-bl-lg rounded-tl-lg
          transition-colors duration-150
          outline-none cursor-pointer

          w-[94px] shrink-0
          hover:bg-pm-hover
          ${isOpen ? 'bg-pm-hover' : ''}
        `}
      >
        <span className={`text-[11px] font-bold tracking-[0.06em] truncate ${currentColor}`}>
          {currentMethod}
        </span>

        <ChevronDown
          size={13}
          className={`text-pm-text-muted transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* POPUP CONTAINER */}
      {isOpen && (
        <div
          className="
            absolute left-0 top-full mt-2 z-[9999]
            w-[220px] rounded-lg p-1.5
            border border-pm-border
            bg-pm-surface backdrop-blur-2xl
            text-pm-text-secondary
            outline-none origin-top-left
            animate-in fade-in-0 zoom-in-95 duration-100
          "
        >
          {/* LISTA DE OPÇÕES */}
          <div role="listbox" className="flex flex-col gap-[2px]">
            {METHOD_NAMES.map((key, index) => {
              const value = METHODS_CONFIG[key]
              const isActive = currentMethod === key
              const isHighlighted = highlight === index

              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-highlighted={isHighlighted || undefined}
                  onClick={() => choose(key)}
                  onPointerMove={() => setHighlight(index)}
                  className={`
                    group flex items-center justify-between
                    w-full h-9 px-2.5 rounded-md
                    transition-colors duration-150
                    text-left cursor-pointer
                    ${isActive ? value.bgActive : `text-pm-text-muted ${value.bgHover} hover:text-pm-text`}
                    ${isHighlighted && !isActive ? 'bg-pm-hover' : ''}
                  `}
                >
                  <div className="flex items-center gap-3 overflow-hidden">
                    {/* INDICADOR METODO */}
                    <span className={`text-[11px] font-bold tracking-[0.06em] w-[60px] shrink-0 ${value.color}`}>
                      {value.label}
                    </span>

                    {/* TEXTO INFORMATIVO */}
                    <span className="text-[10px] text-pm-text-muted group-hover:text-pm-text-secondary transition-colors truncate">
                      {value.description}
                    </span>
                  </div>

                  {/* ÍCONE DE CHECK */}
                  {isActive && <Check size={13} className={`shrink-0 ${value.color}`} />}
                </button>
              )
            })}
          </div>

          {/* MÉTODO CUSTOM (PROPFIND, PURGE…): Enter aplica. */}
          <div className="mt-1.5 border-t border-pm-border pt-1.5">
            <input
              ref={customRef}
              type="text"
              value={custom}
              placeholder="Custom method…"
              spellCheck={false}
              onChange={e => setCustom(e.target.value)}
              onKeyDown={e => {
                e.stopPropagation()
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (customName) choose(customName)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  close()
                } else if (e.key === 'Tab') {
                  // Fechar e deixar o Tab seguir apagaria o campo no meio da
                  // navegação (o foco caía no <body>): volta pro botão.
                  e.preventDefault()
                  close()
                }
              }}
              title={custom && !customName ? 'Letters, digits, "-" and "_" only' : undefined}
              className={`h-7 w-full rounded-md border bg-pm-hover px-2 font-mono text-[11px] uppercase text-pm-text outline-none placeholder:normal-case placeholder:text-pm-text-muted ${
                custom && !customName ? 'border-red-500/60' : 'border-pm-border focus:border-[#3c89e0]/50'
              }`}
            />
          </div>
        </div>
      )}
    </div>
  )
}
