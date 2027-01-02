import { expect, it, vi } from 'vitest'
import { briefing, parseRequest, type Candidate } from './askplan'

vi.mock('./exposure', () => ({}))
vi.mock('./resorts', () => ({ RESORTS_URL: 'x' }))
vi.mock('./weather', () => ({ fetchPointForecast: async () => { throw new Error('offline') } }))

vi.stubEnv('TZ', 'America/Denver') // sunset in Utah falls on the next day in UTC
const now = new Date(2027, 0, 8, 7)
const plan = (text: string, totalH: number) => briefing({ tour: { trailhead: [-111.6, 40.6] }, totalH, downH: 0.5 } as unknown as Candidate, 0, parseRequest(text, now), now)

it('plans back from a finish time given without a start', async () => {
  const b = await plan('beginner tour, back by 1pm', 3)
  expect(b.backBy).toEqual(new Date(2027, 0, 8, 13))
  expect(b.turnaround).toEqual(new Date(2027, 0, 8, 12, 30))
  expect(b.flags).toEqual([])
})
it('says so when the tour does not fit before the finish', async () => {
  const b = await plan('beginner tour, back by 1pm', 7)
  expect(b.flags[0]).toMatchObject({ level: 'stop' })
  expect(b.flags[0].text).toContain('and 1:00')
})
it('never plans past daylight for a late finish, or changes plans with no finish', async () => {
  const late = await plan('beginner tour, back by 11pm', 3), none = await plan('beginner tour', 3)
  expect(late.backBy).toEqual(none.backBy)
  expect(none.backBy!.getTime()).toBe(none.light.sunset!.getTime() - 3600_000)
})
