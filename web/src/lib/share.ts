// Share a route as a link: the line is packed into the URL (Google encoded polyline), so the
// person you send it to opens it straight in the app. Nothing is uploaded anywhere.
import { Capacitor } from '@capacitor/core'
import { simplify } from './autoroute'
import type { LngLat } from './route'

const WEBSITE = 'https://liam-mcgrady.github.io/Backcountry/'
/** Where links open. The iPhone app's own address (capacitor://localhost) means nothing on another phone. */
const appUrl = () => (Capacitor.isNativePlatform() ? WEBSITE : `${location.origin}${import.meta.env.BASE_URL}`)

export function encodePolyline(pts: LngLat[], precision = 5) {
  const f = 10 ** precision
  let out = '', plat = 0, plng = 0
  const enc = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1
    while (x >= 0x20) { out += String.fromCharCode((0x20 | (x & 0x1f)) + 63); x >>= 5 }
    out += String.fromCharCode(x + 63)
  }
  for (const [lng, lat] of pts) {
    const la = Math.round(lat * f), lo = Math.round(lng * f)
    enc(la - plat); enc(lo - plng)
    plat = la; plng = lo
  }
  return out
}

export function decodePolyline(s: string, precision = 5): LngLat[] {
  const f = 10 ** precision
  const pts: LngLat[] = []
  let i = 0, lat = 0, lng = 0
  const dec = () => {
    let res = 0, shift = 0, b: number
    do { b = s.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20 && i < s.length)
    return res & 1 ? ~(res >> 1) : res >> 1
  }
  while (i < s.length) { lat += dec(); lng += dec(); pts.push([lng / f, lat / f]) }
  return pts
}

/** A link that opens this route in the app. */
export function routeLink(name: string, pts: LngLat[], note?: string, opts: { fly?: boolean } = {}) {
  const line = simplify(pts, 0.00002) // ~2 m: keeps the shape, shortens the link
  const u = new URL(appUrl())
  u.searchParams.set('route', encodePolyline(line))
  u.searchParams.set('name', name)
  if (note) u.searchParams.set('note', note)
  if (opts.fly) u.searchParams.set('fly', '1') // open straight into the 3D fly-over
  return u.toString()
}

/** Shared route in this page's URL, if any. */
export function sharedRoute(): { name: string; waypoints: LngLat[]; note: string; key: string; fly: boolean } | null {
  const q = new URLSearchParams(location.search)
  const r = q.get('route')
  if (!r) return null
  try {
    const waypoints = decodePolyline(r)
    if (waypoints.length < 2) return null
    let h = 0
    for (let i = 0; i < r.length; i++) h = (h * 31 + r.charCodeAt(i)) | 0
    return { name: q.get('name') || 'Shared route', waypoints, note: q.get('note') ?? '', key: `shared-${(h >>> 0).toString(36)}`, fly: q.get('fly') === '1' }
  } catch {
    return null
  }
}

/** Open the phone's share sheet (Messages, AirDrop…), or copy the link where that isn't available. */
export async function shareLink(title: string, text: string, url: string): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return 'shared' } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`)
    return 'copied'
  } catch { return 'failed' }
}

// ---- Tour import links ----------------------------------------------------------------
// #tour=v1,<name>,<start epoch s>,<lat/lng polyline>,<elevation dm deltas>,<time s deltas>,<HR deltas>[,<gaps>]
// <gaps>, only there when needed: positions of the points without an elevation, which are 0 in the
// elevation part. Links without it, including all older ones, still open.
// (each part URI-encoded, so the commas only ever separate parts)
// The track travels in the URL fragment, which browsers never send to the server.

function encInts(xs: number[]) {
  let out = '', prev = 0
  for (const x of xs) {
    let v = x - prev; prev = x
    v = v < 0 ? ~(v << 1) : v << 1
    while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5 }
    out += String.fromCharCode(v + 63)
  }
  return out
}
function decInts(s: string) {
  const out: number[] = []
  let i = 0, prev = 0
  while (i < s.length) {
    let b, shift = 0, r = 0
    do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
    prev += r & 1 ? ~(r >> 1) : r >> 1
    out.push(prev)
  }
  return out
}

export type LinkedTour = { name: string; points: { t: number; lat: number; lng: number; ele: number | null; hr: number | null }[] }

export function tourLink(t: LinkedTour) {
  const p = t.points, t0 = Math.round(p[0].t / 1000)
  const parts = ['v1', t.name, String(t0), encodePolyline(p.map((x) => [x.lng, x.lat])),
    encInts(p.map((x) => Math.round((x.ele ?? 0) * 10))), encInts(p.map((x) => Math.round(x.t / 1000) - t0)), encInts(p.map((x) => x.hr ?? 0))]
  const gaps = p.flatMap((x, i) => (x.ele == null ? [i] : []))
  if (gaps.length) parts.push(encInts(gaps))
  return `${appUrl()}#tour=${parts.map(encodeURIComponent).join(',')}`
}

/** A link cut short or changed on the way (a lone "%", a missing part) is no tour, not a crash. */
function readTour(hash: string): LinkedTour | null {
  try {
    const t = linkedTour(hash)
    return t && t.points.every((p) => Number.isFinite(p.t + p.lat + p.lng)) ? t : null
  } catch { return null }
}

/** Several tours in one link: #tours=<tour>;<tour>… (each as in #tour=). */
export function linkedTours(hash = location.hash): LinkedTour[] {
  const m = hash.match(/^#tours=(.+)$/)
  if (m) return m[1].split(';').map((x) => readTour(`#tour=${x}`)).filter((x): x is LinkedTour => !!x)
  const one = readTour(hash)
  return one ? [one] : []
}

export function toursLink(ts: LinkedTour[]) {
  return `${appUrl()}#tours=${ts.map((t) => tourLink(t).split('#tour=')[1]).join(';')}`
}

/** A tour in this page's #tour= link, if any. Throws on a damaged link: use linkedTours(). */
export function linkedTour(hash = location.hash): LinkedTour | null {
  const m = hash.match(/^#tour=(.+)$/)
  if (!m) return null
  const [v, name, t0s, ll, ele, ts, hr, gaps] = m[1].split(',').map((x) => decodeURIComponent(x))
  if (v !== 'v1') return null
  const pts = decodePolyline(ll), E = decInts(ele), T = decInts(ts), H = hr ? decInts(hr) : []
  const noEle = new Set(gaps ? decInts(gaps) : [])
  const t0 = Number(t0s) * 1000
  return {
    name,
    points: pts.map(([lng, lat], i) => ({ t: t0 + (T[i] ?? 0) * 1000, lat, lng, ele: E[i] != null && !noEle.has(i) ? E[i] / 10 : null, hr: H[i] || null })),
  }
}
