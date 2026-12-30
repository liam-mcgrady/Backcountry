// Live activity recording with the phone's GPS.
//
// Everything stays on the device: positions go into localStorage while recording and into
// IndexedDB as a Tour when you stop. Nothing is uploaded anywhere.
//
// Limitation (iOS): a web app only gets GPS while it's open and the screen is on. We hold a
// screen wake lock while recording; if the phone locks or you switch apps, the track has a gap
// that is drawn straight across when you come back.

import { Capacitor, registerPlugin } from '@capacitor/core'
import { checkFix, resetAlerts } from './alerts'
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation'
import type { TrackPoint } from './activity'
import { distanceM } from './avalanches'
import { queryPoint } from './terrain'

const KEY = 'backcountry.recording.v1'
const MAX_ACCURACY_M = 40 // ignore fixes worse than this
const MIN_STEP_M = 4 // and fixes that haven't moved meaningfully...
const MIN_STEP_S = 30 // ...unless this long has passed (keeps time and elevation ticking)
const GAP_S = 60
const ELE_HYSTERESIS_M = 4 // vertical change needed before counting gain or loss
const SAVE_EVERY_MS = 10_000

export type RecPoint = TrackPoint & { acc: number; gpsEle: number | null }

export type Recording = {
  id: string
  status: 'recording' | 'paused'
  startedAt: number
  /** Total ms spent paused (not counted in elapsed time). */
  pausedMs: number
  pausedAt: number | null
  /** When recording last resumed after a pause. */
  resumedAt?: number
  points: RecPoint[]
  /** Times the GPS stream stopped for more than a minute (app closed, phone locked). */
  gaps: number
}

export type LiveStats = {
  elapsedS: number
  movingS: number
  distanceM: number
  ascentM: number
  descentM: number
  eleM: number | null
  maxEleM: number | null
  /** Recent horizontal speed, m/s. */
  speed: number | null
  /** Recent vertical rate, m/h (positive climbing). */
  vertRate: number | null
  avgMovingSpeed: number | null
  accuracyM: number | null
  lastFixAgeS: number | null
  points: number
  gaps: number
}

type Listener = () => void

let rec: Recording | null = load()
let watchId: number | null = null
let wakeLock: { release: () => Promise<void> } | null = null
let lastSave = 0
let lastFix: { t: number; acc: number } | null = null
let error = ''
let saveError = '' // kept apart, so the next GPS fix doesn't clear it
let wantFix = false
const listeners = new Set<Listener>()

function load(): Recording | null {
  try {
    const s = localStorage.getItem(KEY)
    return s ? (JSON.parse(s) as Recording) : null
  } catch {
    return null
  }
}

function save(force = false) {
  const now = Date.now()
  if (!force && now - lastSave < SAVE_EVERY_MS) return
  lastSave = now
  try {
    if (rec) localStorage.setItem(KEY, JSON.stringify(rec))
    else localStorage.removeItem(KEY)
    saveError = ''
  } catch {
    saveError = 'Phone storage is full: the recording may not survive closing the app.'
  }
}

const emit = () => listeners.forEach((l) => l())

export function subscribe(l: Listener) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
export const getRecording = () => rec
export const getRecorderError = () => [saveError, error].filter(Boolean).join(' ')
export const getLastFix = () => lastFix

async function lockScreen() {
  if (NATIVE) return // native app records with the screen locked; no need to keep it awake
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
    if (wl && !wakeLock) wakeLock = await wl.request('screen')
  } catch {
    // not supported or refused (low battery mode): recording still works while the screen is on
  }
}
function unlockScreen() {
  wakeLock?.release().catch(() => {})
  wakeLock = null
}

type Pos = { timestamp: number; coords: { latitude: number; longitude: number; accuracy: number; altitude: number | null } }

function onPosition(pos: Pos) {
  const { latitude: lat, longitude: lng, accuracy, altitude } = pos.coords
  lastFix = { t: pos.timestamp, acc: accuracy }
  error = ''
  if (!rec || rec.status !== 'recording') return emit()
  if (accuracy > MAX_ACCURACY_M) return emit()
  void checkFix(lng, lat, accuracy) // audible avalanche-terrain alerts
  const prev = rec.points.at(-1)
  if (prev) {
    const step = distanceM(prev.lat, prev.lng, lat, lng)
    const dtS = (pos.timestamp - prev.t) / 1000
    if (dtS <= 0) return emit() // a repeat, or an older fix delivered late
    if (step < Math.max(MIN_STEP_M, accuracy / 2) && dtS < MIN_STEP_S) return emit()
    // Time spent paused isn't lost GPS.
    if (dtS > GAP_S && pos.timestamp - (rec.resumedAt ?? 0) > GAP_S * 1000) rec.gaps++
  }
  // Record the point at once: waiting for the terrain first let a slow lookup put fixes out of order.
  const p: RecPoint = { t: pos.timestamp, lat, lng, ele: altitude ?? null, hr: null, acc: Math.round(accuracy), gpsEle: altitude ?? null }
  rec.points.push(p)
  save()
  emit()
  // Terrain-model elevation is steadier than phone GPS altitude; keep the GPS one when the
  // terrain tile isn't available (offline and not downloaded).
  queryPoint(lng, lat).then((q) => { p.ele = q.elevationM; save(); emit() }).catch(() => {})
}

function onError(e: GeolocationPositionError) {
  error = e.code === e.PERMISSION_DENIED
    ? 'Location permission is off. On iPhone: Settings → Privacy & Security → Location Services → Safari Websites → While Using.'
    : 'Waiting for GPS… (go outside with a view of the sky)'
  emit()
}

// In the native iPhone app, a background-location watcher keeps the GPS running with the
// screen locked (iOS shows the blue location pill). On the website, iOS only gives GPS
// while the page is open with the screen on, so there we hold a screen wake lock instead.
export const NATIVE = Capacitor.isNativePlatform()
const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation')
let nativeId: Promise<string> | null = null

function startWatch() {
  if (NATIVE) {
    if (nativeId) return
    nativeId = BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: 'Recording your tour',
        backgroundMessage: 'Backcountry is recording your track.',
        requestPermissions: true, stale: false, distanceFilter: 3,
      },
      (loc, err) => {
        if (err) {
          error = err.code === 'NOT_AUTHORIZED'
            ? 'Location is off for Backcountry. Settings → Backcountry → Location → Always, to record with the screen locked.'
            : 'Waiting for GPS… (go outside with a view of the sky)'
          return emit()
        }
        if (!loc) return
        onPosition({
          timestamp: loc.time ?? Date.now(),
          coords: { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, altitude: loc.altitude },
        })
      },
    )
    nativeId.catch(() => { nativeId = null })
    return
  }
  if (watchId != null || !('geolocation' in navigator)) return
  watchId = navigator.geolocation.watchPosition(onPosition, onError, {
    enableHighAccuracy: true, maximumAge: 0, timeout: 30_000,
  })
}
function stopWatch() {
  if (nativeId) {
    const p = nativeId
    nativeId = null
    p.then((id) => BackgroundGeolocation.removeWatcher({ id })).catch(() => {})
  }
  if (watchId != null) navigator.geolocation.clearWatch(watchId)
  watchId = null
}

/** Start the GPS without recording (to see accuracy before you press start). */
export function warmUp() {
  wantFix = true
  startWatch()
}
export function coolDown() {
  wantFix = false
  if (!rec) stopWatch()
}

export function start() {
  resetAlerts()
  rec = { id: crypto.randomUUID(), status: 'recording', startedAt: Date.now(), pausedMs: 0, pausedAt: null, points: [], gaps: 0 }
  startWatch()
  lockScreen()
  save(true)
  emit()
}

export function pause() {
  if (!rec || rec.status !== 'recording') return
  rec.status = 'paused'
  rec.pausedAt = Date.now()
  unlockScreen()
  save(true)
  emit()
}

export function resume() {
  if (!rec || rec.status !== 'paused') return
  rec.pausedMs += Date.now() - (rec.pausedAt ?? Date.now())
  rec.pausedAt = null
  rec.resumedAt = Date.now()
  rec.status = 'recording'
  startWatch()
  lockScreen()
  save(true)
  emit()
}

/** Stop and hand back the finished recording; the caller saves it as a Tour. */
export function finish(): Recording | null {
  const done = rec
  if (done?.status === 'paused') done.pausedMs += Date.now() - (done.pausedAt ?? Date.now())
  rec = null
  unlockScreen()
  if (!wantFix) stopWatch()
  save(true)
  emit()
  return done
}

export function discard() {
  rec = null
  unlockScreen()
  if (!wantFix) stopWatch()
  save(true)
  emit()
}

// Keep going across reloads, and re-take the wake lock when the app comes back to the front.
if (rec) {
  if (rec.status === 'recording') { startWatch(); lockScreen() }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && rec?.status === 'recording') { wakeLock = null; lockScreen(); startWatch() }
  if (document.visibilityState === 'hidden') save(true)
})
window.addEventListener('pagehide', () => save(true))

export function liveStats(r: Recording, now = Date.now()): LiveStats {
  const pts = r.points
  const pausedNow = r.status === 'paused' && r.pausedAt ? now - r.pausedAt : 0
  let dist = 0, moving = 0, up = 0, down = 0, maxEle: number | null = null
  let ref: number | null = null // elevation reference for hysteresis
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (p.ele != null) {
      maxEle = maxEle == null ? p.ele : Math.max(maxEle, p.ele)
      if (ref == null) ref = p.ele
      else if (p.ele - ref >= ELE_HYSTERESIS_M) { up += p.ele - ref; ref = p.ele }
      else if (ref - p.ele >= ELE_HYSTERESIS_M) { down += ref - p.ele; ref = p.ele }
    }
    if (i === 0) continue
    const q = pts[i - 1]
    const d = distanceM(q.lat, q.lng, p.lat, p.lng)
    const dt = (p.t - q.t) / 1000
    dist += d
    if (dt <= GAP_S && d / Math.max(dt, 1) > 0.2) moving += dt
  }
  // Recent rates from the last ~2 min (speed) and ~5 min (vertical).
  const since = (s: number) => {
    const t0 = (pts.at(-1)?.t ?? now) - s * 1000
    let i = pts.length - 1
    while (i > 0 && pts[i - 1].t >= t0) i--
    return i
  }
  const last = pts.at(-1)
  let speed: number | null = null, vertRate: number | null = null
  if (last && pts.length > 2) {
    const i = since(120)
    let d = 0
    for (let k = i + 1; k < pts.length; k++) d += distanceM(pts[k - 1].lat, pts[k - 1].lng, pts[k].lat, pts[k].lng)
    const dt = (last.t - pts[i].t) / 1000
    speed = dt > 10 ? d / dt : null
    const j = since(300)
    const dtv = (last.t - pts[j].t) / 1000
    if (dtv > 60 && last.ele != null && pts[j].ele != null) vertRate = ((last.ele - pts[j].ele!) / dtv) * 3600
  }
  return {
    elapsedS: Math.max(0, (now - r.startedAt - r.pausedMs - pausedNow) / 1000),
    movingS: moving,
    distanceM: dist,
    ascentM: up,
    descentM: down,
    eleM: last?.ele ?? null,
    maxEleM: maxEle,
    speed,
    vertRate,
    avgMovingSpeed: moving > 0 ? dist / moving : null,
    accuracyM: lastFix ? lastFix.acc : null,
    lastFixAgeS: lastFix ? (now - lastFix.t) / 1000 : null,
    points: pts.length,
    gaps: r.gaps,
  }
}
