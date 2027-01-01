// Phone compass heading for the "which way am I facing" cone on the location dot.
//
// iPhone: DeviceOrientationEvent.webkitCompassHeading (degrees clockwise from north), needs a permission prompt
// that must start from a tap. Android/Chrome: 'deviceorientationabsolute' alpha.
// Everything stays on the device.

import * as maplibregl from 'maplibre-gl'
import type { GeolocateControl, Map as MlMap } from 'maplibre-gl'
import { magvar } from 'magvar'
import { remember } from './storage'

// Phone compasses report MAGNETIC north; the map is drawn to TRUE north. In the Wasatch
// magnetic north is ~10.5° east, so uncorrected headings point ~10° too far left.
// Declination comes from the World Magnetic Model (WMM2025) for the current position.
let declination = 10.5
export function updateDeclination(lat: number, lng: number) {
  try { const d = magvar(lat, lng); if (Number.isFinite(d)) declination = d } catch { /* keep last */ }
}

// Manual fine-tune (e.g. a MagSafe case or wallet pulls the compass), saved on the device.
const OFFSET_KEY = 'backcountry.compassOffset.v1'
export const getCompassOffset = () => Number(localStorage.getItem(OFFSET_KEY)) || 0
export function setCompassOffset(deg: number) {
  const v = Math.max(-45, Math.min(45, Math.round(deg)))
  if (v) remember(OFFSET_KEY, String(v)); else localStorage.removeItem(OFFSET_KEY)
  return v
}
const toTrue = (magnetic: number) => (magnetic + declination + getCompassOffset() + 720) % 360

type OrientationEventIOS = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number }
type PermissionAPI = { requestPermission?: () => Promise<string> }

/** Ask for compass access. Call from inside a tap handler (iOS requires a user gesture). */
export async function requestCompass(): Promise<boolean> {
  const api = (window.DeviceOrientationEvent as unknown as PermissionAPI | undefined)
  if (!api) return false
  // Android Chrome: the absolute-orientation event needs no prompt (asking can hang).
  if ('ondeviceorientationabsolute' in window) return true
  if (typeof api.requestPermission === 'function') { // iPhone / iPad Safari
    try { return (await api.requestPermission()) !== 'denied' } catch { return true } // newer Chrome may answer 'prompt'; just listen
  }
  return true
}

const screenAngle = () => (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number

/** Calls back with smoothed compass heading (0–360, clockwise from north) and accuracy (deg, or null). */
export function watchHeading(cb: (heading: number, accuracy: number | null) => void) {
  let sx = 0, sy = 0, has = false
  const emit = (h: number, acc: number | null) => {
    // Circular low-pass so the cone doesn't jitter, and wraps 359→0 cleanly.
    const r = (h * Math.PI) / 180
    if (!has) { sx = Math.sin(r); sy = Math.cos(r); has = true } else { sx += (Math.sin(r) - sx) * 0.25; sy += (Math.cos(r) - sy) * 0.25 }
    cb(((Math.atan2(sx, sy) * 180) / Math.PI + 360) % 360, acc)
  }
  const onIOS = (e: Event) => {
    const ev = e as OrientationEventIOS
    if (ev.webkitCompassHeading == null || ev.webkitCompassHeading < 0) return
    emit(toTrue(ev.webkitCompassHeading + screenAngle()), ev.webkitCompassAccuracy ?? null)
  }
  const onAbs = (e: Event) => {
    const ev = e as DeviceOrientationEvent
    if (ev.alpha == null) return
    emit(toTrue(360 - ev.alpha + screenAngle()), null)
  }
  const absolute = 'ondeviceorientationabsolute' in window
  window.addEventListener(absolute ? 'deviceorientationabsolute' : 'deviceorientation', absolute ? onAbs : onIOS)
  return () => window.removeEventListener(absolute ? 'deviceorientationabsolute' : 'deviceorientation', absolute ? onAbs : onIOS)
}

/**
 * A heading cone under MapLibre's location dot. Uses the compass when the phone has one,
 * otherwise the GPS direction of travel when moving.
 */
export class HeadingCone {
  private marker: maplibregl.Marker
  private el: HTMLDivElement
  private stop: (() => void) | null = null
  private pos: [number, number] | null = null
  heading: number | null = null
  private compassAt = 0
  private follow = false
  private lastFollow = 0
  onChange: (() => void) | null = null

  private map: MlMap

  constructor(map: MlMap, geo: GeolocateControl) {
    this.map = map
    this.el = document.createElement('div')
    this.el.className = 'heading-cone'
    this.el.innerHTML = `<svg viewBox="0 0 120 120" width="150" height="150" aria-hidden="true">
      <defs><radialGradient id="hc-g" cx="60" cy="60" r="58" gradientUnits="userSpaceOnUse">
        <stop offset="0.1" stop-color="#1d4ed8" stop-opacity="0.9"/>
        <stop offset="1" stop-color="#3b82f6" stop-opacity="0.05"/></radialGradient></defs>
      <path class="hc-wedge" fill="url(#hc-g)"/></svg>`
    this.setWidth(50)
    this.marker = new maplibregl.Marker({ element: this.el, rotationAlignment: 'map', pitchAlignment: 'map' })

    geo.on('geolocate', (p) => {
      this.pos = [p.coords.longitude, p.coords.latitude]
      updateDeclination(p.coords.latitude, p.coords.longitude)
      // No compass (or none lately): fall back to GPS course while moving.
      if (Date.now() - this.compassAt > 3000 && p.coords.heading != null && !Number.isNaN(p.coords.heading) && (p.coords.speed ?? 0) > 0.6) {
        this.set(p.coords.heading, null)
      }
      this.place()
      if (this.follow) this.map.easeTo({ center: this.pos, duration: 300 })
    })
    geo.on('error', () => this.hide())
    // Leaving the "track me" state with the button turns the dot off entirely only on a
    // second tap; MapLibre then removes its dot, so do the same.
    // (Our own follow-mode camera moves also put MapLibre's button in its "background"
    // state, which fires this event, so it doesn't end follow mode.)
    geo.on('trackuserlocationend', () => { requestAnimationFrame(() => { if (!document.querySelector('.maplibregl-user-location-dot')) this.hide() }) })
    // Any manual pan/rotate leaves compass-follow mode.
    for (const ev of ['dragstart', 'rotatestart'] as const) {
      map.on(ev, (e: { originalEvent?: Event }) => { if (e.originalEvent) this.setFollow(false) })
    }
  }

  /** Start listening to the compass. Call from a tap (for the iPhone permission prompt). */
  async enable() {
    if (this.stop) return
    const ok = await requestCompass()
    if (!ok) return
    this.stop = watchHeading((h, acc) => { this.compassAt = Date.now(); this.set(h, acc) })
  }

  get following() { return this.follow }
  setFollow(on: boolean) {
    if (this.follow === on) return
    this.follow = on
    if (on && this.pos) this.map.easeTo({ center: this.pos, bearing: this.heading ?? this.map.getBearing(), duration: 400 })
    if (!on && this.map.getBearing() !== 0) { /* keep the current bearing; the compass button resets north */ }
    this.onChange?.()
  }

  private set(h: number, acc: number | null) {
    const had = this.heading != null
    this.heading = h
    // Wider cone when the compass is unsure (iOS reports accuracy in degrees).
    this.setWidth(acc != null && acc > 0 ? Math.min(100, Math.max(40, acc * 2)) : 50)
    this.place()
    if (!had) this.onChange?.()
    if (this.follow && this.pos && Date.now() - this.lastFollow > 120) {
      this.lastFollow = Date.now()
      this.map.easeTo({ bearing: h, center: this.pos, duration: 120, easing: (t) => t })
    }
  }

  private setWidth(deg: number) {
    const a = ((90 - deg / 2) * Math.PI) / 180, b = ((90 + deg / 2) * Math.PI) / 180, R = 58
    const p = (t: number) => `${(60 + R * Math.cos(t)).toFixed(1)} ${(60 - R * Math.sin(t)).toFixed(1)}`
    this.el.querySelector('.hc-wedge')!.setAttribute('d', `M60 60 L${p(b)} A${R} ${R} 0 0 1 ${p(a)} Z`)
  }

  private place() {
    if (!this.pos || this.heading == null) return
    this.marker.setLngLat(this.pos).setRotation(this.heading)
    if (!this.marker.getElement().isConnected) this.marker.addTo(this.map)
  }

  hide() { this.marker.remove(); this.pos = null }
}
