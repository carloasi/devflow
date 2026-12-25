// Regras do Pisca Dash, o joguinho do rodapé do Gamer (components/skins/GamerRun.tsx).
// Um botão só: pular, e segurar pula mais alto. Medidas em células de pixel (2 px na
// tela) e tempo em segundos. O corredor fica parado em RUNNER_X e a fase vem até ele.

export const RUNNER_X = 20
export const WORLD_COUNT = 3
const POINTS_PER_WORLD = 200
const POINTS_PER_ITEM = 10
const GRAVITY = 290
const JUMP = 80 // sobe 11 células e fica 0,55 s no ar
const HOP = 34 // velocidade que sobra ao soltar o botão no meio da subida
const START_SPEED = 75
const MAX_SPEED = 150
const BUFFER = 0.12 // pulo pedido um pouco antes de pousar ainda vale

export interface Thing {
  kind: 'foe' | 'pit' | 'item'
  /** Foe e item: o centro. Pit: a borda esquerda. */
  x: number
  /** Item: altura do centro acima do chão. */
  y: number
  /** Pit: largura. */
  w: number
}

export interface Run {
  things: Thing[]
  distance: number
  items: number
  speed: number
  y: number
  vy: number
  buffer: number
  /** Quanto falta andar pra nascer o próximo obstáculo. */
  next: number
  over: boolean
}

export const newRun = (): Run => ({
  things: [], distance: 0, items: 0, speed: START_SPEED, y: 0, vy: 0, buffer: 0, next: 0, over: false,
})

export const score = (run: Run) => Math.floor(run.distance / 20) + run.items * POINTS_PER_ITEM
export const world = (run: Run) => Math.floor(score(run) / POINTS_PER_WORLD) % WORLD_COUNT

const overPit = (run: Run) => run.things.some(t => t.kind === 'pit' && RUNNER_X > t.x + 1 && RUNNER_X < t.x + t.w - 1)
export const grounded = (run: Run) => run.y === 0 && run.vy === 0

export function jump(run: Run) {
  run.buffer = BUFFER
}

export function release(run: Run) {
  run.buffer = 0
  if (run.vy > HOP) run.vy = HOP
}

function spawn(run: Run, width: number, random: () => number) {
  const x = width + 10
  const pit = random() < 0.4
  const w = pit ? Math.round(run.speed * (0.13 + random() * 0.12)) : 0
  run.things.push({ kind: pit ? 'pit' : 'foe', x, y: 0, w })
  const middle = x + w / 2
  // Energia: em arco por cima do obstáculo, ou no chão depois dele.
  if (random() < 0.5) {
    for (const [dx, y] of [[-10, 13], [0, 16], [10, 13]]) run.things.push({ kind: 'item', x: middle + dx, y, w: 0 })
  } else {
    for (const dx of [0, 10, 20]) run.things.push({ kind: 'item', x: middle + w / 2 + run.speed * 0.4 + dx, y: 6, w: 0 })
  }
  // O pulo dura 0,55 s: sempre sobra tempo de pousar e pular de novo.
  run.next = w + run.speed * (0.85 + random() * 0.7)
}

/** Avança o jogo. Passos de no máximo 1/60 s, pra nada atravessar o corredor. */
export function step(run: Run, dt: number, width: number, random: () => number = Math.random) {
  if (run.over) return
  if (run.buffer > 0 && grounded(run)) {
    run.vy = JUMP
    run.buffer = 0
  }
  run.buffer = Math.max(0, run.buffer - dt)

  const dx = run.speed * dt
  run.speed = Math.min(MAX_SPEED, run.speed + dt)
  run.distance += dx
  run.next -= dx
  for (const t of run.things) t.x -= dx
  if (run.next <= 0) spawn(run, width, random)

  run.vy -= GRAVITY * dt
  run.y += run.vy * dt
  if (run.y <= 0 && !overPit(run)) {
    // Caiu de verdade no buraco: bate na parede do outro lado.
    if (run.y < -4) run.over = true
    else run.y = run.vy = 0
  }
  if (run.y < -8) run.over = true

  run.things = run.things.filter(t => {
    if (t.kind === 'item' && Math.abs(t.x - RUNNER_X) < 6 && Math.abs(t.y - (run.y + 6)) < 7) {
      run.items++
      return false
    }
    if (t.kind === 'foe' && Math.abs(t.x - RUNNER_X) < 6 && run.y < 4) run.over = true
    return t.x + t.w > -10
  })
}
