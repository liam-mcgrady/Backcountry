// River flow, height and water temperature at USGS gauges, updated about every 15 minutes.
//
// Uses the USGS's current API: the older waterservices.usgs.gov shuts down in February 2027. Without a key it
// allows few requests an hour, so one request covers the whole view and everything is kept for half an hour.

const API = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections'
const STATS = 'https://api.waterdata.usgs.gov/statistics/v0/observationNormals'
const CACHE = 'rivers-v1'
const MIN = 60_000, HOUR = 60 * MIN

/** A reading older than this isn't shown as current. */
export const STALE_MS = 6 * HOUR
const FRESH_MS = 30 * MIN
/** Allows for a phone clock that runs a little slow. Later than this, the time is wrong and so can't be trusted. */
const AHEAD_MS = 30 * MIN
/** Whether a reading from `t` can be shown as current. */
const isCurrent = (t: number, now: number) => now - t <= STALE_MS && t - now <= AHEAD_MS

export type Value = { v: number | null; t: number; series: string; why?: string }
export type Gauge = { id: string; lat: number; lng: number; flow?: Value; height?: Value; tempC?: Value; normal?: Normal }
/** Flows for this date in past years: percentile and cubic feet per second, lowest first. */
export type Normal = { day: string; pct: number[]; cfs: number[]; years: number }
export type Point = { t: number; v: number }

export class BusyError extends Error { constructor() { super('The USGS is limiting requests right now. Try again in an hour.') } }
async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  if (r.status === 429 || r.status === 403) throw new BusyError()
  if (!r.ok) throw new Error(`USGS ${r.status}`)
  return r.json() as Promise<T>
}

type Feature = { properties: Record<string, string | null>; geometry: { coordinates: [number, number] } | null }
const FIELD = { '00060': 'flow', '00065': 'height', '00010': 'tempC' } as const

/** Gauges from the newest reading of each sensor. A gauge can have several for one thing: the newest wins. */
export function parseLatest(features: Feature[]): Gauge[] {
  const by = new Map<string, Gauge>()
  for (const f of features) {
    const p = f.properties, key = FIELD[p.parameter_code as keyof typeof FIELD]
    if (!key || !f.geometry || !p.monitoring_location_id || !p.time) continue
    const g = by.get(p.monitoring_location_id) ?? { id: p.monitoring_location_id, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }
    const v = p.value == null || p.value === '' || !Number.isFinite(+p.value) ? null : +p.value
    const t = Date.parse(p.time)
    if (!g[key] || t > g[key].t) g[key] = { v, t, series: p.time_series_id ?? '', ...(p.qualifier ? { why: p.qualifier } : {}) }
    by.set(g.id, g)
  }
  return [...by.values()]
}

type StatsFeature = { properties: { monitoring_location_id: string; data: { parent_time_series_id: string; values: { values: (string | null)[]; percentiles: string[]; sample_count: number }[] }[] } }
export function parseNormals(features: StatsFeature[], day: string): Map<string, Normal> {
  const out = new Map<string, Normal>()
  for (const f of features) {
    // The longest record, when a gauge has more than one.
    const best = f.properties.data.flatMap((d) => d.values).sort((a, b) => b.sample_count - a.sample_count)[0]
    if (!best) continue
    const pairs = best.percentiles.map((p, i) => [+p, best.values[i] == null ? NaN : Number(best.values[i])]).filter((x) => Number.isFinite(x[1])).sort((a, b) => a[0] - b[0])
    if (pairs.length) out.set(f.properties.monitoring_location_id, { day, pct: pairs.map((x) => x[0]), cfs: pairs.map((x) => x[1]), years: best.sample_count })
  }
  return out
}

export type Level = 'much-low' | 'low' | 'normal' | 'high' | 'much-high'
export const LEVELS: Record<Level, { words: string; color: string }> = {
  'much-low': { words: 'Much lower than usual', color: '#b45309' },
  low: { words: 'Lower than usual', color: '#f59e0b' },
  normal: { words: 'About usual', color: '#16a34a' },
  high: { words: 'Higher than usual', color: '#2563eb' },
  'much-high': { words: 'Much higher than usual', color: '#6d28d9' },
}
const MIN_YEARS = 10
/** How today's flow compares with the same date in past years, in the USGS's own bands. */
export function levelOf(cfs: number, n: Normal | undefined): Level | null {
  if (!n || n.years < MIN_YEARS || cfs < 0) return null
  const at = (p: number) => { const i = n.pct.indexOf(p); return i < 0 ? null : n.cfs[i] }
  const p10 = at(10), p25 = at(25), p75 = at(75), p90 = at(90)
  if (p10 == null || p25 == null || p75 == null || p90 == null) return null
  return cfs < p10 ? 'much-low' : cfs < p25 ? 'low' : cfs <= p75 ? 'normal' : cfs <= p90 ? 'high' : 'much-high'
}

const current = (v: Value | undefined, now: number) => (v && v.v != null && isCurrent(v.t, now) ? v.v : null)
export const flowNow = (g: Gauge, now = Date.now()) => current(g.flow, now)
export const tempF = (g: Gauge, now = Date.now()) => { const c = current(g.tempC, now); return c == null ? null : Math.round(c * 1.8 + 32) }

// ---- Loading ----------------------------------------------------------------------

export type Box = [west: number, south: number, east: number, north: number]
const inside = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3]
/** Wider than the view and on half degrees, so small moves need no new request. */
export const padBox = ([w, s, e, n]: Box): Box => {
  const px = (e - w) * 0.25, py = (n - s) * 0.25
  return [Math.floor((w - px) * 2) / 2, Math.floor((s - py) * 2) / 2, Math.ceil((e + px) * 2) / 2, Math.ceil((n + py) * 2) / 2]
}

const store = async () => ('caches' in globalThis ? caches.open(CACHE).catch(() => null) : null)
const saved = async <T,>(key: string): Promise<T | null> => (await (await store())?.match(key).then((r) => r?.json() as Promise<T> | undefined).catch(() => undefined)) ?? null
const keep = async (key: string, v: unknown) => { await (await store())?.put(key, new Response(JSON.stringify(v))).catch(() => {}) }

let gauges: Map<string, Gauge> | null = null
let done: { box: Box; at: number }[] = []
const MAX_SAVED = 1500

/** For tests. */
export const resetRivers = () => { gauges = null; done = [] }
export async function knownGauges(): Promise<Gauge[]> {
  gauges ??= new Map(((await saved<Gauge[]>(`${API}/saved`)) ?? []).map((g) => [g.id, g]))
  return [...gauges.values()]
}

const today = (now: number) => { const d = new Date(now); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Gauges in and around a view. Falls back to the ones already known; `error` says why they aren't fresh. */
export async function loadGauges(view: Box, now = Date.now()): Promise<{ gauges: Gauge[]; error?: string }> {
  await knownGauges()
  const all = gauges!
  let error: string | undefined
  if (!done.some((d) => now - d.at < FRESH_MS && inside(view, d.box))) {
    const box = padBox(view)
    try {
      const q = new URLSearchParams({
        f: 'json', bbox: box.join(','), parameter_code: '00060,00065,00010', limit: '5000', time: `${new Date(now - 48 * HOUR).toISOString().slice(0, 19)}Z/..`,
        properties: 'monitoring_location_id,parameter_code,time,value,qualifier,time_series_id',
      })
      const got = parseLatest((await get<{ features: Feature[] }>(`${API}/latest-continuous/items?${q}`)).features)
      for (const g of got) all.set(g.id, { ...g, normal: all.get(g.id)?.normal })
      done = [...done.filter((d) => now - d.at < FRESH_MS), { box, at: now }]
      await addNormals(got.map((g) => all.get(g.id)!), today(now))
      while (all.size > MAX_SAVED) all.delete(all.keys().next().value!)
      void keep(`${API}/saved`, [...all.values()])
    } catch (e) { error = e instanceof BusyError ? e.message : 'River gauges didn’t load.' }
  }
  return { gauges: [...all.values()], error }
}

async function addNormals(list: Gauge[], day: string) {
  const need = list.filter((g) => g.flow && g.normal?.day !== day)
  for (let i = 0; i < need.length; i += 80) {
    const some = need.slice(i, i + 80)
    const q = new URLSearchParams({ parameter_code: '00060', start_date: day, end_date: day, computation_type: 'percentile' })
    for (const g of some) q.append('monitoring_location_id', g.id)
    // Without these, flows still show, just without a comparison. Yesterday's normal would be wrong to keep for long.
    const n = await get<{ features: StatsFeature[] }>(`${STATS}?${q}`).then((r) => parseNormals(r.features, day)).catch(() => null)
    for (const g of some) g.normal = n?.get(g.id)
  }
}

export type GaugeDetail = { name: string; ft: number | null; flow: Point[]; fetched: number }
export async function gaugeDetail(g: Gauge): Promise<GaugeDetail | null> {
  const key = `${API}/detail/${g.id}`
  const old = await saved<GaugeDetail>(key)
  if (old && Date.now() - old.fetched < FRESH_MS) return old
  try {
    type Site = { features: { properties: { monitoring_location_name: string; altitude: number | null } }[] }
    const [site, series] = await Promise.all([
      old ? null : get<Site>(`${API}/monitoring-locations/items?f=json&id=${g.id}&properties=monitoring_location_name,altitude&skipGeometry=true`),
      g.flow?.series ? get<{ features: { properties: { time: string; value: string | null } }[] }>(`${API}/continuous/items?f=json&time_series_id=${g.flow.series}&time=P7D&limit=3000&properties=time,value&skipGeometry=true`) : { features: [] },
    ])
    const p = site?.features[0]?.properties
    const out: GaugeDetail = {
      name: old?.name ?? riverName(p?.monitoring_location_name ?? g.id), ft: old ? old.ft : p?.altitude ?? null, fetched: Date.now(),
      flow: series.features.filter((f) => f.properties.value != null && Number.isFinite(+f.properties.value)).map((f) => ({ t: Date.parse(f.properties.time), v: +f.properties.value! })).sort((a, b) => a.t - b.t),
    }
    void keep(key, out)
    return out
  } catch { return old }
}

// ---- Words ------------------------------------------------------------------------

/** "PROVO RIVER NEAR CHARLESTON, UT" to "Provo River near Charleston, UT". */
export function riverName(s: string) {
  if (s !== s.toUpperCase()) return s
  return s.toLowerCase().replace(/[a-z0-9']+/g, (w, i: number) => (i && /^(near|at|above|below|blw|abv|nr|ab|bl|of|the|and|to|in|on|from)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .replace(/, ([A-Za-z]{2})\.?$/, (_, st: string) => `, ${st.toUpperCase()}`)
}
export const cfsWords = (v: number) => `${v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? Math.round(v) : +v.toFixed(1)}`
const ago = (t: number, now: number) => { const m = Math.round((now - t) / MIN); return m < -30 ? 'marked with a future time' : m < 2 ? 'just now' : m < 90 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago` }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Percent change from `hours` before the newest reading, or null without a reading close to that time. */
export function change(s: Point[], hours: number): number | null {
  const last = s.at(-1)
  if (!last) return null
  const want = last.t - hours * HOUR
  const near = s.reduce((a, b) => (Math.abs(b.t - want) < Math.abs(a.t - want) ? b : a))
  return Math.abs(near.t - want) <= 45 * MIN && near.v > 0 ? Math.round(((last.v - near.v) / near.v) * 100) : null
}
const pct = (n: number | null) => (n == null ? '–' : n > 0 ? `+${n}%` : n < 0 ? `−${-n}%` : 'steady')

/** A quarter more water in 3 hours. Small creeks jitter, so it also takes 10 cfs. */
export function risingFast(s: Point[]): number | null {
  const c = change(s, 3), last = s.at(-1)
  return c != null && last && c >= 25 && last.v - last.v / (1 + c / 100) >= 10 ? c : null
}
export const WARM_F = 68
export const COLD_F = 50

function line(s: Point[], w = 236, h = 48) {
  if (s.length < 20) return ''
  const t0 = s[0].t, t1 = s[s.length - 1].t, vs = s.map((p) => p.v), hi = Math.max(...vs), lo = Math.min(...vs), mid = (hi + lo) / 2, span = Math.max(hi - lo, mid * 0.2, 1)
  const step = Math.ceil(s.length / 240)
  const d = s.filter((_, i) => i % step === 0 || i === s.length - 1).map((p, i) => `${i ? 'L' : 'M'}${(((p.t - t0) / (t1 - t0)) * w).toFixed(1)},${(h / 2 - ((p.v - mid) / span) * (h - 8)).toFixed(1)}`).join('')
  return `<svg class="snow-line" viewBox="0 0 ${w} ${h}" role="img" aria-label="Flow over the last week, between ${cfsWords(lo)} and ${cfsWords(hi)} cubic feet per second"><path d="${d}"/></svg>`
}

const WHY: [RegExp, string][] = [[/ICE/i, 'the gauge is iced up'], [/EQUIP|MAINT|EQP|MNT/i, 'the gauge is being repaired'], [/DRY/i, 'the channel is dry']]

/** The card for a tapped gauge. `detail` is undefined while it loads, null if it didn't. */
export function gaugeHTML(g: Gauge, detail: GaugeDetail | null | undefined, now = Date.now()) {
  const flow = flowNow(g, now), f = tempF(g, now), height = current(g.height, now)
  const level = flow == null ? null : levelOf(flow, g.normal)
  const s = detail?.flow ?? []
  const fresh = s.length > 0 && isCurrent(s[s.length - 1].t, now)
  const up = fresh ? risingFast(s) : null
  const why = WHY.find(([r]) => r.test(g.flow?.why ?? ''))?.[1]
  const med = g.normal && g.normal.years >= MIN_YEARS ? g.normal.cfs[g.normal.pct.indexOf(50)] : undefined
  const num = g.id.replace(/^USGS-/, '')
  return `<div class="pt snow-pop"><b>${esc(detail?.name ?? 'River gauge')}</b><div class="muted">USGS gauge${detail?.ft != null ? `, ${Math.round(detail.ft).toLocaleString()} ft` : ''}</div>
    ${up != null ? `<div class="river-warn"><b>Rising fast: up ${up}% in 3 hours.</b> Get out of the water and off gravel bars.</div>` : ''}
    ${flow != null ? `<div class="snow-big">${cfsWords(flow)} <span>cubic feet per second, ${ago(g.flow!.t, now)}</span></div>`
      : g.flow ? `<div>No current flow${why ? `: ${why}` : ''}. Last report ${ago(g.flow.t, now)}.</div>` : '<div>This gauge doesn’t measure flow.</div>'}
    ${level ? `<div><span class="tag" style="background:${LEVELS[level].color};color:#fff">${LEVELS[level].words}</span>${med != null ? ` Usually ${cfsWords(med)} on this date (${g.normal!.years} years)` : ''}</div>` : flow != null ? '<div class="muted">No past record to compare with.</div>' : ''}
    ${fresh ? `<div class="snow-chg"><span>3 h <b>${pct(change(s, 3))}</b></span><span>24 h <b>${pct(change(s, 24))}</b></span><span>3 days <b>${pct(change(s, 72))}</b></span></div>${line(s)}` : g.flow && flow != null ? `<div class="muted">${detail === undefined ? 'Loading the last 7 days…' : 'The last 7 days didn’t load, so a fast rise wouldn’t show here.'}</div>` : ''}
    ${height != null ? `<div>Gauge height <b>${height.toFixed(1)} ft</b> (not the depth)</div>` : ''}
    ${f != null ? `<div>Water <b>${f}°F</b>${f >= WARM_F ? '. Warm for trout: they may not survive being released.' : f <= COLD_F ? '. Cold enough that falling in can take your breath and strength within minutes.' : ''}</div>` : ''}
    <details><summary>Is it safe to wade?</summary><p>A gauge can’t tell you. Below a dam, water can rise suddenly with no rain. Water upstream or downstream of the gauge can be very different.</p><p>Check where you’ll cross: multiply the depth in feet by the speed in feet per second (how far a stick drifts in one second). Some stream survey crews won’t wade at 10 or more, and they’re trained, so stay well under it.</p></details>
    <a href="https://waterdata.usgs.gov/monitoring-location/USGS-${encodeURIComponent(num)}/" target="_blank" rel="noreferrer">Gauge page</a></div>`
}
