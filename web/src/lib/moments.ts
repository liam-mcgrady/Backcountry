// Moments on a tour recap: a note and/or photos and videos pinned to a point in time
// along the track. Stored on this device (IndexedDB, media as blobs).
import { dbAll, dbDelete, dbPut } from './db'

export type MomentMedia = { id: string; kind: 'photo' | 'video'; type: string; name: string; blob: Blob }
export type Moment = {
  id: string
  tourId: string
  /** Seconds after the tour's start. */
  t: number
  lng: number
  lat: number
  note: string
  media: MomentMedia[]
  createdAt: string
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
export const newId = uid

export async function listMoments(tourId: string) {
  return (await dbAll<Moment>('moments')).filter((m) => m.tourId === tourId).sort((a, b) => a.t - b.t)
}
export const saveMoment = (m: Moment) => dbPut('moments', m)
export const deleteMoment = (id: string) => dbDelete('moments', id)
/** Deletes a tour with its moments: nothing else shows them, and videos take a lot of room. */
export async function deleteTour(tourId: string) {
  // Moments first, so none are left without a tour. If anything fails, put back what was already deleted.
  const gone: Moment[] = []
  try {
    for (const m of await listMoments(tourId)) { await deleteMoment(m.id); gone.push(m) }
    await dbDelete('tours', tourId)
  } catch (e) {
    for (const m of gone) await saveMoment(m).catch(() => {})
    throw e
  }
}

export function toMedia(f: File): MomentMedia {
  return { id: uid(), kind: f.type.startsWith('video') ? 'video' : 'photo', type: f.type, name: f.name, blob: f }
}

// ---- When was it taken? --------------------------------------------------------------

/** JPEG EXIF DateTimeOriginal (+ OffsetTimeOriginal when present), as epoch ms. */
function exifTime(buf: ArrayBuffer): number | null {
  const v = new DataView(buf)
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null
  let o = 2
  while (o + 4 < v.byteLength) {
    const marker = v.getUint16(o), len = v.getUint16(o + 2)
    if (marker === 0xffe1 && v.getUint32(o + 4) === 0x45786966) { // "Exif"
      const t0 = o + 10, le = v.getUint16(t0) === 0x4949
      const u16 = (p: number) => v.getUint16(t0 + p, le), u32 = (p: number) => v.getUint32(t0 + p, le)
      const str = (p: number, n: number) => { let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(t0 + p + i); if (c) s += String.fromCharCode(c) } return s }
      const tags = (ifd: number) => {
        const out: Record<number, string | number> = {}
        const n = u16(ifd)
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2), cnt = u32(e + 4)
          if (type === 2) out[tag] = str(cnt > 4 ? u32(e + 8) : e + 8, cnt)
          else if (type === 4) out[tag] = u32(e + 8)
        }
        return out
      }
      const ifd0 = tags(u32(4))
      const exif = typeof ifd0[0x8769] === 'number' ? tags(ifd0[0x8769] as number) : {}
      const dt = (exif[0x9003] ?? ifd0[0x0132]) as string | undefined
      const m = dt?.match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/)
      if (!m) return null
      const off = (exif[0x9011] as string | undefined)?.match(/([+-]\d\d):?(\d\d)/)
      const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`
      return off ? Date.parse(`${iso}${off[1]}:${off[2]}`) : new Date(iso).getTime() // no offset: phone's local time
    }
    if ((marker & 0xff00) !== 0xff00) break
    o += 2 + len
  }
  return null
}

/** MP4/MOV creation time from the 'mvhd' box (seconds since 1904, UTC). */
function mvhdTime(buf: ArrayBuffer): number | null {
  const b = new Uint8Array(buf), v = new DataView(buf)
  for (let i = 4; i + 16 < b.length; i++) {
    if (b[i] === 0x6d && b[i + 1] === 0x76 && b[i + 2] === 0x68 && b[i + 3] === 0x64) { // "mvhd"
      const ver = b[i + 4]
      const secs = ver === 1 ? Number(v.getBigUint64(i + 8)) : v.getUint32(i + 8)
      if (secs > 0) return (secs - 2082844800) * 1000
    }
  }
  return null
}

/**
 * When a photo or video was taken (epoch ms), or null if it can't tell.
 * File dates are only trusted if they fall inside [from, to] (the picker often sets them to "now").
 */
export async function captureTime(f: File, from: number, to: number): Promise<number | null> {
  try {
    if (/jpe?g/i.test(f.type) || /\.jpe?g$/i.test(f.name)) {
      const t = exifTime(await f.slice(0, 256 * 1024).arrayBuffer())
      if (t) return t
    } else if (f.type.startsWith('video')) {
      const t = mvhdTime(await f.slice(0, 1 << 20).arrayBuffer()) ?? mvhdTime(await f.slice(Math.max(0, f.size - (1 << 20))).arrayBuffer())
      if (t) return t
    }
  } catch { /* fall through */ }
  const lm = f.lastModified
  return lm >= from - 3600_000 && lm <= to + 3600_000 ? lm : null
}
