// Luta em pixel do Gamer: lutadores do DevFlow, golpes e desenho, quadro a quadro
// (components/skins/GamerFight.tsx mostra). Os corpos são montados na hora a partir
// de poses, e por isso qualquer lutador enfrenta qualquer outro.

export const W = 150
export const H = 88
export const FRAMES = 30 // quadros por golpe
export const ROUNDS = 6 // entrada, quatro golpes e o K.O.
const GROUND = 83
const HOME = 40
const TAU = Math.PI * 2

type RGB = readonly number[]
type Mat = RGB[]
type Point = number[]
const rgb = (h: string): RGB => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
// Cada material: claro, médio, escuro.
const mat = (...c: string[]): Mat => c.map(rgb)
const M = {
  skin: mat('#ffcfa3', '#e6a273', '#b06f4d'),
  brown: mat('#c98a5c', '#a0653f', '#6f4128'),
  teal: mat('#2fd0c4', '#14908f', '#0b5a63'),
  navy: mat('#4a5c94', '#33426f', '#222c4d'),
  wrap: mat('#ffffff', '#dfe6f2', '#9aa6c2'),
  gold: mat('#ffe27a', '#f2b632', '#b57a17'),
  hair: mat('#7f9be0', '#4c62a6', '#30406f'),
  plum: mat('#c07bff', '#8a3fe0', '#571f9c'),
  sand: mat('#fff0cf', '#e3c08a', '#a8804f'),
  fox: mat('#ffa24d', '#f26d1f', '#b0430f'),
  white: mat('#ffffff', '#f3ece4', '#c9bdb5'),
  ink: mat('#4b4060', '#30283f', '#1f1a2b'),
  iron: mat('#a9b8cc', '#6d7c94', '#434e63'),
  ember: mat('#fff0a0', '#ff9a2e', '#e2431e'),
  moth: mat('#fdf3ff', '#d9c3ee', '#9f84bd'),
  wing: mat('#ffb3e6', '#d56bc4', '#8a3a8f'),
  swamp: mat('#9fe06a', '#55a344', '#2f6b35'),
  coat: mat('#fff07a', '#ffc928', '#c98a10'),
  bird: mat('#b98a63', '#8a5f41', '#5a3b28'),
  breast: mat('#ffb35c', '#f2782a', '#b84a12'),
}
const LINE = rgb('#120d1f')
const CY = rgb('#2de2ff'), VI = rgb('#a24bff'), PK = rgb('#ff2bd6'), YE = rgb('#ffd92d'), WH = rgb('#ffffff')
const OR = rgb('#ff8a2e'), GR = rgb('#7dff8a')

/* ── Pincel ── flip espelha o que é desenhado do ponto de vista do atacante. */
let px: Uint8ClampedArray
let flip = false
let shakeY = 0
const put = (x: number, y: number, c: RGB, a = 1) => {
  if (flip) x = W - 1 - x
  y += shakeY
  if (x < 0 || y < 0 || x >= W || y >= H) return
  const i = (y * W + x) * 4, under = px[i + 3] / 255 * (1 - a), out = a + under
  if (out <= 0) return
  for (let k = 0; k < 3; k++) px[i + k] = (c[k] * a + px[i + k] * under) / out
  px[i + 3] = out * 255
}
const capsule = (a: Point, b: Point, ra: number, rb: number, m: Mat) => {
  const [ax, ay] = a, dx = b[0] - ax, dy = b[1] - ay, len = dx * dx + dy * dy || 1, big = Math.max(ra, rb) + 1
  for (let y = Math.floor(Math.min(ay, b[1]) - big); y <= Math.max(ay, b[1]) + big; y++)
    for (let x = Math.floor(Math.min(ax, b[0]) - big); x <= Math.max(ax, b[0]) + big; x++) {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len))
      const ox = x - ax - dx * t, oy = y - ay - dy * t, r = ra + (rb - ra) * t, d = Math.sqrt(ox * ox + oy * oy)
      if (d > r + 0.9) continue
      const lit = (-0.5 * ox - 0.85 * oy) / r
      put(x, y, d > r ? LINE : m[lit > 0.35 ? 0 : lit < -0.3 ? 2 : 1])
    }
}
const disc = (cx: number, cy: number, r: number, col: RGB, a: number) => {
  r = Math.round(r)
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 1) put(Math.round(cx + x), Math.round(cy + y), col, a)
}

/* ── Rostos ── u pra frente, v pra cima, centro em 0. */
type Face = (u: number, v: number) => RGB | null
const oval = (u: number, v: number, a: number, b: number) => (u / a) ** 2 + (v / b) ** 2 <= 1
const FACES = {
  kaito: (u, v) => {
    if (!oval(u, v, 4.7, 5.2) && !(u > 2 && u < 5.6 && v > 2 && v < 4.4)) return null
    if (v > 1.9 || (u < -0.9 && v > -3) || (u > 2.6 && v > 1)) return M.hair[v > 3.2 ? 0 : u < -2 ? 2 : 1]
    if (u > 1.2 && u < 3.4 && v > -0.7 && v < 0.6) return LINE
    return M.skin[v < -2.8 || u < 0 ? 2 : u > 2.4 ? 0 : 1]
  },
  raposa: (u, v) => {
    const ear = (c: number, w: number) => v > 2.5 && v < 9.5 && Math.abs(u - c + (v - 3) * 0.18) < w * (9.8 - v) / 7
    if (ear(1.6, 2.5)) return v > 7.6 ? M.ink[1] : M.fox[Math.abs(u - 1.2) < 0.8 && v < 7 ? 2 : 0]
    if (ear(-3, 2.2)) return v > 7.6 ? M.ink[1] : M.fox[1]
    if (u > 3 && u < 8.2 && v < 0.4 - (u - 3) * 0.12 && v > -3.4 + (u - 3) * 0.28) return u > 7.2 ? LINE : M.white[v > -1.2 ? 0 : 2]
    if (!oval(u, v, 4.8, 5)) return null
    if (u < -2.4) return M.ink[1]
    if (u > 0.8 && u < 3.8 && v > 0.1 + (u - 1) * 0.25 && v < 1.6 + (u - 1) * 0.25) return M.gold[0]
    if (u > -0.6 && u < 2.2 && v < -0.8 && v > -1.9) return M.plum[1]
    return v > -0.4 ? M.fox[v > 2.6 ? 0 : 1] : M.white[v < -3 ? 2 : 1]
  },
  // A cabeça é uma bigorna, com o chifre pra frente e os olhos em brasa.
  bigorna: (u, v) => {
    if (v > 1.8 && v < 5.6 && u > -6 && u < 9.5 - Math.max(0, u - 4) * 0.1 && v > 1.8 + Math.max(0, u - 4) * 0.5) return M.iron[v > 4.4 ? 0 : 1]
    if (u > 0.6 && u < 3.8 && v > -0.6 && v < 1.1) return M.ember[u > 2.2 ? 0 : 1]
    if (v <= 1.8 && v > -2.2 && u > -3.8 && u < 4.2) return M.iron[u < -1.5 ? 2 : 1]
    if (v <= -2.2 && v > -5.4 && u > -5 && u < 5.4) return M.iron[v < -4 ? 2 : u > 2 ? 0 : 1]
    return null
  },
  luma: (u, v) => {
    const s = 1.2 + (v - 3) * 0.55, comb = Math.abs(u - s) < 0.7 || (Math.round(v) % 2 === 0 && u > s - 2 && u < s + 1.6)
    if (v > 3.6 && v < 10.4 && (comb || Math.abs(u + 2 - (v - 3) * 0.15) < 0.7)) return M.gold[1]
    if (!oval(u, v, 4.8, 4.9)) return null
    if (oval(u - 2.2, v - 0.1, 1.7, 2.3)) return u > 2 && u < 3.2 && v > 0.7 ? WH : M.plum[2]
    return M.moth[v > 2.4 ? 0 : u < -2 || v < -3 ? 2 : 1]
  },
  caima: (u, v) => {
    if (u > 2.5 && u < 10.6 && v < 1.4 - (u - 2.5) * 0.1 && v > -3.2) {
      if (v < -0.5 && v > -1.6) return Math.round(u) % 2 ? WH : LINE
      return u > 9 && v > -0.2 ? M.swamp[2] : M.swamp[v > 0.2 ? 0 : v < -1.6 ? 2 : 1]
    }
    if (oval(u - 1.4, v - 3.6, 2, 2)) return u > 1 && u < 2.6 && v > 2.8 && v < 4.6 ? LINE : M.swamp[0]
    if (!oval(u, v, 5.4, 5.4)) return null
    return u < 0.2 || v > 3 ? M.coat[u < -3.4 ? 2 : v > 2 ? 0 : 1] : M.swamp[v < -2 ? 2 : 1]
  },
  sabia: (u, v) => {
    if (u > 3.6 && u < 9 && Math.abs(v + 0.3) < 1.9 - (u - 3.6) * 0.32) return M.gold[v > -0.3 ? 0 : 2]
    if (v > 3 && v < 8.4 && Math.abs(u + 1 + (v - 3) * 0.6) < (8.8 - v) / 2.6) return M.bird[0]
    if (!oval(u, v, 4.9, 4.9)) return null
    if (oval(u - 1.9, v - 0.9, 1.3, 1.3)) return u > 2 && v > 1 ? WH : LINE
    return v < -1.6 ? M.breast[v < -3.4 ? 2 : 0] : M.bird[v > 2 ? 0 : u < -2.4 ? 2 : 1]
  },
} satisfies Record<string, Face>
const head = ([cx, cy]: Point, face: Face, rot: number, s: number) => {
  const c = Math.cos(rot), n = Math.sin(rot), R = 11, hits: [number, number, RGB][] = []
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
    const fx = x * s, up = -y, col = face(fx * c + up * n, -fx * n + up * c)
    if (col) hits.push([Math.round(cx) + x, Math.round(cy) + y, col])
  }
  for (const [x, y] of hits) { put(x + 1, y, LINE); put(x - 1, y, LINE); put(x, y + 1, LINE); put(x, y - 1, LINE) }
  for (const [x, y, col] of hits) put(x, y, col)
}

/* ── Lutadores ── */
interface Look {
  label: string
  bar: RGB[]
  arm: Mat; fore: Mat; hand: Mat; thigh: Mat; shin: Mat; foot: Mat; belly: Mat; torso: Mat; belt: Mat
  pad?: Mat // ombreira
  skirt?: Mat
  wings?: Mat
  /** Grossura de [braços, pernas, tronco]. */
  bulk: number[]
  baggy?: boolean
  /** Trança ou cauda: elos, comprimento do elo, onde prende, grossura e cores (corpo e ponta). */
  rope?: { n: number; seg: number; from: 'hd' | 'hip'; size: (t: number) => number; body: Mat; tip: Mat }
}
export type FighterId = keyof typeof FACES
export const FIGHTERS: Record<FighterId, Look> = {
  kaito: {
    label: 'KAITO', bar: [rgb('#6ff5ff'), rgb('#2d8bff')], bulk: [1, 1, 1],
    arm: M.skin, fore: M.wrap, hand: M.skin, thigh: M.navy, shin: M.navy, foot: M.wrap, belly: M.teal, torso: M.teal, belt: M.gold, pad: M.teal, skirt: M.teal,
    rope: { n: 7, seg: 3, from: 'hd', size: t => 1.9 - t * 0.8, body: M.hair, tip: M.gold },
  },
  raposa: {
    label: 'RAPOSA', bar: [rgb('#ffb067'), rgb('#ff2b8a')], bulk: [1, 1, 1], baggy: true,
    arm: M.brown, fore: M.brown, hand: M.ink, thigh: M.sand, shin: M.sand, foot: M.plum, belly: M.brown, torso: M.plum, belt: M.gold,
    rope: { n: 6, seg: 3.4, from: 'hip', size: t => 1.4 + Math.sin(t * 2.6) * 2.4, body: M.fox, tip: M.white },
  },
  bigorna: {
    label: 'BIGORNA', bar: [rgb('#ffd27a'), rgb('#ff5a2e')], bulk: [1.45, 1.25, 1.4],
    arm: M.iron, fore: M.iron, hand: M.ember, thigh: M.ink, shin: M.iron, foot: M.iron, belly: M.ember, torso: M.iron, belt: M.brown, pad: M.iron,
  },
  luma: {
    label: 'LUMA', bar: [rgb('#ffd6f6'), rgb('#b05cff')], bulk: [0.85, 0.85, 0.85],
    arm: M.moth, fore: M.plum, hand: M.moth, thigh: M.plum, shin: M.moth, foot: M.gold, belly: M.plum, torso: M.moth, belt: M.gold, skirt: M.wing, wings: M.wing,
  },
  caima: {
    label: 'CAIMA', bar: [rgb('#d8ff7a'), rgb('#2fae5a')], bulk: [1.15, 1.15, 1.25],
    arm: M.coat, fore: M.coat, hand: M.swamp, thigh: M.navy, shin: M.swamp, foot: M.swamp, belly: M.coat, torso: M.coat, belt: M.ink,
    rope: { n: 7, seg: 3.6, from: 'hip', size: t => 3.6 - t * 2.6, body: M.swamp, tip: M.swamp },
  },
  sabia: {
    label: 'SABIA', bar: [rgb('#fff3c4'), rgb('#ff9a2e')], bulk: [0.95, 0.95, 1], baggy: true,
    arm: M.bird, fore: M.bird, hand: M.gold, thigh: M.white, shin: M.white, foot: M.gold, belly: M.breast, torso: M.breast, belt: M.teal, pad: M.bird,
    rope: { n: 4, seg: 4, from: 'hip', size: t => 1.6 + t * 1.4, body: M.bird, tip: M.brown },
  },
}
const IDS = Object.keys(FIGHTERS) as FighterId[]

/* ── Poses ── x pra frente, y pra cima, chão em 0. F = da frente, B = de trás. */
const JOINTS = ['hip', 'chest', 'hd', 'hF', 'hB', 'fF', 'fB'] as const
type Pose = Record<(typeof JOINTS)[number], Point>
const pose = (...p: Point[]) => Object.fromEntries(JOINTS.map((j, i) => [j, p[i]])) as Pose
const P = {
  idle: pose([0, 17], [2, 29], [4, 37], [12, 29], [8, 25], [8, 1], [-7, 1]),
  walk: pose([1, 18], [3, 30], [5, 38], [12, 28], [6, 25], [1, 1], [-1, 3]),
  run: pose([2, 17], [7, 28], [11, 35], [13, 24], [-5, 24], [11, 4], [-10, 6]),
  crouch: pose([-1, 9], [4, 20], [7, 27], [11, 17], [5, 14], [8, 1], [-7, 1]),
  charge: pose([-2, 14], [-1, 26], [2, 33], [-6, 20], [-9, 17], [9, 1], [-10, 1]),
  thrust: pose([4, 13], [8, 25], [11, 32], [23, 27], [22, 23], [14, 1], [-11, 1]),
  guard: pose([-2, 15], [-1, 27], [0, 34], [8, 36], [7, 30], [7, 1], [-9, 1]),
  punch: pose([3, 15], [6, 28], [7, 36], [21, 31], [4, 25], [10, 1], [-9, 1]),
  cross: pose([4, 15], [7, 28], [9, 35], [7, 30], [22, 30], [10, 1], [-9, 1]),
  kick: pose([1, 18], [-5, 29], [-6, 37], [3, 28], [-12, 26], [20, 26], [-1, 1]),
  sweep: pose([-3, 8], [-4, 20], [-1, 27], [6, 20], [-12, 5], [16, 2], [-6, 1]),
  hit: pose([-2, 16], [-7, 27], [-11, 34], [2, 24], [-6, 18], [6, 1], [-8, 1]),
  air: pose([0, 17], [3, 28], [6, 35], [11, 26], [-6, 31], [7, 8], [-3, 5]),
  hook: pose([2, 20], [4, 32], [3, 40], [9, 46], [-3, 25], [7, 11], [-3, 2]),
  flat: pose([0, 17], [0, 29], [0, 37], [8, 22], [-7, 24], [3, 0], [-2, 1]),
  slam: pose([1, 15], [3, 27], [3, 35], [9, 43], [5, 44], [9, 1], [-8, 1]),
  split: pose([0, 17], [0, 29], [0, 36], [5, 45], [-5, 45], [15, 11], [-15, 13]), // bananeira, com rot 0,5
  chant: pose([1, 17], [2, 29], [6, 37], [-7, 33], [-9, 28], [8, 1], [-8, 1]),
  win: pose([0, 18], [0, 30], [1, 38], [7, 45], [-7, 21], [5, 1], [-5, 1]),
}
interface Extra { x?: number; y?: number; rot?: number; turn?: number }
type Key = [number, keyof typeof P, Extra?]
interface Stance { p: Pose; x: number; y: number; rot: number; turn: number }
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const stanceAt = (keys: Key[], f: number): Stance => {
  let i = keys.length - 1
  while (i > 0 && keys[i][0] > f) i--
  const full = (k: number) => Object.assign({ x: HOME, y: 0, rot: 0, turn: 0 }, ...keys.slice(0, k + 1).map(key => key[2])) as Required<Extra>
  const a = keys[i], b = keys[i + 1] ?? a, from = full(i), to = keys[i + 1] ? full(i + 1) : from
  const raw = b === a ? 0 : (f - a[0]) / (b[0] - a[0]), t = raw * raw * (3 - 2 * raw)
  const p = Object.fromEntries(JOINTS.map(j => [j, P[a[1]][j].map((v, k) => mix(v, P[b[1]][j][k], t))])) as Pose
  if (a[1] === b[1] && ['idle', 'win', 'guard'].includes(a[1])) {
    const breath = Math.sin(f / FRAMES * TAU * 3) * 0.9
    ;(['hip', 'chest', 'hd', 'hF', 'hB'] as const).forEach((j, k) => { p[j][1] += breath * (k ? 1 : 0.6) })
  }
  return { p, x: mix(from.x, to.x, raw), y: mix(from.y, to.y, raw), rot: mix(from.rot, to.rot, raw), turn: mix(from.turn, to.turn, raw) }
}

// Trança e cauda: corda simples presa num ponto, que arrasta atrás do movimento.
interface Link { x: number; y: number; px: number; py: number }
const swing = (r: Link[], n: number, seg: number, [ax, ay]: Point, pull: number) => {
  while (r.length < n) r.push({ x: ax + pull * r.length * seg * 0.6, y: ay + r.length * seg * 0.7, px: ax, py: ay })
  r.forEach((p, i) => {
    if (!i) { p.x = ax; p.y = ay; return }
    const vx = (p.x - p.px) * 0.72, vy = (p.y - p.py) * 0.72
    p.px = p.x; p.py = p.y; p.x += vx + pull * 0.5; p.y += vy + 1.1
  })
  for (let k = 0; k < 6; k++) for (let i = 1; i < n; i++) {
    const a = r[i - 1], b = r[i], d = Math.hypot(b.x - a.x, b.y - a.y) || 0.01, q = (d - seg) / d
    b.x -= (b.x - a.x) * q; b.y -= (b.y - a.y) * q
    if (b.y > GROUND - 2) b.y = GROUND - 2
  }
}
const ik = (a: Point, b: Point, l: number, side: number): Point[] => {
  const dx = b[0] - a[0], dy = b[1] - a[1], far = Math.hypot(dx, dy) || 0.01, d = Math.min(far, l * 2 - 0.05), k = d / far
  const h = Math.sqrt(l * l - d * d / 4) * side, ux = dx * k / d, uy = dy * k / d
  return [[a[0] + ux * d / 2 - uy * h, a[1] + uy * d / 2 + ux * h], [a[0] + ux * d, a[1] + uy * d]]
}
const drawFighter = (id: FighterId, st: Stance, side: number, links: Link[], beat: number) => {
  const { p } = st, look = FIGHTERS[id], [ba, bl, bt] = look.bulk
  const c = Math.cos(st.rot * TAU), n = Math.sin(st.rot * TAU)
  let s = Math.cos(st.turn * TAU)
  if (Math.abs(s) < 0.3) s = s < 0 ? -0.3 : 0.3
  const place = ([x, y]: Point): Point => {
    const dx = x - p.hip[0], dy = y - p.hip[1]
    const lx = st.x + p.hip[0] + (dx * c - dy * n) * s, ly = st.y + p.hip[1] + dx * n + dy * c
    return [side > 0 ? lx : W - 1 - lx, GROUND - 1 - ly]
  }
  const face = side * Math.sign(s), up = [p.chest[0] - p.hip[0], p.chest[1] - p.hip[1]], ul = Math.hypot(up[0], up[1]) || 1
  const shoulder = [p.chest[0] - up[0] / ul, p.chest[1] - up[1] / ul]
  const arm = (hand: Point, front: boolean) => {
    const [el, end] = ik(shoulder, hand, 8.2, -1)
    capsule(place(shoulder), place(el), 2.4 * ba, 2 * ba, look.arm)
    capsule(place(el), place(end), 2 * ba, 1.8 * ba, look.fore)
    capsule(place(end), place(end), 2.1 * ba, 2.1 * ba, look.hand)
    if (front && look.pad) capsule(place(shoulder), place(shoulder), 2.8 * ba, 2.8 * ba, look.pad)
  }
  const leg = (foot: Point) => {
    const [kn, end] = ik(p.hip, foot, 9.6, 1), a = end[0] - kn[0], b = end[1] - kn[1], l = Math.hypot(a, b) || 1
    const toe = end[1] < 3 && Math.abs(st.rot % 1) < 0.05 ? [end[0] + 3.2, end[1]] : [end[0] - b / l * 3.2, end[1] + a / l * 3.2]
    const wide = look.baggy ? 1.1 : 0
    capsule(place(p.hip), place(kn), 3 * bl + wide * 0.5, 2.5 * bl + wide, look.thigh)
    capsule(place(kn), place([mix(kn[0], end[0], 0.8), mix(kn[1], end[1], 0.8)]), 2.4 * bl + wide, 1.9 * bl + wide * 1.7, look.shin)
    capsule(place(end), place(toe), 1.8 * bl, 1.5 * bl, look.foot)
  }
  if (look.wings) {
    const flap = Math.sin(beat * (st.y > 2 ? 2.4 : 0.7)) * 5
    for (const [x, y, r] of [[-9, 15 - flap * 0.6, 4.6], [-13, 38 + flap, 7]] as const) {
      const tip = [p.hip[0] + x, p.hip[1] - 17 + y]
      capsule(place(shoulder), place(tip), 1.4, r, look.wings)
      const [ex, ey] = place(tip)
      disc(ex, ey, r * 0.4, M.gold[0], 1)
    }
  }
  if (look.rope) {
    const { n: count, seg, from, size, body, tip } = look.rope
    swing(links, count, seg, place(from === 'hd' ? [p.hd[0] - 4, p.hd[1] + 1.5] : [p.hip[0] - 3, p.hip[1] + 1]), -face)
    arm(p.hB, false); leg(p.fB)
    for (let i = 1; i < count; i++) {
      const last = i === count - 1
      capsule([links[i - 1].x, links[i - 1].y], [links[i].x, links[i].y], size((i - 1) / (count - 1)), last ? size(1) * 0.8 : size(i / (count - 1)), last ? tip : body)
    }
  } else { arm(p.hB, false); leg(p.fB) }
  const mid = [mix(p.hip[0], p.chest[0], 0.45), mix(p.hip[1], p.chest[1], 0.45)]
  leg(p.fF)
  if (look.skirt) capsule(place(p.hip), place([mix(p.hip[0], p.fF[0], 0.3) - 0.5, p.hip[1] - 7]), 3.4 * bt, 2.8 * bt, look.skirt)
  capsule(place(p.hip), place(mid), 3.3 * bt, 3.4 * bt, look.belly)
  capsule(place(mid), place(shoulder), 3.6 * bt, 4.3 * bt, look.torso)
  capsule(place([p.hip[0] - 1.6, p.hip[1] + 1.5]), place([p.hip[0] + 1.8, p.hip[1] + 1.5]), 1.5 * bt, 1.5 * bt, look.belt)
  head(place(p.hd), FACES[id], st.rot * TAU, face)
  arm(p.hF, true)
}

/* ── Efeitos ── */
const burst = (x: number, y: number, k: number, big = 1) => {
  if (k < 0 || k > 4) return
  if (k < 1.2) disc(x, y, (3 + k * 1.2) * big, WH, 0.9)
  else if (k < 3.2) for (let r = 0; r < 2; r++) arc(x, y, (3 + k * 2) * big - r, 0, 1, r ? WH : YE, 1 - k * 0.2, 1)
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU + 0.3, d = (4 + k * 3.2) * big * (i % 2 ? 1 : 0.7)
    for (let l = 0; l < 3 - k * 0.5; l++) put(Math.round(x + Math.cos(a) * (d + l)), Math.round(y + Math.sin(a) * (d + l)), [YE, PK, CY][i % 3])
  }
}
const dust = (x: number, k: number) => {
  if (k >= 0 && k < 5) for (const d of [-1, 1]) disc(x + d * (3 + k * 2.2), GROUND - 2 - k * 0.6, Math.max(1, 2 - (k >> 1)), M.wrap[1], 0.5 - k * 0.09)
}
const orb = (x: number, y: number, r: number, f: number, halo = VI, core = CY) => {
  for (let i = 1; i < 6; i++) disc(x - i * r * 0.6, y + Math.sin(f * 2 + i) * 1.4, Math.max(1, r - i), i % 2 ? core : halo, 0.34 - i * 0.04)
  disc(x, y, r + 3, halo, 0.22); disc(x, y, r + 1, core, 0.5); disc(x, y, r - 1, core, 1); disc(x, y, Math.max(1, r - 3), WH, 1)
}
/** Arco aberto pra trás: a0 e a1 em voltas, 0 é pra frente. */
const arc = (x: number, y: number, r: number, a0: number, a1: number, col: RGB, a = 1, thick = 2) => {
  for (let t = 0; t <= 1; t += 0.7 / Math.max(4, r * TAU * Math.abs(a1 - a0)))
    for (let k = 0; k < thick * Math.sin(t * Math.PI) + 0.5; k++) put(Math.round(x + Math.cos((a0 + (a1 - a0) * t) * TAU) * (r - k)), Math.round(y - Math.sin((a0 + (a1 - a0) * t) * TAU) * (r - k)), col, a)
}
const FONT: Record<string, number[]> = {
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [7, 4, 4, 4, 7], F: [7, 4, 6, 4, 4], G: [7, 4, 5, 5, 7], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7],
  K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7], M: [5, 7, 7, 5, 5], N: [6, 5, 5, 5, 5], O: [7, 5, 5, 5, 7], P: [7, 5, 7, 4, 4], R: [6, 5, 6, 5, 5],
  S: [7, 4, 7, 1, 7], T: [7, 2, 2, 2, 2], U: [5, 5, 5, 5, 7], 3: [7, 1, 3, 1, 7], '.': [0, 0, 0, 0, 2], ' ': [0, 0, 0, 0, 0],
}
const textWidth = (str: string, k: number) => (str.length * 4 - 1) * k
const text = (str: string, x: number, y: number, k: number, col: RGB, edge: RGB) => {
  const was = flip
  if (flip) { flip = false; x = W - x - textWidth(str, k) } // a letra não espelha, só o lugar
  const cells: Point[] = []
  ;[...str].forEach((ch, i) => FONT[ch].forEach((row, r) => {
    for (let b = 0; b < 3; b++) if (row & (4 >> b)) for (let q = 0; q < k * k; q++) cells.push([x + (i * 4 + b) * k + q % k, y + r * k + (q / k | 0)])
  }))
  for (const [a, b] of cells) for (let q = 0; q < 9; q++) put(a + q % 3 - 1, b + (q / 3 | 0) - 1, edge)
  for (const [a, b] of cells) put(a, b, col)
  flip = was
}

/* ── Golpes ── a = quem ataca, d = quem defende (cada um conta x do próprio lado),
   fx = por cima, com o atacante à esquerda. */
interface Move {
  hit: number // quadro em que a vida cai
  damage: [number, number] // [quem ataca, quem defende]
  a: Key[]
  d: Key[]
  fx: (f: number) => void
  shake?: number
  /** Golpe especial: serve de K.O.; neste quadro quem ataca já pode comemorar. */
  done?: number
}
const THEM = W - 1 - HOME // onde está quem defende, visto de quem ataca
const fall = (from: number, x: number, y: number): Key[] => [[from, 'hit'], [from + 4, 'flat', { x: x - 8, y, rot: 0.14 }], [from + 8, 'flat', { x: x - 11, y: -12, rot: 0.25 }]]
const rise = (from: number): Key[] => [[from, 'flat', { rot: 0.25, y: -12 }], [from + 4, 'crouch', { rot: 0, y: 0 }], [from + 7, 'idle', { x: HOME }], [FRAMES, 'idle']]
const back = (from: number, turn = 0): Key[] => [[from, 'walk', { x: 68 }], [from + 3, 'walk', { x: 52 }], [from + 6, 'idle', { x: HOME }], [FRAMES, 'idle', { turn }]]
const special = (hit: number, done: number, a: Key[], fx: Move['fx'], more: { y?: number; d?: Key[]; shake?: number } = {}): Move => ({
  hit, done, a, damage: [0, 0.3], shake: more.shake,
  d: [[0, 'idle'], [hit - 1, 'idle'], ...(more.d ?? []), ...fall(hit, HOME, more.y ?? 10), ...rise(Math.max(hit + 8, 22))],
  fx: f => { fx(f); burst(THEM - 4, GROUND - 26, f - hit, 1.3); dust(THEM + 11, f - hit - 8) },
})

const COMMON: Record<string, Move> = {
  combo: {
    hit: 7, damage: [0, 0.2],
    a: [[0, 'idle'], [3, 'walk', { x: 52 }], [5, 'idle', { x: 60 }], [7, 'punch'], [9, 'cross'], [11, 'idle'], [13, 'kick'], [16, 'kick'], [19, 'idle'], [22, 'walk', { x: 50 }], [26, 'idle', { x: HOME }], [FRAMES, 'idle']],
    d: [[0, 'idle'], [3, 'walk', { x: 50 }], [5, 'idle', { x: 63 }], [7, 'hit'], [8, 'idle'], [9, 'hit'], [11, 'idle'], [13, 'hit'], [17, 'hit', { x: 48 }], [21, 'crouch', { x: 44 }], [25, 'idle', { x: HOME }], [FRAMES, 'idle']],
    fx: f => {
      for (const [k, x, y] of [[7, 80, 31], [9, 81, 30], [13, 80, 27]]) burst(x, GROUND - y, f - k, 0.8)
      if (f >= 13 && f < 21) text('3 HITS', 12, 22, 1, YE, LINE)
    },
  },
  sweep: {
    hit: 8, damage: [0, 0.15],
    a: [[0, 'idle'], [3, 'walk', { x: 58 }], [6, 'crouch', { x: 80 }], [8, 'sweep', { x: 86 }], [11, 'sweep'], [14, 'crouch'], [17, 'idle'], ...back(20)],
    d: [[0, 'idle'], [8, 'idle'], [10, 'flat', { x: 38, y: 4, rot: 0.1 }], [13, 'flat', { x: 33, y: -12, rot: 0.25 }], ...rise(20)],
    fx: f => { burst(102, GROUND - 5, f - 8, 0.8); dust(115, f - 13); if (f >= 7 && f < 11) for (let i = 0; i < 16; i++) put(103 - i, GROUND - 3 - (i >> 3), PK, 0.7 - i * 0.03) },
  },
  hook: {
    hit: 8, damage: [0, 0.25],
    a: [[0, 'idle'], [3, 'walk', { x: 60 }], [6, 'crouch', { x: 86 }], [8, 'hook', { y: 3 }], [11, 'hook', { y: 14 }], [14, 'air', { y: 6 }], [16, 'crouch', { y: 0 }], ...back(19)],
    d: [[0, 'idle'], [7, 'guard'], [8, 'hit'], [12, 'flat', { x: 32, y: 14, rot: 0.12 }], [17, 'flat', { x: 29, y: -12, rot: 0.25 }], ...rise(21)],
    fx: f => { burst(99, GROUND - 36, f - 8, 1.2); dust(84, f - 16); dust(122, f - 17) },
  },
  kicks: {
    hit: 10, damage: [0, 0.2],
    a: [[0, 'idle'], [4, 'run', { x: 58 }], [7, 'crouch', { x: 72 }], [10, 'kick', { x: 84, y: 10 }], [13, 'air', { y: 14 }], [15, 'kick', { x: 88, y: 8 }], [18, 'crouch', { y: 0 }], ...back(21)],
    d: [[0, 'idle'], [7, 'guard'], [10, 'hit'], [13, 'guard', { x: 36 }], [15, 'hit'], [20, 'hit', { x: 30 }], [25, 'idle', { x: HOME }], [FRAMES, 'idle']],
    fx: f => { burst(103, GROUND - 34, f - 10, 0.9); burst(107, GROUND - 32, f - 15, 1); dust(86, f - 18) },
  },
  // Quem defende aguenta e devolve.
  counter: {
    hit: 14, damage: [0.25, 0.05],
    a: [[0, 'idle'], [3, 'walk', { x: 58 }], [5, 'idle', { x: 74 }], [7, 'punch'], [9, 'cross'], [11, 'punch'], [14, 'hit'], [18, 'hit', { x: 48 }], [22, 'walk', { x: 44 }], [26, 'idle', { x: HOME }], [FRAMES, 'idle']],
    d: [[0, 'idle'], [5, 'guard'], [10, 'guard'], [12, 'charge'], [14, 'thrust', { x: 50 }], [18, 'thrust'], [24, 'idle', { x: HOME }], [FRAMES, 'idle']],
    fx: f => { for (const k of [7, 9, 11]) burst(97, GROUND - 32, (f - k) * 2, 0.6); burst(75, GROUND - 25, f - 14, 1.3) },
  },
  // Agarra, ergue e joga pro outro lado do próprio canto.
  toss: {
    hit: 16, damage: [0, 0.25], shake: 16,
    a: [[0, 'idle'], [4, 'run', { x: 66 }], [7, 'thrust', { x: 80 }], [9, 'crouch'], [12, 'slam'], [14, 'slam'], [16, 'thrust'], [19, 'idle'], ...back(21)],
    d: [[0, 'idle'], [7, 'hit'], [9, 'hit', { x: 46 }], [12, 'flat', { x: 66, y: 34, rot: 0.25 }], [14, 'flat', { x: 58, y: 34 }], [16, 'flat', { x: 30, y: -12, rot: 0.25 }], [18, 'flat', { x: 29, y: -7 }], ...rise(22)],
    fx: f => { burst(119, GROUND - 6, f - 16, 1.2); dust(119, f - 17) },
  },
  clash: {
    hit: 8, damage: [0.08, 0.08],
    a: [[0, 'idle'], [4, 'run', { x: 48 }], [6, 'charge', { x: 56 }], [8, 'punch'], [11, 'cross'], [14, 'kick'], [17, 'hit', { x: 50 }], [21, 'crouch', { x: 34 }], [26, 'idle', { x: HOME }], [FRAMES, 'idle']],
    d: [[0, 'idle'], [4, 'run', { x: 48 }], [6, 'charge', { x: 56 }], [8, 'punch'], [11, 'cross'], [14, 'kick'], [17, 'hit', { x: 50 }], [21, 'crouch', { x: 34 }], [26, 'idle', { x: HOME }], [FRAMES, 'idle']],
    fx: f => { [8, 11, 14].forEach((k, i) => burst(75, GROUND - 31 + i * 2, f - k, 0.8 + i * 0.25)); if (f >= 14 && f < 18) arc(75, GROUND - 28, (f - 13) * 8, 0, 1, WH, 0.7 - (f - 14) * 0.15, 1); dust(34, f - 20); dust(115, f - 20) },
  },
  // Salto mortal pra trás: ninguém se machuca.
  dodge: {
    hit: 8, damage: [0, 0],
    a: [[0, 'idle'], [4, 'run', { x: 62 }], [8, 'thrust', { x: 78 }], [13, 'thrust'], [17, 'idle'], ...back(20)],
    d: [[0, 'idle'], [6, 'crouch'], [9, 'air', { x: 36, y: 20, rot: 0.35 }], [12, 'air', { x: 30, y: 20, rot: 0.7 }], [15, 'crouch', { x: 26, y: 0, rot: 1 }], [20, 'idle'], [26, 'idle', { x: HOME }], [FRAMES, 'idle']],
    fx: f => { dust(THEM, f - 7); dust(123, f - 15); if (f >= 8 && f < 11) for (let i = 0; i < 18; i++) put(99 - i, GROUND - 25 + i % 3 * 2, WH, 0.6 - i * 0.03) },
  },
}

const SPECIALS: Record<FighterId, Record<string, Move>> = {
  kaito: {
    // Traça um anel de vento no ar e chuta.
    ring: special(13, 19, [[0, 'idle'], [3, 'guard'], [5, 'hook'], [8, 'win'], [10, 'kick'], [14, 'kick'], [19, 'idle'], [FRAMES, 'idle']], f => {
      const x = f < 10 ? HOME + 17 : HOME + 26 + (f - 10) * 14, y = f < 10 ? GROUND - 40 + Math.max(0, f - 7) * 5 : GROUND - 27
      if (f >= 3 && f < 13) for (let q = 0; q < 3; q++) arc(x, y, Math.min(8, f - 1) - q * 2, f * 0.23 + q / 3, f * 0.23 + q / 3 + Math.min(0.8, (f - 2) * 0.16), [CY, M.gold[0], WH][q], 1, 2)
    }),
    // Três lâminas de vento, uma por golpe.
    gale: special(15, 19, [[0, 'idle'], [3, 'guard'], [5, 'punch'], [7, 'guard'], [8, 'cross'], [10, 'guard'], [11, 'kick'], [15, 'kick'], [19, 'idle'], [FRAMES, 'idle']], f => {
      [5, 8, 11].forEach((k, i) => {
        const t = f - k
        if (t >= 0 && t < 4) for (let q = 0; q < 3; q++) arc(HOME + 20 + t * 13 - q * 4, GROUND - 29 + i * 2, 9 + i, -0.17, 0.17, [WH, CY, M.teal[1]][q], 1 - q * 0.3)
        burst(THEM - 6, GROUND - 31 + i * 3, f - k - 4, 0.6)
      })
    }, { d: [[9, 'hit'], [11, 'guard'], [12, 'hit']] }),
  },
  raposa: {
    // Chamas que giram em volta dela e partem juntas.
    foxfire: special(14, 20, [[0, 'idle'], [3, 'crouch'], [6, 'slam', { y: 4 }], [10, 'slam', { y: 6, turn: 1 }], [11, 'thrust', { y: 0 }], [16, 'thrust'], [20, 'idle'], [FRAMES, 'idle', { turn: 1 }]], f => {
      for (let i = 0; i < 3; i++) {
        if (f >= 3 && f < 11) { const a = f * 0.75 + i / 3 * TAU; orb(HOME + 3 + Math.cos(a) * 16, GROUND - 25 + Math.sin(a) * 9, 2, f, PK, OR) }
        if (f >= 11 && f < 14) orb(HOME + 26 + (f - 11) * 14 - i * 5, GROUND - 25 + (i - 1) * 8 * (1 - (f - 11) / 4), 3, f, PK, OR)
      }
    }),
    pounce: special(12, 18, [[0, 'idle'], [4, 'crouch', { x: 46 }], [8, 'air', { x: 66, y: 28 }], [11, 'slam', { x: 80, y: 16 }], [12, 'thrust', { x: 82, y: 6 }], [15, 'crouch', { y: 0 }], [18, 'idle'], ...back(20)], f => {
      if (f >= 11 && f < 15) for (let i = 0; i < 3; i++) for (let k = 0; k < 16; k++) put(94 + i * 5 + (k >> 1), GROUND - 42 + k + i * 2, [OR, YE, PK][i], 0.95 - (f - 11) * 0.2)
      dust(82, f - 15)
    }),
  },
  bigorna: {
    // Cai com os dois punhos e o chão se levanta até o outro.
    quake: special(15, 20, [[0, 'idle'], [4, 'crouch'], [9, 'slam', { x: 50, y: 24 }], [11, 'sweep', { y: 0 }], [16, 'crouch'], [20, 'idle', { x: HOME }], [FRAMES, 'idle']], f => {
      dust(56, f - 11)
      for (let i = 0; i < 9; i++) {
        const t = f - 11 - i * 0.5
        if (t < 0 || t > 4) continue
        const x = 64 + i * 6, h = Math.round(Math.sin(t / 4 * Math.PI) * (8 + i))
        for (let y = 0; y < h; y++) for (let q = 0; q < 4; q++) put(x + q, GROUND - 1 - y, y > h - 3 ? YE : q ? OR : M.ember[2], 0.95)
      }
    }, { shake: 11, y: 18 }),
    // Abre a fornalha do peito.
    furnace: special(12, 20, [[0, 'idle'], [4, 'walk', { x: 52 }], [7, 'charge', { x: 58 }], [10, 'chant'], [17, 'chant'], [20, 'idle'], [24, 'walk', { x: 48 }], [28, 'idle', { x: HOME }], [FRAMES, 'idle']], f => {
      if (f >= 6 && f < 10) disc(59, GROUND - 25, f - 5, M.ember[0], 0.7)
      if (f >= 9 && f < 18) for (let i = 0; i < 12; i++) {
        const t = i / 12
        if (t * 12 > (f - 8) * 4) break
        disc(66 + t * 42, GROUND - 25 + Math.sin(i * 1.9 + f * 2) * (1 + t * 7), 2 + t * 4, [M.ember[0], YE, OR, M.ember[2]][(i + f) % 4], 0.8 - t * 0.3)
      }
    }),
  },
  luma: {
    // Sobe batendo as asas e derruba um pó brilhante.
    stardust: special(15, 23, [[0, 'idle'], [3, 'crouch'], [7, 'air', { x: 58, y: 20 }], [10, 'chant', { x: 74, y: 26 }], [17, 'chant', { x: 78, y: 26 }], [21, 'air', { x: 56, y: 14 }], [24, 'crouch', { x: HOME, y: 0 }], [27, 'idle'], [FRAMES, 'idle']], f => {
      if (f >= 9 && f < 21) for (let i = 0; i < 26; i++) {
        const y = 14 + (i * 13 + f * 7) % 66, x = 90 + (i * 17) % 36 + Math.round(Math.sin(f + i) * 1.5), c = [YE, WH, PK, CY][i % 4]
        put(x, y, c)
        if (i % 3 === 0) { put(x + 1, y, c, 0.6); put(x - 1, y, c, 0.6); put(x, y + 1, c, 0.6); put(x, y - 1, c, 0.6) }
      }
    }),
    comet: special(13, 18, [[0, 'idle'], [3, 'crouch'], [7, 'air', { x: 52, y: 32 }], [10, 'air', { x: 56, y: 34 }], [13, 'kick', { x: 86, y: 10 }], [16, 'crouch', { y: 0 }], [18, 'idle'], ...back(20)], f => {
      if (f >= 12 && f < 15) for (let i = 1; i < 12; i++) disc(94 - i * 3.4, GROUND - 36 - i * 2.6, 3 - i * 0.2, i % 2 ? PK : YE, 0.7 - i * 0.05)
      if (f >= 8 && f < 10) arc(56, 24, 14 - (f - 8) * 5, 0, 1, YE, 0.8, 1)
    }),
  },
  caima: {
    // Bote de cabeça, girando dentro da água.
    whirl: special(11, 17, [[0, 'idle'], [4, 'crouch', { x: 36 }], [7, 'flat', { x: 50, y: 0, rot: -0.22 }], [11, 'flat', { x: 76, y: 2 }], [14, 'crouch', { x: 80, y: 0, rot: 0 }], [17, 'idle'], ...back(20)], f => {
      if (f < 6 || f >= 14) return
      const x = 50 + (Math.min(f, 11) - 7) * 6.5
      for (let i = 0; i < 5; i++) {
        const px0 = x - 12 + i * 8, a = f * 0.35 + i * 0.12
        arc(px0, GROUND - 18, 12 - i, a, a + 0.42, [CY, WH, GR][i % 3], 0.9, 2)
      }
    }),
    tail: special(11, 17, [[0, 'idle'], [4, 'run', { x: 60 }], [7, 'crouch', { x: 78 }], [9, 'crouch', { x: 82, turn: 0.4 }], [11, 'sweep', { x: 84, turn: 0.6 }], [14, 'crouch', { turn: 1 }], [17, 'idle'], ...back(20, 1)], f => {
      if (f >= 9 && f < 14) for (let q = 0; q < 3; q++) arc(86, GROUND - 14, 22 - q * 3, -0.12 - (f - 9) * 0.03, 0.2 - q * 0.04, [M.swamp[0], GR, WH][q], 0.9 - (f - 9) * 0.15, 3)
    }, { y: 16 }),
  },
  sabia: {
    // Bananeira girando, com as pernas de hélice.
    whirligig: special(12, 20, [[0, 'idle'], [4, 'run', { x: 58 }], [7, 'split', { x: 74, y: 11, rot: -0.5 }], [16, 'split', { x: 86, turn: 3 }], [20, 'crouch', { y: 0, rot: -1 }], ...back(22, 3)], f => {
      if (f >= 8 && f < 17) for (let q = 0; q < 2; q++) { const a = f * 0.31 + q * 0.5; arc(80 + (f - 8) * 0.8, GROUND - 36, 17, a, a + 0.22, q ? YE : WH, 0.8) }
      for (const k of [10, 14]) burst(THEM - 6, GROUND - 34, f - k, 0.7)
    }),
    // Canto em anéis.
    song: special(13, 20, [[0, 'idle'], [4, 'charge'], [8, 'chant'], [17, 'chant'], [20, 'idle'], [FRAMES, 'idle']], f => {
      for (let i = 0; i < 4; i++) {
        const t = f - 7 - i * 2
        if (t >= 0 && t < 6) arc(HOME + 14 + t * 9, GROUND - 35 + t, 4 + t * 2.2, -0.2, 0.2, [YE, OR, WH, GR][i], 1 - t * 0.1, 2)
      }
    }),
  },
}

/* ── A luta ── */
interface Fight {
  who: [FighterId, FighterId]
  life: [number, number]
  from: [number, number] // vida antes do golpe atual
  round: number
  frame: number
  attacker: 0 | 1
  move: string // '' na entrada
  entering: boolean[]
  links: [Link[], Link[]]
}
const moveOf = (f: Fight) => COMMON[f.move] ?? SPECIALS[f.who[f.attacker]][f.move]
const pick = <T>(list: T[], random: () => number) => list[Math.min(list.length - 1, Math.floor(random() * list.length))]

export const newFight = (): Fight => ({
  who: ['kaito', 'raposa'], life: [1, 1], from: [1, 1], round: 0, frame: 0, attacker: 0, move: '', entering: [true, true], links: [[], []],
})

/** Golpes que um lutador sabe dar. */
export const movesOf = (id: FighterId) => [...Object.keys(COMMON), ...Object.keys(SPECIALS[id])]

const nextRound = (f: Fight, random: () => number) => {
  f.frame = 0
  f.round = (f.round + 1) % ROUNDS
  if (!f.round) { // quem venceu fica; entra outro no lugar de quem caiu
    const out = 1 - f.attacker
    f.who[out] = pick(IDS.filter(id => !f.who.includes(id)), random)
    f.links[out] = []
    f.entering = [out === 0, out === 1]
    f.life = [1, 1]
    f.from = [1, 1]
    f.move = ''
    return
  }
  f.from = [...f.life]
  const last = f.move
  if (f.round === ROUNDS - 1) {
    f.attacker = f.life[0] === f.life[1] ? (random() < 0.5 ? 0 : 1) : f.life[0] > f.life[1] ? 0 : 1
    f.move = pick(Object.keys(SPECIALS[f.who[f.attacker]]).filter(m => m !== last), random)
    f.life[1 - f.attacker] = 0
    return
  }
  f.attacker = random() < 0.5 ? 0 : 1
  f.move = pick(movesOf(f.who[f.attacker]).filter(m => m !== last), random)
  const { damage } = moveOf(f)
  f.life[f.attacker] = Math.max(0.1, f.life[f.attacker] - damage[0])
  f.life[1 - f.attacker] = Math.max(0.1, f.life[1 - f.attacker] - damage[1])
}

/** Avança um quadro. */
export const tick = (f: Fight, random: () => number = Math.random) => {
  if (++f.frame >= FRAMES) nextRound(f, random)
}

const ENTER: Key[] = [[0, 'run', { x: -25 }], [4, 'walk', { x: -8 }], [8, 'run', { x: 10 }], [12, 'walk', { x: 26 }], [16, 'idle', { x: HOME }], [20, 'idle'], [22, 'win'], [26, 'win'], [FRAMES, 'idle']]
const WAIT: Key[] = [[0, 'idle'], [18, 'idle'], [21, 'guard'], [26, 'guard'], [FRAMES, 'idle']]

/** Posições dos dois lutadores (índice 0 = esquerda) no quadro atual. */
export const stances = (f: Fight): Stance[] => {
  if (!f.move) return f.entering.map(e => stanceAt(e ? ENTER : WAIT, f.frame))
  const m = moveOf(f), ko = f.round === ROUNDS - 1 && m.done !== undefined
  let { a, d } = m
  if (ko) {
    const done = m.done!, whole = Math.round(stanceAt(a, done).turn), roll = Math.round(stanceAt(a, done).rot)
    a = [...a.filter(k => k[0] <= done), [done + 4, 'win', { y: 0, turn: whole, rot: roll }], [FRAMES, 'win']]
    d = [...d.filter(k => k[0] <= m.hit + 8), [FRAMES, 'flat']]
  }
  const pair = [stanceAt(a, f.frame), stanceAt(d, f.frame)]
  return f.attacker ? pair.reverse() : pair
}

/** Desenha o quadro atual em RGBA, W x H, com o fundo transparente. */
export const draw = (f: Fight, out: Uint8ClampedArray) => {
  px = out
  px.fill(0)
  flip = false
  shakeY = 0
  const m = f.move ? moveOf(f) : null, t = f.frame, ko = f.round === ROUNDS - 1
  for (let x = 4; x < W - 4; x++) {
    const edge = Math.min(1, (Math.min(x, W - 1 - x) - 3) / 22), col = x < W / 2 ? VI : CY
    put(x, GROUND, col, edge); put(x, GROUND + 1, col, edge * 0.4); put(x, GROUND + 2, col, edge * 0.15)
  }
  f.who.forEach((id, i) => {
    const { label, bar } = FIGHTERS[id], left = i ? W - 64 : 4
    const k = m ? Math.max(0, Math.min(1, (t - m.hit) / 3)) : 1, life = Math.round(mix(f.from[i], f.life[i], k) * 58)
    for (let x = 0; x < 60; x++) for (let y = 0; y < 5; y++) {
      const rim = !(x % 59 && y % 4), full = i ? 58 - x < life : x - 1 < life
      put(left + x, 2 + y, rim ? bar[1] : full ? bar[y < 2 ? 0 : 1] : LINE, rim || full ? 1 : 0.8)
    }
    text(label, i ? W - 5 - textWidth(label, 1) : 5, 9, 1, WH, LINE)
  })
  if (m?.shake !== undefined && t >= m.shake && t < m.shake + 5) shakeY = t % 2 ? 1 : -1
  const both = stances(f), first = f.move ? 1 - f.attacker : 0 // quem ataca fica na frente
  for (const i of [first, 1 - first]) drawFighter(f.who[i], both[i], i ? -1 : 1, f.links[i], f.round * FRAMES + t)
  shakeY = 0
  if (m) {
    flip = f.attacker === 1
    m.fx(t)
    if (ko) burst(THEM - 4, GROUND - 26, (t - m.hit) * 0.7, 2)
    flip = false
    if (ko && t >= m.hit + 3) text('K.O.', 60, 24, 2, YE, PK)
  } else if (t >= 18 && t < 28) text('FIGHT', 56, 24, 2, YE, PK)
}
