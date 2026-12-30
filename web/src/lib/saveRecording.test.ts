import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Recording } from './recorder'
import type { Tour } from './tour'

const h = vi.hoisted(() => ({
  rec: null as unknown,
  stored: new Map<string, unknown>(),
  put: vi.fn(),
  analyse: vi.fn(),
}))

vi.mock('./recorder', () => ({
  getRecording: () => h.rec,
  pause: () => { if (h.rec) (h.rec as Recording).status = 'paused' },
  finish: () => { const r = h.rec; h.rec = null; return r },
}))
vi.mock('./db', () => ({ dbPut: h.put, dbGet: async (_: string, id: string) => h.stored.get(id) }))
vi.mock('./tour', () => ({ analyseTour: h.analyse, thin: (p: unknown) => p }))

import { saveRecording } from './saveRecording'

const store = async (_: string, t: Tour) => { h.stored.set(t.id, t) }
const recording = (id = 'a'): Recording => ({
  id, status: 'recording', startedAt: 0, pausedMs: 0, pausedAt: null, gaps: 0,
  points: Array.from({ length: 6 }, (_, i) => ({ t: i * 5000, lat: 40.6 + i / 1000, lng: -111.6, ele: 2500, hr: null, acc: 5, gpsEle: null })),
})
const save = () => saveRecording(h.rec as Recording, 'Test tour', 20)

beforeEach(() => {
  h.rec = recording()
  h.stored.clear()
  h.put.mockReset().mockImplementation(store)
  h.analyse.mockReset().mockResolvedValue({ alpha: 20 })
})

describe('saving a recording', () => {
  it('saves the analysed tour, then lets the recording go', async () => {
    const tour = await save()
    expect(tour.analysis).toEqual({ alpha: 20 })
    expect(h.stored.get('a')).toEqual(tour)
    expect(h.rec).toBeNull()
  })

  it('keeps the recording when storage fails, and saves it on a second try', async () => {
    h.put.mockRejectedValueOnce(new Error('QuotaExceededError'))
    await expect(save()).rejects.toThrow()
    expect(h.rec).toMatchObject({ id: 'a', status: 'paused' })
    expect((h.rec as Recording).points).toHaveLength(6)
    await save()
    expect(h.stored.has('a')).toBe(true)
    expect(h.rec).toBeNull()
  })

  it('keeps the recording when the write is reported as done but nothing was stored', async () => {
    h.put.mockResolvedValue(undefined)
    await expect(save()).rejects.toThrow()
    expect(h.rec).toMatchObject({ id: 'a', status: 'paused' })
  })

  it('still saves the track when the analysis fails', async () => {
    h.analyse.mockRejectedValue(new Error('no terrain'))
    const tour = await save()
    expect(tour.analysis).toBeUndefined()
    expect((h.stored.get('a') as Tour).points).toHaveLength(6)
    expect(h.rec).toBeNull()
  })

  it('has stored the track before the analysis starts', async () => {
    h.analyse.mockImplementation(async () => { expect(h.stored.has('a')).toBe(true); return { alpha: 20 } })
    expect((await save()).analysis).toBeDefined()
  })

  it('leaves a newer recording alone', async () => {
    const r = h.rec as Recording
    h.analyse.mockImplementation(async () => { h.rec = recording('b'); return { alpha: 20 } })
    await saveRecording(r, 'Test tour', 20)
    expect(h.rec).toMatchObject({ id: 'b' })
  })
})
