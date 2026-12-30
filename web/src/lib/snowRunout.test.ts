import { afterEach, describe, expect, it, vi } from 'vitest'
import { alphaFor, forecast24 } from './snowRunout'

describe('alphaFor', () => {
  it('uses the typical 24° with no new snow', () => {
    expect(alphaFor(0, null, null)).toBe(24)
  })

  it('lowers the angle (longer runouts) as recent and forecast snow add up', () => {
    expect(alphaFor(10, null, null)).toBe(22)
    expect(alphaFor(10, null, 10)).toBe(21)
  })

  it('adjusts for a thin or deep snowpack', () => {
    expect(alphaFor(0, 20, 0)).toBe(25)
    expect(alphaFor(8, 60, 0)).toBe(22)
    expect(alphaFor(10, 100, 5)).toBe(21)
  })

  it('never goes below 17°', () => {
    expect(alphaFor(100, 200, 100)).toBe(17)
  })
})

describe('forecast24', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  it('counts the rest of the period under way, and only the part of the last one inside 24 h', async () => {
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 8, 3) })
    const values = [
      { validTime: '2027-01-08T00:00:00+00:00/PT6H', value: 50.8 }, // half left
      { validTime: '2027-01-08T06:00:00+00:00/PT6H', value: 25.4 },
      { validTime: '2027-01-09T00:00:00+00:00/PT6H', value: 25.4 }, // half inside
    ]
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ properties: { snowfallAmount: { uom: 'wmoUnit:mm', values } } }) }))
    expect(await forecast24()).toBeCloseTo(2.5, 6)
  })
})
