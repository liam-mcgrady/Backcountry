import { expect, it } from 'vitest'
import { alertsOff, usableFixAt } from './alertStatus'

const NOW = Date.UTC(2027, 0, 8, 17)

it('says alerts are off while paused', () => {
  expect(alertsOff(true, NOW, NOW)).toMatch(/^Paused/)
})
it('says so when GPS has been lost for more than 30 seconds', () => {
  const at = usableFixAt(null, { accuracyM: 5, lastFixAgeS: 0 }, NOW)
  expect(alertsOff(false, at, NOW + 30_000)).toBeNull()
  expect(alertsOff(false, usableFixAt(at, { accuracyM: 5, lastFixAgeS: 31 }, NOW + 31_000), NOW + 31_000)).toMatch(/^No good GPS/)
})
it('does not count fixes too weak to be checked', () => {
  let at = usableFixAt(null, { accuracyM: 10, lastFixAgeS: 0 }, NOW)
  for (let s = 5; s <= 40; s += 5) at = usableFixAt(at, { accuracyM: 90, lastFixAgeS: 0 }, NOW + s * 1000)
  expect(alertsOff(false, at, NOW + 40_000)).toMatch(/^No good GPS/)
  at = usableFixAt(at, { accuracyM: 12, lastFixAgeS: 0 }, NOW + 45_000)
  expect(alertsOff(false, at, NOW + 45_000)).toBeNull()
})
it('waits for GPS until a fix has been checked', () => {
  expect(alertsOff(false, null, NOW)).toMatch(/waiting for GPS/)
})
it('does not count a fix that came in while paused', () => {
  const resumed = NOW
  const at = usableFixAt(null, { accuracyM: 5, lastFixAgeS: 2 }, NOW + 1000, resumed)
  expect(alertsOff(false, at, NOW + 1000)).toMatch(/waiting for GPS/)
  expect(alertsOff(false, usableFixAt(at, { accuracyM: 5, lastFixAgeS: 0 }, NOW + 2000, resumed), NOW + 2000)).toBeNull()
})
