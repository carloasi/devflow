import { describe, expect, it } from 'vitest'
import { arrowHeadPoints, normalizeRect, scaleRect } from './ScreenshotScrim'

describe('normalizeRect', () => {
  it('arrastando pra baixo-direita (caso comum)', () => {
    expect(normalizeRect({ x: 10, y: 10 }, { x: 50, y: 40 })).toEqual({ x: 10, y: 10, w: 40, h: 30 })
  })

  it('arrastando pra cima-esquerda: inverte e normaliza', () => {
    expect(normalizeRect({ x: 50, y: 40 }, { x: 10, y: 10 })).toEqual({ x: 10, y: 10, w: 40, h: 30 })
  })

  it('sem arrastar: retângulo de tamanho zero', () => {
    expect(normalizeRect({ x: 10, y: 10 }, { x: 10, y: 10 })).toEqual({ x: 10, y: 10, w: 0, h: 0 })
  })
})

describe('scaleRect', () => {
  it('tela HiDPI (scale 2): px de CSS vira px do canvas', () => {
    expect(scaleRect({ x: 10, y: 20, w: 30, h: 40 }, 2, 2)).toEqual({ x: 20, y: 40, w: 60, h: 80 })
  })

  it('scale 1: não muda nada', () => {
    expect(scaleRect({ x: 10, y: 20, w: 30, h: 40 }, 1, 1)).toEqual({ x: 10, y: 20, w: 30, h: 40 })
  })
})

describe('arrowHeadPoints', () => {
  it('seta apontando pra direita: a farpa fica atrás da ponta e se abre pra cima/baixo', () => {
    const [p1, p2] = arrowHeadPoints(0, 0, 100, 0, 10)
    expect(p1.x).toBeLessThan(100)
    expect(p2.x).toBeLessThan(100)
    // Uma farpa sobe (y negativo) e a outra desce (y positivo) em relação à ponta.
    expect(Math.sign(p1.y)).not.toBe(Math.sign(p2.y))
  })

  it('farpa fica à distância "size" da ponta', () => {
    const [p1] = arrowHeadPoints(0, 0, 100, 0, 10)
    const dist = Math.hypot(p1.x - 100, p1.y - 0)
    expect(dist).toBeCloseTo(10, 5)
  })
})
