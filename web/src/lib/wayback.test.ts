import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LngLat } from './route'
import { LINE_START, bearing, compassWord, fromRoute, loadGuide, saveGuide, snapEarliest, startState, stepLine, wayBack, type TrackPt } from './wayback'

const M = 1 / 111_195 // one metre of latitude, in degrees
const X = M / Math.cos((40.6 * Math.PI) / 180) // and of longitude
/** Metres east and north of the start. */
const at = (e: number, n: number): LngLat => [-111.6 + e * X, 40.6 + n * M]
const tp = (e: number, n: number, ele: number | null = 2500, t?: number): TrackPt => ({ lng: at(e, n)[0], lat: at(e, n)[1], ele, t })
const north = Array.from({ length: 101 }, (_, i) => tp(0, i * 10, 2500 + i, i * 10_000)) // 1 km north, climbing 100 m

describe('compass', () => {
  it('gives bearings clockwise from north', () => {
    for (const [e, n, deg, word] of [[0, 100, 0, 'north'], [100, 0, 90, 'east'], [0, -100, 180, 'south'], [-100, 100, 315, 'northwest']] as const) {
      const b = bearing(at(0, 0), at(e, n))
      expect(Math.abs(((b - deg + 540) % 360) - 180)).toBeLessThan(0.5)
      expect(compassWord(b)).toBe(word)
    }
    expect(compassWord(359)).toBe('north')
  })
})

describe('way back', () => {
  it('sends you back the way you came, with distance left', () => {
    const w = wayBack(north, at(0, 1000))!
    expect(w.remainM).toBeCloseTo(1000, -1)
    expect(compassWord(w.bearing)).toBe('south')
    expect(w.climbM).toBe(0) // all downhill
    expect(w.arrived).toBe(false)
  })
  it('counts down as you go and says when you are back', () => {
    expect(wayBack(north, at(0, 400))!.remainM).toBeCloseTo(400, -1)
    expect(wayBack(north, at(0, 10))!.arrived).toBe(true)
  })
  it('counts the climb when the way back is uphill', () => {
    const down = north.map((p, i) => ({ ...p, ele: 2600 - i }))
    expect(wayBack(down, at(0, 1000))!.climbM).toBeCloseTo(100, -1)
  })
  it('points to your track first when you have left it', () => {
    const w = wayBack(north, at(200, 500))!
    expect(w.offM).toBeCloseTo(200, -1)
    expect(compassWord(w.bearing)).toBe('west')
    expect(w.remainM).toBeCloseTo(700, -1)
  })
  it('skips laps: from the lap bottom it is only the way in that is left', () => {
    const lap = [...Array.from({ length: 21 }, (_, i) => tp(0, 500 + i * 10)), ...Array.from({ length: 21 }, (_, i) => tp(60, 700 - i * 10)), tp(0, 500)]
    const track = [...north.slice(0, 51), ...lap, ...lap]
    expect(wayBack(track, at(0, 500))!.remainM).toBeCloseTo(500, -1)
  })
  it('does not cut across a switchback further apart than GPS error', () => {
    const track = [...Array.from({ length: 31 }, (_, i) => tp(i * 10, 0)), ...Array.from({ length: 31 }, (_, i) => tp(300 - i * 10, 40))]
    expect(wayBack(track, at(0, 40))!.remainM).toBeCloseTo(640, -1)
  })
  it('reports stretches ahead where nothing was recorded, not pauses in place', () => {
    const track = [tp(0, 0, 2500, 0), tp(0, 10, 2500, 10_000), tp(0, 510, 2500, 900_000), tp(0, 520, 2500, 910_000), tp(0, 521, 2500, 2_000_000)]
    expect(wayBack(track, at(0, 521))!.gaps).toBe(1)
    expect(wayBack(track, at(0, 5))!.gaps).toBe(0)
  })
  it('handles an empty or one-point track', () => {
    expect(wayBack([], at(0, 0))).toBeNull()
    expect(wayBack([tp(0, 0)], at(0, 300))!.remainM).toBeCloseTo(300, -1)
    expect(snapEarliest([], at(0, 0))).toBeNull()
  })
})

describe('leaving a route', () => {
  const run = (offs: number[], acc = 5) => offs.map(((s) => (o: number) => (s = stepLine(s, o, acc)).on)(LINE_START))
  it('stays quiet until you have reached the route once', () => {
    expect(run([900, 600, 300])).toEqual(['away', 'away', 'away'])
  })
  it('alerts after two points off, not one stray fix', () => {
    expect(run([5, 80, 10, 80, 90])).toEqual(['on', 'on', 'on', 'on', 'off'])
  })
  it('needs to be properly back on before it clears', () => {
    expect(run([5, 80, 80, 45, 20])).toEqual(['on', 'on', 'off', 'off', 'on'])
  })
  it('allows for a weak GPS fix', () => {
    expect(run([5, 70, 70], 40)).toEqual(['on', 'on', 'on'])
  })
  it('measures to the line between points, not to the nearest point', () => {
    const r = fromRoute([at(0, 0), at(0, 1000)], at(80, 500))!
    expect(r.offM).toBeCloseTo(80, 0)
    expect(compassWord(r.bearing)).toBe('west')
  })
})

describe('surviving a reload', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } })
  })
  it('still knows you left the route if the app restarts while you are off it', () => {
    const g = { kind: 'route', recId: 'a', name: 'R', line: [at(0, 0)] } as const
    expect(startState({ ...g, line: [...g.line] }).on).toBe('away')
    let s = startState({ ...g, line: [...g.line], reached: true })
    for (const o of [200, 200]) s = stepLine(s, o, 5)
    expect(s.on).toBe('off')
    expect(startState({ kind: 'back', recId: 'a', n: 3 }).on).toBe('on')
  })
  it('comes back for the same recording only', () => {
    saveGuide({ kind: 'back', recId: 'a', n: 7 })
    expect(loadGuide('a')).toEqual({ kind: 'back', recId: 'a', n: 7 })
    expect(loadGuide('b')).toBeNull()
  })
})
