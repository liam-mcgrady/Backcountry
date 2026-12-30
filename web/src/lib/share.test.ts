import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decodePolyline, encodePolyline, linkedTour, linkedTours, routeLink, sharedRoute, tourLink, toursLink, type LinkedTour,
} from './share'
import type { LngLat } from './route'

const T0 = Date.UTC(2026, 0, 15, 16)
const tour = (name: string): LinkedTour => ({
  name,
  points: [
    { t: T0, lat: 40.6, lng: -111.6, ele: 2500.5, hr: 120 },
    { t: T0 + 5000, lat: 40.60012, lng: -111.60034, ele: 2498.2, hr: null },
    { t: T0 + 65000, lat: 40.601, lng: -111.599, ele: 2510, hr: 145 },
  ],
})

beforeEach(() => { vi.stubGlobal('location', { origin: 'https://example.test', search: '', hash: '' }) })
afterEach(() => { vi.unstubAllGlobals() })

describe('polyline', () => {
  it("matches the example in Google's format documentation", () => {
    const pts: LngLat[] = [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]
    expect(encodePolyline(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@')
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(pts)
  })
})

describe('route links', () => {
  it('opens as the same route', () => {
    const pts: LngLat[] = [[-111.6, 40.6], [-111.59, 40.605], [-111.6, 40.61]]
    const link = new URL(routeLink('Tom & Jerry', pts, 'Go early', { fly: true }))
    vi.stubGlobal('location', { search: link.search })
    expect(sharedRoute()).toMatchObject({ name: 'Tom & Jerry', waypoints: pts, note: 'Go early', fly: true })
  })

  it('ignores a page without a usable route', () => {
    expect(sharedRoute()).toBeNull()
    vi.stubGlobal('location', { search: `?route=${encodeURIComponent(encodePolyline([[-111.6, 40.6]]))}` })
    expect(sharedRoute()).toBeNull()
  })
})

describe('tour links', () => {
  it('keeps time, position, elevation and heart rate', () => {
    expect(linkedTour(new URL(tourLink(tour('Grizzly, lap 2'))).hash)).toEqual(tour('Grizzly, lap 2'))
  })

  it('keeps a missing elevation missing, and a real sea-level one', () => {
    const t = tour('Gaps')
    t.points[0].ele = null
    t.points[1].ele = 0
    t.points.push({ t: T0 + 70000, lat: 40.602, lng: -111.598, ele: null, hr: null })
    expect(linkedTour(new URL(tourLink(t)).hash)).toEqual(t)
    expect(linkedTours(new URL(toursLink([t, tour('Whole')])).hash)).toEqual([t, tour('Whole')])
  })

  it('opens links made before missing elevations were marked', () => {
    // Made by the version before this one from a tour whose middle point had no elevation.
    const link = '#tour=v1,Old,1768492800,_uxvF~zchTWbAoDkG,yyo%40xyo%40w_p%40,%3FIwB,oFnFaH'
    const old = tour('Old')
    old.points[1].ele = 0 // what it always opened as
    expect(linkedTour(link)).toEqual({ ...old, points: old.points.map((p) => expect.objectContaining({ ele: p.ele, t: p.t, hr: p.hr })) })
  })

  it('packs several tours in one link', () => {
    const tours = [tour('One; first'), tour('Two')]
    expect(linkedTours(new URL(toursLink(tours)).hash)).toEqual(tours)
  })

  it('ignores other hashes and unknown versions', () => {
    expect(linkedTours('#settings')).toEqual([])
    expect(linkedTour('#tour=v9,x,0,,,,')).toBeNull()
  })
})

describe('damaged links', () => {
  it('reads as no tour instead of crashing', () => {
    for (const h of ['#tour=v1,50%', '#tour=v1', '#tour=v1,a,xyz,_p~iF~ps|U,?,?', '#tours=%;%']) expect(linkedTours(h)).toEqual([])
  })
  it('keeps the good tours in a link with a bad one', () => {
    const good = tourLink(tour('Good')).split('#tour=')[1]
    expect(linkedTours(`#tours=v1,50%;${good}`).map((t) => t.name)).toEqual(['Good'])
  })
  it('keeps the shape of a loop route', () => {
    const loop: LngLat[] = [[-111.6, 40.6], [-111.59, 40.6], [-111.59, 40.61], [-111.6, 40.6]]
    vi.stubGlobal('location', { origin: 'https://example.test', search: new URL(routeLink('Loop', loop)).search })
    expect(sharedRoute()!.waypoints).toEqual(loop)
  })
})
