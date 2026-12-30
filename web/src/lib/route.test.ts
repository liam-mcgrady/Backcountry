import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  analyseRoute, densify, descentsOf, hm, phasesOf, routeGPX, routeLength, turningPoints,
  type LngLat, type PlannedRoute, type RouteSample,
} from './route'
import { exposureForPoints } from './exposure'
import { queryPoint } from './terrain'

// Terrain and exposure come from elevation tiles and a web worker, so tests supply their own.
vi.mock('./exposure', () => ({ exposureForPoints: vi.fn() }))
vi.mock('./terrain', async (original) => ({ ...(await original<typeof import('./terrain')>()), queryPoint: vi.fn() }))

const START: LngLat = [-111.6, 40.6]
/** 0.009° of latitude: about 1 km north of START. */
const TOP: LngLat = [-111.6, 40.609]

/** Samples every 20 m, one per elevation. */
const line = (eles: number[], at: (i: number) => Partial<RouteSample> = () => ({})): RouteSample[] =>
  eles.map((ele, i) => ({ lng: -111.6, lat: 40.6 + i * 0.00018, d: i * 20, ele, slope: 20, aspect: 0, exposure: 0, ...at(i) }))

/** 0 to 300 m up in 30 steps of 10 m, then back down. */
const upAndDown = Array.from({ length: 61 }, (_, i) => 2500 + (i <= 30 ? i : 60 - i) * 10)

describe('routeLength and densify', () => {
  it('measures the line in metres', () => {
    expect(routeLength([START, TOP])).toBeCloseTo(1000.75, 1)
    expect(routeLength([START, TOP, START])).toBeCloseTo(2001.5, 1)
    expect(routeLength([START])).toBe(0)
  })

  it('adds points no more than one step apart and keeps every waypoint', () => {
    const wps: LngLat[] = [START, TOP, [-111.59, 40.609]]
    const pts = densify(wps, 20)
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].d - pts[i - 1].d).toBeGreaterThan(0)
      expect(pts[i].d - pts[i - 1].d).toBeLessThanOrEqual(20.001)
    }
    for (const [lng, lat] of wps) expect(pts.some((p) => Math.abs(p.lng - lng) < 1e-9 && Math.abs(p.lat - lat) < 1e-9)).toBe(true)
    expect(pts.at(-1)!.d).toBeCloseTo(routeLength(wps), 6)
  })

  it('handles an empty route', () => {
    expect(densify([])).toEqual([])
  })
})

describe('worst exposure on a pitch', () => {
  const worst = (...exposure: number[]) =>
    descentsOf(line(upAndDown, (i) => ({ exposure: exposure[i % exposure.length] })))[0].pitches[0].exposure
  it('shows missing data over clear ground and runouts, but never over avalanche terrain', () => {
    expect(worst(0, 1)).toBe(1)
    expect(worst(0, 1, 3)).toBe(3)
    expect(worst(3, 2, 0)).toBe(2)
  })
})

describe('analyseRoute', () => {
  beforeEach(() => {
    // An even 300 m climb from START to TOP on a 35° east-facing slope.
    vi.mocked(queryPoint).mockImplementation(async (_lng, lat) => ({
      elevationM: 2500 + ((lat - START[1]) / 0.009) * 300, slope: 35, aspect: 90,
    }))
    vi.mocked(exposureForPoints).mockImplementation(async (_alpha, pts) => new Uint8Array(pts.length).fill(2))
  })

  it('counts ground as unknown, never clear, when exposure fails to load', async () => {
    vi.mocked(exposureForPoints).mockRejectedValue(new Error('worker failed'))
    const a = await analyseRoute([START, TOP], 24)
    expect(a.samples.every((s) => s.exposure === 3)).toBe(true)
    expect(a.unknownM).toBeCloseTo(a.distanceM, 6)
    expect(a.avalancheM + a.exposedM).toBe(0)
  })

  it('totals climbing, descent and time with separate up and down rates', async () => {
    const a = await analyseRoute([START, TOP, START], 24, 4, 10)
    expect(a.ascentM).toBeCloseTo(300, 3)
    expect(a.descentM).toBeCloseTo(300, 3)
    expect(a.minEleM).toBeCloseTo(2500, 3)
    expect(a.maxEleM).toBeCloseTo(2800, 3)
    // Munter: (1 km + 300 m of climbing) / 4 up, 1 km / 10 down.
    expect(a.hours).toBeCloseTo((1.00075 + 3) / 4 + 1.00075 / 10, 3)
  })

  it('counts distance in avalanche terrain and on steep aspects', async () => {
    const a = await analyseRoute([START, TOP], 24)
    expect(a.maxSlope).toBe(35)
    expect(a.avalancheM).toBeCloseTo(a.distanceM, 6)
    expect(a.exposedM).toBe(0)
    expect(Object.keys(a.steepAspects)).toEqual(['E'])
    expect(a.steepAspects.E).toBeCloseTo(a.distanceM, 6)
  })

  it('reports unknown terrain as null when elevation tiles fail to load', async () => {
    vi.mocked(queryPoint).mockRejectedValue(new Error('offline'))
    const a = await analyseRoute([START, TOP], 24)
    expect(a.distanceM).toBeCloseTo(1000.75, 1)
    expect(a).toMatchObject({ ascentM: 0, descentM: 0, maxEleM: null, minEleM: null, maxSlope: null })
  })
})

describe('turningPoints', () => {
  it('finds the summit', () => {
    expect(turningPoints([0, 20, 40, 20, 0])).toEqual([0, 2, 4])
  })

  it('ignores bumps smaller than the threshold', () => {
    expect(turningPoints([0, 20, 40, 30, 60, 80])).toEqual([0, 5])
  })
})

describe('phasesOf', () => {
  it('splits a tour into a climb and a descent', () => {
    const legs = phasesOf(line(upAndDown))
    expect(legs.map((l) => [l.phase, l.i, l.j, l.lengthM])).toEqual([['up', 0, 30, 600], ['down', 30, 60, 600]])
    expect(legs[0].gainM).toBeGreaterThan(250)
    expect(legs[1].gainM).toBeLessThan(-250)
  })

  it('needs at least two points', () => {
    expect(phasesOf(line([2500]))).toEqual([])
  })
})

describe('descentsOf', () => {
  it('returns only the downhill part, split into pitches by steepness', () => {
    // From the top: 300 m of distance at 38° in avalanche terrain, then 22° and clear.
    const samples = line(upAndDown, (i) => (i >= 30 && i < 45 ? { slope: 38, exposure: 2, aspect: 90 } : { slope: 22, aspect: 90 }))
    const runs = descentsOf(samples)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ lengthM: 600, maxSlope: 38 })
    expect(runs[0].pitches.map((p) => [p.s0, p.s1, p.maxSlope, p.exposure, p.aspect])).toEqual([
      [30, 44, 38, 2, 'E'],
      [45, 60, 22, 0, 'E'],
    ])
  })

  it('averages aspects across north instead of through south', () => {
    const samples = line(upAndDown, (i) => ({ aspect: i % 2 ? 350 : 10 }))
    expect(descentsOf(samples)[0].pitches[0].aspect).toBe('N')
  })

  it('skis a skin track back down with reverse, indexing the original samples', () => {
    const climb = line(upAndDown.slice(0, 31))
    expect(descentsOf(climb)).toEqual([])
    const [run] = descentsOf(climb, { reverse: true })
    expect(run.topEleM).toBeGreaterThan(run.bottomEleM)
    expect(run.lengthM).toBe(600)
    expect(run.pitches[0]).toMatchObject({ s0: 0, s1: 30 })
  })
})

describe('routeGPX', () => {
  it('writes the track with elevations and escapes the name', () => {
    const route: PlannedRoute = {
      id: 'r1', name: 'Tom & "Jerry" <N>', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', waypoints: [START, TOP],
    }
    const samples = line([2500, 2510.25])
    const gpx = routeGPX(route, { samples } as Parameters<typeof routeGPX>[1])
    expect(gpx).toContain('<name>Tom &#38; &#34;Jerry&#34; &#60;N&#62;</name>')
    expect(gpx).toContain('<trkpt lat="40.600000" lon="-111.600000"><ele>2500.0</ele></trkpt>')
    expect(gpx.match(/<trkpt /g)).toHaveLength(2)
    expect(routeGPX(route)).not.toContain('<ele>')
  })
})

describe('hm', () => {
  it('formats hours and carries rounded minutes', () => {
    expect(hm(0.5)).toBe('30m')
    expect(hm(3 + 5 / 60)).toBe('3h 05m')
    expect(hm(1.9999)).toBe('2h 00m')
  })
})

describe('where terrain data did not load', () => {
  const gap = (i: number) => i >= 10 && i < 20
  const climb = Array.from({ length: 40 }, (_, i) => 2500 + i * 5)

  it('does not add a drop to sea level', () => {
    const samples = line(climb, (i) => (gap(i) ? { ele: null, slope: null, aspect: null, exposure: 3 } : {}))
    expect(descentsOf(samples)).toEqual([])
    expect(phasesOf(samples).map((l) => l.phase)).toEqual(['up'])
  })

  it('counts the climb across the gap', async () => {
    let i = 0
    vi.mocked(queryPoint).mockImplementation(async () => {
      const k = i++
      if (gap(k)) throw new Error('offline')
      return { elevationM: 2500 + k * 5, slope: 14, aspect: 0 } as never
    })
    vi.mocked(exposureForPoints).mockImplementation(async (_a, pts) => new Uint8Array(pts.length))
    const a = await analyseRoute([START, TOP], 20)
    expect(a.ascentM).toBeCloseTo((a.samples.length - 1) * 5, 6)
  })

  it('says a pitch is unknown, not flat and north-facing', () => {
    const samples = line(climb, (i) => (gap(i) ? { slope: null, aspect: null, exposure: 3 } : {}))
    const [run] = descentsOf(samples, { reverse: true })
    expect(run.pitches.map((p) => [p.avgSlope, p.maxSlope, p.aspect, p.exposure])).toEqual([[20, 20, 'N', 0], [null, null, '–', 3], [20, 20, 'N', 0]])
  })
})
