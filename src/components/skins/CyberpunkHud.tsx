'use client'

import { useEffect, useState } from 'react'
import { useSkin } from '@/components/SkinContext'

// Fase 5 do skin Cyberpunk: console NETLOG (decorativo, sem dado real —
// só ambientação tipo HUD) + bússola. Renderiza null fora do skin
// cyberpunk, então não existe em nenhum outro lugar do app.

function randomHex(len: number): string {
  const chars = '0123456789ABCDEF'
  return Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

const VERBS = ['SYN', 'ACK', 'PING', 'SCAN', 'AUTH', 'PKT']
const CODES = [200, 200, 201, 204, 301, 404, 500]

function randomLogLine(): string {
  const verb = VERBS[Math.floor(Math.random() * VERBS.length)]
  const code = CODES[Math.floor(Math.random() * CODES.length)]
  const ip = `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`
  const time = new Date().toLocaleTimeString('pt-BR', { hour12: false })
  return `[${time}] ${verb} 0x${randomHex(4)} ${ip} :: ${code}`
}

export function CyberpunkHud() {
  const { skinId } = useSkin()
  const [open, setOpen] = useState(false)
  const [lines, setLines] = useState<string[]>(() => Array.from({ length: 10 }, randomLogLine))

  useEffect(() => {
    if (skinId !== 'cyberpunk') return
    const id = setInterval(() => {
      setLines(prev => [...prev.slice(-60), randomLogLine()])
    }, 850)
    return () => clearInterval(id)
  }, [skinId])

  if (skinId !== 'cyberpunk') return null

  return (
    <>
      {/* Fase 6: régua vertical na borda esquerda da janela, igual ao
          mockup de referência — puramente decorativa. */}
      <div id="cyberpunk-left-ruler" aria-hidden="true">
        <span>00</span>
        <span>25</span>
        <span>50</span>
        <span>75</span>
        <span>99</span>
      </div>

    <div id="cyberpunk-hud" data-open={open}>
      <button
        type="button"
        id="cyberpunk-hud-toggle"
        aria-expanded={open}
        aria-label="Alternar console NETLOG"
        onClick={() => setOpen(o => !o)}
      >
        NETLOG {open ? '▾' : '▴'}
      </button>

      {open && (
        <div id="cyberpunk-hud-log" aria-hidden="true">
          {lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}

      <svg id="cyberpunk-compass" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        <circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="20" cy="20" r="13" fill="none" stroke="currentColor" strokeWidth="0.5" opacity="0.5" />
        <path d="M20 5 L23.5 20 L20 35 L16.5 20 Z" fill="currentColor" opacity="0.85" />
        <text x="20" y="8.5" fontSize="4.5" textAnchor="middle" fill="currentColor">N</text>
      </svg>
    </div>
    </>
  )
}
