// Emergency contacts and inReach-style preset messages, stored on the phone only.
//
// The app can't reach a satellite itself. On iPhone 14 and later, iOS can: calling 911
// with no signal offers Emergency SOS via satellite, and (iOS 18+) Messages via
// satellite can send texts to contacts. So these presets open Messages / the dialer
// with your exact position filled in, and iOS takes it from there.

import { loadTrips, type Contact, type TripPlan } from './trip'

const KEY = 'backcountry.sosContacts.v1'

export function loadSosContacts(): Contact[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Contact[] | null
    if (saved) return saved
  } catch { /* fall through */ }
  return latestTrip()?.contacts.filter((c) => c.phone) ?? []
}
export const saveSosContacts = (c: Contact[]) => localStorage.setItem(KEY, JSON.stringify(c))

export function latestTrip(): TripPlan | undefined {
  const trips = loadTrips()
  return trips.find((t) => t.status === 'active') ?? trips[0]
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
  { id: 'sos', label: 'EMERGENCY: call 911 for me', tone: 'bad', text: 'EMERGENCY. I need search and rescue. Please call 911 now, say a backcountry skier needs rescue, and give them these coordinates.' },
] as const

export function presetMessage(text: string, fix: Fix | null, trip?: TripPlan) {
  const L = [text]
  if (fix) {
    const t = new Date(fix.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    L.push(`Location (${t}, ±${Math.round(fix.accuracyM * 3.28084)} ft): ${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}`)
    L.push(`= ${ddm(fix.lat, 'N', 'S')}, ${ddm(fix.lng, 'E', 'W')}`)
    if (fix.elevM != null) L.push(`Elevation ≈ ${Math.round(fix.elevM * 3.28084).toLocaleString()} ft`)
    L.push(`Map: https://maps.apple.com/?ll=${fix.lat.toFixed(5)},${fix.lng.toFixed(5)}&q=Skier`)
  } else {
    L.push('(No GPS fix yet.)')
  }
  if (trip && trip.status === 'active') {
    const bits = [trip.name && `Name: ${trip.name}`, trip.party && `Party: ${trip.party}`, trip.route && `Route: ${trip.route}`, trip.vehicle && `Vehicle: ${trip.vehicle}`]
    L.push(...bits.filter(Boolean) as string[])
  }
  return L.join('\n')
}
