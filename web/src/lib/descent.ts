// "Ski it from here": where does the fall line take you, and which lifts or exits can you
// get back to? Runs in the exposure worker on a ~14 m terrain grid (z13).
//
//  - Fall line: steepest descent with momentum (a skier keeps roughly their direction),
//    followed until a pit, the window edge or 12 km. Where the grade stays under ~4° the
//    snow stops gliding, so we mark where you'd start skating or walking.
//  - Reach: one Dijkstra search from the start over the grid. Moving downhill is cheap,
//    flats cost extra (skating), climbing costs a lot (each metre up ≈ 25 m of travel),
//    cliffs (> 50° down, > 40° up) are impassable. Marked runs are slightly preferred so
//    in-bounds lines follow pistes. For each lift base or parking waypoint we report the
//    best path, how much climbing it needs, the runs it follows and any avalanche terrain.

import { TILE, loadDem, pixelSize } from './dem'
import { Heap, simplify, toGlobal, toLngLat } from './autoroute'
import { EXPOSURE_UNKNOWN } from './exposureClass'

export type DescentTarget = { name: string; kind: 'lift' | 'parking'; lng: number; lat: number; lng2?: number; lat2?: number }
export type DescentRequest = { alpha: number; from: [number, number]; targets: DescentTarget[] }
export type ReachResult = {
  name: string; kind: 'lift' | 'parking'; status: 'downhill' | 'short' | 'climb'
  climbM: number; distM: number; dropM: number; avyM: number; unknownM: number; via: string[]; path: [number, number][]
  resort: string | null; leavesResort: boolean
}
export type DescentResult = {
  startElev: number
  startResort: string | null
  fall: { path: [number, number][]; glideStop: [number, number] | null; endElev: number; distM: number; end: 'pit' | 'edge' | 'far'; via: string[]; avyM: number; unknownM: number; leavesResort: boolean }
  reach: ReachResult[]
}

const RADIUS_M = 6000
const Z = 13

type Feature = { geometry: { type: string; coordinates: unknown }; properties: Record<string, string | number> }
let resortData: Promise<Feature[]> | null = null
function resorts() {
  if (!resortData) {
    resortData = fetch(new URL(`${import.meta.env.BASE_URL}data/resorts.geojson`, self.location.origin))
      .then((r) => r.json()).then((j) => j.features as Feature[]).catch(() => { resortData = null; return [] })
  }
  return resortData
}

export async function descent(
  req: DescentRequest,
  classes: (alpha: number, z: number, x: number, y: number) => Promise<Uint8Array>,
): Promise<DescentResult> {
  const S = toGlobal(Z, ...req.from)
  const half = Math.round(RADIUS_M / pixelSize(Z, S.gy))
  const x0 = Math.floor(S.gx) - half, y0 = Math.floor(S.gy) - half
  const w = 2 * half + 1, h = w, N = w * h

  const elev = new Float32Array(N).fill(NaN)
  const cls = new Uint8Array(N).fill(EXPOSURE_UNKNOWN)
  const jobs: Promise<void>[] = []
  for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + h - 1) / TILE); ty++) {
    for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + w - 1) / TILE); tx++) {
      jobs.push((async () => {
        const [e, c] = await Promise.all([loadDem(Z, tx, ty).catch(() => null), classes(req.alpha, Z, tx, ty).catch(() => null)])
        for (let r = 0; r < TILE; r++) {
          const gy = ty * TILE + r - y0
          if (gy < 0 || gy >= h) continue
          for (let col = 0; col < TILE; col++) {
            const gx = tx * TILE + col - x0
            if (gx < 0 || gx >= w) continue
            if (e) elev[gy * w + gx] = e[r * TILE + col]
            if (c) cls[gy * w + gx] = c[r * TILE + col]
          }
        }
      })())
    }
  }
  const feats = resorts()
  await Promise.all(jobs)
  const cellM = new Float32Array(h)
  for (let r = 0; r < h; r++) cellM[r] = pixelSize(Z, y0 + r)
  const cellOf = (lng: number, lat: number) => {
    const g = toGlobal(Z, lng, lat)
    const cx = Math.round(g.gx - x0 - 0.5), cy = Math.round(g.gy - y0 - 0.5)
    return cx < 0 || cy < 0 || cx >= w || cy >= h ? -1 : cy * w + cx
  }

  // Rasterise named runs (index + 1 into runNames) so paths can prefer and name them.
  const runAt = new Uint16Array(N)
  const runNames: string[] = []
  const lifts: DescentTarget[] = []
  const areas: { name: string; rings: [number, number][][] }[] = []
  for (const f of await feats) {
    const p = f.properties
    if (p.kind === 'resort') {
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as [number, number][][]]
        : f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as [number, number][][][]) : []
      for (const poly of polys) areas.push({ name: String(p.name || 'Resort'), rings: poly })
    }
    if (p.kind === 'lift' && f.geometry.type === 'LineString' && p.name) {
      const c = f.geometry.coordinates as [number, number][]
      lifts.push({ name: String(p.name || 'Unnamed lift'), kind: 'lift', lng: c[0][0], lat: c[0][1], lng2: c.at(-1)![0], lat2: c.at(-1)![1] })
    }
    if (p.kind !== 'run' || f.geometry.type !== 'LineString' || p.piste !== 'downhill') continue
    runNames.push(String(p.name || ''))
    const id = runNames.length
    const c = f.geometry.coordinates as [number, number][]
    for (let k = 1; k < c.length; k++) {
      const a = toGlobal(Z, ...c[k - 1]), b = toGlobal(Z, ...c[k])
      const steps = Math.ceil(Math.hypot(b.gx - a.gx, b.gy - a.gy) * 2) + 1
      for (let s = 0; s <= steps; s++) {
        const gx = Math.floor(a.gx + ((b.gx - a.gx) * s) / steps) - x0, gy = Math.floor(a.gy + ((b.gy - a.gy) * s) / steps) - y0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = gx + dx, yy = gy + dy
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && !runAt[yy * w + xx]) runAt[yy * w + xx] = id
        }
      }
    }
  }

  const inRing = (x: number, y: number, ring: [number, number][]) => {
    let inside = false
    for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
      const [xa, ya] = ring[a], [xb, yb] = ring[b]
      if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside
    }
    return inside
  }
  const resortAt = (lng: number, lat: number) => {
    for (const a of areas) if (inRing(lng, lat, a.rings[0]) && !a.rings.slice(1).some((h) => inRing(lng, lat, h))) return a.name
    return null
  }
  /** Does a cell path leave the resort it starts in (checked every ~70 m)? */
  const leaves = (cells: number[]) => {
    if (!startResort) return false
    for (let k = 0; k < cells.length; k += 5) if (resortAt(...toLL(cells[k])) !== startResort) return true
    return false
  }
  const startResort = resortAt(...req.from)
  const start = cellOf(...req.from)
  if (start < 0 || Number.isNaN(elev[start])) throw new Error('No terrain data here.')
  const startElev = elev[start]
  const DX = [0, 1, 1, 1, 0, -1, -1, -1], DY = [-1, -1, 0, 1, 1, 1, 0, -1] // compass order
  const toLL = (i: number) => toLngLat(Z, (i % w) + x0 + 0.5, Math.floor(i / w) + y0 + 0.5)
  const viaNames = (cells: number[]) => {
    const out: string[] = []
    let last = 0, run = 0
    for (const i of cells) {
      const r = runAt[i]
      if (r && r === last) run++
      else { last = r; run = 1 }
      if (r && run === 4 && runNames[r - 1] && out.at(-1) !== runNames[r - 1]) out.push(runNames[r - 1]) // on it for ~50 m
    }
    return out
  }
  const lenOf = (cells: number[]) => {
    let d = 0, avy = 0, unknown = 0
    for (let k = 1; k < cells.length; k++) {
      const a = cells[k - 1], b = cells[k]
      const step = cellM[Math.floor(b / w)] * (Math.abs(a - b) === 1 || Math.abs(a - b) === w ? 1 : Math.SQRT2)
      d += step
      if (cls[b] === 2) avy += step
      else if (cls[b] === EXPOSURE_UNKNOWN) unknown += step
    }
    return { d, avy, unknown }
  }

  // ---- Fall line ----
  const fall: number[] = [start]
  let cur = start, dir = -1, glide = -1, flatRun = 0, end: 'pit' | 'edge' | 'far' = 'pit'
  const seen = new Uint8Array(N)
  seen[start] = 1
  for (let step = 0; step < 900; step++) {
    const cx = cur % w, cy = (cur - cx) / w
    let best = -1, bestDrop = 0
    for (let k = 0; k < 8; k++) {
      if (dir >= 0 && Math.min((k - dir + 8) % 8, (dir - k + 8) % 8) > 2) continue // keep momentum: ≤ 90° turn
      const nx = cx + DX[k], ny = cy + DY[k]
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) { end = 'edge'; best = -2; break }
      const j = ny * w + nx
      if (seen[j]) continue
      const drop = (elev[cur] - elev[j]) / (k % 2 ? Math.SQRT2 : 1)
      if (drop > bestDrop) { bestDrop = drop; best = k }
    }
    if (best === -2) break
    if (best < 0) {
      // Small dip in the data: hop to the lowest cell within 3 cells if it's lower.
      let jBest = -1, eBest = elev[cur]
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const nx = cx + dx, ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (!seen[j] && elev[j] < eBest - 0.5) { eBest = elev[j]; jBest = j }
      }
      if (jBest < 0) { end = 'pit'; break }
      seen[jBest] = 1; fall.push(jBest); cur = jBest; dir = -1; continue
    }
    const j = (cy + DY[best]) * w + cx + DX[best]
    const grade = bestDrop / cellM[cy]
    if (grade < 0.07) { if (++flatRun === 14 && glide < 0) glide = fall.length - 14 } else flatRun = 0 // ~4° for ~200 m
    seen[j] = 1; fall.push(j); cur = j; dir = best
    if (step === 899) end = 'far'
  }
  const fl = lenOf(fall)
  const fallPath = simplify(fall.map((i) => [i % w, Math.floor(i / w)] as [number, number]), 0.7)
    .map(([x, y]) => toLngLat(Z, x + x0 + 0.5, y + y0 + 0.5))
  fallPath[0] = req.from

  // ---- Reach: Dijkstra with climbing penalised ----
  const tan40 = Math.tan((40 * Math.PI) / 180), tan50 = Math.tan((50 * Math.PI) / 180), tan3 = Math.tan((3 * Math.PI) / 180)
  const CLIMB_W = 25
  const g = new Float64Array(N).fill(Infinity)
  const from = new Int32Array(N).fill(-1)
  const done = new Uint8Array(N)
  const heap = new Heap()
  g[start] = 0
  heap.push(start, 0)
  const NB = [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1]
  const NBX = [1, -1, 0, 0, 1, -1, 1, -1]
  while (heap.size) {
    const i = heap.pop()
    if (done[i]) continue
    done[i] = 1
    const gi = g[i]
    const cx = i % w, cy = (i - cx) / w
    const e0 = elev[i]
    for (let k = 0; k < 8; k++) {
      const nx = cx + NBX[k]
      if (nx < 0 || nx >= w) continue
      const j = i + NB[k]
      if (j < 0 || j >= N || done[j]) continue
      const e1 = elev[j]
      if (e1 !== e1) continue
      const horiz = cellM[cy] * (k < 4 ? 1 : Math.SQRT2)
      const dz = e1 - e0, grade = Math.abs(dz) / horiz
      let c: number
      if (dz > 0) { if (grade > tan40) continue; c = horiz * 1.5 + dz * CLIMB_W }
      else { if (grade > tan50) continue; c = grade < tan3 ? horiz * 1.6 : horiz }
      if (runAt[j]) c *= 0.7
      const ng = gi + c
      if (ng < g[j]) { g[j] = ng; from[j] = i; heap.push(j, ng) }
    }
  }

  // Targets: lift bottom stations (lower end of each lift line) and parking waypoints.
  const cand: { t: DescentTarget; cell: number }[] = []
  for (const t of [...lifts, ...req.targets]) {
    let a = cellOf(t.lng, t.lat)
    if (t.lng2 != null) {
      const b = cellOf(t.lng2, t.lat2!)
      if (a < 0 || (b >= 0 && elev[b] < elev[a])) a = b
    }
    if (a >= 0 && from[a] !== -1) cand.push({ t, cell: a })
  }
  const reach: ReachResult[] = []
  for (const { t, cell } of cand) {
    const cells: number[] = []
    for (let i = cell; i !== -1; i = from[i]) cells.push(i)
    cells.reverse()
    let climb = 0
    for (let k = 1; k < cells.length; k++) climb += Math.max(0, elev[cells[k]] - elev[cells[k - 1]])
    if (climb > 250) continue
    const { d, avy, unknown } = lenOf(cells)
    const path = simplify(cells.map((i) => [i % w, Math.floor(i / w)] as [number, number]), 0.8).map(([x, y]) => toLngLat(Z, x + x0 + 0.5, y + y0 + 0.5))
    path[0] = req.from
    reach.push({
      name: t.name, kind: t.kind, climbM: climb, distM: d, dropM: startElev - elev[cell], avyM: avy, unknownM: unknown, via: viaNames(cells), path,
      resort: t.kind === 'lift' ? resortAt(...toLL(cell)) : null, leavesResort: leaves(cells),
      status: climb <= 15 ? 'downhill' : climb <= 60 ? 'short' : 'climb',
    })
  }
  const rank = { downhill: 0, short: 1, climb: 2 }
  reach.sort((a, b) => rank[a.status] - rank[b.status] || a.climbM - b.climbM || a.distM - b.distM)
  // One entry per name (a lift's two lines, duplicate waypoints).
  const uniq = reach.filter((r, k) => reach.findIndex((q) => q.name === r.name && q.kind === r.kind) === k).slice(0, 7)

  return {
    startElev,
    startResort,
    fall: {
      leavesResort: leaves(fall),
      path: fallPath, glideStop: glide >= 0 ? toLL(fall[glide]) : null, endElev: elev[fall.at(-1)!], distM: fl.d, end,
      via: viaNames(fall), avyM: fl.avy, unknownM: fl.unknown,
    },
    reach: uniq,
  }
}
