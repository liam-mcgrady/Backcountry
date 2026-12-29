import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PRESETS, presetMessage, type Fix } from './sos'
import { SPORTS, SPORT_IDS, aWho } from './sport'
import { isOvernight, newTrip, overdueDate, overdueICS, planMessage, turnaroundDate, type TripPlan } from './trip'

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} }))

const trip = (o: Partial<TripPlan> = {}): TripPlan => ({
  id: 'a', name: 'Sam', date: '2027-01-08', start: '07:00', turnaround: '13:00', overdue: '17:00', trailhead: 'TH', route: 'R',
  party: '', vehicle: '', gear: [], notes: '', contacts: [], status: 'active', ...o,
})
const fix: Fix = { lat: 40.6, lng: -111.65, accuracyM: 5, elevM: null, at: 0 }
const sos = PRESETS.find((p) => p.id === 'sos')!.text

describe('emergency text', () => {
  it('names what each sport looks like to rescuers', () => {
    for (const id of SPORT_IDS) {
      expect(presetMessage(sos, fix, trip({ sport: id }))).toContain(`say ${aWho(SPORTS[id])} needs rescue`)
    }
  })
  it('does not guess a sport from a finished trip, or with no trip', () => {
    for (const t of [undefined, trip({ sport: 'fish', status: 'done' }), trip({ sport: 'fish', status: 'draft' })]) {
      const m = presetMessage(sos, fix, t)
      expect(m).toContain('say someone in the backcountry needs rescue')
      expect(m).not.toMatch(/angler|fishing|\{who\}/i)
    }
  })
  it('always carries the coordinates', () => {
    expect(presetMessage(sos, fix, trip({ sport: 'road' }))).toContain('40.60000, -111.65000')
  })
})

describe('plan for contacts', () => {
  it('keeps the ski wording for plans saved before sports existed', () => {
    expect(planMessage(trip())).toContain('say a backcountry skier is overdue')
  })
  it('uses "an" where it belongs', () => {
    expect(planMessage(trip({ sport: 'fish' }))).toContain('say an angler on the river is overdue')
  })
  it('lists what is carried, not the to-do checks', () => {
    const m = planMessage(trip({ sport: 'camp', gear: ['Tent + stakes', 'Check: fire restrictions'] }))
    expect(m).toContain('Carrying: Tent + stakes')
    expect(m).not.toContain('fire restrictions')
  })
})

describe('overnight trips', () => {
  const t = trip({ sport: 'camp', returnDate: '2027-01-10' })
  it('alerts on the last day, not the first', () => {
    expect(overdueDate(t)).toEqual(new Date('2027-01-10T17:00:00'))
    expect(turnaroundDate(t)).toEqual(new Date('2027-01-10T13:00:00'))
    const start = new Date('2027-01-10T17:00:00').toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    expect(overdueICS(t)).toContain(`DTSTART:${start}`)
  })
  it('tells contacts which day to act', () => {
    expect(planMessage(t)).toContain('heard from me by 5:00 PM on Sunday, Jan 10')
  })
  it('ignores a return day left behind when the start moves later', () => {
    const moved = trip({ date: '2027-01-12', returnDate: '2027-01-10' })
    expect(isOvernight(moved)).toBe(false)
    expect(overdueDate(moved)).toEqual(new Date('2027-01-12T17:00:00'))
  })
  it('does not carry the return day into the next plan, but keeps the sport', () => {
    expect(newTrip(t).returnDate).toBeUndefined()
    expect(newTrip(t).sport).toBe('camp')
  })
})
