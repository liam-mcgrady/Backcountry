// The line you're following right now: back to the start, or a planned route.
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import type { LngLat } from './route'

/** `to`: where to rejoin, drawn as a dashed line from `me` when you're off the line. */
export function setGuideLine(map: MlMap, line: LngLat[], me?: LngLat, to?: LngLat) {
  if (!map.getSource('guide')) {
    if (!line.length) return
    map.addSource('guide', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    const layout = { 'line-cap': 'round', 'line-join': 'round' } as const
    map.addLayer({ id: 'guide-casing', type: 'line', source: 'guide', filter: ['==', ['get', 'k'], 'line'], layout, paint: { 'line-color': '#111827', 'line-width': 9 } })
    map.addLayer({ id: 'guide-line', type: 'line', source: 'guide', filter: ['==', ['get', 'k'], 'line'], layout, paint: { 'line-color': '#fde047', 'line-width': 5 } })
    map.addLayer({ id: 'guide-join', type: 'line', source: 'guide', filter: ['==', ['get', 'k'], 'join'], paint: { 'line-color': '#fde047', 'line-width': 4, 'line-dasharray': [1.5, 1.5] } })
  }
  const f = (k: string, c: LngLat[]) => ({ type: 'Feature' as const, properties: { k }, geometry: { type: 'LineString' as const, coordinates: c } })
  ;(map.getSource('guide') as GeoJSONSource).setData({
    type: 'FeatureCollection',
    features: [...(line.length > 1 ? [f('line', line)] : []), ...(me && to ? [f('join', [me, to])] : [])],
  })
}
