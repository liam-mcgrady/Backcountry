// "My tracks": every tour saved on this device, always drawn on the map, so you build a
// picture of where you've been. Dashed while climbing, solid while skiing down. Tracks stay on
// the device (IndexedDB); nothing is uploaded.
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { dbAll } from './db'
import type { Tour } from './tour'
import type { PlannedRoute } from './route'
import { FONT_B } from './resorts'
import { remember } from './storage'

export const MY_TRACKS_KEY = 'backcountry.myTracks'
export const myTracksOn = () => localStorage.getItem(MY_TRACKS_KEY) !== '0'
const LAYERS = ['my-plans-casing', 'my-plans-line', 'my-plans-label', 'my-tracks-casing', 'my-tracks-ski', 'my-tracks-skin', 'my-tracks-label']

export function addMyTracksLayer(map: MlMap) {
  if (map.getSource('my-tracks')) return
  map.addSource('my-tracks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  const before = map.getLayer('tour-casing') ? 'tour-casing' : undefined
  const width = ['interpolate', ['linear'], ['zoom'], 10, 2, 14, 3.5, 17, 5] as unknown as number
  // Planned routes: violet, under the tours you've done.
  map.addSource('my-plans', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'my-plans-casing', type: 'line', source: 'my-plans', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0b1220', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 6, 17, 8] } }, before)
  map.addLayer({ id: 'my-plans-line', type: 'line', source: 'my-plans', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#6d28d9', 'line-width': width } }, before)
  map.addLayer({ id: 'my-plans-label', type: 'symbol', source: 'my-plans', minzoom: 12,
    layout: { 'symbol-placement': 'line', 'text-field': ['concat', 'Plan: ', ['get', 'name']], 'text-font': FONT_B, 'text-size': 11.5, 'text-offset': [0, -1.1], 'symbol-spacing': 400 },
    paint: { 'text-color': '#4c1d95', 'text-halo-color': '#fff', 'text-halo-width': 2 } }, before)
  map.addLayer({ id: 'my-tracks-casing', type: 'line', source: 'my-tracks', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0b1220', 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 6, 17, 8] } }, before)
  map.addLayer({ id: 'my-tracks-ski', type: 'line', source: 'my-tracks', filter: ['==', ['get', 'kind'], 'down'],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#c2185b', 'line-width': width } }, before)
  map.addLayer({ id: 'my-tracks-skin', type: 'line', source: 'my-tracks', filter: ['!=', ['get', 'kind'], 'down'],
    layout: { 'line-join': 'round' }, paint: { 'line-color': '#c2185b', 'line-width': width, 'line-dasharray': [1.4, 1] } }, before)
  map.addLayer({ id: 'my-tracks-label', type: 'symbol', source: 'my-tracks', minzoom: 12, filter: ['==', ['get', 'first'], 1],
    layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT_B, 'text-size': 11.5, 'text-offset': [0, -1.1], 'symbol-spacing': 400 },
    paint: { 'text-color': '#880e4f', 'text-halo-color': '#fff', 'text-halo-width': 2 } }, before)
  setMyTracksVisible(map, myTracksOn())
  refreshMyTracks(map)
  window.addEventListener('tours-changed', () => refreshMyTracks(map))
}

export function setMyTracksVisible(map: MlMap, on: boolean) {
  remember(MY_TRACKS_KEY, on ? '1' : '0')
  for (const id of LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
}

export let trackLines: [number, number][][] = []
export async function refreshMyTracks(map: MlMap) {
  const tours = await dbAll<Tour>('tours').catch(() => [] as Tour[])
  const lines: [number, number][][] = []
  const features: { type: 'Feature'; properties: Record<string, string | number>; geometry: { type: 'LineString'; coordinates: number[][] } }[] = []
  for (const t of tours) {
    const pts = t.points.filter((p) => p.lat && p.lng)
    if (pts.length < 2) continue
    lines.push(pts.map((p) => [p.lng, p.lat]))
    // Climb / descent from the tour's analysis; anything else counts as climbing (dashed).
    const kind: string[] = new Array(pts.length).fill('up')
    for (const s of t.analysis?.segments ?? []) if (s.kind === 'descent') for (let i = s.i0; i <= s.i1 && i < kind.length; i++) kind[i] = 'down'
    let cur: number[][] = [[pts[0].lng, pts[0].lat]], k = kind[0], first = 1
    for (let i = 1; i < pts.length; i++) {
      cur.push([pts[i].lng, pts[i].lat])
      if (i === pts.length - 1 || kind[i + 1] !== k) {
        features.push({ type: 'Feature', properties: { kind: k, name: t.name, first }, geometry: { type: 'LineString', coordinates: cur } })
        first = 0; cur = [[pts[i].lng, pts[i].lat]]; k = kind[i + 1]
      }
    }
  }
  const routes = await dbAll<PlannedRoute>('routes').catch(() => [] as PlannedRoute[])
  const plans = routes.filter((r) => r.waypoints.length > 1)
  for (const r of plans) lines.push(r.waypoints.map((p) => [p[0], p[1]]))
  trackLines = lines
  ;(map.getSource('my-tracks') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
  ;(map.getSource('my-plans') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: plans.map((r) => ({ type: 'Feature' as const, properties: { name: r.name }, geometry: { type: 'LineString' as const, coordinates: r.waypoints } })) })
}

/** [[west, south], [east, north]] of many lines. A loop: spreading every point into Math.min fails past ~100,000. */
export function boundsOf(lines: [number, number][][]): [[number, number], [number, number]] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const l of lines) for (const [x, y] of l) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) }
  return [[w, s], [e, n]]
}

/** Fit the map to every saved track (turning the layer on if it was off). */
export function fitAllTracks(map: MlMap): number {
  if (!trackLines.length) return 0
  setMyTracksVisible(map, true)
  map.fitBounds(boundsOf(trackLines), { padding: 60, maxZoom: 14, pitch: map.getTerrain() ? 50 : 0, duration: 1500 })
  return trackLines.length
}
