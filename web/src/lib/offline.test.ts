import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_BASEMAP, CACHE_DEM, MAX_TILES, ZONES, clearOffline, countTiles, offlineBase, planDownload, runDownload, type DownloadPlan } from './offline'

// layers.ts reads the page address as it loads.
vi.hoisted(() => vi.stubGlobal('location', { origin: 'https://example.test' }))

const plan: DownloadPlan = {
  urls: Array.from({ length: 40 }, (_, i) => ({
    url: `https://tiles.test/${i}`,
    cache: i % 2 ? CACHE_DEM : CACHE_BASEMAP,
  })),
}

/** Like Cache Storage: a deleted cache still accepts writes, but nobody can find them. */
let stores: Map<string, Map<string, Response>>
/** Every request waits here until the test answers it. */
let pending: (() => void)[]
let autoAnswer: boolean

const savedTiles = () => [...stores.values()].reduce((n, s) => n + s.size, 0)
const answerAll = () => { autoAnswer = true; for (const answer of pending.splice(0)) answer() }
const noProgress = () => {}

beforeEach(() => {
  stores = new Map()
  pending = []
  autoAnswer = false
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('caches', {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>()
      stores.set(name, store)
      return {
        match: async (url: string) => store.get(url),
        put: async (url: string, res: Response) => { store.set(url, res) },
      }
    },
    delete: async (name: string) => stores.delete(name),
  })
  vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => new Promise<Response>((resolve, reject) => {
    const aborted = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal.aborted) return aborted()
    signal.addEventListener('abort', aborted)
    const answer = () => resolve(new Response('tile'))
    if (autoAnswer) answer()
    else pending.push(answer)
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('offline downloads', () => {
  it('saves every tile', async () => {
    autoAnswer = true
    expect(await runDownload(plan, noProgress, new AbortController().signal)).toEqual({ done: 40, failed: 0 })
    expect(savedTiles()).toBe(40)
  })

  it('does not report success when the tiles are cleared mid-download', async () => {
    const outcome = runDownload(plan, noProgress, new AbortController().signal).then(() => 'saved', (e: Error) => e.name)
    await vi.waitFor(() => expect(pending).toHaveLength(6))
    const cleared = clearOffline()
    answerAll()
    await cleared
    expect(await outcome).toBe('AbortError')
    expect(savedTiles()).toBe(0)
  })

  it('keeps a download that starts while clearing is under way', async () => {
    autoAnswer = true
    await runDownload(plan, noProgress, new AbortController().signal)
    const cleared = clearOffline()
    const result = await runDownload(plan, noProgress, new AbortController().signal)
    await cleared
    expect(result).toEqual({ done: 40, failed: 0 })
    expect(savedTiles()).toBe(40)
  })

  it('still resolves when the user cancels', async () => {
    const ac = new AbortController()
    const download = runDownload(plan, noProgress, ac.signal)
    await vi.waitFor(() => expect(pending).toHaveLength(6))
    ac.abort()
    expect((await download).done).toBeLessThan(40)
  })
})

describe('download size', () => {
  it('counts exactly what the download would hold, with room for every listed zone', () => {
    for (const z of ZONES) {
      const n = countTiles(z.bbox, 'usgs-topo')
      expect(n).toBe(planDownload(z.bbox, 'usgs-topo').urls.length)
      expect(n).toBeLessThan(MAX_TILES / 3)
    }
  })
  it('sees that a zoomed-out view is far too big', () => {
    expect(countTiles([-114, 37, -109, 42], 'usgs-topo')).toBeGreaterThan(MAX_TILES)
  })
})

it('saves USGS Topo when the map showing can’t be saved', () => {
  expect(offlineBase('opentopo').id).toBe('usgs-topo')
  expect(offlineBase('usgs-topo').id).toBe('usgs-topo')
  expect(offlineBase('usgs-imagery').id).toBe('usgs-imagery')
  expect(offlineBase('natural').id).toBe('usgs-imagery')
  const maps = (id: string) => new Set(planDownload(ZONES[0].bbox, id).urls.filter((u) => u.cache === CACHE_BASEMAP).map((u) => u.url.match(/services\/(\w+)/)![1]))
  expect(maps('opentopo')).toEqual(new Set(['USGSTopo']))
})
