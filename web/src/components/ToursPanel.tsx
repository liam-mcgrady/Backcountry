import { useEffect, useRef, useState } from 'react'
import { Sheet } from './Sheet'
import { Profile } from './Profile'
import { importTrackFile } from '../lib/importTrack'
import { dbAll, dbDelete, dbPut, saveFailedText } from '../lib/db'
import { analyseTour, dur, ft, mi, trackedS, type Tour } from '../lib/tour'
import { ASPECTS } from '../lib/terrain'
import { EXPOSURE_LINE_COLORS } from '../lib/tourLayer'
import type { FieldNote } from '../lib/notes'
import { RecordStart } from './RecordCard'
import { getRecording } from '../lib/recorder'
import { tourSamples } from './FlyThrough'
import { linkedTours } from '../lib/share'
import { StravaCard } from './StravaCard'
import type { RouteSample } from '../lib/route'

const fmtDate = (t: number) => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const fmtTime = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

export function ToursPanel({ onClose, onShow, onShowAll, alpha, notes, openId, onRecordStart, onFly }: {
  onShowAll: () => void
  onClose: () => void
  onFly: (samples: RouteSample[], name: string, opts?: { times?: number[]; startAt?: Date | null; tourId?: string }) => void
  openId?: string | null
  onRecordStart: () => void
  onShow: (t: Tour | null) => void
  alpha: number
  notes: FieldNote[]
}) {
  const [tours, setTours] = useState<Tour[]>([])
  const [sel, setSel] = useState<Tour | null>(null)
  const [busy, setBusy] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const [recording, setRecording] = useState(false)
  // Counts taps: a slow analysis must not take over the screen after another tour was tapped or the panel closed.
  const openN = useRef(0)
  useEffect(() => () => { openN.current++ }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    dbAll<Tour>('tours').then((t) => {
      setTours(t.sort((a, b) => b.points[0].t - a.points[0].t))
      const o = openId && t.find((x) => x.id === openId)
      if (o) void open(o)
    }).catch(() => setBusy('Your tours didn’t load. Close the app and open it again.'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (t: Tour) => {
    const n = ++openN.current
    // Re-analyse if the runout setting changed since it was saved, or avalanche data was missing then.
    if (!t.analysis || t.analysis.alpha !== alpha || t.analysis.unknownS) {
      setBusy('Analysing…')
      try {
        t = { ...t, analysis: await analyseTour(t.points, alpha) }
      } catch (e) { if (n === openN.current) setBusy(`Couldn’t analyse ${t.name}: ${(e as Error).message}`); return }
      await dbPut('tours', t).catch(() => {}) // worked out again next time
      setTours((all) => all.map((x) => (x.id === t.id ? t : x)))
      if (n !== openN.current) return
    }
    setBusy('') // also when an earlier tap is still being analysed
    setSel(t)
    onShow(t)
  }

  const importFiles = async (files: File[]) => {
    const failed: string[] = []
    for (const f of files) {
      try {
        const tour = await importTrackFile(f, alpha, setBusy)
        setTours((all) => [tour, ...all].sort((a, b) => b.points[0].t - a.points[0].t))
        setSel(tour)
        onShow(tour)
      } catch (e) {
        failed.push(`Couldn't import ${f.name}: ${(e as Error).message}`)
      }
    }
    setBusy(failed.join('. '))
  }

  if (sel?.analysis) {
    const a = sel.analysis
    const tourNotes = notes.filter((n) => n.createdAt >= a.startT && n.createdAt <= a.endT)
    const unknownS = a.unknownS ?? 0
    const tracked = trackedS(sel.points)
    const clearS = Math.max(0, tracked - a.avalancheS - a.exposedS - unknownS)
    const stoppedS = Math.max(0, a.durationS - tracked)
    const maxAsp = Math.max(1, ...Object.values(a.descentAspects))
    return (
      <Sheet title={sel.name} onClose={() => { setSel(null); onShow(null); onClose() }}>
        <button className="link" onClick={() => { setSel(null); onShow(null) }}>← All tours</button>
        {busy && <p className="small" role="alert">{busy}</p>}
        <p className="muted">{fmtDate(a.startT)} · {fmtTime(a.startT)}–{fmtTime(a.endT)}{sel.sport ? ` · ${sel.sport}` : ''}</p>
        <div className="stack">
          <button className="primary" onClick={() => onFly(tourSamples(sel.points, a.exposure), sel.name, {
            times: sel.points.map((p) => (p.t - sel.points[0].t) / 1000), startAt: new Date(sel.points[0].t), tourId: sel.id,
          })}>▶ 3D recap: notes, photos &amp; videos</button>
        </div>
        <div className="stats">
          <div><b>{ft(a.ascentM).toLocaleString()}′</b><span>climbed</span></div>
          <div><b>{mi(a.distanceM).toFixed(1)} mi</b><span>distance</span></div>
          <div><b>{dur(a.durationS)}</b><span>total ({dur(a.movingS)} moving)</span></div>
          <div><b>{a.maxEleM != null ? ft(a.maxEleM).toLocaleString() + '′' : '–'}</b><span>high point</span></div>
          <div><b>{a.avgHr ? Math.round(a.avgHr) : '–'}</b><span>avg HR (max {a.maxHr ?? '–'})</span></div>
          <div><b>{a.segments.filter((s) => s.kind === 'descent').length}</b><span>runs</span></div>
        </div>

        <Profile tour={sel} />

        <h3>Avalanche exposure</h3>
        <div className="expbar">
          <div style={{ flex: a.avalancheS, background: EXPOSURE_LINE_COLORS[2] }} />
          <div style={{ flex: a.exposedS, background: EXPOSURE_LINE_COLORS[1] }} />
          <div style={{ flex: unknownS, background: EXPOSURE_LINE_COLORS[3] }} />
          <div style={{ flex: clearS, background: EXPOSURE_LINE_COLORS[0] }} />
        </div>
        <p>
          <b style={{ color: EXPOSURE_LINE_COLORS[2] }}>{dur(a.avalancheS)}</b> in avalanche terrain ·{' '}
          <b style={{ color: EXPOSURE_LINE_COLORS[1] }}>{dur(a.exposedS)}</b> below it ·{' '}
          <b style={{ color: EXPOSURE_LINE_COLORS[0] }}>{dur(clearS)}</b> clear
          {unknownS > 0 && <> · <b style={{ color: EXPOSURE_LINE_COLORS[3] }}>{dur(unknownS)}</b> not checked (avalanche data didn’t load)</>}
          {stoppedS >= 60 && <> · {dur(stoppedS)} with no GPS points (paused or stopped), not counted</>}
        </p>
        <p className="muted">
          Steepest slope under your skin track: {a.maxSlopeClimb != null ? `${a.maxSlopeClimb.toFixed(0)}°` : '–'}. Steepest on the way down:{' '}
          {a.maxSlopeDescent != null ? `${a.maxSlopeDescent.toFixed(0)}°` : '–'}. Computed with the {a.alpha}° runout setting from about 46 ft terrain data,
          so treat these as approximate.
        </p>

        {Object.keys(a.descentAspects).length > 0 && (
          <>
            <h3>Aspects you skied (20°+)</h3>
            <div className="aspects">
              {ASPECTS.map((k) => (
                <div key={k}>
                  <div className="bar"><i style={{ height: `${(100 * (a.descentAspects[k] ?? 0)) / maxAsp}%` }} /></div>
                  {k}
                </div>
              ))}
            </div>
          </>
        )}

        <h3>Your pace (Munter method)</h3>
        <p>
          Uphill: <b>{a.climbMunterRate?.toFixed(1) ?? '–'}</b> units/hr (planning standard: 4) · Downhill:{' '}
          <b>{a.descentMunterRate?.toFixed(1) ?? '–'}</b> units/hr (standard: 10)
        </p>
        <p className="muted">1 unit = 1 km of distance or 100 m of climbing. Your own numbers make future time estimates more accurate.</p>

        <h3>Climbs & runs</h3>
        <table className="segs">
          <thead><tr><th></th><th>Start</th><th>Vert</th><th>Time</th><th>HR</th><th>Exposure</th></tr></thead>
          <tbody>
            {a.segments.map((s, i) => (
              <tr key={i}>
                <td>{s.kind === 'climb' ? '↑' : '↓'}</td>
                <td>{fmtTime(s.startT)}</td>
                <td>{ft(s.verticalM).toLocaleString()}′</td>
                <td>{dur(s.durationS)}</td>
                <td>{s.avgHr ? Math.round(s.avgHr) : '–'}</td>
                <td>
                  {s.avalancheS > 0 && <span className="pill red">{dur(s.avalancheS)}</span>}
                  {s.exposedS > 0 && <span className="pill orange">{dur(s.exposedS)}</span>}
                  {!!s.unknownS && <span className="pill gray" title="Avalanche data didn’t load">{dur(s.unknownS)} ?</span>}
                  {!s.avalancheS && !s.exposedS && !s.unknownS && <span className="muted">clear</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {tourNotes.length > 0 && (
          <>
            <h3>Field notes from this tour</h3>
            {tourNotes.map((n) => <p key={n.id}>• {fmtTime(n.createdAt)}: {n.title || n.text.slice(0, 60)}</p>)}
          </>
        )}

        <button className="danger link" onClick={async () => {
          if (!confirm(`Delete "${sel.name}"?`)) return
          await dbDelete('tours', sel.id)
          setTours((all) => all.filter((x) => x.id !== sel.id))
          setSel(null)
          onShow(null)
        }}>Delete tour</button>
      </Sheet>
    )
  }

  return (
    <Sheet title="Tours" onClose={onClose}>
      {(
        <div className="stack"><button className="primary" onClick={onShowAll}>See all tours &amp; planned routes on the map</button></div>
      )}
      <input ref={fileRef} type="file" accept=".fit,.gpx,.zip,application/octet-stream,application/gpx+xml,application/zip" multiple hidden
        onChange={(e) => { if (e.target.files?.length) void importFiles([...e.target.files]); e.target.value = '' }} />
      <h3>Record with this phone</h3>
      {getRecording() ? (
        <p className="muted">A recording is running. Close this panel to see it.</p>
      ) : recording ? (
        <RecordStart onStart={onRecordStart} />
      ) : (
        <div className="stack">
          <button className="primary" onClick={() => setRecording(true)}>● Record a tour (live GPS)</button>
        </div>
      )}
      <StravaCard alpha={alpha} onAdded={(added) => setTours((all) => [...added, ...all.filter((x) => !added.some((a) => a.id === x.id))].sort((a, b) => b.points[0].t - a.points[0].t))} />
      <h3>Import from your watch</h3>
      <div className="stack">
        <button onClick={() => fileRef.current?.click()}>Import a Garmin .FIT / .ZIP or .GPX file</button>
        <button onClick={async () => {
          const link = window.prompt('Paste a tour link (…/Backcountry/#tour=…)')
          const lt = link?.includes('#') ? linkedTours(link.slice(link.indexOf('#')).trim())[0] : null
          if (!lt || lt.points.length < 10) { if (link) setBusy('That doesn’t look like a tour link.'); return }
          setBusy(`Analysing ${lt.name}…`)
          const tour: Tour = { id: `link-${lt.points[0].t}`, name: lt.name, source: 'link', sport: 'Backcountry ski', importedAt: new Date().toISOString(), points: lt.points, analysis: await analyseTour(lt.points, alpha) }
          try { await dbPut('tours', tour) } catch { return setBusy(saveFailedText('The tour')) }
          setTours((all) => [tour, ...all.filter((x) => x.id !== tour.id)].sort((a, b) => b.points[0].t - a.points[0].t))
          setSel(tour); onShow(tour); setBusy('')
        }}>Paste a tour link</button>
      </div>
      {busy && <p>{busy}</p>}
      <details className="howto">
        <summary>How to get the file off your Garmin</summary>
        <p><b>Garmin Connect on your phone or computer:</b> open the activity → ⋯ menu → <i>Export Original</i> (a .zip with the .FIT
          inside; import the .zip as is) or <i>Export to GPX</i>.</p>
        <p><b>Strava:</b> open the activity on strava.com → ⋯ → <i>Export GPX</i> (or <i>Export Original</i> for the watch's .FIT).</p>
        <p>Record tours on the watch with the backcountry ski profile. Its barometric altimeter and heart rate make the analysis much better than phone GPS.</p>
      </details>
      {tours.length === 0 && !busy && <p className="muted">No tours yet. Record or import one to see your climbs, runs, pace, and time spent in or under avalanche terrain.</p>}
      {tours.map((t) => (
        <button key={t.id} className="tour-item" onClick={() => open(t)}>
          <b>{t.name}</b>
          <span className="muted">
            {fmtDate(t.points[0].t)}
            {t.analysis ? ` · ${ft(t.analysis.ascentM).toLocaleString()}′ · ${dur(t.analysis.durationS)}` : ''}
          </span>
        </button>
      ))}
    </Sheet>
  )
}
