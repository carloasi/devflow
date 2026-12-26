'use client'

import { useEffect, useRef, useState } from 'react'
import { Brain, X } from 'lucide-react'
import { answerEcho, echoScore, flip, follow, newEcho, newPairs, newTrail, RUNES, STARS } from '@/lib/brainGames'
import { keepBest } from '@/lib/gameBest'

// Relíquias em pixel, 7x7. As primeiras são também as runas do Rune Echo.
const RELIC_ART: { name: string; color: string; rows: string[] }[] = [
  { name: 'Moon', color: '#b9a8f0', rows: ['..###..', '.##....', '##.....', '##.....', '##.....', '.##....', '..###..'] },
  { name: 'Flame', color: '#ff8a2b', rows: ['...#...', '..##...', '..###..', '.#####.', '.##.##.', '.#...#.', '..###..'] },
  { name: 'Leaf', color: '#7fc850', rows: ['....###', '..#####', '.######', '.#####.', '######.', '####...', '#......'] },
  { name: 'Drop', color: '#2de2ff', rows: ['...#...', '...#...', '..###..', '.#####.', '.#####.', '.#####.', '..###..'] },
  { name: 'Star', color: '#ffd92d', rows: ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '#.....#'] },
  { name: 'Gem', color: '#ff2bd6', rows: ['.......', '.#####.', '#######', '.#####.', '..###..', '...#...', '.......'] },
  { name: 'Key', color: '#f1ecff', rows: ['.###...', '#...#..', '#...#..', '.###...', '..#....', '..###..', '..#.#..'] },
  { name: 'Crown', color: '#ff6b6b', rows: ['#..#..#', '#..#..#', '##.#.##', '#######', '#######', '.......', '#######'] },
]

function Relic({ id }: { id: number }) {
  const { color, rows } = RELIC_ART[id]
  const d = rows.flatMap((row, y) => [...row].map((c, x) => c === '#' ? `M${x} ${y}h1v1h-1z` : '')).join('')
  return <svg viewBox="0 0 7 7" shapeRendering="crispEdges" aria-hidden="true"><path fill={color} d={d} /></svg>
}

const now = () => Date.now()

type BoardProps = { onDone: (score: number) => void }

function EchoBoard({ onDone }: BoardProps) {
  const [echo, setEcho] = useState(() => newEcho())
  const [lit, setLit] = useState<number | null>(null)
  const [showing, setShowing] = useState(true)
  const { sequence } = echo

  useEffect(() => {
    const timers = sequence.flatMap((id, i) => [
      setTimeout(() => setLit(id), 700 + i * 650),
      setTimeout(() => setLit(null), 1150 + i * 650),
    ])
    timers.push(setTimeout(() => setShowing(false), 700 + sequence.length * 650))
    return () => timers.forEach(clearTimeout)
  }, [sequence])

  const pick = (id: number) => {
    if (showing) return
    const next = answerEcho(echo, id)
    if (next.over) return onDone(echoScore(next))
    if (next.sequence !== sequence) setShowing(true)
    setEcho(next)
  }

  return (
    <>
      <p className="gm-brain-status" role="status">
        {showing ? 'Watch the runes…' : `Your turn · ${echo.at + 1} of ${sequence.length}`}
        <span className="sr-only">{lit !== null && RELIC_ART[lit].name}</span>
      </p>
      <div className="gm-brain-grid" data-board="echo">
        {Array.from({ length: RUNES }, (_, id) => (
          <button key={id} type="button" aria-label={RELIC_ART[id].name} aria-disabled={showing} data-lit={lit === id || undefined} onClick={() => pick(id)}>
            <Relic id={id} />
          </button>
        ))}
      </div>
    </>
  )
}

function PairsBoard({ onDone }: BoardProps) {
  const [pairs, setPairs] = useState(() => newPairs())
  const { cards, open, found, moves } = pairs

  useEffect(() => {
    if (open.length < 2) return
    const timer = setTimeout(() => setPairs(p => ({ ...p, open: [] })), 900)
    return () => clearTimeout(timer)
  }, [open])

  const pick = (card: number) => {
    const next = flip(pairs, card)
    setPairs(next)
    if (next.found.length === cards.length) onDone(next.moves)
  }

  return (
    <>
      <p className="gm-brain-status" role="status">{found.length / 2} of {cards.length / 2} pairs · {moves} moves</p>
      <div className="gm-brain-grid" data-board="pairs">
        {cards.map((id, card) => {
          const up = open.includes(card) || found.includes(card)
          return (
            <button key={card} type="button" aria-label={`Card ${card + 1}: ${up ? RELIC_ART[id].name : 'hidden'}`} data-done={found.includes(card) || undefined} onClick={() => pick(card)}>
              {up && <Relic id={id} />}
            </button>
          )
        })}
      </div>
    </>
  )
}

function TrailBoard({ onDone }: BoardProps) {
  const [trail, setTrail] = useState(() => newTrail())
  const [startedAt] = useState(now)
  const [wrong, setWrong] = useState<number | null>(null)

  const pick = (cell: number) => {
    const next = follow(trail, cell)
    setWrong(next === trail && trail.cells[cell] > trail.next ? cell : null)
    setTrail(next)
    if (next.next > STARS) onDone(Math.round((now() - startedAt) / 100) / 10)
  }

  return (
    <>
      <p className="gm-brain-status" role="status">Find {trail.next}</p>
      <div className="gm-brain-grid" data-board="trail">
        {trail.cells.map((n, cell) => (
          <button key={n} type="button" data-done={n < trail.next || undefined} data-wrong={wrong === cell || undefined} onClick={() => pick(cell)}>
            {n}
          </button>
        ))}
      </div>
    </>
  )
}

const GAMES = [
  { id: 'echo', name: 'Rune Echo', trains: 'Memory', help: 'Watch the runes light up, then repeat them in the same order. Each round adds one.', unit: 'runes in a row', lower: false, Board: EchoBoard },
  { id: 'pairs', name: 'Twin Relics', trains: 'Memory', help: 'Turn two cards at a time and find the eight pairs in as few moves as you can.', unit: 'moves', lower: true, Board: PairsBoard },
  { id: 'trail', name: 'Star Trail', trains: 'Focus', help: 'Click the numbers from 1 to 25 in order, as fast as you can.', unit: 'seconds', lower: true, Board: TrailBoard },
]

// Jogos de memória e concentração do Gamer: um botão no rodapé abre o painel
// (skins/gamer.css). Fechar ou trocar de jogo descarta a partida.
export function BrainGames() {
  const [open, setOpen] = useState(false)
  const [game, setGame] = useState(GAMES[0])
  const [round, setRound] = useState(0)
  const [phase, setPhase] = useState<'intro' | 'playing' | 'done'>('intro')
  const [result, setResult] = useState({ score: 0, best: 0 })
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const { Board } = game

  const close = () => {
    setOpen(false)
    setPhase('intro')
    toggle.current?.focus()
  }

  return (
    <div
      className="gm-brain"
      onKeyDown={e => {
        if (e.key !== 'Escape' || !open) return
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      <button ref={toggle} type="button" className="gm-brain-toggle" aria-expanded={open} title="Memory and focus games" onClick={() => open ? close() : setOpen(true)}>
        <Brain size={10} /> Memory & Focus
      </button>
      {open && (
        <div ref={panel} className="gm-brain-panel" role="dialog" aria-label="Memory and focus games" tabIndex={-1}>
          <div className="gm-brain-tabs">
            {GAMES.map(g => (
              <button key={g.id} type="button" aria-pressed={g === game} onClick={() => { setGame(g); setPhase('intro') }}>{g.name}</button>
            ))}
            <button type="button" aria-label="Close" onClick={close}><X size={12} /></button>
          </div>
          {phase === 'playing' ? (
            <Board
              key={round}
              onDone={score => {
                setResult({ score, best: keepBest(`devflow_gamer_${game.id}_best`, score, game.lower) })
                setPhase('done')
                panel.current?.focus()
              }}
            />
          ) : (
            <div className="gm-brain-card">
              <strong>{game.trains}</strong>
              {phase === 'done'
                ? <p role="status">{result.score} {game.unit} · Best {result.best}</p>
                : <p>{game.help}</p>}
              <button
                type="button"
                onClick={() => {
                  setRound(r => r + 1)
                  setPhase('playing')
                  // O botão some; sem isso o Esc deixaria de fechar o painel.
                  panel.current?.focus()
                }}
              >
                {phase === 'done' ? 'Play again' : 'Start'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
