'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Play } from 'lucide-react'
import { cave, CAVE_HEIGHT, newDrift, puff, step as stepDrift, type Drift } from '@/lib/gamerDrift'
import { grounded, jump, newRun, release, RUNNER_X, score, step, world, type Run } from '@/lib/gamerRun'
import { CAVES, drawDrift } from './driftArt'

const HEIGHT = 28
const GROUND = 22 // linha do topo do chão
const SCALE = 2
// Depois de perder, o pulo que já vinha não recomeça o jogo sem querer.
const RESTART_DELAY = 500

type Palette = Record<string, string>

// Um corredor do DevFlow por fase: Pisca (robozinho, placa de circuito), Musgo
// (broto, jardim à noite) e Cometa (foguinha, lua). Cores por papel: w v d corpo,
// k rosto, x detalhe, s S rastro, y Y energia, c linha do chão, g G t chão, e E p obstáculo.
const WORLDS: { name: string; pal: Palette; top: string[]; head: string[]; foe: string[]; item: string[] }[] = [
  {
    name: 'Pisca',
    pal: { w: '#f1ecff', v: '#b9a8f0', d: '#7a62c4', k: '#1a1233', x: '#2de2ff', s: '#ff8a2b', S: '#d95a10', y: '#ffd92d', Y: '#fff6b8', c: '#2de2ff', p: '#ff2bd6', g: '#241a44', G: '#171030', t: '#4b36a0', e: '#5c9bff', E: '#2440c8' },
    top: ['..y.....', '...v....'],
    head: ['.wwwwww.', 'wwwwwwww', 'vwkkkkkk', 'vwkxkkxk', 'vwkkkkkk', '.vwwwww.'],
    foe: ['p.......', '.p.eee..', 'ppeEeEe.', 'pYeEeEee', '.p.p.p.p'],
    item: ['..yy', '.yy.', 'yYYy', '.yy.', 'yy..'],
  },
  {
    name: 'Musgo',
    pal: { w: '#b4ec74', v: '#7fc850', d: '#3f8a3a', k: '#17301c', x: '#ff9ec7', s: '#ff9ec7', S: '#d95a95', y: '#7fe3ff', Y: '#f2fdff', c: '#5fe08a', p: '#ffb84d', g: '#1e3a26', G: '#132618', t: '#3d6b3a', e: '#c98bff', E: '#6d3aa8' },
    top: ['vv..ww..', '.vvww...', '...d....'],
    head: ['.wwwwww.', 'wwwwwwww', 'vwwkwwkw', 'vwwkwwkw', 'vwxwwwwx', '.vwwwww.'],
    foe: ['e..e..e.', '.eE.eEe.', 'eEeEeEe.', '.EeEeE..', '..tEt...'],
    item: ['..y.', '.yy.', 'yYyy', 'yyyy', '.yy.'],
  },
  {
    name: 'Cometa',
    pal: { w: '#ffd36b', v: '#ff9f43', d: '#c25a2a', k: '#3a1420', x: '#ff6b3d', s: '#ff6b3d', S: '#ff3d7f', y: '#ffc9f3', Y: '#ffffff', c: '#cbbcff', p: '#8f84c9', g: '#39345e', G: '#252142', t: '#5a5288', e: '#7ff3ff', E: '#2a8fc0' },
    top: ['.S......', '..x.....'],
    head: ['w.www...', '.wwwwww.', 'vwwwwwww', 'vwwkwwkw', 'vwwkwwkw', '.vwwwww.'],
    foe: ['...e....', '..ee..e.', 'e.eE.eE.', 'eEeE.eE.', 'eEeEeEE.'],
    item: ['..y..', '..y..', 'yyYyy', '..y..', '..y..'],
  },
]
const LEGS = [['..dd.vv.', '.dd...vv'], ['..dd.vv.', '..d..v..'], ['...dvv..', '...dv...'], ['..dvv...', '.dd.v...']]
const LEGS_UP = ['.dd.vvv.', 'dd......']

function draw(g: CanvasRenderingContext2D, run: Run, width: number) {
  const look = WORLDS[world(run)]
  const { pal } = look
  const box = (x: number, y: number, w: number, h: number, color: string) => {
    g.fillStyle = pal[color]
    g.fillRect(Math.round(x), Math.round(y), w, h)
  }
  const art = (x: number, y: number, rows: string[]) => rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] !== '.') box(Math.round(x) + i, y + j, 1, 1, row[i])
  })

  g.clearRect(0, 0, width, HEIGHT)
  box(0, GROUND, width, 1, 'c')
  box(0, GROUND + 1, width, 1, 'g')
  box(0, GROUND + 2, width, HEIGHT - GROUND - 2, 'G')
  for (let x = -(run.distance % 20); x < width; x += 20) box(x, GROUND + 2, 10, 1, 't')
  for (const t of run.things) {
    if (t.kind === 'pit') g.clearRect(Math.round(t.x), GROUND, t.w, HEIGHT - GROUND)
    else if (t.kind === 'foe') art(t.x - 4, GROUND - look.foe.length, look.foe)
    else art(t.x - 2, GROUND - t.y - 2, look.item)
  }

  const x = RUNNER_X - 4
  const foot = GROUND - Math.round(run.y)
  const stride = Math.floor(run.distance / 5) % 4
  const air = !grounded(run)
  const head = foot - 10 - (air ? 0 : stride % 2)
  const neck = head + 6
  // Rastro (cachecol, pétalas, chama) que balança com o passo.
  for (let i = 1; i < 7; i++) box(x + 1 - i, neck + (i > 2 ? Math.round(Math.sin(run.distance / 6 + i)) : 0), 1, 1, i < 5 ? 's' : 'S')
  art(x, neck, ['.ssssss.', '..dvvd..'])
  art(x, foot - 2, air ? LEGS_UP : LEGS[stride])
  art(x, head, look.head)
  art(x, head - look.top.length, look.top)
}

interface Game<S> {
  id: string
  name: string
  help: string
  bestKey: string
  height: number
  create: () => S
  /** Ao começar e ao voltar da pausa. */
  start?: (state: S) => void
  press: (state: S) => void
  release?: (state: S) => void
  step: (state: S, dt: number, width: number) => void
  draw: (g: CanvasRenderingContext2D, state: S, width: number) => void
  points: (state: S) => number
  stage: (state: S) => string
}

const PISCA_DASH: Game<Run> = {
  id: 'run',
  name: 'Pisca Dash',
  help: 'Space, ↑ or click to jump (hold to jump higher), Esc to stop',
  bestKey: 'devflow_gamer_run_best',
  height: HEIGHT,
  create: newRun,
  press: jump,
  release,
  step,
  draw,
  points: score,
  stage: run => WORLDS[world(run)].name,
}

const EMBER_DRIFT: Game<Drift> = {
  id: 'drift',
  name: 'Ember Drift',
  help: 'Space, ↑ or click to fly up, Esc to stop',
  bestKey: 'devflow_gamer_drift_best',
  height: CAVE_HEIGHT,
  create: newDrift,
  start: puff,
  press: puff,
  step: stepDrift,
  draw: drawDrift,
  points: d => d.points,
  stage: d => CAVES[cave(d)].name,
}

const readBest = (key: string) => {
  try { return Number(localStorage.getItem(key)) || 0 } catch { return 0 }
}

// Os jogos do rodapé do tema e do skin Gamer (skins/gamer.css): parados, um botão
// para cada; jogando um, o outro some.
export function GamerRun() {
  return (
    <div id="gamer-run">
      <GameButton game={PISCA_DASH} />
      <GameButton game={EMBER_DRIFT} />
    </div>
  )
}

// Jogando, a fase abre por cima do rodapé. O teclado só é do jogo com o foco no
// botão, e perder o foco pausa: nada de comer o espaço de quem está digitando.
function GameButton<S extends { over: boolean }>({ game: rules }: { game: Game<S> }) {
  const [phase, setPhase] = useState<'idle' | 'playing' | 'over'>('idle')
  const [result, setResult] = useState({ points: 0, best: 0 })
  const run = useRef<S | null>(null)
  const lostAt = useRef(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const hud = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const el = canvas.current
    const g = el?.getContext('2d')
    if (phase !== 'playing' || !el || !g) return
    let last = performance.now()
    let raf = requestAnimationFrame(function frame(now) {
      const game = run.current
      if (!game) return
      const width = Math.floor(el.clientWidth / SCALE)
      if (el.width !== width) el.width = width
      for (let left = Math.min(0.1, Math.max(0, now - last) / 1000); left > 0; left -= 1 / 60) rules.step(game, Math.min(left, 1 / 60), width)
      last = now
      rules.draw(g, game, width)
      const points = rules.points(game)
      if (hud.current) hud.current.textContent = `${rules.stage(game)} · ${points}`
      if (!game.over) {
        raf = requestAnimationFrame(frame)
        return
      }
      const best = Math.max(points, readBest(rules.bestKey))
      try { localStorage.setItem(rules.bestKey, String(best)) } catch { /* sem storage, o recorde não fica */ }
      run.current = null
      lostAt.current = now
      setResult({ points, best })
      setPhase('over')
    })
    return () => cancelAnimationFrame(raf)
  }, [phase, rules])

  const press = () => {
    if (phase === 'playing') {
      if (run.current) rules.press(run.current)
      return
    }
    if (phase === 'over' && performance.now() - lostAt.current < RESTART_DELAY) return
    run.current ??= rules.create()
    rules.start?.(run.current)
    setPhase('playing')
  }
  const letGo = () => { if (run.current) rules.release?.(run.current) }

  return (
    <button
      type="button"
      className="gm-game"
      data-game={rules.id}
      data-phase={phase}
      style={{ '--game-h': `${rules.height * SCALE}px` } as CSSProperties}
      title={`${rules.name}: ${rules.help}`}
      onPointerDown={e => {
        if (e.button !== 0) return
        e.currentTarget.focus()
        press()
      }}
      onPointerUp={letGo}
      onPointerLeave={letGo}
      onBlur={() => setPhase('idle')}
      onKeyDown={e => {
        if (e.key === 'Escape' && phase !== 'idle') {
          e.preventDefault()
          e.stopPropagation()
          e.currentTarget.blur()
        } else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'Enter') {
          e.preventDefault()
          if (!e.repeat) press()
        }
      }}
      onKeyUp={e => { if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'Enter') letGo() }}
    >
      <canvas ref={canvas} height={rules.height} aria-hidden="true" />
      <span ref={hud} className="gm-run-hud" aria-hidden="true" />
      {phase === 'idle' && <span className="inline-flex items-center gap-1"><Play size={10} /> {rules.name}</span>}
      {phase === 'over' && (
        <span className="gm-run-over" role="status">
          Game over · {result.points} · Best {result.best} · Space to retry · Esc to choose a game
        </span>
      )}
    </button>
  )
}
