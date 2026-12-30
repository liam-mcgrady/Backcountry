// Tour analysis: what you did, how fast, and how much time you spent in or under
// avalanche terrain.

import type { TrackPoint } from './activity'
import { distanceM } from './avalanches'
import { exposureForPoints } from './exposure'
import { EXPOSURE_UNKNOWN } from './exposureClass'
import { aspectName, queryPoint } from './terrain'

export type Tour = {
  id: string
  name: string
  source: 'fit' | 'gpx' | 'live' | 'link' | 'strava'
  sport: string | null
  importedAt: string
  points: TrackPoint[]
  analysis?: TourAnalysis
}

export type Segment = {
  kind: 'climb' | 'descent'
  i0: number
  i1: number
  startT: number
  durationS: number
  verticalM: number // positive for both kinds
  distanceM: number
  avgHr: number | null
  /** Munter units per hour (1 unit = 1 km horizontal or 100 m vertical). */
  munterRate: number
  avalancheS: number // seconds in avalanche terrain
  exposedS: number // seconds below avalanche terrain
  unknownS?: number // seconds that couldn't be checked (missing on tours saved before this existed)
}

export type TourAnalysis = {
  alpha: number
  startT: number
  endT: number
  durationS: number
  movingS: number
  distanceM: number
  ascentM: number
  descentM: number
  maxEleM: number | null
  minEleM: number | null
  avgHr: number | null
  maxHr: number | null
  segments: Segment[]
  /** Exposure class per point: 0 none, 1 exposed (runout), 2 avalanche terrain, 3 unknown. */
  exposure: number[]
  avalancheS: number
  exposedS: number
  /** Seconds that couldn't be checked because terrain data didn't load (missing on older tours). */
  unknownS?: number
  /** Seconds descending on slopes of 20°+, by aspect. */
  descentAspects: Record<string, number>
  maxSlopeClimb: number | null
  maxSlopeDescent: number | null
  climbMunterRate: number | null
  descentMunterRate: number | null
}

const GAP_S = 60 // gaps longer than this (watch paused) don't count as moving time
const SEG_THRESHOLD_M = 30 // ~100 ft of reversal to call a new climb/descent

/** Thin the track to at most one point every `minS` seconds (keeps first and last). */
export function thin(points: TrackPoint[], minS = 5) {
  const out: TrackPoint[] = []
  let last = -Infinity
  for (const p of points) {
    if (p.t - last >= minS * 1000) {
      out.push(p)
      last = p.t
    }
  }
  if (points.length && out.at(-1) !== points.at(-1)) out.push(points.at(-1)!)
  return out
}

function smoothEle(points: TrackPoint[], half = 3) {
  const e = points.map((p) => p.ele)
  return e.map((_, i) => {
    let sum = 0, n = 0
    for (let k = Math.max(0, i - half); k <= Math.min(e.length - 1, i + half); k++) {
      const v = e[k]
      if (v != null) { sum += v; n++ }
    }
    return n ? sum / n : null
  })
}

/** Split into climbs and descents at elevation turning points (with hysteresis). */
function turningPoints(ele: (number | null)[]) {
  const idx: number[] = [0]
  let dir = 0 // +1 climbing, -1 descending, 0 unknown yet
  let hiI = -1, loI = -1
  for (let i = 0; i < ele.length; i++) {
    const v = ele[i]
    if (v == null) continue
    if (hiI < 0 || v > ele[hiI]!) hiI = i
    if (loI < 0 || v < ele[loI]!) loI = i
    if (dir >= 0 && ele[hiI]! - v > SEG_THRESHOLD_M) {
      idx.push(hiI) // top of a climb
      dir = -1
      loI = i
    } else if (dir <= 0 && v - ele[loI]! > SEG_THRESHOLD_M) {
      idx.push(loI) // bottom of a descent
      dir = 1
      hiI = i
    }
  }
  idx.push(ele.length - 1)
  return [...new Set(idx)].sort((a, b) => a - b)
}

export async function analyseTour(points: TrackPoint[], alpha: number): Promise<TourAnalysis> {
  const n = points.length
  const ele = smoothEle(points)
  const dist = new Float64Array(n) // cumulative distance
  for (let i = 1; i < n; i++) dist[i] = dist[i - 1] + distanceM(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng)
  const dt = (i: number) => (i === 0 ? 0 : Math.min((points[i].t - points[i - 1].t) / 1000, GAP_S))

  let ascent = 0, descent = 0, moving = 0
  for (let i = 1; i < n; i++) {
    const a = ele[i - 1], b = ele[i]
    if (a != null && b != null) { if (b > a) ascent += b - a; else descent += a - b }
    const step = dist[i] - dist[i - 1]
    if ((points[i].t - points[i - 1].t) / 1000 <= GAP_S && step / Math.max(1, dt(i)) > 0.2) moving += dt(i)
  }

  // If the check can't run, the tour still imports: it's all "not checked", never "clear".
  const exposure = Array.from(await exposureForPoints(alpha, points).catch(() => new Uint8Array(n).fill(EXPOSURE_UNKNOWN)))
  let avalancheS = 0, exposedS = 0, unknownS = 0
  for (let i = 1; i < n; i++) {
    if (exposure[i] === 2) avalancheS += dt(i)
    else if (exposure[i] === 1) exposedS += dt(i)
    else if (exposure[i] === EXPOSURE_UNKNOWN) unknownS += dt(i)
  }

  const hrs = points.map((p) => p.hr).filter((h): h is number => h != null && h > 0)
  const eles = ele.filter((e): e is number => e != null)

  const tps = turningPoints(ele)
  const segments: Segment[] = []
  for (let k = 0; k < tps.length - 1; k++) {
    const i0 = tps[k], i1 = tps[k + 1]
    const e0 = ele[i0], e1 = ele[i1]
    if (e0 == null || e1 == null || Math.abs(e1 - e0) < SEG_THRESHOLD_M) continue
    let segHr = 0, segHrN = 0, av = 0, ex = 0, unk = 0, dur = 0
    for (let i = i0 + 1; i <= i1; i++) {
      dur += dt(i)
      if (points[i].hr) { segHr += points[i].hr!; segHrN++ }
      if (exposure[i] === 2) av += dt(i)
      else if (exposure[i] === 1) ex += dt(i)
      else if (exposure[i] === EXPOSURE_UNKNOWN) unk += dt(i)
    }
    const d = dist[i1] - dist[i0], v = Math.abs(e1 - e0)
    segments.push({
      kind: e1 > e0 ? 'climb' : 'descent',
      i0, i1, startT: points[i0].t, durationS: dur, verticalM: v, distanceM: d,
      avgHr: segHrN ? segHr / segHrN : null,
      munterRate: dur > 0 ? (d / 1000 + v / 100) / (dur / 3600) : 0,
      avalancheS: av, exposedS: ex, unknownS: unk,
    })
  }
  const rate = (kind: Segment['kind']) => {
    const s = segments.filter((x) => x.kind === kind)
    const units = s.reduce((a, x) => a + x.distanceM / 1000 + x.verticalM / 100, 0)
    const hours = s.reduce((a, x) => a + x.durationS, 0) / 3600
    return hours > 0 ? units / hours : null
  }

  // Slope + aspect under the track (sampled to keep tile loads reasonable).
  const descentAspects: Record<string, number> = {}
  let maxSlopeClimb: number | null = null, maxSlopeDescent: number | null = null
  const step = Math.max(1, Math.floor(n / 600))
  for (const s of segments) {
    for (let i = s.i0; i <= s.i1; i += step) {
      try {
        const q = await queryPoint(points[i].lng, points[i].lat)
        if (s.kind === 'climb') maxSlopeClimb = Math.max(maxSlopeClimb ?? 0, q.slope)
        else {
          maxSlopeDescent = Math.max(maxSlopeDescent ?? 0, q.slope)
          if (q.slope >= 20) {
            const a = aspectName(q.aspect)
            descentAspects[a] = (descentAspects[a] ?? 0) + dt(i) * step
          }
        }
      } catch {
        // no terrain tile (offline): skip
      }
    }
  }

  return {
    alpha,
    startT: points[0]?.t ?? 0,
    endT: points.at(-1)?.t ?? 0,
    durationS: n ? (points[n - 1].t - points[0].t) / 1000 : 0,
    movingS: moving,
    distanceM: dist[n - 1] ?? 0,
    ascentM: ascent,
    descentM: descent,
    maxEleM: eles.length ? Math.max(...eles) : null,
    minEleM: eles.length ? Math.min(...eles) : null,
    avgHr: hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : null,
    maxHr: hrs.length ? Math.max(...hrs) : null,
    segments,
    exposure,
    avalancheS,
    exposedS,
    unknownS,
    descentAspects,
    maxSlopeClimb,
    maxSlopeDescent,
    climbMunterRate: rate('climb'),
    descentMunterRate: rate('descent'),
  }
}

// ---- Formatting helpers --------------------------------------------------

export const ft = (m: number) => Math.round(m * 3.28084)
export const mi = (m: number) => m / 1609.34
/** Seconds of the tour that were checked for exposure: stops longer than a minute with no GPS points aren't. */
export function trackedS(points: TrackPoint[]) {
  let s = 0
  for (let i = 1; i < points.length; i++) s += Math.min((points[i].t - points[i - 1].t) / 1000, GAP_S)
  return s
}

export function dur(s: number) {
  const min = Math.round(s / 60), h = Math.floor(min / 60), m = min % 60
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}
