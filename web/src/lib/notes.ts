// Field notes: GPS-tagged observations, stored on the phone (IndexedDB), with optional photos.

import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { dbAll, dbDelete, dbGet, dbPut } from './db'

export const NOTE_KINDS = {
  general: { label: 'Note', color: '#2d7be5' },
  redflag: { label: 'Red flag', color: '#d61928' },
  avalanche: { label: 'Avalanche seen', color: '#111111' },
  snowpit: { label: 'Snowpit / test', color: '#7b1fa2' },
  weather: { label: 'Weather', color: '#0f9d9a' },
  // Waypoints (onX-style markups)
  parking: { label: 'Trailhead / parking', color: '#475569' },
  summit: { label: 'Summit / objective', color: '#ea580c' },
  transition: { label: 'Transition', color: '#16a34a' },
  hazard: { label: 'Hazard', color: '#f59e0b' },
} as const
export type NoteKind = keyof typeof NOTE_KINDS

/** The classic signs that the snowpack is unstable right now. Any one is a reason to back off. */
export const RED_FLAGS = [
  'Recent avalanches (last day or two)',
  'Shooting cracks',
  'Collapsing / "whumpf" sounds',
  'Heavy new snow (≈1"/hr or a foot+ in 24 h)',
  'Wind loading (snow blowing, fresh drifts, cornices growing)',
  'Rapid warming or rain on snow',
] as const

export const STABILITY_TESTS = ['ECT', 'CT', 'PST', 'Hand shear', 'Ski cut / test slope'] as const

export type FieldNote = {
  id: string
  createdAt: number
  lat: number | null
  lng: number | null
  accuracyM: number | null
  locationSource: 'gps' | 'map' | 'none'
  kind: NoteKind
  title: string
  text: string
  redFlags: string[]
  // Snowpit
  hsCm?: number | null // total snow depth
  test?: string
  result?: string // e.g. "ECTP 14 @ 45 cm"
  failureDepthCm?: number | null
  // Weather
  sky?: string
  wind?: string
  tempF?: number | null
  precip?: string
  // Avalanche seen
  avAspect?: string
  avSize?: string
  avTrigger?: string
  photoIds: string[]
}

export type Photo = { id: string; blob: Blob }

export const loadNotes = () => dbAll<FieldNote>('notes').then((n) => n.sort((a, b) => b.createdAt - a.createdAt))
export const saveNote = (n: FieldNote) => dbPut('notes', n)
export async function deleteNote(n: FieldNote) {
  await Promise.all(n.photoIds.map((id) => dbDelete('photos', id)))
  await dbDelete('notes', n.id)
}
export const loadPhoto = (id: string) => dbGet<Photo>('photos', id)

/** Shrink a camera photo (often 4–8 MB) to ~1600 px JPEG before storing it. */
export async function savePhoto(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const canvas = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale))
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
  const id = crypto.randomUUID()
  await dbPut<Photo>('photos', { id, blob })
  return id
}

export function blankNote(at?: { lng: number; lat: number }): FieldNote {
  return {
    id: crypto.randomUUID(), createdAt: Date.now(), lat: at?.lat ?? null, lng: at?.lng ?? null, accuracyM: null,
    locationSource: at ? 'map' : 'none',
    kind: at ? 'summit' : 'general', title: '', text: '', redFlags: [], photoIds: [],
  }
}

/** Human-readable summary, e.g. for sharing an observation with partners or the UAC. */
export function noteText(n: FieldNote) {
  const L: string[] = []
  L.push(`${NOTE_KINDS[n.kind].label}: ${n.title || ''}`.trim())
  L.push(new Date(n.createdAt).toLocaleString('en-US'))
  if (n.lat != null && n.lng != null) L.push(`Location: ${n.lat.toFixed(5)}, ${n.lng.toFixed(5)}`)
  if (n.redFlags.length) L.push(`Red flags: ${n.redFlags.join('; ')}`)
  if (n.kind === 'snowpit') {
    if (n.hsCm != null) L.push(`Snow depth: ${n.hsCm} cm`)
    if (n.test || n.result) L.push(`Test: ${[n.test, n.result].filter(Boolean).join(' ')}`)
    if (n.failureDepthCm != null) L.push(`Failure depth: ${n.failureDepthCm} cm`)
  }
  if (n.kind === 'avalanche') L.push(`Avalanche: ${[n.avSize, n.avAspect, n.avTrigger].filter(Boolean).join(', ')}`)
  if (n.kind === 'weather') L.push(`Weather: ${[n.sky, n.wind, n.tempF != null ? `${n.tempF}°F` : '', n.precip].filter(Boolean).join(', ')}`)
  if (n.text) L.push(n.text)
  return L.join('\n')
}

// ---- Map layer -------------------------------------------------------------

export function addNotesLayer(map: MlMap) {
  if (map.getSource('notes')) return
  map.addSource('notes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({
    id: 'notes', type: 'circle', source: 'notes',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 14, 8],
      'circle-color': ['match', ['get', 'kind'], ...Object.entries(NOTE_KINDS).flatMap(([k, v]) => [k, v.color]), '#2d7be5'] as never,
      'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
    },
  })
}

export function setNotesData(map: MlMap, notes: FieldNote[]) {
  ;(map.getSource('notes') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: notes.filter((n) => n.lat != null && n.lng != null).map((n) => ({
      type: 'Feature', properties: { id: n.id, kind: n.kind }, geometry: { type: 'Point', coordinates: [n.lng!, n.lat!] },
    })),
  })
}
