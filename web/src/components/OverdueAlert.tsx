import { useState, useSyncExternalStore } from 'react'
import {
  alertWords, badEmails, cancelAlert, delayAlert, emailsOf, getAlerts, overdueUrl, pingOverdue, setOverdueUrl, subscribeAlerts, syncAlerts, testOverdue, validUrl,
  type Alert,
} from '../lib/overdue'
import type { TripPlan } from '../lib/trip'

const GUIDE = 'https://github.com/liam-mcgrady/Backcountry/blob/main/overdue-alert/README.md'
export const useAlerts = () => useSyncExternalStore(subscribeAlerts, getAlerts)
export const useOverdueUrl = () => useSyncExternalStore(subscribeAlerts, overdueUrl)

export function AlertStatus({ alert }: { alert: Alert }) {
  const w = alertWords(alert)
  return (
    <div className={`od-status ${w.tone}`} role="status">
      {w.text}
      {alert.error && <button onClick={() => void syncAlerts()}>Try again now</button>}
    </div>
  )
}

/** Alerts left over from trips that aren't running: still being cancelled, or never cancelled. */
export function LooseAlerts({ activeId }: { activeId?: string }) {
  return <>{useAlerts().filter((a) => a.id !== activeId).map((a) => (
    <div key={a.id}>
      <AlertStatus alert={a} />
      {a.want === 'on' && <button className="link" onClick={() => void cancelAlert(a.id)}>Cancel this overdue email</button>}
    </div>
  ))}</>
}

/** On a trip: whether the email is set. */
export function TripAlert({ trip }: { trip: TripPlan }) {
  const a = useAlerts().find((x) => x.id === trip.id)
  return a ? <AlertStatus alert={a} /> : null
}
export function DelayButton({ trip }: { trip: TripPlan }) {
  const a = useAlerts().find((x) => x.id === trip.id)
  return a?.want === 'on' ? <button onClick={() => void delayAlert(trip, 1)}>Move the overdue email 1 hour later</button> : null
}

/** On the plan: connect the script, then say who will be emailed. */
export function OverdueSetup({ trip }: { trip: TripPlan }) {
  const url = useOverdueUrl()
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const to = emailsOf(trip), bad = badEmails(trip)
  const doing = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg('')
    try { await f(); setMsg(ok) } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  if (!url) return (
    <details className="od">
      <summary>Email my contacts automatically if I’m overdue</summary>
      <p className="muted small">Works even if your phone is dead or out of signal. It’s free and runs in your own Google account. Setup takes about 10 minutes, once, on a computer.</p>
      <p><a href={GUIDE} target="_blank" rel="noreferrer">Open the setup steps</a></p>
      <input placeholder="Paste the web app address" value={text} autoCapitalize="off" autoCorrect="off" onChange={(e) => setText(e.target.value)} aria-label="Web app address" />
      <div className="stack"><button disabled={busy || !validUrl(text)} onClick={() => void doing(async () => {
        setOverdueUrl(text)
        try { await pingOverdue() } catch (e) { setOverdueUrl(''); throw e }
      }, '')}>{busy ? 'Checking…' : 'Connect'}</button></div>
      {text && !validUrl(text) && <p className="muted small">The address starts with https://script.google.com/macros/s/ and ends with /exec.</p>}
      {msg && <p className="warn-text">{msg}</p>}
    </details>
  )
  return (
    <div className="od">
      <b>Automatic overdue email is connected</b>
      {bad.length > 0 && <p className="warn-text">Check this email address: {bad.join(', ')}</p>}
      <p className="muted small">{to.length
        ? `If you haven’t checked in, it emails ${to.join(', ')} at your overdue time, then again 1 and 3 hours later. You get a reminder 30 minutes before. It can run a few minutes late.`
        : 'Add an email address to a contact above to use it.'}</p>
      {to.length > 0 && <div className="stack"><button disabled={busy} onClick={() => void doing(() => testOverdue(trip), 'Test sent. Ask them to reply so you know it arrived.')}>{busy ? 'Sending…' : 'Send my contacts a test email'}</button></div>}
      {msg && <p>{msg}</p>}
      <button className="link" onClick={() => {
        if (getAlerts().length) setMsg('An overdue email is still set. Cancel it first.')
        else setOverdueUrl('')
      }}>Disconnect</button>
    </div>
  )
}
