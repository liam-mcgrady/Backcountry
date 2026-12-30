import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PRESETS, latestTrip, loadSosContacts, presetMessage, type Fix } from './sos'
import { SPORTS, SPORT_IDS, aWho } from './sport'
import { isOvernight, newTrip, overdueDate, overdueICS, planMessage, shareText, timeProblems, turnaroundDate, type TripPlan } from './trip'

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

describe('dates and times', () => {
  const now = new Date('2027-01-08T06:00:00').getTime()
  it('accepts a plan that is still ahead', () => expect(timeProblems(trip(), now)).toEqual([]))
  it('catches a plan left from an earlier day, whose alarm would never go off', () => {
    expect(timeProblems(trip({ date: '2027-01-07' }), now)).toEqual(['a day and overdue time that haven’t passed yet'])
    expect(timeProblems(trip({ date: '2027-01-07', returnDate: '2027-01-08' }), now)).toEqual([])
  })
  it('catches cleared fields', () => {
    expect(timeProblems(trip({ date: '', turnaround: '' }), now)).toEqual(['a start day', 'a turnaround time'])
  })
  it('catches an overdue time before turnaround', () => {
    expect(timeProblems(trip({ overdue: '12:00' }), now)).toEqual(['an overdue time later than turnaround'])
  })
})

describe('sharing', () => {
  const file = {} as File
  it('says when the reminder file did not go out', async () => {
    vi.stubGlobal('navigator', { share: async () => {} })
    expect(await shareText('hi', file)).toBe('text-only')
    expect(await shareText('hi')).toBe('shared')
    vi.stubGlobal('navigator', { share: async () => {}, canShare: () => true })
    expect(await shareText('hi', file)).toBe('shared')
  })
  it('does not claim to have copied when it could not', async () => {
    vi.stubGlobal('navigator', {})
    expect(await shareText('hi')).toBe('failed')
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => {} } })
    expect(await shareText('hi')).toBe('copied')
  })
})

describe('emergency contacts', () => {
  const sam = { name: 'Sam', phone: '555' }
  const stored = (trips: TripPlan[], contacts: unknown) => vi.stubGlobal('localStorage', { getItem: (k: string) => JSON.stringify(k.includes('trips') ? trips : contacts) })
  it('uses the newest trip, not the oldest', () => {
    stored([trip({ id: 'old', status: 'done' }), trip({ id: 'new', status: 'done', contacts: [sam] })], null)
    expect(latestTrip()?.id).toBe('new')
    expect(loadSosContacts()).toEqual([sam])
  })
  it('ignores blank saved contacts', () => {
    stored([trip({ contacts: [sam] })], [{ name: '', phone: '' }])
    expect(loadSosContacts()).toEqual([sam])
  })
  it('keeps saved contacts, and a deliberately empty list', () => {
    stored([trip({ contacts: [sam] })], [{ name: 'Lee', phone: '777' }])
    expect(loadSosContacts()).toEqual([{ name: 'Lee', phone: '777' }])
    stored([trip({ contacts: [sam] })], [])
    expect(loadSosContacts()).toEqual([])
  })
})
