import { expect, it, vi } from 'vitest'
import { buildItinerary, parseRequest } from './askplan'

vi.mock('./exposure', () => ({}))
vi.mock('./resorts', () => ({ RESORTS_URL: 'x' }))
const MORNING = new Date(2027, 0, 8, 9), EVENING = new Date(2027, 0, 8, 19)
const ask = (t: string, now = MORNING) => parseRequest(t, now)

it('reads fitness as whole words', () => {
  expect(ask('we are unfit').climbRate).toBe(3)
  expect(ask('tour after breakfast').climbRate).toBeNull()
  expect(ask('fit group').climbRate).toBe(5)
})
it('reads clock times, not lengths', () => {
  expect(ask('a good 5 hour tour')).toMatchObject({ startMin: null, targetHours: 5 })
  expect(ask('backcountry 5 mile tour').endMin).toBeNull()
  expect(ask('go 12 miles').startMin).toBeNull()
  expect(ask('start around noon, finish by 3:30')).toMatchObject({ startMin: 720, endMin: 930 })
  expect(ask('leaving at 8am, back by 2')).toMatchObject({ startMin: 480, endMin: 840 })
  expect(ask('start at 8, done 3-4pm')).toMatchObject({ endMin: 900, endMaxMin: 960 })
})
it('does not read "snow" as "now"', () => {
  expect(ask('good snow', EVENING).day).toBe(1)
  expect(ask('right now', EVENING).day).toBe(0)
})
it('does not add a trip to sea level where elevation is missing', () => {
  const at = (d: number, ele: number | null) => ({ lng: 0, lat: 0, d, ele, slope: 10, aspect: 0, exposure: 0 })
  const time = (mid: number | null) => buildItinerary([{ mode: 'up', samples: [at(0, 2500), at(20, mid), at(40, 2510)] }], 4, 10).times.at(-1)
  expect(time(null)).toBeCloseTo(time(2505)!, 6)
})
