// Regras do Ember Drift, o jogo de voo do rodapé do Gamer (components/skins/GamerRun.tsx).
// Um botão só: cada toque sopra a chama e a lanterna sobe. Ela fica parada em LANTERN_X
// e a caverna vem até ela. Medidas em células de pixel, com y de cima pra baixo.

export const LANTERN_X = 26
export const CAVE_HEIGHT = 56
export const CEILING = 2
export const FLOOR = 53
export const CRYSTAL_W = 12
export const CAVE_COUNT = 3
const POINTS_PER_CAVE = 150
const POINTS_PER_CRYSTAL = 10
const POINTS_PER_MOTH = 5
const GRAVITY = 150
const PUFF = 46 // sobe 7 células
const MAX_FALL = 62
const START_SPEED = 52
const MAX_SPEED = 90
const HALF_W = 3
const HALF_H = 4

export interface Crystal {
  /** Borda esquerda. */
  x: number
  /** Até onde desce o de cima e onde começa o de baixo; sem um deles, é o teto ou o chão. */
  top: number
  bottom: number
  passed: boolean
}
export interface Moth { x: number; y: number }

export interface Drift {
  crystals: Crystal[]
  moths: Moth[]
  distance: number
  points: number
  speed: number
  y: number
  vy: number
  /** Quanto falta andar pra nascer o próximo cristal. */
  next: number
  over: boolean
}

export const newDrift = (): Drift => ({
  crystals: [], moths: [], distance: 0, points: 0, speed: START_SPEED, y: 26, vy: 0, next: 0, over: false,
})

export const cave = (d: Drift) => Math.floor(d.points / POINTS_PER_CAVE) % CAVE_COUNT

export function puff(d: Drift) {
  d.vy = -PUFF
}

function spawn(d: Drift, width: number, random: () => number) {
  const x = width + 4
  const gap = 25 - 3 * (d.speed - START_SPEED) / (MAX_SPEED - START_SPEED)
  const middle = CEILING + 3 + gap / 2 + random() * (FLOOR - CEILING - 6 - gap)
  const shape = random()
  d.crystals.push({
    x,
    top: shape < 0.2 ? CEILING : Math.round(middle - gap / 2),
    bottom: shape > 0.8 ? FLOOR : Math.round(middle + gap / 2),
    passed: false,
  })
  d.next = CRYSTAL_W + d.speed * (1.15 + random() * 0.5)
  // Mariposa: no meio da passagem, ou solta entre este cristal e o próximo.
  if (random() < 0.5) d.moths.push({ x: x + CRYSTAL_W / 2, y: middle })
  else d.moths.push({ x: x + CRYSTAL_W + d.speed * 0.55, y: 14 + random() * 26 })
}

/** Avança o jogo. Passos de no máximo 1/60 s, pra nada atravessar a lanterna. */
export function step(d: Drift, dt: number, width: number, random: () => number = Math.random) {
  if (d.over) return
  const dx = d.speed * dt
  d.speed = Math.min(MAX_SPEED, d.speed + dt * 0.6)
  d.distance += dx
  d.next -= dx
  for (const c of d.crystals) c.x -= dx
  for (const m of d.moths) m.x -= dx
  if (d.next <= 0) spawn(d, width, random)

  d.vy = Math.min(MAX_FALL, d.vy + GRAVITY * dt)
  d.y += d.vy * dt
  // O teto só segura; o chão apaga a chama.
  if (d.y < CEILING + HALF_H) {
    d.y = CEILING + HALF_H
    d.vy = Math.max(0, d.vy)
  }
  if (d.y > FLOOR - HALF_H) d.over = true

  for (const c of d.crystals) {
    // 1 de folga: encostar na ponta do cristal não conta.
    const beside = LANTERN_X + HALF_W > c.x + 1 && LANTERN_X - HALF_W < c.x + CRYSTAL_W - 1
    if (beside && (d.y - HALF_H < c.top - 1 || d.y + HALF_H > c.bottom + 1)) d.over = true
    if (!c.passed && c.x + CRYSTAL_W < LANTERN_X - HALF_W) {
      c.passed = true
      d.points += POINTS_PER_CRYSTAL
    }
  }
  d.crystals = d.crystals.filter(c => c.x > -CRYSTAL_W)
  d.moths = d.moths.filter(m => {
    if (Math.abs(m.x - LANTERN_X) < 7 && Math.abs(m.y - d.y) < 7) {
      d.points += POINTS_PER_MOTH
      return false
    }
    return m.x > -6
  })
}
