import { beforeEach, expect, it, vi } from 'vitest'

type Go = { progress: (d: number, t: number, f: number) => void; signal: AbortSignal; done: (r: { done: number; failed: number }) => void }
const h = vi.hoisted(() => ({ runs: [] as unknown[], count: 40 }))
const runs = h.runs as Go[]
vi.mock('./offline', () => ({
  MAX_TILES: 20_000, countTiles: () => h.count, planDownload: () => ({ urls: Array(40).fill({}) }),
  runDownload: (_p: unknown, progress: Go['progress'], signal: AbortSignal) => new Promise((done) => {
    h.runs.push({ progress, signal, done }); signal.addEventListener('abort', () => done({ done: 1, failed: 0 }))
  }),
}))
const BOX = [0, 0, 1, 1] as [number, number, number, number]
let J: typeof import('./offlineJob')
beforeEach(async () => { runs.length = 0; h.count = 40; vi.resetModules(); J = await import('./offlineJob') })

it('keeps a running download, its progress and Cancel after the panel closes', async () => {
  const p = J.saveArea(BOX, 'Millcreek', 'usgs-topo')
  runs[0].progress(10, 40, 0)
  J.forgetFinished() // the panel closes
  expect(J.offlineJob()).toMatchObject({ running: true, progress: { done: 10 }, status: 'Downloading Millcreek (40 tiles)…' })
  J.cancelOffline(); await p
  expect(J.offlineJob()).toEqual({ running: false, progress: null, status: 'Cancelled.' })
})
it('keeps the result of a download that ended while the panel was closed', async () => {
  const p = J.saveArea(BOX, 'Millcreek', 'usgs-topo')
  J.forgetFinished()
  runs[0].done({ done: 40, failed: 3 }); await p
  expect(J.offlineJob()).toMatchObject({ running: false, status: 'Millcreek is only partly saved: 3 of 40 tiles failed, so parts of the map may be blank offline. Tap it again to get the rest.' })
  J.forgetFinished()
  expect(J.offlineJob().status).toBe('')
})
it('never says saved when nothing downloaded', async () => {
  const p = J.saveArea(BOX, 'Millcreek', 'usgs-topo')
  runs[0].done({ done: 40, failed: 40 }); await p
  expect(J.offlineJob().status).toBe('Millcreek wasn’t saved. Nothing downloaded. Check your signal and the space on your phone, then try again.')
})
it('belongs to the newest area when a second one is started', async () => {
  const a = J.saveArea(BOX, 'Millcreek', 'usgs-topo'), b = J.saveArea(BOX, 'Big Cottonwood', 'usgs-topo')
  await a
  expect(J.offlineJob()).toMatchObject({ running: true, status: 'Downloading Big Cottonwood (40 tiles)…' })
  runs[1].done({ done: 40, failed: 0 }); await b
  expect(J.offlineJob().status).toBe('Big Cottonwood saved for offline.')
})
it('leaves a running download alone when the next area is too big', async () => {
  void J.saveArea(BOX, 'Millcreek', 'usgs-topo'); h.count = 71_840
  await J.saveArea(BOX, 'Current view', 'usgs-topo')
  expect(runs[0].signal.aborted).toBe(false)
  expect(J.offlineJob()).toMatchObject({ running: true, status: 'That area is too big to save (71,840 tiles, the most is 20,000). Zoom in and try again.' })
})
