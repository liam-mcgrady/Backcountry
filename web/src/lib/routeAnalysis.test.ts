import { expect, it } from 'vitest'
import { analysisFor } from './routeAnalysis'
import type { LngLat, RouteAnalysis } from './route'

const line: LngLat[] = [[-111.6, 40.63], [-111.6, 40.64]], edited: LngLat[] = [...line, [-111.66, 40.6]]
const w = { a: { alpha: 20, distanceM: 1100 } as RouteAnalysis, line }

it('shows numbers for the line they were worked out for', () => {
  expect(analysisFor(w, line, 20, false)).toBe(w.a)
})
it('shows none for an edited line until its own are ready', () => {
  expect(analysisFor(w, edited, 20, false)).toBeNull()
})
it('shows none after the runout setting changes', () => {
  expect(analysisFor(w, line, 17, false)).toBeNull()
  expect(analysisFor(w, line, 17, true)).toBeNull()
})
it('keeps the last numbers up while drawing', () => {
  expect(analysisFor(w, edited, 20, true)).toBe(w.a)
})
