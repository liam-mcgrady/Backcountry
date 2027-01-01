import { useEffect, useRef, useState } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import { AlertTriangle, ExternalLink, Info, OctagonAlert, Play, Share2, Sparkles } from 'lucide-react'
import { routeLink, shareLink } from '../lib/share'
import { AREA_NAMES, TRAILHEADS, UAC_URL, briefing, parseRequest, planTours, type Area, type AskRequest, type Briefing, type Candidate, type Level } from '../lib/askplan'
import { PROBLEM_NAMES, RATING_COLORS, RATING_NAMES, clearPasted, loadForecast, savePasted, type AvyForecast } from '../lib/avyforecast'
import { hm, type LngLat, type RouteSample } from '../lib/route'
import { setRouteLine } from '../lib/routeLayer'
import { DescentList } from './DescentList'
import { clockTime } from '../lib/sun'

const FT = 3.28084, MI = 1609.34
type Filters = { day: '' | '0' | '1'; area: '' | Area; from: string; start: string; end: string; level: '' | Level }
const NO_FILTERS: Filters = { day: '', area: '', from: '', start: '', end: '', level: '' }
/** Longest wait for the avalanche forecast before planning without it. */
const FORECAST_WAIT_MS = 10_000
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
const fmt12 = (hhmm: string) => new Date(2000, 0, 1, ...hhmm.split(':').map(Number) as [number, number]).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** Filters win over what the text says. */
function applyFilters(r: AskRequest, f: Filters): AskRequest {
  const u = [...r.understood]
  if (f.day) { r.day = f.day === '1' ? 1 : 0; u.push(f.day === '1' ? 'tomorrow' : 'today') }
  if (f.area) { r.area = f.area; u.push(AREA_NAMES[f.area]) }
  if (f.from) { r.from = f.from; u.push(`from ${f.from.replace(/ \(.*\)$/, '')}`) }
  if (f.level) { r.level = f.level; u.push(`${f.level} level`) }
  if (f.start) { r.startMin = toMin(f.start); u.push(`start ${fmt12(f.start)}`) }
  if (f.end) { r.endMin = r.endMaxMin = toMin(f.end); u.push(`finish by ${fmt12(f.end)}`) }
  if (r.startMin != null && r.endMin != null && r.endMin > r.startMin) {
    r.targetHours = (r.endMin - r.startMin) / 60 - 0.25
    r.maxHours = ((r.endMaxMin ?? r.endMin) - r.startMin) / 60
  }
  r.understood = [...new Set(u)]
  return r
}

/** Today's avalanche forecast: what it says and where it came from; paste one in. */
export function ForecastCard({ fc, onChange }: { fc: AvyForecast | null | undefined; onChange: (f: AvyForecast | null) => void }) {
  const [pasting, setPasting] = useState(false)
  const [txt, setTxt] = useState('')
  if (fc === undefined) return <div className="fc-card muted small">Loading today’s avalanche forecast…</div>
  return (
    <div className="fc-card">
      <div className="fc-head">
        <b>Today’s avalanche forecast</b>
        <a className="small" href={UAC_URL} target="_blank" rel="noreferrer">UAC <ExternalLink size={12} /></a>
      </div>
      {fc ? (
        <>
          <div className="fc-bands">
            {(fc.bands.length ? [...fc.bands].sort((a, b) => b.minFt - a.minFt) : [{ minFt: 0, maxFt: 99999, rating: fc.overall }]).map((b, i) => (
              <span key={i} className="fc-band" style={{ background: RATING_COLORS[b.rating], color: b.rating >= 3 ? '#fff' : '#1a1a1a' }}>
                {RATING_NAMES[b.rating]} {b.minFt > 0 ? `above ${b.minFt.toLocaleString()} ft` : b.maxFt < 99999 ? `below ${b.maxFt.toLocaleString()} ft` : ''}
              </span>
            ))}
          </div>
          <ul className="fc-problems small">
            {fc.problems.map((p) => (
              <li key={p.kind}><b>{PROBLEM_NAMES[p.kind]}</b>{p.kind === 'unknown' ? '' : <>: {p.aspects.length === 8 ? 'all aspects' : p.aspects.join(' ')} · {p.bands.length === 3 ? 'all elevations' : p.bands.join(' & ')}{p.steepOnly ? ' · steep slopes' : ''}</>}</li>
            ))}
          </ul>
          <p className="muted small">
            Plans today avoid these: no 25°+ skiing on the problem slopes{fc.prefer.sunny ? ', favour sunny slopes' : ''}{fc.prefer.lowAngle ? ', stay under 30°' : ''}{fc.overall >= 2 ? ', no steeper faces, longer runouts' : ''}.
            {' '}Source: {fc.source === 'nac' ? 'official rating from avalanche.org' : fc.source === 'uac' ? `Utah Avalanche Center feed${fc.issued ? `, issued ${fc.issued}` : ''}` : fc.source === 'pasted' ? 'pasted on this device' : 'forecast summary saved with the app'}.
            {fc.official && <> Official rating (avalanche.org): <b>{RATING_NAMES[fc.official.rating]}</b>, issued {new Date(fc.official.issued).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.</>}
          </p>
          {fc.source === 'nac' && (
            <p className="small fc-need">Only today’s rating is published automatically. For slope-by-slope checks (which aspects and elevations to avoid), paste the UAC forecast or send it with the Shortcut. Until then, plans avoid 25°+ skiing on every slope.</p>
          )}
        </>
      ) : (
        <p className="small">No forecast loaded for today. Open the UAC forecast, copy it, and paste it here: plans will then avoid today’s problem slopes.</p>
      )}
      {pasting ? (
        <div className="stack">
          <textarea rows={5} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Paste today’s forecast (bottom line and avalanche problems are enough)" />
          <div className="row">
            <button className="primary" disabled={!txt.trim()} onClick={() => { onChange(savePasted(txt)); setPasting(false); setTxt('') }}>Use this forecast</button>
            <button onClick={() => setPasting(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button className="link small" onClick={() => setPasting(true)}>{fc ? 'Paste a newer forecast' : 'Paste today’s forecast'}</button>
          {fc?.source === 'pasted' && <button className="link small" onClick={async () => { clearPasted(); onChange(await loadForecast()) }}>Clear pasted</button>}
        </div>
      )}
    </div>
  )
}

const EXAMPLES = [
  'Safest fun tour today, start around noon, finish by 3:30',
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
  const briefN = useRef(0)
  const [shareMsg, setShareMsg] = useState('')
  const [fc, setFc] = useState<AvyForecast | null | undefined>(undefined)
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [showFilters, setShowFilters] = useState(false)
  const fcLoad = useRef<Promise<AvyForecast | null> | null>(null)
  useEffect(() => { fcLoad.current = loadForecast().catch(() => null); void fcLoad.current.then(setFc) }, [])
  // The forecast these plans were checked against (null: none), to say so when that isn't the one shown.
  const [planFc, setPlanFc] = useState<AvyForecast | null>(null)
  const lastQ = useRef('')
  const setF = (k: keyof Filters, v: string) => setFilters((f) => ({ ...f, [k]: v }))

  const show = async (c: Candidate, day: 0 | 1) => {
    setRouteLine(map, c.path, c.analysis.samples)
    fit(c.path)
    setBrief(null)
    const n = ++briefN.current
    const b = await briefing(c, day, reqRef.current)
    if (n === briefN.current) setBrief(b) // another tour may have been picked meanwhile
  }

  const ask = async (q = text) => {
    const active = Object.values(filters).some(Boolean)
    if (!q.trim() && !active && !fc) return
    const r = applyFilters(parseRequest(q.trim() || 'safest fun tour today'), filters)
    if (!/tomorrow|tmr/i.test(q) && !filters.day && r.day) { r.day = 0; r.understood = r.understood.map((u) => (u === 'tomorrow' ? 'today' : u)) }
    // Still loading: wait a little, so the plan is checked against it. With a bad signal, go on and say it isn't.
    let now = fc ?? null
    if (fc === undefined && r.day === 0) {
      setStatus('Loading today’s avalanche forecast…')
      now = await Promise.race([fcLoad.current, new Promise<null>((done) => setTimeout(() => done(null), FORECAST_WAIT_MS))]) ?? null
    }
    const useFc = r.day === 0 ? now : null
    lastQ.current = q
    setPlanFc(useFc)
    if (useFc) { r.fun = r.fun || /fun|steep/i.test(q) || !q.trim(); r.understood.push(`today’s forecast: ${RATING_NAMES[useFc.overall]}`) }
    reqRef.current = r
    briefN.current++ // drop a briefing still loading for the last request
    setReq(r); setResults(null); setBrief(null); setPick(0)
    try {
      const out = await planTours(r, alpha, climbRate, descentRate, setStatus, useFc)
      setResults(out)
      setStatus('')
      if (out[0]) show(out[0], r.day)
    } catch (e) {
      setStatus(`Couldn't plan: ${(e as Error).message}`)
    }
  }

  const ran = useRef(false)
  useEffect(() => {
    // Wait for today's forecast to load so the plan is checked against it.
    if (initial && fc !== undefined && !ran.current) { ran.current = true; ask(initial) }
  }, [initial, fc]) // eslint-disable-line react-hooks/exhaustive-deps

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
      <ForecastCard fc={fc} onChange={setFc} />
      <button className="link small" onClick={() => setShowFilters(!showFilters)}>{showFilters ? 'Hide filters' : 'Filters: area, start point, times'}{Object.values(filters).some(Boolean) ? ' (on)' : ''}</button>
      {showFilters && (
        <div className="ask-filters">
          <label>Day<select value={filters.day} onChange={(e) => setF('day', e.target.value)}>
            <option value="">From text (today)</option><option value="0">Today</option><option value="1">Tomorrow</option></select></label>
          <label>Area<select value={filters.area} onChange={(e) => setF('area', e.target.value)}>
            <option value="">Any</option><option value="bcc">Big Cottonwood</option><option value="brighton">Brighton / Solitude</option></select></label>
          <label className="wide">Start from<select value={filters.from} onChange={(e) => setF('from', e.target.value)}>
            <option value="">Any trailhead</option>
            {TRAILHEADS.filter((t) => !filters.area || t.area === filters.area || (filters.area === 'bcc')).map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
          </select></label>
          <label>Start<input type="time" value={filters.start} onChange={(e) => setF('start', e.target.value)} /></label>
          <label>Finish by<input type="time" value={filters.end} onChange={(e) => setF('end', e.target.value)} /></label>
          <label>Level<select value={filters.level} onChange={(e) => setF('level', e.target.value)}>
            <option value="">From text</option><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option></select></label>
          <button className="link small" onClick={() => setFilters(NO_FILTERS)}>Clear</button>
          <p className="muted small wide">Tours start and finish at the same trailhead. Leave the box above empty to plan the safest fun tour for today from these filters.</p>
        </div>
      )}
      {fc && !req && (
        <button className="primary" onClick={() => ask(text)} disabled={!!status}>Plan today’s safest fun route</button>
      )}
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
          <p className={`small ${a.avalancheM + a.exposedM + a.unknownM > 0 ? 'red' : 'ok'}`}>
            {a.avalancheM + a.exposedM + a.unknownM === 0
              ? '✓ The route stays out of avalanche terrain and out from under it (model, current runout setting).'
              : a.avalancheM + a.exposedM === 0 ? '⚠ Avalanche data didn’t load for part of this route, so it isn’t checked. Don’t assume it’s clear.'
                : `⚠ Part of this route is in or below avalanche terrain.${a.unknownM > 0 ? ' Avalanche data didn’t load for another part.' : ''}`}
          </p>
          {c.face ? (
            <>
              <p className="small">
                <b>Face:</b> {Math.round(c.face.face.vertM * FT)}′ of fall line, averaging <b>{Math.round(c.face.face.avgSlope)}°</b> (max {Math.round(c.face.face.maxSlope)}°), facing {c.face.face.aspect}.
                No {c.face.underDeg}°+ ground within ~130 ft and no avalanche terrain above it in the model.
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

          {req?.day === 0 && (fc ?? null) !== planFc && (
            <div className="flag warn small">
              <AlertTriangle size={14} /> {planFc ? 'The avalanche forecast changed after this plan was made.' : 'The avalanche forecast loaded after this plan was made, so the plan isn’t checked against it.'}{' '}
              <button className="link small" disabled={!!status} onClick={() => ask(lastQ.current)}>Plan again</button>
            </div>
          )}
          {req?.day === 0 && !fc && !planFc && (
            <p className="flag warn small"><AlertTriangle size={14} /> Not checked against today’s avalanche forecast: it didn’t load. Read it before you go.</p>
          )}
          {c.align && (
            <div className="fc-align">
              <b className="small">Avalanche forecast check {c.align.ok ? '✓' : '⚠'}</b>
              {c.align.lines.map((l, k) => <div key={k} className={`flag ${l.level === 'ok' ? 'info' : l.level}`}>{l.level === 'ok' ? '✓ ' : ''}{l.text}</div>)}
            </div>
          )}
          {req && req.day === 1 && <p className="muted small">Tomorrow’s avalanche forecast comes out in the morning: plan again then and the route will be checked against it.</p>}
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
              setShareMsg(res === 'copied' ? 'Link copied: paste it into a message.' : res === 'failed' ? 'Couldn’t share or copy the link.' : '')
            }}><Share2 size={15} /> Share</button>
          </div>
          {shareMsg && <p className="muted small">{shareMsg}</p>}
        </div>
      )}
    </div>
  )
}
