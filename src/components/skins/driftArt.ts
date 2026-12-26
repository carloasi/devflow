import { cave, CAVE_HEIGHT, CEILING, CRYSTAL_W, FLOOR, LANTERN_X, type Drift } from '@/lib/gamerDrift'

// Desenho do Ember Drift: Brasa, uma lanterna de papel, atravessa três cavernas de
// cristal. Cores por papel: r R rocha, a b c cristal (luz, meio, sombra), m mariposa.
export const CAVES: { name: string; pal: Record<string, string> }[] = [
  { name: 'Quartz', pal: { r: '#2a2350', R: '#1a1536', f: '#2d2656', a: '#d9f6ff', b: '#6fb7ff', c: '#3a56c4', m: '#fff3a8' } },
  { name: 'Coral', pal: { r: '#43203f', R: '#2a1229', f: '#42213f', a: '#ffe0d2', b: '#ff8f8a', c: '#b83f72', m: '#a8fff0' } },
  { name: 'Jade', pal: { r: '#1c3f3b', R: '#112826', f: '#1b3c38', a: '#e6ffd6', b: '#62dba2', c: '#1f8a78', m: '#ffc6f2' } },
]
const LANTERN: Record<string, string> = { h: '#7a3b2a', w: '#ffe9c4', v: '#f2b47a', y: '#ffc23d', Y: '#fffbe0', s: '#ff5a4d' }
const BODY = ['...hh...', '..hhhh..', '.vwwwwv.', 'vwwwwwwv', 'vwwyywwv', 'vwyYYywv', '.vyyyyv.', '..hhhh..', '...s.s..']
const WINGS = [['m.m', '.m.'], ['.m.', 'mmm']]

export function drawDrift(g: CanvasRenderingContext2D, d: Drift, width: number) {
  const { pal } = CAVES[cave(d)]
  const box = (x: number, y: number, w: number, h: number, color: string) => {
    g.fillStyle = color
    g.fillRect(Math.round(x), Math.round(y), w, h)
  }
  const art = (x: number, y: number, rows: string[], colors: Record<string, string>) => rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] !== '.') box(Math.round(x) + i, Math.round(y) + j, 1, 1, colors[row[i]])
  })
  // Um pilar de cristal, da rocha até a ponta; dir 1 desce do teto, -1 sobe do chão.
  const crystal = (x: number, from: number, to: number, dir: 1 | -1) => {
    for (let y = from; y !== to; y += dir) {
      const inset = Math.max(0, 4 - Math.abs(to - y))
      box(x + inset, y, 3, 1, pal.a)
      box(x + inset + 3, y, CRYSTAL_W - 6 - inset, 1, pal.b)
      box(x + CRYSTAL_W - 3 - inset, y, 3, 1, pal.c)
    }
  }

  g.clearRect(0, 0, width, CAVE_HEIGHT)
  // Estalagmites ao fundo, na metade da velocidade.
  const far = Math.floor(d.distance / 2) % 48
  for (let x = -far; x < width; x += 48) for (let i = 0; i < 9; i++) {
    box(x + i, FLOOR - 14 + Math.abs(i - 4) * 3, 1, 14, pal.f)
    box(x + 22 + i, CEILING, 1, 10 - Math.abs(i - 4) * 2, pal.f)
  }
  for (const c of d.crystals) {
    crystal(Math.round(c.x), CEILING, c.top, 1)
    crystal(Math.round(c.x), FLOOR - 1, c.bottom - 1, -1)
  }
  box(0, 0, width, CEILING, pal.r)
  box(0, FLOOR, width, 1, pal.r)
  box(0, FLOOR + 1, width, CAVE_HEIGHT - FLOOR - 1, pal.R)
  const flap = WINGS[Math.floor(d.distance / 8) % 2]
  for (const m of d.moths) art(m.x - 1, m.y - 1, flap, pal)

  const x = LANTERN_X - 4
  const y = d.y - 4
  // Subindo, a chama aparece embaixo da lanterna.
  if (d.vy < -8) art(x + 2, y + 8, ['.yy.', 'yYYy', '.yy.'], LANTERN)
  art(x, y, BODY, LANTERN)
}
