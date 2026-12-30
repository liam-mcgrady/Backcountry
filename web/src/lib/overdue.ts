// The automatic overdue email. A small script in the user's own Google account (overdue-alert/)
// holds the check-in time and emails the contacts, so it works with this phone off or out of signal.
//
// What matters most here is never claiming more than we know: the alert counts as set only after the
// script says so, and as cancelled only after the script says so.

import { aWho, sportOf } from './sport'
import { overdueDate, planMessage, type TripPlan } from './trip'

const URL_KEY = 'backcountry.overdue.url'
const KEY = 'backcountry.overdue.v1'
const TIMEOUT = 25_000

export type Alert = {
  id: string
  /** Rises with every change, so a slow old request can't undo a newer one. */
  rev: number
  want: 'on' | 'off'
  due: number
  dueText: string
  name: string
  to: string[]
  subject: string
  body: string
  /** The script confirmed the newest change. */
  done: boolean
  /** The due time the script last confirmed, which is when the email goes out until something newer is confirmed. */
  setFor: string | null
  setDue: number | null
  error?: string
}
type Reply = { ok: boolean; timer?: boolean; error?: string }

export const overdueUrl = () => localStorage.getItem(URL_KEY) ?? ''
export const validUrl = (u: string) => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/.test(u.trim())
export function setOverdueUrl(u: string) {
  if (u) localStorage.setItem(URL_KEY, u.trim())
  else localStorage.removeItem(URL_KEY)
  emit()
}

let cached: Alert[] | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
export const subscribeAlerts = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function getAlerts(): Alert[] {
  if (!cached) try { cached = JSON.parse(localStorage.getItem(KEY) || '[]') as Alert[] } catch { cached = [] }
  return cached
}
function put(next: Alert[]) {
  cached = next
  // A full phone mustn’t stop the request itself, above all a cancel. It stays in memory while the app is open.
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage full */ }
  emit()
}

const isEmail = (s: string) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(s)
export const badEmails = (t: TripPlan) => t.contacts.map((c) => c.email?.trim() ?? '').filter((e) => e && !isEmail(e))
export const emailsOf = (t: TripPlan) => [...new Set(t.contacts.map((c) => c.email?.trim() ?? '').filter(isEmail))]

export const dueWords = (due: number) =>
  new Date(due).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

export function alertBody(t: TripPlan, dueText: string) {
  const who = t.name || 'Your friend', sport = sportOf(t)
  return [
    `${who} hasn't checked in. They planned to by ${dueText}.`,
    '',
    'This email was sent automatically. They may be fine and out of signal, so:',
    '1. Call and text them, and anyone with them.',
    `2. If you still can't reach them, call 911. Say ${aWho(sport)} is overdue and read out the plan below.`,
    '3. If you live somewhere else, ask 911 to connect you to the county where they started.',
    '',
    'You\'ll get an email if they check in.',
    '',
    '---- Their plan ----',
    planMessage(t),
  ].join('\n')
}

function build(t: TripPlan, due: number, prev?: Alert): Alert {
  const dueText = dueWords(due)
  return {
    id: t.id, rev: Math.max(Date.now(), (prev?.rev ?? 0) + 1), want: 'on', due, dueText, name: t.name || 'Your friend', to: emailsOf(t),
    subject: `check on ${t.name || 'your friend'} now`, body: alertBody(t, dueText), done: false, setFor: prev?.setFor ?? null, setDue: prev?.setDue ?? null,
  }
}

/** Set, or change, the alert for a trip. */
export function setAlert(t: TripPlan, due = overdueDate(t).getTime()) {
  const all = getAlerts()
  put([...all.filter((a) => a.id !== t.id), build(t, due, all.find((a) => a.id === t.id))])
  return syncAlerts()
}
/** Move the email `hours` later than its current time, or than now if that has passed. */
export function delayAlert(t: TripPlan, hours: number) {
  const a = getAlerts().find((x) => x.id === t.id)
  return setAlert(t, Math.max(a?.due ?? 0, Date.now()) + hours * 3_600_000)
}
export function cancelAlert(id: string) {
  put(getAlerts().map((a) => (a.id === id ? { ...a, rev: Math.max(Date.now(), a.rev + 1), want: 'off', done: false, error: undefined } : a)))
  return syncAlerts()
}

async function post(body: object): Promise<Reply> {
  let r: Response
  try {
    // text/plain keeps this a simple request: Apps Script can't answer a CORS preflight.
    r = await fetch(overdueUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) })
  } catch { throw new Error('Couldn’t reach it. Check your signal.') }
  let j: Reply
  try { j = JSON.parse(await r.text()) as Reply } catch { throw new Error('Google didn’t let the app in. Deploy it again with “Who has access” set to “Anyone”.') }
  if (!j.ok) throw new Error(j.error || 'It didn’t work.')
  if (!j.timer) throw new Error('Its timer isn’t running, so no email would go out. Run “setup” in the script again.')
  return j
}
export const pingOverdue = () => post({ action: 'ping' })
export const testOverdue = (t: TripPlan) => post({
  action: 'test', to: emailsOf(t), name: t.name || 'Backcountry', subject: `Test: ${t.name || 'your friend'}'s overdue alert`,
  body: `This is a test, and nothing is wrong.\n\n${t.name || 'Your friend'} listed you as a contact for trips. If they don't check in on time, you'll get an email from this address with their plan and what to do.\n\nPlease reply so they know it reached you. If this was in your spam folder, mark it as not spam.`,
})

let running: Promise<void> | null = null
/** Tell the script about anything it hasn't confirmed yet. Safe to call often. */
export function syncAlerts(): Promise<void> {
  return (running ??= run().finally(() => { running = null; }))
}
async function run() {
  const tried = new Set<string>()
  for (;;) {
    // Look again each time: something may have changed while the last request was out.
    const a = getAlerts().find((x) => !x.done && !tried.has(`${x.id}:${x.rev}`))
    if (!a || !overdueUrl()) return
    tried.add(`${a.id}:${a.rev}`)
    let error: string | undefined
    try {
      await post(a.want === 'on'
        ? { action: 'set', id: a.id, rev: a.rev, due: a.due, dueText: a.dueText, name: a.name, to: a.to, subject: a.subject, body: a.body }
        : { action: 'cancel', id: a.id, rev: a.rev })
    } catch (e) { error = (e as Error).message }
    const now = getAlerts()
    if (error) { put(now.map((x) => (x.id === a.id && x.rev === a.rev ? { ...x, error } : x))); continue }
    if (a.want === 'off') put(now.filter((x) => !(x.id === a.id && x.rev === a.rev)))
    else put(now.map((x) => (x.id !== a.id ? x : { ...x, setFor: a.dueText, setDue: a.due, ...(x.rev === a.rev ? { done: true, error: undefined } : {}) })))
  }
}

/** Keep trying whenever signal might be back. */
export function watchAlerts() {
  const go = () => { if (getAlerts().some((a) => !a.done)) void syncAlerts() }
  go()
  const t = setInterval(go, 60_000)
  const vis = () => { if (document.visibilityState === 'visible') go() }
  window.addEventListener('online', go)
  document.addEventListener('visibilitychange', vis)
  return () => { clearInterval(t); window.removeEventListener('online', go); document.removeEventListener('visibilitychange', vis) }
}

export type AlertWords = { tone: 'ok' | 'busy' | 'bad'; text: string }
/** What we know about the alert, in one line. */
export function alertWords(a: Alert, now = Date.now()): AlertWords {
  const still = a.setFor ? (a.setDue! <= now ? ` Your contacts have probably been emailed.` : ` Your contacts will still be emailed at ${a.setFor}.`) : ''
  if (a.want === 'off') return a.error
    ? { tone: 'bad', text: `Overdue email NOT cancelled yet. ${a.error}${still || ' It may still go out.'} Text them that you’re OK. The app keeps trying while it’s open.` }
    : { tone: 'busy', text: 'Cancelling the overdue email…' }
  if (a.done) return a.due <= now
    ? { tone: 'bad', text: `Overdue since ${a.dueText}. Your contacts should have been emailed. Check in or move the time.` }
    : { tone: 'ok', text: `Overdue email is set for ${a.dueText}.` }
  return a.error
    ? { tone: 'bad', text: `Overdue email NOT ${a.setFor ? 'changed' : 'set'}. ${a.error}${still}${a.setFor ? '' : ' Use the calendar reminder too.'}` }
    : { tone: 'busy', text: a.setFor ? 'Changing the overdue email…' : 'Setting the overdue email…' }
}

