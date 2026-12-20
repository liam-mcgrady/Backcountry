// Terrain analysis computed in the browser from Terrarium-encoded elevation tiles
// (AWS Open Data "Terrain Tiles", sourced from USGS 3DEP in the US).
//
// Slope and aspect use Horn's method on a 3x3 neighbourhood. Because the work
// happens client-side on cached elevation tiles, these layers also work offline.

import { addProtocol } from 'maplibre-gl'

export const DEM_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'
export const DEM_MAX_ZOOM = 15
const TILE = 256
const kernelStep = (z: number) => (z >= 15 ? 2 : 1)
const EARTH_CIRCUMFERENCE = 40075016.686

export function demTileUrl(z: number, x: number, y: number) {
  return DEM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
}

/** Decoded elevation tile: metres, row-major, TILE x TILE. */
export type Elevation = Float32Array

const demCache = new Map<string, Promise<Elevation>>()

export function loadDem(z: number, x: number, y: number, signal?: AbortSignal): Promise<Elevation> {
  const key = `${z}/${x}/${y}`
  let p = demCache.get(key)
  if (!p) {
    p = fetchDem(z, x, y, signal)
    p.catch(() => demCache.delete(key))
    demCache.set(key, p)
    if (demCache.size > 256) demCache.delete(demCache.keys().next().value as string)
  }
  return p
}

async function fetchDem(z: number, x: number, y: number, signal?: AbortSignal): Promise<Elevation> {
  const res = await fetch(demTileUrl(z, x, y), { signal, mode: 'cors' })
  if (!res.ok) throw new Error(`DEM tile ${z}/${x}/${y}: ${res.status}`)
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  })
  const canvas = new OffscreenCanvas(TILE, TILE)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  const px = ctx.getImageData(0, 0, TILE, TILE).data
  const out = new Float32Array(TILE * TILE)
  for (let i = 0; i < out.length; i++) {
    out[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768
  }
  return out
}

/** Ground size of one pixel (metres) at a given global pixel row. */
function pixelSize(z: number, globalRow: number) {
  const n = Math.PI * (1 - (2 * globalRow) / (TILE * 2 ** z))
  const lat = Math.atan(Math.sinh(n))
  return (EARTH_CIRCUMFERENCE * Math.cos(lat)) / (TILE * 2 ** z)
}

export type SlopeAspect = { slope: number; aspect: number }

/**
 * Horn's method at pixel (c, r). Edge pixels clamp to the tile. `step` widens the
 * kernel: z15 terrain tiles are upsampled from ~10 m USGS data, so a 1-pixel kernel
 * picks up resampling texture; step 2 (~7 m baseline) gives a cleaner map.
 */
export function slopeAspectAt(dem: Elevation, c: number, r: number, cellSize: number, step = 1): SlopeAspect {
  const k = step
  const at = (cc: number, rr: number) =>
    dem[Math.min(TILE - 1, Math.max(0, rr)) * TILE + Math.min(TILE - 1, Math.max(0, cc))]
  const a = at(c - k, r - k), b = at(c, r - k), cc = at(c + k, r - k)
  const d = at(c - k, r), f = at(c + k, r)
  const g = at(c - k, r + k), h = at(c, r + k), i = at(c + k, r + k)
  const dzdx = (cc + 2 * f + i - (a + 2 * d + g)) / (8 * cellSize * k) // rising toward east
  const dzdy = (g + 2 * h + i - (a + 2 * b + cc)) / (8 * cellSize * k) // rising toward south
  const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI
  // Aspect = compass direction the slope faces (downhill), degrees clockwise from north.
  let aspect = (Math.atan2(-dzdx, dzdy) * 180) / Math.PI
  if (aspect < 0) aspect += 360
  return { slope, aspect }
}

// ---- Colour ramps -------------------------------------------------------

/** Slope-angle shading, standard avalanche-terrain breaks. */
export const SLOPE_CLASSES: { min: number; color: [number, number, number]; label: string }[] = [
  { min: 27, color: [242, 230, 0], label: '27–29°' },
  { min: 30, color: [245, 184, 0], label: '30–31°' },
  { min: 32, color: [240, 128, 0], label: '32–34°' },
  { min: 35, color: [230, 50, 0], label: '35–39°' },
  { min: 40, color: [190, 0, 20], label: '40–44°' },
  { min: 45, color: [140, 0, 170], label: '45–49°' },
  { min: 50, color: [40, 20, 90], label: '50°+' },
]

function slopeColor(s: number): [number, number, number] | null {
  let col: [number, number, number] | null = null
  for (const k of SLOPE_CLASSES) if (s >= k.min) col = k.color
  return col
}

export const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const
export const ASPECT_COLORS: Record<(typeof ASPECTS)[number], [number, number, number]> = {
  N: [30, 80, 220],
  NE: [40, 170, 220],
  E: [60, 190, 90],
  SE: [190, 220, 40],
  S: [240, 200, 30],
  SW: [240, 120, 30],
  W: [220, 50, 50],
  NW: [150, 60, 200],
}

export function aspectName(deg: number) {
  return ASPECTS[Math.round(deg / 45) % 8]
}

// ---- Tile rendering -----------------------------------------------------

type Mode = 'slope' | 'aspect'

async function renderTile(mode: Mode, z: number, x: number, y: number, signal: AbortSignal) {
  const out = new ImageData(TILE, TILE)
  const data = out.data
  // Above the DEM's max zoom, sample the parent tile (MapLibre normally overzooms,
  // but we guard anyway).
  const dz = Math.max(0, z - DEM_MAX_ZOOM)
  const sz = z - dz, sx = x >> dz, sy = y >> dz
  const dem = await loadDem(sz, sx, sy, signal)
  const scale = 1 << dz
  const offX = (x - (sx << dz)) * (TILE / scale)
  const offY = (y - (sy << dz)) * (TILE / scale)
  for (let r = 0; r < TILE; r++) {
    const sr = Math.floor(offY + r / scale)
    const cell = pixelSize(sz, sy * TILE + sr)
    for (let c = 0; c < TILE; c++) {
      const sc = Math.floor(offX + c / scale)
      const { slope, aspect } = slopeAspectAt(dem, sc, sr, cell, kernelStep(sz))
      const o = (r * TILE + c) * 4
      if (mode === 'slope') {
        const col = slopeColor(slope)
        if (!col) continue
        data[o] = col[0]; data[o + 1] = col[1]; data[o + 2] = col[2]; data[o + 3] = 255
      } else {
        if (slope < 10) continue // flat ground has no meaningful aspect
        const col = ASPECT_COLORS[aspectName(aspect)]
        data[o] = col[0]; data[o + 1] = col[1]; data[o + 2] = col[2]; data[o + 3] = 255
      }
    }
  }
  const canvas = new OffscreenCanvas(TILE, TILE)
  canvas.getContext('2d')!.putImageData(out, 0, 0)
  return createImageBitmap(canvas)
}

let registered = false
export function registerTerrainProtocols() {
  if (registered) return
  registered = true
  for (const mode of ['slope', 'aspect'] as Mode[]) {
    addProtocol(mode, async (params, abort) => {
      const [z, x, y] = params.url.split('://')[1].split('/').map(Number)
      return { data: await renderTile(mode, z, x, y, abort.signal) }
    })
  }
}

// ---- Point query --------------------------------------------------------

export type PointInfo = { elevationM: number; slope: number; aspect: number }

export async function queryPoint(lng: number, lat: number): Promise<PointInfo> {
  const z = DEM_MAX_ZOOM
  const n = 2 ** z
  const gx = ((lng + 180) / 360) * n * TILE
  const latRad = (lat * Math.PI) / 180
  const gy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n * TILE
  const tx = Math.floor(gx / TILE), ty = Math.floor(gy / TILE)
  const c = Math.floor(gx - tx * TILE), r = Math.floor(gy - ty * TILE)
  const dem = await loadDem(z, tx, ty)
  const { slope, aspect } = slopeAspectAt(dem, c, r, pixelSize(z, gy), kernelStep(z))
  return { elevationM: dem[r * TILE + c], slope, aspect }
}
