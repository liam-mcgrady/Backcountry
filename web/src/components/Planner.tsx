import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MlMap } from 'maplibre-gl'
import { Download, Film, Watch, Pencil, Play, Plus, Route as RouteIcon, Share2, Sparkles, Trash2, Undo2, Upload } from 'lucide-react'
import { Sheet } from './Sheet'
import { RouteProfile, sampleReadout } from './RouteProfile'
import { dbAll, dbDelete, dbGet, dbPut, saveFailedText } from '../lib/db'
import {
  DEFAULT_CLIMB_RATE, DEFAULT_DESCENT_RATE, analyseRoute, descentsOf, isSkinTrack, hm, routeGPX, routeLength, waypointsFromGPX,
  type LngLat, type PlannedRoute, type RouteAnalysis, type RouteSample,
} from '../lib/route'
import { setRouteCursor, setRouteLine, setRoutePick } from '../lib/routeLayer'
import { PROBLEM_NAMES, RATING_NAMES, alignRoute, loadForecast, problemsAt, type AvyForecast } from '../lib/avyforecast'
import { forecastForRoute, getZones, refreshZones, subscribeZones } from '../lib/dangerZones'
import { ZoneForecast } from './ZoneForecast'
import { HazardCard } from './HazardCard'
import { LandCard } from './LandCard'
import { routePoints } from '../lib/hazards'
import { findRoute } from '../lib/exposure'
import { EXPOSURE_LINE_COLORS } from '../lib/tourLayer'
import { ASPECTS } from '../lib/terrain'
import { downloadFile } from '../lib/trip'
import type { Tour } from '../lib/tour'
import { clockTime, daylight, latestStart } from '../lib/sun'
import { AskPlan, ForecastCard } from './AskPlan'
import { DescentList } from './DescentList'
import { GARMIN_COURSES_URL, coursePoints, gpxWaypoints, routeTCX } from '../lib/garmin'
import { phasesOf, type Pitch } from '../lib/route'
import { routeLink, sharedRoute, shareLink } from '../lib/share'
import type { Candidate } from '../lib/askplan'

const FT = 3.28084
const MI = 1609.34
type Mode = 'list' | 'draw' | 'detail'

export type MapClick = (ll: LngLat) => boolean

function newRoute(): PlannedRoute {
  const now = new Date().toISOString()
  const d = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return { id: crypto.randomUUID(), name: `Route ${d}`, createdAt: now, updatedAt: now, waypoints: [] }
}

/** Your own Munter pace from imported/recorded tours, if there are any. */
function usePace() {
  const [pace, setPace] = useState<{ up: number; down: number; n: number } | null>(null)
  useEffect(() => {
    dbAll<Tour>('tours').then((tours) => {
      const ups = tours.map((t) => t.analysis?.climbMunterRate).filter((x): x is number => !!x && x > 1 && x < 15)
      const downs = tours.map((t) => t.analysis?.descentMunterRate).filter((x): x is number => !!x && x > 2 && x < 60)
      if (ups.length) {
        const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length
        setPace({ up: avg(ups), down: downs.length ? avg(downs) : DEFAULT_DESCENT_RATE, n: ups.length })
      }
    }).catch(() => {})
  }, [])
  return pace
}

export function Planner({ map, active, alpha, clickRef, onClose, onFly, startAt, ask }: {
  map: MlMap
  /** Request text to run through Ask for a tour plan straight away (from a ?ask= link). */
  ask?: string | null
  /** Start a new smart route at this point (from the map's tap popup). */
  startAt?: { at: LngLat; n: number } | null
  active: boolean
  alpha: number
  clickRef: MutableRefObject<MapClick | null>
  onClose: () => void
  onFly: (samples: RouteSample[], name: string, opts?: { times?: number[]; startAt?: Date | null }) => void
}) {
  const [routes, setRoutes] = useState<PlannedRoute[]>([])
  const [mode, setMode] = useState<Mode>('list')
  const [route, setRoute] = useState<PlannedRoute | null>(null)
  const [analysis, setAnalysis] = useState<RouteAnalysis | null>(null)
  const [busy, setBusy] = useState(false)
  const [cursor, setCursor] = useState<number | null>(null)
  // A pitch picked in the descent table, highlighted on the map.
  const [picked, setPicked] = useState<string | null>(null)
  // Opened from a fly-over link: play the fly-through once the route is analysed.
  const flyOnLoad = useRef<string | null>(null)
  // Today's avalanche forecast, to check the route against.
  const [slcFc, setFc] = useState<AvyForecast | null | undefined>(undefined)
  useEffect(() => { loadForecast().then(setFc).catch(() => setFc(null)) }, [])
  // That forecast is for the Salt Lake mountains; a route elsewhere gets its own zone's rating.
  const zones = useSyncExternalStore(subscribeZones, getZones)
  useEffect(() => { void refreshZones() }, [])
  const here = useMemo(() => (analysis && slcFc !== undefined && zones !== undefined ? forecastForRoute(slcFc, analysis.samples, zones) : null), [analysis, slcFc, zones])
  const fc = here ? here.fc : undefined
  useEffect(() => { setPicked(null); setRoutePick(map, null) }, [map, route?.id, mode])
  useEffect(() => () => setRoutePick(map, null), [map])
  const [msg, setMsg] = useState('')
  const markers = useRef<maplibregl.Marker[]>([])
  const history = useRef<PlannedRoute[]>([])
  const [routing, setRouting] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const pace = usePace()
  const climbRate = pace?.up ?? DEFAULT_CLIMB_RATE
  const descentRate = pace?.down ?? DEFAULT_DESCENT_RATE

  // Opened from a shared link: keep the route and show it.
  useEffect(() => {
    const sh = sharedRoute()
    if (!sh) return
    if (sh.fly) flyOnLoad.current = sh.key
    const now = new Date().toISOString()
    const r: PlannedRoute = { id: sh.key, name: sh.name, createdAt: now, updatedAt: now, waypoints: sh.waypoints, notes: sh.note || undefined }
    ;(async () => {
      // Opened before: keep the saved copy, which may have been renamed or edited since.
      const saved = await dbGet<PlannedRoute>('routes', r.id).catch(() => undefined)
      const show = saved && saved.waypoints.length > 1 ? saved : r
      if (show === r) await dbPut('routes', r).catch(() => setMsg(saveFailedText('This route')))
      setRoutes((all) => [show, ...all.filter((x) => x.id !== show.id)])
      setRoute(show); setMode('detail'); setTimeout(() => fit(show.waypoints), 600)
    })()
    window.history.replaceState(null, '', location.pathname) // don't re-import on reload
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    dbAll<PlannedRoute>('routes').then((r) => setRoutes(r.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))).catch(() => setMsg('Your saved routes didn’t load. Close the app and open it again.'))
  }, [])

  const wps = useMemo(() => route?.waypoints ?? [], [route])

  useEffect(() => {
    if (!startAt) return
    history.current = []
    setRoute({ ...newRoute(), via: [startAt.at], waypoints: [startAt.at], avoid: 1 })
    setAnalysis(null)
    setMode('draw')
  }, [startAt?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const smart = route?.via != null
  const editPts = useMemo(() => (route?.via ?? route?.waypoints ?? []), [route])

  /** Change the edited points (via points in smart mode), keeping undo history. */
  const edit = (fn: (pts: LngLat[]) => LngLat[]) => setRoute((r) => {
    if (!r) return r
    history.current.push(r)
    if (history.current.length > 50) history.current.shift()
    return r.via ? { ...r, via: fn(r.via) } : { ...r, waypoints: fn(r.waypoints) }
  })
  const undo = () => { const prev = history.current.pop(); if (prev) setRoute(prev) }

  // Smart mode: route between consecutive via points whenever they change.
  const viaKey = route?.via ? JSON.stringify([route.via, route.avoid]) : ''
  useEffect(() => {
    setRouting('') // whatever was being worked out before no longer applies
    if (!route?.via) return
    const via = route.via
    if (via.length < 2) { setRoute((r) => r && { ...r, waypoints: [...via] }); return }
    let alive = true
    setRouting('Finding a route…')
    ;(async () => {
      try {
        const legs = await Promise.all(via.slice(1).map((p, i) => findRoute({ alpha, from: via[i], to: p, avoid: route.avoid ?? 1 })))
        if (!alive) return
        const path = legs.flatMap((l, i) => (i ? l.path.slice(1) : l.path))
        setRoute((r) => r && r.via === via ? { ...r, waypoints: path } : r)
        setRouting('')
      } catch (e) {
        if (alive) setRouting((e as Error).message)
      }
    })()
    return () => { alive = false }
  }, [viaKey, alpha]) // eslint-disable-line react-hooks/exhaustive-deps

  // Map taps add points while drawing.
  useEffect(() => {
    clickRef.current = active && mode === 'draw'
      ? (ll) => { edit((pts) => [...pts, ll]); return true }
      : null
    return () => { clickRef.current = null }
  }, [active, mode, clickRef]) // eslint-disable-line react-hooks/exhaustive-deps

  // Draggable points while drawing: drag to move, tap to delete.
  useEffect(() => {
    markers.current.forEach((m) => m.remove())
    markers.current = []
    if (mode !== 'draw' || !active) return
    editPts.forEach((p, i) => {
      const el = document.createElement('div')
      el.className = `wp-marker ${i === 0 ? 'start' : i === editPts.length - 1 ? 'end' : ''}`
      const m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(p).addTo(map)
      let dragged = false
      m.on('dragstart', () => { dragged = true })
      m.on('dragend', () => {
        const ll = m.getLngLat()
        edit((pts) => pts.map((q, k) => (k === i ? [ll.lng, ll.lat] as LngLat : q)))
        setTimeout(() => { dragged = false }, 0)
      })
      el.addEventListener('click', (ev) => {
        ev.stopPropagation()
        if (dragged) return
        edit((pts) => pts.filter((_, k) => k !== i))
      })
      markers.current.push(m)
    })
    return () => { markers.current.forEach((m) => m.remove()); markers.current = [] }
  }, [map, editPts, mode, active]) // eslint-disable-line react-hooks/exhaustive-deps

  // Draw the line now; analyse terrain shortly after the last change.
  useEffect(() => {
    if (!route) { setRouteLine(map, []); setAnalysis(null); return }
    setRouteLine(map, route.waypoints, null)
    if (route.waypoints.length < 2) { setAnalysis(null); return }
    let alive = true
    setBusy(true)
    const t = setTimeout(async () => {
      try {
        const a = await analyseRoute(route.waypoints, alpha, climbRate, descentRate)
        if (!alive) return
        setAnalysis(a)
        setRouteLine(map, route.waypoints, a.samples)
      } finally {
        if (alive) setBusy(false)
      }
    }, mode === 'draw' ? 350 : 0)
    return () => { alive = false; clearTimeout(t) }
  }, [map, route, alpha, climbRate, descentRate, mode])

  useEffect(() => {
    if (!analysis || !route || flyOnLoad.current !== route.id) return
    flyOnLoad.current = null
    onFly(analysis.samples, route.name)
  }, [analysis, route]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setRouteCursor(map, cursor != null && analysis ? analysis.samples[cursor] ?? null : null)
  }, [map, cursor, analysis])

  const fit = (w: LngLat[], maxZoom = 15) => {
    if (w.length < 2) return
    const xs = w.map((p) => p[0]), ys = w.map((p) => p[1])
    const wide = window.matchMedia('(min-width: 768px)').matches
    const padding = wide ? { top: 60, bottom: 60, left: 500, right: 60 } : { top: 80, bottom: 420, left: 40, right: 40 }
    const cam = map.cameraForBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding, maxZoom })
    if (!cam) return
    // In 3D, look at the route tilted, a little further out so the near end stays in view.
    const tilted = !!map.getTerrain()
    map.easeTo({ ...cam, zoom: (cam.zoom ?? 13) - (tilted ? 0.5 : 0), pitch: tilted ? 58 : map.getPitch(), bearing: tilted ? map.getBearing() : cam.bearing, duration: 1000 })
  }

  const save = async (r: PlannedRoute) => {
    const v = { ...r, updatedAt: new Date().toISOString() }
    try { await dbPut('routes', v) } catch (e) { setMsg(saveFailedText('This route')); throw e }
    setMsg('')
    setRoutes((all) => [v, ...all.filter((x) => x.id !== v.id)])
    // Unless another route was opened, or this one closed, while saving.
    setRoute((cur) => (cur?.id === v.id ? v : cur))
    return v
  }

  const openRoute = (r: PlannedRoute) => {
    setRoute(r); setMode('detail'); setCursor(null); fit(r.waypoints)
  }

  const useCandidate = async (c: Candidate) => {
    const r = await save({
      ...newRoute(), name: c.tour.name, ...(c.face ? {} : { via: [c.tour.trailhead, c.tour.dest], avoid: 2 as const }), waypoints: c.path,
      notes: [c.tour.blurb, c.tour.caution, `Start: ${c.tour.trailheadName}`].filter(Boolean).join('\n'),
    })
    openRoute(r)
  }

  const importGPX = async (f: File) => {
    try {
      const { name, waypoints } = waypointsFromGPX(await f.text())
      if (waypoints.length < 2) throw new Error('no route or track points in this file')
      const r = await save({ ...newRoute(), name, waypoints })
      openRoute(r)
    } catch (e) {
      setMsg(`Couldn't import ${f.name}: ${(e as Error).message}`)
    }
  }

  // When the Plan tab closes, stop drawing but keep the selected route on the map.
  // The drawing is saved, as Done does. A smart route still being worked out (or that failed) stays open to finish.
  useEffect(() => {
    if (active || mode !== 'draw' || (smart && routing)) return
    if (route && route.waypoints.length > 1) { setMode('detail'); save(route).catch(() => {}) } else setMode('list')
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!active) return null
  const a = analysis
  const dist = a?.distanceM ?? routeLength(wps)

  if (mode === 'draw') {
    return (
      <div className="bottomstack plan">
        <div className="reccard plancard">
          <div className="rec-head">
            <span><RouteIcon size={16} /> {route?.name}</span>
            {busy && <span className="gps">analysing…</span>}
          </div>
          <div className="rec-grid">
            <div><b>{(dist / MI).toFixed(2)}</b><span>miles</span></div>
            <div><b>{a ? `${Math.round(a.ascentM * FT).toLocaleString()}′` : '–'}</b><span>climb</span></div>
            <div><b>{a ? hm(a.hours) : '–'}</b><span>est. time</span></div>
            <div><b className={a && a.avalancheM > 0 ? 'red' : ''}>{a ? (a.avalancheM / MI).toFixed(2) : '–'}</b><span>mi in av. terrain</span></div>
          </div>
          {a && a.unknownM > 0 && <p className="small warn-text">Avalanche data didn’t load for {(a.unknownM / MI).toFixed(2)} mi (gray). Don’t assume it’s clear.</p>}
          <div className="seg small">
            <button className={!smart ? 'on' : ''} onClick={() => setRoute((r) => r && { ...r, via: undefined, waypoints: routing && r.via ? r.via : r.waypoints })}>Straight lines</button>
            <button className={smart ? 'on' : ''} onClick={() => setRoute((r) => r && { ...r, via: r.via ?? (r.waypoints.length ? [r.waypoints[0], ...(r.waypoints.length > 1 ? [r.waypoints.at(-1)!] : [])] : []), avoid: r.avoid ?? 1 })}>
              <Sparkles size={14} /> Smart route
            </button>
          </div>
          {smart && (
            <div className="seg small">
              {([[1, 'Avoid avalanche terrain'], [2, '+ runouts'], [0, 'Fastest']] as [0 | 1 | 2, string][]).map(([v, l]) => (
                <button key={v} className={(route?.avoid ?? 1) === v ? 'on' : ''} onClick={() => setRoute((r) => r && { ...r, avoid: v })}>{l}</button>
              ))}
            </div>
          )}
          <p className="muted small">
            {routing || (editPts.length === 0 ? 'Tap the map at your start point.'
              : smart ? 'Tap your destination. Add points to route through them; drag or tap a point to change it.'
                : 'Tap to add points. Drag a point to move it, tap it to delete.')}
          </p>
          {msg && <p className="err small" role="alert">{msg}</p>}
          <div className="rec-actions">
            <button onClick={undo} disabled={!history.current.length}><Undo2 size={15} /> Undo</button>
            <button onClick={() => edit(() => [])} disabled={!editPts.length}>Clear</button>
            <button className="primary" disabled={wps.length < 2 || (smart && !!routing)} onClick={async () => { try { await save(route!); setMode('detail') } catch { /* the message says so */ } }}>Done</button>
          </div>
        </div>
      </div>
    )
  }

  if (mode === 'detail' && route) {
    const clear = a ? Math.max(0, a.distanceM - a.avalancheM - a.exposedM - a.unknownM) : 0
    const maxAsp = a ? Math.max(1, ...Object.values(a.steepAspects)) : 1
    return (
      <Sheet title="Route" onClose={onClose}>
        <button className="link" onClick={() => { setMode('list'); setRoute(null); setCursor(null) }}>← All routes</button>
        <input className="title-input" value={route.name} aria-label="Route name"
          onChange={(e) => setRoute({ ...route, name: e.target.value })} onBlur={() => save(route).catch(() => {})} />
        {!a && <p className="muted">{busy ? 'Reading the terrain along your route…' : 'Draw at least two points.'}</p>}
        {a && (
          <>
            <div className="stats">
              <div><b>{(a.distanceM / MI).toFixed(1)} mi</b><span>distance</span></div>
              <div><b>{Math.round(a.ascentM * FT).toLocaleString()}′</b><span>climb</span></div>
              <div><b>{Math.round(a.descentM * FT).toLocaleString()}′</b><span>descent</span></div>
              <div><b>{hm(a.hours)}</b><span>est. moving time</span></div>
              <div><b>{a.maxEleM != null ? Math.round(a.maxEleM * FT).toLocaleString() + '′' : '–'}</b><span>high point</span></div>
              <div><b>{a.maxSlope != null ? `${a.maxSlope.toFixed(0)}°` : '–'}</b><span>steepest ground</span></div>
            </div>
            <HazardCard points={routePoints(a.samples)} route />
            <LandCard samples={a.samples} />
            {(() => {
              const legs = phasesOf(a.samples)
              const sum = (ph: 'up' | 'down') => legs.filter((l) => l.phase === ph).reduce((t, l) => ({ m: t.m + l.lengthM, g: t.g + Math.abs(l.gainM) }), { m: 0, g: 0 })
              const up = sum('up'), down = sum('down')
              return (
                <div className="phase-sum small">
                  <span><i className="ph-skin" /> <b>Skin</b> {(up.m / MI).toFixed(1)} mi · +{Math.round(up.g * FT).toLocaleString()}′</span>
                  <span><i className="ph-ski" /> <b>Ski</b> {(down.m / MI).toFixed(1)} mi · −{Math.round(down.g * FT).toLocaleString()}′</span>
                  <span className="muted">{legs.length} leg{legs.length === 1 ? '' : 's'}, {Math.max(0, legs.length - 1)} transition{legs.length === 2 ? '' : 's'}</span>
                </div>
              )
            })()}
            <RouteProfile samples={a.samples} cursor={cursor} onCursor={setCursor} />
            <p className="muted small readout">{cursor != null ? sampleReadout(a.samples[cursor]) : 'Drag across the profile to follow the route on the map. Colour = slope angle of the ground.'}</p>
            <h3>Descents: slope angle, pitch by pitch</h3>
            {(() => {
              const pick = (key: string | null, p: Pitch | null) => {
                setPicked(key)
                if (!p) { setRoutePick(map, null); return }
                const coords = a.samples.slice(p.s0, p.s1 + 1).map((x) => [x.lng, x.lat] as LngLat)
                setRoutePick(map, coords)
                setCursor(p.s0)
                fit(coords, 16)
              }
              const flag = fc ? (p: Pitch) => {
                for (let i = p.s0; i <= p.s1; i++) {
                  const hits = problemsAt(fc, a.samples[i])
                  if (hits.length) {
                    const maxS = Math.max(...a.samples.slice(p.s0, p.s1 + 1).map((x) => x.slope ?? 0))
                    return hits.map((h) => `${PROBLEM_NAMES[h.kind]} (${h.aspects.join(' ')}, ${h.bands.join(' & ')})`).join('; ') + ` in today’s forecast: this pitch is on those slopes, up to ${Math.round(maxS)}°.`
                  }
                }
                return null
              } : undefined
              return isSkinTrack(a)
                ? <><p className="muted small">This line mostly climbs, so the planned descent is skiing it back down.</p>
                    <DescentList descents={descentsOf(a.samples, { reverse: true })} title="Ski back down" picked={picked} onPick={pick} flag={flag} /></>
                : <DescentList descents={descentsOf(a.samples)} picked={picked} onPick={pick} flag={flag} />
            })()}
            <h3>Today’s avalanche forecast vs this route</h3>
            {here && here.kind !== 'home' ? <ZoneForecast r={here} /> : <ForecastCard fc={fc} onChange={setFc} />}
            {fc && (() => {
              const al = alignRoute(fc, a.samples, a.samples, { runoutM: a.exposedM, unknownM: a.unknownM })
              // The first line states one rating for the whole route, which isn't true when part of it has none.
              if (here?.partial) al.lines[0] = { level: 'warn', text: `Highest rating on this route: ${RATING_NAMES[fc.overall]}. Part of the route has no rating, so don’t assume it’s the same there.` }
              const onProblem = a.samples.filter((x, i) => i > 0 && problemsAt(fc, x).length)
              return (
                <div className="fc-check">
                  {fc.problems.some((p) => p.kind !== 'unknown') && (onProblem.length > 0 || !fc.problems.some((p) => p.kind === 'unknown')) && (
                    <div className={`flag ${onProblem.length || a.samples.some((x) => x.slope == null) ? 'warn' : 'info'}`}>
                      {onProblem.length
                        ? `About ${Math.round(onProblem.length * 20 * FT).toLocaleString()} ft of this route (up or down) crosses slopes on today’s problem aspects and elevations. Those pitches are marked ⚑ above: tap one to see it.`
                        : a.samples.some((x) => x.slope == null)
                          ? 'Slope data didn’t load for part of this route, so it can’t be fully checked against today’s problem slopes.'
                          : '✓ No part of this route crosses 25°+ slopes on today’s problem aspects and elevations.'}
                    </div>
                  )}
                  {al.lines.map((l, k) => <div key={k} className={`flag ${l.level === 'ok' ? 'info' : l.level}`}>{l.level === 'ok' ? '✓ ' : ''}{l.text}</div>)}
                </div>
              )
            })()}
            <h3>Avalanche exposure along the route</h3>
            <div className="expbar">
              <div style={{ flex: a.avalancheM, background: EXPOSURE_LINE_COLORS[2] }} />
              <div style={{ flex: a.exposedM, background: EXPOSURE_LINE_COLORS[1] }} />
              <div style={{ flex: a.unknownM, background: EXPOSURE_LINE_COLORS[3] }} />
              <div style={{ flex: clear, background: EXPOSURE_LINE_COLORS[0] }} />
            </div>
            <p className="muted">
              <b>{(a.avalancheM / MI).toFixed(2)} mi</b> in avalanche terrain · <b>{(a.exposedM / MI).toFixed(2)} mi</b> below it · {(clear / MI).toFixed(2)} mi clear
              {a.unknownM > 0 && <> · <b className="warn-text">{(a.unknownM / MI).toFixed(2)} mi not checked</b> (avalanche data didn’t load; don’t assume it’s clear)</>}
              {a.avalancheM + a.exposedM + a.unknownM === 0 ? '. This line stays out of and out from under avalanche terrain at the current runout setting.' : '.'}
            </p>
            {Object.keys(a.steepAspects).length > 0 && (
              <>
                <h3>Slopes 30°+ on the route, by aspect</h3>
                <div className="aspects">
                  {ASPECTS.map((k) => (
                    <div key={k}>
                      <div className="bar"><i style={{ height: `${((a.steepAspects[k] ?? 0) / maxAsp) * 100}%` }} /></div>
                      {k}
                    </div>
                  ))}
                </div>
                <p className="muted small">Compare with today's avalanche forecast rose: are the problem aspects on your line?</p>
              </>
            )}
            <p className="muted small">
              Time uses the Munter method (1 unit = 1 km or 100 m of climbing) at {climbRate.toFixed(1)} units/h up and {descentRate.toFixed(0)} down
              {pace ? `: your average from ${pace.n} tour${pace.n > 1 ? 's' : ''}.` : ', typical touring pace. Import or record tours to use your own.'}
              {' '}Add breaks and transitions{route.via ? '' : '. The line is straight between your points, so the real path will be a bit longer'}.
            </p>
            {(() => {
              const s0 = a.samples[0]
              const dl = daylight(s0.lat, s0.lng)
              if (!dl.dusk) return null
              // Moving time plus ~25% for breaks and transitions, finishing by last light.
              const need = a.hours * 1.25, latest = latestStart(dl.dusk, need)
              if (!latest) return (
                <p className="small warn-text">
                  Too long to finish by last light in one day: about <b>{hm(need)}</b> with breaks (moving time + 25%). Plan a night out or a shorter route.
                </p>
              )
              return (
                <p className="muted small">
                  To finish by last light today ({clockTime(dl.dusk)}), start by <b>{clockTime(latest)}</b> (moving time + 25% for breaks).
                </p>
              )
            })()}
          </>
        )}
        {route.notes && <p className="small route-notes">{route.notes}</p>}
        {msg && <p className="muted small">{msg}</p>}
        <div className="stack">
          {a && <button className="primary" onClick={() => onFly(a.samples, route.name)}><Play size={16} /> Fly through in 3D</button>}
          {a && (
            <button className="garmin-btn" onClick={() => {
              const n = coursePoints(a, fc ?? null).filter((p) => p.type === 'Danger').length
              downloadFile(new File([routeTCX(route, a, fc ?? null)], `${route.name.replace(/[^\w-]+/g, '_')}.tcx`, { type: 'application/vnd.garmin.tcx+xml' }))
              setMsg(`Course saved with ${n} avalanche alert point${n === 1 ? '' : 's'}. In Garmin Connect (opening now): Import → choose the .tcx → Send to Device. On the watch: Navigation → Courses.`)
              window.open(GARMIN_COURSES_URL, '_blank', 'noopener')
            }}><Watch size={16} /> Send to Garmin (with avalanche alerts)</button>
          )}
          <div className="row">
            <button onClick={() => { history.current = []; setMode('draw'); setCursor(null) }}><Pencil size={15} /> Edit</button>
            <button onClick={async () => {
              const res = await shareLink(route.name, `${route.name}${a ? `: ${(a.distanceM / MI).toFixed(1)} mi, ${Math.round(a.ascentM * FT).toLocaleString()} ft climb` : ''}${route.notes ? `\n${route.notes}` : ''}`,
                routeLink(route.name, route.waypoints, route.notes))
              if (res === 'copied') setMsg('Link copied: paste it into a message.')
              if (res === 'failed') setMsg('Couldn’t share or copy the link.')
            }}><Share2 size={15} /> Share</button>
            <button title="A link that opens straight into the 3D fly-over" onClick={async () => {
              const res = await shareLink(`${route.name}: fly-over`, `${route.name}: 3D fly-over`, routeLink(route.name, route.waypoints, route.notes, { fly: true }))
              if (res === 'copied') setMsg('Fly-over link copied: paste it into a message.')
              if (res === 'failed') setMsg('Couldn’t share or copy the link.')
            }}><Film size={15} /> Share fly-over</button>
            <button onClick={() => downloadFile(new File([routeGPX(route, a, a ? gpxWaypoints(a, fc ?? null) : '')], `${route.name.replace(/[^\w-]+/g, '_')}.gpx`, { type: 'application/gpx+xml' }))}><Download size={15} /> GPX</button>
            <button className="danger" onClick={async () => {
              if (!confirm(`Delete "${route.name}"?`)) return
              await dbDelete('routes', route.id)
              setRoutes((all) => all.filter((x) => x.id !== route.id))
              setRoute(null); setMode('list')
            }}><Trash2 size={15} /> Delete</button>
          </div>
        </div>
      </Sheet>
    )
  }

  return (
    <Sheet title="Plan a route" onClose={onClose}>
      <input ref={fileRef} type="file" accept=".gpx,application/gpx+xml" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) importGPX(f); e.target.value = '' }} />
      <div className="stack">
        <button className="primary" onClick={() => { history.current = []; setRoute({ ...newRoute(), via: [], avoid: 1 }); setMode('draw'); setAnalysis(null) }}><Plus size={16} /> New route</button>
        <button onClick={() => fileRef.current?.click()}><Upload size={15} /> Import a GPX route</button>
      </div>
      {msg && <p className="err">{msg}</p>}
      <AskPlan map={map} onFly={onFly} alpha={alpha} climbRate={climbRate} descentRate={descentRate} fit={fit} onUse={useCandidate} initial={ask} />
      <p className="muted small">
        Or tap a start and an end: Smart route finds a skin track that keeps out of avalanche terrain (and runouts, if you
        choose), using slope, elevation and the exposure model. Or draw straight lines yourself. You'll get distance, climb,
        a time estimate, the slope under every step and the exposure along the line. Then fly through it in 3D.
      </p>
      {routes.length > 0 && <h3>Saved routes</h3>}
      {routes.map((r) => (
        <button key={r.id} className="tour-item" onClick={() => openRoute(r)}>
          <b>{r.name}</b>
          <span className="muted">{(routeLength(r.waypoints) / MI).toFixed(1)} mi · {r.waypoints.length} points · {new Date(r.updatedAt).toLocaleDateString()}</span>
        </button>
      ))}
    </Sheet>
  )
}
