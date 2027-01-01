import { expect, it } from 'vitest'
import { latestStart } from './sun'

const dusk = new Date(2027, 0, 8, 17, 36)

it('gives the latest start on the same day', () => {
  expect(latestStart(dusk, 5)).toEqual(new Date(2027, 0, 8, 12, 36))
  expect(latestStart(dusk, 17.6)).toEqual(new Date(2027, 0, 8, 0, 0)) // midnight still counts
})
it('gives none when it would be the evening before', () => {
  expect(latestStart(dusk, 21)).toBeNull()
})
