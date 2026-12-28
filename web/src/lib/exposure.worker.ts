/// <reference lib="webworker" />
// Avalanche terrain + runout exposure, computed in a web worker.
//
// Classes per cell:
//   2 = AVALANCHE TERRAIN: slopes steep enough to slide (start zones / tracks)
//   1 = EXPOSED: below avalanche terrain, inside a possible runout
//   0 = neither
//   3 = UNKNOWN: elevation data this cell depends on didn't load, so it can't be called clear
//
// Runout uses the "alpha angle" energy-line model used in avalanche hazard mapping:
// a slide starting at elevation z0 can reach a point if the line from the start down
// to that point is at least alpha degrees steep (lower alpha = longer runouts). We push that energy line downhill
// from every start cell to all lower neighbours (multi-direction, so runouts fan out),
// processing cells from highest to lowest so it's a single pass.
//
// This is deliberately conservative and simple. It knows nothing about the snowpack,
// trees, or historical path extents. It's a planning aid, not a hazard map.

import { TILE, loadDem, pixelSize } from './dem'
import { autoRoute, type AutoRouteRequest } from './autoroute'
import { descent, type DescentRequest } from './descent'
import { EXPOSURE_UNKNOWN } from './exposureClass'

const ANALYSIS_ZOOM = 13 // ~14 m cells; a 3x3 tile window gives ~3.7 km of margin
// Close-up analysis: ~7 m cells (about the resolution of the USGS source data here).
// A 5x5 tile window keeps ~4.9 km of margin so long paths from distant ridges still reach.
const FINE_ZOOM = 14
const RADIUS: Record<number, number> = { 14: 2 } // tiles each side of centre; default 1

// Coarser grids smooth out steep pitches, so the start-zone threshold drops with
// resolution to keep "30 degrees and up" roughly honest.
const START_THRESHOLD: Record<number, number> = { 14: 30, 13: 30, 12: 27, 11: 25 }
// A start zone needs enough steep ground around it. This drops isolated steep cells like
// road cuts and creek banks that can't produce a real slide.
//   z ≤ 13: at least 3 of the 8 neighbours steep.
//   z 14:   at least 40% of a 5x5 (~36 m) box steep.
const MIN_STEEP_NEIGHBOURS = 3

async function mosaic(z: number, x: number, y: number, R: number) {
  const W = TILE * (2 * R + 1)
  const elev = new Float32Array(W * W).fill(NaN)
  const n = 2 ** z
  const offs = Array.from({ length: 2 * R + 1 }, (_, i) => i - R)
  await Promise.all(
    offs.flatMap((dy) =>
      offs.map(async (dx) => {
        const tx = (x + dx + n) % n, ty = y + dy
        if (ty < 0 || ty >= n) return
        try {
          const t = await loadDem(z, tx, ty)
          for (let r = 0; r < TILE; r++) {
            elev.set(t.subarray(r * TILE, (r + 1) * TILE), ((dy + R) * TILE + r) * W + (dx + R) * TILE)
          }
        } catch {
          // Missing tile (e.g. offline at the edge of a downloaded zone): leave as NaN.
          // analyse() marks the ground that depends on it as unknown.
        }
      }),
    ),
  )
  return elev
}

/** Classes for tile (z, x, y) with a 1-cell border: (TILE+2)² values. */
async function analyse(alpha: number, z: number, x: number, y: number): Promise<Analysis> {
  const R = RADIUS[z] ?? 1
  const W = TILE * (2 * R + 1)
  const TAN_ALPHA = Math.tan((alpha * Math.PI) / 180)
  const elev = await mosaic(z, x, y, R)
  if (z >= FINE_ZOOM) smooth(elev, W) // removes resampling texture from the ~10 m source data
  const thr = START_THRESHOLD[z] ?? 28
  const tanThr = Math.tan((thr * Math.PI) / 180)
  const N = W * W
  const cellRow = new Float32Array(W)
  for (let r = 0; r < W; r++) cellRow[r] = pixelSize(z, (y - R) * TILE + r)

  // Steep cells (Horn slope, 1-cell kernel). `grad` is kept for smooth close-up drawing.
  const steep = new Uint8Array(N)
  const gradF = new Float32Array(N)
  for (let r = 1; r < W - 1; r++) {
    const cs = cellRow[r]
    for (let c = 1; c < W - 1; c++) {
      const i = r * W + c
      const a = elev[i - W - 1], b = elev[i - W], cc = elev[i - W + 1]
      const d = elev[i - 1], f = elev[i + 1]
      const g = elev[i + W - 1], h = elev[i + W], ii = elev[i + W + 1]
      const dzdx = (cc + 2 * f + ii - (a + 2 * d + g)) / (8 * cs)
      const dzdy = (g + 2 * h + ii - (a + 2 * b + cc)) / (8 * cs)
      const grad = Math.hypot(dzdx, dzdy)
      gradF[i] = grad
      if (grad >= tanThr) steep[i] = 1 // NaN neighbours make grad NaN, which fails the test
    }
  }
  const start = new Uint8Array(N)
  if (z >= FINE_ZOOM) {
    // Box count via a summed-area table.
    const K = 2, need = Math.ceil(0.4 * (2 * K + 1) ** 2)
    const sat = new Int32Array((W + 1) * (W + 1))
    for (let r = 0; r < W; r++) {
      let row = 0
      for (let c = 0; c < W; c++) {
        row += steep[r * W + c]
        sat[(r + 1) * (W + 1) + c + 1] = sat[r * (W + 1) + c + 1] + row
      }
    }
    for (let r = K; r < W - K; r++) {
      for (let c = K; c < W - K; c++) {
        const i = r * W + c
        if (!steep[i]) continue
        const r0 = r - K, r1 = r + K + 1, c0 = c - K, c1 = c + K + 1
        const n = sat[r1 * (W + 1) + c1] - sat[r0 * (W + 1) + c1] - sat[r1 * (W + 1) + c0] + sat[r0 * (W + 1) + c0]
        if (n >= need) start[i] = 1
      }
    }
  } else {
    for (let r = 1; r < W - 1; r++) {
      for (let c = 1; c < W - 1; c++) {
        const i = r * W + c
        if (!steep[i]) continue
        const nb = steep[i - W - 1] + steep[i - W] + steep[i - W + 1] + steep[i - 1] + steep[i + 1] +
          steep[i + W - 1] + steep[i + W] + steep[i + W + 1]
        if (nb >= MIN_STEEP_NEIGHBOURS) start[i] = 1
      }
    }
  }

  // Sort valid cells by elevation, highest first. Pack quantised elevation and index
  // into one float64 so the native numeric sort does the work.
  const IDX = 2097152 // 2^21 > 1280²
  let count = 0
  const keys = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const e = elev[i]
    if (e === e) keys[count++] = Math.round((10000 - e) * 64) * IDX + i
  }
  const order = keys.subarray(0, count).sort()

  // Where elevation is missing we can't see start zones. Cells whose own slope test touches a
  // gap, and everything a slide from there could flow down to, can't be called clear.
  const incomplete = count < N
  const unsure = incomplete ? nearGaps(elev, W, GAP_REACH) : null

  const energy = new Float32Array(N).fill(-Infinity)
  // Neighbours in compass order (N, NE, E, SE, S, SW, W, NW) so ±1 means ±45°.
  const RING_R = [-1, -1, 0, 1, 1, 1, 0, -1]
  const RING_C = [0, 1, 1, 1, 0, -1, -1, -1]
  const RING_DIAG = [0, 1, 0, 1, 0, 1, 0, 1]
  for (let k = 0; k < count; k++) {
    const i = order[k] % IDX
    const zi = elev[i]
    if (start[i] && energy[i] < zi) energy[i] = zi
    const e = energy[i]
    const reached = e >= zi, maybe = unsure !== null && unsure[i] === 1
    if (!reached && !maybe) continue // not reached by any slide
    const r = (i / W) | 0, c = i - r * W
    const cs = cellRow[r]
    // Find the steepest-descent direction, then let the slide continue only within
    // ±45° of it. Real slides follow the fall line; letting them spread to every lower
    // neighbour smears runouts sideways across whole hillsides.
    let best = -1, bestDrop = 0
    for (let n = 0; n < 8; n++) {
      const rr = r + RING_R[n], cc = c + RING_C[n]
      if (rr < 0 || rr >= W || cc < 0 || cc >= W) continue
      const drop = (zi - elev[rr * W + cc]) / (RING_DIAG[n] ? Math.SQRT2 : 1)
      if (drop > bestDrop) { bestDrop = drop; best = n }
    }
    if (best < 0) continue // pit or flat: the slide stops here
    for (let dn = -1; dn <= 1; dn++) {
      const n = (best + dn + 8) % 8
      const rr = r + RING_R[n], cc = c + RING_C[n]
      if (rr < 0 || rr >= W || cc < 0 || cc >= W) continue
      const j = rr * W + cc
      if (!(elev[j] < zi)) continue // only flows downhill
      if (maybe) unsure[j] = 1
      if (!reached) continue
      const cand = e - TAN_ALPHA * cs * (RING_DIAG[n] ? Math.SQRT2 : 1)
      if (cand > energy[j]) energy[j] = cand
    }
  }

  // Classify the centre tile plus a 1-cell border (for smooth rendering across tile edges),
  // and keep two continuous fields so close-up rendering can draw smooth contours:
  //   t = how far past the start-zone steepness (tan) a cell is, forced negative where the
  //       cell fails the start-zone area test;  m = slide energy height above the ground (m).
  const P = TILE + 2
  const cls = new Uint8Array(P * P)
  const t = new Int16Array(P * P)
  const m = new Int16Array(P * P)
  for (let r = 0; r < P; r++) {
    for (let c = 0; c < P; c++) {
      const i = (r - 1 + R * TILE) * W + (c - 1 + R * TILE)
      const o = r * P + c
      cls[o] = start[i] ? 2 : energy[i] >= elev[i] ? 1 : unsure?.[i] ? EXPOSURE_UNKNOWN : 0
      const tv = start[i] ? Math.max(gradF[i] - tanThr, 0.002) : Math.min(gradF[i] - tanThr, -0.002)
      t[o] = Math.max(-30000, Math.min(30000, Math.round((tv === tv ? tv : -1) * 10000)))
      const mv = energy[i] - elev[i]
      m[o] = mv === mv ? Math.max(-3000, Math.min(3000, Math.round(mv * 10))) : -3000
    }
  }
  return { cls, t, m, incomplete }
}

/** Reach of the slope and start-zone tests around a cell (smoothing 1 + slope 1 + 5x5 box 2). */
const GAP_REACH = 4

/** 1 for every cell without elevation, or within `reach` cells of one. */
function nearGaps(elev: Float32Array, W: number, reach: number) {
  const rows = new Uint8Array(W * W), out = new Uint8Array(W * W)
  for (let i = 0; i < elev.length; i++) {
    if (elev[i] === elev[i]) continue
    const c = i % W
    rows.fill(1, i - Math.min(c, reach), i + Math.min(W - 1 - c, reach) + 1)
  }
  for (let r = 0; r < W; r++) {
    for (let k = Math.max(0, r - reach); k <= Math.min(W - 1, r + reach); k++) {
      for (let c = 0; c < W; c++) if (rows[k * W + c]) out[r * W + c] = 1
    }
  }
  return out
}

/** 3x3 binomial blur, in place (edges and NaN cells left as they are). */
function smooth(a: Float32Array, W: number) {
  const src = a.slice()
  for (let r = 1; r < W - 1; r++) {
    for (let c = 1; c < W - 1; c++) {
      const i = r * W + c
      const v = (4 * src[i] + 2 * (src[i - 1] + src[i + 1] + src[i - W] + src[i + W]) +
        src[i - W - 1] + src[i - W + 1] + src[i + W - 1] + src[i + W + 1]) / 16
      if (v === v) a[i] = v
    }
  }
}

type Analysis = { cls: Uint8Array; t: Int16Array; m: Int16Array; incomplete: boolean }

/** Keep an analysis with missing tiles only briefly, so it's redone once they can load. */
const RETRY_MS = 15_000

const cache = new Map<string, Promise<Analysis>>()
/** Padded analysis ((TILE+2)²) for an analysis tile. */
function padded(alpha: number, z: number, x: number, y: number) {
  const key = `${alpha}/${z}/${x}/${y}`
  let p = cache.get(key)
  if (!p) {
    p = analyse(alpha, z, x, y)
    const own = p
    const drop = () => { if (cache.get(key) === own) cache.delete(key) }
    p.then((a) => { if (a.incomplete) setTimeout(drop, RETRY_MS) }, drop)
    cache.set(key, p)
    if (cache.size > 64) cache.delete(cache.keys().next().value as string)
  }
  return p
}

/** Classes for the tile itself (TILE²), as used by smart routing. */
async function classes(alpha: number, z: number, x: number, y: number) {
  const p = (await padded(alpha, z, x, y)).cls
  const out = new Uint8Array(TILE * TILE)
  for (let r = 0; r < TILE; r++) out.set(p.subarray((r + 1) * (TILE + 2) + 1, (r + 1) * (TILE + 2) + 1 + TILE), r * TILE)
  return out
}

const TERRAIN: [number, number, number, number] = [214, 25, 40, 235]
const EXPOSED_A: [number, number, number, number] = [255, 140, 0, 225]
const EXPOSED_B: [number, number, number, number] = [255, 140, 0, 70]
const UNKNOWN_A: [number, number, number, number] = [71, 85, 105, 200]
const UNKNOWN_B: [number, number, number, number] = [71, 85, 105, 70]

async function renderTile(alpha: number, z: number, x: number, y: number) {
  const az = z >= FINE_ZOOM ? FINE_ZOOM : Math.min(z, ANALYSIS_ZOOM)
  const dz = z - az
  const ax = x >> dz, ay = y >> dz
  const { cls, t: tf, m: mf, incomplete } = await padded(alpha, az, ax, ay)
  const P = TILE + 2
  const scale = 1 << dz
  const offX = (x - (ax << dz)) * (TILE / scale)
  const offY = (y - (ay << dz)) * (TILE / scale)
  const img = new ImageData(TILE, TILE)
  const d = img.data
  for (let r = 0; r < TILE; r++) {
    // Pixel centre in analysis-cell coordinates (+1 for the border), for bilinear blending.
    const fy = offY + (r + 0.5) / scale - 0.5 + 1
    const r0 = Math.floor(fy), wy = fy - r0
    for (let c = 0; c < TILE; c++) {
      let k: number
      if (scale === 1) {
        k = cls[(r + 1) * P + c + 1]
      } else {
        // Interpolate the continuous fields and draw where they cross zero: boundaries
        // follow the terrain as smooth contours instead of square cells.
        const fx = offX + (c + 0.5) / scale - 0.5 + 1
        const c0 = Math.floor(fx), wx = fx - c0
        const i = r0 * P + c0
        const w00 = (1 - wx) * (1 - wy), w01 = wx * (1 - wy), w10 = (1 - wx) * wy, w11 = wx * wy
        const tv = w00 * tf[i] + w01 * tf[i + 1] + w10 * tf[i + P] + w11 * tf[i + P + 1]
        const mv = w00 * mf[i] + w01 * mf[i + 1] + w10 * mf[i + P] + w11 * mf[i + P + 1]
        k = tv > 0 ? 2 : mv >= 0 ? 1 : 0
        if (!k && cls[Math.round(fy) * P + Math.round(fx)] === EXPOSURE_UNKNOWN) k = EXPOSURE_UNKNOWN
      }
      if (!k) continue
      // Diagonal stripes make "exposed" unmistakable next to solid "terrain".
      // Stripe phase uses global pixel coords so stripes line up across tile edges.
      const stripe = (x * TILE + c + y * TILE + r) % 10 < 4
      const col = k === 2 ? TERRAIN : k === EXPOSURE_UNKNOWN ? (stripe ? UNKNOWN_A : UNKNOWN_B) : stripe ? EXPOSED_A : EXPOSED_B
      const o = (r * TILE + c) * 4
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = col[3]
    }
  }
  const canvas = new OffscreenCanvas(TILE, TILE)
  canvas.getContext('2d')!.putImageData(img, 0, 0)
  return { bitmap: canvas.transferToImageBitmap(), incomplete }
}

async function classAt(alpha: number, lng: number, lat: number, fine = false) {
  const z = fine ? FINE_ZOOM : ANALYSIS_ZOOM
  const n = 2 ** z
  const gx = ((lng + 180) / 360) * n * TILE
  const lr = (lat * Math.PI) / 180
  const gy = ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n * TILE
  const tx = Math.floor(gx / TILE), ty = Math.floor(gy / TILE)
  const { cls } = await padded(alpha, z, tx, ty)
  return cls[(Math.floor(gy - ty * TILE) + 1) * (TILE + 2) + Math.floor(gx - tx * TILE) + 1]
}

export type ExposureRequest =
  | { id: number; kind: 'tile'; alpha: number; z: number; x: number; y: number }
  | { id: number; kind: 'point'; alpha: number; lng: number; lat: number; fine?: boolean }
  | { id: number; kind: 'points'; alpha: number; coords: Float64Array } // [lng0, lat0, lng1, lat1, ...]
  | ({ id: number; kind: 'route' } & AutoRouteRequest)
  | ({ id: number; kind: 'descent' } & DescentRequest)

self.onmessage = async (ev: MessageEvent<ExposureRequest>) => {
  const m = ev.data
  try {
    if (m.kind === 'tile') {
      const { bitmap, incomplete } = await renderTile(m.alpha, m.z, m.x, m.y)
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: m.id, result: { bitmap, incomplete } }, [bitmap])
    } else if (m.kind === 'descent') {
      self.postMessage({ id: m.id, result: await descent(m, classes) })
    } else if (m.kind === 'route') {
      self.postMessage({ id: m.id, result: await autoRoute(m, classes) })
    } else if (m.kind === 'points') {
      const out = new Uint8Array(m.coords.length / 2)
      for (let i = 0; i < out.length; i++) {
        out[i] = await classAt(m.alpha, m.coords[2 * i], m.coords[2 * i + 1]).catch(() => EXPOSURE_UNKNOWN)
      }
      self.postMessage({ id: m.id, cls: out })
    } else {
      self.postMessage({ id: m.id, cls: await classAt(m.alpha, m.lng, m.lat, m.fine) })
    }
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err) })
  }
}

