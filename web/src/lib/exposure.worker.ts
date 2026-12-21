/// <reference lib="webworker" />
// Avalanche terrain + runout exposure, computed in a web worker.
//
// Classes per cell:
//   2 = AVALANCHE TERRAIN: slopes steep enough to slide (start zones / tracks)
//   1 = EXPOSED: below avalanche terrain, inside a possible runout
//   0 = neither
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

const ANALYSIS_ZOOM = 13 // ~14 m cells; a 3x3 tile window gives ~3.7 km of margin

// Coarser grids smooth out steep pitches, so the start-zone threshold drops with
// resolution to keep "30 degrees and up" roughly honest.
const START_THRESHOLD: Record<number, number> = { 13: 30, 12: 27, 11: 25 }
// A start zone needs at least this many steep neighbours (of 8). This drops isolated
// steep cells like road cuts and creek banks that can't produce a real slide.
const MIN_STEEP_NEIGHBOURS = 3

const W = TILE * 3

async function mosaic(z: number, x: number, y: number) {
  const elev = new Float32Array(W * W).fill(NaN)
  const n = 2 ** z
  await Promise.all(
    [-1, 0, 1].flatMap((dy) =>
      [-1, 0, 1].map(async (dx) => {
        const tx = (x + dx + n) % n, ty = y + dy
        if (ty < 0 || ty >= n) return
        try {
          const t = await loadDem(z, tx, ty)
          for (let r = 0; r < TILE; r++) {
            elev.set(t.subarray(r * TILE, (r + 1) * TILE), ((dy + 1) * TILE + r) * W + (dx + 1) * TILE)
          }
        } catch {
          // Missing tile (e.g. offline at the edge of a downloaded zone): leave as NaN.
        }
      }),
    ),
  )
  return elev
}

async function analyse(alpha: number, z: number, x: number, y: number): Promise<Uint8Array> {
  const TAN_ALPHA = Math.tan((alpha * Math.PI) / 180)
  const elev = await mosaic(z, x, y)
  const thr = START_THRESHOLD[z] ?? 28
  const tanThr = Math.tan((thr * Math.PI) / 180)
  const N = W * W
  const cellRow = new Float32Array(W)
  for (let r = 0; r < W; r++) cellRow[r] = pixelSize(z, (y - 1) * TILE + r)

  // Start zones (Horn slope, 1-cell kernel).
  const steep = new Uint8Array(N)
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
      if (grad >= tanThr) steep[i] = 1 // NaN neighbours make grad NaN, which fails the test
    }
  }
  const start = new Uint8Array(N)
  for (let r = 1; r < W - 1; r++) {
    for (let c = 1; c < W - 1; c++) {
      const i = r * W + c
      if (!steep[i]) continue
      const nb = steep[i - W - 1] + steep[i - W] + steep[i - W + 1] + steep[i - 1] + steep[i + 1] +
        steep[i + W - 1] + steep[i + W] + steep[i + W + 1]
      if (nb >= MIN_STEEP_NEIGHBOURS) start[i] = 1
    }
  }

  // Sort valid cells by elevation, highest first. Pack quantised elevation and index
  // into one float64 so the native numeric sort does the work.
  let count = 0
  const keys = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const e = elev[i]
    if (e === e) keys[count++] = Math.round((10000 - e) * 64) * 1048576 + i
  }
  const order = keys.subarray(0, count).sort()

  const energy = new Float32Array(N).fill(-Infinity)
  // Neighbours in compass order (N, NE, E, SE, S, SW, W, NW) so ±1 means ±45°.
  const RING_R = [-1, -1, 0, 1, 1, 1, 0, -1]
  const RING_C = [0, 1, 1, 1, 0, -1, -1, -1]
  const RING_DIAG = [0, 1, 0, 1, 0, 1, 0, 1]
  for (let k = 0; k < count; k++) {
    const i = order[k] % 1048576
    const zi = elev[i]
    if (start[i] && energy[i] < zi) energy[i] = zi
    const e = energy[i]
    if (e < zi) continue // not reached by any slide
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
      const cand = e - TAN_ALPHA * cs * (RING_DIAG[n] ? Math.SQRT2 : 1)
      if (cand > energy[j]) energy[j] = cand
    }
  }

  // Classify the centre tile.
  const out = new Uint8Array(TILE * TILE)
  for (let r = 0; r < TILE; r++) {
    for (let c = 0; c < TILE; c++) {
      const i = (r + TILE) * W + (c + TILE)
      out[r * TILE + c] = start[i] ? 2 : energy[i] >= elev[i] ? 1 : 0
    }
  }
  return out
}

const cache = new Map<string, Promise<Uint8Array>>()
function classes(alpha: number, z: number, x: number, y: number) {
  const key = `${alpha}/${z}/${x}/${y}`
  let p = cache.get(key)
  if (!p) {
    p = analyse(alpha, z, x, y)
    p.catch(() => cache.delete(key))
    cache.set(key, p)
    if (cache.size > 96) cache.delete(cache.keys().next().value as string)
  }
  return p
}

const TERRAIN: [number, number, number, number] = [214, 25, 40, 235]
const EXPOSED_A: [number, number, number, number] = [255, 140, 0, 225]
const EXPOSED_B: [number, number, number, number] = [255, 140, 0, 70]

async function renderTile(alpha: number, z: number, x: number, y: number) {
  const az = Math.min(z, ANALYSIS_ZOOM)
  const dz = z - az
  const ax = x >> dz, ay = y >> dz
  const cls = await classes(alpha, az, ax, ay)
  const scale = 1 << dz
  const offX = (x - (ax << dz)) * (TILE / scale)
  const offY = (y - (ay << dz)) * (TILE / scale)
  const img = new ImageData(TILE, TILE)
  const d = img.data
  for (let r = 0; r < TILE; r++) {
    const sr = Math.floor(offY + r / scale)
    for (let c = 0; c < TILE; c++) {
      const k = cls[sr * TILE + Math.floor(offX + c / scale)]
      if (!k) continue
      // Diagonal stripes make "exposed" unmistakable next to solid "terrain".
      // Stripe phase uses global pixel coords so stripes line up across tile edges.
      const col = k === 2 ? TERRAIN : (x * TILE + c + y * TILE + r) % 10 < 4 ? EXPOSED_A : EXPOSED_B
      const o = (r * TILE + c) * 4
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = col[3]
    }
  }
  const canvas = new OffscreenCanvas(TILE, TILE)
  canvas.getContext('2d')!.putImageData(img, 0, 0)
  return canvas.transferToImageBitmap()
}

async function classAt(alpha: number, lng: number, lat: number) {
  const z = ANALYSIS_ZOOM
  const n = 2 ** z
  const gx = ((lng + 180) / 360) * n * TILE
  const lr = (lat * Math.PI) / 180
  const gy = ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n * TILE
  const tx = Math.floor(gx / TILE), ty = Math.floor(gy / TILE)
  const cls = await classes(alpha, z, tx, ty)
  return cls[Math.floor(gy - ty * TILE) * TILE + Math.floor(gx - tx * TILE)]
}

export type ExposureRequest =
  | { id: number; kind: 'tile'; alpha: number; z: number; x: number; y: number }
  | { id: number; kind: 'point'; alpha: number; lng: number; lat: number }
  | { id: number; kind: 'points'; alpha: number; coords: Float64Array } // [lng0, lat0, lng1, lat1, ...]
  | ({ id: number; kind: 'route' } & AutoRouteRequest)

self.onmessage = async (ev: MessageEvent<ExposureRequest>) => {
  const m = ev.data
  try {
    if (m.kind === 'tile') {
      const bitmap = await renderTile(m.alpha, m.z, m.x, m.y)
      ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: m.id, bitmap }, [bitmap])
    } else if (m.kind === 'route') {
      self.postMessage({ id: m.id, result: await autoRoute(m, classes) })
    } else if (m.kind === 'points') {
      const out = new Uint8Array(m.coords.length / 2)
      for (let i = 0; i < out.length; i++) {
        out[i] = await classAt(m.alpha, m.coords[2 * i], m.coords[2 * i + 1]).catch(() => 0)
      }
      self.postMessage({ id: m.id, cls: out })
    } else {
      self.postMessage({ id: m.id, cls: await classAt(m.alpha, m.lng, m.lat) })
    }
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err) })
  }
}

