import { beforeEach, describe, expect, it, vi } from 'vitest'
import { change, gaugeHTML, levelOf, loadGauges, padBox, parseLatest, parseNormals, resetRivers, risingFast, riverName, type Gauge, type GaugeDetail, type Normal, type Point } from './rivers'

const H = 3_600_000, NOW = Date.parse('2027-01-01T23:00:00Z')
const feat = (code: string, value: string | null, time = '2027-01-01T22:45:00+00:00', o = {}) => ({ properties: { monitoring_location_id: 'USGS-1', parameter_code: code, value, time, time_series_id: 's', qualifier: null, ...o }, geometry: { coordinates: [-111.5, 40.5] as [number, number] } })
const normal: Normal = { day: '01-01', pct: [5, 10, 25, 50, 75, 90, 95], cfs: [72, 79, 114, 154, 171, 191, 222], years: 47 }
const gauge = (cfs: number | null, o: Partial<Gauge> = {}): Gauge => ({ id: 'USGS-1', lat: 40.5, lng: -111.5, flow: { v: cfs, t: NOW - 15 * 60_000, series: 's' }, normal, ...o })
const week = (f: (hoursAgo: number) => number): Point[] => Array.from({ length: 168 * 4 + 1 }, (_, i) => { const h = 168 - i / 4; return { t: NOW - 15 * 60_000 - h * H, v: f(h) } })
const detail = (flow: Point[]): GaugeDetail => ({ name: 'Test <River>', ft: 5427, flow, fetched: NOW })

describe('river gauges', () => {
  it('reads the newest value of each kind, and keeps missing ones missing', () => {
    const [g] = parseLatest([feat('00060', '150', '2026-12-30T00:00:00+00:00'), feat('00060', '151'), feat('00010', '2.5'), feat('00065', null, undefined, { qualifier: 'ICE' }), feat('00400', '7')])
    expect(g).toMatchObject({ id: 'USGS-1', lat: 40.5, flow: { v: 151 }, tempC: { v: 2.5 }, height: { v: null, why: 'ICE' } })
  })
  it('compares with the same date in past years, using the longest record', () => {
    const v = (n: number, values: string[]) => ({ values, percentiles: ['5', '10', '25', '50', '75', '90', '95'], sample_count: n })
    const m = parseNormals([{ properties: { monitoring_location_id: 'USGS-1', data: [{ parent_time_series_id: 'a', values: [v(3, ['1', '1', '1', '1', '1', '1', '1'])] }, { parent_time_series_id: 'b', values: [v(47, ['72', '79', '114', '154', '171', '191', '222'])] }] } }], '01-01')
    expect(m.get('USGS-1')).toEqual(normal)
    expect([60, 100, 150, 180, 400].map((c) => levelOf(c, normal))).toEqual(['much-low', 'low', 'normal', 'high', 'much-high'])
    expect(levelOf(150, undefined)).toBeNull(); expect(levelOf(150, { ...normal, years: 4 })).toBeNull(); expect(levelOf(-50, normal)).toBeNull()
  })
  it('spots a fast rise, and not jitter in a creek', () => {
    expect(risingFast(week((h) => (h < 2 ? 200 : 100)))).toBe(100)
    expect(risingFast(week((h) => (h < 2 ? 4 : 2)))).toBeNull(); expect(risingFast(week(() => 100))).toBeNull()
    expect(change(week((h) => (h < 24 ? 90 : 100)), 72)).toBe(-10); expect(change([{ t: NOW, v: 5 }], 3)).toBeNull()
  })
  it('does not show a reading dated in the future as current', () => {
    const at = (min: number) => gaugeHTML(gauge(200, { flow: { v: 200, t: NOW + min * 60_000, series: 's' }, tempC: { v: 21, t: NOW + min * 60_000, series: 't' } }), null, NOW)
    expect(at(60)).toContain('No current flow. Last report marked with a future time.'); expect(at(60)).not.toContain('°F')
    expect(at(5)).toContain('200 <span>')
  })
  it('warns on a fast rise and says when it could not check', () => {
    expect(gaugeHTML(gauge(200), detail(week((h) => (h < 2 ? 200 : 100))), NOW)).toContain('Rising fast: up 100% in 3 hours.')
    expect(gaugeHTML(gauge(200), null, NOW)).toContain('a fast rise wouldn’t show here')
  })
  it('never shows an old or missing reading as current', () => {
    const old = gaugeHTML(gauge(200, { flow: { v: 200, t: NOW - 9 * H, series: 's' } }), null, NOW)
    expect(old).toContain('No current flow. Last report 9 h ago.'); expect(old).not.toContain('200')
    expect(gaugeHTML(gauge(null, { flow: { v: null, t: NOW, series: 's', why: '["ICE"]' } }), null, NOW)).toContain('iced up')
  })
  it('notes warm and cold water, escapes names, and never says it is safe', () => {
    const at = (c: number) => gaugeHTML(gauge(150, { tempC: { v: c, t: NOW, series: 't' } }), detail(week(() => 150)), NOW)
    expect(at(21)).toContain('70°F</b>. Warm for trout'); expect(at(3)).toContain('37°F</b>. Cold enough'); expect(at(14)).toContain('57°F</b></div>')
    expect(at(14)).toContain('Test &#60;River&#62;'); expect(at(14)).toContain('About usual'); expect(at(14)).toContain('A gauge can’t tell you')
  })
  it('tidies names', () => {
    expect(riverName('PROVO RIVER NEAR CHARLESTON, UT')).toBe('Provo River near Charleston, UT')
    expect(riverName('Green River at Mouth')).toBe('Green River at Mouth')
  })
})

describe('loading gauges', () => {
  const asked: string[] = []
  let status = 200
  beforeEach(() => {
    resetRivers(); asked.length = 0; status = 200
    vi.stubGlobal('fetch', async (u: string) => { asked.push(u); return new Response(JSON.stringify({ features: u.includes('latest') ? [feat('00060', '151')] : [] }), { status }) })
  })
  it('asks once for a view and small moves around it', async () => {
    expect((await loadGauges([-111.6, 40.4, -111.3, 40.7], NOW)).gauges).toHaveLength(1)
    await loadGauges([-111.65, 40.45, -111.35, 40.75], NOW + 60_000)
    expect(asked).toHaveLength(2) // readings, then past years
    await loadGauges([-111.6, 40.4, -111.3, 40.7], NOW + H); expect(asked.length).toBeGreaterThan(2)
  })
  it('keeps what it has and says why when the USGS refuses', async () => {
    await loadGauges([-111.6, 40.4, -111.3, 40.7], NOW); status = 429
    const r = await loadGauges([-111.6, 40.4, -111.3, 40.7], NOW + H)
    expect(r.gauges).toHaveLength(1); expect(r.error).toContain('limiting requests')
  })
  it('widens the box to half degrees', () => { expect(padBox([-111.6, 40.4, -111.3, 40.7])).toEqual([-112, 40, -111, 41]) })
})
