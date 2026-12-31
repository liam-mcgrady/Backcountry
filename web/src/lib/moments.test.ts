import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ all: vi.fn(), del: vi.fn() }))
vi.mock('./db', () => ({ dbAll: h.all, dbDelete: h.del, dbPut: vi.fn() }))
import { deleteTour } from './moments'

beforeEach(() => {
  h.del.mockReset().mockResolvedValue(undefined)
  h.all.mockResolvedValue([{ id: 'm1', tourId: 'a', t: 60 }, { id: 'm2', tourId: 'b', t: 10 }, { id: 'm3', tourId: 'a', t: 5 }])
})

it('deletes a tour with its own moments and no others', async () => {
  await deleteTour('a')
  expect(h.del.mock.calls).toEqual([['moments', 'm3'], ['moments', 'm1'], ['tours', 'a']])
})
it('keeps the tour when a moment cannot be deleted', async () => {
  h.del.mockRejectedValueOnce(new Error('no'))
  await expect(deleteTour('a')).rejects.toThrow()
  expect(h.del.mock.calls.some(([s]) => s === 'tours')).toBe(false)
})
