// Route planning: tap points on the map, get distance, climbing, time, the slope under every
// step and how much of the route is in or below avalanche terrain.

import { distanceM } from './avalanches'
import { exposureForPoints } from './exposure'
import { SLOPE_CLASSES, aspectName, queryPoint } from './terrain'

export type LngLat = [number, number]

export type PlannedRoute = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  /** The line itself (the points you tapped, or the smart route's path). */
  waypoints: LngLat[]
  /** Smart routing: the points you tapped, which the path is routed through. */
  via?: LngLat[]
  /** Smart routing: 0 fastest, 1 avoid avalanche terrain, 2 also avoid runouts. */
  avoid?: 0 | 1 | 2
  notes?: string
}

export type RouteSample = {
  lng: number
  lat: number
  /** Distance from the start, m. */
  d: number
  ele: number | null
  slope: number | null
  aspect: number | null
  /** 0 clear, 1 below avalanche terrain, 2 in avalanche terrain. */
  exposure: number
}

export type RouteAnalysis = {
  alpha: number
  samples: RouteSample[]
  distanceM: number
  ascentM: number
  descentM: number
  maxEleM: number | null
  minEleM: number | null
  maxSlope: number | null
  /** Distance (m) in avalanche terrain / below it. */
  avalancheM: number
  exposedM: number
  /** Distance (m) on slopes of 30°+ by aspect. */
  steepAspects: Record<string, number>
  /** Estimated hours using the given Munter rates. */
  hours: number
  climbRate: number
  descentRate: number
}

const STEP_M = 20
/** Munter: 1 unit = 1 km horizontal or 100 m of climbing. Typical touring: 4 units/h up, 10 down. */
export const DEFAULT_CLIMB_RATE = 4
export const DEFAULT_DESCENT_RATE = 10

/** Evenly spaced points (every ~20 m) along the straight lines between waypoints. */
export function densify(wps: LngLat[], step = STEP_M): { lng: number; lat: number; d: number }[] {
  const out: { lng: number; lat: number; d: number }[] = []
  if (!wps.length) return out
  let d = 0
  out.push({ lng: wps[0][0], lat: wps[0][1], d: 0 })
  for (let i = 1; i < wps.length; i++) {
    const [x0, y0] = wps[i - 1], [x1, y1] = wps[i]
    const len = distanceM(y0, x0, y1, x1)
    const n = Math.max(1, Math.ceil(len / step))
    for (let k = 1; k <= n; k++) {
      const f = k / n
      out.push({ lng: x0 + (x1 - x0) * f, lat: y0 + (y1 - y0) * f, d: d + len * f })
    }
    d += len
  }
  return out
}

export function routeLength(wps: LngLat[]) {
  let d = 0
  for (let i = 1; i < wps.length; i++) d += distanceM(wps[i - 1][1], wps[i - 1][0], wps[i][1], wps[i][0])
  return d
}

export async function analyseRoute(
  wps: LngLat[], alpha: number, climbRate = DEFAULT_CLIMB_RATE, descentRate = DEFAULT_DESCENT_RATE,
): Promise<RouteAnalysis> {
  const pts = densify(wps)
  const terrain = await Promise.all(pts.map((p) => queryPoint(p.lng, p.lat).catch(() => null)))
  const exposure = pts.length ? Array.from(await exposureForPoints(alpha, pts).catch(() => new Uint8Array(pts.length))) : []
  const samples: RouteSample[] = pts.map((p, i) => ({
    ...p,
    ele: terrain[i]?.elevationM ?? null,
    slope: terrain[i]?.slope ?? null,
    aspect: terrain[i]?.aspect ?? null,
    exposure: exposure[i] ?? 0,
  }))

  let up = 0, down = 0, hours = 0, avalancheM = 0, exposedM = 0, maxSlope: number | null = null
  const steepAspects: Record<string, number> = {}
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i]
    const dd = b.d - a.d
    const dz = a.ele != null && b.ele != null ? b.ele - a.ele : 0
    if (dz > 0) up += dz
    else down -= dz
    // Munter per step: climbing steps use the uphill rate, descending steps the downhill rate.
    const units = dd / 1000 + Math.max(0, dz) / 100
    hours += units / (dz >= 0 ? climbRate : descentRate)
    if (b.exposure === 2) avalancheM += dd
    else if (b.exposure === 1) exposedM += dd
    if (b.slope != null) {
      maxSlope = Math.max(maxSlope ?? 0, b.slope)
      if (b.slope >= 30 && b.aspect != null) {
        const k = aspectName(b.aspect)
        steepAspects[k] = (steepAspects[k] ?? 0) + dd
      }
    }
  }
  const eles = samples.map((s) => s.ele).filter((e): e is number => e != null)
  return {
    alpha, samples,
    distanceM: samples.at(-1)?.d ?? 0,
    ascentM: up, descentM: down,
    maxEleM: eles.length ? Math.max(...eles) : null,
    minEleM: eles.length ? Math.min(...eles) : null,
    maxSlope, avalancheM, exposedM, steepAspects, hours, climbRate, descentRate,
  }
}

export function slopeColorCss(slope: number | null): string {
  if (slope == null) return '#94a3b8'
  let c: [number, number, number] | null = null
  for (const k of SLOPE_CLASSES) if (slope >= k.min) c = k.color
  return c ? `rgb(${c.join(',')})` : '#22a06b'
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** GPX 1.1 with the route as a track (most apps and watches import tracks). */
export function routeGPX(r: PlannedRoute, a?: RouteAnalysis | null): string {
  const pts = a?.samples ?? densify(r.waypoints)
  const trkpts = pts.map((p) => {
    const ele = 'ele' in p && p.ele != null ? `<ele>${(p.ele as number).toFixed(1)}</ele>` : ''
    return `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${ele}</trkpt>`
  }).join('\n      ')
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Backcountry (liam-mcgrady.github.io/Backcountry)" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(r.name)}</name><time>${new Date(r.updatedAt).toISOString()}</time></metadata>
  <trk>
    <name>${esc(r.name)}</name>
    <trkseg>
      ${trkpts}
    </trkseg>
  </trk>
</gpx>
`
}

/** Waypoints from a GPX file (route points, else track points thinned to ~every 50 m). */
export function waypointsFromGPX(xml: string): { name: string; waypoints: LngLat[] } {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const name = doc.querySelector('trk > name, rte > name, metadata > name')?.textContent?.trim() || 'Imported route'
  const rtepts = [...doc.getElementsByTagName('rtept')]
  const src = rtepts.length ? rtepts : [...doc.getElementsByTagName('trkpt')]
  const all: LngLat[] = src.map((e) => [Number(e.getAttribute('lon')), Number(e.getAttribute('lat'))])
  if (rtepts.length) return { name, waypoints: all }
  const out: LngLat[] = []
  for (const p of all) {
    const last = out.at(-1)
    if (!last || distanceM(last[1], last[0], p[1], p[0]) >= 50) out.push(p)
  }
  if (all.length && out.at(-1) !== all.at(-1)) out.push(all.at(-1)!)
  return { name, waypoints: out }
}

/** Hours → "3h 20m". */
export function hm(hours: number) {
  const m = Math.round(hours * 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}
