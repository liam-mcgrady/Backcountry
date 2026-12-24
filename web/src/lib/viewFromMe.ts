// "From me": put the 3D camera where you're standing, a little above the ground, looking at
// the route or tour, so you see it as it lies from your spot.
import * as maplibregl from 'maplibre-gl'
type MlMap = maplibregl.Map
import { shownRoute } from './routeLayer'
import { shownTour } from './tourLayer'
import { trackLines } from './myTracks'

type LL = [number, number]
const dist = (a: LL, b: LL) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111_320

function here(): Promise<LL> {
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
    (p) => res([p.coords.longitude, p.coords.latitude]), rej, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }))
}

/** What to look at: the open route, else the open tour, else the nearest saved track. */
function target(me: LL): { line: LL[]; name: string } | null {
  if (shownRoute.length > 1) return { line: shownRoute, name: 'route' }
  if (shownTour.length > 1) return { line: shownTour, name: 'tour' }
  let best: LL[] | null = null, bd = Infinity
  for (const l of trackLines) for (let i = 0; i < l.length; i += 5) { const d = dist(me, l[i]); if (d < bd) { bd = d; best = l } }
  return best ? { line: best, name: 'track' } : null
}

let you: maplibregl.Marker | null = null

export async function viewFromMe(map: MlMap, me?: LL): Promise<string> {
  const pos = me ?? await here()
  const t = target(pos)
  const lngs = t ? t.line.map((p) => p[0]) : [], lats = t ? t.line.map((p) => p[1]) : []
  const look: LL = t ? [(Math.min(...lngs) + Math.max(...lngs)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2] : [pos[0], pos[1] + 0.02]
  // Face from you toward the route, tilted like looking out over the terrain from a bit
  // behind and above you: you in the foreground, the route beyond, both in view.
  const D = Math.max(400, dist(pos, look))
  const bearing = (Math.atan2((look[0] - pos[0]) * Math.cos((pos[1] * Math.PI) / 180), look[1] - pos[1]) * 180) / Math.PI
  const center: LL = [pos[0] + (look[0] - pos[0]) * 0.5, pos[1] + (look[1] - pos[1]) * 0.5]
  const h = map.getContainer().clientHeight || 800
  // Zoom so the you-to-route distance spans about 55% of the screen height (tilted).
  const mPerPx = (D / (h * 0.55)) * 0.55
  const zoom = Math.log2((156543.03 * Math.cos((center[1] * Math.PI) / 180)) / mPerPx)
  you?.remove()
  const el = document.createElement('div'); el.className = 'you-marker'; el.innerHTML = '<span>You</span>'
  you = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(pos).addTo(map)
  map.flyTo({ center, zoom: Math.max(10.5, Math.min(15.5, zoom)), bearing, pitch: 65, duration: 2200 })
  // Make sure you're on screen (above the bottom bar): zoom out a little until you are.
  let tries = 0
  const check = () => {
    const y = map.project(pos).y
    if ((y > h * 0.75 || y < 0) && tries++ < 4) { map.easeTo({ zoom: map.getZoom() - 0.4, duration: 400 }); map.once('moveend', check) }
  }
  map.once('moveend', check)
  return t ? `Looking from where you are toward the ${t.name}. Pinch to zoom, two fingers to turn.` : 'Looking north from where you are. Save a tour or open a route to look at it.'
}
