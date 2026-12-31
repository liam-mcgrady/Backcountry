import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ put: vi.fn() }))
vi.mock('./db', () => ({ dbGet: async () => undefined, dbPut: h.put }))
vi.mock('./tour', () => ({ analyseTour: async () => ({}), thin: <T>(p: T) => p }))
const LAST = Date.UTC(2027, 0, 8, 17), H = 3600_000
let listed: { id: number; start_date: string }[], asked: string[]
const act = (id: number, t: number) => ({ id, name: `Tour ${id}`, sport_type: 'BackcountrySki', start_date: new Date(t).toISOString() })
beforeEach(() => {
  h.put.mockClear()
  let state = JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 9e9, athlete: null, lastSync: LAST })
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k.endsWith('worker') ? 'https://helper.test' : state), setItem: (_k: string, v: string) => { state = v } })
  vi.stubGlobal('navigator', { onLine: true })
  const n = 12, stream = { latlng: { data: Array(n).fill([40.6, -111.6]) }, time: { data: Array.from({ length: n }, (_, i) => i) } }
  listed = [act(1, LAST), act(2, LAST + 24 * H)]; asked = []
  // Like Strava: only activities that started after the time asked for.
  vi.stubGlobal('fetch', async (u: string) => {
    if (u.includes('/streams')) return { ok: true, status: 200, json: async () => stream }
    asked.push(u)
    const after = Number(u.match(/after=(\d+)/)![1]) * 1000
    return { ok: true, status: 200, json: async () => listed.filter((a) => Date.parse(a.start_date) > after) }
  })
})

it('does not bring back a deleted tour, and still imports new ones', async () => {
  const { syncStrava } = await import('./strava')
  expect((await syncStrava(20, { force: true })).map((t) => t.id)).toEqual(['strava-2'])
})

it('imports a tour that started earlier but reached Strava later', async () => {
  const { syncStrava } = await import('./strava')
  await syncStrava(20, { force: true })
  listed.push(act(3, LAST + 20 * H)) // started 4 hours before tour 2, uploaded after it
  expect((await syncStrava(20, { force: true })).map((t) => t.id)).toEqual(['strava-3'])
  // Looked at once: deleting any of them (the store here is always empty) doesn't bring them back.
  expect(await syncStrava(20, { force: true })).toEqual([])
})

it('shows a garbled sign-in error instead of crashing', async () => {
  vi.stubGlobal('location', { hash: '#strava-error=50%', pathname: '/', search: '' })
  vi.stubGlobal('window', { history: { replaceState: () => {} } })
  const { takeCallback } = await import('./strava')
  expect(takeCallback()).toBe('Strava didn’t connect: 50%')
})
