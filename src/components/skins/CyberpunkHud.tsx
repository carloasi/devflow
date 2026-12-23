'use client'

import { useEffect, useState } from 'react'
import { useSkin } from '@/components/SkinContext'
import { useNetlog, type NetlogEntry } from '@/lib/netlogStore'

// Skin Cyberpunk: fundo animado e régua (decoração) e o console NETLOG, com as
// últimas requests enviadas. Renderiza null em qualquer outro skin.

const GLYPHS = 'アイウエオカキクケコサシスセソタチツテト0123456789ABCDEF'

const randomInt = (max: number) => Math.floor(Math.random() * max)
const pick = <T,>(list: ArrayLike<T>): T => list[randomInt(list.length)]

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

const SLOW_MS = 2000

function Netlog({ entries, onOpenRequest }: { entries: NetlogEntry[]; onOpenRequest: (itemId: string) => void }) {
  return (
    <div id="cyberpunk-hud-log">
      {entries.length === 0 && <p>Nenhuma request enviada ainda</p>}
      {entries.map(entry => (
        <button
          key={entry.id}
          type="button"
          data-state={entry.failed ? 'failed' : entry.timeMs >= SLOW_MS ? 'slow' : 'ok'}
          title={`${entry.name}\n${entry.method} ${entry.url}`}
          onClick={() => onOpenRequest(entry.itemId)}
        >
          <span>{new Date(entry.at).toLocaleTimeString('pt-BR', { hour12: false })}</span>
          <span>{entry.method}</span>
          <span className="cp-log-status">{entry.status}</span>
          <span>{entry.timeMs}ms</span>
          <span className="cp-log-url">{entry.url.replace(/^[a-z][\w+.-]*:\/\/[^/]*(?=\/)/i, '')}</span>
        </button>
      ))}
    </div>
  )
}

export function CyberpunkHud({ onOpenRequest }: { onOpenRequest: (itemId: string) => void }) {
  const { skinId } = useSkin()
  const [open, setOpen] = useState(false)
  const { entries, failures } = useNetlog()
  const [seenFailures, setSeenFailures] = useState(0)
  const unseen = open ? 0 : failures - seenFailures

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
          aria-label={`NETLOG, últimas requests${unseen > 0 ? `, ${unseen} com falha` : ''}`}
          onClick={() => {
            setSeenFailures(failures)
            setOpen(o => !o)
          }}
        >
          <svg id="cyberpunk-compass" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
            <circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M20 5 L25 20 L20 35 L15 20 Z" fill="currentColor" />
          </svg>
          NETLOG {open ? '▾' : '▴'}
          {unseen > 0 && <span className="cp-log-badge">{unseen}</span>}
        </button>
        {open && <Netlog entries={entries} onOpenRequest={onOpenRequest} />}
      </div>
    </>
  )
}
