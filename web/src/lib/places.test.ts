import { describe, expect, it, vi } from 'vitest'

// layers.ts reads the page address as it loads.
vi.hoisted(() => vi.stubGlobal('location', { origin: 'https://example.test' }))
import { areaAround, exposureSummary, pointsAround, fromNominatim, inWasatch, parseCoords, planArea, searchLocal } from './places'

const at = (s: string) => { const p = parseCoords(s); return p && [+p.lat.toFixed(4), +p.lng.toFixed(4)] }

describe('parseCoords', () => {
  it.each([
    ['37.8989, -107.7119'], ['37.8989 -107.7119'], ['-107.7119, 37.8989'], ['37.8989° N, 107.7119° W'], ['N 37.8989 W 107.7119'],
    ['37°53\'56.04"N 107°42\'42.84"W'], ['37° 53.934\' N, 107° 42.714\' W'],
    ['https://www.google.com/maps/place/Hut/@37.1,-107.1,15z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d37.8989!4d-107.7119'],
    ['https://maps.google.com/?q=37.8989,-107.7119'], ['https://maps.apple.com/?ll=37.8989%2C-107.7119'],
  ])('reads %s', (s) => { expect(at(s)).toEqual([37.8989, -107.7119]) })

  it('flags a missing minus sign instead of going to China', () => {
    expect(at('37.8989, 107.7119')).toEqual([37.8989, -107.7119])
    expect(parseCoords('37.8989, 107.7119')!.warn).toMatch(/west/)
    expect(parseCoords('37.8989, -107.7119')!.warn).toBeUndefined()
    expect(at('37.8989 N, 107.7119 E')).toEqual([37.8989, 107.7119])
  })

  it.each([['1360 Greene Street, Silverton'], ['San Juan Mountains'], ['37.9'], ['95, 200'], ['37°75\'0"N 107°0\'0"W'], ['']])('leaves %j to the name search', (s) => {
    expect(parseCoords(s)).toBeNull()
  })
})

describe('searchLocal', () => {
  const peaks = [{ name: 'Mount Sneffels', detail: 'Peak', lng: -107.792, lat: 38.004 }, { name: 'San Juan Peak', detail: 'Peak', lng: -107, lat: 38 }]
  it('finds the San Juan Mountains in Colorado', () => {
    for (const q of ['san Juan mountains', 'San Juans', 'san juan']) expect(searchLocal(q, peaks)[0]).toMatchObject({ name: 'San Juan Mountains', lng: -107.712 })
  })
  it('matches abbreviations and ignores nonsense', () => {
    expect(searchLocal('mt sneffels', peaks)[0].name).toBe('Mount Sneffels')
    expect(searchLocal('zzzz', peaks)).toEqual([])
  })
  it('lists a place opened before once', () => {
    expect(searchLocal('sneffels', peaks, [peaks[0]])).toHaveLength(1)
  })
})

describe('fromNominatim', () => {
  const row = { display_name: 'Greene Street, Silverton, Colorado, United States', name: 'Greene Street', lat: '37.81', lon: '-107.66', boundingbox: ['37.80', '37.82', '-107.67', '-107.65'] as [string, string, string, string], type: 'residential' }
  it('warns when only the street was found', () => {
    expect(fromNominatim({ ...row, address: {} }, '1360 Greene Street, Silverton').warn).toMatch(/not the exact address/)
    expect(fromNominatim({ ...row, display_name: `1360, ${row.display_name}`, address: { house_number: '1360' } }, '1360 Greene Street, Silverton').warn).toBeUndefined()
    expect(fromNominatim({ ...row, address: {} }, 'Greene Street').warn).toBeUndefined()
  })
})

describe('a house number on the wrong road', () => {
  const row = { display_name: '2634, County Road 24, Ouray County, Colorado, 81432, United States', name: '', lat: '38.17', lon: '-107.78', boundingbox: ['38.17', '38.17', '-107.78', '-107.78'] as [string, string, string, string], type: 'house', address: { house_number: '2634' } }
  it('warns', () => { expect(fromNominatim(row, '2634 County Road 361, Ouray, CO').warn).toMatch(/not the exact address/) })
  it('accepts the right road, whatever the ZIP', () => { expect(fromNominatim(row, '2634 County Road 24, Ouray, CO 81427').warn).toBeUndefined() })
})

describe('exposure around a pin', () => {
  it('never calls a small clear patch clear', () => {
    expect(exposureSummary([0, 0, 1])).toMatch(/but there is a runout within/)
    expect(exposureSummary([0, 1, 2])).toMatch(/but there is avalanche terrain within/)
    expect(exposureSummary([1, 2])).toMatch(/in a runout.*but there is avalanche terrain/)
    expect(exposureSummary([2, 0])).toBe('the pin is in avalanche terrain')
    expect(exposureSummary([0, 0])).toBe('no avalanche terrain or runouts within 650 ft')
  })
  it('says when data is missing instead of calling it clear', () => {
    expect(exposureSummary([3, 0])).toMatch(/didn’t load for the pin/)
    expect(exposureSummary([3, 2])).toMatch(/didn’t load for the pin.*avalanche terrain within/)
    expect(exposureSummary([0, 3])).toMatch(/didn’t load.*don’t assume it’s clear/)
    expect(exposureSummary([0, 3, 2])).toMatch(/but there is avalanche terrain within.*didn’t load/)
    expect(exposureSummary([2, 3])).toMatch(/^the pin is in avalanche terrain; .*didn’t load/)
  })
  it('looks up to 200 m away', () => {
    const p = { lng: -107.7, lat: 37.9 }, far = pointsAround(p).map(([x, y]) => Math.hypot((x - p.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180), (y - p.lat) * 111_320))
    expect(far[0]).toBe(0)
    expect(Math.max(...far)).toBeCloseTo(200, 0)
  })
})

describe('offline area', () => {
  const cabin = { lng: -107.7, lat: 37.9 }
  it('covers the distance asked for in every direction', () => {
    const [w, s, e, n] = areaAround(cabin, 5)
    expect((n - s) * 69).toBeCloseTo(10, 1)
    expect((e - w) * 69 * Math.cos((37.9 * Math.PI) / 180)).toBeCloseTo(10, 1)
  })
  it('includes both maps and elevation, with no tile twice', () => {
    const urls = planArea(areaAround(cabin, 2)).urls.map((u) => u.url)
    expect(new Set(urls).size).toBe(urls.length)
    for (const part of ['USGSTopo', 'USGSImageryOnly', 'terrarium']) expect(urls.some((u) => u.includes(part))).toBe(true)
  })
  it('knows where the Utah data applies', () => {
    expect(inWasatch({ lng: -111.66, lat: 40.6 })).toBe(true)
    expect(inWasatch(cabin)).toBe(false)
  })
})
