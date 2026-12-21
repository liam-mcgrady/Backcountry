// Terrain analysis computed in the browser from Terrarium-encoded elevation tiles
// (AWS Open Data "Terrain Tiles", sourced from USGS 3DEP in the US).
//
// Slope and aspect use Horn's method on a 3x3 neighbourhood. Because the work
// happens client-side on cached elevation tiles, these layers also work offline.

import { addProtocol } from 'maplibre-gl'

import {
  DEM_MAX_ZOOM, TILE, kernelStep, loadDem, pixelSize, sampleAt, slopeAspectAt,
} from './dem'

export { DEM_URL, DEM_MAX_ZOOM, demTileUrl, loadDem, slopeAspectAt } from './dem'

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
      const { slope, aspect } = scale === 1
        ? slopeAspectAt(dem, c, r, cell, kernelStep(sz))
        : sampleAt(dem, offX + (c + 0.5) / scale, offY + (r + 0.5) / scale, cell, kernelStep(sz))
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

// ---- Terrain filter ("match the forecast") --------------------------------

/** Elevation bands like the UAC rose for the central Wasatch (approximate). */
export const ELEVATION_BANDS = [
  { id: 'low', label: 'Below 8,000′', min: -1e9, max: 8000 },
  { id: 'mid', label: '8,000–9,500′', min: 8000, max: 9500 },
  { id: 'upper', label: 'Above 9,500′', min: 9500, max: 1e9 },
] as const

export type TerrainFilter = { minSlope: number; maxSlope: number; aspects: number; bands: number }

export const filterTiles = (f: TerrainFilter) => [`match://${f.minSlope}/${f.maxSlope}/${f.aspects}/${f.bands}/{z}/{x}/{y}`]

async function renderMatch(f: TerrainFilter, z: number, x: number, y: number, signal: AbortSignal) {
  const out = new ImageData(TILE, TILE)
  const data = out.data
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
      const s = scale === 1
        ? { ...slopeAspectAt(dem, c, r, cell, kernelStep(sz)), elev: dem[r * TILE + c] }
        : sampleAt(dem, offX + (c + 0.5) / scale, offY + (r + 0.5) / scale, cell, kernelStep(sz))
      const eleFt = s.elev * 3.28084
      let bandOk = false
      ELEVATION_BANDS.forEach((b, i) => { if (f.bands & (1 << i) && eleFt >= b.min && eleFt < b.max) bandOk = true })
      if (!bandOk) continue
      const { slope, aspect } = s
      if (slope < f.minSlope || slope >= f.maxSlope) continue
      const ai = ASPECTS.indexOf(aspectName(aspect))
      if (!(f.aspects & (1 << ai))) continue
      const o = (r * TILE + c) * 4
      data[o] = 0; data[o + 1] = 214; data[o + 2] = 255; data[o + 3] = 215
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
  addProtocol('match', async (params, abort) => {
    const [minSlope, maxSlope, aspects, bands, z, x, y] = params.url.split('://')[1].split('/').map(Number)
    return { data: await renderMatch({ minSlope, maxSlope, aspects, bands }, z, x, y, abort.signal) }
  })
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
