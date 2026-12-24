import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import type { LngLat, RouteSample } from './route'
import { EXPOSURE_LINE_COLORS } from './tourLayer'

type FC = { type: 'FeatureCollection'; features: { type: 'Feature'; properties: Record<string, number>; geometry: { type: 'LineString' | 'Point'; coordinates: number[] | number[][] } }[] }
const empty = (): FC => ({ type: 'FeatureCollection', features: [] })

export function addRouteLayer(map: MlMap) {
  if (map.getSource('route')) return
  map.addSource('route', { type: 'geojson', data: empty() })
  map.addSource('route-cursor', { type: 'geojson', data: empty() })
  map.addSource('route-pick', { type: 'geojson', data: empty() })
  // Dark outline + white casing + bold colour: stands out on topo, satellite and the slope layers.
  map.addLayer({
    id: 'route-outline', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0b1220', 'line-opacity': 0.6, 'line-blur': 1, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 10, 14, 15, 17, 22] },
  })
  map.addLayer({
    id: 'route-casing', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 14, 11, 17, 16] },
  })
  // A picked pitch: a wide yellow glow under the line.
  map.addLayer({
    id: 'route-pick', type: 'line', source: 'route-pick',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffd400', 'line-opacity': 0.95, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 14, 14, 22, 17, 32] },
  })
  map.addLayer({
    id: 'route-line', type: 'line', source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 6.5, 17, 10],
      'line-color': ['match', ['get', 'cls'], 2, EXPOSURE_LINE_COLORS[2], 1, EXPOSURE_LINE_COLORS[1], 0, EXPOSURE_LINE_COLORS[0], '#2563eb'],
    },
  })
  map.addLayer({
    id: 'route-cursor', type: 'circle', source: 'route-cursor',
    paint: { 'circle-radius': 9, 'circle-color': '#0f172a', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3.5 },
  })
}

/** Draw the route; with samples, split it into segments coloured by avalanche exposure. */
export function setRouteLine(map: MlMap, wps: LngLat[], samples?: RouteSample[] | null) {
  const src = map.getSource('route') as GeoJSONSource | undefined
  if (!src) return
  const fc = empty()
  if (samples && samples.length > 1) {
    let cur: number[][] = [[samples[0].lng, samples[0].lat]], cls = samples[1].exposure
    for (let i = 1; i < samples.length; i++) {
      const s = samples[i]
      cur.push([s.lng, s.lat])
      const next = samples[i + 1]?.exposure
      if (next !== undefined && next !== cls) {
        fc.features.push({ type: 'Feature', properties: { cls }, geometry: { type: 'LineString', coordinates: cur } })
        cur = [[s.lng, s.lat]]
        cls = next
      }
    }
    if (cur.length > 1) fc.features.push({ type: 'Feature', properties: { cls }, geometry: { type: 'LineString', coordinates: cur } })
  } else if (wps.length > 1) {
    fc.features.push({ type: 'Feature', properties: { cls: -1 }, geometry: { type: 'LineString', coordinates: wps } })
  }
  src.setData(fc)
}

export function setRouteCursor(map: MlMap, p: { lng: number; lat: number } | null) {
  const src = map.getSource('route-cursor') as GeoJSONSource | undefined
  src?.setData(p ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }] } : empty())
}

/** Highlight part of the route (a pitch), or clear it. Marks its top with a cursor dot. */
export function setRoutePick(map: MlMap, coords: number[][] | null) {
  const src = map.getSource('route-pick') as GeoJSONSource | undefined
  src?.setData(coords && coords.length > 1 ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] } : empty())
}
