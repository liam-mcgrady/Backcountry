import { expect, it, vi } from 'vitest'
import { parseRequest } from './askplan'

vi.mock('./exposure', () => ({}))
vi.mock('./resorts', () => ({ RESORTS_URL: 'x' }))

const times = (t: string) => { const r = parseRequest(t, new Date(2027, 0, 8, 9)); return [r.startMin, r.endMin, r.endMaxMin].map((m) => (m == null ? null : m / 60)) }

it('reads an early start as morning', () => {
  expect(times('start at 6, back by noon')).toEqual([6, 12, 12])
  expect(times('start at 7 finish at 3')).toEqual([7, 15, 15])
  expect(times('head out at 6:30')).toEqual([6.5, null, null])
  expect(times('leave at 5:30, done by 10')).toEqual([5.5, 10, 10])
  expect(times('start at 6, done 9-10')).toEqual([6, 9, 10])
  expect(parseRequest('start at 6, back by noon')).toMatchObject({ targetHours: 6, maxHours: 6 })
})
it('keeps afternoons and evenings', () => {
  expect(times('start at 1, done by 4')).toEqual([13, 16, 16])
  expect(times('evening lap, start at 6, done by 9')).toEqual([18, 21, 21])
  expect(times('start at 5pm, done by 8')).toEqual([17, 20, 20])
  expect(times('start at 8, done at 9')).toEqual([8, 21, 21])
  expect(times('back by 2')).toEqual([null, 14, 14])
  expect(times('start at 6, done 9-10pm')).toEqual([6, 21, 22])
  expect(times('start at 6, done 11-1pm')).toEqual([6, 11, 13])
  expect(times('start at 6pm')).toEqual([18, null, null])
})
