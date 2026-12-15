import { describe, it, expect } from 'vitest'
import type { CollectionItem } from '@/app/types/CollectionItem'
import { canDropAt, findNodeById, moveNode, moveNodesInto, movedIds } from './tree.utils'

const folder = (id: string, children: CollectionItem[] = []): CollectionItem =>
  ({ id, name: id, type: 'folder', item: children }) as CollectionItem
const request = (id: string, children?: CollectionItem[]): CollectionItem =>
  ({ id, name: id, type: 'request', method: 'GET', ...(children ? { item: children } : {}) }) as CollectionItem
const example = (id: string): CollectionItem => ({ id, name: id, type: 'example' }) as CollectionItem

const childIds = (items: CollectionItem[], id: string) =>
  (findNodeById(items, id)?.item ?? []).map(i => i.id)

describe('moveNodesInto numa request sem examples', () => {
  it('o example recortado vira o primeiro example dela', () => {
    const items = [folder('C', [request('r1', [example('e1'), example('e2')]), request('r2')])]
    const next = moveNodesInto(items, ['e1'], 'r2')
    expect(childIds(next, 'r2')).toEqual(['e1'])
    expect(childIds(next, 'r1')).toEqual(['e2'])
  })

  it('vários examples entram na ordem da árvore', () => {
    const items = [folder('C', [request('r1', [example('e1'), example('e2')]), request('r2')])]
    const next = moveNodesInto(items, ['e2', 'e1'], 'r2')
    expect(childIds(next, 'r2')).toEqual(['e1', 'e2'])
    expect(childIds(next, 'r1')).toEqual([])
  })

  it('o que não é example não entra', () => {
    const items = [folder('C', [request('r1'), request('r2')])]
    expect(moveNodesInto(items, ['r1'], 'r2')).toBe(items)
  })
})

describe('arrastar example pra dentro de uma request', () => {
  const tree = () => [folder('C', [request('r1', [example('e1')]), request('r2'), request('r3')])]

  it('vale soltar um example dentro de uma request, mesmo sem examples', () => {
    const items = tree()
    expect(canDropAt(items, 'e1', 'r2', 'inside')).toBe(true)
    const next = moveNode(items, 'e1', 'r2', 'inside')
    expect(childIds(next, 'r2')).toEqual(['e1'])
    expect(childIds(next, 'r1')).toEqual([])
  })

  it('request dentro de request continua recusado', () => {
    const items = tree()
    expect(canDropAt(items, 'r3', 'r2', 'inside')).toBe(false)
    expect(moveNode(items, 'r3', 'r2', 'inside')).toBe(items)
  })
})

describe('movedIds', () => {
  it('soltar no mesmo lugar não conta como mover', () => {
    const items = [folder('C', [request('a1'), request('a2'), request('a3')])]
    const next = moveNode(items, 'a2', 'a1', 'after')
    expect(movedIds(items, next, ['a2'])).toEqual([])
  })

  it('devolve só os que mudaram de pai ou de posição', () => {
    const items = [folder('C', [request('a1'), request('a2'), request('a3')])]
    const next = moveNode(items, 'a3', 'a1', 'before')
    expect(movedIds(items, next, ['a1', 'a3'])).toEqual(['a1', 'a3'])
    expect(movedIds(items, items, ['a1', 'a3'])).toEqual([])
  })
})
