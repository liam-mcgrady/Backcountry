// Share a route as a link: the line is packed into the URL (Google encoded polyline), so the
// person you send it to opens it straight in the app. Nothing is uploaded anywhere.
import { simplify } from './autoroute'
import type { LngLat } from './route'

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
export function routeLink(name: string, pts: LngLat[], note?: string) {
  const line = simplify(pts, 0.00002) // ~2 m: keeps the shape, shortens the link
  const u = new URL(`${location.origin}${import.meta.env.BASE_URL}`)
  u.searchParams.set('route', encodePolyline(line))
  u.searchParams.set('name', name)
  if (note) u.searchParams.set('note', note)
  return u.toString()
}

/** Shared route in this page's URL, if any. */
export function sharedRoute(): { name: string; waypoints: LngLat[]; note: string; key: string } | null {
  const q = new URLSearchParams(location.search)
  const r = q.get('route')
  if (!r) return null
  try {
    const waypoints = decodePolyline(r)
    if (waypoints.length < 2) return null
    let h = 0
    for (let i = 0; i < r.length; i++) h = (h * 31 + r.charCodeAt(i)) | 0
    return { name: q.get('name') || 'Shared route', waypoints, note: q.get('note') ?? '', key: `shared-${(h >>> 0).toString(36)}` }
  } catch {
    return null
  }
}

/** Open the phone's share sheet (Messages, AirDrop…), or copy the link where that isn't available. */
export async function shareLink(title: string, text: string, url: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return 'shared' } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled'
    }
  }
  await navigator.clipboard.writeText(`${text}\n${url}`)
  return 'copied'
}
