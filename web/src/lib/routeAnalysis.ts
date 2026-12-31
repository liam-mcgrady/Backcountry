import type { LngLat, RouteAnalysis } from './route'

/** An analysis with the line it was worked out for. */
export type Worked = { a: RouteAnalysis; line: LngLat[] }

/**
 * The analysis to show for a line, or null while there's none for it yet. Distance, exposure and the Garmin
 * export must never come from the line before an edit. While drawing, the last numbers may stay up: that
 * screen says "analysing…".
 */
export function analysisFor(w: Worked | null, line: LngLat[] | undefined, alpha: number, drawing: boolean): RouteAnalysis | null {
  if (!w || !line) return null
  return drawing || (w.line === line && w.a.alpha === alpha) ? w.a : null
}
