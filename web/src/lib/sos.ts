// Emergency contacts and inReach-style preset messages, stored on the phone only.
//
// The app can't reach a satellite itself. On iPhone 14 and later, iOS can: calling 911
// with no signal offers Emergency SOS via satellite, and (iOS 18+) Messages via
// satellite can send texts to contacts. So these presets open Messages / the dialer
// with your exact position filled in, and iOS takes it from there.

import { aWho, sportOf } from './sport'
import { loadTrips, type Contact, type TripPlan } from './trip'

const KEY = 'backcountry.sosContacts.v1'

export function loadSosContacts(): Contact[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Contact[] | null
    // Blank rows (someone tapped "Add contacts" and stopped) must not hide the trip plan's contacts.
    if (saved && (!saved.length || saved.some((c) => c.phone.trim()))) return saved
    if (saved) return [...saved.filter((c) => c.name.trim()), ...tripContacts()]
  } catch { /* fall through */ }
  return tripContacts()
}
const tripContacts = () => latestTrip()?.contacts.filter((c) => c.phone.trim()) ?? []
export const saveSosContacts = (c: Contact[]) => localStorage.setItem(KEY, JSON.stringify(c))

export function latestTrip(): TripPlan | undefined {
  const trips = loadTrips()
  return trips.find((t) => t.status === 'active') ?? trips.at(-1) // newest last
}

export type Fix = { lat: number; lng: number; accuracyM: number; elevM: number | null; at: number }

/** Degrees + decimal minutes, the format SAR and radio dispatch often read back. */
export function ddm(v: number, pos: string, neg: string) {
  const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60
  return `${d}° ${m.toFixed(3)}′ ${v >= 0 ? pos : neg}`
}

export const PRESETS = [
  { id: 'ok', label: "I'm OK", tone: 'ok', text: "Checking in: I'm OK." },
  { id: 'late', label: 'Running late, all OK', tone: 'ok', text: "Running late but all OK. No need to worry yet." },
  { id: 'help', label: 'Need help, not an emergency', tone: 'warn', text: 'Need help, NOT an emergency (e.g. gear broke or need a pickup). Please call or text me back.' },
  { id: 'sos', label: 'EMERGENCY: call 911 for me', tone: 'bad', text: 'EMERGENCY. I need search and rescue. Please call 911 now, say {who} needs rescue, and give them these coordinates.' },
] as const

export function presetMessage(text: string, fix: Fix | null, trip?: TripPlan) {
  // Only an active plan says what you're doing right now; a finished one may be another sport.
  const active = trip?.status === 'active' ? trip : undefined
  const L = [text.replace('{who}', active ? aWho(sportOf(active)) : 'someone in the backcountry')]
  if (fix) {
    const t = new Date(fix.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    L.push(`Location (${t}, ±${Math.round(fix.accuracyM * 3.28084)} ft): ${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}`)
    L.push(`= ${ddm(fix.lat, 'N', 'S')}, ${ddm(fix.lng, 'E', 'W')}`)
    if (fix.elevM != null) L.push(`Elevation ≈ ${Math.round(fix.elevM * 3.28084).toLocaleString()} ft`)
    L.push(`Map: https://maps.apple.com/?ll=${fix.lat.toFixed(5)},${fix.lng.toFixed(5)}&q=Reported+location`)
  } else {
    L.push('(No GPS fix yet.)')
  }
  if (active) {
    const bits = [active.name && `Name: ${active.name}`, `Activity: ${sportOf(active).label}`, active.party && `Party: ${active.party}`, active.route && `Route: ${active.route}`, active.vehicle && `Vehicle: ${active.vehicle}`]
    L.push(...bits.filter(Boolean) as string[])
  }
  return L.join('\n')
}
