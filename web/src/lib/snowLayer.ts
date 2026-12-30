// SNOTEL snow stations on the map: a dot each, with depth and the 24-hour change where it's loaded.
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { FONT_B } from './resorts'
import { mapSnow, signed, type MapReading, type Station } from './snow'

export const SNOW_LAYERS = ['snow-dot', 'snow-label'] as const
const LABEL_ZOOM = 7

export function addSnowLayer(map: MlMap) {
  if (map.getSource('snow')) return
  map.addSource('snow', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'Snow stations: USDA NRCS' })
  map.addLayer({
    id: 'snow-dot', type: 'circle', source: 'snow', layout: { visibility: 'none' },
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2.5, 9, 6], 'circle-color': ['case', ['has', 'label'], '#0369a1', '#6b7280'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
  })
  map.addLayer({
    id: 'snow-label', type: 'symbol', source: 'snow', minzoom: LABEL_ZOOM, filter: ['has', 'label'],
    layout: { visibility: 'none', 'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 14, 'text-anchor': 'top', 'text-offset': [0, 0.5], 'text-line-height': 1.1 },
    paint: { 'text-color': '#075985', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  })
}

function draw(map: MlMap, all: Station[], got: Record<string, MapReading>) {
  ;(map.getSource('snow') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: all.map((s) => {
      const r = got[s.id]
      const label = r && `${r.depthIn}″${r.d24 != null && r.d24 >= 2 ? `\n${signed(r.d24)} in 24 h` : ''}`
      return { type: 'Feature', properties: { id: s.id, ...(label ? { label } : {}) }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } }
    }),
  })
}

/** Loads readings for the stations in view and draws them. */
export async function refreshSnow(map: MlMap, all: Station[]) {
  const b = map.getBounds(), c = map.getCenter()
  const inView = map.getZoom() < LABEL_ZOOM ? [] : all.filter((s) => b.contains([s.lng, s.lat])).sort((x, y) => Math.hypot(x.lng - c.lng, x.lat - c.lat) - Math.hypot(y.lng - c.lng, y.lat - c.lat))
  draw(map, all, await mapSnow([]))
  if (inView.length) draw(map, all, await mapSnow(inView))
}
