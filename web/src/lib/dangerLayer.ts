// Draws the official avalanche danger by forecast zone.
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { FONT_B } from './resorts'
import { RATING_COLORS, RATING_NAMES } from './avyforecast'
import { currentRating, type ZoneSet } from './dangerZones'

/** Above this zoom the map shows avalanche terrain instead, which uses some of the same colors. */
export const DANGER_MAX_ZOOM = 11
export const DANGER_LAYERS = ['danger-fill', 'danger-line', 'danger-label'] as const

export function addDangerLayer(map: MlMap) {
  if (map.getSource('danger')) return
  map.addSource('danger', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'Danger ratings: avalanche.org' })
  map.addLayer({ id: 'danger-fill', type: 'fill', source: 'danger', maxzoom: DANGER_MAX_ZOOM, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 10.9, 0.15] } })
  map.addLayer({ id: 'danger-line', type: 'line', source: 'danger', maxzoom: DANGER_MAX_ZOOM, paint: { 'line-color': '#1f2937', 'line-width': 1.2, 'line-opacity': 0.7 } })
  map.addLayer({
    id: 'danger-label', type: 'symbol', source: 'danger', minzoom: 5.5, maxzoom: DANGER_MAX_ZOOM,
    layout: { 'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 13 },
    paint: { 'text-color': '#111827', 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 },
  })
}

export function setDangerData(map: MlMap, set: ZoneSet | null | undefined, now = new Date()) {
  ;(map.getSource('danger') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: (set?.zones ?? []).map((z) => ({ z, r: currentRating(z, now).rating })).filter(({ z, r }) => r != null || !z.offSeason).map(({ z, r }) => ({
      type: 'Feature', properties: { color: r == null ? '#9ca3af' : RATING_COLORS[r], label: r == null ? 'No rating' : RATING_NAMES[r] },
      geometry: { type: 'MultiPolygon', coordinates: z.polys },
    })),
  })
}
