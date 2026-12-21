import { useEffect, useRef, useState } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import { Pause, Play, RotateCcw, X } from 'lucide-react'
import { RouteProfile } from './RouteProfile'
import type { RouteSample } from '../lib/route'
import { setRouteCursor } from '../lib/routeLayer'
import { aspectName, queryPoint } from '../lib/terrain'

const FT = 3.28084
const MI = 1609.34
const SPEEDS = [0.5, 1, 2, 4]
const BASE_MPS = 70 // route metres per second at 1×
const LOOK_AHEAD_M = 300

function bearingDeg(a: { lng: number; lat: number }, b: { lng: number; lat: number }) {
  const φ1 = (a.lat * Math.PI) / 180, φ2 = (b.lat * Math.PI) / 180, Δλ = ((b.lng - a.lng) * Math.PI) / 180
  const y = Math.sin(Δλ) * Math.cos(φ2)
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

/** Position at distance d along the samples (linear interpolation). */
function at(samples: RouteSample[], d: number): { i: number; lng: number; lat: number } {
  let lo = 0, hi = samples.length - 1
  if (d <= 0) return { i: 0, lng: samples[0].lng, lat: samples[0].lat }
  if (d >= samples[hi].d) return { i: hi, lng: samples[hi].lng, lat: samples[hi].lat }
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (samples[m].d <= d) lo = m; else hi = m }
  const a = samples[lo], b = samples[hi]
  const f = (d - a.d) / Math.max(1e-6, b.d - a.d)
  return { i: f < 0.5 ? lo : hi, lng: a.lng + (b.lng - a.lng) * f, lat: a.lat + (b.lat - a.lat) * f }
}

/**
 * Fly the camera along a route or tour over 3D terrain, like watching it from a helicopter
 * following you. Drag the map to look around (it pauses); press play to carry on.
 */
export function FlyThrough({ map, samples, name, onClose, ensure3d }: {
  map: MlMap
  samples: RouteSample[]
  name: string
  onClose: () => void
  ensure3d: () => void
}) {
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [d, setD] = useState(0)
  const [here, setHere] = useState<{ slope: number; aspect: number } | null>(null)
  const dRef = useRef(0)
  const bearingRef = useRef<number | null>(null)
  const total = samples.at(-1)?.d ?? 0
  const cur = at(samples, d)
  const s = samples[cur.i]

  useEffect(() => {
    ensure3d()
    // Keep the followed point in the visible part of the map, above (or beside) the card.
    const wide = window.matchMedia('(min-width: 768px)').matches
    const card = document.querySelector('.flycard') as HTMLElement | null
    const h = card?.offsetHeight ?? 320
    map.setPadding(wide ? { top: 0, bottom: 0, left: 460, right: 0 } : { top: 0, bottom: h, left: 0, right: 0 })
    map.easeTo({ center: [samples[0].lng, samples[0].lat], zoom: 14.3, pitch: 72, duration: 1500 })
    // Pause when the user grabs the map to look around.
    const pause = (e: { originalEvent?: unknown }) => { if (e.originalEvent) setPlaying(false) }
    map.on('dragstart', pause)
    map.on('rotatestart', pause)
    map.on('pitchstart', pause)
    return () => {
      map.off('dragstart', pause); map.off('rotatestart', pause); map.off('pitchstart', pause)
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 })
      setRouteCursor(map, null)
    }
  }, [map]) // eslint-disable-line react-hooks/exhaustive-deps

  // Animation loop.
  useEffect(() => {
    if (!playing) return
    let raf = 0, last = performance.now()
    const startDelay = dRef.current === 0 ? 1500 : 0
    const t0 = performance.now()
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (now - t0 < startDelay) { last = now; return }
      const dt = Math.min(0.25, (now - last) / 1000)
      last = now
      let nd = dRef.current + dt * BASE_MPS * speed
      if (nd >= total) { nd = total; setPlaying(false) }
      dRef.current = nd
      const p = at(samples, nd)
      const ahead = at(samples, Math.min(total, nd + LOOK_AHEAD_M))
      const behind = at(samples, Math.max(0, nd - 50))
      const target = ahead.i === p.i && nd >= total ? (bearingRef.current ?? map.getBearing()) : bearingDeg(behind, ahead)
      // Ease the heading so the camera turns smoothly instead of snapping at corners.
      let b = bearingRef.current ?? target
      const diff = ((target - b + 540) % 360) - 180
      b = (b + diff * Math.min(1, dt * 1.8) + 360) % 360
      bearingRef.current = b
      map.jumpTo({ center: [p.lng, p.lat], bearing: b })
      setRouteCursor(map, p)
      setD(nd)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, samples, total, map])

  // Slope and aspect under the cursor (a few times a second).
  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      queryPoint(cur.lng, cur.lat).then((q) => alive && setHere({ slope: q.slope, aspect: q.aspect })).catch(() => {})
    }, 150)
    return () => { alive = false; clearTimeout(t) }
  }, [Math.round(d / 25)]) // eslint-disable-line react-hooks/exhaustive-deps

  const seek = (i: number | null) => {
    if (i == null) return
    setPlaying(false)
    dRef.current = samples[i].d
    setD(samples[i].d)
    map.easeTo({ center: [samples[i].lng, samples[i].lat], duration: 300 })
    setRouteCursor(map, samples[i])
  }

  const exp = ['Clear of avalanche terrain', 'Below avalanche terrain', 'In avalanche terrain'][s?.exposure ?? 0]
  return (
    <div className="flycard glass-light">
      <div className="fly-head">
        <b>{name}</b>
        <button className="close" onClick={onClose} aria-label="Close fly-through"><X size={16} /></button>
      </div>
      <div className="fly-read">
        <div><b>{(d / MI).toFixed(2)}</b><span>of {(total / MI).toFixed(1)} mi</span></div>
        <div><b>{s?.ele != null ? Math.round(s.ele * FT).toLocaleString() + '′' : '–'}</b><span>elevation</span></div>
        <div><b>{here ? `${here.slope.toFixed(0)}° ${aspectName(here.aspect)}` : '–'}</b><span>slope here</span></div>
      </div>
      <div className={`fly-exp e${s?.exposure ?? 0}`}>{exp}</div>
      <RouteProfile samples={samples} cursor={cur.i} onCursor={seek} />
      <div className="fly-actions">
        <button className="play" onClick={() => {
          if (dRef.current >= total) { dRef.current = 0; setD(0) }
          bearingRef.current = null
          setPlaying(!playing)
        }} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <Pause size={18} /> : d >= total ? <RotateCcw size={18} /> : <Play size={18} />}
        </button>
        <div className="seg">
          {SPEEDS.map((x) => <button key={x} className={x === speed ? 'on' : ''} onClick={() => setSpeed(x)}>{x}×</button>)}
        </div>
      </div>
      <p className="muted small fly-hint">Drag, pinch or twist the map to look around (pauses). Drag along the profile to jump.</p>
    </div>
  )
}

/** Turn a recorded/imported tour into samples for the fly-through. */
export function tourSamples(points: { lat: number; lng: number; ele: number | null }[], exposure?: number[]): RouteSample[] {
  const out: RouteSample[] = []
  let d = 0
  points.forEach((p, i) => {
    if (i) {
      const q = points[i - 1]
      const R = 6371000, toR = Math.PI / 180
      const dLat = (p.lat - q.lat) * toR, dLng = (p.lng - q.lng) * toR
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(q.lat * toR) * Math.cos(p.lat * toR) * Math.sin(dLng / 2) ** 2
      d += 2 * R * Math.asin(Math.sqrt(h))
    }
    out.push({ lng: p.lng, lat: p.lat, d, ele: p.ele, slope: null, aspect: null, exposure: exposure?.[i] ?? 0 })
  })
  return out
}
