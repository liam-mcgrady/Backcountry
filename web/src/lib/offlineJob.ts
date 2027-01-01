// The Offline maps download, kept outside the panel: it carries on after the panel closes, so its
// progress, Cancel and result must still be there when the panel opens again.
import { MAX_TILES, countTiles, planDownload, runDownload, type BBox } from './offline'

export type OfflineJob = {
  progress: { done: number; total: number; failed: number } | null
  running: boolean
  status: string
}

let job: OfflineJob = { progress: null, running: false, status: '' }
let stop: AbortController | null = null
const subs = new Set<() => void>()
const set = (p: Partial<OfflineJob>) => { job = { ...job, ...p }; subs.forEach((f) => f()) }

export const offlineJob = () => job
export function subscribeOffline(f: () => void) { subs.add(f); return () => { subs.delete(f) } }
export const cancelOffline = () => stop?.abort()
export const setOfflineStatus = (status: string) => set({ status })
/** A finished download's message has been read once the panel closes; a running one stays. */
export function forgetFinished() { if (!job.running) set({ progress: null, status: '' }) }

/** Saves an area. Starting another one cancels this one, and then the job belongs to the new one. */
export async function saveArea(bbox: BBox, name: string, basemapId: string) {
  const n = countTiles(bbox, basemapId)
  if (n > MAX_TILES) return set({ status: `That area is too big to save (${n.toLocaleString()} tiles, the most is ${MAX_TILES.toLocaleString()}). Zoom in and try again.` })
  stop?.abort()
  const ac = new AbortController()
  stop = ac
  const plan = planDownload(bbox, basemapId)
  set({ running: true, status: `Downloading ${name} (${plan.urls.length.toLocaleString()} tiles)…`, progress: { done: 0, total: plan.urls.length, failed: 0 } })
  const current = () => stop === ac
  try {
    const r = await runDownload(plan, (done, total, failed) => { if (current() && !ac.signal.aborted) set({ progress: { done, total, failed } }) }, ac.signal)
    if (!current()) return
    if (ac.signal.aborted) set({ running: false, progress: null, status: 'Cancelled.' })
    else set({ running: false, status: `${name} saved for offline${r.failed ? ` (${r.failed} tiles failed — try again)` : ''}.` })
  } catch (e) {
    if (!current()) return
    // Clearing offline data stops the download and shows its own message.
    set({ running: false, progress: null, ...((e as Error).name !== 'AbortError' ? { status: `${name} wasn't saved: ${(e as Error).message}` } : {}) })
  }
}
