// Smart routing: find a skin track between two points that keeps out of avalanche terrain
// (and optionally out from under it), using A* over a ~14 m terrain grid.
//
// Cost is estimated travel time (Munter-style) with penalties:
//  - uphill grades above ~20° get progressively slower (switchbacks), above 30° much slower
//    (bootpacking), above 40° impassable;
//  - descents steeper than 35° are slow, above 45° impassable;
//  - avalanche terrain and runouts are multiplied by large factors depending on the setting.
// Runs inside the exposure worker so it can reuse the cached exposure classes.

import { TILE, loadDem, pixelSize } from './dem'
import { EXPOSURE_UNKNOWN } from './exposureClass'

export type AvoidLevel = 0 | 1 | 2 // 0 nothing (fastest), 1 avalanche terrain, 2 terrain + runouts

export type AutoRouteRequest = {
  alpha: number
  from: [number, number]
  to: [number, number]
  avoid: AvoidLevel
}

export type AutoRouteResult = { path: [number, number][]; cellsTerrain: number; cellsExposed: number; zoom: number }

const MAX_CELLS = 900 * 900

export function toGlobal(z: number, lng: number, lat: number) {
  const n = 2 ** z * TILE
  const lr = (lat * Math.PI) / 180
  return {
    gx: ((lng + 180) / 360) * n,
    gy: ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n,
  }
}
export function toLngLat(z: number, gx: number, gy: number): [number, number] {
  const n = 2 ** z * TILE
  const lng = (gx / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI
  return [lng, lat]
}

export class Heap {
  ids: number[] = []
  pri: number[] = []
  push(id: number, p: number) {
    const a = this.ids, b = this.pri
    let i = a.length
    a.push(id); b.push(p)
    while (i > 0) {
      const j = (i - 1) >> 1
      if (b[j] <= p) break
      a[i] = a[j]; b[i] = b[j]; i = j
    }
    a[i] = id; b[i] = p
  }
  pop(): number {
    const a = this.ids, b = this.pri
    const top = a[0]
    const id = a.pop()!, p = b.pop()!
    if (a.length) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= a.length) break
        if (c + 1 < a.length && b[c + 1] < b[c]) c++
        if (b[c] >= p) break
        a[i] = a[c]; b[i] = b[c]; i = c
      }
      a[i] = id; b[i] = p
    }
    return top
  }
  get size() { return this.ids.length }
}

/** Douglas–Peucker in grid units, by distance to each segment, so loops and out-and-backs keep their shape. */
export function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [x1, y1] = pts[a], [x2, y2] = pts[b]
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy
    let best = -1, bd = 0
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - x1, py = pts[i][1] - y1
      const f = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0
      const d = Math.hypot(px - f * dx, py - f * dy)
      if (d > bd) { bd = d; best = i }
    }
    if (bd > tol && best > 0) { keep[best] = 1; stack.push([a, best], [best, b]) }
  }
  return pts.filter((_, i) => keep[i])
}

export async function autoRoute(
  req: AutoRouteRequest,
  classes: (alpha: number, z: number, x: number, y: number) => Promise<Uint8Array>,
): Promise<AutoRouteResult> {
  // Pick the finest zoom whose search window fits the cell budget.
  let z = 13
  let A = toGlobal(z, ...req.from), B = toGlobal(z, ...req.to)
  const window = (zz: number) => {
    const a = toGlobal(zz, ...req.from), b = toGlobal(zz, ...req.to)
    const span = Math.hypot(a.gx - b.gx, a.gy - b.gy)
    const pad = Math.max(70, span * 0.35)
    const x0 = Math.floor(Math.min(a.gx, b.gx) - pad), x1 = Math.ceil(Math.max(a.gx, b.gx) + pad)
    const y0 = Math.floor(Math.min(a.gy, b.gy) - pad), y1 = Math.ceil(Math.max(a.gy, b.gy) + pad)
    return { a, b, x0, y0, w: x1 - x0, h: y1 - y0 }
  }
  let win = window(z)
  while (win.w * win.h > MAX_CELLS && z > 11) { z--; win = window(z) }
  if (win.w * win.h > MAX_CELLS) throw new Error('Those points are too far apart. Add a point in between and try again.')
  A = win.a; B = win.b
  const { x0, y0, w, h } = win
  const N = w * h

  // Elevation and exposure class grids from tiles. Exposure is analysed at z13 max, but at
  // coarser zooms we use that zoom's own analysis (the worker supports 11–13).
  // A tile that doesn't load leaves its elevation NaN, which the search can't cross.
  const elev = new Float32Array(N).fill(NaN)
  const cls = new Uint8Array(N)
  const tx0 = Math.floor(x0 / TILE), tx1 = Math.floor((x0 + w - 1) / TILE)
  const ty0 = Math.floor(y0 / TILE), ty1 = Math.floor((y0 + h - 1) / TILE)
  const jobs: Promise<void>[] = []
  let missing = false
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push((async () => {
        const [e, c] = await Promise.all([
          loadDem(z, tx, ty).catch(() => null),
          req.avoid ? classes(req.alpha, z, tx, ty).catch(() => EXPOSURE_UNKNOWN) : null,
        ])
        if (!e) { missing = true; return }
        for (let r = 0; r < TILE; r++) {
          const gy = ty * TILE + r - y0
          if (gy < 0 || gy >= h) continue
          for (let col = 0; col < TILE; col++) {
            const gx = tx * TILE + col - x0
            if (gx < 0 || gx >= w) continue
            elev[gy * w + gx] = e[r * TILE + col]
            if (c) cls[gy * w + gx] = typeof c === 'number' ? c : c[r * TILE + col]
          }
        }
      })())
    }
  }
  await Promise.all(jobs)

  const cellM = new Float32Array(h)
  for (let r = 0; r < h; r++) cellM[r] = pixelSize(z, y0 + r)

  const terrainMult = req.avoid >= 1 ? 60 : 1
  const exposedMult = req.avoid >= 2 ? 25 : 1
  const tan20 = Math.tan((20 * Math.PI) / 180), tan30 = Math.tan((30 * Math.PI) / 180)
  const tan35 = Math.tan((35 * Math.PI) / 180), tan40 = Math.tan((40 * Math.PI) / 180), tan45 = Math.tan((45 * Math.PI) / 180)

  const start = Math.round(A.gy - y0) * w + Math.round(A.gx - x0)
  const goal = Math.round(B.gy - y0) * w + Math.round(B.gx - x0)
  const gxGoal = goal % w, gyGoal = Math.floor(goal / w)
  const g = new Float64Array(N).fill(Infinity)
  const from = new Int32Array(N).fill(-1)
  const closed = new Uint8Array(N)
  const heap = new Heap()
  // Heuristic: fastest possible travel (downhill, 10 units/h → 0.1 h per km), admissible.
  const hcost = (i: number) => {
    const dx = (i % w) - gxGoal, dy = Math.floor(i / w) - gyGoal
    return (Math.hypot(dx, dy) * cellM[Math.floor(i / w)]) / 1000 / 10
  }
  g[start] = 0
  heap.push(start, hcost(start))
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1]
  while (heap.size) {
    const cur = heap.pop()
    if (closed[cur]) continue
    if (cur === goal) break
    closed[cur] = 1
    const cx = cur % w, cy = (cur - cx) / w
    const e0 = elev[cur]
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], ny = cy + DY[k]
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const nb = ny * w + nx
      if (closed[nb]) continue
      const e1 = elev[nb]
      if (Number.isNaN(e1) || Number.isNaN(e0)) continue
      const horiz = cellM[cy] * (k < 4 ? 1 : Math.SQRT2)
      const dz = e1 - e0
      const grade = Math.abs(dz) / horiz
      let hours: number
      if (dz >= 0) {
        if (grade > tan40) continue
        hours = (horiz / 1000 + dz / 100) / 4
        if (grade > tan30) hours *= 6
        else if (grade > tan20) hours *= 1 + ((Math.atan(grade) * 180) / Math.PI - 20) * 0.15
      } else {
        if (grade > tan45) continue
        hours = horiz / 1000 / 10
        if (grade > tan35) hours *= 4
      }
      const c = cls[nb]
      // Ground that couldn't be checked is avoided like avalanche terrain.
      if (c === 2 || c === EXPOSURE_UNKNOWN) hours *= terrainMult
      else if (c === 1) hours *= exposedMult
      const ng = g[cur] + hours
      if (ng < g[nb]) {
        g[nb] = ng
        from[nb] = cur
        heap.push(nb, ng + hcost(nb))
      }
    }
  }
  if (from[goal] === -1 && goal !== start) {
    throw new Error(missing
      ? 'No route found: elevation data didn’t load for part of this area. Try again when you have signal.'
      : 'No route found between those points (terrain too steep or outside the map data).')
  }

  const cells: number[] = []
  for (let i = goal; i !== -1; i = from[i]) cells.push(i)
  cells.reverse()
  let cellsTerrain = 0, cellsExposed = 0
  for (const i of cells) { if (cls[i] === 2) cellsTerrain++; else if (cls[i] === 1) cellsExposed++ }
  const grid = cells.map((i) => [i % w, Math.floor(i / w)] as [number, number])
  const simple = simplify(grid, 0.9)
  const path = simple.map(([x, y]) => toLngLat(z, x + x0 + 0.5, y + y0 + 0.5))
  path[0] = req.from
  path[path.length - 1] = req.to
  return { path, cellsTerrain, cellsExposed, zoom: z }
}
