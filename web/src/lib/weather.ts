/**
 * National Weather Service forecast for a point (api.weather.gov: free, no key, CORS-enabled).
 * The gridded forecast is on a ~2.5 km grid, so it represents an average elevation for that cell.
 */
const API = 'https://api.weather.gov'
const CACHE_KEY = 'backcountry.weather.v1'
const MM_TO_IN = 1 / 25.4
const M_TO_FT = 3.28084
const KMH_TO_MPH = 0.621371

type Series = { uom?: string; values: { validTime: string; value: number | null }[] }

export type Period = {
  name: string
  start: string
  end: string
  isDaytime: boolean
  temperature: number
  windSpeed: string
  windDirection: string
  shortForecast: string
  detailedForecast: string
  /** Forecast snowfall during this period, inches. */
  snowIn: number
  /** Forecast liquid precipitation (water equivalent), inches. */
  precipIn: number
  /** Lowest snow level during this period, feet. */
  snowLevelFt: number | null
  /** Highest gust during this period, mph. */
  gustMph: number | null
}

type RawPeriod = Pick<Period, 'name' | 'isDaytime' | 'temperature' | 'windSpeed' | 'windDirection' | 'shortForecast' | 'detailedForecast'> & {
  startTime: string
  endTime: string
}

export type Alert = { event: string; headline: string; severity: string; description: string; ends: string | null }

export type PointForecast = {
  lat: number
  lng: number
  place: string
  gridElevationFt: number | null
  fetched: string
  updated: string | null
  periods: Period[]
  totals: { h24: number; h48: number; h72: number; all: number; allHours: number }
  alerts: Alert[]
}

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { Accept: 'application/geo+json' } })
  if (!r.ok) throw new Error(r.status === 404 ? 'No NWS forecast for this spot.' : `Weather service error (${r.status}).`)
  return r.json() as Promise<T>
}

/** Parse an ISO 8601 interval like "2026-12-20T13:00:00+00:00/PT5H" or ".../P1DT6H". */
export function parseInterval(s: string): [number, number] {
  const [startStr, dur] = s.split('/')
  const start = Date.parse(startStr)
  const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(dur ?? '')
  const hours = m ? Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 60 : 1
  return [start, start + hours * 3_600_000]
}

/** Sum an accumulation series over [from, to), pro-rating intervals that straddle the window. */
export function sumOver(series: Series | undefined, from: number, to: number): number {
  if (!series) return 0
  let total = 0
  for (const v of series.values) {
    if (v.value == null) continue
    const [a, b] = parseInterval(v.validTime)
    const overlap = Math.min(b, to) - Math.max(a, from)
    if (overlap > 0) total += v.value * (overlap / (b - a))
  }
  return total
}

function extremeOver(series: Series | undefined, from: number, to: number, pick: (a: number, b: number) => number): number | null {
  if (!series) return null
  let out: number | null = null
  for (const v of series.values) {
    if (v.value == null) continue
    const [a, b] = parseInterval(v.validTime)
    if (b > from && a < to) out = out == null ? v.value : pick(out, v.value)
  }
  return out
}

export async function fetchPointForecast(lat: number, lng: number): Promise<PointForecast> {
  const la = lat.toFixed(4), lo = lng.toFixed(4)
  const point = await get<{ properties: {
    forecast: string; forecastGridData: string
    relativeLocation?: { properties: { city: string; state: string } }
  } }>(`${API}/points/${la},${lo}`)
  const p = point.properties
  const [fc, grid, alerts] = await Promise.all([
    get<{ properties: { updateTime?: string; periods: RawPeriod[] } }>(p.forecast),
    get<{ properties: Record<string, unknown> & { elevation?: { value: number } } }>(p.forecastGridData),
    get<{ features: { properties: { event: string; headline: string; severity: string; description: string; ends: string | null; expires: string } }[] }>(
      `${API}/alerts/active?point=${la},${lo}`,
    ).catch(() => ({ features: [] })),
  ])
  const g = grid.properties
  const snow = g.snowfallAmount as Series | undefined
  const qpf = g.quantitativePrecipitation as Series | undefined
  const snowLevel = g.snowLevel as Series | undefined
  const gust = g.windGust as Series | undefined

  const periods: Period[] = fc.properties.periods.map((x) => {
    const a = Date.parse(x.startTime)
    const b = Date.parse(x.endTime)
    const sl = extremeOver(snowLevel, a, b, Math.min)
    const gu = extremeOver(gust, a, b, Math.max)
    return {
      name: x.name,
      start: new Date(a).toISOString(),
      end: new Date(b).toISOString(),
      isDaytime: x.isDaytime,
      temperature: x.temperature,
      windSpeed: x.windSpeed,
      windDirection: x.windDirection,
      shortForecast: x.shortForecast,
      detailedForecast: x.detailedForecast,
      snowIn: sumOver(snow, a, b) * MM_TO_IN,
      precipIn: sumOver(qpf, a, b) * MM_TO_IN,
      snowLevelFt: sl == null ? null : sl * M_TO_FT,
      gustMph: gu == null ? null : gu * KMH_TO_MPH,
    }
  })

  const now = Date.now()
  const lastEnd = snow?.values.length ? parseInterval(snow.values[snow.values.length - 1].validTime)[1] : now
  const inches = (h: number) => sumOver(snow, now, now + h * 3_600_000) * MM_TO_IN
  const rel = p.relativeLocation?.properties
  const out: PointForecast = {
    lat, lng,
    place: rel ? `near ${rel.city}, ${rel.state}` : '',
    gridElevationFt: g.elevation?.value != null ? g.elevation.value * M_TO_FT : null,
    fetched: new Date().toISOString(),
    updated: fc.properties.updateTime ?? null,
    periods,
    totals: {
      h24: inches(24), h48: inches(48), h72: inches(72),
      all: sumOver(snow, now, lastEnd) * MM_TO_IN,
      allHours: Math.max(0, Math.round((lastEnd - now) / 3_600_000)),
    },
    alerts: alerts.features.map((f) => ({
      event: f.properties.event,
      headline: f.properties.headline,
      severity: f.properties.severity,
      description: f.properties.description,
      ends: f.properties.ends ?? f.properties.expires ?? null,
    })),
  }
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(out)) } catch { /* storage full: fine */ }
  return out
}

/** The last forecast fetched, for viewing offline. */
export function cachedForecast(): PointForecast | null {
  try {
    const s = localStorage.getItem(CACHE_KEY)
    return s ? (JSON.parse(s) as PointForecast) : null
  } catch {
    return null
  }
}

export { KMH_TO_MPH, M_TO_FT }
