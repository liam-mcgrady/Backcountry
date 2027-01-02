import { expect, it } from 'vitest'
import { frameLabel, frameOfSource, precipWarning, type PrecipFrame } from './precip'

const MIN = 60_000, NOW = Date.UTC(2027, 0, 2, 20)
const at = (kind: PrecipFrame['kind'], min: number): PrecipFrame => ({ id: 'x', layer: 'x', kind, valid: new Date(NOW + min * MIN) })

it('counts a time from now, and never calls a past one upcoming', () => {
  expect(frameLabel(at('radar', -5), NOW).rel).toBe('latest radar')
  expect(frameLabel(at('radar', -25), NOW).rel).toBe('radar, 25 min ago')
  expect(frameLabel(at('forecast', 90), NOW).rel).toBe('forecast, in 1h 30m')
  expect(frameLabel(at('forecast', -20), NOW).rel).toBe('forecast for 20 min ago')
})
it('says when the picture is missing, so an empty map is not read as dry', () => {
  const radar = at('radar', -5)
  expect(precipWarning(radar, undefined, false)).toBe('')
  expect(precipWarning(radar, { ok: 4, bad: 0 }, false)).toBe('')
  expect(precipWarning(radar, { ok: 0, bad: 4 }, false)).toBe('This radar picture didn’t load. An empty map doesn’t mean it’s dry.')
  expect(precipWarning(at('forecast', 30), { ok: 3, bad: 1 }, true)).toBe('Part of this forecast picture didn’t load. Couldn’t check for newer radar.')
})
it('only listens to its own map sources', () => {
  expect(frameOfSource('precip-radar0')).toBe('radar0')
  expect(frameOfSource('dem')).toBeNull(); expect(frameOfSource(undefined)).toBeNull()
})
