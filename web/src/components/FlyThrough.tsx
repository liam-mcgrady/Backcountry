import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MlMap } from 'maplibre-gl'
import { ImagePlus, MessageSquarePlus, Pause, Play, RotateCcw, X } from 'lucide-react'
import { MomentCard, MomentEditor } from './Moments'
import { captureTime, deleteMoment, listMoments, newId, saveMoment, toMedia, type Moment } from '../lib/moments'
import { EXPOSURE_NAMES, EXPOSURE_UNKNOWN } from '../lib/exposureClass'
import { RouteProfile } from './RouteProfile'
import { bridgedEle, type RouteSample } from '../lib/route'
import { saveFailedText } from '../lib/db'
import { setRouteCursor } from '../lib/routeLayer'
import { aspectName, queryPoint } from '../lib/terrain'

const FT = 3.28084
const MI = 1609.34
/** Playback rates: minutes of the tour per second of playback. */
const SPEEDS = [1, 2, 4, 8]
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

/** Expected time at each sample (s): Munter pace, climbing vs skiing by the slope of each step. */
export function munterTimes(samples: RouteSample[], climb = 4, descend = 10): number[] {
  const t = [0], z = bridgedEle(samples)
  for (let i = 1; i < samples.length; i++) {
    const dd = samples[i].d - samples[i - 1].d
    const dz = z[i] - z[i - 1]
    t.push(t[i - 1] + (dz > 0 ? (dd / 1000 + dz / 100) / climb : (dd / 1000 - dz / 100) / descend) * 3600)
  }
  return t
}

/** Distance along the line and sample index at tour time t. */
function distAt(samples: RouteSample[], times: number[], t: number) {
  let lo = 0, hi = times.length - 1
  if (t <= 0) return 0
  if (t >= times[hi]) return samples[hi].d
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m }
  const f = (t - times[lo]) / Math.max(1e-6, times[hi] - times[lo])
  return samples[lo].d + (samples[hi].d - samples[lo].d) * f
}

const fmtDur = (s: number) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m` }

/**
 * Fly the camera along a route or tour over 3D terrain, like watching it from a helicopter
 * following you. Drag the map to look around (it pauses); press play to carry on.
 */
/** A slope read farther back than this isn't the slope here: show none until the new one loads. */
const SLOPE_HERE_M = 50

export function FlyThrough({ map, samples, name, onClose, ensure3d, times: givenTimes, startAt, tourId }: {
  /** A recorded tour: enables moments (notes, photos, videos) along the recap. */
  tourId?: string
  map: MlMap
  samples: RouteSample[]
  name: string
  /** Expected time at each sample, s (defaults to Munter pace). */
  times?: number[]
  /** Clock time the tour starts, to show expected times of day. */
  startAt?: Date | null
  onClose: () => void
  ensure3d: () => void
}) {
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [d, setD] = useState(0)
  const times = useMemo(() => givenTimes && givenTimes.length === samples.length ? givenTimes : munterTimes(samples), [givenTimes, samples])
  const eles = useMemo(() => bridgedEle(samples), [samples])
  const totalT = times.at(-1) ?? 0
  const tRef = useRef(0)
  const [t, setT] = useState(0)
  const [moments, setMoments] = useState<Moment[]>([])
  const momentsRef = useRef<Moment[]>([])
  momentsRef.current = moments
  // Moments at the very start that have already been shown on this playback.
  const atStart = useRef(new Set<string>())
  const [showing, setShowing] = useState<Moment | null>(null)
  const [editing, setEditing] = useState<Moment | null>(null)
  const [placing, setPlacing] = useState('')
  useEffect(() => { if (tourId) listMoments(tourId).then(setMoments).catch(() => {}) }, [tourId])
  const [here, setHere] = useState<{ slope: number; aspect: number; d: number } | null>(null)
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
      // Recaps: rush through stops (less than 15 m moved in the next minute of the tour).
      const d0 = distAt(samples, times, tRef.current)
      const still = tourId && distAt(samples, times, tRef.current + 60) - d0 < 15
      let nt = tRef.current + dt * 60 * speed * (still ? 12 : 1)
      if (nt >= totalT) { nt = totalT; setPlaying(false); cancelAnimationFrame(raf) }
      // Reaching a moment: stop there and show it.
      const hit = momentsRef.current.find((m) => m.t <= nt && (m.t > tRef.current || (tRef.current === 0 && !atStart.current.has(m.id))))
      if (hit) { nt = hit.t; setPlaying(false); setShowing(hit); cancelAnimationFrame(raf) } // stop now, not a frame later
      tRef.current = nt
      const nd = distAt(samples, times, nt)
      dRef.current = nd
      setT(nt)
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
  }, [playing, speed, samples, total, totalT, times, map, tourId])

  // Slope and aspect under the cursor (a few times a second).
  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      queryPoint(cur.lng, cur.lat).then((q) => alive && setHere({ slope: q.slope, aspect: q.aspect, d })).catch(() => alive && setHere(null))
    }, 150)
    return () => { alive = false; clearTimeout(t) }
  }, [Math.round(d / 25)]) // eslint-disable-line react-hooks/exhaustive-deps

  const seek = (i: number | null) => {
    if (i == null) return
    setPlaying(false)
    dRef.current = samples[i].d
    tRef.current = times[i]; setT(times[i])
    setD(samples[i].d)
    map.easeTo({ center: [samples[i].lng, samples[i].lat], duration: 300 })
    setRouteCursor(map, samples[i])
  }

  const pointAt = (tt: number) => at(samples, distAt(samples, times, tt))
  const jumpTo = (tt: number) => {
    setPlaying(false)
    tRef.current = tt; setT(tt)
    const d2 = distAt(samples, times, tt); dRef.current = d2; setD(d2)
    const p = at(samples, d2)
    map.easeTo({ center: [p.lng, p.lat], duration: 400 })
    setRouteCursor(map, p)
  }
  const blank = (tt: number): Moment => { const p = pointAt(tt); return { id: newId(), tourId: tourId!, t: tt, lng: p.lng, lat: p.lat, note: '', media: [], createdAt: new Date().toISOString() } }
  const store = async (m: Moment) => {
    await saveMoment(m)
    // Update the ref right away too, so the next photo of a batch joins this moment.
    momentsRef.current = [...momentsRef.current.filter((x) => x.id !== m.id), m].sort((a, b) => a.t - b.t)
    setMoments(momentsRef.current)
  }
  /** Photos/videos from the library: each placed where you were when it was taken. */
  const addMedia = async (files: File[]) => {
    if (!startAt) return
    const t0 = startAt.getTime(), t1 = t0 + totalT * 1000
    let placed = 0, here = 0, failed = 0
    setPlacing(`Placing ${files.length} file${files.length > 1 ? 's' : ''}…`)
    for (const f of files) {
      const when = await captureTime(f, t0, t1)
      const inTour = when != null && when >= t0 - 15 * 60_000 && when <= t1 + 15 * 60_000
      const tt = inTour ? Math.min(totalT, Math.max(0, (when - t0) / 1000)) : tRef.current
      // Join a moment within 2 minutes of tour time, else start a new one.
      const near = momentsRef.current.find((m) => Math.abs(m.t - tt) < 120)
      try {
        await store(near ? { ...near, media: [...near.media, toMedia(f)] } : { ...blank(tt), media: [toMedia(f)] })
        if (inTour) placed++
        else here++
      } catch { failed++ }
    }
    if (failed) { setPlacing(saveFailedText(`${failed} of ${files.length} file${files.length > 1 ? 's' : ''}`)); return }
    setPlacing(`${placed} placed by the time taken${here ? `, ${here} without a time put at the current point` : ''}.`)
    setTimeout(() => setPlacing(''), 6000)
  }

  // Moment markers on the map (a photo thumbnail, or a note icon).
  useEffect(() => {
    const urls: string[] = []
    const markers = moments.map((m) => {
      const el = document.createElement('button')
      el.className = 'moment-pin'
      const photo = m.media.find((x) => x.kind === 'photo')
      if (photo) { const u = URL.createObjectURL(photo.blob); urls.push(u); el.style.backgroundImage = `url(${u})` }
      else el.textContent = m.media.length ? '▶' : '✎'
      el.onclick = (e) => { e.stopPropagation(); jumpTo(m.t); setShowing(m) }
      return new maplibregl.Marker({ element: el }).setLngLat([m.lng, m.lat]).addTo(map)
    })
    return () => { markers.forEach((mk) => mk.remove()); urls.forEach((u) => URL.revokeObjectURL(u)) }
  }, [moments, map]) // eslint-disable-line react-hooks/exhaustive-deps

  // What you're doing right now: climbing, skiing or a transition stop.
  const nextI = times.findIndex((x) => x > t)
  const k = Math.max(0, nextI < 0 ? times.length - 2 : nextI - 1) // past the last sample: the final step
  const dz = (eles[k + 1] ?? 0) - (eles[k] ?? 0)
  const phase = samples[k + 1] && samples[k + 1].d === samples[k].d ? 'transition' : dz > 0.3 ? 'skinning up' : dz < -0.3 ? 'skiing down' : 'flat'
  const exp = EXPOSURE_NAMES[s?.exposure ?? EXPOSURE_UNKNOWN]
  return (
    <>
    {showing && !editing && (
      <MomentCard m={showing} startAt={startAt}
        onContinue={() => { if (tRef.current === 0) atStart.current.add(showing.id); setShowing(null); setPlaying(true) }}
        onEdit={() => setEditing(showing)}
        onDelete={async () => { await deleteMoment(showing.id); setMoments((ms) => ms.filter((x) => x.id !== showing.id)); setShowing(null) }} />
    )}
    {editing && (
      <MomentEditor m={editing} startAt={startAt} onCancel={() => setEditing(null)}
        onSave={async (m) => { await store(m); setEditing(null); setShowing(m) }} />
    )}
    <div className="flycard glass-light">
      <div className="fly-head">
        <b>{name}</b>
        <button className="close" onClick={onClose} aria-label="Close fly-through"><X size={16} /></button>
      </div>
      <div className="fly-read">
        <div><b>{(d / MI).toFixed(2)}</b><span>of {(total / MI).toFixed(1)} mi</span></div>
        <div><b>{s?.ele != null ? Math.round(s.ele * FT).toLocaleString() + '′' : '–'}</b><span>elevation</span></div>
        <div><b>{here && Math.abs(here.d - d) < SLOPE_HERE_M ? `${here.slope.toFixed(0)}° ${aspectName(here.aspect)}` : '–'}</b><span>slope here</span></div>
      </div>
      <div className="fly-clock">
        <b>{startAt ? new Date(startAt.getTime() + t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : fmtDur(t)}</b>
        <span>{startAt ? `${fmtDur(t)} in · ` : ''}{phase} · finish {startAt ? new Date(startAt.getTime() + totalT * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : `at ${fmtDur(totalT)}`}</span>
      </div>
      <div className={`fly-exp e${s?.exposure ?? EXPOSURE_UNKNOWN}`}>{exp[0].toUpperCase() + exp.slice(1)}</div>
      <RouteProfile samples={samples} cursor={cur.i} onCursor={seek} />
      <div className="fly-actions">
        <button className="play" onClick={() => {
          if (tRef.current >= totalT) { atStart.current.clear(); dRef.current = 0; tRef.current = 0; setD(0); setT(0) }
          bearingRef.current = null
          setPlaying(!playing)
        }} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <Pause size={18} /> : t >= totalT ? <RotateCcw size={18} /> : <Play size={18} />}
        </button>
        <div className="seg">
          {SPEEDS.map((x) => <button key={x} className={x === speed ? 'on' : ''} onClick={() => setSpeed(x)}>{x * 60}×</button>)}
        </div>
      </div>
      {tourId && (
        <div className="fly-moments">
          <button onClick={() => { setPlaying(false); setShowing(null); setEditing(blank(tRef.current)) }}><MessageSquarePlus size={16} /> Note here</button>
          <label className="btn-like"><ImagePlus size={16} /> Photos &amp; videos
            <input type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void addMedia(fs) }} />
          </label>
        </div>
      )}
      {placing && <p className="small muted">{placing}</p>}
      {moments.length > 0 && (
        <div className="moment-chips">
          {moments.map((m) => (
            <button key={m.id} className={`chip ${showing?.id === m.id ? 'on' : ''}`} onClick={() => { jumpTo(m.t); setShowing(m) }}>
              {fmtClockShort(startAt, m.t)} {m.media.length ? `📷${m.media.length}` : ''}{m.note ? ' ✎' : ''}
            </button>
          ))}
        </div>
      )}
      <p className="muted small fly-hint">{tourId ? 'Replays your tour at its real pace (stops sped up). It pauses at each moment; add notes, photos and videos as you go. ' : ''}{tourId ? '' : 'Plays at the expected pace: slow on the climbs, quick on the descents, with stops for transitions. '}Drag the map to look around (pauses); drag along the profile to jump.</p>
    </div>
    </>
  )
}

const fmtClockShort = (start: Date | null | undefined, t: number) =>
  start ? new Date(start.getTime() + t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase() : fmtDur(t)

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
    out.push({ lng: p.lng, lat: p.lat, d, ele: p.ele, slope: null, aspect: null, exposure: exposure?.[i] ?? EXPOSURE_UNKNOWN })
  })
  return out
}
