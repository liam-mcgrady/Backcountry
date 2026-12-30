import { beforeEach, describe, expect, it, vi } from 'vitest'
import { autoRoute, simplify, toGlobal, toLngLat, type AvoidLevel } from './autoroute'
import { TILE, loadDem } from './dem'

vi.mock('./dem', async (original) => ({ ...(await original<typeof import('./dem')>()), loadDem: vi.fn() }))

const Z = 13, X = 1556, Y = 3083 // a tile in the Wasatch
/** Position of cell (col, row), counted from the corner of that tile. */
const at = (col: number, row: number) => toLngLat(Z, X * TILE + col + 0.5, Y * TILE + row + 0.5)

const flat = async () => new Float32Array(TILE * TILE).fill(2500)
/** Flat ground everywhere, except tiles that `missing` picks, which don't load. */
const load = (missing: (x: number, y: number) => boolean) =>
  vi.mocked(loadDem).mockImplementation(async (_z, x, y) => {
    if (missing(x, y)) throw new Error('offline')
    return flat()
  })
const clear = async () => new Uint8Array(TILE * TILE)
const route = (from: [number, number], to: [number, number], avoid: AvoidLevel = 1, classes: typeof clear = clear) =>
  autoRoute({ alpha: 20, from, to, avoid }, classes)

/** Tiles that the route's line passes through, as "dx,dy" from the test tile. */
function tilesCrossed(path: [number, number][]) {
  const seen = new Set<string>()
  const g = path.map((p) => toGlobal(Z, ...p))
  for (let i = 1; i < g.length; i++) {
    for (let k = 0; k <= 500; k++) {
      const gx = g[i - 1].gx + ((g[i].gx - g[i - 1].gx) * k) / 500, gy = g[i - 1].gy + ((g[i].gy - g[i - 1].gy) * k) / 500
      seen.add(`${Math.floor(gx / TILE) - X},${Math.floor(gy / TILE) - Y}`)
    }
  }
  return seen
}

describe('smart routing when elevation is missing', () => {
  beforeEach(() => { vi.mocked(loadDem).mockReset() })

  it('goes straight across when everything loads', async () => {
    load(() => false)
    const r = await route(at(-100, 20), at(356, 20))
    expect(tilesCrossed(r.path)).toEqual(new Set(['-1,0', '0,0', '1,0']))
  })

  it('goes around a tile that did not load', async () => {
    load((x, y) => x === X && y === Y)
    const r = await route(at(-100, 20), at(356, 20))
    expect(tilesCrossed(r.path)).not.toContain('0,0')
    expect(tilesCrossed(r.path)).toContain('0,-1')
  })

  it('goes around it with avoidance off too', async () => {
    load((x, y) => x === X && y === Y)
    expect(tilesCrossed((await route(at(-100, 20), at(356, 20), 0)).path)).not.toContain('0,0')
  })

  it('says the data is missing when the destination did not load', async () => {
    load((x, y) => x === X + 1 && y === Y)
    await expect(route(at(20, 20), at(356, 20))).rejects.toThrow('elevation data didn’t load')
  })

  it('avoids ground whose avalanche analysis failed', async () => {
    load(() => false)
    const classes = vi.fn(async (_alpha: number, _z: number, x: number, y: number) => {
      if (x === X && y === Y) throw new Error('analysis failed')
      return clear()
    })
    const r = await autoRoute({ alpha: 20, from: at(-100, 20), to: at(356, 20), avoid: 1 }, classes)
    expect(tilesCrossed(r.path)).not.toContain('0,0')
  })
})

describe('simplify', () => {
  it('keeps the shape of a loop and an out-and-back', () => {
    const loop: [number, number][] = [[0, 0], [9, 0], [9, 9], [0, 9], [0, 0]]
    expect(simplify(loop, 0.9)).toEqual(loop)
    expect(simplify([[0, 0], [9, 0], [1, 0]], 0.9)).toEqual([[0, 0], [9, 0], [1, 0]])
  })
  it('drops points on a straight line', () => {
    expect(simplify([[0, 0], [1, 0], [2, 0.1], [9, 0]], 0.9)).toEqual([[0, 0], [9, 0]])
  })
})
