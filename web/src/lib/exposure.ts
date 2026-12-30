// Main-thread side of the avalanche exposure layer: a MapLibre protocol that hands
// tiles to the worker, plus a point query for the tap popup.

import { addProtocol } from 'maplibre-gl'
import ExposureWorker from './exposure.worker.ts?worker'
import type { AutoRouteRequest, AutoRouteResult } from './autoroute'
import type { DescentRequest, DescentResult } from './descent'
import type { ExposureClass } from './exposureClass'

export const EXPOSURE_MIN_ZOOM = 11
export const EXPOSURE_CLASSES = [
  { cls: 2, label: 'Avalanche terrain (≈30°+)', css: 'rgb(214,25,40)' },
  { cls: 1, label: 'Exposed: runout below avalanche terrain', css: 'repeating-linear-gradient(135deg, rgb(255,140,0) 0 3px, rgba(255,140,0,.3) 3px 7px)' },
  { cls: 3, label: 'No data: not checked, don’t assume it’s clear', css: 'repeating-linear-gradient(135deg, rgb(71,85,105) 0 3px, rgba(71,85,105,.3) 3px 7px)' },
] as const

/** Runout reach presets (alpha angle, degrees). */
export const RUNOUT_PRESETS = [
  { id: 'typical', alpha: 24, label: 'Typical', help: 'Where most slides on a path stop.' },
  { id: 'long', alpha: 20, label: 'Long', help: 'Bigger slides. Use on Considerable days or higher.' },
  { id: 'extreme', alpha: 17, label: 'Extreme', help: 'Rare, very large slides (big storm cycles).' },
] as const
export const DEFAULT_RUNOUT = RUNOUT_PRESETS[1]

export const exposureTiles = (alpha: number) => [`exposure://${alpha}/{z}/{x}/{y}`]

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function call<T>(msg: Record<string, unknown>): Promise<T> {
  if (!worker) {
    worker = new ExposureWorker()
    worker.onmessage = (ev) => {
      const { id, error, ...rest } = ev.data
      const p = pending.get(id)
      if (!p) return
      pending.delete(id)
      if (error) p.reject(new Error(error))
      else p.resolve('result' in rest ? rest.result : rest.cls)
    }
    // A crashed worker never answers: fail what was waiting (it then shows as "not checked", and
    // spoken alerts carry on) and start a new one for the next request.
    worker.onerror = () => {
      worker?.terminate()
      worker = null
      const waiting = [...pending.values()]
      pending.clear()
      for (const p of waiting) p.reject(new Error('The avalanche terrain check stopped'))
    }
  }
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    worker!.postMessage({ id, ...msg })
  })
}

let registered = false
export function registerExposureProtocol() {
  if (registered) return
  registered = true
  addProtocol('exposure', async (params) => {
    const [alpha, z, x, y] = params.url.split('://')[1].split('/').map(Number)
    const { bitmap, incomplete } = await call<{ bitmap: ImageBitmap; incomplete: boolean }>({ kind: 'tile', alpha, z, x, y })
    // A tile drawn with missing elevation expires, so the map redraws it when the data can load.
    return incomplete ? { data: bitmap, expires: new Date(Date.now() + 30_000) } : { data: bitmap }
  })
}

/** `fine` uses the ~7 m close-up analysis (matches the map when zoomed in past 14). */
export function exposureAt(alpha: number, lng: number, lat: number, fine = false) {
  return call<ExposureClass>({ kind: 'point', alpha, lng, lat, fine })
}

/** Exposure class for many points at once (e.g. a recorded tour). */
export function exposureForPoints(alpha: number, pts: { lng: number; lat: number }[]) {
  const coords = new Float64Array(pts.length * 2)
  pts.forEach((p, i) => { coords[2 * i] = p.lng; coords[2 * i + 1] = p.lat })
  return call<Uint8Array>({ kind: 'points', alpha, coords })
}

export function exposureText(c: ExposureClass) {
  return c === 3
    ? '<span class="tag gray">No avalanche data here: don’t assume it’s clear</span>'
    : c === 2
    ? '<span class="tag red">In avalanche terrain</span>'
    : c === 1
      ? '<span class="tag orange">Exposed: below avalanche terrain</span>'
      : '<span class="tag green">Not in or below avalanche terrain</span>'
}

/** Smart route between two points that avoids avalanche terrain (see autoroute.ts). */
export function findRoute(req: AutoRouteRequest) {
  return call<AutoRouteResult>({ kind: 'route', ...req })
}

/** Fall line and reachable lifts/exits from a point (see descent.ts). */
export function skiFrom(req: DescentRequest) {
  return call<DescentResult>({ kind: 'descent', ...req })
}
