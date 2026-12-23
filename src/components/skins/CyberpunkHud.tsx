'use client'

import { useEffect, useState } from 'react'
import { useSkin } from '@/components/SkinContext'

// Decoração do skin Cyberpunk: fundo animado, régua e console NETLOG (dados
// fictícios, só ambientação). Renderiza null em qualquer outro skin.

const VERBS = ['SYN', 'ACK', 'PING', 'SCAN', 'AUTH', 'PKT']
const CODES = [200, 200, 201, 204, 301, 404, 500]
const GLYPHS = 'アイウエオカキクケコサシスセソタチツテト0123456789ABCDEF'

const randomInt = (max: number) => Math.floor(Math.random() * max)
const pick = <T,>(list: ArrayLike<T>): T => list[randomInt(list.length)]

function randomLogLine(): string {
  const hex = randomInt(0x10000).toString(16).toUpperCase().padStart(4, '0')
  const ip = `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`
  const time = new Date().toLocaleTimeString('pt-BR', { hour12: false })
  return `[${time}] ${pick(VERBS)} 0x${hex} ${ip} :: ${pick(CODES)}`
}

const STREAM_COUNT = 26

function randomStream(index: number) {
  // 140 glifos passam da altura de uma tela 4K; o texto é duplicado porque a
  // animação anda metade da coluna e recomeça.
  const half = Array.from({ length: 140 }, () => (Math.random() < 0.35 ? '\u3000' : pick(GLYPHS))).join('')
  const seconds = 50 + randomInt(50)
  return {
    text: half + half,
    style: {
      left: `${((index + Math.random() * 0.6) / STREAM_COUNT) * 100}%`,
      opacity: 0.25 + Math.random() * 0.5,
      animationDuration: `${seconds}s`,
      animationDelay: `-${randomInt(seconds)}s`,
    },
  }
}

const TICK_MS = 100

// Avança as animações cp-* (pausadas no CSS) a 10fps, pra não recompor a
// janela inteira a 60fps.
function useSlowClock() {
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return
      for (const animation of document.getAnimations()) {
        if (animation instanceof CSSAnimation && animation.animationName.startsWith('cp-')) {
          animation.currentTime = Number(animation.currentTime) + TICK_MS
        }
      }
    }, TICK_MS)
    return () => clearInterval(id)
  }, [])
}

function CyberpunkBackdrop() {
  useSlowClock()
  const [streams] = useState(() => Array.from({ length: STREAM_COUNT }, (_, i) => randomStream(i)))
  return (
    <div id="cyberpunk-backdrop" aria-hidden="true">
      <div className="cp-horizon" />
      {streams.map((stream, i) => (
        <span key={i} className="cp-stream" style={stream.style}>{stream.text}</span>
      ))}
      <div className="cp-kanji">武士</div>
      <div className="cp-city" />
      <div className="cp-floor" />
      <div className="cp-beam" />
      <div className="cp-crt" />
    </div>
  )
}

function Netlog() {
  const [lines, setLines] = useState<string[]>(() => Array.from({ length: 15 }, randomLogLine))

  useEffect(() => {
    const id = setInterval(() => setLines(prev => [...prev.slice(-14), randomLogLine()]), 850)
    return () => clearInterval(id)
  }, [])

  return (
    <div id="cyberpunk-hud-log" aria-hidden="true">
      {lines.map((line, i) => <div key={i}>{line}</div>)}
    </div>
  )
}

export function CyberpunkHud() {
  const { skinId } = useSkin()
  const [open, setOpen] = useState(false)

  if (skinId !== 'cyberpunk') return null

  return (
    <>
      <CyberpunkBackdrop />
      <div id="cyberpunk-left-ruler" aria-hidden="true" />
      <div id="cyberpunk-hud">
        <button
          type="button"
          id="cyberpunk-hud-toggle"
          aria-expanded={open}
          aria-label="Alternar console NETLOG"
          onClick={() => setOpen(o => !o)}
        >
          <svg id="cyberpunk-compass" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
            <circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M20 5 L25 20 L20 35 L15 20 Z" fill="currentColor" />
          </svg>
          NETLOG {open ? '▾' : '▴'}
        </button>
        {open && <Netlog />}
      </div>
    </>
  )
}
