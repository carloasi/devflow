import type { CSSProperties } from 'react'

// Animação de fundo de um tema do usuário. São só dados, sem CSS nem SVG de fora: daqui
// sai uma peça de TILE px que se repete e anda exatamente uma peça por volta, sem emenda.
// Ocupa a camada em movimento do tema de base (--theme-fx*, ver globals.css).

const CIRCLE = 'M-10 0a10 10 0 1 0 20 0a10 10 0 1 0-20 0z'

/** Desenhos numa caixa de -12 a 12. `turn`: quantos graus cada um pode girar. */
const SHAPES = {
  dot: { d: CIRCLE, turn: 0 },
  glow: { d: CIRCLE, turn: 0 },
  ring: { d: CIRCLE, turn: 0, stroke: 1.4 },
  star: { d: 'M0-12C1.5-3 3-1.5 12 0C3 1.5 1.5 3 0 12C-1.5 3-3 1.5-12 0C-3-1.5-1.5-3 0-12z', turn: 0 },
  snowflake: { d: 'M0-11V11M-9.5-5.5L9.5 5.5M-9.5 5.5L9.5-5.5M-3-10L0-7L3-10M-3 10L0 7L3 10', turn: 60, stroke: 1.6 },
  petal: { d: 'M0-11C8-7 7 4 0 11C-7 4-8-7 0-11z', turn: 360 },
  leaf: { d: 'M0-11C9-6 8 5 .6 8V12H-.6V8C-8 5-9-6 0-11z', turn: 360 },
  heart: { d: 'M0 10C-15 0-9-12 0-4C9-12 15 0 0 10z', turn: 40 },
  square: { d: 'M-9-9H9V9H-9z', turn: 0 },
  triangle: { d: 'M0-10L10 8H-10z', turn: 360, stroke: 1.4 },
  hexagon: { d: 'M0-11L9.5-5.5V5.5L0 11L-9.5 5.5V-5.5z', turn: 0, stroke: 1.4 },
  /** Risco: acompanha a direção do movimento, como chuva. */
  line: { d: 'M-.6-12H.6V12H-.6z', turn: 0 },
  /** O desenho vem em `path`. */
  custom: { d: '', turn: 30 },
} as const satisfies Record<string, { d: string; turn: number; stroke?: number }>

/** Para onde anda, em peças; o resto se mexe no lugar. */
const MOTIONS = {
  down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0], 'down-left': [-1, 1], 'down-right': [1, 1],
  float: null, pulse: null,
} as const satisfies Record<string, readonly [number, number] | null>

export type AnimationShape = keyof typeof SHAPES
export type AnimationMotion = keyof typeof MOTIONS
export const ANIMATION_SHAPES = Object.keys(SHAPES) as AnimationShape[]
export const ANIMATION_MOTIONS = Object.keys(MOTIONS) as AnimationMotion[]
export const ANIMATION_LIMITS = { count: [1, 60], size: [4, 160], opacity: [5, 100], speed: [1, 10] } as const
export const MAX_ANIMATION_COLORS = 3
export const MAX_PATH = 2000

export interface ThemeAnimation {
  shape: AnimationShape
  /** Só com shape "custom": o atributo d de um <path>, na caixa de -12 a 12. */
  path?: string
  colors: string[]
  /** Quantos desenhos por peça. */
  count: number
  /** Tamanho em px. */
  size: number
  opacity: number
  motion: AnimationMotion
  /** 1 = lenta, 10 = rápida. */
  speed: number
}

export const ANIMATION_PRESETS: Record<string, ThemeAnimation> = {
  Snow: { shape: 'snowflake', colors: ['#ffffff', '#bfe3ff'], count: 26, size: 20, opacity: 80, motion: 'down', speed: 3 },
  Rain: { shape: 'line', colors: ['#7fd4ff', '#c7ecff'], count: 40, size: 40, opacity: 60, motion: 'down-left', speed: 10 },
  Petals: { shape: 'petal', colors: ['#f8b7cb', '#f38fb0'], count: 18, size: 20, opacity: 85, motion: 'down-right', speed: 3 },
  Fireflies: { shape: 'glow', colors: ['#ffe28a', '#b8ff9c'], count: 16, size: 34, opacity: 90, motion: 'float', speed: 4 },
  Bubbles: { shape: 'ring', colors: ['#9be7ff', '#d5b8ff'], count: 16, size: 40, opacity: 60, motion: 'up', speed: 3 },
  Stars: { shape: 'star', colors: ['#ffffff', '#ffe9a8'], count: 24, size: 16, opacity: 90, motion: 'pulse', speed: 4 },
}

const HEX = /^#[0-9a-f]{6}$/i
// Só comandos e números: não há como sair do atributo nem apontar para fora.
const PATH = /^\s*m[mlhvcsqtaz\d\s.,e+-]*$/i

/** Confere e limpa uma animação vinda do armazenamento ou de um agente. Lança com o motivo. */
export function readAnimation(raw: unknown): ThemeAnimation {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('animation must be an object.')
  const value = raw as Record<string, unknown>
  const oneOf = <T extends string>(key: string, list: T[]): T => {
    if (!list.includes(value[key] as T)) throw new Error(`animation.${key} must be one of: ${list.join(', ')}.`)
    return value[key] as T
  }
  const number = (key: keyof typeof ANIMATION_LIMITS): number => {
    const [min, max] = ANIMATION_LIMITS[key]
    const n = value[key] === '' || value[key] === null ? NaN : Number(value[key])
    if (!(n >= min && n <= max)) throw new Error(`animation.${key} must be a number from ${min} to ${max}.`)
    return Math.round(n)
  }
  const known = ['shape', 'path', 'colors', 'motion', ...Object.keys(ANIMATION_LIMITS)]
  const unknown = Object.keys(value).filter(key => !known.includes(key))
  if (unknown.length) throw new Error(`Unknown animation field: ${unknown.join(', ')}. Valid: ${known.join(', ')}.`)
  const { colors, path } = value
  if (!Array.isArray(colors) || !colors.length || colors.length > MAX_ANIMATION_COLORS || !colors.every(c => typeof c === 'string' && HEX.test(c))) {
    throw new Error(`animation.colors must be 1 to ${MAX_ANIMATION_COLORS} colors like "#aabbcc".`)
  }
  const shape = oneOf('shape', ANIMATION_SHAPES)
  if (shape === 'custom' && !(typeof path === 'string' && path.length <= MAX_PATH && PATH.test(path))) {
    throw new Error(`animation.path must be SVG path data (only path commands and numbers, starting with M, up to ${MAX_PATH} characters), drawn in a box from -12 to 12.`)
  }
  return {
    shape,
    ...(shape === 'custom' ? { path: (path as string).trim() } : {}),
    colors: [...colors] as string[],
    count: number('count'), size: number('size'), opacity: number('opacity'),
    motion: oneOf('motion', ANIMATION_MOTIONS),
    speed: number('speed'),
  }
}

/* ── desenhar ── */

const TILE = 600

/** A peça que se repete. Quem encosta na borda é repetido do outro lado, para não sair cortado. */
export function animationTile({ shape, path, colors, count, size, opacity, motion }: ThemeAnimation): string {
  const { d, turn, stroke } = SHAPES[shape] as { d: string; turn: number; stroke?: number }
  const [dx, dy] = MOTIONS[motion] ?? [0, 1]
  const lean = shape === 'line' ? (dx && dy ? -45 * dx * dy : dx ? 90 : 0) : 0
  const paint = (color: number) => shape === 'glow' ? `url(#g${color})` : colors[color]
  let marks = ''
  for (let i = 0; i < count; i++) {
    // Sequência de baixa discrepância: espalha por igual sem sorteio, e o tema sai sempre igual.
    const x = ((0.5 + i * 0.7548776662) % 1) * TILE
    const y = ((0.5 + i * 0.5698402910) % 1) * TILE
    const vary = (i * 0.6180339887) % 1
    const scale = (size / 24) * (0.55 + 0.55 * vary)
    const reach = 17 * scale
    const angle = lean + (((i * 0.3819660113) % 1) - 0.5) * turn
    const color = paint(i % colors.length)
    const look = stroke ? `fill="none" stroke="${color}" stroke-width="${stroke}"` : `fill="${color}"`
    for (const ox of [-TILE, 0, TILE]) for (const oy of [-TILE, 0, TILE]) {
      if (x + ox < -reach || x + ox > TILE + reach || y + oy < -reach || y + oy > TILE + reach) continue
      marks += `<use href="#s" transform="translate(${(x + ox).toFixed(1)} ${(y + oy).toFixed(1)}) rotate(${angle.toFixed(0)}) scale(${scale.toFixed(3)})" opacity="${(0.5 + 0.5 * vary).toFixed(2)}" ${look}/>`
    }
  }
  const glows = shape === 'glow'
    ? colors.map((c, i) => `<radialGradient id="g${i}"><stop stop-color="${c}"/><stop offset=".35" stop-color="${c}" stop-opacity=".45"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join('')
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}"><defs>${glows}<path id="s" d="${path ?? d}"/></defs><g opacity="${opacity / 100}">${marks}</g></svg>`
}

interface AnimationLayer { background: string; inset: string; animation: string; x: string; y: string }

function animationLayer(animation: ThemeAnimation): AnimationLayer {
  const step = MOTIONS[animation.motion]
  const seconds = Number((60 / animation.speed ** 1.3).toFixed(1))
  // 24 quadros por segundo bastam e poupam bateria.
  const frames = `${seconds}s steps(${Math.round(seconds * 24)}) infinite`
  const side = (n: number) => n > 0 ? `-${TILE}px` : '0px'
  return {
    background: `url("data:image/svg+xml,${encodeURIComponent(animationTile(animation))}")`,
    // Sobra uma peça do lado de onde ela vem.
    inset: step ? `${side(step[1])} ${side(-step[0])} ${side(-step[1])} ${side(step[0])}` : '-40px',
    animation: step ? `own-fx-move ${frames}` : `own-fx-${animation.motion} ${frames} alternate`,
    x: `${(step?.[0] ?? 0) * TILE}px`,
    y: `${(step?.[1] ?? 0) * TILE}px`,
  }
}

const FX_VARS = ['--theme-fx', '--theme-fx-inset', '--theme-fx-anim', '--theme-fx-origin', '--theme-fx-mask', '--own-fx-x', '--own-fx-y']

/** Troca a camada em movimento do tema de base pela do usuário; sem animação, devolve a da base. */
export function paintAnimation(animation?: ThemeAnimation): void {
  const root = document.documentElement
  root.toggleAttribute('data-own-fx', !!animation)
  if (!animation) return FX_VARS.forEach(name => root.style.removeProperty(name))
  const layer = animationLayer(animation)
  const values = [layer.background, layer.inset, layer.animation, 'center', 'none', layer.x, layer.y]
  FX_VARS.forEach((name, i) => root.style.setProperty(name, values[i]))
}

/** A mesma camada como estilo, para a miniatura do editor. */
export function animationStyle(animation: ThemeAnimation): CSSProperties {
  const { background, inset, animation: run, x, y } = animationLayer(animation)
  return { position: 'absolute', inset, background, animation: run, '--own-fx-x': x, '--own-fx-y': y } as CSSProperties
}
