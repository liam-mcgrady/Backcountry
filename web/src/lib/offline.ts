// Offline map downloads. Tiles are written straight into the same Cache Storage
// buckets the service worker reads from (see vite.config.ts runtimeCaching), so a
// downloaded zone renders with no signal — including slope/aspect, which are
// computed from the cached elevation tiles.

import { BASEMAPS } from './layers'
import { LAND_ZOOM, landTileUrl } from './land'
import { DEM_MAX_ZOOM, demTileUrl } from './terrain'

export const CACHE_BASEMAP = 'tiles-basemap'
export const CACHE_DEM = 'tiles-dem'
export const CACHE_LAND = 'tiles-land'

export type BBox = [west: number, south: number, east: number, north: number]

export type Zone = { id: string; name: string; bbox: BBox; center: [number, number]; zoom: number }

export const ZONES: Zone[] = [
  { id: 'lcc', name: 'Little Cottonwood', bbox: [-111.8, 40.53, -111.58, 40.6], center: [-111.68, 40.565], zoom: 12.5 },
  { id: 'bcc', name: 'Big Cottonwood', bbox: [-111.8, 40.58, -111.56, 40.68], center: [-111.68, 40.63], zoom: 12.2 },
  { id: 'pc', name: 'Park City Ridgeline', bbox: [-111.62, 40.58, -111.5, 40.7], center: [-111.565, 40.635], zoom: 12.5 },
  { id: 'mill', name: 'Millcreek', bbox: [-111.78, 40.66, -111.6, 40.73], center: [-111.69, 40.695], zoom: 12.5 },
  { id: 'timp', name: 'Sundance / Timpanogos', bbox: [-111.72, 40.33, -111.55, 40.47], center: [-111.635, 40.4], zoom: 12 },
]

const lon2x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z)
const lat2y = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
}

/** `ring`: extra tiles to add on every side, by zoom. */
export function tilesInBBox(bbox: BBox, minZ: number, maxZ: number, ring: (z: number) => number = () => 0): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let z = minZ; z <= maxZ; z++) {
    const x0 = lon2x(bbox[0], z), x1 = lon2x(bbox[2], z)
    const y0 = lat2y(bbox[3], z), y1 = lat2y(bbox[1], z)
    const m = ring(z)
    for (let x = x0 - m; x <= x1 + m; x++) for (let y = Math.max(0, y0 - m); y <= Math.min(2 ** z - 1, y1 + m); y++) out.push([z, x, y])
  }
  return out
}

/** The map that gets saved: the one showing, or USGS Topo when its provider doesn't allow saving. */
export function offlineBase(basemapId: string) {
  const b = BASEMAPS.find((x) => x.id === basemapId)
  if (!b) return BASEMAPS[0] // Natural is drawn from Satellite
  return b.offline ? b : BASEMAPS.find((x) => x.id === 'usgs-topo')!
}

/** Tiles one download may hold: several times the biggest listed zone. Zoomed out, a view is millions. */
export const MAX_TILES = 20_000

/** How many tiles a download would hold, without building the list. */
export function countTiles(bbox: BBox, basemapId: string): number {
  const base = offlineBase(basemapId)
  const count = (maxZ: number, ring: (z: number) => number = () => 0) => {
    let n = 0
    for (let z = 9; z <= maxZ; z++) {
      const m = ring(z), top = Math.max(0, lat2y(bbox[3], z) - m), bottom = Math.min(2 ** z - 1, lat2y(bbox[1], z) + m)
      n += (lon2x(bbox[2], z) - lon2x(bbox[0], z) + 1 + 2 * m) * (bottom - top + 1)
    }
    return n
  }
  return count(base.maxzoom) + count(DEM_MAX_ZOOM, exposureRing) + count(LAND_ZOOM)
}

export type DownloadPlan = { urls: { url: string; cache: string }[] }

// The avalanche exposure analysis (z11 to z14) also reads the tiles around the one it draws, so
// without them the edges of a downloaded area would show as unchecked. See exposure.worker.ts.
const exposureRing = (z: number) => (z === 14 ? 2 : z >= 11 && z <= 13 ? 1 : 0)

export function planDownload(bbox: BBox, basemapId: string): DownloadPlan {
  const urls: DownloadPlan['urls'] = []
  const base = offlineBase(basemapId)
  for (const [z, x, y] of tilesInBBox(bbox, 9, base.maxzoom)) {
    urls.push({
      url: base.tiles.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)),
      cache: CACHE_BASEMAP,
    })
  }
  for (const [z, x, y] of tilesInBBox(bbox, 9, DEM_MAX_ZOOM, exposureRing)) {
    urls.push({ url: demTileUrl(z, x, y), cache: CACHE_DEM })
  }
  for (const [z, x, y] of tilesInBBox(bbox, 9, LAND_ZOOM)) urls.push({ url: landTileUrl(z, x, y), cache: CACHE_LAND })
  return { urls }
}

// Downloads that may still write tiles, so clearOffline() can stop them first. A download keeps
// writing to a cache that was deleted under it, and those tiles can never be read back.
type ActiveDownload = { stop: AbortController; finished: Promise<unknown> }
const active = new Set<ActiveDownload>()
let clearing: Promise<void> | null = null

/** Rejects with an AbortError if clearOffline() removes the tiles before the download finishes. */
export async function runDownload(
  plan: DownloadPlan,
  onProgress: (done: number, total: number, failed: number) => void,
  signal: AbortSignal,
) {
  if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false)
  while (clearing) await clearing.catch(() => {})
  const stop = new AbortController()
  const cancel = () => stop.abort()
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel)
  const work = downloadTiles(plan, onProgress, stop.signal)
  const entry: ActiveDownload = { stop, finished: work.catch(() => {}) }
  active.add(entry)
  try {
    const result = await work
    if (stop.signal.aborted && !signal.aborted) throw new DOMException('Offline data was cleared during the download', 'AbortError')
    return result
  } finally {
    active.delete(entry)
    signal.removeEventListener('abort', cancel)
  }
}

async function downloadTiles(
  plan: DownloadPlan,
  onProgress: (done: number, total: number, failed: number) => void,
  signal: AbortSignal,
) {
  const caches_ = new Map<string, Cache>()
  for (const name of new Set(plan.urls.map((u) => u.cache))) caches_.set(name, await caches.open(name))
  let next = 0, done = 0, failed = 0
  const total = plan.urls.length
  const worker = async () => {
    while (next < total && !signal.aborted) {
      const { url, cache } = plan.urls[next++]
      const c = caches_.get(cache)!
      try {
        if (!(await c.match(url))) {
          const res = await fetch(url, { mode: 'cors', signal })
          if (res.ok) await c.put(url, res)
          else failed++
        }
      } catch {
        if (!signal.aborted) failed++
      }
      done++
      if (done % 10 === 0 || done === total) onProgress(done, total, failed)
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return { done, failed }
}

export async function storageEstimate() {
  const est = await navigator.storage?.estimate?.()
  return est ? { usedMB: (est.usage ?? 0) / 1e6, quotaMB: (est.quota ?? 0) / 1e6 } : null
}

/** Stops any active download, then deletes every downloaded tile. */
export function clearOffline(): Promise<void> {
  clearing ??= (async () => {
    const downloads = [...active]
    for (const d of downloads) d.stop.abort()
    await Promise.all(downloads.map((d) => d.finished))
    await caches.delete(CACHE_BASEMAP)
    await caches.delete(CACHE_DEM)
    await caches.delete(CACHE_LAND)
  })().finally(() => { clearing = null })
  return clearing
}
