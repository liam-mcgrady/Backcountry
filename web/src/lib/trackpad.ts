import type { Map as MlMap } from 'maplibre-gl'
import { remember } from './storage'

// Laptop trackpad and mouse gestures on top of MapLibre's defaults.
//
// Built in already: two-finger scroll or pinch = zoom, drag = pan, and right-click drag
// (two-finger click and drag on a Mac trackpad) or Ctrl + drag = rotate and tilt.
//
// Added here:
//  - In 3D (terrain on): two fingers move the camera like Google Earth: sideways orbits
//    around the centre of the screen, up/down tilts, both at once for a free look. Pinch zooms.
//  - In 2D: two-finger swipe sideways orbits the view around the centre of the map (like Google
//    Maps / Earth); up and down still zooms. Each swipe locks to whichever direction it
//    starts in, so orbiting doesn't zoom and zooming doesn't spin the map.
//  - Safari: the trackpad's two-finger rotate gesture rotates the map.
//  - Any browser: Shift + scroll rotates, Option/Alt + scroll tilts. Chromium-based browsers
//    (Chrome, Comet, Edge) don't pass the rotate gesture to web pages, so this is the stand-in.

type GestureEvent = UIEvent & { rotation: number; scale: number }

/** Which way a sideways swipe turns the view: 1 = like grabbing a globe (default), -1 = reversed. */
const TURN_KEY = 'backcountry.turnDir'
export const turnDir = () => (localStorage.getItem(TURN_KEY) === '1' ? 1 : -1) // default: the "reversed" direction, which felt right
export const setTurnDir = (d: 1 | -1) => remember(TURN_KEY, String(d))

export function installTrackpadGestures(map: MlMap) {
  const el = map.getCanvasContainer()

  // Which way the current swipe is going; a pause of 250 ms starts a new swipe.
  let axis: 'x' | 'y' | null = null, lastWheel = 0
  el.addEventListener('wheel', (e: WheelEvent) => {
    if (e.ctrlKey) return // pinch: MapLibre zooms
    if (!(e.shiftKey || e.altKey) && map.getTerrain() && e.deltaMode === 0) {
      // 3D, trackpad: free look around the centre of the screen.
      e.preventDefault()
      e.stopImmediatePropagation()
      map.setBearing(map.getBearing() + turnDir() * e.deltaX * 0.3)
      map.setPitch(Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() + e.deltaY * 0.15)))
      return
    }
    if (!(e.shiftKey || e.altKey)) {
      const now = performance.now()
      if (now - lastWheel > 250) axis = null
      lastWheel = now
      if (!axis && Math.abs(e.deltaX) + Math.abs(e.deltaY) > 0.5) axis = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 'x' : 'y'
      if (axis !== 'x') return // up/down: MapLibre zooms
      e.preventDefault()
      e.stopImmediatePropagation()
      const scale = e.deltaMode === 1 ? 8 : 0.3 // lines (mouse wheel) vs pixels (trackpad)
      map.setBearing(map.getBearing() + turnDir() * e.deltaX * scale) // orbits around the map centre
      return
    }
    e.preventDefault()
    e.stopImmediatePropagation()
    // macOS turns vertical scroll into horizontal while Shift is held, so use both axes.
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    const scale = e.deltaMode === 1 ? 8 : 0.25 // lines (mouse wheel) vs pixels (trackpad)
    if (e.shiftKey) map.setBearing(map.getBearing() + d * scale)
    else map.setPitch(Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() - d * scale * 0.5)))
  }, { capture: true, passive: false })

  // Safari only: native trackpad rotation. iPhone/iPad Safari fires the same gesture events
  // for two-finger touches too; there MapLibre's own touch pinch/rotate must win, so ignore
  // gestures while a finger is on the screen.
  let startBearing = 0, fingers = 0
  const count = (e: TouchEvent) => { fingers = e.touches.length }
  el.addEventListener('touchstart', count, { passive: true, capture: true })
  el.addEventListener('touchend', count, { passive: true, capture: true })
  el.addEventListener('touchcancel', count, { passive: true, capture: true })
  el.addEventListener('gesturestart', (e) => {
    if (fingers) return
    e.preventDefault()
    startBearing = map.getBearing()
  })
  el.addEventListener('gesturechange', (e) => {
    if (fingers) return
    e.preventDefault()
    const g = e as GestureEvent
    if (Math.abs(g.rotation) > 2) map.setBearing(startBearing - g.rotation)
  })
  el.addEventListener('gestureend', (e) => { if (!fingers) e.preventDefault() })
}

/** True on a laptop/desktop (mouse or trackpad), false on phones and tablets. */
export const finePointer = () => window.matchMedia('(pointer: fine)').matches
