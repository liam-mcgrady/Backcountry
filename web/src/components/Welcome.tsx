import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Mountain, Route as RouteIcon, ShieldPlus, Triangle } from 'lucide-react'

const KEY = 'backcountry.welcome.v1'

const CARDS = [
  {
    icon: Mountain,
    title: 'Read the terrain',
    body: 'Slope angle, aspect and a model of where avalanches start and run out, on USGS topo, satellite or 3D. Tap anywhere for the numbers.',
  },
  {
    icon: RouteIcon,
    title: 'Plan, then fly it',
    body: 'Sketch a line or let Smart route find a skin track that avoids avalanche terrain. Check the slope profile and fly through it in 3D.',
  },
  {
    icon: ShieldPlus,
    title: 'Go out prepared',
    body: 'Weather and snow totals, offline maps, live GPS recording, field notes, a trip plan for your contacts, and lessons before your first tour.',
  },
]

/** First-launch introduction and the safety disclaimer. */
export function Welcome() {
  const [seen, setSeen] = useState(() => {
    // Someone opening a shared route sees the route first; the intro waits for their next visit.
    if (/[?&](route|ask|forecast)=/.test(location.search) || /^#tours?=/.test(location.hash)) return true
    try { return localStorage.getItem(KEY) === '1' } catch { return true }
  })
  const [step, setStep] = useState(0)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { card.current?.focus({ preventScroll: true }) }, [step, seen])
  if (seen) return null
  const done = () => {
    try { localStorage.setItem(KEY, '1') } catch { /* private mode */ }
    setSeen(true)
  }
  const last = step === CARDS.length
  const c = CARDS[step]
  // Keep Tab inside the card: the app behind it can't be used yet.
  const keepIn = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const all = [...card.current!.querySelectorAll('button')], at = document.activeElement
    const first = all[0], end = all[all.length - 1]
    if (e.shiftKey ? at === first || at === card.current : at === end) { e.preventDefault(); (e.shiftKey ? end : first).focus() }
  }
  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-label="Welcome" onKeyDown={keepIn}>
      <div className="welcome-card" ref={card} tabIndex={-1}>
        {!last ? (
          <>
            <div className="welcome-icon"><c.icon size={30} strokeWidth={2.2} /></div>
            <h2>{c.title}</h2>
            <p>{c.body}</p>
          </>
        ) : (
          <>
            <div className="welcome-icon warn"><Triangle size={28} strokeWidth={2.4} /></div>
            <h2>A planning aid, not a guarantee</h2>
            <p>
              The avalanche layers come from a terrain model. It knows nothing about today's snowpack, and it can miss
              small or unusual slide paths. Always read the Utah Avalanche Center forecast, carry a beacon, shovel and probe,
              travel with a partner, and make your own decisions in the field.
            </p>
          </>
        )}
        <div className="welcome-dots">
          {[...CARDS, null].map((_, i) => <i key={i} className={i === step ? 'on' : ''} />)}
        </div>
        <div className="welcome-actions">
          {!last && <button className="link" onClick={() => setStep(CARDS.length)}>Skip</button>}
          <button className="primary" onClick={() => (last ? done() : setStep(step + 1))}>
            {last ? 'I understand' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  )
}
