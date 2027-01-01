// Strava auto-import. Your Garmin syncs to Strava; the app pulls new tours from there.
// Sign-in goes through a small Cloudflare Worker (strava-worker/worker.js) that holds the
// Strava client secret. Tokens and tours stay on this device.
import { dbGet, dbPut } from './db'
import { analyseTour, type Tour } from './tour'
import type { TrackPoint } from './activity'

const KEY = 'backcountry.strava.v1'
const URL_KEY = 'backcountry.strava.worker'

type Tokens = { access_token: string; refresh_token: string; expires_at: number; athlete: { id: number; firstname: string } | null }
type State = Tokens & {
  lastSync?: number; lastCheck?: number; sports?: string[]
  /** Activities already looked at that are recent enough to be listed again: number is the start time. */
  seen?: Record<string, number>
}
/** How late an activity can reach Strava and still be found: a watch may sync days after the tour. */
const LATE_MS = 7 * 86400_000

/** Activity types imported by default (Strava sport_type names). */
export const DEFAULT_SPORTS = ['BackcountrySki', 'Snowshoe', 'NordicSki', 'Hike']
export const SPORT_NAMES: Record<string, string> = {
  BackcountrySki: 'Backcountry ski', Snowshoe: 'Snowshoe', NordicSki: 'Nordic ski', Hike: 'Hike', AlpineSki: 'Resort ski',
}

export function workerUrl(): string {
  return ((import.meta.env.VITE_STRAVA_WORKER as string | undefined) || localStorage.getItem(URL_KEY) || '').replace(/\/+$/, '')
}
export function setWorkerUrl(u: string) { localStorage.setItem(URL_KEY, u.trim().replace(/\/+$/, '')) }

const load = (): State | null => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } }
const save = (s: State) => localStorage.setItem(KEY, JSON.stringify(s))
export const stravaState = load
export function disconnect() { localStorage.removeItem(KEY) }
export function setSports(sports: string[]) { const s = load(); if (s) save({ ...s, sports }) }

/** Send the browser to Strava (via the worker) to approve access. */
export function connect() {
  const w = workerUrl()
  if (!w) throw new Error('No Strava helper address set')
  location.href = `${w}/login?return=${encodeURIComponent(location.origin + import.meta.env.BASE_URL)}`
}

/** Back from Strava: #strava=<tokens> or #strava-error=<msg>. Returns a message for the UI. */
export function takeCallback(): string | null {
  const h = location.hash
  const ok = h.match(/^#strava=([\w-]+)$/), bad = h.match(/^#strava-error=(.*)$/)
  if (!ok && !bad) return null
  window.history.replaceState(null, '', location.pathname + location.search)
  if (bad) {
    let why = bad[1]
    try { why = decodeURIComponent(why) } catch { /* garbled: show it as it came */ }
    return `Strava didn’t connect: ${why}`
  }
  try {
    const json = decodeURIComponent(escape(atob(ok![1].replace(/-/g, '+').replace(/_/g, '/'))))
    const t = JSON.parse(json) as Tokens
    save({ ...t, lastSync: load()?.lastSync, seen: load()?.seen, sports: load()?.sports })
    return `Connected to Strava${t.athlete?.firstname ? ` as ${t.athlete.firstname}` : ''}.`
  } catch { return 'Strava didn’t connect: the reply was garbled.' }
}

async function token(): Promise<string> {
  const s = load()
  if (!s) throw new Error('Not connected to Strava')
  if (s.expires_at * 1000 > Date.now() + 5 * 60_000) return s.access_token
  const r = await fetch(`${workerUrl()}/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) })
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 ? 'Strava sign-in expired: connect again' : `Strava refresh failed (${r.status})`)
  const j = await r.json() as Pick<Tokens, 'access_token' | 'refresh_token' | 'expires_at'>
  save({ ...s, ...j })
  return j.access_token
}

async function api<T>(path: string): Promise<T> {
  const r = await fetch(`${workerUrl()}/api/${path}`, { headers: { Authorization: `Bearer ${await token()}` } })
  if (r.status === 429) throw new Error('Strava rate limit: try again in 15 minutes')
  if (!r.ok) throw new Error(`Strava said ${r.status}`)
  return r.json() as Promise<T>
}

type Activity = { id: number; name: string; sport_type: string; start_date: string; distance: number; total_elevation_gain: number; elapsed_time: number }
type Streams = Partial<Record<'time' | 'latlng' | 'altitude' | 'heartrate', { data: number[] | number[][] }>>

/** One Strava activity as a Tour (every recorded second; thinned by the analysis). */
async function importActivity(a: Activity, alpha: number): Promise<Tour | null> {
  const s = await api<Streams>(`activities/${a.id}/streams?keys=time,latlng,altitude,heartrate&key_by_type=true`)
  const ll = s.latlng?.data as number[][] | undefined, tm = s.time?.data as number[] | undefined
  if (!ll || !tm || ll.length < 10) return null
  const t0 = Date.parse(a.start_date)
  const alt = s.altitude?.data as number[] | undefined, hr = s.heartrate?.data as number[] | undefined
  const points: TrackPoint[] = ll.map(([lat, lng], i) => ({ t: t0 + tm[i] * 1000, lat, lng, ele: alt?.[i] ?? null, hr: hr?.[i] ?? null }))
  const { thin } = await import('./tour')
  const pts = thin(points, 3)
  return {
    id: `strava-${a.id}`, name: a.name, source: 'strava', sport: SPORT_NAMES[a.sport_type] ?? a.sport_type,
    importedAt: new Date().toISOString(), points: pts, analysis: await analyseTour(pts, alpha),
  }
}

let running: Promise<Tour[]> | null = null

/**
 * Import new tours since the last sync (first time: the last 30 days).
 * `force` skips the 10-minute throttle. Returns the tours added.
 */
export function syncStrava(alpha: number, opts: { force?: boolean; onProgress?: (s: string) => void } = {}): Promise<Tour[]> {
  const s = load()
  if (!s || !workerUrl() || !navigator.onLine) return Promise.resolve([])
  if (!opts.force && s.lastCheck && Date.now() - s.lastCheck < 10 * 60_000) return Promise.resolve([])
  running ??= (async () => {
    const added: Tour[] = []
    try {
      const from = s.lastSync ? s.lastSync - LATE_MS : Date.now() - 30 * 86400_000
      const after = Math.floor(from / 1000) - 60
      const sports = new Set(s.sports ?? DEFAULT_SPORTS)
      opts.onProgress?.('Checking Strava for new tours…')
      const list = await api<Activity[]>(`athlete/activities?after=${after}&per_page=200`)
      let newest = s.lastSync ?? 0
      const seen: Record<string, number> = {}
      for (const a of list.sort((x, y) => Date.parse(x.start_date) - Date.parse(y.start_date))) {
        const start = Date.parse(a.start_date)
        // Already looked at: don't bring back a deleted tour. Before `seen` was kept, everything up to lastSync had been.
        const known = s.seen ? a.id in s.seen : !!s.lastSync && start <= s.lastSync
        seen[a.id] = start
        newest = Math.max(newest, start)
        if (known) continue
        if (!sports.has(a.sport_type) || (await dbGet('tours', `strava-${a.id}`))) continue
        opts.onProgress?.(`Importing “${a.name}”…`)
        const tour = await importActivity(a, alpha)
        if (tour) { await dbPut('tours', tour); added.push(tour) }
      }
      save({ ...load()!, lastSync: newest || s.lastSync, lastCheck: Date.now(), seen })
      return added
    } finally { running = null }
  })()
  return running
}
