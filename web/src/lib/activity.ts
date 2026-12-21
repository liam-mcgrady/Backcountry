// Import GPS tracks: Garmin FIT (watch recordings) and GPX (Strava, other apps).

import { Decoder, Stream } from '@garmin/fitsdk'
import { unzipSync } from 'fflate'

export type TrackPoint = { t: number; lat: number; lng: number; ele: number | null; hr: number | null }

export type ImportedTrack = { name: string; sport: string | null; source: 'fit' | 'gpx'; points: TrackPoint[] }

const SEMI_TO_DEG = 180 / 2 ** 31

export async function parseTrackFile(file: File): Promise<ImportedTrack> {
  let buf = await file.arrayBuffer()
  let fname = file.name
  // Garmin Connect "Export Original" gives a .zip holding the .fit file.
  if (/\.zip$/i.test(fname) || new Uint8Array(buf.slice(0, 2)).join() === '80,75') {
    const files = unzipSync(new Uint8Array(buf))
    const entry = Object.entries(files).find(([n]) => /\.(fit|gpx)$/i.test(n))
    if (!entry) throw new Error('no .fit or .gpx file inside the zip')
    fname = entry[0]
    buf = entry[1].slice().buffer
  }
  const base = fname.replace(/\.(fit|gpx)$/i, '').split('/').pop()!
  if (/\.gpx$/i.test(fname) || new TextDecoder().decode(buf.slice(0, 200)).includes('<gpx')) {
    return parseGPX(new TextDecoder().decode(buf), base)
  }
  return parseFIT(buf, base)
}

export function parseFIT(buf: ArrayBuffer, name: string): ImportedTrack {
  const stream = Stream.fromArrayBuffer(buf)
  if (!Decoder.isFIT(stream)) throw new Error('Not a FIT file')
  const decoder = new Decoder(stream)
  const { messages, errors } = decoder.read({ mergeHeartRates: true })
  if (errors.length && !messages.recordMesgs?.length) throw new Error(`FIT file error: ${errors[0]}`)
  const points: TrackPoint[] = []
  for (const r of messages.recordMesgs ?? []) {
    if (r.positionLat == null || r.positionLong == null || !r.timestamp) continue
    const ele = (r as { enhancedAltitude?: number }).enhancedAltitude ?? r.altitude ?? null
    points.push({
      t: new Date(r.timestamp as unknown as Date).getTime(),
      lat: (r.positionLat as number) * SEMI_TO_DEG,
      lng: (r.positionLong as number) * SEMI_TO_DEG,
      ele: ele == null ? null : Number(ele),
      hr: r.heartRate == null ? null : Number(r.heartRate),
    })
  }
  const session = messages.sessionMesgs?.[0]
  const sport = session ? [session.sport, session.subSport].filter(Boolean).join(' / ') : null
  return { name, sport: sport ? String(sport) : null, source: 'fit', points }
}

export function parseGPX(xml: string, name: string): ImportedTrack {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('Not a valid GPX file')
  const points: TrackPoint[] = []
  for (const pt of Array.from(doc.getElementsByTagName('trkpt'))) {
    const time = pt.getElementsByTagName('time')[0]?.textContent
    if (!time) continue
    const ele = pt.getElementsByTagName('ele')[0]?.textContent
    // Heart rate lives in Garmin's TrackPointExtension (<gpxtpx:hr>) when present.
    const hrEl = Array.from(pt.getElementsByTagName('*')).find((e) => e.localName === 'hr')
    points.push({
      t: Date.parse(time),
      lat: Number(pt.getAttribute('lat')),
      lng: Number(pt.getAttribute('lon')),
      ele: ele ? Number(ele) : null,
      hr: hrEl?.textContent ? Number(hrEl.textContent) : null,
    })
  }
  const trkName = doc.getElementsByTagName('name')[0]?.textContent?.trim()
  return { name: trkName || name, sport: doc.getElementsByTagName('type')[0]?.textContent ?? null, source: 'gpx', points }
}
