import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ put: vi.fn() }))
vi.mock('./db', () => ({ dbGet: async () => undefined, dbPut: h.put }))
vi.mock('./tour', () => ({ analyseTour: async () => ({}), thin: <T>(p: T) => p }))
const LAST = Date.UTC(2027, 0, 8, 17)
beforeEach(() => {
  h.put.mockClear()
  let state = JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 9e9, athlete: null, lastSync: LAST })
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k.endsWith('worker') ? 'https://helper.test' : state), setItem: (_k: string, v: string) => { state = v } })
  vi.stubGlobal('navigator', { onLine: true })
  const n = 12, stream = { latlng: { data: Array(n).fill([40.6, -111.6]) }, time: { data: Array.from({ length: n }, (_, i) => i) } }
  const act = (id: number, t: number) => ({ id, name: `Tour ${id}`, sport_type: 'BackcountrySki', start_date: new Date(t).toISOString() })
  vi.stubGlobal('fetch', async (u: string) => ({ ok: true, status: 200, json: async () => (u.includes('/streams') ? stream : [act(1, LAST), act(2, LAST + 86400_000)]) }))
})

it('does not bring back a deleted tour, and still imports new ones', async () => {
  const { syncStrava } = await import('./strava')
  expect((await syncStrava(20, { force: true })).map((t) => t.id)).toEqual(['strava-2'])
})

it('shows a garbled sign-in error instead of crashing', async () => {
  vi.stubGlobal('location', { hash: '#strava-error=50%', pathname: '/', search: '' })
  vi.stubGlobal('window', { history: { replaceState: () => {} } })
  const { takeCallback } = await import('./strava')
  expect(takeCallback()).toBe('Strava didn’t connect: 50%')
})
