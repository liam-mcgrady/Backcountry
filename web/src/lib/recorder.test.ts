import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('./terrain', () => ({ queryPoint: h.query }))
vi.mock('./alerts', () => ({ checkFix: vi.fn(), resetAlerts: vi.fn() }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false }, registerPlugin: () => ({}) }))

let R: typeof import('./recorder')
let send: (p: unknown) => void
let full = false
const T0 = Date.UTC(2027, 0, 8, 17)
const fix = (s: number, lat: number) => send({ timestamp: T0 + s * 1000, coords: { latitude: lat, longitude: -111.6, accuracy: 5, altitude: 100 } })
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

beforeEach(async () => {
  vi.useFakeTimers({ now: T0 })
  full = false
  vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => {}, setItem: () => { if (full) throw new Error('quota') } })
  vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' })
  vi.stubGlobal('window', { addEventListener: () => {} })
  vi.stubGlobal('navigator', { geolocation: { watchPosition: (cb: typeof send) => { send = cb; return 1 }, clearWatch: () => {} } })
  h.query.mockReset().mockResolvedValue({ elevationM: 2500 })
  vi.resetModules()
  R = await import('./recorder')
})
afterEach(() => vi.useRealTimers())

describe('recording', () => {
  it('keeps points in order when terrain lookups finish out of order', async () => {
    const done: ((q: { elevationM: number }) => void)[] = []
    h.query.mockImplementation(() => new Promise((r) => done.push(r)))
    R.start()
    fix(1, 40.6); fix(11, 40.601); fix(11, 40.601); fix(5, 40.6005)
    done.reverse().forEach((r) => r({ elevationM: 2500 }))
    await settle()
    expect(R.getRecording()!.points.map((p) => [(p.t - T0) / 1000, p.ele])).toEqual([[1, 2500], [11, 2500]])
  })

  it('keeps warning that storage is full after the next GPS fix', async () => {
    R.start()
    full = true
    vi.setSystemTime(T0 + 20_000)
    fix(20, 40.6)
    await settle()
    vi.setSystemTime(T0 + 25_000)
    fix(25, 40.601)
    await settle()
    expect(R.getRecorderError()).toContain('storage is full')
    full = false
    vi.setSystemTime(T0 + 60_000)
    fix(60, 40.602)
    expect(R.getRecorderError()).toBe('')
  })

  it('does not call a pause a GPS gap, but still counts a real one', () => {
    R.start()
    fix(1, 40.6)
    R.pause()
    vi.setSystemTime(T0 + 1800_000)
    R.resume()
    fix(1805, 40.601)
    expect(R.getRecording()!.gaps).toBe(0)
    fix(2000, 40.602)
    expect(R.getRecording()!.gaps).toBe(1)
  })
})
