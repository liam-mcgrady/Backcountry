// Official avalanche danger for every US forecast zone, from the National Avalanche Center's
// public map feed (avalanche.org), which all the local centers publish to. Ratings are shown only
// while the center says they're valid. Kept on the device for use with no signal.
import type { LngLat, RouteSample } from './route'
import { ASPECTS, RATING_COLORS, RATING_NAMES, type AvyForecast, type Rating } from './avyforecast'

const URL_ALL = 'https://api.avalanche.org/v2/public/products/map-layer'
const CACHE = 'avy-zones-v1'
const FRESH_MS = 15 * 60_000

type Ring = LngLat[]
export type Zone = {
  id: number
  name: string
  center: string
  centerId: string
  link: string | null
  tz: string
  offSeason: boolean
  /** 0 = Low … 4 = Extreme; null when the center gives no rating. */
  rating: Rating | null
  /** ISO times the rating covers. */
  start: string | null
  end: string | null
  /** 'warning', 'watch' or another notice the center has out. */
  notice: string | null
  polys: Ring[][]
}
export type ZoneSet = { at: string; zones: Zone[] }

const iso = (t: unknown) => (typeof t === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(t) ? `${t}Z` : null) // the feed's times are UTC without a mark
const https = (u: unknown) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null)

export function parseZones(j: unknown, at: string): ZoneSet {
  const feats = (j as { features?: { id: number; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null }[] })?.features
  if (!Array.isArray(feats) || !feats.length) throw new Error('No forecast zones in the feed')
  const round = (r: unknown[]) => (r as unknown[][]).map(([x, y]) => [+Number(x).toFixed(4), +Number(y).toFixed(4)] as LngLat)
  return {
    at,
    zones: feats.filter((f) => f.geometry && /Polygon$/.test(f.geometry.type)).map((f) => {
      const p = f.properties, g = f.geometry!
      const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as unknown[][][]
      const lvl = Number(p.danger_level)
      return {
        id: f.id, name: String(p.name ?? ''), center: String(p.center ?? ''), centerId: String(p.center_id ?? ''),
        link: https(p.link) ?? https(p.center_link), tz: String(p.timezone || 'America/Denver'), offSeason: p.off_season === true,
        rating: Number.isInteger(lvl) && lvl >= 1 && lvl <= 5 ? ((lvl - 1) as Rating) : null,
        start: iso(p.start_date), end: iso(p.end_date),
        notice: String((p.warning as { product?: unknown } | null)?.product ?? '') || null,
        polys: polys.map((rings) => rings.map(round)),
      }
    }),
  }
}

/** The rating in force now, or why there isn't one. */
export function currentRating(z: Zone, now = new Date()): { rating: Rating } | { rating: null; why: 'none' | 'expired' } {
  if (z.rating == null) return { rating: null, why: 'none' }
  if (!z.start || !z.end || now < new Date(z.start) || now >= new Date(z.end)) return { rating: null, why: 'expired' }
  return { rating: z.rating }
}

const inRing = ([x, y]: LngLat, r: Ring) => {
  let on = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on
  }
  return on
}
export const zoneAt = (set: ZoneSet, p: LngLat): Zone | null =>
  set.zones.find((z) => z.polys.some(([outer, ...holes]) => inRing(p, outer) && !holes.some((h) => inRing(p, h)))) ?? null

// ---- Loading ----------------------------------------------------------------------

let current: ZoneSet | null | undefined // undefined: still loading; null: couldn't load, nothing saved
let busy: Promise<void> | null = null
const subs = new Set<() => void>()
export const getZones = () => current
export function subscribeZones(f: () => void) { subs.add(f); return () => { subs.delete(f) } }

/** Gets the latest ratings, or the ones saved on this device when there's no signal. */
export function refreshZones(): Promise<void> {
  if (current && Date.now() - Date.parse(current.at) < FRESH_MS) return Promise.resolve()
  return (busy ??= (async () => {
    const publish = (z: ZoneSet | null) => { current = z; subs.forEach((f) => f()) }
    const store = 'caches' in globalThis ? await caches.open(CACHE).catch(() => null) : null
    // The saved ones first, so a weak signal never holds up the map or a route check.
    if (!current) {
      const saved = await store?.match(URL_ALL).then((r) => r?.json() as Promise<ZoneSet> | undefined).catch(() => undefined)
      if (saved) publish(saved)
    }
    try {
      const r = await fetch(URL_ALL, { cache: 'no-cache', signal: AbortSignal.timeout(20_000) })
      if (!r.ok) throw new Error(`avalanche.org said ${r.status}`)
      const next = parseZones(await r.json(), new Date().toISOString())
      publish(next)
      await store?.put(URL_ALL, new Response(JSON.stringify(next)))
    } catch { if (!current) publish(null) }
  })().finally(() => { busy = null }))
}

// ---- Words ------------------------------------------------------------------------

const when = (t: string, tz: string) => {
  const o = { weekday: 'short', hour: 'numeric', minute: '2-digit' } as const
  try { return new Date(t).toLocaleString('en-US', { ...o, timeZone: tz, timeZoneName: 'short' }) } catch { return new Date(t).toLocaleString('en-US', o) }
}
/** Some centers name every zone alike ("CAIC zone"); the center's name says more. */
const zoneName = (z: Zone) => (/ zone$/i.test(z.name) || z.name === z.center ? z.center : `${z.name}, ${z.center}`)

export function zoneText(z: Zone, now = new Date()) {
  const c = currentRating(z, now)
  return {
    rating: c.rating,
    head: c.rating != null ? `${RATING_NAMES[c.rating]} avalanche danger (${c.rating + 1} of 5)` : c.why === 'expired' ? 'The last avalanche rating has expired' : 'No avalanche rating right now',
    where: `${zoneName(z)}${c.rating != null ? `. Valid until ${when(z.end!, z.tz)}` : ''}`,
    note: c.rating == null ? 'No rating doesn’t mean it’s safe.' : '',
    notice: !z.notice ? '' : z.notice === 'warning' || z.notice === 'watch' ? `Avalanche ${z.notice} in effect. Read the forecast.` : 'The avalanche center has a special notice out. Read the forecast.',
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const ratingInk = (r: Rating) => (r >= 3 ? '#fff' : '#1a1a1a')

/** For the map's tap card. Nothing outside forecast zones, or in a zone closed for the season. */
export function dangerHTML(set: ZoneSet | null | undefined, p: LngLat, now = new Date()) {
  if (!set) return set === null ? '<div class="dz none">Avalanche danger ratings didn’t load.</div>' : ''
  const z = zoneAt(set, p)
  if (!z) return ''
  const t = zoneText(z, now)
  if (t.rating == null && z.offSeason) return ''
  const style = t.rating != null ? ` style="background:${RATING_COLORS[t.rating]};color:${ratingInk(t.rating)}"` : ''
  return `<div class="dz${t.rating == null ? ' none' : ''}"${style}><b>${t.head}</b>${t.notice ? `<div>${t.notice}</div>` : ''}<div>${esc(t.where)}</div>${t.note ? `<div>${t.note}</div>` : ''}${z.link ? `<a href="${esc(z.link)}" target="_blank" rel="noreferrer">Read the full forecast</a>` : ''}</div>`
}

// ---- Which forecast a planned route gets --------------------------------------------

const isHome = (z: Zone) => z.centerId === 'UAC' && z.name === 'Salt Lake'
/** Well inside the Salt Lake zone's extent, for when the zone outlines never loaded. */
const HOME_BOX = [-111.907, 40.51, -111.478, 40.953]

export type RouteForecast = {
  /** home: all in the Salt Lake zone, so the detailed forecast applies. unknown: the zones didn't load. */
  kind: 'home' | 'other' | 'unknown'
  fc: AvyForecast | null
  zones: Zone[]
  /** Part of the route is in no forecast zone. */
  outside: boolean
  /** Part of the route has no current rating, so no rating may be stated for the whole route. */
  partial: boolean
}

/**
 * The detailed forecast is only for the Salt Lake mountains. Anywhere else the route is checked
 * against the highest official rating it crosses, with every slope counted as a possible problem.
 */
export function forecastForRoute(fc: AvyForecast | null, samples: Pick<RouteSample, 'lng' | 'lat'>[], set: ZoneSet | null | undefined, now = new Date()): RouteForecast {
  if (!set) {
    const [w, s, e, n] = HOME_BOX
    const near = samples.every((p) => p.lng > w && p.lng < e && p.lat > s && p.lat < n)
    return { kind: near ? 'home' : 'unknown', fc: near ? fc : null, zones: [], outside: false, partial: !near }
  }
  const zones: Zone[] = []
  let outside = false
  for (const p of samples) {
    const z = zoneAt(set, [p.lng, p.lat])
    if (!z) outside = true
    else if (!zones.includes(z)) zones.push(z)
  }
  if (!outside && zones.length && zones.every(isHome)) return { kind: 'home', fc, zones, outside, partial: false }
  const base = zones.some(isHome) ? fc : null
  const rated = zones.map((z) => currentRating(z, now).rating).filter((r) => r != null)
  // The Salt Lake part counts as rated when its detailed forecast is loaded.
  const partial = outside || zones.some((z) => currentRating(z, now).rating == null && !(isHome(z) && base))
  if (!base && !rated.length) return { kind: 'other', fc: null, zones, outside, partial }
  const overall = Math.max(base?.overall ?? 0, ...rated) as Rating
  return {
    kind: 'other', zones, outside, partial,
    fc: {
      date: base?.date ?? now.toLocaleDateString('en-CA'), source: base?.source ?? 'nac', issued: base?.issued, official: base?.official,
      overall, bands: (base?.bands ?? []).map((b) => ({ ...b, rating: Math.max(b.rating, overall) as Rating })),
      problems: [...(base?.problems.filter((p) => p.kind !== 'unknown') ?? []), { kind: 'unknown', aspects: [...ASPECTS], bands: ['low', 'mid', 'upper'], steepOnly: false }],
      prefer: { sunny: false, lowAngle: base?.prefer.lowAngle ?? false, sheltered: false },
      uncertain: true, windRising: base?.windRising ?? false, text: base?.text ?? '',
    },
  }
}
