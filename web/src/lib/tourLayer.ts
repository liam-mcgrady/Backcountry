// Draw a tour on the map, coloured by avalanche exposure along the way.

import type { GeoJSONSource, LngLatBoundsLike, Map as MlMap } from 'maplibre-gl'
import type { Tour } from './tour'
import { EXPOSURE_UNKNOWN } from './exposureClass'

export const EXPOSURE_LINE_COLORS = ['#1f5bff', '#ff8c00', '#e0102a', '#64748b'] // clear (vivid blue: stands out on green topo), exposed, in avalanche terrain, unknown

export function addTourLayer(map: MlMap) {
  if (map.getSource('tour')) return
  map.addSource('tour', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({
    id: 'tour-casing', type: 'line', source: 'tour',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 7 },
  })
  map.addLayer({
    id: 'tour-line', type: 'line', source: 'tour',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-width': 4,
      'line-color': ['match', ['get', 'cls'], 2, EXPOSURE_LINE_COLORS[2], 1, EXPOSURE_LINE_COLORS[1], 0, EXPOSURE_LINE_COLORS[0], EXPOSURE_LINE_COLORS[3]],
    },
  })
}

export let shownTour: [number, number][] = []
export function showTour(map: MlMap, tour: Tour | null) {
  shownTour = tour ? tour.points.map((p) => [p.lng, p.lat] as [number, number]) : []
  const src = map.getSource('tour') as GeoJSONSource | undefined
  if (!src) return
  if (!tour) return src.setData({ type: 'FeatureCollection', features: [] })
  const pts = tour.points
  const cls = tour.analysis?.exposure ?? []
  const features: { type: 'Feature'; properties: { cls: number }; geometry: { type: 'LineString'; coordinates: number[][] } }[] = []
  let cur: number[][] = [], curCls = cls[0] ?? EXPOSURE_UNKNOWN
  pts.forEach((p, i) => {
    const c = cls[i] ?? EXPOSURE_UNKNOWN
    cur.push([p.lng, p.lat])
    if (c !== curCls) {
      features.push({ type: 'Feature', properties: { cls: curCls }, geometry: { type: 'LineString', coordinates: cur } })
      cur = [[p.lng, p.lat]]
      curCls = c
    }
  })
  if (cur.length > 1) features.push({ type: 'Feature', properties: { cls: curCls }, geometry: { type: 'LineString', coordinates: cur } })
  src.setData({ type: 'FeatureCollection', features })
  if (pts.length) {
    const lngs = pts.map((p) => p.lng), lats = pts.map((p) => p.lat)
    const b: LngLatBoundsLike = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]]
    map.fitBounds(b, { padding: { top: 60, bottom: 380, left: 30, right: 30 }, maxZoom: 15 })
  }
}

/** The track being recorded right now. */
export function addLiveLayer(map: MlMap) {
  if (map.getSource('live')) return
  map.addSource('live', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({
    id: 'live-casing', type: 'line', source: 'live',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 7 },
  })
  map.addLayer({
    id: 'live-line', type: 'line', source: 'live',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#1f6feb', 'line-width': 4 },
  })
}

export function setLiveTrack(map: MlMap, coords: [number, number][]) {
  const src = map.getSource('live') as GeoJSONSource | undefined
  if (!src) return
  src.setData({
    type: 'FeatureCollection',
    features: coords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] : [],
  })
}
