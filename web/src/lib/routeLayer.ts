import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import type { LngLat, RouteSample } from './route'
import { EXPOSURE_LINE_COLORS } from './tourLayer'
import { FONT_B } from './resorts'

type FC = { type: 'FeatureCollection'; features: { type: 'Feature'; properties: Record<string, number | string>; geometry: { type: 'LineString' | 'Point'; coordinates: number[] | number[][] } }[] }
const empty = (): FC => ({ type: 'FeatureCollection', features: [] })

export function addRouteLayer(map: MlMap) {
  if (map.getSource('route')) return
  map.addSource('route', { type: 'geojson', data: empty() })
  map.addSource('route-cursor', { type: 'geojson', data: empty() })
  map.addSource('route-pick', { type: 'geojson', data: empty() })
  map.addSource('route-marks', { type: 'geojson', data: empty() })
  map.addImage('route-arrow', arrowImage(), { pixelRatio: 2 })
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
  // Direction of travel: chevrons along the line.
  map.addLayer({
    id: 'route-arrows', type: 'symbol', source: 'route',
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 11, 70, 15, 110],
      'icon-image': 'route-arrow', 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 14, 1.25, 17, 1.7],
      'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
  })
  // Start, turnaround and finish.
  map.addLayer({
    id: 'route-marks-dot', type: 'circle', source: 'route-marks',
    paint: {
      'circle-radius': 9, 'circle-stroke-width': 3, 'circle-stroke-color': '#fff',
      'circle-color': ['match', ['get', 'kind'], 'start', '#16a34a', 'turn', '#f59e0b', 'finish', '#dc2626', 'startfinish', '#16a34a', '#334155'],
    },
  })
  map.addLayer({
    id: 'route-marks-label', type: 'symbol', source: 'route-marks',
    layout: {
      'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 13, 'text-anchor': 'left', 'text-offset': [1.1, 0],
      'text-allow-overlap': true, 'text-ignore-placement': true,
    },
    paint: { 'text-color': '#111827', 'text-halo-color': '#fff', 'text-halo-width': 2 },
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
  ;(map.getSource('route-marks') as GeoJSONSource | undefined)?.setData(routeMarks(wps))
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

const distM = (a: LngLat, b: LngLat) => {
  const k = Math.cos((a[1] * Math.PI) / 180)
  return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111_320
}

/**
 * Start, finish and (for out-and-backs and loops, which end within 200 m of the start) the
 * turnaround: the point farthest from the start.
 */
export function routeEnds(wps: LngLat[]): { start: LngLat; finish: LngLat; turn: LngLat | null; loop: boolean } | null {
  if (wps.length < 2) return null
  const start = wps[0], finish = wps[wps.length - 1]
  const loop = distM(start, finish) < 200
  let turn: LngLat | null = null
  if (loop) {
    let far = 0
    for (const p of wps) { const d = distM(start, p); if (d > far) { far = d; turn = p } }
  }
  return { start, finish, turn, loop }
}

function routeMarks(wps: LngLat[]): FC {
  const fc = empty()
  const e = routeEnds(wps)
  if (!e) return fc
  const pt = (c: LngLat, kind: string, label: string) => fc.features.push({ type: 'Feature', properties: { kind, label }, geometry: { type: 'Point', coordinates: c } })
  if (e.loop) { pt(e.start, 'startfinish', 'Start / Finish'); if (e.turn) pt(e.turn, 'turn', 'Turnaround') }
  else { pt(e.start, 'start', 'Start'); pt(e.finish, 'finish', 'Finish') }
  return fc
}

/** A white chevron with a dark edge, pointing along the line (right = direction of travel). */
function arrowImage() {
  const w = 40, h = 40
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const g = c.getContext('2d')!
  g.lineJoin = 'round'; g.lineCap = 'round'
  const path = () => { g.beginPath(); g.moveTo(13, 9); g.lineTo(27, 20); g.lineTo(13, 31) }
  path(); g.strokeStyle = 'rgba(11,18,32,0.85)'; g.lineWidth = 10; g.stroke()
  path(); g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.stroke()
  const d = g.getImageData(0, 0, w, h)
  return { width: w, height: h, data: new Uint8Array(d.data.buffer) }
}
