import { expect, it, vi } from 'vitest'
import { overMax, parseRequest } from './askplan'

vi.mock('./exposure', () => ({}))
vi.mock('./resorts', () => ({ RESORTS_URL: 'x' }))

it('reads a longest time as a limit, not a target', () => {
  for (const t of ['under 3 hours near Brighton', 'no more than 3 hours', 'less than 3 hrs', '3 hours max', 'no longer than 3 hours', 'up to 3h']) {
    expect(parseRequest(t), t).toMatchObject({ targetHours: null, maxHours: 3, minClimbFt: null })
    expect(parseRequest(t).understood, t).toContain('no more than 3 h out')
  }
  expect(parseRequest('3-5 hours')).toMatchObject({ targetHours: 3, maxHours: 5 })
  expect(parseRequest('a 4 hour tour')).toMatchObject({ targetHours: 4, maxHours: null })
  expect(parseRequest('at least 4 hours')).toMatchObject({ targetHours: 4, maxHours: null })
})
it('ranks a tour past the limit lower and says so', () => {
  expect(overMax(4, { maxHours: 3 })).toEqual({ penalty: 30, note: 'Longer than you asked for (about 4.0 h).' })
  expect(overMax(3, { maxHours: 3 })).toBeNull()
  expect(overMax(9, { maxHours: null })).toBeNull()
})
it('finds "long" only as a word, and at least as a minimum', () => {
  expect(parseRequest('bring my dog along to a lake').minClimbFt).toBeNull()
  expect(parseRequest('not too long').minClimbFt).toBeNull()
  expect(parseRequest('not as long, with a lake').minClimbFt).toBeNull()
  expect(parseRequest('long day with views').minClimbFt).toBe(1500)
  expect(parseRequest('at least 2,000 ft')).toMatchObject({ minClimbFt: 2000, maxClimbFt: null })
  expect(parseRequest('under 1000 ft')).toMatchObject({ minClimbFt: null, maxClimbFt: 1000 })
})
