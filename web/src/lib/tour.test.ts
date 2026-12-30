import { expect, it, vi } from 'vitest'
import { exposureForPoints } from './exposure'
import { analyseTour, dur, trackedS } from './tour'

vi.mock('./exposure', () => ({ exposureForPoints: vi.fn() }))
vi.mock('./terrain', async (o) => ({ ...(await o<typeof import('./terrain')>()), queryPoint: vi.fn(async () => ({ elevationM: 2500, slope: 10, aspect: 0 })) }))

const pts = [0, 30, 60, 3660, 3690].map((s, i) => ({ t: s * 1000, lat: 40.6 + i * 0.0002, lng: -111.6, ele: 2500, hr: null }))

it('never shows 60 minutes', () => {
  expect([dur(3599), dur(7190), dur(3600), dur(90), dur(3660)]).toEqual(['1h 00m', '2h 00m', '1h 00m', '2m', '1h 01m'])
})

it('does not count a long stop as checked time', () => {
  expect(trackedS(pts)).toBe(30 + 30 + 60 + 30)
})

it('still analyses a tour when the avalanche check fails, as not checked', async () => {
  vi.mocked(exposureForPoints).mockRejectedValue(new Error('stopped'))
  const a = await analyseTour(pts, 20)
  expect([a.unknownS, a.avalancheS, a.exposedS]).toEqual([trackedS(pts), 0, 0])
})
