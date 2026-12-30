// Snow on the ground at USDA SNOTEL stations: automatic, hourly, about 900 across the western US and Alaska.
// Depth is measured by a sensor that sometimes misreads, so every depth is the middle of three hourly readings.
// Snow settles, so the change in depth is usually less than what fell: it's never called "new snow".

const API = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data'
const CACHE = 'snow-v1'
const HOUR = 3_600_000

export type Station = { id: string; name: string; lat: number; lng: number; ft: number; tz: number }
export type Reading = { t: number; v: number }
export type StationSnow = {
  fetched: number
  depth: Reading[]
  water: Reading[]
  tempF: Reading[]
  /** Snow water compared with the 1991-2020 median for the date, percent. */
  pctNormal: number | null
}
export type SnowSummary = {
  /** Newest reading, or null when it's too old or missing. */
  depthIn: number | null
  at: number | null
  d24: number | null
  d72: number | null
  d168: number | null
  waterIn: number | null
  water24: number | null
  tempF: number | null
}

/** Older than this, a reading isn't shown as current. */
export const STALE_MS = 12 * HOUR

let list: Promise<Station[]> | null = null
export function loadStations(): Promise<Station[]> {
  return (list ??= fetch(`${import.meta.env.BASE_URL}data/snotel.json`).then(async (r) => {
    if (!r.ok) throw new Error('No station list')
    return ((await r.json()) as [string, string, number, number, number, number][]).map(([id, name, lat, lng, ft, tz]) => ({ id, name, lat, lng, ft, tz }))
  }).catch((e) => { list = null; throw e }))
}

type Raw = { stationTriplet: string; data: { stationElement: { elementCode: string }; values: { date: string; value?: number | null; median?: number | null }[] }[] }[]

/** Station clocks run on a fixed offset, with no daylight time. */
export function parseSeries(values: { date: string; value?: number | null }[], tz: number): Reading[] {
  return values.filter((x) => typeof x.value === 'number' && Number.isFinite(x.value))
    .map((x) => ({ t: Date.parse(`${x.date.replace(' ', 'T')}:00Z`) - tz * HOUR, v: x.value! })).filter((x) => Number.isFinite(x.t))
}

const mid = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)]
/** The middle of each reading and its neighbours, which drops one-off misreads. The newest uses the three newest. */
export function smooth(s: Reading[]): Reading[] {
  return s.map((x, i) => {
    const a = Math.min(Math.max(0, i - 1), Math.max(0, s.length - 3))
    return { t: x.t, v: mid(s.slice(a, a + 3).map((y) => y.v)) }
  })
}

/** Value `hours` before `t`, if there's a reading within 2 hours of that. */
function back(s: Reading[], t: number, hours: number): number | null {
  const want = t - hours * HOUR
  const near = s.reduce<Reading | null>((a, b) => (!a || Math.abs(b.t - want) < Math.abs(a.t - want) ? b : a), null)
  return near && Math.abs(near.t - want) <= 2 * HOUR ? near.v : null
}

export function summarize(x: StationSnow, now = Date.now()): SnowSummary {
  const s = smooth(x.depth), last = s.at(-1)
  const none = { depthIn: null, at: last?.t ?? null, d24: null, d72: null, d168: null, waterIn: null, water24: null, tempF: null }
  if (!last || now - last.t > STALE_MS) return none
  const change = (h: number) => { const v = back(s, last.t, h); return v == null ? null : Math.round(last.v - v) }
  const w = smooth(x.water), wl = w.at(-1), wOk = wl && now - wl.t <= STALE_MS
  const w24 = wOk ? back(w, wl.t, 24) : null
  const tl = x.tempF.at(-1)
  return {
    depthIn: Math.max(0, Math.round(last.v)), at: last.t, d24: change(24), d72: change(72), d168: change(168),
    waterIn: wOk ? wl.v : null, water24: w24 == null || !wOk ? null : +(wl.v - w24).toFixed(1), tempF: tl && now - tl.t <= STALE_MS ? Math.round(tl.v) : null,
  }
}

async function call(ids: string[], q: Record<string, string>): Promise<Raw> {
  const u = `${API}?stationTriplets=${ids.join(',')}&${new URLSearchParams(q)}`
  const r = await fetch(u, { signal: AbortSignal.timeout(25_000) })
  if (!r.ok) throw new Error(`Snow stations: ${r.status}`)
  return r.json() as Promise<Raw>
}
const element = (r: Raw, id: string, code: string) => r.find((x) => x.stationTriplet === id)?.data.find((d) => d.stationElement.elementCode === code)?.values ?? []
const store = async () => ('caches' in globalThis ? caches.open(CACHE).catch(() => null) : null)
const saved = async <T,>(key: string): Promise<T | null> => (await (await store())?.match(key).then((r) => r?.json() as Promise<T> | undefined).catch(() => undefined)) ?? null
const keep = async (key: string, v: unknown) => { await (await store())?.put(key, new Response(JSON.stringify(v))).catch(() => {}) }

/** A week of hourly readings for one station: fresh when there's signal, else the last ones saved here. */
export async function stationSnow(st: Station): Promise<StationSnow | null> {
  const key = `${API}/station/${st.id}`
  try {
    const [h, d] = await Promise.all([
      call([st.id], { elements: 'SNWD,WTEQ,TOBS', duration: 'HOURLY', beginDate: '-168', endDate: '0' }),
      call([st.id], { elements: 'WTEQ', duration: 'DAILY', beginDate: '-3', endDate: '0', centralTendencyType: 'MEDIAN' }).catch(() => [] as Raw),
    ])
    const norm = element(d, st.id, 'WTEQ').filter((x) => typeof x.value === 'number' && (x.median ?? 0) >= 1).at(-1)
    const out: StationSnow = {
      fetched: Date.now(), depth: parseSeries(element(h, st.id, 'SNWD'), st.tz), water: parseSeries(element(h, st.id, 'WTEQ'), st.tz), tempF: parseSeries(element(h, st.id, 'TOBS'), st.tz),
      pctNormal: norm ? Math.round((norm.value! / norm.median!) * 100) : null,
    }
    await keep(key, out)
    return out
  } catch { return saved<StationSnow>(key) }
}

export type MapReading = { depthIn: number; d24: number | null; at: number }
let mapReadings: Record<string, MapReading> | null = null
const asked = new Map<string, number>()

/** Newest depth and 24-hour change for many stations at once, added to those already loaded. */
export async function mapSnow(sts: Station[], now = Date.now()): Promise<Record<string, MapReading>> {
  mapReadings ??= (await saved<Record<string, MapReading>>(`${API}/map`)) ?? {}
  const need = sts.filter((s) => now - (asked.get(s.id) ?? 0) > HOUR).slice(0, 60)
  if (need.length) {
    const r = await call(need.map((s) => s.id), { elements: 'SNWD', duration: 'HOURLY', beginDate: '-26', endDate: '0' }).catch(() => null)
    if (r) {
      for (const s of need) {
        asked.set(s.id, now)
        const x = summarize({ fetched: now, depth: parseSeries(element(r, s.id, 'SNWD'), s.tz), water: [], tempF: [], pctNormal: null }, now)
        if (x.depthIn != null) mapReadings[s.id] = { depthIn: x.depthIn, d24: x.d24, at: x.at! }
        else delete mapReadings[s.id]
      }
      void keep(`${API}/map`, mapReadings)
    }
  }
  return Object.fromEntries(Object.entries(mapReadings).filter(([, x]) => now - x.at <= STALE_MS))
}

export const milesBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot((a.lat - b.lat) * 69.05, (a.lng - b.lng) * 69.17 * Math.cos((a.lat * Math.PI) / 180))
export const nearest = (all: Station[], p: { lat: number; lng: number }, n: number, maxMi: number) =>
  all.map((s) => ({ s, mi: milesBetween(p, s) })).filter((x) => x.mi <= maxMi).sort((a, b) => a.mi - b.mi).slice(0, n)

// ---- Words ------------------------------------------------------------------------

export const signed = (n: number | null) => (n == null ? '–' : n > 0 ? `+${n}″` : n < 0 ? `−${-n}″` : '0″')
export const ago = (t: number, now = Date.now()) => { const h = Math.round((now - t) / HOUR); return h < 1 ? 'just now' : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago` }
export const stationUrl = (s: Station) => `https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=${encodeURIComponent(s.id.split(':')[0])}`
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** A week of depth as a small line. */
export function sparkline(s: Reading[], w = 236, h = 48) {
  const p = smooth(s)
  if (p.length < 12) return ''
  const t0 = p[0].t, t1 = p[p.length - 1].t, vs = p.map((x) => x.v), lo = Math.min(...vs), hi = Math.max(...vs, lo + 6)
  const d = p.map((x, i) => `${i ? 'L' : 'M'}${(((x.t - t0) / (t1 - t0)) * w).toFixed(1)},${(h - 3 - ((x.v - lo) / (hi - lo)) * (h - 6)).toFixed(1)}`).join('')
  return `<svg class="snow-line" viewBox="0 0 ${w} ${h}" role="img" aria-label="Snow depth over the last week, from ${Math.round(vs[0])} to ${Math.round(vs[vs.length - 1])} inches"><path d="${d}"/></svg>`
}

export function stationHTML(st: Station, x: StationSnow | null, now = Date.now()) {
  const head = `<b>${esc(st.name)}</b><div class="muted">Snow station, ${st.ft.toLocaleString()} ft</div>`
  const link = `<a href="${stationUrl(st)}" target="_blank" rel="noreferrer">Station page</a>`
  if (!x) return `<div class="pt snow-pop">${head}<div>Readings didn’t load.</div></div>`
  const s = summarize(x, now)
  if (s.depthIn == null) return `<div class="pt snow-pop">${head}<div>${s.at ? `No current depth. Last reading ${ago(s.at, now)}.` : 'This station isn’t reporting snow depth.'}</div>${link}</div>`
  return `<div class="pt snow-pop">${head}
    <div class="snow-big">${s.depthIn}″ <span>on the ground, ${ago(s.at!, now)}</span></div>
    <div class="snow-chg"><span>24 h <b>${signed(s.d24)}</b></span><span>3 days <b>${signed(s.d72)}</b></span><span>7 days <b>${signed(s.d168)}</b></span></div>
    ${sparkline(x.depth)}
    ${s.waterIn != null ? `<div>Water in the snow <b>${s.waterIn.toFixed(1)}″</b>${s.water24 != null && s.water24 >= 0.1 ? ` (+${s.water24.toFixed(1)}″ in 24 h)` : ''}${x.pctNormal != null ? `, ${x.pctNormal}% of normal` : ''}</div>` : ''}
    ${s.tempF != null ? `<div>Air <b>${s.tempF}°F</b></div>` : ''}
    <div class="muted">Change in depth. Snow settles, so more may have fallen.</div>${link}</div>`
}
