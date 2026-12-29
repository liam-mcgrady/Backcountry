import { useEffect, useState } from 'react'
import { MessageSquareText, Phone } from 'lucide-react'
import { RESCUE_STEPS, buriedMs, careFor, clockText, rescueSummary, saveRescue, type Rescue } from '../lib/rescue'
import { smsLink } from '../lib/trip'

/** Keep the screen on: nobody should be unlocking a phone with gloves on. */
function useAwake() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null, gone = false
    const take = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const got = await navigator.wakeLock?.request('screen')
        if (gone) void got?.release()
        else lock = got ?? null
      } catch { /* not supported */ }
    }
    void take()
    document.addEventListener('visibilitychange', take)
    return () => { gone = true; document.removeEventListener('visibilitychange', take); void lock?.release().catch(() => {}) }
  }, [])
}

export function RescueGuide({ rescue, onChange, phones, locationText }: {
  rescue: Rescue; onChange: (r: Rescue | null) => void; phones: string[]; locationText: string
}) {
  const [now, setNow] = useState(Date.now)
  const [ending, setEnding] = useState(false)
  useAwake()
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])

  const set = (p: Partial<Rescue>) => { const r = { ...rescue, ...p }; saveRescue(r); setEnding(false); onChange(r) }
  const end = () => { saveRescue(null); onChange(null) }
  const ms = buriedMs(rescue, now), done = rescue.clearedAt != null
  const step = RESCUE_STEPS[rescue.step], care = careFor(ms)
  const call = rescue.practice
    ? <p className="rescue-practice">Practice: you would call 911 here.</p>
    : <a className="sos-call" href="tel:911"><Phone size={22} /> Call 911</a>

  // Each step starts at its first line, even on a small phone that had to scroll.
  useEffect(() => { document.querySelector('.sheet:has(.rescue)')?.scrollTo(0, 0) }, [rescue.step, done])

  return (
    <div className="rescue">
      <div className={`rescue-clock ${done ? 'done' : ''}`}>
        <span>{rescue.practice ? 'Practice · ' : ''}{done ? 'Buried for' : 'Time buried'}</span>
        <b role="timer">{clockText(ms)}</b>
        {!done && (
          <button onClick={() => set({ startedAt: rescue.startedAt - 60_000 })}>It happened earlier: add 1 min</button>
        )}
      </div>

      {done ? (
        <>
          <h3 className="rescue-title">Breathing?</h3>
          <div className="rescue-care bad">
            <b>{care.title}</b>
            <ul>{care.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
          <div className="rescue-care">
            <b>Breathing: protect them</b>
            <ul>
              <li>Keep the airway open. If they aren’t fully awake, roll them on their side, keeping the neck in line.</li>
              <li>Get them off the snow, out of the wind and into dry layers. Check for injuries.</li>
              <li>Watch their breathing until help arrives.</li>
            </ul>
          </div>
          {call}
          {!rescue.practice && (
            <a className="sos-preset warn" href={smsLink(phones, `${rescueSummary(rescue, now)}\n${locationText}`)}>
              <MessageSquareText size={17} /> Text burial times and location
            </a>
          )}
          <p className="small"><b>Someone else still buried?</b> Switch this person’s beacon off or to search, then go back to the search.</p>
          <button onClick={() => set({ clearedAt: null, step: RESCUE_STEPS.findIndex((s) => s.id === 'signal') })}>Search for the next person</button>
        </>
      ) : (
        <>
          <span className="small muted">Step {rescue.step + 1} of {RESCUE_STEPS.length}</span>
          <h3 className="rescue-title">{step.title}</h3>
          <ul className="rescue-lines">{step.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          {step.call911 && call}
          <div className="rescue-nav">
            <button disabled={rescue.step === 0} onClick={() => set({ step: rescue.step - 1 })}>Back</button>
            {step.clearsFace
              ? <button className="primary" onClick={() => set({ clearedAt: Date.now() })}>Face is clear</button>
              : <button className="primary" onClick={() => set({ step: rescue.step + 1 })}>Next</button>}
          </div>
        </>
      )}

      {ending ? (
        <div className="rescue-nav">
          <button onClick={() => setEnding(false)}>Keep going</button>
          <button className="danger" onClick={end}>End and clear the timer</button>
        </div>
      ) : <button className="link" onClick={() => setEnding(true)}>End {rescue.practice ? 'practice' : 'rescue'}</button>}
    </div>
  )
}
