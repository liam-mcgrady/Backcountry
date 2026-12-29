import { useEffect, useMemo, useRef, useState } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import { CornerUpLeft, Navigation2, Route as RouteIcon } from 'lucide-react'
import type { Recording } from '../lib/recorder'
import type { LngLat, PlannedRoute } from '../lib/route'
import { alertsEnabled, unlockAudio } from '../lib/alerts'
import { dbAll } from '../lib/db'
import { setGuideLine } from '../lib/guideLayer'
import { ON_M, compassWord, fromRoute, loadGuide, saveGuide, startState, stepLine, wayBack, type Guide, type LineState } from '../lib/wayback'

const FT = 3.28084
const REMIND_MS = 3 * 60_000
/** Feet up close, miles further out. */
const far = (m: number) => (m * FT < 1000 ? `${Math.round((m * FT) / 10) * 10} ft` : `${(m / 1609.34).toFixed(m < 16_093 ? 1 : 0)} mi`)

/** Speaks after anything already being said, so it never talks over an avalanche alert. */
function say(text: string) {
  if (!alertsEnabled()) return
  navigator.vibrate?.([250, 120, 250])
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(text))
}

/** Keeps running while the card is folded away, so the off-route alert still speaks. */
export function useGuide(map: MlMap, rec: Recording | null) {
  const [guide, setGuideState] = useState<Guide | null>(() => (rec ? loadGuide(rec.id) : null))
  const [line, setLine] = useState<LineState>(() => startState(guide))
  const lineRef = useRef(line)
  const spokeAt = useRef(0)
  const arrivedRef = useRef(false)
  const nPts = rec?.points.length ?? 0
  const last = rec?.points.at(-1)
  const active = guide && rec && guide.recId === rec.id ? guide : null

  const calc = useMemo(() => {
    if (!active || !rec || !last) return null
    const me: LngLat = [last.lng, last.lat]
    if (active.kind === 'back') {
      const w = wayBack(rec.points.slice(0, Math.max(1, active.n)), me)
      return w && { ...w, me, at: w.path[0], line: w.path }
    }
    const r = fromRoute(active.line, me)
    return r && { ...r, me, line: active.line, remainM: null, climbM: 0, gaps: 0, arrived: false }
  }, [active, rec, last, nPts]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!calc || !last || !active) { setGuideLine(map, []); return }
    setGuideLine(map, calc.line, calc.me, calc.offM > ON_M ? calc.at : undefined)
    const what = active.kind === 'back' ? 'your track' : 'your route'
    const was = lineRef.current, s = stepLine(was, calc.offM, last.acc)
    lineRef.current = s
    setLine(s)
    if (active.kind === 'route' && s.on === 'on' && was.on === 'away') saveGuide({ ...active, reached: true })
    const now = Date.now()
    if (calc.arrived) {
      if (!arrivedRef.current) say('You are back at your start')
      arrivedRef.current = true
    } else if (s.on === 'off' && (was.on !== 'off' || now - spokeAt.current > REMIND_MS)) {
      spokeAt.current = now
      say(`You are off ${what}. It is ${far(calc.offM)} to the ${compassWord(calc.bearing)}`)
    } else if (s.on === 'on' && was.on === 'off') say(`Back on ${what}`)
  }, [calc]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { try { setGuideLine(map, []) } catch { /* map already gone */ } }, [map]) // recording finished

  const setGuide = (g: Guide | null) => {
    unlockAudio() // from a tap, so iPhone allows speech later
    lineRef.current = startState(g)
    arrivedRef.current = false
    setLine(lineRef.current)
    saveGuide(g)
    setGuideState(g)
  }
  return { guide: active, calc, off: line.on === 'off', away: line.on === 'away', setGuide }
}

type G = ReturnType<typeof useGuide>

function Arrow({ bearing, getHeading, size }: { bearing: number; getHeading: () => number | null; size: number }) {
  const [h, setH] = useState(getHeading)
  useEffect(() => { const t = setInterval(() => setH(getHeading()), 250); return () => clearInterval(t) }, [getHeading])
  // With no compass the arrow is drawn as on a north-up map; the words say which way that is.
  return <Navigation2 size={size} fill="currentColor" style={{ transform: `rotate(${bearing - (h ?? 0)}deg)` }} aria-hidden />
}

/** One line for the folded card. */
export function GuideLine({ g, getHeading }: { g: G; getHeading: () => number | null }) {
  if (!g.guide || !g.calc) return null
  const c = g.calc
  if (c.arrived) return <span className="guide-mini">Back at start</span>
  if (g.guide.kind === 'route' && !g.off) return null
  return (
    <span className={`guide-mini ${g.off ? 'off' : ''}`}>
      <Arrow bearing={c.bearing} getHeading={getHeading} size={15} /> {g.off ? `Off ${g.guide.kind === 'back' ? 'track' : 'route'} ${far(c.offM)}` : `${far(c.remainM ?? 0)} to start`}
    </span>
  )
}

export function GuidePanel({ g, rec, getHeading }: { g: G; rec: Recording; getHeading: () => number | null }) {
  const [routes, setRoutes] = useState<PlannedRoute[] | null>(null)
  const { guide, calc: c } = g

  if (!guide) {
    if (routes) {
      return (
        <div className="guide-pick">
          {routes.length === 0 && <p className="muted small">No saved routes yet. Draw one in Plan first.</p>}
          {routes.map((r) => (
            <button key={r.id} onClick={() => { g.setGuide({ kind: 'route', recId: rec.id, name: r.name, line: r.waypoints }); setRoutes(null) }}>{r.name || 'Unnamed route'}</button>
          ))}
          <button className="link" onClick={() => setRoutes(null)}>Cancel</button>
        </div>
      )
    }
    return (
      <div className="rec-actions guide-start">
        <button disabled={rec.points.length < 2} onClick={() => g.setGuide({ kind: 'back', recId: rec.id, n: rec.points.length })}><CornerUpLeft size={16} /> Way back</button>
        <button onClick={() => dbAll<PlannedRoute>('routes').then((r) => setRoutes(r.filter((x) => x.waypoints.length > 1).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))).catch(() => setRoutes([]))}><RouteIcon size={16} /> Follow a route</button>
      </div>
    )
  }

  const back = guide.kind === 'back', what = back ? 'your track' : 'your route'
  const dir = c ? compassWord(c.bearing) : ''
  return (
    <div className={`guide ${g.off ? 'off' : ''}`}>
      {!c ? <p>Waiting for GPS…</p> : c.arrived ? <b className="guide-main">You’re back at your start</b> : (
        <div className="guide-row">
          {(back || g.off || g.away) && <Arrow bearing={c.bearing} getHeading={getHeading} size={38} />}
          <div>
            <b className="guide-main">
              {g.off ? `Off ${what}: go ${dir} ${far(c.offM)}` : back ? `Head ${dir}` : g.away ? `Route is ${far(c.offM)} ${dir}` : `On route`}
            </b>
            <span>{back ? `${far(c.remainM ?? 0)} to your start${c.climbM * FT >= 50 ? `, climbing ${(Math.round((c.climbM * FT) / 10) * 10).toLocaleString()} ft` : ''}` : guide.name}</span>
          </div>
        </div>
      )}
      {rec.status === 'paused' && <p><b>Paused:</b> resume recording to keep the directions moving.</p>}
      {g.off && <p>Straight there may not be safe. Check the ground first.</p>}
      {back && c && !c.arrived && !g.off && (
        <p>
          This retraces your own track. Snow, water and light may have changed since.
          {c.gaps > 0 && ` ${c.gaps === 1 ? 'One stretch wasn’t' : `${c.gaps} stretches weren’t`} recorded: the straight line there isn’t a path.`}
        </p>
      )}
      <button className="link" onClick={() => g.setGuide(null)}>{back ? 'Stop way back' : 'Stop following'}</button>
    </div>
  )
}
