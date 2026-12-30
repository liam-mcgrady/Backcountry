import { describe, expect, it } from 'vitest'
import { covers, dayWindow, findHazards, routePoints, type PointWeather } from './hazards'

const TZ = 'America/Denver'
const NOW = new Date('2026-07-10T15:00:00Z') // 9 AM in Denver
const c = (f: number) => ((f - 32) * 5) / 9
const kmh = (mph: number) => mph / 0.621371
const span = <T,>(value: T, start = '2026-07-10T12:00:00+00:00', dur = 'P3D') => ({ validTime: `${start}/${dur}`, value })
const calm = (o: Partial<PointWeather> = {}): PointWeather => ({
  fetched: NOW.toISOString(), tz: TZ, elevationFt: 8000, apparentC: [span(c(70))], thunder: [span(0)], weather: [span([{ weather: null }])], gustKmh: [span(kmh(10))], alerts: [], ...o,
})
const today = dayWindow(0, 'hike', TZ, NOW)
const find = (p: (PointWeather | null)[], sport: Parameters<typeof findHazards>[1] = 'hike', w = today) => findHazards(p, sport, ...w)
const storm = [span(0, '2026-07-10T12:00:00+00:00', 'PT7H'), span(40, '2026-07-10T19:00:00+00:00', 'PT5H'), span(0, '2026-07-11T00:00:00+00:00', 'P2D')]

describe('day window', () => {
  it('runs from now to midnight where the trip is, and to 8 AM for camping', () => {
    expect(today).toEqual([NOW.getTime(), Date.parse('2026-07-11T06:00:00Z')])
    expect(dayWindow(1, 'hike', TZ, NOW)).toEqual([Date.parse('2026-07-11T06:00:00Z'), Date.parse('2026-07-12T06:00:00Z')])
    expect(dayWindow(0, 'camp', TZ, NOW)[1]).toBe(Date.parse('2026-07-11T14:00:00Z'))
  })
  it('handles the day clocks change', () => {
    const w = dayWindow(1, 'hike', TZ, new Date('2026-10-31T18:00:00Z')) // Nov 1: 25 hours
    expect((w[1] - w[0]) / 3.6e6).toBe(25)
  })
})

describe('hazards', () => {
  it('is clear only when everything was checked', () => {
    expect(find([calm()])).toMatchObject({ hazards: [], unchecked: [] })
    expect(find([calm({ alerts: null })]).unchecked).toEqual(['official alerts'])
    expect(find([calm({ gustKmh: [], apparentC: [], thunder: [], weather: [] })]).unchecked).toEqual(['lightning', 'wind', 'heat and cold'])
    expect(find([calm(), null]).unchecked).toEqual(['1 of 2 spots on the route'])
    expect(find([null]).unchecked[0]).toContain('didn’t load')
  })
  it('notices a gap in the forecast', () => {
    expect(covers([span(1, '2026-07-10T12:00:00+00:00', 'PT5H')], ...today)).toBe(false)
    expect(covers([span(1), span(null as never)], ...today)).toBe(true)
  })
  it('gives lightning its hours and the advice for the activity', () => {
    const h = find([calm({ thunder: storm })]).hazards[0]
    expect(h).toMatchObject({ kind: 'lightning', level: 'caution', title: 'Lightning possible (40% chance)', when: '1 PM to 6 PM' })
    expect(h.text).toContain('slot canyons')
    expect(find([calm({ thunder: storm })], 'fish').hazards[0].text).toContain('out of the water')
    expect(find([calm({ thunder: [span(9)] })]).hazards).toEqual([])
    expect(find([calm({ thunder: [span(60)] })]).hazards[0]).toMatchObject({ level: 'danger', when: 'The whole time' })
    expect(find([calm({ thunder: [span(60)] })]).hazards[0].text).toMatch(/^Be off ridges and summits now/)
  })
  it('catches thunderstorms named in the forecast with no percentage', () => {
    expect(find([calm({ thunder: [], weather: [span([{ weather: 'rain' }, { weather: 'thunderstorms' }])] })]).hazards[0].title).toBe('Thunderstorms in the forecast')
  })
  it('uses the Weather Service limits', () => {
    const lv = (o: Partial<PointWeather>) => find([calm(o)]).hazards.map((h) => `${h.kind} ${h.level}`)
    expect(lv({ gustKmh: [span(kmh(45))] })).toEqual([])
    expect(lv({ gustKmh: [span(kmh(46))] })).toEqual(['wind caution'])
    expect(lv({ gustKmh: [span(kmh(58))] })).toEqual(['wind danger'])
    expect(lv({ apparentC: [span(c(89))] })).toEqual([])
    expect(lv({ apparentC: [span(c(90))] })).toEqual(['heat caution'])
    expect(lv({ apparentC: [span(c(103))] })).toEqual(['heat danger'])
    expect(lv({ apparentC: [span(c(-17))] })).toEqual([])
    expect(lv({ apparentC: [span(c(-18))] })).toEqual(['cold caution'])
    expect(lv({ apparentC: [span(c(-32))] })).toEqual(['cold danger'])
  })
  it('takes the worst spot on the route', () => {
    expect(find([calm(), calm({ gustKmh: [span(kmh(50))] }), calm({ gustKmh: [span(kmh(61))] })]).hazards).toMatchObject([{ title: 'Gusts to 61 mph' }])
  })
  it('lists each official alert once, and drops ended ones', () => {
    const a = { id: '1', event: 'Flash Flood Warning', severity: 'Severe', start: '2026-07-10T14:00:00Z', end: '2026-07-10T21:00:00Z', description: 'D', instruction: 'I' }
    const r = find([calm({ alerts: [a, { ...a, id: '2', event: 'Heat Advisory', severity: 'Moderate', start: '2026-07-11T18:00:00Z', end: null }, { ...a, id: '3', end: '2026-07-10T14:30:00Z' }] }), calm({ alerts: [a] })])
    expect(r.hazards.map((h) => [h.title, h.level])).toEqual([['Flash Flood Warning', 'danger'], ['Heat Advisory', 'caution']])
    expect(r.hazards[0]).toMatchObject({ when: 'Until Fri 3 PM', more: 'D\n\nI' })
    expect(r.hazards[0].text).toContain('higher ground')
    expect(r.hazards[1].when).toBe('From Sat 12 PM')
  })
})

it('checks both ends and the high point of a route', () => {
  const s = Array.from({ length: 11 }, (_, i) => ({ lat: 40 + i * 0.02, lng: -111, d: i * 2200, ele: i === 7 ? 3300 : 2000 }))
  const p = routePoints(s)
  expect(p).toContainEqual({ lat: 40, lng: -111 }); expect(p).toContainEqual({ lat: s[10].lat, lng: -111 }); expect(p).toContainEqual({ lat: s[7].lat, lng: -111 })
  expect(routePoints(s.slice(0, 1).concat(s[0]))).toHaveLength(1)
})
