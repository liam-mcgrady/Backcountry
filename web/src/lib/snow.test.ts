import { describe, expect, it } from 'vitest'
import { nearest, parseSeries, signed, smooth, stationHTML, summarize, type Station, type StationSnow } from './snow'

const H = 3_600_000, NOW = Date.parse('2026-12-30T03:30:00Z')
const st: Station = { id: '766:UT:SNTL', name: 'Snow<b>bird', lat: 40.57, lng: -111.66, ft: 9177, tz: -8 }
const T = Date.parse('2026-12-30T03:00:00Z')
/** Hourly readings ending at 03:00Z, from hours-ago to value. */
const hourly = (f: (h: number) => number, hours = 168, end = T) => Array.from({ length: hours + 1 }, (_, i) => ({ t: end - (hours - i) * H, v: f(hours - i) }))
const snow = (o: Partial<StationSnow> = {}): StationSnow => ({ fetched: NOW, depth: hourly((h) => (h >= 24 ? 30 : 36)), water: hourly((h) => (h >= 24 ? 9 : 9.6)), tempF: hourly(() => 20), pctNormal: 97, ...o })

describe('snow stations', () => {
  it('reads station time as a fixed offset from UTC, and skips missing values', () => {
    expect(parseSeries([{ date: '2026-12-29 19:00', value: 30 }, { date: '2026-12-29 20:00', value: null }, { date: '2026-12-29 21:00' }], -8)).toEqual([{ t: T, v: 30 }])
  })
  it('drops a one-hour misread, also when it is the newest', () => {
    expect(smooth(hourly((h) => (h === 5 ? 88 : 23), 10)).every((x) => x.v === 23)).toBe(true)
    expect(summarize(snow({ depth: hourly((h) => (h === 0 ? 88 : 23)) }), NOW).depthIn).toBe(23)
    expect(summarize(snow({ depth: hourly((h) => (h === 24 ? 0 : 23)) }), NOW).d24).toBe(0)
  })
  it('gives depth, changes and water', () => {
    expect(summarize(snow(), NOW)).toMatchObject({ depthIn: 36, at: T, d24: 6, d72: 6, d168: 6, waterIn: 9.6, water24: 0.6, tempF: 20 })
  })
  it('says nothing rather than something old', () => {
    const old = snow({ depth: hourly(() => 40, 168, T - 13 * H) })
    expect(summarize(old, NOW)).toMatchObject({ depthIn: null, d24: null, waterIn: null })
    expect(stationHTML(st, old, NOW)).toContain('No current depth. Last reading 14 h ago.')
    expect(stationHTML(st, snow({ depth: [] }), NOW)).toContain('isn’t reporting snow depth')
    expect(stationHTML(st, null, NOW)).toContain('didn’t load')
  })
  it('leaves a change out when that hour is missing', () => {
    expect(summarize(snow({ depth: hourly(() => 40, 30) }), NOW)).toMatchObject({ d24: 0, d72: null })
    expect(signed(null)).toBe('–'); expect(signed(-3)).toBe('−3″'); expect(signed(4)).toBe('+4″')
  })
  it('escapes names and never calls the change new snow', () => {
    const h = stationHTML(st, snow(), NOW)
    expect(h).toContain('Snow&#60;b&#62;bird'); expect(h).toContain('+6″'); expect(h).toContain('97% of normal'); expect(h).not.toMatch(/new snow/i)
  })
  it('finds the closest stations within range', () => {
    const far = { ...st, id: 'x', lat: 41.5 }, near = { ...st, id: 'y', lat: 40.6 }
    expect(nearest([far, st, near], { lat: 40.61, lng: -111.66 }, 3, 30).map((n) => n.s.id)).toEqual(['y', '766:UT:SNTL'])
  })
})
