import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TILE, loadDem, pixelSize } from './dem'
import type { ExposureRequest } from './exposure.worker'

vi.mock('./dem', async (original) => ({ ...(await original<typeof import('./dem')>()), loadDem: vi.fn() }))

const Z = 13, X = 1556, Y = 3083 // a tile in the Wasatch
/** Centre of cell (col, row) of that tile. */
const at = (col: number, row: number): [number, number] => {
  const n = 2 ** Z
  const lng = ((X + (col + 0.5) / TILE) / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (Y + (row + 0.5) / TILE)) / n))) * 180) / Math.PI
  return [lng, lat]
}

/** Ground falling steadily to the south at `deg`. */
const slope = (deg: number) => (_z: number, _x: number, y: number) => {
  const drop = Math.tan((deg * Math.PI) / 180) * pixelSize(Z, Y * TILE)
  const t = new Float32Array(TILE * TILE)
  for (let i = 0; i < t.length; i++) t[i] = 3000 - ((y - Y) * TILE + Math.floor(i / TILE)) * drop
  return t
}

let post: (m: { id: number; cls?: Uint8Array | number; error?: string }) => void
let onmessage: (ev: { data: ExposureRequest }) => Promise<void>
let alpha = 20

async function classes(...cells: [number, number][]) {
  let got: Uint8Array | null = null
  post = (m) => { got = m.cls as Uint8Array }
  await onmessage({ data: { id: 1, kind: 'points', alpha, coords: new Float64Array(cells.flatMap(([c, r]) => at(c, r))) } })
  return Array.from(got!)
}

describe('exposure when elevation is missing', () => {
  beforeEach(async () => {
    vi.resetModules()
    const self_ = { postMessage: (m: never) => post(m) } as unknown as { onmessage: typeof onmessage }
    vi.stubGlobal('self', self_)
    await import('./exposure.worker')
    onmessage = self_.onmessage
    alpha = 20
  })
  /** Every tile loads as a slope of `deg`, except those `missing` picks. */
  const load = (deg: number, missing: (x: number, y: number) => boolean) =>
    vi.mocked(loadDem).mockImplementation(async (z, x, y) => {
      if (missing(x, y)) throw new Error('offline')
      return slope(deg)(z, x, y)
    })

  it('still calls gentle ground clear and steep ground avalanche terrain when everything loads', async () => {
    load(5, () => false)
    expect(await classes([128, 128], [5, 5], [250, 250])).toEqual([0, 0, 0])
    alpha = 21 // another cache key
    load(38, () => false)
    expect(await classes([128, 128])).toEqual([2])
  })

  it('reports unknown, not clear, when no elevation loads', async () => {
    load(5, () => true)
    expect(await classes([128, 128])).toEqual([3])
  })

  it('reports unknown when only the tile itself is missing', async () => {
    load(5, (x, y) => x === X && y === Y)
    expect(await classes([128, 128])).toEqual([3])
  })

  it('reports unknown below a missing tile, where a slide from it could reach', async () => {
    load(5, (_x, y) => y === Y - 1)
    expect(await classes([128, 10], [128, 200])).toEqual([3, 3])
  })

  it('keeps ground above a missing tile clear, apart from the edge', async () => {
    load(5, (_x, y) => y === Y + 1)
    expect(await classes([128, 100], [128, 254])).toEqual([0, 3])
  })

  it('never hides known avalanche terrain', async () => {
    load(38, (_x, y) => y === Y - 1)
    expect(await classes([128, 128])).toEqual([2])
  })

  it('checks again once the data can load', async () => {
    vi.useFakeTimers()
    try {
      load(5, () => true)
      expect(await classes([128, 128])).toEqual([3])
      load(5, () => false)
      vi.advanceTimersByTime(15_000)
      expect(await classes([128, 128])).toEqual([0])
    } finally { vi.useRealTimers() }
  })
})
