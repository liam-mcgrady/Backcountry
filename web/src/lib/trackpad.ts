import type { Map as MlMap } from 'maplibre-gl'

// Laptop trackpad and mouse gestures on top of MapLibre's defaults.
//
// Built in already: two-finger scroll or pinch = zoom, drag = pan, and right-click drag
// (two-finger click and drag on a Mac trackpad) or Ctrl + drag = rotate and tilt.
//
// Added here:
//  - Safari: the trackpad's two-finger rotate gesture rotates the map.
//  - Any browser: Shift + scroll rotates, Option/Alt + scroll tilts. Chromium-based browsers
//    (Chrome, Comet, Edge) don't pass the rotate gesture to web pages, so this is the stand-in.

type GestureEvent = UIEvent & { rotation: number; scale: number }

export function installTrackpadGestures(map: MlMap) {
  const el = map.getCanvasContainer()

  el.addEventListener('wheel', (e: WheelEvent) => {
    if (e.ctrlKey || !(e.shiftKey || e.altKey)) return // pinch-zoom and plain scroll: MapLibre handles them
    e.preventDefault()
    e.stopImmediatePropagation()
    // macOS turns vertical scroll into horizontal while Shift is held, so use both axes.
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    const scale = e.deltaMode === 1 ? 8 : 0.25 // lines (mouse wheel) vs pixels (trackpad)
    if (e.shiftKey) map.setBearing(map.getBearing() + d * scale)
    else map.setPitch(Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() - d * scale * 0.5)))
  }, { capture: true, passive: false })

  // Safari only: native trackpad rotation.
  let startBearing = 0
  el.addEventListener('gesturestart', (e) => {
    e.preventDefault()
    startBearing = map.getBearing()
  })
  el.addEventListener('gesturechange', (e) => {
    e.preventDefault()
    const g = e as GestureEvent
    if (Math.abs(g.rotation) > 2) map.setBearing(startBearing - g.rotation)
  })
  el.addEventListener('gestureend', (e) => e.preventDefault())
}

/** True on a laptop/desktop (mouse or trackpad), false on phones and tablets. */
export const finePointer = () => window.matchMedia('(pointer: fine)').matches
