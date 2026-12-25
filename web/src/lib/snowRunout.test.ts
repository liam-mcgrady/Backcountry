import { describe, expect, it } from 'vitest'
import { alphaFor } from './snowRunout'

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
