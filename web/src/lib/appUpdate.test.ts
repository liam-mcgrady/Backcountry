import { expect, it } from 'vitest'
import { mayReload } from './appUpdate'

const idle = { hadWorker: true, fromLink: false, openMs: 3000, already: false, busy: false }
it('reloads for an update only right after opening, and never mid-recording or mid-rescue', () => {
  expect(mayReload(idle)).toBe(true)
  expect(mayReload({ ...idle, busy: true })).toBe(false)
  expect(mayReload({ ...idle, openMs: 10_000 })).toBe(false)
  expect(mayReload({ ...idle, hadWorker: false })).toBe(false)
  expect(mayReload({ ...idle, fromLink: true })).toBe(false)
  expect(mayReload({ ...idle, already: true })).toBe(false)
})
