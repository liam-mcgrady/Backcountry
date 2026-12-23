import { useEffect, useRef, useState } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import { AlertTriangle, ExternalLink, Info, OctagonAlert, Play, Share2, Sparkles } from 'lucide-react'
import { routeLink, shareLink } from '../lib/share'
import { AREA_NAMES, UAC_URL, briefing, parseRequest, planTours, type AskRequest, type Briefing, type Candidate } from '../lib/askplan'
import { hm, type LngLat, type RouteSample } from '../lib/route'
import { setRouteLine } from '../lib/routeLayer'
import { DescentList } from './DescentList'
import { clockTime } from '../lib/sun'

const FT = 3.28084, MI = 1609.34
const EXAMPLES = [
  'Beginner tour in Big Cottonwood tomorrow, low angle, want to see a lake',
  'Short morning tour near Brighton, under 1000 ft',
  'Long day in Big Cottonwood with views',
]

export function AskPlan({ map, alpha, climbRate, descentRate, fit, onUse, initial, onFly }: {
  onFly: (samples: RouteSample[], name: string, opts?: { times?: number[]; startAt?: Date | null }) => void
  initial?: string | null
  map: MlMap
  alpha: number
  climbRate: number
  descentRate: number
  fit: (w: LngLat[]) => void
  onUse: (c: Candidate) => void
}) {
  const [text, setText] = useState(initial ?? '')
  const [req, setReq] = useState<AskRequest | null>(null)
  const [status, setStatus] = useState('')
  const [results, setResults] = useState<Candidate[] | null>(null)
  const [pick, setPick] = useState(0)
  const [brief, setBrief] = useState<Briefing | null>(null)
  const reqRef = useRef<AskRequest | null>(null)
  const [shareMsg, setShareMsg] = useState('')

  const show = async (c: Candidate, day: 0 | 1) => {
    setRouteLine(map, c.path, c.analysis.samples)
    fit(c.path)
    setBrief(null)
    setBrief(await briefing(c, day, reqRef.current))
  }

  const ask = async (q = text) => {
    if (!q.trim()) return
    const r = parseRequest(q)
    reqRef.current = r
    setReq(r); setResults(null); setBrief(null); setPick(0)
    try {
      const out = await planTours(r, alpha, climbRate, descentRate, setStatus)
      setResults(out)
      setStatus('')
      if (out[0]) show(out[0], r.day)
    } catch (e) {
      setStatus(`Couldn't plan: ${(e as Error).message}`)
    }
  }

  const ran = useRef(false)
  useEffect(() => {
    if (initial && !ran.current) { ran.current = true; ask(initial) }
  }, [initial]) // eslint-disable-line react-hooks/exhaustive-deps

  const c = results?.[pick]
  const a = c?.analysis
  return (
    <div className="ask stack">
      <h3><Sparkles size={16} /> Ask for a tour plan</h3>
      <form className="ask-row" onSubmit={(e) => { e.preventDefault(); ask() }}>
        <textarea rows={2} value={text} placeholder="What are you looking for? e.g. intro tour in Big Cottonwood tomorrow, safest terrain, a lake"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask() } }} />
        <button className="primary" type="submit" disabled={!!status}>Plan it</button>
      </form>
      {!req && (
        <div className="ask-examples">
          {EXAMPLES.map((x) => <button key={x} className="chip" onClick={() => { setText(x); ask(x) }}>{x}</button>)}
        </div>
      )}
      {req && <p className="muted small">Understood: {req.understood.join(' · ')}</p>}
      {req?.area && ['lcc', 'millcreek', 'parkcity'].includes(req.area) && (
        <p className="muted small">I don't have tours for {AREA_NAMES[req.area]} yet, so these are the closest matches. You can still draw your own with New route.</p>
      )}
      {status && <p className="muted">{status}</p>}
      {results && results.length === 0 && <p className="err">No routes found. Try a different area or level.</p>}

      {results && results.length > 0 && (
        <div className="seg small ask-tabs">
          {results.map((r, i) => (
            <button key={r.tour.id} className={i === pick ? 'on' : ''} onClick={() => { setPick(i); show(r, req!.day) }}>
              {i === 0 ? '★ ' : ''}{r.tour.name}
            </button>
          ))}
        </div>
      )}

      {c && a && (
        <div className="ask-card">
          <b>{c.tour.name}</b>
          <p className="small">{c.tour.blurb}</p>
          <div className="rec-grid">
            <div><b>{(a.distanceM / MI).toFixed(1)}</b><span>mi one way</span></div>
            <div><b>{Math.round(a.ascentM * FT).toLocaleString()}′</b><span>climb</span></div>
            <div><b>{hm(c.totalH)}</b><span>total</span></div>
            <div><b>{a.maxEleM != null ? `${Math.round(a.maxEleM * FT).toLocaleString()}′` : '–'}</b><span>high point</span></div>
          </div>
          <p className={`small ${a.avalancheM + a.exposedM > 0 ? 'red' : 'ok'}`}>
            {a.avalancheM + a.exposedM === 0
              ? '✓ The route stays out of avalanche terrain and out from under it (model, current runout setting).'
              : '⚠ Part of this route is in or below avalanche terrain.'}
          </p>
          {c.face ? (
            <>
              <p className="small">
                <b>Face:</b> {Math.round(c.face.face.vertM * FT)}′ of fall line, averaging <b>{Math.round(c.face.face.avgSlope)}°</b> (max {Math.round(c.face.face.maxSlope)}°), facing {c.face.face.aspect}.
                No 30°+ ground within ~130 ft and no avalanche terrain above it in the model.
              </p>
              <p className="small">
                <b>Time:</b> skin to the top {hm(c.face.approachH)} · ski the face {hm(c.face.faceSkiH)}
                {c.laps > 0 && <> · then <b>{c.laps} more lap{c.laps > 1 ? 's' : ''}</b> ({hm(c.face.lapSkinH)} back up each)</>}
                {' '}· ski out {hm(c.face.exitH)} ≈ <b>{hm(c.totalH)}</b> with transitions
              </p>
            </>
          ) : (
          <p className="small">
              <b>Time:</b> skin up {hm(c.upH)} · ski down {hm(c.downH)}
              {c.lap && c.laps > 0 && <> · then <b>{c.laps} lap{c.laps > 1 ? 's' : ''}</b> of the top {Math.round(c.lap.vertM * FT)}′ ({hm(c.lap.hours)} each)</>}
              {' '}≈ <b>{hm(c.totalH)}</b> with transitions
              {req?.climbRate || req?.descentRate ? '' : ' (average pace)'}
            </p>
          )}
          {c.notes.map((n) => <p key={n} className="small muted">• {n}</p>)}
          {c.tour.caution && <p className="small"><AlertTriangle size={13} /> {c.tour.caution}</p>}
          <p className="small muted">Start: {c.tour.trailheadName}</p>

          <h4>Descents: slope angle, pitch by pitch</h4>
          {c.face && <DescentList descents={c.lapDescents} title="Face run" laps={c.laps} note={false} />}
          {!c.face && c.lap && c.laps > 0 && c.lapDescents.length > 0 && <DescentList descents={c.lapDescents} title="Lap run" laps={c.laps - 1} note={false} />}
          <DescentList descents={c.descents} title={c.face || c.laps > 0 ? 'Last run, back to the car' : 'Ski back down'} />

          <h4>{req?.day ? 'Tomorrow' : 'Today'}</h4>
          {!brief && <p className="muted small">Loading weather…</p>}
          {brief && (
            <>
              {brief.day && <p className="small"><b>{brief.day.temperature}°F</b>, {brief.day.shortForecast.toLowerCase()}, wind {brief.day.windSpeed} {brief.day.windDirection}{brief.night ? ` · overnight low ${brief.night.temperature}°F` : ''}</p>}
              {brief.forecastError && <p className="muted small">Weather: {brief.forecastError}</p>}
              <div className="ask-times">
                <div><span>{req?.startMin != null ? 'Start' : 'Start by'}</span><b>{clockTime(brief.start)}</b></div>
                <div><span>Turn around</span><b>{clockTime(brief.turnaround)}</b></div>
                <div><span>Back by</span><b>{clockTime(brief.backBy)}</b></div>
                <div><span>{req?.startMin != null ? 'Sunset' : 'Sunrise'}</span><b>{clockTime(req?.startMin != null ? brief.light.sunset : brief.light.sunrise)}</b></div>
              </div>
              {brief.flags.map((f) => (
                <p key={f.text} className={`small flag ${f.level}`}>
                  {f.level === 'stop' ? <OctagonAlert size={14} /> : f.level === 'warn' ? <AlertTriangle size={14} /> : <Info size={14} />} {f.text}
                </p>
              ))}
            </>
          )}
          <a className="button" href={UAC_URL} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Read today's avalanche forecast (UAC)</a>
          <p className="muted small">
            The avalanche forecast decides the day: if the danger is Considerable or higher, or there are fresh
            wind slabs, stay on the lowest-angle option or go another day. The route comes from a 10 m terrain model; trust what you see on the snow.
          </p>
          <button className="primary" onClick={() => onFly(c.itinerary.samples, c.tour.name, { times: c.itinerary.times, startAt: brief?.start ?? null })}>
            <Play size={16} /> Play the day through
          </button>
          <div className="row">
            <button onClick={() => onUse(c)}>Use this route</button>
            <button onClick={async () => {
              const lapTxt = c.laps ? `, ${c.laps}${c.face ? ' extra face' : ''} lap${c.laps > 1 ? 's' : ''}` : ''
              const when = brief?.start ? ` Start ${clockTime(brief.start)} at ${c.tour.trailheadName}, back about ${clockTime(brief.backBy)}.` : ` Start: ${c.tour.trailheadName}.`
              const note = `${(a.distanceM / MI).toFixed(1)} mi, ${Math.round(a.ascentM * FT).toLocaleString()} ft climb${lapTxt}, about ${hm(c.totalH)}.${when}`
              const res = await shareLink(c.tour.name, `${c.tour.name}: ${note}`, routeLink(c.tour.name, c.path, note))
              setShareMsg(res === 'copied' ? 'Link copied: paste it into a message.' : '')
            }}><Share2 size={15} /> Share</button>
          </div>
          {shareMsg && <p className="muted small">{shareMsg}</p>}
        </div>
      )}
    </div>
  )
}
