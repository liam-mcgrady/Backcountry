import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { phasesOf, type LngLat, type RouteSample } from './route'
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
  map.addSource('route-phase', { type: 'geojson', data: empty() })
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
    id: 'route-line', type: 'line', source: 'route', filter: ['!=', ['get', 'phase'], 'up'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 6.5, 17, 10],
      'line-color': ['match', ['get', 'cls'], 2, EXPOSURE_LINE_COLORS[2], 1, EXPOSURE_LINE_COLORS[1], 0, EXPOSURE_LINE_COLORS[0], 3, EXPOSURE_LINE_COLORS[3], '#2563eb'],
    },
  })
  map.addLayer({
    id: 'route-line-skin', type: 'line', source: 'route', filter: ['==', ['get', 'phase'], 'up'],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-dasharray': [1.6, 1.1],
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 6.5, 17, 10],
      'line-color': ['match', ['get', 'cls'], 2, EXPOSURE_LINE_COLORS[2], 1, EXPOSURE_LINE_COLORS[1], 0, EXPOSURE_LINE_COLORS[0], 3, EXPOSURE_LINE_COLORS[3], '#2563eb'],
    },
  })
  // Skin / Ski labels along each leg.
  map.addLayer({
    id: 'route-phase-label', type: 'symbol', source: 'route-phase',
    layout: {
      'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 12,
      'text-offset': [0, -1.3], 'text-keep-upright': true, 'text-allow-overlap': false,
    },
    paint: { 'text-color': ['match', ['get', 'phase'], 'up', '#4c1d95', '#0b3d91'], 'text-halo-color': '#fff', 'text-halo-width': 2.2 },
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
export let shownRoute: LngLat[] = []
export function setRouteLine(map: MlMap, wps: LngLat[], samples?: RouteSample[] | null) {
  shownRoute = samples && samples.length > 1 ? samples.map((x) => [x.lng, x.lat] as LngLat) : wps
  const src = map.getSource('route') as GeoJSONSource | undefined
  if (!src) return
  const fc = empty()
  const labels = empty()
  if (samples && samples.length > 1) {
    // Phase per sample: skinning up or skiing down.
    const legs = phasesOf(samples)
    const phase: string[] = new Array(samples.length).fill('up')
    for (const l of legs) for (let q = l.i; q <= l.j; q++) phase[q] = l.phase
    const key = (i: number) => `${samples[i].exposure}|${phase[i]}`
    let cur: number[][] = [[samples[0].lng, samples[0].lat]], k = key(1)
    const push = () => { const [cls, ph] = k.split('|'); fc.features.push({ type: 'Feature', properties: { cls: +cls, phase: ph }, geometry: { type: 'LineString', coordinates: cur } }) }
    for (let i = 1; i < samples.length; i++) {
      cur.push([samples[i].lng, samples[i].lat])
      if (i + 1 < samples.length && key(i + 1) !== k) { push(); cur = [[samples[i].lng, samples[i].lat]]; k = key(i + 1) }
    }
    if (cur.length > 1) push()
    // A "Skin" / "Ski" label on each leg long enough to read.
    for (const l of legs) {
      if (l.lengthM < 250) continue
      labels.features.push({ type: 'Feature', properties: { label: l.phase === 'up' ? `SKIN UP ${Math.round(l.gainM * 3.28084).toLocaleString()}′` : `SKI DOWN ${Math.round(-l.gainM * 3.28084).toLocaleString()}′`, phase: l.phase },
        geometry: { type: 'LineString', coordinates: samples.slice(l.i, l.j + 1).map((x) => [x.lng, x.lat]) } })
    }
  } else if (wps.length > 1) {
    fc.features.push({ type: 'Feature', properties: { cls: -1, phase: 'down' }, geometry: { type: 'LineString', coordinates: wps } })
  }
  ;(map.getSource('route-phase') as GeoJSONSource | undefined)?.setData(labels)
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
