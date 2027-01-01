import { useEffect, useMemo, useState } from 'react'
import { dayWindow, findHazards, pointWeather, type LatLng, type PointWeather } from '../lib/hazards'
import { SPORTS, SPORT_IDS, type SportId } from '../lib/sport'
import { loadTrips } from '../lib/trip'

const KEY = 'backcountry.hazardSport'
const savedSport = (): SportId => {
  const s = localStorage.getItem(KEY) ?? loadTrips().at(-1)?.sport
  return s && s in SPORTS ? (s as SportId) : 'ski'
}

/** Weather hazards at one spot, or at several along a route, for an activity and a day. */
export function HazardCard({ points, route, refresh }: {
  points: LatLng[]; route?: boolean
  /** Checks again whenever this changes, even for the same spots. */
  refresh?: string
}) {
  const [sport, setSport] = useState(savedSport)
  const [day, setDay] = useState(0)
  const [got, setGot] = useState<{ key: string; wx: (PointWeather | null)[]; at: number } | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const key = points.map((p) => `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`).join(';')

  useEffect(() => {
    let on = true
    Promise.all(points.map(pointWeather)).then((wx) => { if (on) setGot({ key, wx, at: Date.now() }) }).catch(() => {})
    return () => { on = false }
  }, [key, refresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const wx = got?.key === key ? got.wx : null
  const tz = wx?.find((w) => w)?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const rep = useMemo(() => (wx && got ? findHazards(wx, sport, ...dayWindow(day, sport, tz, new Date(got.at))) : null), [wx, got, sport, day, tz])
  const oldest = wx ? Math.min(...wx.filter((w) => w != null).map((w) => Date.parse(w.fetched))) : Infinity
  const ageH = got && Number.isFinite(oldest) ? Math.round((got.at - oldest) / 3.6e6) : 0
  const dayName = (d: number) => (d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : !got ? `In ${d} days` : new Date((got?.at ?? 0) + d * 86_400_000).toLocaleDateString('en-US', { weekday: 'long', timeZone: tz }))

  return (
    <div className="hz">
      <h3>Weather hazards{route ? ' on this route' : ''}</h3>
      <div className="hz-pick">
        <select value={sport} aria-label="Activity" onChange={(e) => { const s = e.target.value as SportId; setSport(s); localStorage.setItem(KEY, s) }}>
          {SPORT_IDS.map((s) => <option key={s} value={s}>{SPORTS[s].label}</option>)}
        </select>
        <select value={day} aria-label="Day" onChange={(e) => { setDay(+e.target.value); setOpen(null) }}>
          {[0, 1, 2, 3].map((d) => <option key={d} value={d}>{dayName(d)}</option>)}
        </select>
      </div>
      {!rep && <p className="muted small">Checking the forecast…</p>}
      {rep?.hazards.map((h, i) => (
        <div key={`${h.kind}${h.title}${h.when}`} className={`hz-item ${h.level}`}>
          <b>{h.title}</b>
          {h.when && <div className="hz-when">{h.when}</div>}
          {h.text && <div>{h.text}</div>}
          {h.more && <button className="link" onClick={() => setOpen(open === i ? null : i)}>{open === i ? 'Hide the full alert' : 'Read the full alert'}</button>}
          {open === i && h.more && <p className="pre">{h.more}</p>}
        </div>
      ))}
      {rep && !rep.hazards.length && !rep.unchecked.length && (
        <p className="hz-item none">No official alerts, and no lightning, high wind, dangerous heat or extreme cold in the forecast.</p>
      )}
      {rep && rep.unchecked.length > 0 && <p className="hz-item unknown"><b>Not checked:</b> {rep.unchecked.join(', ')}. Don’t assume it’s clear.</p>}
      {ageH >= 1 && <p className="hz-item unknown">Saved {ageH} h ago. Alerts and the forecast may have changed.</p>}
      {rep && <p className="muted small">From the National Weather Service. {route ? `Checked at ${points.length} spot${points.length === 1 ? '' : 's'} along the route. ` : ''}Ridges are often colder and windier than the forecast, and storms can build with no warning.</p>}
    </div>
  )
}
