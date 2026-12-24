// Ski resort lifts, runs and boundaries (OpenStreetMap via Overture Maps; built by
// scripts/fetch-resorts.py into public/data/resorts.geojson).

import type { ExpressionSpecification, LayerSpecification, SourceSpecification } from 'maplibre-gl'

const BASE = import.meta.env.BASE_URL
/** Self-hosted label fonts so labels also work offline. */
export const GLYPHS = `${location.origin}${BASE}fonts/{fontstack}/{range}.pbf`
export const RESORTS_URL = `${BASE}data/resorts.geojson`
export const RESORT_LAYERS = ['resort-area', 'resort-outline', 'run-area', 'run-line', 'run-label', 'lift-line', 'lift-label', 'resort-label']

// North American trail-rating colours.
export const DIFF = {
  novice: { color: '#16a34a', label: 'Easiest' },
  easy: { color: '#16a34a', label: 'Easiest (green circle)' },
  intermediate: { color: '#2563eb', label: 'More difficult (blue square)' },
  advanced: { color: '#111827', label: 'Most difficult (black diamond)' },
  expert: { color: '#111827', label: 'Experts only (double black)' },
  freeride: { color: '#ea580c', label: 'Freeride / off-piste' },
  extreme: { color: '#ea580c', label: 'Extreme' },
} as const

const diffColor = ['match', ['get', 'diff'], ...Object.entries(DIFF).flatMap(([k, v]) => [k, v.color]), '#64748b'] as never
const FONT = ['Noto Sans Regular']
export const FONT_B = ['Noto Sans Medium']
const vis = (on: boolean) => (on ? 'visible' : 'none') as 'visible' | 'none'

export const resortSource: SourceSpecification = {
  type: 'geojson', data: RESORTS_URL, attribution: '© OpenStreetMap contributors', tolerance: 0.3,
}

export function resortLayers(on = true): LayerSpecification[] {
  const v = vis(on)
  const isRun = ['==', ['get', 'kind'], 'run'] as ExpressionSpecification
  return [
    {
      id: 'resort-area', type: 'fill', source: 'resorts', filter: ['==', ['get', 'kind'], 'resort'], layout: { visibility: v },
      paint: { 'fill-color': '#60a5fa', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.12, 14, 0.04] },
    },
    {
      id: 'resort-outline', type: 'line', source: 'resorts', filter: ['==', ['get', 'kind'], 'resort'], layout: { visibility: v },
      paint: { 'line-color': '#1d4ed8', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.7 },
    },
    {
      id: 'run-area', type: 'fill', source: 'resorts', minzoom: 12, filter: ['all', isRun, ['==', ['get', 'area'], 1]],
      layout: { visibility: v }, paint: { 'fill-color': diffColor, 'fill-opacity': 0.12 },
    },
    {
      id: 'run-line', type: 'line', source: 'resorts', minzoom: 11.5, filter: ['all', isRun, ['==', ['get', 'area'], 0]],
      layout: { visibility: v, 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': diffColor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 15, 2.6],
        'line-opacity': 0.85,
        // Uphill/skin routes and cat-track connectors dashed.
        'line-dasharray': ['case', ['in', ['get', 'piste'], ['literal', ['skitour', 'connection', 'nordic', 'sled']]], ['literal', [2, 1.5]], ['literal', [1, 0]]] as never,
      },
    },
    {
      id: 'run-label', type: 'symbol', source: 'resorts', minzoom: 13.5, filter: ['all', isRun, ['!=', ['get', 'name'], '']],
      layout: {
        visibility: v, 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 13.5, 10.5, 16, 13], 'text-max-angle': 35, 'symbol-spacing': 280,
      },
      paint: { 'text-color': diffColor, 'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.6 },
    },
    {
      id: 'lift-line', type: 'line', source: 'resorts', minzoom: 10.5, filter: ['==', ['get', 'kind'], 'lift'],
      layout: { visibility: v },
      paint: { 'line-color': '#b91c1c', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 15, 2.4], 'line-dasharray': [4, 1] },
    },
    {
      id: 'lift-label', type: 'symbol', source: 'resorts', minzoom: 12.5, filter: ['all', ['==', ['get', 'kind'], 'lift'], ['!=', ['get', 'name'], '']],
      layout: {
        visibility: v, 'symbol-placement': 'line-center', 'text-field': ['get', 'name'], 'text-font': FONT_B,
        'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 11, 16, 14], 'text-max-angle': 40, 'text-offset': [0, -0.75],
      },
      paint: { 'text-color': '#991b1b', 'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.8 },
    },
    {
      id: 'resort-label', type: 'symbol', source: 'resorts', maxzoom: 13, filter: ['==', ['get', 'kind'], 'resort'],
      layout: {
        visibility: v, 'text-field': ['get', 'name'], 'text-font': FONT_B, 'text-size': 13, 'text-transform': 'uppercase',
        'text-letter-spacing': 0.08, 'symbol-placement': 'point',
      },
      paint: { 'text-color': '#1e3a8a', 'text-halo-color': 'rgba(255,255,255,.9)', 'text-halo-width': 2 },
    },
  ]
}

const LIFT_TYPES: Record<string, string> = {
  chair_lift: 'Chairlift', gondola: 'Gondola', cable_car: 'Aerial tram', magic_carpet: 'Magic carpet',
  rope_tow: 'Rope tow', platter: 'Platter lift', t_bar: 'T-bar', mixed_lift: 'Chondola',
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Popup line for a tapped lift or run. */
export function resortFeatureHTML(p: Record<string, unknown>) {
  if (p.kind === 'lift') {
    const occ = Number(p.occupancy) ? ` · ${p.occupancy}-seat` : ''
    return `<div class="resort-hit"><b>🚡 ${esc(String(p.name || 'Unnamed lift'))}</b><div class="muted">${LIFT_TYPES[String(p.type)] ?? 'Lift'}${occ}</div></div>`
  }
  const d = DIFF[p.diff as keyof typeof DIFF]
  const what = p.piste === 'skitour' ? 'Uphill / skin route' : p.piste === 'connection' ? 'Connector' : p.piste === 'snow_park' ? 'Terrain park'
    : d ? d.label : 'Run'
  return `<div class="resort-hit"><b><i class="dot" style="background:${d?.color ?? '#64748b'}"></i>${esc(String(p.name || 'Unnamed run'))}</b>
    <div class="muted">${what}${p.grooming ? ` · ${esc(String(p.grooming)).replace(/_/g, ' ')}` : ''}</div></div>`
}
