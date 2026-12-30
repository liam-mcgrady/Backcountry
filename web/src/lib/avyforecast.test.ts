import { describe, expect, it } from 'vitest'
import { alignRoute, parseForecast, ratingAt } from './avyforecast'

const read = (t: string) => parseForecast(t, 'pasted', '2027-01-08')
const aspects = (t: string) => read(t).problems[0].aspects

describe('aspects in the forecast text', () => {
  it('reads a range that starts the sentence', () => {
    expect(aspects('North through east facing slopes have wind slabs.')).toContain('N')
    expect(aspects('Northwest to north to east aspects hold a persistent weak layer.')).toEqual(['N', 'NE', 'E', 'NW'])
    expect(aspects('NORTH THROUGH EAST aspects have wind slabs.')).toEqual(['N', 'NE', 'E'])
  })
  it('still reads lower case, letters and mixed', () => {
    expect(aspects('Wind slabs on north through east aspects.')).toEqual(['N', 'NE', 'E'])
    expect(aspects('Wind slabs on N, NE and E aspects.')).toEqual(['N', 'NE', 'E'])
  })
  it('does not take a place name for an aspect', () => {
    expect(aspects('Wind slabs were found near North Ogden and South Fork.')).toHaveLength(8)
  })
})

describe('danger rating', () => {
  it('keeps a higher danger stated apart from the elevation ratings', () => {
    const f = read('LOW danger below 8,000 ft. The avalanche danger is HIGH at upper elevations on wind slabs.')
    expect(f.overall).toBe(3)
    expect([ratingAt(f, 7000), ratingAt(f, 9500)]).toEqual([0, 3])
  })
  it('does not read a danger-scale legend as the rating', () => {
    expect(read('Moderate above 8,000 ft. Low below 8,000 ft. Scale: Low, Moderate, Considerable, High, Extreme.').overall).toBe(1)
  })
  it('says so when the route has no elevations', () => {
    const s = { lng: 0, lat: 0, d: 0, ele: null, slope: null, aspect: null, exposure: 3 }
    const { lines } = alignRoute(read('The danger is HIGH.'), [s, s], [s, s], { runoutM: 0, unknownM: 10 })
    expect(lines[0]).toEqual({ level: 'warn', text: 'Elevations didn’t load for this route, so this uses the forecast’s highest danger: High.' })
  })
})
