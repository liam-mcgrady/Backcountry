import { beforeEach, expect, it, vi } from 'vitest'
import { findFaces } from './faces'
import { queryPoint } from './terrain'

vi.mock('./terrain', () => ({ queryPoint: vi.fn(), aspectName: () => 'N' }))
vi.mock('./resorts', () => ({ RESORTS_URL: 'x' }))
vi.mock('./exposure', () => ({ exposureForPoints: async (_a: number, pts: unknown[]) => new Uint8Array(pts.length) }))
beforeEach(() => { vi.stubGlobal('fetch', async () => ({ json: async () => ({ features: [] }) })) })

const LAT = 40.6
/** A smooth 25° slope falling to the north; `missing` is ground whose elevation didn't load. */
const slope = (missing: (x: number) => boolean) => vi.mocked(queryPoint).mockImplementation(async (lng, lat) => {
  const x = (lng + 111.6) * 111_320 * Math.cos(LAT * Math.PI / 180)
  if (missing(x)) throw new Error('offline')
  return { elevationM: 3000 - (lat - LAT) * 111_320 * Math.tan(25 * Math.PI / 180), slope: 25, aspect: 0 } as never
})
const near = () => findFaces([[-111.6, LAT], [-111.6, LAT + 0.0005]], 20, { radiusM: 200 })

it('finds a safe slope', async () => {
  slope(() => false)
  expect((await near()).length).toBeGreaterThan(0)
})

it('never calls a slope safe beside ground that did not load', async () => {
  // Only a 60 m wide strip loaded, so every spot on it is within 40 m of the unknown.
  slope((x) => Math.abs(x) > 30)
  expect(await near()).toEqual([])
})
