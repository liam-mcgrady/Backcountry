import { beforeEach, describe, expect, it, vi } from 'vitest'
import code from '../../../overdue-alert/Code.gs?raw'
import type { TripPlan } from './trip'

const M = 60_000, H = 60 * M
const URL_OK = 'https://script.google.com/macros/s/AKfycbx_0123456789abcdefghij/exec'
const T0 = Date.parse('2027-01-02T18:00:00Z')

type Mail = { to: string; subject: string; body: string }
type Script = { handle: (q: object, now: number) => { ok: boolean; timer?: boolean; stale?: boolean }; checkAt: (now: number) => void; doPost: (e: object) => string; setup: () => void }

/** The real script, with stand-ins for Google's services. */
function google() {
  const props = new Map<string, string>(), mail: Mail[] = [], g = { fail: false, triggers: 0 }
  const store = {
    getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => { props.set(k, v) },
    deleteProperty: (k: string) => { props.delete(k) }, getProperties: () => Object.fromEntries(props),
  }
  const trigger = { timeBased: () => trigger, everyMinutes: () => trigger, create: () => { g.triggers++ } }
  const env = {
    PropertiesService: { getScriptProperties: () => store }, LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    MailApp: { sendEmail: (m: Mail) => { if (g.fail) throw new Error('mail down'); mail.push(m) } }, Session: { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => trigger },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: (s: string) => ({ setMimeType: () => s }) },
  }
  const s = new Function(...Object.keys(env), `${code}\nreturn { handle, checkAt, doPost, setup }`)(...Object.values(env)) as Script
  return { ...s, props, mail, g }
}
const set = (o = {}) => ({ action: 'set', id: 'trip-0001', rev: 1, due: T0 + 8 * H, dueText: '7:00 PM', name: 'Sam', to: ['a@example.com', 'b@example.com'], subject: 'check on Sam now', body: 'the plan', ...o })

describe('the overdue script', () => {
  it('reminds you, then emails contacts at the due time and 1 and 3 hours later', () => {
    const s = google(), due = T0 + 8 * H
    expect(s.handle(set(), T0).ok).toBe(true)
    s.checkAt(due - 31 * M); expect(s.mail).toHaveLength(0)
    s.checkAt(due - 29 * M); s.checkAt(due - 24 * M)
    expect(s.mail.map((m) => [m.to, m.subject])).toEqual([['me@example.com', 'Check in by 7:00 PM']])
    for (let t = due; t < due + 12 * H; t += 5 * M) s.checkAt(t)
    expect(s.mail.slice(1).map((m) => m.subject)).toEqual(['OVERDUE: check on Sam now', 'STILL OVERDUE: check on Sam now', 'STILL OVERDUE: check on Sam now'])
    expect(s.mail[1].to).toBe('a@example.com,b@example.com')
  })
  it('sends nothing after a cancel, and forgets the plan', () => {
    const s = google()
    s.handle(set(), T0); s.handle({ action: 'cancel', id: 'trip-0001', rev: 2 }, T0 + H)
    s.checkAt(T0 + 9 * H)
    expect(s.mail).toHaveLength(0); expect([...s.props.values()].join()).not.toContain('the plan')
  })
  it('ignores an old request that arrives after a newer one', () => {
    const s = google()
    s.handle(set(), T0); s.handle({ action: 'cancel', id: 'trip-0001', rev: 5 }, T0 + H); s.handle(set({ rev: 3 }), T0 + 2 * H)
    s.checkAt(T0 + 9 * H); expect(s.mail).toHaveLength(0)
  })
  it('tells contacts when you check in or run late after an alert', () => {
    const s = google()
    s.handle(set(), T0); s.checkAt(T0 + 8 * H)
    s.handle(set({ rev: 2, due: T0 + 10 * H, dueText: '9:00 PM' }), T0 + 8 * H + M)
    expect(s.mail.at(-1)!.subject).toBe('Sam is running late but OK')
    s.checkAt(T0 + 10 * H); expect(s.mail.at(-1)!.subject).toBe('OVERDUE: check on Sam now')
    s.handle({ action: 'cancel', id: 'trip-0001', rev: 3 }, T0 + 11 * H)
    expect(s.mail.at(-1)).toMatchObject({ to: 'a@example.com,b@example.com', subject: 'Sam is out safe' })
  })
  it('tries again when an email fails, and says the timer is not working', () => {
    const s = google()
    s.setup(); expect(s.g.triggers).toBe(1); s.checkAt(T0)
    expect(s.handle({ action: 'ping' }, T0 + 5 * M).timer).toBe(true)
    s.handle(set(), T0); s.g.fail = true
    expect(() => s.checkAt(T0 + 8 * H)).toThrow('mail down')
    expect(s.handle({ action: 'ping' }, T0 + 8 * H).timer).toBe(false)
    s.g.fail = false; s.checkAt(T0 + 8 * H + 5 * M); expect(s.mail.at(-1)!.subject).toBe('OVERDUE: check on Sam now')
  })
  it('sends the reminder, the safe email and the late email later if they fail the first time', () => {
    const due = T0 + 8 * H
    const s = google()
    s.handle(set(), T0); s.g.fail = true
    expect(() => s.checkAt(due - 29 * M)).toThrow(); s.g.fail = false; s.checkAt(due - 24 * M)
    expect(s.mail.map((m) => m.subject)).toEqual(['Check in by 7:00 PM'])
    s.checkAt(due); s.g.fail = true
    expect(s.handle(set({ rev: 2, due: due + 2 * H, dueText: '9:00 PM' }), due + M).ok).toBe(true)
    s.g.fail = false; s.checkAt(due + 5 * M); s.checkAt(due + 10 * M)
    expect(s.mail.slice(2).map((m) => m.subject)).toEqual(['Sam is running late but OK'])
    s.checkAt(due + 2 * H); s.g.fail = true
    const off = { action: 'cancel', id: 'trip-0001', rev: 3 }
    s.handle(off, due + 2 * H + M); s.handle(off, due + 2 * H + 2 * M)
    s.g.fail = false; s.checkAt(due + 2 * H + 5 * M); s.checkAt(due + 6 * H)
    expect(s.mail.slice(4).map((m) => m.subject)).toEqual(['Sam is out safe'])
  })
  it('refuses bad addresses and past times', () => {
    const s = google()
    expect(() => s.handle(set({ to: ['a@example.com,x'] }), T0)).toThrow('Check this email')
    expect(() => s.handle(set({ due: T0 - M }), T0)).toThrow('already passed')
    expect(JSON.parse(s.doPost({ postData: { contents: '{' } }))).toMatchObject({ ok: false })
  })
})

const plan: TripPlan = {
  id: 'trip-0001', name: 'Sam', sport: 'hike' as TripPlan['sport'], date: '2099-01-02', start: '07:00', turnaround: '13:00', overdue: '17:00', trailhead: 'Lot A', route: 'Peak', party: '', vehicle: '', gear: [], notes: '',
  contacts: [{ name: 'A', phone: '1', email: ' a@example.com ' }, { name: 'B', phone: '2' }], status: 'active',
}

describe('the app side', () => {
  let o: typeof import('./overdue')
  let answer: (body: { action: string; due?: number; rev: number }) => unknown
  const asked: { action: string; due?: number; rev: number }[] = []
  beforeEach(async () => {
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) })
    asked.length = 0
    answer = () => ({ ok: true, timer: true })
    vi.stubGlobal('fetch', async (_: string, i: { body: string }) => {
      const b = JSON.parse(i.body); asked.push(b)
      const a = answer(b); if (a instanceof Error) throw a
      return { text: async () => (typeof a === 'string' ? a : JSON.stringify(a)) }
    })
    vi.resetModules(); o = await import('./overdue'); o.setOverdueUrl(URL_OK)
  })
  const words = () => o.alertWords(o.getAlerts()[0]).text

  it('says it is set only once the script confirms', async () => {
    answer = () => new Error('offline')
    await o.setAlert(plan); expect(words()).toContain('NOT set'); expect(words()).toContain('calendar reminder')
    answer = () => ({ ok: true, timer: true })
    await o.syncAlerts(); expect(words()).toMatch(/^Overdue email is set for Friday, Jan 2/)
    expect(asked.at(-1)).toMatchObject({ action: 'set', to: ['a@example.com'] })
  })
  it('does not call it set when the timer is stopped or Google shows a sign-in page', async () => {
    answer = () => ({ ok: true, timer: false }); await o.setAlert(plan); expect(words()).toContain('timer isn’t running')
    answer = () => '<html>Sign in</html>'; await o.syncAlerts(); expect(words()).toContain('Who has access')
  })
  it('warns that contacts will still be emailed until a cancel gets through', async () => {
    await o.setAlert(plan); answer = () => new Error('offline')
    await o.cancelAlert(plan.id); expect(words()).toContain('NOT cancelled yet'); expect(words()).toContain('will still be emailed at Friday')
    answer = () => ({ ok: true, timer: true }); await o.syncAlerts(); expect(o.getAlerts()).toEqual([])
  })
  it('keeps the old time in view when a change fails', async () => {
    await o.setAlert(plan); const was = o.getAlerts()[0].due; answer = () => new Error('offline')
    await o.delayAlert(plan, 1)
    expect(o.getAlerts()[0]).toMatchObject({ due: was + H, setDue: was }); expect(words()).toContain('NOT changed')
  })
  it('sends the cancel when you check in while the first request is still out', async () => {
    let go = () => {}; const gate = new Promise<void>((r) => { go = r })
    const real = globalThis.fetch; let first = true
    vi.stubGlobal('fetch', async (u: string, i: RequestInit) => { if (first) { first = false; await gate } return real(u, i) })
    const a = o.setAlert(plan), b = o.cancelAlert(plan.id); go(); await Promise.all([a, b])
    expect(asked.map((x) => x.action)).toEqual(['set', 'cancel']); expect(asked[1].rev).toBeGreaterThan(asked[0].rev); expect(o.getAlerts()).toEqual([])
  })
  it('writes an email that says what to do', () => {
    const b = o.alertBody(plan, '5 PM')
    expect(b).toContain('hasn\'t checked in'); expect(b).toContain('call 911'); expect(b).toContain('Trailhead: Lot A')
  })
  it('accepts only a deployed web app address', () => {
    expect(o.validUrl(URL_OK)).toBe(true); expect(o.validUrl('https://script.google.com/home/projects/x/edit')).toBe(false); expect(o.validUrl('https://evil.example/exec')).toBe(false)
  })
})
