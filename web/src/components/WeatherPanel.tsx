import { useEffect, useState } from 'react'
import { Sheet } from './Sheet'
import { clockTime, daylight } from '../lib/sun'
import { cachedForecast, fetchPointForecast, type PointForecast } from '../lib/weather'

type Props = {
  onClose: () => void
  getMapCenter: () => { lat: number; lng: number }
  precipOn: boolean
  onTogglePrecip: () => void
}

const inch = (v: number) => (v < 0.05 ? '0' : v < 1 ? v.toFixed(1) : v.toFixed(0))
const ft = (v: number) => `${(Math.round(v / 100) * 100).toLocaleString()}′`
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString()
}

export function WeatherPanel({ onClose, getMapCenter, precipOn, onTogglePrecip }: Props) {
  const [fc, setFc] = useState<PointForecast | null>(() => cachedForecast())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const [openAlert, setOpenAlert] = useState<number | null>(null)

  const load = async (where: 'map' | 'gps') => {
    setBusy(true)
    setErr('')
    try {
      let p = getMapCenter()
      if (where === 'gps') {
        p = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
          // Round to ~1 km before asking the weather service: plenty for a 2.5 km forecast grid,
          // and it doesn't send your exact position anywhere.
          (pos) => res({ lat: Math.round(pos.coords.latitude * 100) / 100, lng: Math.round(pos.coords.longitude * 100) / 100 }),
          () => rej(new Error('Location unavailable. Allow location access or use the map centre.')),
          { enableHighAccuracy: false, timeout: 15_000, maximumAge: 300_000 },
        ))
      }
      setFc(await fetchPointForecast(p.lat, p.lng))
    } catch (e) {
      setErr(navigator.onLine ? (e instanceof Error ? e.message : 'Could not load the forecast.') : 'You are offline. Showing the last forecast you loaded.')
    } finally {
      setBusy(false)
    }
  }

  // Refresh for the current map view when the panel opens (if online).
  useEffect(() => { if (navigator.onLine) load('map') }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const maxSnow = fc ? Math.max(1, ...fc.periods.map((p) => p.snowIn)) : 1
  const stale = fc && Date.now() - Date.parse(fc.fetched) > 3 * 3_600_000

  return (
    <Sheet title="Weather" onClose={onClose}>
      <div className="seg">
        <button onClick={() => load('map')} disabled={busy}>Map centre</button>
        <button onClick={() => load('gps')} disabled={busy}>My location</button>
        <button className={precipOn ? 'on' : ''} onClick={onTogglePrecip}>Radar on map</button>
      </div>
      {busy && <p className="muted">Loading forecast…</p>}
      {err && <p className="err">{err}</p>}
      {!fc && !busy && !err && <p className="muted">Move the map to where you're touring, then tap Map centre.</p>}

      {fc && (
        <>
          <p className="muted">
            {fc.lat.toFixed(3)}, {fc.lng.toFixed(3)} {fc.place}
            {fc.gridElevationFt != null && <> · forecast elevation <b>{ft(fc.gridElevationFt)}</b></>}
            <br />Loaded {ago(fc.fetched)}{stale ? ' (old: refresh when you have signal)' : ''}
          </p>

          {fc.alerts.map((a, i) => (
            <div key={i} className="wx-alert" onClick={() => setOpenAlert(openAlert === i ? null : i)}>
              <b>⚠ {a.event}</b>
              {a.ends && <span> until {new Date(a.ends).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>}
              {openAlert === i && <p className="pre">{a.description}</p>}
            </div>
          ))}

          {(() => {
            const today = daylight(fc.lat, fc.lng)
            const tmr = daylight(fc.lat, fc.lng, new Date(Date.now() + 86400000))
            return (
              <p className="muted">
                ☀ Today: sunrise <b>{clockTime(today.sunrise)}</b>, sunset <b>{clockTime(today.sunset)}</b>, last light {clockTime(today.dusk)}.
                Tomorrow: {clockTime(tmr.sunrise)}–{clockTime(tmr.sunset)}.
              </p>
            )
          })()}
          <h3>Forecast new snow</h3>
          <div className="stats four">
            <div><b>{inch(fc.totals.h24)}″</b><span>next 24 h</span></div>
            <div><b>{inch(fc.totals.h48)}″</b><span>48 h</span></div>
            <div><b>{inch(fc.totals.h72)}″</b><span>72 h</span></div>
            <div><b>{inch(fc.totals.all)}″</b><span>{Math.round(fc.totals.allHours / 24)} days</span></div>
          </div>

          <div className="wx-bars" aria-label="Snow by forecast period">
            {fc.periods.map((p, i) => (
              <div key={i} title={`${p.name}: ${inch(p.snowIn)}″`}>
                <i style={{ height: `${(p.snowIn / maxSnow) * 100}%` }} className={p.isDaytime ? 'day' : 'night'} />
                <span>{p.snowIn >= 0.5 ? inch(p.snowIn) : ''}</span>
              </div>
            ))}
          </div>

          <h3>Periods</h3>
          <div className="wx-periods">
            {fc.periods.map((p, i) => (
              <div key={i} className="wx-period" onClick={() => setOpen(open === i ? null : i)}>
                <div className="wx-top">
                  <b>{p.name}</b>
                  <span className="wx-temp">{p.temperature}°F</span>
                </div>
                <div className="wx-sub">
                  {p.shortForecast}
                  {' · '}{p.windDirection} {p.windSpeed}{p.gustMph != null && p.gustMph >= 20 ? `, gusts ${Math.round(p.gustMph)} mph` : ''}
                  {p.snowIn >= 0.05 && <> · <b>{inch(p.snowIn)}″ snow</b></>}
                  {p.snowLevelFt != null && p.precipIn > 0 && <> · {p.snowLevelFt < 4500 ? 'snow to valley floors' : `snow level ${ft(p.snowLevelFt)}`}</>}
                </div>
                {open === i && <p className="wx-detail">{p.detailedForecast}</p>}
              </div>
            ))}
          </div>

          <p className="muted small">
            NWS point forecast on a ~2.5 km grid: it averages terrain, so ridges are usually colder and windier than
            shown. Expect roughly 3–5 °F colder per 1,000 ft higher than the forecast elevation. Wind over about 15 mph
            moves snow and builds wind slabs on lee slopes. Tap a period for the full text. Source: National Weather Service.
          </p>
        </>
      )}
    </Sheet>
  )
}
