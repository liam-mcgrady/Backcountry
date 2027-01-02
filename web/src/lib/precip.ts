import type { Map as MlMap } from 'maplibre-gl'

/**
 * Precipitation on the map: recent radar (NEXRAD composite, every 5 minutes) followed by the
 * HRRR model's forecast "radar" (simulated reflectivity, every 15 minutes out to 18 hours).
 * Tiles come from the Iowa Environmental Mesonet (Iowa State University): free, no key.
 */
const IEM = 'https://mesonet.agron.iastate.edu'
const TILES = `${IEM}/cache/tile.py/1.0.0`
const RADAR_STEP_MIN = 10
const RADAR_BACK_MIN = 50
const FORECAST_STEP_MIN = 30
const HRRR_MAX_MIN = 1080
const SOURCE_MAXZOOM = 9 // radar resolution is ~1 km; overzoom past this instead of fetching more tiles

export type PrecipFrame = {
  id: string
  layer: string
  kind: 'radar' | 'forecast'
  /** When this frame is valid. */
  valid: Date
}

export const PRECIP_COLORS = ['#04e9e7', '#019ff4', '#0300f4', '#02fd02', '#01c501', '#fdf802', '#fd9500', '#fd0000']

type Meta = { radarValid: Date; hrrrInit: Date | null }

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return r.json() as Promise<T>
}

async function loadMeta(): Promise<Meta> {
  const [radar, hrrr] = await Promise.allSettled([
    json<{ meta: { valid: string } }>(`${IEM}/data/gis/images/4326/USCOMP/n0q_0.json`),
    json<{ model_init_utc: string }>(`${IEM}/data/gis/images/4326/hrrr/refd_0060.json`),
  ])
  if (radar.status !== 'fulfilled') throw new Error('Radar is unavailable right now.')
  return {
    radarValid: new Date(radar.value.meta.valid),
    hrrrInit: hrrr.status === 'fulfilled' ? new Date(hrrr.value.model_init_utc) : null,
  }
}

/** Radar frames from 50 minutes ago up to now, then model forecast frames after now. */
export async function loadPrecipFrames(): Promise<PrecipFrame[]> {
  const { radarValid, hrrrInit } = await loadMeta()
  const frames: PrecipFrame[] = []
  for (let back = RADAR_BACK_MIN; back >= 0; back -= RADAR_STEP_MIN) {
    const suffix = back === 0 ? '' : `-m${String(back).padStart(2, '0')}m`
    frames.push({
      id: `radar${back}`,
      layer: `nexrad-n0q-900913${suffix}`,
      kind: 'radar',
      valid: new Date(radarValid.getTime() - back * 60_000),
    })
  }
  if (hrrrInit) {
    // The newest HRRR run is usually 1–3 hours old, so skip forecast steps that are already past.
    const sinceInit = (radarValid.getTime() - hrrrInit.getTime()) / 60_000
    let m = Math.max(FORECAST_STEP_MIN, Math.ceil((sinceInit + 1) / FORECAST_STEP_MIN) * FORECAST_STEP_MIN)
    for (; m <= HRRR_MAX_MIN; m += FORECAST_STEP_MIN) {
      frames.push({
        id: `hrrr${m}`,
        layer: `hrrr::REFD-F${String(m).padStart(4, '0')}-0`,
        kind: 'forecast',
        valid: new Date(hrrrInit.getTime() + m * 60_000),
      })
    }
  }
  return frames
}

const PREFIX = 'precip-'
const OPACITY = 0.72

function beforeLayer(map: MlMap): string | undefined {
  return ['avalanches', 'tour-line', 'notes'].find((id) => map.getLayer(id))
}

/** Add a frame's layer (invisible) so its tiles start loading. */
function ensureFrame(map: MlMap, f: PrecipFrame) {
  const id = PREFIX + f.id
  if (map.getLayer(id)) return
  map.addSource(id, {
    type: 'raster',
    tiles: [`${TILES}/${f.layer}/{z}/{x}/{y}.png`],
    tileSize: 256,
    maxzoom: SOURCE_MAXZOOM,
    attribution: f.kind === 'radar' ? 'Radar: NWS NEXRAD via Iowa Environmental Mesonet' : 'Forecast: NOAA HRRR via Iowa Environmental Mesonet',
  })
  map.addLayer(
    { id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } },
    beforeLayer(map),
  )
}

/** Show frame `index`, and start loading the next one so playback doesn't stall. */
export function showPrecipFrame(map: MlMap, frames: PrecipFrame[], index: number) {
  const f = frames[index]
  if (!f) return
  ensureFrame(map, f)
  const next = frames[(index + 1) % frames.length]
  if (next) ensureFrame(map, next)
  for (const fr of frames) {
    const id = PREFIX + fr.id
    if (map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', fr.id === f.id ? OPACITY : 0)
  }
}

export function precipFrameLoaded(map: MlMap, f: PrecipFrame | undefined): boolean {
  if (!f) return true
  const id = PREFIX + f.id
  return !map.getSource(id) || map.isSourceLoaded(id)
}

export function clearPrecip(map: MlMap) {
  for (const l of map.getStyle()?.layers ?? []) {
    if (l.id.startsWith(PREFIX)) map.removeLayer(l.id)
  }
  for (const s of Object.keys(map.getStyle()?.sources ?? {})) {
    if (s.startsWith(PREFIX)) map.removeSource(s)
  }
}

export function frameLabel(f: PrecipFrame, now = Date.now()): { when: string; rel: string } {
  const when = f.valid.toLocaleTimeString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  const mins = Math.round((f.valid.getTime() - now) / 60_000)
  const abs = Math.abs(mins)
  const span = abs < 60 ? `${abs} min` : `${Math.floor(abs / 60)}h${abs % 60 ? ` ${abs % 60}m` : ''}`
  const rel = f.kind === 'radar' ? (abs <= 7 ? 'latest radar' : `radar, ${span} ago`) : mins < 0 ? `forecast for ${span} ago` : `forecast, in ${span}`
  return { when, rel }
}

/** How many of a frame's map pictures arrived, and how many failed. */
export type FrameTiles = { ok: number; bad: number }

/** The frame a map event is about, or null when it's about something else. */
export const frameOfSource = (sourceId: unknown) => (typeof sourceId === 'string' && sourceId.startsWith(PREFIX) ? sourceId.slice(PREFIX.length) : null)

/** What to say when what's drawn can't be taken at face value: a missing picture looks just like dry weather. */
export function precipWarning(f: PrecipFrame | undefined, tiles: FrameTiles | undefined, updateFailed: boolean): string {
  const what = f?.kind === 'forecast' ? 'forecast' : 'radar'
  const missing = !tiles?.bad ? '' : tiles.ok ? `Part of this ${what} picture didn’t load.` : `This ${what} picture didn’t load. An empty map doesn’t mean it’s dry.`
  return [missing, f && updateFailed ? 'Couldn’t check for newer radar.' : ''].filter(Boolean).join(' ')
}
