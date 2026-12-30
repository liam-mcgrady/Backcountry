// Trip plans and check-ins, without a server.
//
// The overdue alert lives on your *contact's* phone: we hand them the plan as a text
// plus a calendar event that alarms at your overdue time. That keeps working when you
// have no signal and your phone is dead, which an app on your own phone can't promise.

import { aWho, sportOf, type SportId } from './sport'

export type Contact = { name: string; phone: string; email?: string }

export type TripPlan = {
  id: string
  name: string // your name, as your contacts and SAR should know you
  sport?: SportId // missing on plans saved before sports were added: ski
  date: string // YYYY-MM-DD
  returnDate?: string // YYYY-MM-DD, for overnight trips; missing = same day
  start: string // HH:MM
  turnaround: string // HH:MM, on the last day
  overdue: string // HH:MM on the last day: call for help if no word by this time
  trailhead: string
  route: string // objective / route description
  party: string // other people, one line
  vehicle: string // make, color, plate
  gear: string[] // checked items
  notes: string // medical info, plan B, etc.
  contacts: Contact[]
  status: 'draft' | 'active' | 'done'
  startedAt?: string
  endedAt?: string
}

const KEY = 'backcountry.trips.v1'

export function loadTrips(): TripPlan[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]')
  } catch {
    return []
  }
}

export function saveTrips(trips: TripPlan[]) {
  localStorage.setItem(KEY, JSON.stringify(trips))
}

export function newTrip(prev?: TripPlan): TripPlan {
  const today = new Date()
  const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  return {
    id: crypto.randomUUID(),
    name: prev?.name ?? '',
    sport: prev ? prev.sport ?? 'ski' : undefined,
    date: iso,
    start: '07:00',
    turnaround: '13:00',
    overdue: '17:00',
    trailhead: '',
    route: '',
    party: '',
    vehicle: prev?.vehicle ?? '',
    gear: [],
    notes: prev?.notes ?? '',
    contacts: prev?.contacts ?? [{ name: '', phone: '' }],
    status: 'draft',
  }
}

/** The day you're due back. Never before the start date, even if that was moved later. */
export const lastDay = (t: TripPlan) => (t.returnDate && t.returnDate > t.date ? t.returnDate : t.date)
export const isOvernight = (t: TripPlan) => lastDay(t) !== t.date

export function overdueDate(t: TripPlan) {
  return new Date(`${lastDay(t)}T${t.overdue}:00`)
}
export function turnaroundDate(t: TripPlan) {
  return new Date(`${lastDay(t)}T${t.turnaround}:00`)
}

/** What's wrong with the plan's dates and times, in words for "Still needed". */
export function timeProblems(t: TripPlan, now = Date.now()): string[] {
  const missing = [!t.date && 'a start day', !t.start && 'a start time', !t.turnaround && 'a turnaround time', !t.overdue && 'an overdue time'].filter(Boolean) as string[]
  if (missing.length) return missing
  if (t.overdue <= t.turnaround) return ['an overdue time later than turnaround']
  // A plan left from an earlier day would set off no alarm on the contact's phone.
  return overdueDate(t).getTime() <= now ? ['a day and overdue time that haven’t passed yet'] : []
}

const fmtTime = (hhmm: string) =>
  new Date(`2000-01-01T${hhmm}:00`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const fmtDay = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })

/** Plain-text plan to send to contacts. */
export function planMessage(t: TripPlan) {
  const sport = sportOf(t), over = isOvernight(t)
  const back = over ? ` on ${fmtDay(lastDay(t))}` : ''
  const carrying = t.gear.filter((g) => !g.startsWith('Check: ')) // things to do, not things in the pack
  const lines = [
    `BACKCOUNTRY TRIP PLAN: ${t.name || 'me'}`,
    `Activity: ${sport.label}`,
    over
      ? `Out ${fmtDay(t.date)}, ${fmtTime(t.start)}. Heading back ${fmtDay(lastDay(t))}, ${fmtTime(t.turnaround)}.`
      : `${fmtDay(t.date)}. Start ${fmtTime(t.start)}, turnaround ${fmtTime(t.turnaround)}.`,
    t.trailhead ? `Trailhead: ${t.trailhead}` : null,
    t.route ? `Route: ${t.route}` : null,
    t.party ? `With: ${t.party}` : null,
    t.vehicle ? `Car: ${t.vehicle}` : null,
    carrying.length ? `Carrying: ${carrying.map((g) => g.split(' (')[0]).join(', ')}` : null,
    t.notes ? `Notes: ${t.notes}` : null,
    '',
    `If you haven't heard from me by ${fmtTime(t.overdue)}${back}, try calling and texting me first.`,
    `If you still can't reach me, call 911, say ${aWho(sport)} is overdue, and read them this plan. Dispatch sends county search and rescue.`,
    `I may have no cell signal for hours. I'll text when I'm out safe.`,
  ]
  return lines.filter((l) => l !== null).join('\n')
}

export function safeMessage(t: TripPlan) {
  return `Back out safe from ${t.trailhead || 'the backcountry'} (${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}). Thanks for being my contact! You can delete the overdue reminder.`
}

export function locationMessage(lat: number, lng: number, accuracyM: number) {
  const t = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `Location update ${t}: ${lat.toFixed(5)}, ${lng.toFixed(5)} (±${Math.round(accuracyM * 3.28084)} ft)\nhttps://maps.apple.com/?ll=${lat.toFixed(5)},${lng.toFixed(5)}&q=Reported+location`
}

const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/**
 * Calendar event for the contact: starts at the overdue time with an alarm, so their
 * phone reminds them even if mine is offline.
 */
export function overdueICS(t: TripPlan) {
  const start = overdueDate(t)
  const end = new Date(start.getTime() + 30 * 60000)
  const who = t.name || 'your friend'
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Backcountry//Trip Plan//EN',
    'BEGIN:VEVENT',
    `UID:${t.id}@backcountry`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(`CHECK ON ${who.toUpperCase()}: overdue from backcountry?`)}`,
    `DESCRIPTION:${icsEscape(`If ${who} hasn't checked in, call/text them. No answer: call 911 and read them the plan.\n\n${planMessage(t)}`)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`Has ${who} checked in from the backcountry?`)}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}

/**
 * Share text (and optionally a file) via the phone's share sheet, else copy the text.
 * Only "shared" means everything went out: "text-only" and "copied" leave the file behind.
 */
export async function shareText(text: string, file?: File): Promise<'shared' | 'text-only' | 'copied' | 'cancelled' | 'failed'> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  try {
    if (file && nav.canShare?.({ files: [file] })) {
      await nav.share({ text, files: [file] })
      return 'shared'
    }
    if (nav.share) {
      await nav.share({ text })
      return file ? 'text-only' : 'shared'
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'cancelled'
  }
  try {
    await navigator.clipboard.writeText(text)
    return 'copied'
  } catch { return 'failed' }
}

export function smsLink(phones: string[], body: string) {
  // iOS Messages: one recipient is "sms:NUMBER&body=", several use "sms:/open?addresses=A,B&body=".
  const to = phones.map((p) => p.replace(/[^\d+]/g, '')).filter(Boolean)
  const b = encodeURIComponent(body)
  return to.length > 1 ? `sms:/open?addresses=${to.join(',')}&body=${b}` : `sms:${to[0] ?? ''}&body=${b}`
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
