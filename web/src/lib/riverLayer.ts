// USGS river gauges on the map, colored by how the flow compares with this date in past years.
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { FONT_B } from './resorts'
import { LEVELS, cfsWords, flowNow, knownGauges, levelOf, loadGauges, tempF, type Box, type Gauge } from './rivers'

export const RIVER_LAYERS = ['river-dot', 'river-label'] as const
export const RIVER_MIN_ZOOM = 7.5

export function addRiverLayer(map: MlMap) {
  if (map.getSource('rivers')) return
  map.addSource('rivers', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'River gauges: USGS' })
  map.addLayer({
    id: 'river-dot', type: 'circle', source: 'rivers', layout: { visibility: 'none' },
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 3, 10, 7], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  })
  map.addLayer({
    id: 'river-label', type: 'symbol', source: 'rivers', minzoom: RIVER_MIN_ZOOM, filter: ['has', 'label'],
    layout: { visibility: 'none', 'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 13, 'text-anchor': 'top', 'text-offset': [0, 0.6], 'text-line-height': 1.1 },
    paint: { 'text-color': '#1e3a8a', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  })
}

function draw(map: MlMap, gauges: Gauge[]) {
  ;(map.getSource('rivers') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: gauges.map((g) => {
      const flow = flowNow(g), f = tempF(g), level = flow == null ? null : levelOf(flow, g.normal)
      const label = [flow != null ? `${cfsWords(flow)} cfs` : '', f != null ? `${f}°F` : ''].filter(Boolean).join('\n')
      return { type: 'Feature', properties: { id: g.id, color: level ? LEVELS[level].color : '#6b7280', ...(label ? { label } : {}) }, geometry: { type: 'Point', coordinates: [g.lng, g.lat] } }
    }),
  })
}

/** Draws what's known, then loads the view. Returns why it isn't fresh, if it isn't. */
export async function refreshRivers(map: MlMap): Promise<string | undefined> {
  draw(map, await knownGauges())
  if (map.getZoom() < RIVER_MIN_ZOOM) return
  const b = map.getBounds()
  const box: Box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
  const { gauges, error } = await loadGauges(box)
  draw(map, gauges)
  return error
}
