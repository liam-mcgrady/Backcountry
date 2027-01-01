// Who manages the land: the BLM's national Surface Management Agency map.
//
// Its tiles are flat colors, one per agency, with nothing drawn where the land is private or the owner
// isn't recorded. So a tile is also the data: reading its pixels tells who manages a spot or each part
// of a route, and works offline. The map can't tell private from unknown, so neither do we.

export const LAND_MIN_ZOOM = 5
export const LAND_ZOOM = 14 // the finest the BLM publishes, about 24 ft a pixel in Utah
const TILE = 256

export const landTileUrl = (z: number, x: number, y: number) =>
  `https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer/tile/${z}/${y}/${x}`

export type Agency = { name: string; short: string; src: [number, number, number]; css: string }
/** Index 0 is private or unknown. `src` is the BLM's own color, `css` a stronger one to show over photos. */
export const AGENCIES: Agency[] = [
  { name: 'Private or unknown owner', short: 'Private or unknown', src: [-1, -1, -1], css: '#a21caf' },
  { name: 'US Forest Service land', short: 'Forest Service', src: [204, 235, 197], css: '#22c55e' },
  { name: 'Bureau of Land Management land', short: 'BLM', src: [254, 230, 121], css: '#facc15' },
  { name: 'National Park Service land', short: 'National Park Service', src: [202, 189, 220], css: '#8b5cf6' },
  { name: 'State land', short: 'State', src: [179, 227, 238], css: '#38bdf8' },
  { name: 'City or county land', short: 'City or county', src: [143, 181, 190], css: '#0e7490' },
  { name: 'Tribal land', short: 'Tribal', src: [253, 180, 108], css: '#f97316' },
  { name: 'Fish and Wildlife Service land', short: 'Fish and Wildlife', src: [127, 204, 167], css: '#0d9488' },
  { name: 'Bureau of Reclamation land', short: 'Reclamation', src: [255, 255, 179], css: '#fef08a' },
  { name: 'Military land', short: 'Military', src: [251, 180, 206], css: '#f472b6' },
  { name: 'Other federal land', short: 'Other federal', src: [228, 196, 159], css: '#a8a29e' },
  { name: 'Alaska Native land', short: 'Alaska Native', src: [207, 140, 75], css: '#b45309' },
  { name: 'Alaska Native allotment', short: 'Native allotment', src: [137, 90, 68], css: '#78350f' },
]
/** A color between two agencies, where the tile blends their edge. */
const EDGE = 254
/** The tile didn't load. */
export const LAND_NOT_LOADED = 255

/** Agency for each pixel of a tile. */
export function classify(px: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(px.length / 4)
  const seen = new Map<number, number>()
  for (let i = 0; i < out.length; i++) {
    const o = i * 4
    if (px[o + 3] < 128) continue
    const key = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2]
    let k = seen.get(key)
    if (k == null) {
      k = EDGE
      let best = 10 // see-through edge pixels come back a few shades off
      for (let a = 1; a < AGENCIES.length; a++) {
        const c = AGENCIES[a].src, d = Math.max(Math.abs(c[0] - px[o]), Math.abs(c[1] - px[o + 1]), Math.abs(c[2] - px[o + 2]))
        if (d < best) { best = d; k = a }
      }
      seen.set(key, k)
    }
    out[i] = k
  }
  // Give a blended pixel to its neighbor.
  for (let i = 0; i < out.length; i++) if (out[i] === EDGE) out[i] = i % TILE && out[i - 1] !== EDGE ? out[i - 1] : i >= TILE && out[i - TILE] !== EDGE ? out[i - TILE] : 0
  return out
}

const tiles = new Map<string, Promise<Uint8Array>>()
async function loadTile(z: number, x: number, y: number): Promise<Uint8Array> {
  const r = await fetch(landTileUrl(z, x, y), { signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`Land tile ${r.status}`)
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const g = new OffscreenCanvas(TILE, TILE).getContext('2d', { willReadFrequently: true })!
  g.drawImage(bmp, 0, 0)
  bmp.close()
  return classify(g.getImageData(0, 0, TILE, TILE).data)
}
function landTile(z: number, x: number, y: number): Promise<Uint8Array> {
  const k = `${z}/${x}/${y}`
  let t = tiles.get(k)
  if (t) tiles.delete(k) // keep the ones in use at the end of the line
  else t = loadTile(z, x, y).catch((e) => { tiles.delete(k); throw e })
  tiles.set(k, t)
  if (tiles.size > 150) tiles.delete(tiles.keys().next().value!)
  return t
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** The map picture for a tile: agencies in solid color, private or unknown in stripes. */
export async function renderLand(z: number, x: number, y: number) {
  const cls = await landTile(z, x, y)
  const colors = AGENCIES.map((a) => rgb(a.css))
  const img = new ImageData(TILE, TILE)
  for (let i = 0; i < cls.length; i++) {
    const k = cls[i], c = colors[k]
    const stripe = ((i % TILE) + Math.floor(i / TILE)) % 16 < 4
    img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]
    img.data[i * 4 + 3] = k === 0 ? (stripe ? 255 : 50) : 170
  }
  return createImageBitmap(img)
}

/** Where a spot falls: tile and pixel at LAND_ZOOM. */
export function pixelOf(lng: number, lat: number) {
  const n = 2 ** LAND_ZOOM * TILE, r = (lat * Math.PI) / 180
  const gx = Math.floor(((lng + 180) / 360) * n), gy = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  return { x: Math.floor(gx / TILE), y: Math.floor(gy / TILE), c: gx % TILE, r: gy % TILE }
}

/** Agencies at many points, LAND_NOT_LOADED where the tile didn't load. */
export async function landForPoints(pts: { lng: number; lat: number }[]): Promise<Uint8Array> {
  const out = new Uint8Array(pts.length).fill(LAND_NOT_LOADED)
  const by = new Map<string, { x: number; y: number; at: [number, number][] }>()
  pts.forEach((p, i) => {
    const q = pixelOf(p.lng, p.lat), k = `${q.x}/${q.y}`
    const t = by.get(k) ?? { x: q.x, y: q.y, at: [] }
    t.at.push([i, q.r * TILE + q.c])
    by.set(k, t)
  })
  await Promise.all([...by.values()].map(async (t) => {
    const cls = await landTile(LAND_ZOOM, t.x, t.y).catch(() => null)
    if (cls) for (const [i, at] of t.at) out[i] = cls[at]
  }))
  return out
}

const NEAR_PX = 4 // about 100 ft
/** The agency at a spot, and any others within about 100 ft. */
export async function landAt(lng: number, lat: number): Promise<{ at: number; near: number[] }> {
  const deg = 360 / (2 ** LAND_ZOOM * TILE), latDeg = deg * Math.cos((lat * Math.PI) / 180)
  const pts = [{ lng, lat }]
  for (let i = 0; i < 8; i++) for (const f of [0.5, 1]) pts.push({ lng: lng + Math.cos((i * Math.PI) / 4) * NEAR_PX * f * deg, lat: lat + Math.sin((i * Math.PI) / 4) * NEAR_PX * f * latDeg })
  const [at, ...rest] = await landForPoints(pts)
  return { at, near: [...new Set(rest)].filter((k) => k !== at && k !== LAND_NOT_LOADED) }
}

export function landHTML({ at, near }: { at: number; near: number[] }) {
  if (at === LAND_NOT_LOADED) return 'Land owner not checked: the map didn’t load.'
  return `<b>${AGENCIES[at].name}</b>${near.length ? `<br>Close to a boundary with ${near.map((k) => AGENCIES[k].short.replace(/^(Private|Other|State|City|Military|Tribal)/, (s) => s.toLowerCase())).join(' and ')} land` : ''}`
}

export type LandSpan = { agency: number; from: number; to: number }
/** Unbroken stretches of a route by agency, in meters from the start. */
export function landSpans(d: number[], cls: Uint8Array): LandSpan[] {
  const out: LandSpan[] = []
  for (let i = 1; i < d.length; i++) {
    // The stretch between two points belongs half to each.
    const mid = (d[i - 1] + d[i]) / 2
    for (const [k, a, b] of [[cls[i - 1], d[i - 1], mid], [cls[i], mid, d[i]]]) {
      const last = out.at(-1)
      if (last?.agency === k) last.to = b
      else out.push({ agency: k, from: a, to: b })
    }
  }
  return out.filter((s) => s.to > s.from)
}

const STEP_M = 8 // about one pixel, so a narrow parcel isn't stepped over
export async function routeLand(samples: { lng: number; lat: number; d: number }[]): Promise<LandSpan[]> {
  const pts: { lng: number; lat: number; d: number }[] = samples.slice(0, 1)
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i], n = Math.max(1, Math.ceil((b.d - a.d) / STEP_M))
    for (let j = 1; j <= n; j++) pts.push({ lng: a.lng + ((b.lng - a.lng) * j) / n, lat: a.lat + ((b.lat - a.lat) * j) / n, d: a.d + ((b.d - a.d) * j) / n })
  }
  return landSpans(pts.map((p) => p.d), await landForPoints(pts))
}

/** Total distance by agency, longest first. */
export function landTotals(spans: LandSpan[]) {
  const m = new Map<number, number>()
  for (const s of spans) m.set(s.agency, (m.get(s.agency) ?? 0) + s.to - s.from)
  return [...m].map(([agency, meters]) => ({ agency, meters })).sort((a, b) => b.meters - a.meters)
}

const MI = 1609.344
export const miles = (m: number) => (m < 0.1 * MI ? `${Math.max(10, Math.round((m * 3.28084) / 10) * 10)} ft` : `${(m / MI).toFixed(1)} mi`)
