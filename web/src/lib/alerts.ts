// Audible avalanche-terrain alerts while you're out: checks each GPS fix against the
// exposure model (close-up analysis) and a ring of points ~40 m around you, then beeps,
// speaks and vibrates when you move into, next to, below or back out of avalanche terrain.
// iPhone only allows sound after a tap, so `unlockAudio()` must run from a button press.
import { DEFAULT_RUNOUT, exposureForPoints } from './exposure'
import { EXPOSURE_UNKNOWN } from './exposureClass'

export type AlertLevel = 0 | 1 | 2 | 3 // 0 clear, 1 avalanche terrain nearby, 2 below it (runout), 3 in it
const KEY = 'backcountry.alerts.v1'
const TEXT: Record<AlertLevel, string> = {
  0: 'Clear of avalanche terrain',
  1: 'Avalanche terrain close by',
  2: 'Below avalanche terrain',
  3: 'Entering avalanche terrain',
}

let ctx: AudioContext | null = null
let enabled = localStorage.getItem(KEY) !== 'off'
let level: AlertLevel | null = null
let pending: { level: AlertLevel; n: number } | null = null
let lastSpoken = 0
let checking = false
let noData = false
let alpha: number = DEFAULT_RUNOUT.alpha
/** Use the same runout setting as the map. */
export function setAlertAlpha(a: number) { alpha = a }
const listeners = new Set<() => void>()

export const alertsEnabled = () => enabled
export const alertLevel = () => level
/** True while the ground around you can't be checked, so alerts can't warn you. */
export const alertNoData = () => noData
export const alertText = (l: AlertLevel) => TEXT[l]
export function subscribeAlerts(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }
const emit = () => listeners.forEach((l) => l())
function setNoData(v: boolean) { if (noData !== v) { noData = v; emit() } }

export function setAlertsEnabled(on: boolean) {
  enabled = on
  localStorage.setItem(KEY, on ? 'on' : 'off')
  if (on) unlockAudio()
  emit()
}

/** Call from a tap: lets the page play sound later, even with the ring/silent switch on (iOS 17+). */
export function unlockAudio() {
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } }
    if (nav.audioSession) nav.audioSession.type = 'playback'
    ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    void ctx.resume()
    // A silent blip and an empty utterance "warm up" audio and speech on iOS.
    beep(0, 1, 0.01)
    if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u) }
  } catch { /* no audio: alerts still show on screen */ }
}

function beep(n: number, freq = 880, dur = 0.18, gap = 0.12) {
  if (!ctx) return
  const t0 = ctx.currentTime + 0.02
  for (let i = 0; i < Math.max(1, n); i++) {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'square'; o.frequency.value = freq
    const t = t0 + i * (dur + gap)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(n ? 0.35 : 0, t + 0.01); g.gain.setValueAtTime(n ? 0.35 : 0, t + dur - 0.02); g.gain.linearRampToValueAtTime(0, t + dur)
    o.connect(g).connect(ctx.destination)
    o.start(t); o.stop(t + dur)
  }
}

function say(text: string) {
  if (!('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.rate = 1; u.volume = 1
  speechSynthesis.speak(u)
}

/** Sound and speech for a level (also used by the Test button). */
export function announce(l: AlertLevel) {
  if (l === 3) { beep(3, 1040); navigator.vibrate?.([300, 120, 300, 120, 300]) }
  else if (l === 2 || l === 1) { beep(2, 760); navigator.vibrate?.([250, 120, 250]) }
  else beep(1, 520)
  setTimeout(() => say(TEXT[l]), l ? 900 : 300)
  lastSpoken = Date.now()
}

const RING_M = 40

/** Check a GPS fix. Needs two fixes in a row at a new level before it speaks (GPS jitter). */
export async function checkFix(lng: number, lat: number, accuracyM: number) {
  if (checking || accuracyM > 50) return
  checking = true
  try {
    const dLat = RING_M / 111_320, dLng = RING_M / (111_320 * Math.cos(lat * Math.PI / 180))
    const pts = [{ lng, lat }]
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4
      pts.push({ lng: lng + Math.sin(a) * dLng, lat: lat + Math.cos(a) * dLat })
    }
    const ex = await exposureForPoints(alpha, pts)
    const here = ex[0]
    const near = Array.from(ex.slice(1)).some((v) => v === 2)
    const l: AlertLevel = here === 2 ? 3 : here === 1 ? 2 : near ? 1 : 0
    // With data missing around you, only a rise to a worse level counts: never say it's clear or easing off.
    if (ex.includes(EXPOSURE_UNKNOWN) && l <= (level ?? 0)) { pending = null; setNoData(true); return }
    setNoData(false)
    if (level == null) { level = l; emit(); if (enabled && l > 0) announce(l); return }
    if (l === level) { pending = null; return }
    pending = pending && pending.level === l ? { level: l, n: pending.n + 1 } : { level: l, n: 1 }
    // Going into worse terrain alerts after 2 fixes; easing off needs 3 (and a minute since the last call-out).
    const worse = l > level
    if (pending.n >= (worse ? 2 : 3) && (worse || Date.now() - lastSpoken > 60_000)) {
      level = l; pending = null; emit()
      if (enabled) announce(l)
    }
  } catch { setNoData(true) /* exposure model unavailable: show it, but don't speak */ } finally {
    checking = false
  }
}

export function resetAlerts() { level = null; pending = null; noData = false; emit() }
