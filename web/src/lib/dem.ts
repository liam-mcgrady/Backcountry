// Elevation tile access and slope math, shared by the main thread and web workers.
// (No MapLibre import here, so workers can use it cheaply.)

export const DEM_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'
export const DEM_MAX_ZOOM = 15
export const TILE = 256
export const kernelStep = (z: number) => (z >= 15 ? 2 : 1)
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
export function pixelSize(z: number, globalRow: number) {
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


/**
 * Slope, aspect and elevation at a fractional pixel position (pixel centres at .5),
 * blending the gradients of the 4 surrounding pixels. Used when zoomed in past the
 * DEM's own resolution so shading is smooth instead of blocky.
 */
export function sampleAt(dem: Elevation, fx: number, fy: number, cellSize: number, step = 1): SlopeAspect & { elev: number } {
  const x = fx - 0.5, y = fy - 0.5
  const c0 = Math.floor(x), r0 = Math.floor(y), wx = x - c0, wy = y - r0
  let gx = 0, gy = 0, el = 0
  for (let k = 0; k < 4; k++) {
    const c = Math.min(TILE - 1, Math.max(0, c0 + (k & 1))), r = Math.min(TILE - 1, Math.max(0, r0 + (k >> 1)))
    const w = (k & 1 ? wx : 1 - wx) * (k >> 1 ? wy : 1 - wy)
    const [dx, dy] = gradientAt(dem, c, r, cellSize, step)
    gx += w * dx; gy += w * dy; el += w * dem[r * TILE + c]
  }
  const slope = (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI
  let aspect = (Math.atan2(-gx, gy) * 180) / Math.PI
  if (aspect < 0) aspect += 360
  return { slope, aspect, elev: el }
}

function gradientAt(dem: Elevation, c: number, r: number, cellSize: number, k: number): [number, number] {
  const at = (cc: number, rr: number) =>
    dem[Math.min(TILE - 1, Math.max(0, rr)) * TILE + Math.min(TILE - 1, Math.max(0, cc))]
  const a = at(c - k, r - k), b = at(c, r - k), cc = at(c + k, r - k)
  const d = at(c - k, r), f = at(c + k, r)
  const g = at(c - k, r + k), h = at(c, r + k), i = at(c + k, r + k)
  return [(cc + 2 * f + i - (a + 2 * d + g)) / (8 * cellSize * k), (g + 2 * h + i - (a + 2 * b + cc)) / (8 * cellSize * k)]
}
