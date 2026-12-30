// Garmin course export: the planned line plus course points at every avalanche hazard, so the
// watch shows them on the map and warns as you reach them.
//
// Format: TCX course (Garmin's own XML course format). Garmin Connect imports it under
// Training & Planning → Courses, keeping the course points; "Send to Device" puts it on the
// watch. Trackpoint times follow the planned pace, so the watch's virtual partner and
// "time to finish" match the plan.
import { bridgedEle, phasesOf, type PlannedRoute, type RouteAnalysis, type RouteSample } from './route'
import { routeEnds } from './routeLayer'
import { EXPOSURE_UNKNOWN } from './exposureClass'
import { aspectName } from './terrain'
import { PROBLEM_NAMES, problemsAt, type AvyForecast, type ProblemKind } from './avyforecast'

const FT = 3.28084

export type CoursePoint = {
  /** Watch label: Garmin shows at most 10 characters. */
  name: string
  type: 'Danger' | 'Summit' | 'Water' | 'Generic'
  notes: string
  sample: RouteSample
}

/** Stretches of consecutive samples where `test` holds; gaps shorter than `bridge` m are joined. */
function stretches(s: RouteSample[], test: (x: RouteSample) => boolean, bridge = 150): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < s.length; i++) {
    if (!test(s[i])) continue
    const last = out.at(-1)
    if (last && s[i].d - s[last[1]].d < bridge) last[1] = i
    else out.push([i, i])
  }
  return out
}

const SHORT: Record<ProblemKind, string> = {
  persistent: 'WEAK LAYER', wind: 'WIND SLAB', storm: 'STORM SLAB', 'loose-dry': 'LOOSE SNOW', wet: 'WET SNOW', cornice: 'CORNICE', unknown: 'AVY PROB',
}
const SERIOUS: ProblemKind[] = ['persistent', 'storm', 'wind', 'wet', 'cornice', 'loose-dry', 'unknown']

/**
 * One course point per hazard stretch (nearby hazards merged, so the watch doesn't buzz every
 * minute): avalanche terrain, slopes at avalanche angle on today's forecast problems, and
 * runouts below steeper slopes. Plus the high point.
 */
export function coursePoints(a: RouteAnalysis, fc: AvyForecast | null): CoursePoint[] {
  const s = a.samples
  const probs = s.map((x) => (fc && (x.slope ?? 0) >= 30 ? problemsAt(fc, x) : []))
  const pts: CoursePoint[] = []
  for (const [i, j] of stretches(s, (x) => x.exposure > 0 || probs[s.indexOf(x)].length > 0)) {
    const part = s.slice(i, j + 1)
    const maxS = Math.round(Math.max(...part.map((x) => x.slope ?? 0)))
    const steepest = part.reduce((m, x) => ((x.slope ?? 0) > (m.slope ?? 0) ? x : m), part[0])
    const asp = steepest.aspect != null ? aspectName(steepest.aspect) : ''
    const lenFt = Math.max(70, Math.round((s[j].d - s[i].d) * FT / 10) * 10)
    const inTerrain = part.some((x) => x.exposure === 2)
    const kinds = SERIOUS.filter((k) => probs.slice(i, j + 1).some((ps) => ps.some((p) => p.kind === k)))
    const notes: string[] = []
    if (inTerrain) notes.push(`Avalanche terrain ahead: about ${lenFt} ft, up to ${maxS}°, facing ${asp}.`)
    else if (part.some((x) => x.exposure === 1)) notes.push(`Below steeper slopes for about ${lenFt} ft: keep moving, spread out, don't stop.`)
    const unknown = part.some((x) => x.exposure === EXPOSURE_UNKNOWN)
    if (unknown) notes.push(`Avalanche data didn't load for part of this stretch (about ${lenFt} ft): not checked, don't assume it's clear.`)
    if (kinds.length) {
      // Each problem with the aspects of this stretch it applies to.
      const per = kinds.map((k) => {
        const asps = new Set<string>()
        for (let q = i; q <= j; q++) if (probs[q].some((p) => p.kind === k) && s[q].aspect != null) asps.add(aspectName(s[q].aspect!))
        return `${PROBLEM_NAMES[k]} (${[...asps].join(' ')})`
      })
      notes.push(`Today's forecast problems on these slopes: ${per.join(', ')}.`)
    }
    if (inTerrain || kinds.length) notes.push('One at a time; regroup somewhere safe after.')
    pts.push({
      name: (inTerrain ? `AVY ${maxS} ${asp}` : kinds.length ? SHORT[kinds[0]] : unknown ? 'NO AVYDATA' : 'RUNOUT').slice(0, 10),
      type: 'Danger', sample: s[i], notes: notes.join(' '),
    })
  }
  const top = s.reduce((m, x) => ((x.ele ?? -1) > (m.ele ?? -1) ? x : m), s[0])
  if (top.ele != null && !pts.some((p) => Math.abs(p.sample.d - top.d) < 60)) {
    pts.push({ name: 'HIGH POINT', type: 'Summit', sample: top, notes: `High point, ${Math.round(top.ele * FT).toLocaleString()} ft. Check the time and the weather before going on.` })
  }
  // Transitions: where you put skins on or take them off.
  const legs = phasesOf(s)
  legs.forEach((l, k) => {
    if (l.i === 0 || l.lengthM < 150 || Math.abs(l.gainM) < 20) return
    const ft = Math.round(Math.abs(l.gainM) * FT / 10) * 10
    const mi = (l.lengthM / 1609.34).toFixed(1)
    const up = l.phase === 'up'
    const name = up ? 'SKIN UP' : 'SKI DOWN'
    const notes = up ? `${k ? 'Transition: skins on. ' : ''}Skin up ${ft.toLocaleString()} ft over ${mi} mi.` : `Transition: skins off, check bindings and partner. Ski down ${ft.toLocaleString()} ft over ${mi} mi.`
    const near = pts.find((p) => Math.abs(p.sample.d - s[l.i].d) < 40)
    if (near) near.notes = `${notes} ${near.notes}`
    else pts.push({ name, type: 'Generic', sample: s[l.i], notes })
  })
  // Start, turnaround (out-and-backs and loops) and finish.
  const e = routeEnds(s.map((x) => [x.lng, x.lat]))
  if (e) {
    const at = (c: [number, number]) => s.find((x) => x.lng === c[0] && x.lat === c[1]) ?? s[0]
    pts.push({ name: e.loop ? 'START' : 'START', type: 'Generic', sample: s[0], notes: e.loop ? 'Start and finish here.' : 'Start.' })
    if (e.turn) pts.push({ name: 'TURNAROUND', type: 'Generic', sample: at(e.turn), notes: 'Turnaround: head back the way you came.' })
    if (!e.loop) pts.push({ name: 'FINISH', type: 'Generic', sample: s[s.length - 1], notes: 'Finish.' })
  }
  return pts.sort((x, y) => x.sample.d - y.sample.d)
}

/** Seconds from the start to each sample at the planned pace (Munter: km + 100 m climbing = 1 unit). */
export function plannedTimes(s: RouteSample[], climbRate: number, descentRate: number): number[] {
  const t = [0], z = bridgedEle(s)
  for (let i = 1; i < s.length; i++) {
    const km = (s[i].d - s[i - 1].d) / 1000
    const dz = z[i] - z[i - 1]
    const h = dz >= 0 ? (km + dz / 100) / climbRate : km / descentRate
    t.push(t[i - 1] + h * 3600)
  }
  return t
}

const esc = (x: string) => x.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!)

/** The route as a Garmin TCX course with course points. */
export function routeTCX(r: PlannedRoute, a: RouteAnalysis, fc: AvyForecast | null, start = new Date()): string {
  const s = a.samples
  const t = plannedTimes(s, a.climbRate, a.descentRate)
  const iso = (sec: number) => new Date(start.getTime() + sec * 1000).toISOString().replace(/\.\d+Z$/, 'Z')
  const name = r.name.replace(/[^\w .-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 15).trim() || 'Backcountry'
  const tp = s.map((x, i) => `        <Trackpoint><Time>${iso(t[i])}</Time><Position><LatitudeDegrees>${x.lat.toFixed(6)}</LatitudeDegrees><LongitudeDegrees>${x.lng.toFixed(6)}</LongitudeDegrees></Position>${x.ele != null ? `<AltitudeMeters>${x.ele.toFixed(1)}</AltitudeMeters>` : ''}<DistanceMeters>${x.d.toFixed(1)}</DistanceMeters></Trackpoint>`).join('\n')
  const idx = new Map(s.map((x, i) => [x, i]))
  const cps = coursePoints(a, fc).map((p) => `      <CoursePoint><Name>${esc(p.name)}</Name><Time>${iso(t[idx.get(p.sample)!])}</Time><Position><LatitudeDegrees>${p.sample.lat.toFixed(6)}</LatitudeDegrees><LongitudeDegrees>${p.sample.lng.toFixed(6)}</LongitudeDegrees></Position>${p.sample.ele != null ? `<AltitudeMeters>${p.sample.ele.toFixed(1)}</AltitudeMeters>` : ''}<PointType>${p.type}</PointType><Notes>${esc(p.notes)}</Notes></CoursePoint>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Folders><Courses><CourseFolder Name="Backcountry"><CourseNameRef><Id>${esc(name)}</Id></CourseNameRef></CourseFolder></Courses></Folders>
  <Courses>
    <Course>
      <Name>${esc(name)}</Name>
      <Lap>
        <TotalTimeSeconds>${Math.round(t.at(-1)!)}</TotalTimeSeconds>
        <DistanceMeters>${a.distanceM.toFixed(1)}</DistanceMeters>
        <BeginPosition><LatitudeDegrees>${s[0].lat.toFixed(6)}</LatitudeDegrees><LongitudeDegrees>${s[0].lng.toFixed(6)}</LongitudeDegrees></BeginPosition>
        <EndPosition><LatitudeDegrees>${s.at(-1)!.lat.toFixed(6)}</LatitudeDegrees><LongitudeDegrees>${s.at(-1)!.lng.toFixed(6)}</LongitudeDegrees></EndPosition>
        <Intensity>Active</Intensity>
      </Lap>
      <Track>
${tp}
      </Track>
${cps}
    </Course>
  </Courses>
</TrainingCenterDatabase>
`
}

/** GPX waypoints for the same points, for apps other than Garmin. */
export function gpxWaypoints(a: RouteAnalysis, fc: AvyForecast | null): string {
  return coursePoints(a, fc).map((p) => `  <wpt lat="${p.sample.lat.toFixed(6)}" lon="${p.sample.lng.toFixed(6)}">${p.sample.ele != null ? `<ele>${p.sample.ele.toFixed(1)}</ele>` : ''}<name>${esc(p.name)}</name><desc>${esc(p.notes)}</desc><sym>${p.type === 'Summit' ? 'Summit' : p.type === 'Generic' ? 'Flag, Green' : 'Danger Area'}</sym></wpt>`).join('\n')
}

export const GARMIN_COURSES_URL = 'https://connect.garmin.com/modern/courses'
