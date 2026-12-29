import { describe, expect, it } from 'vitest'
import { currentRating, dangerHTML, forecastForRoute, parseZones, zoneAt, zoneText } from './dangerZones'
import { alignRoute, parseForecast } from './avyforecast'

const sq = (x: number, y: number, s = 0.1) => [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]
const feat = (id: number, name: string, level: number, coords: unknown, p: object = {}) => ({
  type: 'Feature', id, geometry: { type: 'Polygon', coordinates: coords },
  properties: { name, center: 'Utah Avalanche Center', center_id: 'UAC', center_link: 'https://utahavalanchecenter.org/', link: `https://utahavalanchecenter.org/forecast/${id}`, timezone: 'America/Denver', off_season: false, danger_level: level, start_date: '2026-12-29T13:00:00', end_date: '2026-12-30T13:00:00', warning: { product: null }, ...p },
})
const NOW = new Date('2026-12-29T18:00:00Z')
const set = parseZones({ features: [
  feat(1, 'Salt Lake', 2, sq(-111.7, 40.6)),
  feat(2, 'Provo', 4, sq(-111.7, 40.5)),
  feat(3, 'Abajos', -1, sq(-109, 37), { start_date: null, end_date: null }),
  feat(4, 'CAIC zone', 1, sq(-106, 39), { center: 'Colorado Avalanche Information Center', center_id: 'CAIC', end_date: '2026-12-29T17:00:00' }),
  feat(5, '<img src=x>', 3, sq(-120, 45), { link: 'javascript:alert(1)', center_link: 'javascript:alert(1)', warning: { product: 'warning' } }),
  feat(6, 'Ring', 3, [...sq(-100, 40, 1), [[-99.6, 40.4], [-99.4, 40.4], [-99.4, 40.6], [-99.6, 40.6], [-99.6, 40.4]]]),
] }, NOW.toISOString())
const at = (lng: number, lat: number) => ({ lng, lat })
const home = parseForecast('Low avalanche danger. Wind slabs on north aspects at upper elevations.', 'uac', '2026-12-29')

describe('zones', () => {
  it('finds the zone, and respects holes', () => {
    expect(zoneAt(set, [-111.65, 40.65])?.name).toBe('Salt Lake')
    expect(zoneAt(set, [-99.9, 40.1])?.name).toBe('Ring')
    expect(zoneAt(set, [-99.5, 40.5])).toBeNull()
  })
  it('reads feed times as UTC and drops a rating when it ends', () => {
    const z = set.zones[0]
    expect(currentRating(z, NOW).rating).toBe(1)
    expect(currentRating(z, new Date('2026-12-30T12:59:00Z')).rating).toBe(1)
    expect(currentRating(z, new Date('2026-12-30T13:00:00Z'))).toEqual({ rating: null, why: 'expired' })
    expect(currentRating(z, new Date('2026-12-29T12:59:00Z')).rating).toBeNull()
  })
  it('never words a missing rating as safe', () => {
    expect(zoneText(set.zones[2], NOW)).toMatchObject({ rating: null, head: 'No avalanche rating right now', note: 'No rating doesn’t mean it’s safe.' })
    expect(zoneText(set.zones[3], NOW).head).toBe('The last avalanche rating has expired')
  })
  it('names the danger, the area and when it ends', () => {
    const t = zoneText(set.zones[0], NOW)
    expect(t.head).toBe('Moderate avalanche danger (2 of 5)')
    expect(t.where).toMatch(/^Salt Lake, Utah Avalanche Center\. Valid until Wed,? 6:00\sAM MST$/)
  })
  it('escapes feed text and drops unsafe links', () => {
    const h = dangerHTML(set, [-119.95, 45.05], NOW)
    expect(h).not.toContain('<img'); expect(h).not.toContain('javascript:')
    expect(h).toContain('Avalanche warning in effect. Read the forecast.')
  })
  it('says so when ratings never loaded', () => {
    expect(dangerHTML(null, [0, 0])).toContain('didn’t load')
    expect(dangerHTML(set, [0, 0], NOW)).toBe('')
  })
  it('rejects an empty feed', () => expect(() => parseZones({ features: [] }, '')).toThrow())
})

describe('forecast for a route', () => {
  it('uses the detailed forecast inside the Salt Lake zone', () => {
    expect(forecastForRoute(home, [at(-111.65, 40.65)], set, NOW)).toMatchObject({ kind: 'home', fc: home })
  })
  it('never gives another zone the Salt Lake rating', () => {
    const r = forecastForRoute(home, [at(-111.65, 40.55)], set, NOW)
    expect(r.kind).toBe('other'); expect(r.fc?.overall).toBe(3)
    expect(r.fc?.problems.map((p) => p.kind)).toEqual(['unknown'])
    expect(forecastForRoute(home, [at(-108.95, 37.05)], set, NOW).fc).toBeNull() // no rating there
    expect(forecastForRoute(home, [at(-105.95, 39.05)], set, NOW).fc).toBeNull() // expired
    expect(forecastForRoute(home, [at(-90, 30)], set, NOW)).toMatchObject({ kind: 'other', fc: null, outside: true })
  })
  it('takes the higher rating and keeps the known problems when a route crosses zones', () => {
    const r = forecastForRoute(home, [at(-111.65, 40.65), at(-111.65, 40.55)], set, NOW)
    expect(r.fc?.overall).toBe(3)
    expect(r.fc?.problems.map((p) => p.kind)).toEqual(['wind', 'unknown'])
    const s = [0, 1].map((i) => ({ lng: -111.65, lat: 40.55, d: i * 100, ele: 2800, slope: 32, aspect: 180 })) as never
    expect(alignRoute(r.fc!, s, s, { runoutM: 0, unknownM: 0 }).lines.some((l) => l.level === 'stop')).toBe(true)
  })
  it('marks a route that is only partly rated', () => {
    const inSlc = at(-111.65, 40.65)
    expect(forecastForRoute(home, [inSlc, at(-90, 30)], set, NOW).partial).toBe(true) // no zone
    expect(forecastForRoute(home, [inSlc, at(-108.95, 37.05)], set, NOW).partial).toBe(true) // no rating
    expect(forecastForRoute(home, [inSlc, at(-105.95, 39.05)], set, NOW).partial).toBe(true) // expired
    expect(forecastForRoute(home, [inSlc, at(-111.65, 40.55)], set, NOW).partial).toBe(false)
    expect(forecastForRoute(home, [inSlc], set, NOW).partial).toBe(false)
  })
  it('without zone outlines, trusts the Salt Lake forecast only near Salt Lake', () => {
    expect(forecastForRoute(home, [at(-111.65, 40.65)], null).fc).toBe(home)
    expect(forecastForRoute(home, [at(-106, 39)], null)).toMatchObject({ kind: 'unknown', fc: null })
  })
})
