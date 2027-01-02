import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('./db', () => ({ dbGet: async () => undefined, dbPut: async () => {} }))
vi.mock('./tour', () => ({ analyseTour: async () => ({}), thin: <T>(p: T) => p }))
const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
let state: string | null
const signedIn = (expires_at: number) => JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at, athlete: null, lastSync: 1 })
beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k.endsWith('worker') ? 'https://helper.test' : state),
    setItem: (_k: string, v: string) => { state = v }, removeItem: () => { state = null },
  })
})

it('stays disconnected when Disconnect is tapped during a check', async () => {
  const { disconnect, stravaState, syncStrava } = await import('./strava')
  state = signedIn(9e9)
  vi.stubGlobal('fetch', async () => { disconnect(); return json([]) })
  await syncStrava(20, { force: true })
  expect(stravaState()).toBeNull()
})
it('does not save a renewed sign-in after Disconnect', async () => {
  const { disconnect, stravaState, syncStrava } = await import('./strava')
  state = signedIn(1) // expired, so the check renews it first
  vi.stubGlobal('fetch', async (u: string) => { if (u.endsWith('/refresh')) { disconnect(); return json({ access_token: 'b', refresh_token: 'r2', expires_at: 9e9 }) } return json([]) })
  await syncStrava(20, { force: true }).catch(() => {})
  expect(stravaState()).toBeNull()
})
it('still keeps a renewed sign-in and the time of the check while connected', async () => {
  const { stravaState, syncStrava } = await import('./strava')
  state = signedIn(1)
  vi.stubGlobal('fetch', async (u: string) => json(u.endsWith('/refresh') ? { access_token: 'b', refresh_token: 'r2', expires_at: 9e9 } : []))
  await syncStrava(20, { force: true })
  expect(stravaState()).toMatchObject({ access_token: 'b', refresh_token: 'r2', lastCheck: expect.any(Number) })
})
