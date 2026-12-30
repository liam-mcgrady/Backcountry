import { useEffect, useState } from 'react'
import { daylight, clockTime } from '../lib/sun'
import { Sheet } from './Sheet'
import {
  downloadFile, isOvernight, lastDay, loadTrips, locationMessage, newTrip, overdueDate, overdueICS, planMessage, safeMessage,
  saveTrips, shareText, smsLink, timeProblems, turnaroundDate, type TripPlan,
} from '../lib/trip'
import { alertWords, badEmails, cancelAlert, emailsOf, getAlerts, overdueUrl, setAlert } from '../lib/overdue'
import { DelayButton, LooseAlerts, OverdueSetup, TripAlert, useAlerts } from './OverdueAlert'
import { SPORTS, SPORT_IDS, sportOf, type SportId } from '../lib/sport'

// One-time setup of the safety features already built into the phone and watch.
// These do the heavy lifting; the app's job is to make sure they're on.
const SETUP = [
  {
    id: 'sos-sat',
    title: 'Try the iPhone satellite SOS demo',
    body: 'Settings → Emergency SOS → Emergency SOS via satellite → Try Demo. Practice at home: aiming the phone at a satellite takes a minute, and you don\'t want to learn it injured. Works with no cell signal, with a clear view of the sky.',
  },
  {
    id: 'findmy',
    title: 'Share your location in Find My with your contacts',
    body: 'Find My → Me → Share My Location, then share with your contacts. With no signal, you can still update your location over satellite (about every 15 minutes) for people you already share with.',
  },
  {
    id: 'medical',
    title: 'Set up Medical ID + emergency contacts',
    body: 'Health app → your profile → Medical ID. Turn on "Show When Locked" so rescuers can see it.',
  },
  {
    id: 'msg-sat',
    title: 'Know Messages via satellite',
    body: 'With no cell or Wi-Fi, Messages offers to connect via satellite (iPhone 14+, iOS 18+). Good for "running late but OK" texts that stop a needless rescue.',
  },
  {
    id: 'garmin-incident',
    title: 'Garmin: emergency contacts + incident detection',
    body: 'Garmin Connect app → Safety & Tracking: add emergency contacts, then turn on incident detection on the Venu X1. Limits: it sends alerts through your phone, so only where the phone has signal; it only runs in some activities; Garmin says not to rely on it as your main way to get help.',
  },
  {
    id: 'beacon',
    title: 'Practice with your beacon',
    body: 'Check batteries (swap below ~50%) and firmware. Practice a single burial until you can find it in under 3 minutes, then multiple burials. Do a beacon check with your partners at every trailhead.',
  },
] as const

const SETUP_KEY = 'backcountry.safetySetup.v1'

const clock = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const dayClock = (d: Date, withDay: boolean) => (withDay ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${clock(d)}` : clock(d))

function until(d: Date, now: number) {
  const ms = d.getTime() - now
  const abs = Math.abs(ms)
  const h = Math.floor(abs / 3.6e6), m = Math.floor((abs % 3.6e6) / 6e4)
  const s = h ? `${h}h ${m}m` : `${m}m`
  return ms >= 0 ? `in ${s}` : `${s} ago`
}

export function useActiveTrip() {
  const [trips, setTrips] = useState<TripPlan[]>(loadTrips)
  const update = (next: TripPlan[]) => {
    setTrips(next)
    saveTrips(next)
  }
  return { trips, update, active: trips.find((t) => t.status === 'active') ?? null }
}

export function TripBanner({ trip, onOpen }: { trip: TripPlan; onOpen: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])
  const turn = turnaroundDate(trip), over = overdueDate(trip)
  const late = now > over.getTime(), pastTurn = now > turn.getTime()
  return (
    <button className={`trip-banner ${late ? 'late' : pastTurn ? 'warn' : ''}`} onClick={onOpen}>
      {late ? `OVERDUE: tell your contacts you're OK` : pastTurn ? `Past turnaround (${until(turn, now)})` : `Turnaround ${until(turn, now)}`}
    </button>
  )
}

/** Shown when an overdue email needs attention and no trip is running to show it. */
export function AlertBanner({ onOpen }: { onOpen: () => void }) {
  const a = useAlerts().find((x) => alertWords(x).tone !== 'busy')
  if (!a) return null
  return <button className="trip-banner late" onClick={onOpen}>{a.want === 'off' ? 'Overdue email NOT cancelled yet' : 'An overdue email is still set'}</button>
}

export function SafetyPanel({ onClose, store }: { onClose: () => void; store: ReturnType<typeof useActiveTrip> }) {
  const { trips, update, active } = store
  const last = trips.at(-1)
  const [draft, setDraft] = useState<TripPlan>(() => active ?? (last && last.status === 'draft' ? last : newTrip(last)))
  const [setup, setSetup] = useState<Record<string, boolean>>(() => JSON.parse(localStorage.getItem(SETUP_KEY) || '{}'))
  const [msg, setMsg] = useState('')
  const [sentPlan, setSentPlan] = useState(false)
  const [sentReminder, setSentReminder] = useState(false)
  const [showSetup, setShowSetup] = useState(false)
  const setupDone = SETUP.filter((s) => setup[s.id]).length

  const save = (t: TripPlan) => {
    setDraft(t)
    update([...trips.filter((x) => x.id !== t.id), t])
  }
  const set = <K extends keyof TripPlan>(k: K, v: TripPlan[K]) => save({ ...draft, [k]: v })
  // Checked items that aren't on the new sport's list would still be sent as "Carrying".
  const setSport = (sport: SportId) => save({ ...draft, sport, gear: draft.gear.filter((g) => SPORTS[sport].gear.includes(g)) })
  const phones = draft.contacts.map((c) => c.phone).filter(Boolean)

  const toggleSetup = (id: string) => {
    const next = { ...setup, [id]: !setup[id] }
    setSetup(next)
    localStorage.setItem(SETUP_KEY, JSON.stringify(next))
  }

  const problems = [
    !draft.sport && 'an activity',
    !draft.name && 'your name',
    !draft.trailhead && 'trailhead',
    !draft.route && 'route',
    !phones.length && 'a contact phone number',
    ...timeProblems(draft),
    overdueUrl() && badEmails(draft).length > 0 && 'a corrected email address',
  ].filter(Boolean) as string[]

  const sendPlan = async () => {
    const r = await shareText(planMessage(draft))
    setSentPlan(r === 'shared' || r === 'copied')
    setMsg(r === 'copied' ? 'Plan copied. Paste it into a text to your contacts.' : r === 'failed' ? 'Couldn’t share or copy the plan, so your contacts don’t have it yet.' : '')
  }
  const sendReminder = async () => {
    const file = new File([overdueICS(draft)], 'overdue-reminder.ics', { type: 'text/calendar' })
    const r = await shareText(`Please add this to your calendar. It reminds you to check on me at ${dayClock(overdueDate(draft), isOvernight(draft))} if I haven't texted.`, file)
    // Without the file there's no alarm on their phone, so it only counts as sent when the file went too.
    const fileLeft = r !== 'shared' && r !== 'cancelled'
    if (fileLeft) downloadFile(file)
    setSentReminder(r === 'shared')
    setMsg(fileLeft ? 'The reminder wasn’t sent. It’s saved on this device as overdue-reminder.ics: send that file to your contacts, or they won’t get the alarm.' : '')
  }
  const sendLocation = () => {
    if (!navigator.geolocation) return setMsg('No GPS available.')
    setMsg('Getting your location…')
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setMsg('')
        location.href = smsLink(phones, locationMessage(p.coords.latitude, p.coords.longitude, p.coords.accuracy))
      },
      () => setMsg('Couldn\'t get a GPS fix. Try in the open, away from cliffs and trees.'),
      { enableHighAccuracy: true, timeout: 20000 },
    )
  }

  if (active) {
    const now = Date.now()
    return (
      <Sheet title="On trip" onClose={onClose}>
        <p><b>{active.route || active.trailhead}</b></p>
        <p>{isOvernight(active) ? 'Heading back' : 'Turnaround'} <b>{dayClock(turnaroundDate(active), isOvernight(active))}</b> ({until(turnaroundDate(active), now)}) · Contacts act at <b>{dayClock(overdueDate(active), isOvernight(active))}</b> ({until(overdueDate(active), now)})</p>
        <TripAlert trip={active} />
        <LooseAlerts activeId={active.id} />
        <div className="stack">
          <button className="primary" onClick={() => {
            if (getAlerts().some((a) => a.id === active.id)) void cancelAlert(active.id)
            location.href = smsLink(phones, safeMessage(active))
            update([...trips.filter((x) => x.id !== active.id), { ...active, status: 'done', endedAt: new Date().toISOString() }])
            setDraft(newTrip(active))
          }}>
            I'm out safe: text my contacts
          </button>
          <button onClick={sendLocation}>Text my location to contacts</button>
          <a className="btn" href={smsLink(phones, `Running late but OK. New ETA: `)}>Running late but OK…</a>
          <DelayButton trip={active} />
          <a className="btn danger" href="tel:911">Call 911</a>
        </div>
        {msg && <p>{msg}</p>}
        <p className="muted">No signal? Messages offers satellite texting automatically when there's no cell or Wi-Fi. For an emergency, use Emergency SOS (hold side button + volume) and it will connect via satellite.</p>
        <button className="link" onClick={() => save({ ...active, status: 'draft' })}>Edit plan</button>
      </Sheet>
    )
  }

  return (
    <Sheet title="Trip plan & check-in" onClose={onClose}>
      <LooseAlerts />
      <button className="setup-toggle" onClick={() => setShowSetup(!showSetup)}>
        Phone & watch safety setup: {setupDone}/{SETUP.length} done {showSetup ? '▾' : '▸'}
      </button>
      {showSetup && (
        <div className="setup">
          {SETUP.map((s) => (
            <label key={s.id} className="setup-item">
              <input type="checkbox" checked={!!setup[s.id]} onChange={() => toggleSetup(s.id)} />
              <span><b>{s.title}</b><br /><span className="muted">{s.body}</span></span>
            </label>
          ))}
        </div>
      )}

      <h3>The plan</h3>
      <div className="seg sports" role="group" aria-label="Activity">
        {SPORT_IDS.map((id) => (
          <button key={id} className={draft.sport === id ? 'on' : ''} aria-pressed={draft.sport === id} onClick={() => setSport(id)}>{SPORTS[id].label}</button>
        ))}
      </div>
      <input placeholder="Your name" value={draft.name} onChange={(e) => set('name', e.target.value)} />
      <div className="grid2">
        <label className="field">Start day<input type="date" value={draft.date} onChange={(e) => set('date', e.target.value)} /></label>
        <label className="field">Start<input type="time" value={draft.start} onChange={(e) => set('start', e.target.value)} /></label>
        <label className="field">Back on<input type="date" min={draft.date} value={lastDay(draft)} onChange={(e) => set('returnDate', e.target.value || undefined)} /></label>
        <label className="field">{isOvernight(draft) ? 'Head back' : 'Turnaround'}<input type="time" value={draft.turnaround} onChange={(e) => set('turnaround', e.target.value)} /></label>
      </div>
      {(() => {
        // Central Wasatch; close enough for every zone in the app.
        const dl = daylight(40.6, -111.65, new Date(`${lastDay(draft)}T12:00:00`))
        const [th, tm] = draft.turnaround.split(':').map(Number)
        const turnMin = th * 60 + tm
        const duskMin = dl.dusk ? dl.dusk.getHours() * 60 + dl.dusk.getMinutes() : null
        return (
          <p className={`muted small ${duskMin != null && turnMin > duskMin - 120 ? 'warn-text' : ''}`}>
            Sunrise {clockTime(dl.sunrise)} · sunset {clockTime(dl.sunset)} · last light {clockTime(dl.dusk)}.
            {duskMin != null && turnMin > duskMin - 120 ? ' Your turnaround leaves under 2 hours of light for the way out: bring a headlamp or turn around earlier.' : ''}
          </p>
        )
      })()}
      <label className="field">If no word from me by, contacts act at
        <input type="time" value={draft.overdue} onChange={(e) => set('overdue', e.target.value)} />
      </label>
      <input placeholder={`Where you start (e.g. ${sportOf(draft).start})`} value={draft.trailhead} onChange={(e) => set('trailhead', e.target.value)} />
      <textarea placeholder="Route / objective and plan B" value={draft.route} onChange={(e) => set('route', e.target.value)} />
      <input placeholder="Partners (names + phones)" value={draft.party} onChange={(e) => set('party', e.target.value)} />
      <input placeholder="Car: make, color, plate" value={draft.vehicle} onChange={(e) => set('vehicle', e.target.value)} />
      <textarea placeholder="Notes: medical info, experience level, anything rescuers should know" value={draft.notes} onChange={(e) => set('notes', e.target.value)} />

      <h3>Gear check</h3>
      {!draft.sport && <p className="muted">Pick an activity above to see its list.</p>}
      {draft.sport && sportOf(draft).gear.map((g) => (
        <label key={g}>
          <input type="checkbox" checked={draft.gear.includes(g)}
            onChange={(e) => set('gear', e.target.checked ? [...draft.gear, g] : draft.gear.filter((x) => x !== g))} />
          {g}
        </label>
      ))}

      <h3>Contacts</h3>
      {draft.contacts.map((c, i) => (
        <div key={i} className="row od-contact">
          <input placeholder="Name" value={c.name}
            onChange={(e) => set('contacts', draft.contacts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <input placeholder="Phone" type="tel" value={c.phone}
            onChange={(e) => set('contacts', draft.contacts.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} />
          <input className="od-email" placeholder="Email (for the automatic alert)" type="email" autoCapitalize="off" value={c.email ?? ''}
            onChange={(e) => set('contacts', draft.contacts.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} />
        </div>
      ))}
      <button className="link" onClick={() => set('contacts', [...draft.contacts, { name: '', phone: '' }])}>+ Add contact</button>
      <OverdueSetup trip={draft} />

      <h3>Send & start</h3>
      {problems.length > 0 && <p className="muted">Still needed: {problems.join(', ')}.</p>}
      <div className="stack">
        <button disabled={problems.length > 0} onClick={sendPlan}>{sentPlan ? '✓ ' : '1. '}Send plan to contacts</button>
        <button disabled={problems.length > 0} onClick={sendReminder}>{sentReminder ? '✓ ' : '2. '}Send overdue reminder (calendar)</button>
        <button className="primary" disabled={problems.length > 0}
          onClick={() => {
            setMsg('')
            save({ ...draft, status: 'active', startedAt: new Date().toISOString() })
            if (overdueUrl() && emailsOf(draft).length) void setAlert(draft)
            else if (getAlerts().some((a) => a.id === draft.id)) void cancelAlert(draft.id)
          }}>
          3. Start trip
        </button>
      </div>
      {msg && <p>{msg}</p>}
      <p className="muted">
        Step 2 puts an alarm on your contact's phone at your overdue time, so the alert happens even if you're out of
        signal or your phone dies. Do it even if the automatic email is on, as a backup. The app can't send texts for you on its own.
      </p>
    </Sheet>
  )
}
