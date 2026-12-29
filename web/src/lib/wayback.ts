// Finding the way back, and noticing when you've left your route. Pure geometry on points already
// on the phone, so it needs GPS but no signal and no map tiles.
//
// "Way back" retraces the track you recorded. It never invents a shortcut: the line you came in on is
// the only ground the app knows you got across.

import { distanceM } from './avalanches'
import type { LngLat } from './route'

/** Off the line by more than this is worth an alert. */
export const OFF_M = 50
/** Back on the line: closer than the alert distance, so GPS wobble at the edge doesn't flip it. */
export const ON_M = 30
/** This close to the start counts as back. */
export const ARRIVED_M = 30
/** Two passes of the line this close together count as the same place (GPS can't tell them apart). */
const SAME_PLACE_M = 15
/** Aim this far ahead along the line, so the arrow doesn't swing with every GPS wobble. */
const AHEAD_M = 40
const GAP_M = 100
const GAP_S = 60
const ELE_STEP_M = 4

export type TrackPt = { lng: number; lat: number; ele: number | null; t?: number }

const RAD = Math.PI / 180

/** Compass bearing from a to b, degrees clockwise from true north. */
export function bearing(a: LngLat, b: LngLat) {
  const f1 = a[1] * RAD, f2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

const WORDS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
export const compassWord = (deg: number) => WORDS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]

export type Snap = { offM: number; i: number; at: LngLat }

/** Closest point on segment i → i+1. Flat-earth maths: segments are short. */
function onSegment(line: LngLat[], i: number, p: LngLat): Snap {
  const [x0, y0] = line[i], [x1, y1] = line[Math.min(i + 1, line.length - 1)]
  const k = Math.cos(p[1] * RAD)
  const dx = (x1 - x0) * k, dy = y1 - y0, len2 = dx * dx + dy * dy
  const f = len2 ? Math.max(0, Math.min(1, ((p[0] - x0) * k * dx + (p[1] - y0) * dy) / len2)) : 0
  const at: LngLat = [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f]
  return { offM: distanceM(p[1], p[0], at[1], at[0]), i, at }
}

/**
 * Where you are on the line. If it passes the same place more than once (laps, or out and back),
 * this is the earliest pass, so the way back skips laps you don't need to repeat.
 */
export function snapEarliest(line: LngLat[], p: LngLat): Snap | null {
  if (!line.length) return null
  const snaps = Array.from({ length: Math.max(1, line.length - 1) }, (_, i) => onSegment(line, i, p))
  const min = Math.min(...snaps.map((s) => s.offM))
  let k = snaps.findIndex((s) => s.offM <= min + SAME_PLACE_M)
  while (k + 1 < snaps.length && snaps[k + 1].offM < snaps[k].offM) k++
  return snaps[k]
}

export type WayBack = {
  offM: number
  /** Distance left along your track, plus getting to it. */
  remainM: number
  climbM: number
  /** Which way to go now. */
  bearing: number
  /** Your track from where you are back to the start. */
  path: LngLat[]
  /** Jumps in the part still ahead where nothing was recorded. */
  gaps: number
  arrived: boolean
}

export function wayBack(track: TrackPt[], p: LngLat): WayBack | null {
  const line = track.map((t): LngLat => [t.lng, t.lat])
  const snap = snapEarliest(line, p)
  if (!snap) return null
  const path: LngLat[] = [snap.at, ...line.slice(0, snap.i + 1).reverse()]
  let along = 0, target: LngLat | null = null
  for (let k = 1; k < path.length; k++) {
    along += distanceM(path[k - 1][1], path[k - 1][0], path[k][1], path[k][0])
    if (!target && along >= AHEAD_M) target = path[k]
  }
  let climb = 0, ref: number | null = null, gaps = 0
  for (let k = Math.min(snap.i + 1, track.length - 1); k >= 0; k--) {
    const e = track[k].ele
    if (e != null) {
      if (ref == null) ref = e
      else if (Math.abs(e - ref) >= ELE_STEP_M) { climb += Math.max(0, e - ref); ref = e }
    }
    const a = track[k], b = track[k - 1]
    if (b && a.t != null && b.t != null && a.t - b.t > GAP_S * 1000 && distanceM(a.lat, a.lng, b.lat, b.lng) > GAP_M) gaps++
  }
  // Off your track: get back to it first, by the closest point, before following it.
  const aim = snap.offM > ON_M ? snap.at : target ?? path[path.length - 1]
  const start = line[0]
  return {
    offM: snap.offM, remainM: along + (snap.offM > ON_M ? snap.offM : 0), climbM: climb, bearing: bearing(p, aim), path, gaps,
    arrived: distanceM(p[1], p[0], start[1], start[0]) <= ARRIVED_M,
  }
}

/** Distance from a planned route and which way it lies. */
export function fromRoute(line: LngLat[], p: LngLat): { offM: number; bearing: number; at: LngLat } | null {
  if (!line.length) return null
  let best = onSegment(line, 0, p)
  for (let i = 1; i < line.length - 1; i++) { const s = onSegment(line, i, p); if (s.offM < best.offM) best = s }
  return { offM: best.offM, bearing: bearing(p, best.at), at: best.at }
}

/** 'away': haven't reached the line yet, so being far from it is not a mistake. */
export type LineState = { on: 'away' | 'on' | 'off'; strikes: number }
export const LINE_START: LineState = { on: 'away', strikes: 0 }

/** Two GPS points in a row must be off before it counts; a weak fix widens the distance. */
export function stepLine(s: LineState, offM: number, accM: number): LineState {
  if (offM <= Math.max(ON_M, accM)) return s.on === 'on' && !s.strikes ? s : { on: 'on', strikes: 0 }
  if (s.on !== 'on' || offM <= Math.max(OFF_M, accM * 2)) return s.strikes ? { ...s, strikes: 0 } : s
  return s.strikes >= 1 ? { on: 'off', strikes: 0 } : { on: 'on', strikes: s.strikes + 1 }
}

// ---- What you're following, kept across a reload ----------------------------------

export type Guide =
  /** n: how much of the recording was the way in. Later points are the walk back. */
  | { kind: 'back'; recId: string; n: number }
  /** reached: you've been on it, so being far from it now means you left it. */
  | { kind: 'route'; recId: string; name: string; line: LngLat[]; reached?: boolean }

export const startState = (g: Guide | null): LineState => (g?.kind === 'back' || g?.reached ? { on: 'on', strikes: 0 } : LINE_START)

const KEY = 'backcountry.guide.v1'
export function loadGuide(recId: string): Guide | null {
  try {
    const g = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Guide | null
    return g?.recId === recId ? g : null
  } catch { return null }
}
export function saveGuide(g: Guide | null) {
  try {
    if (g) localStorage.setItem(KEY, JSON.stringify(g))
    else localStorage.removeItem(KEY)
  } catch { /* storage full: still works until the app closes */ }
}
