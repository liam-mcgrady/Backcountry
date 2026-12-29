import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RESCUE_STEPS, STALE_MS, buriedMs, careFor, clockText, loadRescue, rescueSummary, saveRescue, type Rescue } from './rescue'

const MIN = 60_000
const T0 = Date.UTC(2026, 11, 29, 18, 0, 0)
const rescue = (o: Partial<Rescue> = {}): Rescue => ({ startedAt: T0, step: 0, clearedAt: null, practice: false, ...o })

let store: Map<string, string>
beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  })
})

describe('burial clock', () => {
  it('runs until the face is clear, then stops', () => {
    expect(buriedMs(rescue(), T0 + 4 * MIN)).toBe(4 * MIN)
    expect(buriedMs(rescue({ clearedAt: T0 + 9 * MIN }), T0 + 50 * MIN)).toBe(9 * MIN)
  })
  it('never goes negative if the phone clock moves back', () => {
    expect(buriedMs(rescue(), T0 - MIN)).toBe(0)
  })
  it('reads as minutes and seconds, then hours', () => {
    expect(clockText(0)).toBe('0:00')
    expect(clockText(9 * MIN + 59_999)).toBe('9:59')
    expect(clockText(61 * MIN + 5000)).toBe('1:01:05')
  })
})

describe('care after a burial (ICAR MedCom 2023)', () => {
  it('leads with rescue breaths up to and including 60 minutes', () => {
    for (const m of [0, 10, 35, 60]) expect(careFor(m * MIN).title).toMatch(/rescue breaths now/)
  })
  it('starts CPR after 60 minutes and never says to hold it back', () => {
    const c = careFor(60 * MIN + 1)
    expect(c.title).toMatch(/start CPR/)
    expect([c.title, ...c.lines].join(' ')).not.toMatch(/do not|don’t start/i)
  })
})

describe('steps', () => {
  it('goes from scene safety to clearing the face, with probing before digging', () => {
    const ids = RESCUE_STEPS.map((s) => s.id)
    expect(ids[0]).toBe('look')
    expect(ids.at(-1)).toBe('face')
    expect(ids.indexOf('probe')).toBeLessThan(ids.indexOf('dig'))
    expect(RESCUE_STEPS.filter((s) => s.clearsFace)).toHaveLength(1)
  })
})

describe('surviving a reload', () => {
  it('comes back to the same step and start time', () => {
    saveRescue(rescue({ step: 5 }))
    expect(loadRescue(T0 + MIN)).toEqual(rescue({ step: 5 }))
  })
  it('forgets a rescue that was ended, is stale, or is unreadable', () => {
    saveRescue(rescue()); saveRescue(null)
    expect(loadRescue(T0)).toBeNull()
    saveRescue(rescue())
    expect(loadRescue(T0 + STALE_MS + 1)).toBeNull()
    store.set('backcountry.rescue.v1', '{oops')
    expect(loadRescue(T0)).toBeNull()
  })
  it('keeps a saved step inside the list', () => {
    saveRescue(rescue({ step: 99 }))
    expect(loadRescue(T0)!.step).toBe(RESCUE_STEPS.length - 1)
  })
})

describe('summary for rescuers', () => {
  it('gives the burial length once the face is clear, and says so while still searching', () => {
    expect(rescueSummary(rescue({ clearedAt: T0 + 12 * MIN }), T0 + 40 * MIN)).toContain('(about 12 min)')
    expect(rescueSummary(rescue(), T0 + 3 * MIN)).toContain('3 min so far')
  })
})
