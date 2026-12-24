import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { DEFAULT_SPORTS, SPORT_NAMES, connect, disconnect, setSports, setWorkerUrl, stravaState, syncStrava, workerUrl } from '../lib/strava'
import type { Tour } from '../lib/tour'

/** Strava auto-import: connect, choose activity types, check now. */
export function StravaCard({ alpha, onAdded }: { alpha: number; onAdded: (t: Tour[]) => void }) {
  const [st, setSt] = useState(stravaState())
  const [w, setW] = useState(workerUrl())
  const [draft, setDraft] = useState('')
  const [msg, setMsg] = useState(sessionStorage.getItem('strava-msg') ?? '')
  const [busy, setBusy] = useState(false)

  const run = async (force: boolean) => {
    setBusy(true)
    try {
      const added = await syncStrava(alpha, { force, onProgress: setMsg })
      setMsg(added.length ? `Imported ${added.length} new tour${added.length > 1 ? 's' : ''} from Strava.` : force ? 'No new tours on Strava.' : '')
      if (added.length) onAdded(added)
    } catch (e) { setMsg((e as Error).message) }
    setBusy(false); setSt(stravaState())
  }
  useEffect(() => { sessionStorage.removeItem('strava-msg'); if (stravaState()) void run(false) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const sports = new Set(st?.sports ?? DEFAULT_SPORTS)
  return (
    <div className="fc-card">
      <div className="fc-head"><b>Auto-import from Strava</b>{st && <button className="link small" disabled={busy} onClick={() => run(true)}><RefreshCw size={14} /> Check now</button>}</div>
      {!st ? (
        <>
          <p className="small">Your Garmin syncs every activity to Strava. Connect once and new tours show up here by themselves, ready for a 3D recap.</p>
          {!w ? (
            <div className="stack">
              <input className="text" placeholder="Strava helper address (https://…workers.dev)" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <button disabled={!/^https:\/\/\S+$/.test(draft.trim())} onClick={() => { setWorkerUrl(draft); setW(workerUrl()) }}>Save address</button>
              <p className="muted small">The helper is the small sign-in service you set up once (see strava-worker/README.md).</p>
            </div>
          ) : (
            <button className="primary" onClick={() => connect()}>Connect Strava</button>
          )}
        </>
      ) : (
        <>
          <p className="small muted">
            Connected{st.athlete?.firstname ? ` as ${st.athlete.firstname}` : ''}.{' '}
            {st.lastCheck ? `Last checked ${new Date(st.lastCheck).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}
            {' '}Checks when you open the app or this page.
          </p>
          <div className="sport-chips">
            {Object.entries(SPORT_NAMES).map(([k, v]) => (
              <button key={k} className={`chip ${sports.has(k) ? 'on' : ''}`} onClick={() => {
                const n = new Set(sports); n.has(k) ? n.delete(k) : n.add(k); setSports([...n]); setSt(stravaState())
              }}>{v}</button>
            ))}
          </div>
          <button className="link small" onClick={() => { if (confirm('Disconnect Strava? Imported tours stay.')) { disconnect(); setSt(null) } }}>Disconnect</button>
        </>
      )}
      {msg && <p className="small">{msg}</p>}
    </div>
  )
}
