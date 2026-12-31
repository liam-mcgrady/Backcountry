import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import * as R from '../lib/recorder'
import { setLiveTrack } from '../lib/tourLayer'
import { dur, ft, type Tour } from '../lib/tour'
import { saveRecording } from '../lib/saveRecording'
import { aspectName, queryPoint } from '../lib/terrain'
import { exposureAt } from '../lib/exposure'
import { EXPOSURE_UNKNOWN, type ExposureClass } from '../lib/exposureClass'
import { turnaroundDate, type TripPlan } from '../lib/trip'
import { alertLevel, alertNoData, alertText, alertsEnabled, announce, setAlertsEnabled, subscribeAlerts, unlockAudio } from '../lib/alerts'
import { GuideLine, GuidePanel, useGuide } from './GuidePanel'
import { Volume2, VolumeX } from 'lucide-react'

/** Avalanche alert status and controls. */
function AlertBar() {
  const lv = useSyncExternalStore(subscribeAlerts, alertLevel)
  const noData = useSyncExternalStore(subscribeAlerts, alertNoData)
  const on = useSyncExternalStore(subscribeAlerts, alertsEnabled)
  return (
    <div className={`alertbar ${noData ? 'nodata' : `l${lv ?? 0}`}`}>
      <span>{noData ? 'No avalanche data here: alerts can’t warn you' : lv == null ? 'Avalanche alerts: waiting for GPS…' : alertText(lv)}</span>
      <button className="link" onClick={() => { unlockAudio(); announce(3) }}>Test</button>
      <button className="link" onClick={() => setAlertsEnabled(!on)} aria-label={on ? 'Mute alerts' : 'Turn alerts on'}>
        {on ? <Volume2 size={17} /> : <VolumeX size={17} />}
      </button>
    </div>
  )
}

const MPH = 2.23694
/** Fewer GPS points than this don't make a tour. */
const MIN_POINTS = 5
const EXPOSURE_TAG: Record<ExposureClass, { text: string; cls: string }> = {
  0: { text: 'Not in or below avalanche terrain', cls: 'ok' },
  1: { text: 'Below avalanche terrain (runout)', cls: 'warn' },
  2: { text: 'In avalanche terrain', cls: 'bad' },
  3: { text: 'No avalanche data here: don’t assume it’s clear', cls: 'nodata' },
}

function useRecorder() {
  const rec = useSyncExternalStore(R.subscribe, R.getRecording)
  const [, force] = useState(0)
  // Recording objects are mutated in place; re-render on every recorder event.
  useEffect(() => R.subscribe(() => force((n) => n + 1)), [])
  return rec
}

function clock(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60)
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

/** Live stats while recording, floating above the nav bar. */
export function RecordCard({ map, alpha, trip, getHeading, onFinished }: {
  map: MlMap
  alpha: number
  trip: TripPlan | null
  /** Which way the phone points, degrees from true north, when it knows. */
  getHeading: () => number | null
  onFinished: (t: Tour) => void
}) {
  const rec = useRecorder()
  const [now, setNow] = useState(Date.now())
  const [small, setSmall] = useState(false)
  const [here, setHere] = useState<{ slope: number; aspect: number; cls: ExposureClass } | null>(null)
  const [confirmStop, setConfirmStop] = useState(false)
  const [saving, setSaving] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const [tooShort, setTooShort] = useState(false)
  const lastQuery = useRef(0)
  const guide = useGuide(map, rec)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Draw the track, and look up the terrain under you (at most every 10 s).
  const nPts = rec?.points.length ?? 0
  useEffect(() => {
    if (!rec) { setLiveTrack(map, []); return }
    setLiveTrack(map, rec.points.map((p) => [p.lng, p.lat]))
    const last = rec.points.at(-1)
    if (!last || Date.now() - lastQuery.current < 10_000) return
    lastQuery.current = Date.now()
    Promise.all([queryPoint(last.lng, last.lat), exposureAt(alpha, last.lng, last.lat, true).catch(() => EXPOSURE_UNKNOWN as ExposureClass)])
      .then(([q, cls]) => setHere({ slope: q.slope, aspect: q.aspect, cls }))
      .catch(() => setHere(null))
  }, [map, rec, nPts, alpha])

  if (!rec) return null
  const s = R.liveStats(rec, now)
  const err = R.getRecorderError()
  const paused = rec.status === 'paused'
  const climbing = s.vertRate != null && s.vertRate > 150
  const descending = s.vertRate != null && s.vertRate < -300
  const turn = trip ? turnaroundDate(trip) : null
  const toTurn = turn ? (turn.getTime() - now) / 1000 : null
  const gpsStale = s.lastFixAgeS != null && s.lastFixAgeS > 30

  const finish = async () => {
    setConfirmStop(false)
    setSaveFailed(false)
    if (rec.points.length < MIN_POINTS) { setTooShort(true); return } // never delete it from the save button
    setSaving('Saving and analysing your tour…')
    const d = new Date(rec.startedAt)
    const name = `Tour ${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}${trip?.route ? `: ${trip.route}` : ''}`
    try {
      onFinished(await saveRecording(rec, name, alpha))
    } catch {
      setSaveFailed(true)
    }
    setSaving('')
  }

  if (small) {
    return (
      <button className="reccard small" onClick={() => setSmall(false)}>
        <i className={paused ? 'dot paused' : 'dot'} /> {clock(s.elapsedS)} · {(s.distanceM / 1609.34).toFixed(2)} mi · {ft(s.ascentM).toLocaleString()}′ up
        <GuideLine g={guide} getHeading={getHeading} />
      </button>
    )
  }

  return (
    <div className="reccard">
      <div className="rec-head">
        <span><i className={paused ? 'dot paused' : 'dot'} /> {paused ? 'Paused' : 'Recording'}</span>
        <span className={`gps ${gpsStale || (s.accuracyM ?? 99) > 25 ? 'weak' : ''}`}>
          {s.accuracyM == null ? 'GPS…' : gpsStale ? `GPS lost ${Math.round(s.lastFixAgeS!)}s` : `GPS ±${Math.round(s.accuracyM)} m`}
        </span>
        <button className="link" onClick={() => setSmall(true)} aria-label="Minimise">▾</button>
      </div>
      {/* On the way back, directions matter more than numbers; the folded card still has them. */}
      {guide.guide?.kind !== 'back' && <div className="rec-grid">
        <div><b>{clock(s.elapsedS)}</b><span>time ({dur(s.movingS)} moving)</span></div>
        <div><b>{(s.distanceM / 1609.34).toFixed(2)}</b><span>miles</span></div>
        <div><b>{ft(s.ascentM).toLocaleString()}′</b><span>climbed</span></div>
        <div><b>{s.eleM != null ? ft(s.eleM).toLocaleString() + '′' : '–'}</b><span>elevation</span></div>
        <div>
          <b>{s.vertRate != null && (climbing || descending) ? `${s.vertRate > 0 ? '+' : ''}${ft(s.vertRate).toLocaleString()}` : s.speed != null ? (s.speed * MPH).toFixed(1) : '–'}</b>
          <span>{s.vertRate != null && (climbing || descending) ? 'ft / hour' : 'mph'}</span>
        </div>
        <div><b>{ft(s.descentM).toLocaleString()}′</b><span>descended</span></div>
      </div>}
      <AlertBar />
      <GuidePanel g={guide} rec={rec} getHeading={getHeading} />
      {here && (
        <div className={`rec-here ${EXPOSURE_TAG[here.cls].cls}`}>
          Here: <b>{here.slope.toFixed(0)}° {aspectName(here.aspect)}</b>
          {' '}· {EXPOSURE_TAG[here.cls].text}
        </div>
      )}
      {toTurn != null && (
        <div className={`rec-turn ${toTurn < 0 ? 'bad' : toTurn < 1800 ? 'warn' : ''}`}>
          {toTurn < 0 ? `Past your turnaround by ${dur(-toTurn)}` : `Turnaround in ${dur(toTurn)}`}
        </div>
      )}
      {(err || saving) && <p className="muted small">{saving || err}</p>}
      {saveFailed && <div className="rec-turn bad" role="alert">Your tour didn’t save, but the recording is still here. Free up some space on your phone, then tap Finish to try again. If it still fails, close the app and open it again.</div>}
      {tooShort && nPts < MIN_POINTS && <div className="rec-turn warn" role="alert">Not saved: only {nPts} GPS point{nPts === 1 ? '' : 's'} so far, too few for a tour. {paused ? 'Resume to keep recording' : 'Keep recording in the open'}, or tap Finish, then Discard.</div>}
      {rec.gaps > 0 && !saving && <p className="muted small">{rec.gaps} GPS gap{rec.gaps > 1 ? 's' : ''}{R.NATIVE ? ': check Settings → Backcountry → Location is set to Always.' : ': keep the app open with the screen on while recording.'}</p>}
      <div className="rec-actions">
        {paused
          ? <button className="primary" onClick={() => { setSaveFailed(false); R.resume() }} disabled={!!saving}>Resume</button>
          : <button onClick={R.pause} disabled={!!saving}>Pause</button>}
        {confirmStop ? (
          <>
            <button className="primary" onClick={finish}>Save tour</button>
            <button className="danger" onClick={() => { if (confirm('Delete this recording without saving?')) R.discard() }}>Discard</button>
            <button onClick={() => setConfirmStop(false)}>Cancel</button>
          </>
        ) : (
          <button onClick={() => setConfirmStop(true)} disabled={!!saving}>Finish</button>
        )}
      </div>
    </div>
  )
}

/** The pre-start screen: GPS accuracy check and the honest limits. */
export function RecordStart({ onStart }: { onStart: () => void }) {
  const [, force] = useState(0)
  useEffect(() => {
    R.warmUp()
    const unsub = R.subscribe(() => force((n) => n + 1))
    return () => { unsub(); R.coolDown() }
  }, [])
  const fix = R.getLastFix()
  const err = R.getRecorderError()
  return (
    <div className="stack">
      <p className="muted">
        GPS: {fix ? <b>±{Math.round(fix.acc)} m</b> : err || 'finding you…'}
        {fix && fix.acc > 25 ? ' (wait for under ±25 m for a clean track)' : ''}
      </p>
      <button className="primary" onClick={() => { unlockAudio(); R.start(); onStart() }}>● Start recording</button>
      <p className="muted small">
        Your track stays on this phone. It isn't uploaded or shared with anyone.{' '}
        {R.NATIVE
          ? <>You can lock the screen: recording keeps going (iPhone shows a blue location pill). Choose <b>Always</b> when asked for location. GPS still uses battery, so bring a battery pack. For an all-day</>
          : <>iPhone web apps only get GPS while the app is open with the screen on, so the screen stays awake while recording, which uses battery: bring a battery pack. (The iPhone app version records with the screen locked.) For an all-day</>}
        track, also record on your Garmin watch and import the file afterwards (better altitude and heart rate).
      </p>
    </div>
  )
}
