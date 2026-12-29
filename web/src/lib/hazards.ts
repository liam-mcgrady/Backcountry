// Weather hazards for a day out, from the National Weather Service's hourly grid and official alerts,
// worded for the activity. The limits are the Weather Service's own:
//  - lightning: thunderstorms in the forecast, or a 10%+ chance of thunder (the lowest
//    chance the Storm Prediction Center maps as a thunderstorm area)
//  - heat index 90°F "extreme caution", 103°F "danger" (weather.gov/safety/heat-index)
//  - wind chill -18°F: frostbite in 30 minutes; -32°F: in 10 (NWS wind chill chart)
//  - gusts 46 mph: wind advisory; 58 mph: high wind warning
// Anything the forecast doesn't cover is listed as not checked, never as clear.
import { parseInterval } from './weather'
import type { SportId } from './sport'

const API = 'https://api.weather.gov'
const CACHE = 'hazards-v1'

type V<T> = { validTime: string; value: T | null }[]
type Wx = { weather: string | null }[]
export type NwsAlert = { id: string; event: string; severity: string; start: string | null; end: string | null; description: string; instruction: string }
export type PointWeather = {
  fetched: string
  tz: string
  elevationFt: number | null
  apparentC: V<number>
  thunder: V<number>
  weather: V<Wx>
  gustKmh: V<number>
  /** null: the alerts didn't load. */
  alerts: NwsAlert[] | null
}
export type LatLng = { lat: number; lng: number }

export type Hazard = { kind: 'alert' | 'lightning' | 'wind' | 'heat' | 'cold'; level: 'danger' | 'caution'; title: string; when: string; text: string; more?: string }
export type HazardReport = { hazards: Hazard[]; unchecked: string[]; tz: string }

// ---- Loading ----------------------------------------------------------------------

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { Accept: 'application/geo+json' }, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`weather.gov said ${r.status}`)
  return r.json() as Promise<T>
}

type RawAlert = { id: string; properties: { event: string; severity: string; onset?: string | null; effective?: string | null; ends?: string | null; expires?: string | null; description?: string | null; instruction?: string | null } }
const vals = <T,>(x: unknown) => (((x as { values?: V<T> } | undefined)?.values ?? []) as V<T>)

async function fetchPoint(at: string): Promise<PointWeather> {
  const alertsP = get<{ features: RawAlert[] }>(`${API}/alerts/active?point=${at}`).catch(() => null)
  const p = (await get<{ properties: { forecastGridData: string; timeZone?: string } }>(`${API}/points/${at}`)).properties
  const g = (await get<{ properties: Record<string, unknown> & { elevation?: { value: number | null } } }>(p.forecastGridData)).properties
  const alerts = await alertsP
  return {
    fetched: new Date().toISOString(), tz: p.timeZone ?? 'America/Denver',
    elevationFt: g.elevation?.value != null ? g.elevation.value * 3.28084 : null,
    apparentC: vals<number>(g.apparentTemperature), thunder: vals<number>(g.probabilityOfThunder), weather: vals<Wx>(g.weather), gustKmh: vals<number>(g.windGust),
    alerts: alerts && alerts.features.map(({ id, properties: a }) => ({
      id, event: a.event, severity: a.severity, start: a.onset ?? a.effective ?? null, end: a.ends ?? a.expires ?? null, description: a.description ?? '', instruction: a.instruction ?? '',
    })),
  }
}

/** Forecast for one spot: fresh when there's signal, else the last one saved here. Rounded to about 1 km, so no exact position is sent. */
export async function pointWeather(p: LatLng): Promise<PointWeather | null> {
  const at = `${+p.lat.toFixed(2)},${+p.lng.toFixed(2)}`
  const key = `${API}/hazards/${at}`
  const store = 'caches' in globalThis ? await caches.open(CACHE).catch(() => null) : null
  try {
    const w = await fetchPoint(at)
    await store?.put(key, new Response(JSON.stringify(w))).catch(() => {})
    return w
  } catch {
    return (await store?.match(key).then((r) => r?.json() as Promise<PointWeather> | undefined).catch(() => undefined)) ?? null
  }
}

/** Spots worth checking on a route: both ends, the high point, and enough between them. */
export function routePoints(samples: (LatLng & { ele?: number | null; d: number })[]): LatLng[] {
  if (!samples.length) return []
  const high = samples.reduce((a, b) => ((b.ele ?? -1e9) > (a.ele ?? -1e9) ? b : a))
  const picks = [samples[0], high, samples[samples.length - 1]]
  const total = samples[samples.length - 1].d
  for (let k = 1; k <= 4; k++) picks.push(samples.find((s) => s.d >= (total * k) / 5) ?? samples[0])
  const seen = new Set<string>()
  return picks.filter((p) => { const k = `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`; if (seen.has(k)) return false; seen.add(k); return true }).map(({ lat, lng }) => ({ lat, lng }))
}

// ---- The day ----------------------------------------------------------------------

/** Midnight, `add` days on from now, on the clock where the trip is. */
function midnight(now: Date, add: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now).map((x) => [x.type, +x.value]))
  const guess = Date.UTC(p.year, p.month - 1, p.day + add)
  const off = (t: number) => {
    const q = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(t)).map((x) => [x.type, +x.value]))
    return Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) - t
  }
  const t = guess - off(guess)
  return guess - off(t)
}

/** From now (today) or midnight, to the end of that day. Camping runs on to 8 the next morning. */
export function dayWindow(day: number, sport: SportId, tz: string, now = new Date()): [number, number] {
  return [day === 0 ? now.getTime() : midnight(now, day, tz), midnight(now, day + 1, tz) + (sport === 'camp' ? 8 * 3_600_000 : 0)]
}

// ---- Finding hazards --------------------------------------------------------------

type Span = { from: number; to: number; peak: number }

function spanWhere<T>(v: V<T>, from: number, to: number, hit: (x: T) => number | null, worse: (a: number, b: number) => number): Span | null {
  let s: Span | null = null
  for (const x of v) {
    if (x.value == null) continue
    const [a, b] = parseInterval(x.validTime)
    if (b <= from || a >= to) continue
    const n = hit(x.value)
    if (n == null) continue
    const lo = Math.max(a, from), hi = Math.min(b, to)
    s = s ? { from: Math.min(s.from, lo), to: Math.max(s.to, hi), peak: worse(s.peak, n) } : { from: lo, to: hi, peak: n }
  }
  return s
}

/** Does the series have a value for the whole window? */
export function covers<T>(v: V<T>, from: number, to: number) {
  let at = from
  for (const [a, b] of v.filter((x) => x.value != null).map((x) => parseInterval(x.validTime)).sort((x, y) => x[0] - y[0])) {
    if (a > at + 3_600_000) return false
    at = Math.max(at, b)
    if (at >= to) return true
  }
  return false
}

const join = (all: (Span | null)[], worse: (a: number, b: number) => number) =>
  all.reduce((a, b) => (a && b ? { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), peak: worse(a.peak, b.peak) } : a ?? b), null)

const F = (c: number) => (c * 9) / 5 + 32
const MPH = 0.621371

const LIGHTNING: Record<SportId, string> = {
  ski: 'Be off ridges and summits before then, and away from lone trees.',
  mountaineering: 'Be off ridges and summits before then, and away from lone trees.',
  hike: 'Be off ridges and summits before then, and away from lone trees. Rain miles away can flood a canyon under clear sky: stay out of slot canyons and washes.',
  fish: 'Be out of the water, with your rod down, before then. Rain upstream can raise a river fast.',
  mtb: 'Be off ridges and open ground before then, and away from lone trees. Rain miles away can flood a wash under clear sky.',
  road: 'Plan to be near a building or a car by then. Don’t shelter under a lone tree.',
  camp: 'Don’t camp on a ridge, in the open, under a lone tree or in a wash. A tent gives no protection: go to your car.',
}
const WIND: Record<SportId, string> = {
  ski: 'Strong enough to knock you down on a ridge. Wind also builds slabs that can avalanche.',
  mountaineering: 'Strong enough to knock you down on a ridge. Wind also builds slabs that can avalanche.',
  hike: 'Strong enough to knock you down on a ridge or bring down branches. Stay lower, away from dead trees.',
  fish: 'Can bring down branches and push you off balance while wading.',
  mtb: 'Can push you off line and bring down branches. Stay off exposed ridges.',
  road: 'Can push you into traffic. Pick a sheltered route or another day.',
  camp: 'Can flatten a tent and bring down branches. Pitch away from dead trees.',
}
const HEAT: Record<SportId, string> = {
  ski: '', mountaineering: '', hike: 'Start at dawn and turn around early.', fish: 'Stay shaded when you can.', mtb: 'Ride at dawn, and turn around early.', road: 'Ride at dawn. Road surfaces make it hotter.', camp: 'Pick shade. A closed tent gets much hotter.',
}
const FLOOD = 'Stay out of canyons and washes, and move to higher ground if water rises. Don’t cross moving water: 6 inches can knock you over.'

/** Everything worth knowing in the window, worst first. `points` are the spots checked; null ones didn't load. */
export function findHazards(points: (PointWeather | null)[], sport: SportId, from: number, to: number): HazardReport {
  const ok = points.filter((p) => p != null)
  const tz = ok[0]?.tz ?? 'America/Denver'
  if (!ok.length) return { hazards: [], unchecked: ['anything: the forecast didn’t load'], tz }
  const time = (t: number, day = false) => new Date(t).toLocaleString('en-US', { ...(day ? { weekday: 'short' as const } : {}), hour: 'numeric', minute: '2-digit', timeZone: tz }).replace(':00', '')
  const longer = to - from > 24 * 3_600_000
  const range = (s: Span) => {
    const a = s.from <= from + 60_000, b = s.to >= to - 60_000
    return a && b ? 'The whole time' : a ? `Until ${time(s.to, longer)}` : b ? `From ${time(s.from, longer)}` : `${time(s.from, longer)} to ${time(s.to, longer)}`
  }
  const over = <T,>(f: (p: PointWeather) => V<T>, hit: (x: T) => number | null, worse = Math.max) => join(ok.map((p) => spanWhere(f(p), from, to, hit, worse)), worse)
  const out: Hazard[] = []

  const seen = new Set<string>()
  for (const a of ok.flatMap((p) => p.alerts ?? [])) {
    const s = a.start ? Date.parse(a.start) : -Infinity, e = a.end ? Date.parse(a.end) : Infinity
    const key = `${a.event}|${a.end}`
    if (seen.has(a.id) || seen.has(key) || e <= from) continue // one that starts after this day still shows, with its start
    seen.add(a.id); seen.add(key)
    out.push({
      kind: 'alert', level: / Warning$/.test(a.event) || /^(Severe|Extreme)$/.test(a.severity) ? 'danger' : 'caution', title: a.event,
      when: [s > from ? `From ${time(s, true)}` : '', Number.isFinite(e) ? `${s > from ? 'until' : 'Until'} ${time(e, true)}` : ''].filter(Boolean).join(' '),
      text: /flood/i.test(a.event) ? FLOOD : '', more: [a.description, a.instruction].filter(Boolean).join('\n\n').replace(/([^\n])\n(?=[^\n])/g, '$1 '), // the feed breaks lines at 69 characters
    })
  }

  const storms = join([
    over((p) => p.weather, (w) => (w.some((x) => /thunder/i.test(x.weather ?? '')) ? 0 : null)),
    over((p) => p.thunder, (n) => (n >= 10 ? n : null)),
  ], Math.max)
  if (storms) {
    out.push({
      kind: 'lightning', level: storms.peak >= 50 ? 'danger' : 'caution', title: storms.peak ? `Lightning possible (${Math.round(storms.peak)}% chance)` : 'Thunderstorms in the forecast',
      when: range(storms), text: `${storms.from <= from + 60_000 ? LIGHTNING[sport].replace(/ (before|by) then/, ' now') : LIGHTNING[sport]} If you hear thunder, lightning can already reach you. Wait 30 minutes after the last thunder.`,
    })
  }

  const gust = over((p) => p.gustKmh, (k) => (Math.round(k * MPH) >= 46 ? k * MPH : null))
  if (gust) out.push({ kind: 'wind', level: gust.peak >= 57.5 ? 'danger' : 'caution', title: `Gusts to ${Math.round(gust.peak)} mph`, when: range(gust), text: WIND[sport] })

  const heat = over((p) => p.apparentC, (c) => (Math.round(F(c)) >= 90 ? F(c) : null))
  if (heat) {
    out.push({
      kind: 'heat', level: heat.peak >= 102.5 ? 'danger' : 'caution', title: `Feels like ${Math.round(heat.peak)}°F in the shade`, when: range(heat),
      text: `Full sun can feel up to 15°F hotter. ${HEAT[sport]} Confusion or fainting is heat stroke: call 911 and cool them with water right away.`.replace('  ', ' '),
    })
  }

  const cold = over((p) => p.apparentC, (c) => (Math.round(F(c)) <= -18 ? F(c) : null), Math.min)
  if (cold) {
    out.push({
      kind: 'cold', level: Math.round(cold.peak) <= -32 ? 'danger' : 'caution', title: `Wind chill to ${Math.round(cold.peak)}°F`, when: range(cold),
      text: `Bare skin can get frostbite in ${Math.round(cold.peak) <= -32 ? '10' : '30'} minutes. Cover your face and hands, and check each other’s faces for white patches.`,
    })
  }

  const all = <T,>(f: (p: PointWeather) => V<T>) => ok.every((p) => covers(f(p), from, to))
  const unchecked = [
    ok.length < points.length && `${points.length - ok.length} of ${points.length} spots on the route`,
    ok.some((p) => !p.alerts) && 'official alerts',
    !ok.every((p) => covers(p.thunder, from, to) || covers(p.weather, from, to)) && 'lightning',
    !all((p) => p.gustKmh) && 'wind',
    !all((p) => p.apparentC) && 'heat and cold',
  ].filter((x) => x !== false)
  return { hazards: out.sort((a, b) => +(b.level === 'danger') - +(a.level === 'danger')), unchecked, tz }
}
