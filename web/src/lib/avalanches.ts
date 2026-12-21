// Historical avalanche records shown on the map.
//
// Records come from public/data/avalanches.json, which a scheduled job fills from the
// Utah Avalanche Center's API. The app only reads the file, so it works offline once
// loaded (the service worker caches it).

import type { GeoJSONSource, GeoJSONSourceSpecification, Map as MlMap } from 'maplibre-gl'

export type AvalancheRecord = {
  id: string
  date: string // ISO date (YYYY-MM-DD)
  region?: string // e.g. "Salt Lake"
  location?: string // place name, e.g. "Mount Superior - South Face"
  lat: number
  lng: number
  trigger?: string // e.g. "Skier", "Natural", "Explosive"
  size?: string // destructive size, e.g. "D2"
  depthIn?: number
  widthFt?: number
  verticalFt?: number
  aspect?: string // N, NE, ...
  elevationFt?: number
  slopeAngle?: number
  avalancheType?: string // e.g. "Soft Slab", "Wet Loose"
  weakLayer?: string // e.g. "Faceted Snow", "Depth Hoar"
  caught?: number
  carried?: number
  buried?: number
  injured?: number
  killed?: number
  summary?: string // observer narrative
  weather?: string // conditions noted with the observation
  url?: string // link to the full UAC record
}

export type AvalancheData = { updated: string | null; source: string; records: AvalancheRecord[] }

export async function loadAvalanches(): Promise<AvalancheData> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/avalanches.json`)
  if (!res.ok) throw new Error(`avalanches.json: ${res.status}`)
  return res.json()
}

export function outcome(r: AvalancheRecord): 'fatal' | 'injury' | 'buried' | 'caught' | 'none' {
  if (r.killed) return 'fatal'
  if (r.injured) return 'injury'
  if (r.buried) return 'buried'
  if (r.caught || r.carried) return 'caught'
  return 'none'
}

export const OUTCOME_STYLE = {
  fatal: { color: '#111111', label: 'Fatal' },
  injury: { color: '#7b1fa2', label: 'Injury' },
  buried: { color: '#c2185b', label: 'Buried' },
  caught: { color: '#e53935', label: 'Caught' },
  none: { color: '#1e6fd9', label: 'No one caught' },
} as const

const SIZE_RADIUS: Record<string, number> = { D1: 5, 'D1.5': 5.5, D2: 6.5, 'D2.5': 7.5, D3: 8.5, 'D3.5': 9.5, D4: 10.5, D5: 12 }

export function toGeoJSON(records: AvalancheRecord[]): Extract<GeoJSONSourceSpecification['data'], { type: 'FeatureCollection' }> {
  const now = Date.now()
  return {
    type: 'FeatureCollection',
    features: records.map((r) => ({
      type: 'Feature',
      id: r.id,
      geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
      properties: {
        id: r.id,
        outcome: outcome(r),
        radius: SIZE_RADIUS[r.size ?? ''] ?? 6,
        ageYears: (now - Date.parse(r.date)) / (365.25 * 864e5),
      },
    })),
  }
}

export function addAvalancheLayer(map: MlMap) {
  if (map.getSource('avalanches')) return
  map.addSource('avalanches', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({
    id: 'avalanches',
    type: 'circle',
    source: 'avalanches',
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.5, ['get', 'radius']], 14, ['get', 'radius']],
      'circle-color': ['match', ['get', 'outcome'],
        'fatal', OUTCOME_STYLE.fatal.color, 'injury', OUTCOME_STYLE.injury.color,
        'buried', OUTCOME_STYLE.buried.color, 'caught', OUTCOME_STYLE.caught.color, OUTCOME_STYLE.none.color],
      // Recent slides are solid; older ones fade.
      'circle-opacity': ['interpolate', ['linear'], ['get', 'ageYears'], 0, 0.95, 5, 0.5, 15, 0.3],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1.5,
    },
  })
}

export function setAvalancheData(map: MlMap, records: AvalancheRecord[]) {
  ;(map.getSource('avalanches') as GeoJSONSource | undefined)?.setData(toGeoJSON(records))
}

/** Great-circle distance in metres. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000, toRad = Math.PI / 180
  const dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

export function nearby(records: AvalancheRecord[], lat: number, lng: number, radiusM: number) {
  return records
    .map((r) => ({ r, d: distanceM(lat, lng, r.lat, r.lng) }))
    .filter((x) => x.d <= radiusM)
    .sort((a, b) => b.r.date.localeCompare(a.r.date))
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function fmtDate(iso: string) {
  return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function people(r: AvalancheRecord) {
  const parts: string[] = []
  if (r.caught) parts.push(`${r.caught} caught`)
  if (r.carried) parts.push(`${r.carried} carried`)
  if (r.buried) parts.push(`${r.buried} buried`)
  if (r.injured) parts.push(`${r.injured} injured`)
  if (r.killed) parts.push(`${r.killed} killed`)
  return parts.length ? parts.join(', ') : 'No one caught'
}

/** Full record as popup HTML. All values are escaped (they come from outside data). */
export function recordHTML(r: AvalancheRecord) {
  const o = OUTCOME_STYLE[outcome(r)]
  const dims = [
    r.depthIn != null && `${r.depthIn}" deep`,
    r.widthFt != null && `${r.widthFt.toLocaleString()}' wide`,
    r.verticalFt != null && `${r.verticalFt.toLocaleString()}' vertical`,
  ].filter(Boolean).join(' · ')
  const terrain = [
    r.aspect, r.elevationFt != null && `${r.elevationFt.toLocaleString()} ft`, r.slopeAngle != null && `${r.slopeAngle}°`,
  ].filter(Boolean).join(' · ')
  const row = (k: string, v: unknown) => (v ? `<div><span class="k">${k}</span> ${esc(v)}</div>` : '')
  return `<div class="pt av">
    <div class="av-head"><b>${esc(r.location || 'Avalanche')}</b></div>
    <div class="muted">${esc(fmtDate(r.date))}${r.region ? ' · ' + esc(r.region) : ''}</div>
    <div><span class="tag" style="background:${o.color};color:#fff">${esc(people(r))}</span></div>
    ${row('Trigger', r.trigger)}
    ${row('Type', [r.avalancheType, r.size].filter(Boolean).join(', '))}
    ${row('Size', dims)}
    ${row('Terrain', terrain)}
    ${row('Weak layer', r.weakLayer)}
    ${row('Conditions', r.weather)}
    ${r.summary ? `<div class="av-sum">${esc(r.summary)}</div>` : ''}
    ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">Full report (UAC)</a>` : ''}
  </div>`
}

/** Short list for the "near this point" section of the terrain popup. */
export function nearbyHTML(list: { r: AvalancheRecord; d: number }[], radiusMi: number) {
  if (!list.length) return `<div class="muted">No recorded avalanches within ${radiusMi} mi</div>`
  const items = list.slice(0, 4).map(({ r, d }) => {
    const o = OUTCOME_STYLE[outcome(r)]
    return `<li data-av="${esc(r.id)}"><i style="background:${o.color}"></i>${esc(fmtDate(r.date))} · ${esc(r.size || '')} ${esc(r.trigger || '')}
      <span class="muted">${(d / 1609.34).toFixed(1)} mi</span></li>`
  }).join('')
  return `<div class="av-near"><b>${list.length} avalanche${list.length > 1 ? 's' : ''}</b> recorded within ${radiusMi} mi<ul>${items}</ul></div>`
}
