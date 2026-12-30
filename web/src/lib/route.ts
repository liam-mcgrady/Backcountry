// Route planning: tap points on the map, get distance, climbing, time, the slope under every
// step and how much of the route is in or below avalanche terrain.

import { distanceM } from './avalanches'
import { exposureForPoints } from './exposure'
import { EXPOSURE_UNKNOWN, worstExposure } from './exposureClass'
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
  /** 0 clear, 1 below avalanche terrain, 2 in avalanche terrain, 3 unknown (data didn't load). */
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
  /** Distance (m) that couldn't be checked because terrain data didn't load. Not clear. */
  unknownM: number
  /** Distance (m) on slopes of 30°+ by aspect. */
  steepAspects: Record<string, number>
  /** Estimated hours using the given Munter rates. */
  hours: number
  climbRate: number
  descentRate: number
}

/**
 * Elevation at every sample, with gaps (terrain data that didn't load) bridged in a straight line
 * from the known ground on each side. Counting a gap as 0 would add a drop to sea level and back.
 */
export function bridgedEle(samples: { d: number; ele: number | null }[]): number[] {
  const known = samples.flatMap((s, i) => (s.ele != null ? [i] : []))
  if (!known.length) return samples.map(() => 0)
  let k = 0
  return samples.map((s, i) => {
    if (s.ele != null) return s.ele
    while (k < known.length && known[k] < i) k++
    const a = samples[known[k - 1]], b = samples[known[k]]
    if (!a || !b) return (a ?? b).ele!
    const f = b.d > a.d ? (s.d - a.d) / (b.d - a.d) : 0
    return a.ele! + (b.ele! - a.ele!) * f
  })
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
  const exposure = pts.length ? Array.from(await exposureForPoints(alpha, pts).catch(() => new Uint8Array(pts.length).fill(EXPOSURE_UNKNOWN))) : []
  const samples: RouteSample[] = pts.map((p, i) => ({
    ...p,
    ele: terrain[i]?.elevationM ?? null,
    slope: terrain[i]?.slope ?? null,
    aspect: terrain[i]?.aspect ?? null,
    exposure: exposure[i] ?? EXPOSURE_UNKNOWN,
  }))

  let up = 0, down = 0, hours = 0, avalancheM = 0, exposedM = 0, unknownM = 0, maxSlope: number | null = null
  const steepAspects: Record<string, number> = {}
  const z = bridgedEle(samples)
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i]
    const dd = b.d - a.d
    const dz = z[i] - z[i - 1]
    if (dz > 0) up += dz
    else down -= dz
    // Munter per step: climbing steps use the uphill rate, descending steps the downhill rate.
    const units = dd / 1000 + Math.max(0, dz) / 100
    hours += units / (dz >= 0 ? climbRate : descentRate)
    if (b.exposure === 2) avalancheM += dd
    else if (b.exposure === 1) exposedM += dd
    else if (b.exposure === EXPOSURE_UNKNOWN) unknownM += dd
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
    maxSlope, avalancheM, exposedM, unknownM, steepAspects, hours, climbRate, descentRate,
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
export function routeGPX(r: PlannedRoute, a?: RouteAnalysis | null, waypoints = ''): string {
  const pts = a?.samples ?? densify(r.waypoints)
  const trkpts = pts.map((p) => {
    const ele = 'ele' in p && p.ele != null ? `<ele>${(p.ele as number).toFixed(1)}</ele>` : ''
    return `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">${ele}</trkpt>`
  }).join('\n      ')
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Backcountry (liam-mcgrady.github.io/Backcountry)" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(r.name)}</name><time>${new Date(r.updatedAt).toISOString()}</time></metadata>
${waypoints}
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

export type Pitch = {
  /** Distance along the descent where the pitch starts / ends, m. */
  fromM: number
  toM: number
  lengthM: number
  dropM: number
  /** null: slope data didn't load. */
  avgSlope: number | null
  maxSlope: number | null
  /** Direction the slope faces (most common aspect), "–" if it isn't known. */
  aspect: string
  /** Worst avalanche exposure on the pitch: 0 clear, 1 runout, 2 avalanche terrain, 3 partly unknown. */
  exposure: number
  /** Indices into the route's samples (low to high) covered by the pitch. */
  s0: number
  s1: number
}

export type Descent = {
  lengthM: number
  dropM: number
  topEleM: number
  bottomEleM: number
  avgSlope: number | null
  maxSlope: number | null
  pitches: Pitch[]
}

const BANDS = [20, 25, 30, 35, 40]
const band = (s: number | null) => s == null ? -1 : BANDS.findIndex((b) => s < b) === -1 ? BANDS.length : BANDS.findIndex((b) => s < b)

/** Average and steepest slope of the samples that have one. */
function slopeStats(ps: RouteSample[]) {
  const xs = ps.flatMap((p) => (p.slope != null ? [p.slope] : []))
  return { avgSlope: xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null, maxSlope: xs.length ? Math.max(...xs) : null }
}

/**
 * Every downhill stretch you'd ski on this line (in the direction given), split into pitches
 * of similar steepness, with ground slope angle, aspect and exposure for each.
 * `reverse`: ski the line from its end back to its start (an out-and-back skin track).
 */
export function descentsOf(samples: RouteSample[], { reverse = false, minDropM = 25 } = {}): Descent[] {
  if (samples.length < 3) return []
  const total = samples.at(-1)!.d
  const seq = (reverse ? [...samples].reverse() : samples).map((s) => ({ ...s, d: reverse ? total - s.d : s.d }))
  // Smooth elevation a little so DEM noise doesn't split runs.
  const ele = smooth(bridgedEle(seq))
  const turns = turningPoints(ele)
  const out: Descent[] = []
  for (let t = 1; t < turns.length; t++) {
    const a = turns[t - 1], b = turns[t]
    if (ele[a] - ele[b] < minDropM) continue
    const part = seq.slice(a, b + 1)
    // Pitches: runs of the same steepness band, short runs (< 60 m) merged into the previous one.
    const runs: { i: number; j: number; band: number }[] = []
    for (let i = 0; i < part.length; i++) {
      const bd = band(part[i].slope)
      const last = runs.at(-1)
      if (last && last.band === bd) last.j = i
      else runs.push({ i, j: i, band: bd })
    }
    const merged: typeof runs = []
    for (const r of runs) {
      const last = merged.at(-1)
      if (last && (part[r.j].d - part[r.i].d < 60 || part[last.j].d - part[last.i].d < 60)) {
        last.j = r.j
        if (part[r.j].d - part[r.i].d >= 60) last.band = Math.max(last.band, r.band)
      } else merged.push({ ...r })
    }
    const pitches: Pitch[] = merged.map((r) => {
      const ps = part.slice(r.i, r.j + 1)
      let sx = 0, sy = 0
      for (const p of ps) if (p.aspect != null) { sx += Math.sin(p.aspect * Math.PI / 180); sy += Math.cos(p.aspect * Math.PI / 180) }
      const asp = (Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360
      const i0 = a + r.i, j0 = a + r.j
      return {
        fromM: ps[0].d - part[0].d, toM: ps.at(-1)!.d - part[0].d, lengthM: ps.at(-1)!.d - ps[0].d,
        dropM: Math.max(0, ele[i0] - ele[j0]),
        ...slopeStats(ps),
        aspect: ps.some((p) => p.aspect != null) ? aspectName(asp) : '–',
        exposure: worstExposure(ps.map((p) => p.exposure)),
        s0: reverse ? samples.length - 1 - j0 : i0,
        s1: reverse ? samples.length - 1 - i0 : j0,
      }
    }).filter((p) => p.lengthM > 0)
    out.push({
      lengthM: part.at(-1)!.d - part[0].d, dropM: ele[a] - ele[b], topEleM: ele[a], bottomEleM: ele[b],
      ...slopeStats(part), pitches,
    })
  }
  return out
}

/** Each value averaged with up to two neighbours on each side. */
const smooth = (ele: number[]) => ele.map((_, i) => {
  const near = ele.slice(Math.max(0, i - 2), i + 3)
  return near.reduce((s, x) => s + x, 0) / near.length
})

/** A skin track mostly climbs: then the planned descent is skiing it back down. */
export const isSkinTrack = (a: RouteAnalysis) => a.ascentM > a.descentM * 2


/** Indices where the (smoothed) elevation turns from rising to falling or back, by at least `h` m. Includes both ends. */
export function turningPoints(ele: number[], h = 15): number[] {
  const n = ele.length
  const turns = [0]
  let dir = 0, lo = 0, hi = 0, ext = 0
  for (let i = 1; i < n; i++) {
    if (dir === 0) {
      if (ele[i] < ele[lo]) lo = i
      if (ele[i] > ele[hi]) hi = i
      if (ele[i] - ele[lo] > h) { if (lo > 0) turns.push(lo); dir = 1; ext = i }
      else if (ele[hi] - ele[i] > h) { if (hi > 0) turns.push(hi); dir = -1; ext = i }
    } else if (dir === 1) {
      if (ele[i] > ele[ext]) ext = i
      else if (ele[ext] - ele[i] > h) { turns.push(ext); dir = -1; ext = i }
    } else {
      if (ele[i] < ele[ext]) ext = i
      else if (ele[i] - ele[ext] > h) { turns.push(ext); dir = 1; ext = i }
    }
  }
  if (turns.at(-1) !== n - 1) turns.push(n - 1)
  return turns
}

export type Phase = 'up' | 'down'
export type PhaseLeg = { phase: Phase; i: number; j: number; lengthM: number; gainM: number }

/**
 * Split the line into skinning (up) and skiing (down) legs: elevation smoothed, with turning
 * points needing a 15 m change, so small bumps don't flip the phase. Gentle flats join the
 * leg they're part of.
 */
export function phasesOf(samples: RouteSample[]): PhaseLeg[] {
  const n = samples.length
  if (n < 2) return []
  const ele = smooth(bridgedEle(samples))
  const turns = turningPoints(ele)
  const legs: PhaseLeg[] = []
  for (let t = 1; t < turns.length; t++) {
    const i = turns[t - 1], j = turns[t]
    if (j <= i) continue
    const phase: Phase = ele[j] >= ele[i] ? 'up' : 'down'
    const last = legs.at(-1)
    if (last && last.phase === phase) { last.j = j; continue }
    legs.push({ phase, i, j, lengthM: 0, gainM: 0 })
  }
  for (const l of legs) { l.lengthM = samples[l.j].d - samples[l.i].d; l.gainM = ele[l.j] - ele[l.i] }
  return legs
}
