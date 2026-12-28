// Find a place: coordinates, a small list that works with no signal, and OpenStreetMap search.
//
// The online search is Nominatim. Its usage policy asks for no search-as-you-type and at most one
// request a second, so it only runs when the user presses Search.

import { ZONES, planDownload, type BBox, type DownloadPlan } from './offline'
import { EXPOSURE_UNKNOWN } from './exposureClass'

export type Place = {
  name: string
  detail: string
  lng: number
  lat: number
  /** Extent of a larger place (a town, a range), to frame it on the map. */
  bbox?: BBox
  zoom?: number
  /** Something to check before trusting the pin. */
  warn?: string
}

// Nominatim has no entry for the San Juan Mountains in Colorado: it answers with a range in Utah.
const SAN_JUANS: Place = {
  name: 'San Juan Mountains', detail: 'Colorado: Red Mountain Pass, between Silverton and Ouray', lng: -107.712, lat: 37.899, zoom: 12,
}
const town = (name: string, lng: number, lat: number): Place => ({ name, detail: 'Town, Colorado', lng, lat, zoom: 13 })
const BUILT_IN: { place: Place; also?: string }[] = [
  { place: SAN_JUANS, also: 'san juans colorado sanjuan' },
  ...ZONES.map((z) => ({ place: { name: z.name, detail: 'Wasatch, Utah', lng: z.center[0], lat: z.center[1], zoom: z.zoom } })),
  { place: town('Silverton', -107.6644, 37.8115) }, { place: town('Ouray', -107.6714, 38.0228) },
  { place: town('Telluride', -107.8123, 37.9375) }, { place: town('Ophir', -107.8326, 37.8569) },
  { place: town('Rico', -108.0315, 37.6927) }, { place: town('Ridgway', -107.7617, 38.1528) },
  { place: town('Lake City', -107.317, 38.0305) }, { place: town('Creede', -106.9255, 37.8483) },
  { place: town('Durango', -107.8766, 37.2769) }, { place: town('Pagosa Springs', -107.0108, 37.2696) },
]

const place = (lat: number, lng: number, warn?: string): Place | null =>
  Math.abs(lat) <= 85 && Math.abs(lng) <= 180
    ? { name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, detail: 'Coordinates', lat, lng, warn } : null

/** Coordinates in the forms people paste: decimal, degrees-minutes-seconds, or a map link. */
export function parseCoords(input: string): Place | null {
  let s = input.trim()
  if (/^https?:/i.test(s)) {
    try { s = decodeURIComponent(s) } catch { /* use it as it is */ }
    const n = String.raw`(-?\d{1,3}\.\d+)`
    // Google Maps: !3d…!4d… is the pin itself, @… only the middle of the screen.
    const m = s.match(new RegExp(`!3d${n}!4d${n}`)) ?? s.match(new RegExp(`[?&](?:q|ll|query|coordinate|destination)=(?:loc:)?${n},[ +]*${n}`)) ?? s.match(new RegExp(`@${n},${n}`))
    return m ? place(+m[1], +m[2]) : null
  }
  const half = String.raw`([NSEW])?\s*([-+]?\d{1,3}(?:\.\d+)?)\s*(?:°|º|deg)?\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')\s*)?([NSEW])?`
  const m = s.match(new RegExp(`^${half}\\s*[,;\\s]\\s*${half}$`, 'i'))
  if (!m) return null
  const read = (i: number) => {
    const dir = (m[i] ?? m[i + 4] ?? '').toUpperCase(), deg = +m[i + 1]
    const min = +(m[i + 2] ?? 0), sec = +(m[i + 3] ?? 0)
    if (min >= 60 || sec >= 60) return null
    const size = Math.abs(deg) + min / 60 + sec / 3600
    return { v: m[i + 1].startsWith('-') || dir === 'S' || dir === 'W' ? -size : size, dir }
  }
  let a = read(1), b = read(6)
  if (!a || !b) return null
  // Longitude first ("-107.7, 37.9"), as some map tools write it.
  if (/[EW]/.test(a.dir) || /[NS]/.test(b.dir) || (!a.dir && !b.dir && Math.abs(a.v) > 90)) [a, b] = [b, a]
  if (/[EW]/.test(a.dir) || /[NS]/.test(b.dir)) return null
  // "37.9, 107.7": a missing minus sign puts a US cabin in China.
  if (!b.dir && !m[0].includes('+') && b.v > 66 && b.v < 125 && a.v > 24 && a.v < 50) {
    return place(a.v, -b.v, 'Read as west longitude (US), because it had no minus sign. Check that this is the right spot.')
  }
  return place(a.v, b.v)
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\bmt\b/g, 'mount').replace(/[^a-z0-9]+/g, ' ').trim()

/** Places in the app that match every word, best first. Works with no signal. */
export function searchLocal(q: string, peaks: Place[], recent: Place[] = [], limit = 8): Place[] {
  const n = norm(q)
  if (n.length < 2) return []
  const words = n.split(' ')
  const pool = [...recent.map((p) => ({ place: p, also: '' })), ...BUILT_IN, ...peaks.map((p) => ({ place: p, also: '' }))]
  const seen = new Set<string>()
  return pool
    .map(({ place: p, also }) => {
      const name = norm(p.name), all = ` ${name} ${also ?? ''}`
      const score = !words.every((w) => all.includes(` ${w}`)) ? -1 : name === n ? 3 : name.startsWith(n) ? 2 : 1
      return { p, score }
    })
    .filter(({ p, score }) => {
      const k = `${norm(p.name)}|${p.lng.toFixed(2)}|${p.lat.toFixed(2)}`
      if (score < 0 || seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit).map((x) => x.p)
}

let peaksP: Promise<Place[]> | null = null
/** Named peaks and passes shipped with the app (the same file the map labels use). */
export function loadPeaks(): Promise<Place[]> {
  peaksP ??= fetch(`${import.meta.env.BASE_URL}data/peaks.geojson`)
    .then((r) => { if (!r.ok) throw new Error('peaks'); return r.json() })
    .then((j: { features: { geometry: { coordinates: [number, number] }; properties: { name: string; kind: string; ft: number | null } }[] }) =>
      j.features.map((f) => ({
        name: f.properties.name,
        detail: `${{ peak: 'Peak', saddle: 'Pass', ridge: 'Ridge' }[f.properties.kind] ?? 'Place'}${f.properties.ft ? `, ${f.properties.ft.toLocaleString()} ft` : ''}, ${f.geometry.coordinates[0] < -109.05 ? 'Utah' : 'Colorado'}`,
        lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], zoom: 14,
      })))
    .catch(() => { peaksP = null; return [] })
  return peaksP
}

export type NominatimRow = {
  display_name: string; name?: string; lat: string; lon: string; boundingbox: [string, string, string, string]
  type: string; address?: { house_number?: string }
}

/** One Nominatim row as a place. A near miss on an address is flagged, not passed off as the building. */
export function fromNominatim(r: NominatimRow, query: string): Place {
  const parts = r.display_name.split(', ')
  const [s, n, w, e] = r.boundingbox.map(Number)
  const wantsHouse = /^\s*\d+[a-z]?\s+\S/i.test(query)
  // "2634 County Road 361" can come back as 2634 County Road 24: every number asked for must be in the answer.
  const got = new Set(r.display_name.match(/\d+/g) ?? [])
  const wrongNumber = wantsHouse && (!r.address?.house_number || (query.replace(/\b\d{5}(-\d{4})?\s*(,?\s*(usa?|united states))?\s*$/i, '').match(/\d+/g) ?? []).some((n) => !got.has(n)))
  const name = r.name || (r.address?.house_number ? parts.slice(0, 2).join(' ') : parts[0])
  return {
    name, detail: parts.filter((p) => p !== name && p !== 'United States').join(', '), lat: +r.lat, lng: +r.lon,
    bbox: Math.max(n - s, e - w) > 0.004 ? [w, s, e, n] : undefined,
    warn: wrongNumber ? 'This is not the exact address: the house or road number doesn’t match what you typed. Ask for the cabin’s coordinates.' : undefined,
  }
}

/** Search OpenStreetMap by name or address. Call only when the user asks (see the top of this file). */
export async function searchOnline(q: string, signal?: AbortSignal): Promise<Place[]> {
  const p = new URLSearchParams({
    q, format: 'jsonv2', limit: '6', addressdetails: '1', countrycodes: 'us,ca',
    viewbox: '-114.1,42,-102,36.9', // prefer Utah and Colorado; other places still match
  })
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { signal })
  if (!r.ok) throw new Error(`Search failed (${r.status})`)
  return ((await r.json()) as NominatimRow[]).map((x) => fromNominatim(x, q))
}

const RECENT_KEY = 'backcountry.places.v1'
/** Places opened before, kept on this device so the cabin can be found with no signal. */
export function recentPlaces(): Place[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
export function rememberPlace(p: Place) {
  const rest = recentPlaces().filter((x) => x.lng !== p.lng || x.lat !== p.lat)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([p, ...rest].slice(0, 8))) } catch { /* storage full */ }
}

/** The app's automatic runout and danger rating come from Utah stations and forecasts. */
export const inWasatch = (p: { lng: number; lat: number }) => p.lng > -112.2 && p.lng < -110.9 && p.lat > 39.9 && p.lat < 41.4

export function areaAround(p: { lng: number; lat: number }, miles: number): BBox {
  const dLat = miles / 69, dLng = dLat / Math.cos((p.lat * Math.PI) / 180)
  return [p.lng - dLng, p.lat - dLat, p.lng + dLng, p.lat + dLat]
}

/** The spot and two rings around it (330 and 650 ft), so a small clear patch or a pin that is slightly off isn't read as safe ground. */
export function pointsAround(p: { lng: number; lat: number }): [number, number][] {
  const out: [number, number][] = [[p.lng, p.lat]]
  for (const m of [100, 200]) for (let k = 0; k < 16; k++) {
    const t = (k * Math.PI) / 8
    out.push([p.lng + (m * Math.sin(t)) / (111_320 * Math.cos((p.lat * Math.PI) / 180)), p.lat + (m * Math.cos(t)) / 111_320])
  }
  return out
}

/** What the terrain model says about a pin and its surroundings; 0 clear, 1 runout, 2 avalanche terrain, 3 unknown. */
export function exposureSummary(classes: number[]): string {
  const [pin, ...near] = classes, worst = Math.max(0, ...near.filter((c) => c !== EXPOSURE_UNKNOWN))
  const nearby = `there is ${worst === 2 ? 'avalanche terrain' : 'a runout'} within 650 ft`
  if (pin === EXPOSURE_UNKNOWN) return `avalanche data didn’t load for the pin, so don’t assume it’s clear${worst ? `; ${nearby}` : ''}`
  const missing = near.includes(EXPOSURE_UNKNOWN)
  if (missing && !pin && !worst) return 'part of the avalanche data within 650 ft didn’t load, so don’t assume it’s clear'
  const gap = missing ? '; part of the data nearby didn’t load' : ''
  const at = ['the pin itself is clear', 'the pin is in a runout, below avalanche terrain', 'the pin is in avalanche terrain'][pin]
  if (pin >= worst) return pin ? at + gap : 'no avalanche terrain or runouts within 650 ft'
  return `${at}, but ${nearby}${gap}`
}

/** Everything for an area: satellite, topo (contours and names) and elevation, each tile once. */
export function planArea(bbox: BBox): DownloadPlan {
  const urls = new Map<string, DownloadPlan['urls'][number]>()
  for (const id of ['usgs-topo', 'usgs-imagery']) for (const u of planDownload(bbox, id).urls) urls.set(u.url, u)
  return { urls: [...urls.values()] }
}
