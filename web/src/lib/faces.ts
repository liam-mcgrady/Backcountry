// Find fun but non-avalanche ski faces near a route: the steepest slopes that stay under
// avalanche angle, with no 30°+ ground nearby and no avalanche terrain or runout on them.
import { exposureForPoints } from './exposure'
import { aspectName, queryPoint } from './terrain'
import type { LngLat } from './route'
import { RESORTS_URL } from './resorts'

type Ring = [number, number][]
let resortPolys: Promise<Ring[][]> | null = null
/** Ski resort boundaries: resort terrain isn't backcountry (and has its own uphill rules). */
function resorts() {
  resortPolys ??= fetch(RESORTS_URL).then((r) => r.json()).then((j: { features: { properties: { kind?: string }; geometry: { type: string; coordinates: unknown } }[] }) =>
    j.features.filter((f) => f.properties.kind === 'resort').flatMap((f) =>
      f.geometry.type === 'Polygon' ? [f.geometry.coordinates as Ring[]] : f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as Ring[][]) : []),
  ).catch(() => { resortPolys = null; return [] })
  return resortPolys
}
function inRing([x, y]: LngLat, ring: Ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
const inResort = (p: LngLat, polys: Ring[][]) => polys.some((poly) => inRing(p, poly[0]) && !poly.slice(1).some((h) => inRing(p, h)))

export type Face = {
  /** Fall line, top to bottom. */
  line: LngLat[]
  top: LngLat
  bottom: LngLat
  vertM: number
  lengthM: number
  /** Average slope over the part that's at least `minSlope`. */
  avgSlope: number
  maxSlope: number
  aspect: string
}

const M_PER_DEG_LAT = 111_320

export async function findFaces(path: LngLat[], alpha: number, {
  minSlope = 22, maxSlope = 30, radiusM = 650, step = 20, marginM = 40, minVertM = 45,
} = {}): Promise<Face[]> {
  if (path.length < 2) return []
  const lat0 = path[0][1]
  const mLng = M_PER_DEG_LAT * Math.cos(lat0 * Math.PI / 180)
  const toXY = ([lng, lat]: LngLat) => [(lng - path[0][0]) * mLng, (lat - lat0) * M_PER_DEG_LAT]
  const toLL = (x: number, y: number): LngLat => [path[0][0] + x / mLng, lat0 + y / M_PER_DEG_LAT]
  const pxy = path.map(toXY)
  const xs = pxy.map((p) => p[0]), ys = pxy.map((p) => p[1])
  const x0 = Math.min(...xs) - radiusM, y0 = Math.min(...ys) - radiusM
  const W = Math.ceil((Math.max(...xs) + radiusM - x0) / step) + 1
  const H = Math.ceil((Math.max(...ys) + radiusM - y0) / step) + 1
  // Route points every ~40 m for the distance test.
  const near: number[][] = []
  for (let i = 1; i < pxy.length; i++) {
    const [ax, ay] = pxy[i - 1], [bx, by] = pxy[i]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 40))
    for (let k = 0; k < n; k++) near.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n])
  }
  near.push(pxy.at(-1)!)
  const inside = new Uint8Array(W * H)
  const pts: { lng: number; lat: number; i: number }[] = []
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const x = x0 + c * step, y = y0 + r * step
    let ok = false
    for (const [nx, ny] of near) if ((nx - x) ** 2 + (ny - y) ** 2 < radiusM * radiusM) { ok = true; break }
    if (!ok) continue
    inside[r * W + c] = 1
    const [lng, lat] = toLL(x, y)
    pts.push({ lng, lat, i: r * W + c })
  }
  const ele = new Float32Array(W * H).fill(NaN), slope = new Float32Array(W * H), aspect = new Float32Array(W * H), expo = new Uint8Array(W * H)
  const info = await Promise.all(pts.map((p) => queryPoint(p.lng, p.lat).catch(() => null)))
  const ex = await exposureForPoints(alpha, pts).catch(() => new Uint8Array(pts.length).fill(2))
  pts.forEach((p, k) => {
    const v = info[k]
    if (!v) return
    ele[p.i] = v.elevationM; slope[p.i] = v.slope; aspect[p.i] = v.aspect ?? 0; expo[p.i] = ex[k]
  })
  // Unsafe: avalanche terrain or runout, or 30°+ ground within the margin.
  const m = Math.ceil(marginM / step)
  const unsafe = new Uint8Array(W * H)
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const i = r * W + c
    if (!inside[i] || Number.isNaN(ele[i])) { unsafe[i] = 1; continue }
    if (expo[i] > 0) { unsafe[i] = 1; continue }
    for (let dr = -m; dr <= m && !unsafe[i]; dr++) for (let dc = -m; dc <= m; dc++) {
      const rr = r + dr, cc = c + dc
      // Ground we didn't look at counts as unsafe: never call a face safe next to the unknown.
      if (rr < 0 || cc < 0 || rr >= H || cc >= W) { unsafe[i] = 1; break }
      const j = rr * W + cc
      // Exposure 2 is avalanche terrain, 3 is ground we couldn't check; NaN is elevation that didn't load.
      if (!inside[j] || Number.isNaN(ele[j]) || slope[j] >= maxSlope || expo[j] >= 2) { unsafe[i] = 1; break }
    }
  }
  // Start from the highest fun cells; trace the fall line down while it stays safe.
  const starts = pts.map((p) => p.i).filter((i) => !unsafe[i] && slope[i] >= minSlope && slope[i] < maxSlope)
    .sort((a, b) => ele[b] - ele[a])
  const used = new Uint8Array(W * H)
  const faces: Face[] = []
  for (const s of starts) {
    if (used[s]) continue
    // Walk up first, to the top of this safe slope.
    let top = s
    for (;;) {
      const r = Math.floor(top / W), c = top % W
      let best = -1, bz = ele[top]
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc
        if ((!dr && !dc) || rr < 0 || cc < 0 || rr >= H || cc >= W) continue
        const j = rr * W + cc
        if (!unsafe[j] && ele[j] > bz) { bz = ele[j]; best = j }
      }
      if (best < 0 || slope[best] < 12) break
      top = best
    }
    used[s] = 1
    if (used[top] && top !== s) continue
    const cells = [top]
    let cur = top, flat = 0
    for (let n = 0; n < 200; n++) {
      const r = Math.floor(cur / W), c = cur % W
      let best = -1, bz = ele[cur]
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc
        if ((!dr && !dc) || rr < 0 || cc < 0 || rr >= H || cc >= W) continue
        const j = rr * W + cc
        if (ele[j] < bz) { bz = ele[j]; best = j }
      }
      if (best < 0 || unsafe[best]) break
      cur = best
      cells.push(cur)
      flat = slope[cur] < 12 ? flat + 1 : 0
      if (flat >= 4) break
    }
    // Mark everything near this line as used so we don't return the same face twice.
    for (const i of cells) {
      const r = Math.floor(i / W), c = i % W
      for (let dr = -4; dr <= 4; dr++) for (let dc = -4; dc <= 4; dc++) {
        const rr = r + dr, cc = c + dc
        if (rr >= 0 && cc >= 0 && rr < H && cc < W) used[rr * W + cc] = 1
      }
    }
    const steep = cells.filter((i) => slope[i] >= minSlope)
    const vert = ele[cells[0]] - ele[cells.at(-1)!]
    if (vert < minVertM || steep.length * step < 50) continue
    const line = cells.map((i) => toLL(x0 + (i % W) * step, y0 + Math.floor(i / W) * step))
    let len = 0
    for (let k = 1; k < cells.length; k++) {
      const a = cells[k - 1], b = cells[k]
      len += step * Math.hypot((a % W) - (b % W), Math.floor(a / W) - Math.floor(b / W))
    }
    let sx = 0, sy = 0
    for (const i of steep) { sx += Math.sin(aspect[i] * Math.PI / 180); sy += Math.cos(aspect[i] * Math.PI / 180) }
    faces.push({
      line, top: line[0], bottom: line.at(-1)!, vertM: vert, lengthM: len,
      avgSlope: steep.reduce((t, i) => t + slope[i], 0) / steep.length,
      maxSlope: Math.max(...cells.map((i) => slope[i])),
      aspect: aspectName((Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360),
    })
  }
  // Leave out anything inside a ski resort boundary. Best first: steeper and longer.
  const polys = await resorts()
  return faces.filter((f) => !f.line.some((p) => inResort(p, polys))).sort((a, b) => b.vertM * (b.avgSlope - 15) - a.vertM * (a.avgSlope - 15)).slice(0, 6)
}
