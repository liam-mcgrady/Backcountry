// "Ask for a tour plan": turn a plain-language request into ranked, smart-routed tours
// with a day briefing (weather, daylight, timing, avalanche reminders). Runs entirely on
// the device: a keyword parser and a small catalog of known tours, routed and checked
// with the same terrain/exposure model as the rest of the app.
import { findRoute } from './exposure'
import { analyseRoute, bridgedEle, descentsOf, type Descent, type LngLat, type RouteAnalysis, type RouteSample } from './route'
import { clockTime, daylight, type Daylight } from './sun'
import { findFaces, type Face } from './faces'
import { fetchPointForecast, type Period, type PointForecast } from './weather'
import { alignRoute, bandOf, forecastRules, type Alignment, type AvyForecast } from './avyforecast'

export type Level = 'beginner' | 'intermediate' | 'advanced'
export type Area = 'bcc' | 'brighton' | 'lcc' | 'millcreek' | 'parkcity'

export type CatalogTour = {
  id: string
  name: string
  area: Area
  /** Also counts as these areas (Brighton/Solitude are in Big Cottonwood). */
  alsoIn?: Area[]
  trailhead: LngLat
  trailheadName: string
  dest: LngLat
  level: Level
  tags: ('lake' | 'trees' | 'meadow' | 'views' | 'short' | 'long')[]
  blurb: string
  caution?: string
}

export const AREA_NAMES: Record<Area, string> = {
  bcc: 'Big Cottonwood', brighton: 'Brighton / Solitude', lcc: 'Little Cottonwood', millcreek: 'Millcreek', parkcity: 'Park City',
}

/** Known tours. Coordinates from OpenStreetMap/Overture trailheads and lakes. */
export const CATALOG: CatalogTour[] = [
  {
    id: 'willow-lake', name: 'Willow Lake', area: 'bcc', trailhead: [-111.6045, 40.6313], trailheadName: 'Willow Heights pullout (north side of the road)',
    dest: [-111.5972, 40.637], level: 'beginner', tags: ['lake', 'meadow', 'trees', 'short'],
    blurb: 'Short skin through aspen meadows and forest to a small lake. A classic first tour.',
  },
  {
    id: 'dog-lake-milld', name: 'Dog Lake via Mill D North', area: 'bcc', trailhead: [-111.648, 40.6496], trailheadName: 'Mill D North Fork',
    dest: [-111.6396, 40.6673], level: 'beginner', tags: ['lake', 'trees'],
    blurb: 'Steady climb up the valley floor of Mill D North to Dog Lake.',
    caution: 'The sides of the drainage get steep: stay on the valley floor.',
  },
  {
    id: 'lake-solitude', name: 'Lake Solitude from Silver Lake', area: 'brighton', alsoIn: ['bcc'], trailhead: [-111.5849, 40.6034], trailheadName: 'Silver Lake / Solitude Nordic Center',
    dest: [-111.6002, 40.6038], level: 'beginner', tags: ['lake', 'trees', 'short'],
    blurb: 'Gentle forest skin from Silver Lake at the top of the canyon to Lake Solitude.',
    caution: 'Parts cross Solitude Nordic Center trails: check their uphill and dog rules.',
  },
  {
    id: 'dry-lake', name: 'Dry Lake from Willow Heights', area: 'bcc', trailhead: [-111.6045, 40.6313], trailheadName: 'Willow Heights pullout (north side of the road)',
    dest: [-111.5922, 40.6416], level: 'intermediate', tags: ['lake', 'trees'],
    blurb: 'Past Willow Lake and higher, into a basin ringed by steeper slopes.',
    caution: 'Steep slopes above the basin: look at the exposure line before you go.',
  },
  {
    id: 'desolation-lake', name: 'Desolation Lake via Mill D North', area: 'bcc', trailhead: [-111.648, 40.6496], trailheadName: 'Mill D North Fork',
    dest: [-111.6025, 40.6595], level: 'intermediate', tags: ['lake', 'views', 'long'],
    blurb: 'Long day up Mill D North to a big alpine bowl under the Wasatch Crest.',
    caution: 'The bowl around the lake is avalanche terrain: only go when the forecast is Low.',
  },
  {
    id: 'lake-mary', name: 'Lake Mary from Brighton', area: 'brighton', alsoIn: ['bcc'], trailhead: [-111.5838, 40.5983], trailheadName: 'Brighton Lakes trailhead',
    dest: [-111.5897, 40.5891], level: 'intermediate', tags: ['lake', 'views', 'short'],
    blurb: 'Short, steep climb beside Brighton resort to Lake Mary under Mount Millicent.',
    caution: 'Avalanche paths come down to the lake from Millicent and Wolverine. Respect Brighton\'s uphill policy.',
  },
  {
    id: 'twin-lakes', name: 'Twin Lakes Reservoir from Brighton', area: 'brighton', alsoIn: ['bcc'], trailhead: [-111.5838, 40.5983], trailheadName: 'Brighton Lakes trailhead',
    dest: [-111.6005, 40.5971], level: 'intermediate', tags: ['lake', 'views'],
    blurb: 'Up past Brighton to Twin Lakes, the gateway to Wolverine Cirque.',
    caution: 'Steep slopes of Wolverine and Tuscarora above: watch the exposure line.',
  },
]

export type AskRequest = {
  text: string
  level: Level
  area: Area | null
  maxClimbFt: number | null
  minClimbFt: number | null
  maxMiles: number | null
  wants: ('lake' | 'trees' | 'meadow' | 'views')[]
  day: 0 | 1
  /** Wanted length of the whole outing, hours (laps are added to reach it). */
  targetHours: number | null
  /** Munter rates if the request says how fit / good the group is. */
  climbRate: number | null
  descentRate: number | null
  /** Wants steeper (but still non-avalanche) skiing near the route. */
  fun: boolean
  /** Requested start and finish, minutes after midnight (finish can be a range). */
  startMin: number | null
  endMin: number | null
  endMaxMin: number | null
  /** Don't plan past this many hours ("under 3 hours", or a finish window). */
  maxHours: number | null
  /** Only tours from this trailhead (its name), from the filters. */
  from?: string | null
  understood: string[]
}

/** Read a plain-language request: level, area, length, what you'd like to see, which day. */
export function parseRequest(text: string, now = new Date()): AskRequest {
  const t = text.toLowerCase()
  const understood: string[] = []
  let level: Level = 'intermediate'
  if (/beginner|intro|first|new to|safe|easy|mellow|low.?angle|gentle|familiar|learn|cautious|conservative/.test(t)) level = 'beginner'
  else if (/advanced|expert|steep|big lines?|couloir|chute/.test(t)) level = 'advanced'
  understood.push(`${level} level`)

  let area: Area | null = null
  if (/brighton|solitude|silver lake/.test(t)) area = 'brighton'
  else if (/big cottonwood|\bbcc\b|big cotton/.test(t)) area = 'bcc'
  else if (/little cottonwood|\blcc\b|alta|snowbird/.test(t)) area = 'lcc'
  else if (/millcreek|mill creek/.test(t)) area = 'millcreek'
  else if (/park city|pc ridge/.test(t)) area = 'parkcity'
  if (area) understood.push(AREA_NAMES[area])

  let maxClimbFt: number | null = null, minClimbFt: number | null = null, maxMiles: number | null = null
  const ft = t.match(/(\d[\d,]*)\s*(?:ft|feet|foot|')\b/)
  if (ft) {
    const n = Number(ft[1].replace(/,/g, ''))
    if (/(?:at least|more than|over|minimum(?: of)?)\s*$/.test(t.slice(0, ft.index))) { minClimbFt = n; understood.push(`at least ${n.toLocaleString()} ft of climbing`) }
    else { maxClimbFt = n; understood.push(`about ${n.toLocaleString()} ft of climbing`) }
  }
  const mi = t.match(/(\d+(?:\.\d+)?)\s*(?:mi|mile|miles)\b/)
  if (mi) { maxMiles = Number(mi[1]); understood.push(`up to ${maxMiles} mi each way`) }
  if (!ft && /short|quick|half.?day|couple (?:of )?hours|morning|easy day/.test(t)) { maxClimbFt = 1200; understood.push('a short tour') }
  // Not 'along', 'no longer than' or 'not too long'.
  const t2 = t.replace(/\b(?:no|not|nothing|isn['’]?t)\s+(?:(?:too|that|so|as|very)\s+)?long(?:er)?\b|\bas long as\b/g, ' ')
  if (!ft && /\blong(?:er)?\b|big day|full.?day|all.?day/.test(t2)) { minClimbFt = 1500; understood.push('a long day') }

  const wants: AskRequest['wants'] = []
  if (/lake/.test(t)) wants.push('lake')
  if (/tree|forest|glade/.test(t)) wants.push('trees')
  if (/meadow|open/.test(t)) wants.push('meadow')
  if (/view|summit|peak|ridge/.test(t)) wants.push('views')
  if (wants.length) understood.push(`wants ${wants.join(', ')}`)

  let targetHours: number | null = null, limitH: number | null = null
  const hrs = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)?\s*(\d+(?:\.\d+)?)?\s*(?:h|hr|hrs|hour|hours)\b/)
  if (hrs) {
    const a = Number(hrs[1]), b = hrs[2] ? Number(hrs[2]) : null
    const most = /(?:under|less than|(?:no|not) (?:more|longer) than|shorter than|at most|up to|within|max(?:imum)?(?: of)?)\s*(?:about|around)?\s*$/.test(t.slice(0, hrs.index))
      || /^\s*(?:max\b|maximum|at most|or less|or under|tops)/.test(t.slice(hrs.index! + hrs[0].length))
    if (most) { limitH = b ?? a; understood.push(`no more than ${limitH} h out`) }
    else if (b != null && b > a) { targetHours = a; limitH = b; understood.push(`${a}–${b} h out`) }
    else { targetHours = a; understood.push(`at least ${a} h out`) }
  }
  else if (/half.?day/.test(t)) { targetHours = 3.5; understood.push('half a day') }
  else if (/full.?day|all.?day/.test(t)) { targetHours = 6; understood.push('a full day') }

  let climbRate: number | null = null, descentRate: number | null = null
  if (/\bfit\b|good shape|\bin shape|aerobic|strong|\bfast\b/.test(t)) { climbRate = 5; understood.push('fit group (faster climbing)') }
  else if (/slow|out of shape|unfit|easy pace/.test(t)) { climbRate = 3; understood.push('relaxed pace') }
  if (/good skiers?|strong skiers?|expert skiers?|ski well/.test(t)) { descentRate = 12; understood.push('good skiers') }

  // A clock time, not a length ("a good 5 hour tour", "back in 3 miles").
  const T = '(noon|midday|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)(?![\\d:,.]*\\d|\\s*(?:-|to)?\\s*\\d*\\s*(?:h|hrs?|hours?|mi|miles?|ft|feet|foot|laps?)\\b)'
  const sm = t.match(new RegExp(`\\b(?:start(?:ing|s)?|leav(?:e|ing)|begin(?:ning)?|head(?:ing)? out|go(?:ing)?)\\b\\s*(?:at|around|about|by|near|~)?\\s*${T}`))
  const em = t.match(new RegExp(`\\b(?:end(?:ing)?|finish(?:ed|ing)?|done|back|wrap(?:ping)?)\\b\\s*(?:up\\s*)?(?:at|around|about|by|near|~)?\\s*${T}(?:\\s*(?:-|–|to|or)\\s*${T})?`))
  const startMin = sm ? clockMin(sm[1], false) : null
  const endMin = em ? clockMin(em[1], true) : null
  const endMaxMin = em?.[2] ? clockMin(em[2], true) : endMin
  let maxHours: number | null = null
  if (startMin != null) understood.push(`start ${fmtMin(startMin)}`)
  if (endMin != null) understood.push(`finish ${fmtMin(endMin)}${endMaxMin !== endMin ? `–${fmtMin(endMaxMin!)}` : ''}`)
  if (startMin != null && endMin != null && endMin > startMin) {
    targetHours = (endMin - startMin) / 60
    maxHours = ((endMaxMin ?? endMin) - startMin) / 60
  }
  maxHours ??= limitH

  const fun = /good skiers?|strong skiers?|steeper|more fun|\bfun\b|not (?:so |too )?mellow|playful|pitch|faces?\b/.test(t)
  if (fun) understood.push('steeper safe faces where possible')

  let day: 0 | 1 = now.getHours() >= 15 ? 1 : 0
  if (/tomorrow|tmr|tmrw/.test(t)) day = 1
  else if (/today|this morning|\bnow\b/.test(t)) day = 0
  understood.push(day ? 'tomorrow' : 'today')

  return { text, level, area, maxClimbFt, minClimbFt, maxMiles, wants, day, targetHours, climbRate, descentRate, fun, startMin, endMin, endMaxMin, maxHours, understood }
}

/** "noon", "12", "3:30", "4pm" → minutes after midnight. Bare 1–7 o'clock means afternoon. */
function clockMin(s: string, laterInDay: boolean): number {
  if (/noon|midday/.test(s)) return 12 * 60
  const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/)!
  let h = Number(m[1]) % 24
  const min = Number(m[2] ?? 0)
  if (m[3] === 'pm' && h < 12) h += 12
  else if (m[3] === 'am' && h === 12) h = 0
  else if (!m[3] && h >= 1 && h <= (laterInDay ? 9 : 7)) h += 12
  return h * 60 + min
}
const fmtMin = (m: number) => new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** Laps needed to reach the target, without going past the window. */
function fitLaps(baseH: number, lapH: number, r: AskRequest) {
  if (!r.targetHours || baseH >= r.targetHours) return 0
  let n = Math.ceil((r.targetHours - baseH) / lapH)
  if (r.maxHours != null) while (n > 0 && baseH + n * lapH > r.maxHours + 0.05) n--
  return n
}

/** A tour past the longest time asked for ranks lower and says so. */
export function overMax(totalH: number, r: Pick<AskRequest, 'maxHours'>) {
  if (r.maxHours == null || totalH <= r.maxHours + 0.05) return null
  return { penalty: 20 + (totalH - r.maxHours) * 10, note: `Longer than you asked for (about ${totalH.toFixed(1)} h).` }
}

const LEVEL_RANK: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 }

/** Quick pre-score from the catalog alone, before routing. */
/** Trailheads in the catalog, for the "Start from" filter. */
export const TRAILHEADS = [...new Map(CATALOG.map((c) => [c.trailheadName, { name: c.trailheadName, area: c.area, at: c.trailhead }])).values()]

function preScore(c: CatalogTour, r: AskRequest) {
  let s = 0
  if (r.from && c.trailheadName !== r.from) return -1000
  if (r.area) s += c.area === r.area || c.alsoIn?.includes(r.area) ? 40 : -100
  const diff = LEVEL_RANK[c.level] - LEVEL_RANK[r.level]
  s += diff > 0 ? -35 * diff : diff < 0 ? -8 : 25
  for (const w of r.wants) if (c.tags.includes(w)) s += 8
  if (r.maxClimbFt != null && c.tags.includes('short')) s += 10
  if (r.maxClimbFt != null && c.tags.includes('long')) s -= 25
  if (r.minClimbFt != null && c.tags.includes('long')) s += 15
  if (r.minClimbFt != null && c.tags.includes('short')) s -= 10
  return s
}

export type Lap = {
  /** Lap section of the path: indices into analysis.samples, bottom → top. */
  from: number
  to: number
  vertM: number
  lengthM: number
  hours: number
}

export type Candidate = {
  tour: CatalogTour
  path: LngLat[]
  analysis: RouteAnalysis
  score: number
  notes: string[]
  /** Time for the basic out-and-back (skin up, transition, ski down), hours. */
  upH: number
  downH: number
  baseH: number
  /** Extra laps to reach the requested time. */
  laps: number
  lap: Lap | null
  totalH: number
  /** Ski descents: the run back down the route, and the lap run if lapping. */
  descents: Descent[]
  lapDescents: Descent[]
  /** Steeper-face plan: skin to the top of a safe face, lap it, ski out. */
  face?: FacePlan
  /** Every leg of the day in order with expected times. */
  itinerary: Itinerary
  /** How it lines up with today's avalanche forecast (when there is one). */
  align?: Alignment
}

/** The whole day as one line with expected times: for playing the plan through. */
export type Itinerary = { samples: RouteSample[]; times: number[] }

type Leg = { samples: RouteSample[]; mode: 'up' | 'down' }

/** Join legs into one line; Munter time per step (climb or ski rate) plus transitions between legs. */
export function buildItinerary(legs: Leg[], climb: number, descend: number, transitionS = 480): Itinerary {
  const samples: RouteSample[] = [], times: number[] = []
  let d = 0, t = 0
  legs.forEach((leg, k) => {
    if (!leg.samples.length) return
    if (k && samples.length) { t += transitionS; samples.push({ ...samples.at(-1)! }); times.push(t) }
    const z = bridgedEle(leg.samples)
    leg.samples.forEach((s, i) => {
      if (i) {
        const p = leg.samples[i - 1]
        const dd = Math.abs(s.d - p.d)
        const dz = z[i] - z[i - 1]
        d += dd
        t += leg.mode === 'up'
          ? ((dd / 1000 + Math.max(0, dz) / 100) / climb) * 3600
          : ((dd / 1000 + Math.max(0, -dz) / 100) / descend) * 3600
      } else if (samples.length) return // first point repeats the previous leg's last
      samples.push({ ...s, d })
      times.push(t)
    })
  })
  return { samples, times }
}

export type FacePlan = {
  face: Face
  /** The face and the ground around it stay under this slope angle. */
  underDeg: number
  approachH: number
  faceSkiH: number
  lapSkinH: number
  exitH: number
  /** Skin track from the bottom of the face back to its top. */
  skinBack: LngLat[]
}

const TRANSITION_H = 10 / 60
const LAP_TRANSITION_H = 7 / 60

/** Munter time for a stretch of samples: climbing it, and skiing it back down. */
function munter(samples: RouteSample[], i: number, j: number, climb: number, descend: number) {
  let up = 0
  const z = bridgedEle(samples)
  for (let k = i + 1; k <= j; k++) {
    const dz = z[k] - z[k - 1]
    if (dz > 0) up += dz
  }
  const units = (samples[j].d - samples[i].d) / 1000 + up / 100
  return { upH: units / climb, downH: units / descend, vertM: up }
}

/**
 * The best stretch to lap: below the high point, out of avalanche terrain and runouts,
 * under 30° for beginner requests, up to ~180 m of vertical.
 */
function findLap(samples: RouteSample[], level: Level, climb: number, descend: number): Lap | null {
  const cap = level === 'beginner' ? 30 : level === 'intermediate' ? 35 : 90
  const ok = (s: RouteSample) => s.exposure === 0 && s.slope != null && s.slope < cap && s.ele != null
  let best: Lap | null = null
  // Try each clean high point as the top, walk down the track while it stays clean.
  for (let top = samples.length - 1; top > 0; top--) {
    if (!ok(samples[top])) continue
    let bot = top
    while (bot > 0 && ok(samples[bot - 1]) && (samples[top].ele! - samples[bot - 1].ele!) < 180) bot--
    const vert = samples[top].ele! - samples[bot].ele!
    if (vert < 40) continue
    if (!best || vert > best.vertM + 10) {
      const m = munter(samples, bot, top, climb, descend)
      best = { from: bot, to: top, vertM: vert, lengthM: samples[top].d - samples[bot].d, hours: m.upH + m.downH + 2 * LAP_TRANSITION_H }
    }
    top = bot // skip past this clean stretch
  }
  return best
}

const FT = 3.28084, MI = 1609.34

/** Route the best catalog matches with the exposure-avoiding router and rank them. */
export async function planTours(r: AskRequest, alpha0: number, defaultClimb: number, defaultDescent: number, onProgress?: (s: string) => void, fc: AvyForecast | null = null) {
  const rules = forecastRules(fc)
  const alpha = alpha0 + rules.alphaBump
  const climbRate = r.climbRate ?? defaultClimb, descentRate = r.descentRate ?? defaultDescent
  const pool = CATALOG.map((c) => ({ c, s: preScore(c, r) })).filter((x) => x.s > -60).sort((a, b) => b.s - a.s).slice(0, 4)
  const out: Candidate[] = []
  for (const { c, s } of pool) {
    onProgress?.(`Routing ${c.name}…`)
    try {
      const res = await findRoute({ alpha, from: c.trailhead, to: c.dest, avoid: 2 })
      const a = await analyseRoute(res.path, alpha, climbRate, descentRate)
      const notes: string[] = []
      let score = s
      const climbFt = a.ascentM * FT, miles = a.distanceM / MI
      if (a.avalancheM > 0) { score -= 60 + (a.avalancheM / 50); notes.push(`${Math.round(a.avalancheM * FT)} ft of the route is in avalanche terrain.`) }
      if (a.exposedM > 0) { score -= 20 + (a.exposedM / 100); notes.push(`${Math.round(a.exposedM * FT)} ft passes below avalanche terrain (runout).`) }
      // Ground that couldn't be checked ranks like avalanche terrain.
      if (a.unknownM > 0) { score -= 60 + (a.unknownM / 50); notes.push(`Avalanche data didn’t load for ${Math.round(a.unknownM * FT)} ft of the route.`) }
      if (r.level === 'beginner' && a.avalancheM + a.exposedM > 0) score -= 30 + a.avalancheM / 5 + a.exposedM / 15
      if (r.maxClimbFt != null && climbFt > r.maxClimbFt * 1.15) { score -= (climbFt - r.maxClimbFt) / 40; notes.push(`More climbing than you asked for (${Math.round(climbFt).toLocaleString()} ft).`) }
      if (r.minClimbFt != null && climbFt < r.minClimbFt) score -= (r.minClimbFt - climbFt) / 60
      if (r.maxMiles != null && miles > r.maxMiles * 1.15) { score -= (miles - r.maxMiles) * 15; notes.push(`Longer than you asked for (${miles.toFixed(1)} mi).`) }
      if (a.maxSlope != null && a.maxSlope >= 30) notes.push(`Steepest step on the skin track: ${Math.round(a.maxSlope)}°.`)
      const S = a.samples
      const m = munter(S, 0, S.length - 1, climbRate, descentRate)
      const baseH = m.upH + m.downH + TRANSITION_H
      let laps = 0, lap: Lap | null = null
      if (r.targetHours && baseH < r.targetHours) {
        lap = findLap(S, r.level, climbRate, descentRate)
        if (lap) laps = fitLaps(baseH, lap.hours, r)
        else { score -= 30; notes.push('No clean section to lap: this tour is shorter than you asked for.') }
        score -= laps * 3
      }
      const totalH = baseH + (lap ? laps * lap.hours : 0)
      if (r.targetHours && totalH > Math.max(r.targetHours * 1.6, r.maxHours ?? 0)) { score -= (totalH - r.targetHours) * 10; notes.push(`Longer than you asked for (about ${totalH.toFixed(1)} h).`) }
      const over = overMax(totalH, r)
      if (over) { score -= over.penalty; if (!notes.some((n) => n.includes(' h).'))) notes.push(over.note) }
      const descents = descentsOf(S, { reverse: true })
      const lapDescents = lap ? descentsOf(S.slice(lap.from, lap.to + 1), { reverse: true }) : []
      const rev = (x: RouteSample[]) => [...x].reverse()
      const legs: Leg[] = [{ samples: S, mode: 'up' }]
      if (lap) for (let k = 0; k < laps; k++) {
        const sec = S.slice(lap.from, lap.to + 1)
        legs.push({ samples: rev(sec), mode: 'down' }, { samples: sec, mode: 'up' })
      }
      legs.push({ samples: rev(S), mode: 'down' })
      const itinerary = buildItinerary(legs, climbRate, descentRate)
      let align: Alignment | undefined
      if (fc) {
        const skied = [...(lap ? rev(S.slice(lap.from, lap.to + 1)) : []), ...rev(S)]
        align = alignRoute(fc, S, skied, { runoutM: a.exposedM, unknownM: a.unknownM })
        score -= align.penalty
      }
      out.push({ tour: c, path: res.path, analysis: a, score, notes, upH: m.upH, downH: m.downH, baseH, laps, lap, totalH, descents, lapDescents, itinerary, align })
    } catch {
      // no route found (e.g. destination boxed in by terrain): skip it
    }
  }
  if (r.fun && !rules.allowFaces) onProgress?.('No steeper faces today: the forecast danger is too high.')
  if (r.fun && rules.allowFaces) {
    const base = [...out].sort((a, b) => b.score - a.score).slice(0, 2)
    for (const b of base) {
      onProgress?.(`Looking for steeper safe faces near ${b.tour.name}…`)
      try {
        const v = await facePlan(b, r, alpha, climbRate, descentRate, fc, rules.faceMax)
        if (v) out.push(v)
      } catch { /* no face plan for this tour */ }
    }
  }
  return out.sort((a, b) => b.score - a.score)
}

const pathUp = (a: RouteAnalysis, climb: number) => munter(a.samples, 0, a.samples.length - 1, climb, 1).upH

/** Build the steeper-face variant of a tour: approach, face laps, exit. */
async function facePlan(b: Candidate, r: AskRequest, alpha: number, climbRate: number, descentRate: number, fc: AvyForecast | null, faceMax: number): Promise<Candidate | null> {
  const underDeg = r.level === 'advanced' ? 45 : faceMax
  const faces = await findFaces(b.path, alpha, { maxSlope: underDeg, radiusM: 1000 })
  for (const face of faces) {
    // Skip faces on today's problem aspects at their elevation (the forecast's "where").
    if (fc) {
      const aLine = await analyseRoute(face.line, alpha, climbRate, descentRate)
      const topFt = Math.max(...aLine.samples.map((s) => s.ele ?? 0)) * 3.28084
      if (fc.problems.some((p) => !p.steepOnly && p.aspects.includes(face.aspect as never) && p.bands.includes(bandOf(topFt)))) continue
      if (fc.prefer.lowAngle && face.maxSlope >= 30) continue
    }
    const [approach, skin, exit] = await Promise.all([
      findRoute({ alpha, from: b.tour.trailhead, to: face.top, avoid: 2 }),
      findRoute({ alpha, from: face.bottom, to: face.top, avoid: 2 }),
      findRoute({ alpha, from: b.tour.trailhead, to: face.bottom, avoid: 2 }),
    ])
    const exitDown = [...exit.path].reverse()
    const display: LngLat[] = [...approach.path, ...face.line.slice(1), ...exitDown.slice(1)]
    const [a, aSkin, aFace, aExit] = await Promise.all([
      analyseRoute(display, alpha, climbRate, descentRate),
      analyseRoute(skin.path, alpha, climbRate, descentRate),
      analyseRoute(face.line, alpha, climbRate, descentRate),
      analyseRoute(exit.path, alpha, climbRate, descentRate),
    ])
    const avyM = a.avalancheM + aSkin.avalancheM, runM = a.exposedM + aSkin.exposedM, unknownM = a.unknownM + aSkin.unknownM
    if (r.level === 'beginner' && avyM + unknownM > 0) continue
    const aApp = await analyseRoute(approach.path, alpha, climbRate, descentRate)
    const approachH = pathUp(aApp, climbRate)
    const faceSkiH = (face.lengthM / 1000 + face.vertM / 100) / descentRate
    const lapSkinH = pathUp(aSkin, climbRate)
    const exitH = munter(aExit.samples, 0, aExit.samples.length - 1, climbRate, descentRate).downH
    const lapH = lapSkinH + faceSkiH + 2 * LAP_TRANSITION_H
    const baseH = approachH + TRANSITION_H + faceSkiH + LAP_TRANSITION_H + exitH
    const laps = fitLaps(baseH, lapH, r)
    const totalH = baseH + laps * lapH
    const notes: string[] = []
    let score = b.score + 25 - laps
    if (avyM > 0) { score -= 60 + avyM / 5; notes.push(`${Math.round(avyM * FT)} ft in avalanche terrain.`) }
    if (unknownM > 0) { score -= 60 + unknownM / 5; notes.push(`Avalanche data didn’t load for ${Math.round(unknownM * FT)} ft.`) }
    if (runM > 0) { score -= 20 + runM / 15; notes.push(`${Math.round(runM * FT)} ft passes below avalanche terrain (runout).`) }
    if (r.targetHours && totalH > Math.max(r.targetHours * 1.6, r.maxHours ?? 0)) score -= (totalH - r.targetHours) * 10
    const over = overMax(totalH, r)
    if (over) { score -= over.penalty; notes.push(over.note) }
    let align: Alignment | undefined
    if (fc) {
      align = alignRoute(fc, a.samples, [...aFace.samples, ...[...aExit.samples].reverse()], { faceAspect: face.aspect, faceMaxSlope: face.maxSlope, runoutM: runM, unknownM })
      if (align.faceBad) continue // this face is on one of today's problem slopes: try the next
      score -= align.penalty
    }
    return {
      align,
      tour: { ...b.tour, id: `${b.tour.id}-face`, name: `${b.tour.name}: steeper laps` },
      path: display, analysis: a, score, notes,
      upH: approachH, downH: exitH, baseH, laps, lap: null, totalH,
      descents: descentsOf(aExit.samples, { reverse: true }),
      lapDescents: descentsOf(aFace.samples),
      face: { face, underDeg, approachH, faceSkiH, lapSkinH, exitH, skinBack: skin.path },
      itinerary: buildItinerary([
        { samples: aApp.samples, mode: 'up' }, { samples: aFace.samples, mode: 'down' },
        ...Array.from({ length: laps }, () => [{ samples: aSkin.samples, mode: 'up' as const }, { samples: aFace.samples, mode: 'down' as const }]).flat(),
        { samples: [...aExit.samples].reverse(), mode: 'down' },
      ], climbRate, descentRate),
    }
  }
  return null
}

export type Briefing = {
  forecast: PointForecast | null
  forecastError: string
  day: Period | null
  night: Period | null
  light: Daylight
  /** Suggested times. */
  start: Date | null
  turnaround: Date | null
  backBy: Date | null
  flags: { level: 'info' | 'warn' | 'stop'; text: string }[]
}

/** Weather, daylight and timing for a tour on the chosen day. */
export async function briefing(c: Candidate, dayOffset: 0 | 1, req?: AskRequest | null, now = new Date()): Promise<Briefing> {
  const [lng, lat] = c.tour.trailhead
  const date = new Date(now); date.setDate(date.getDate() + dayOffset); date.setHours(12, 0, 0, 0)
  const light = daylight(lat, lng, date)
  let forecast: PointForecast | null = null, forecastError = ''
  try { forecast = await fetchPointForecast(lat, lng) } catch (e) { forecastError = (e as Error).message }
  const ymd = date.toLocaleDateString('en-CA')
  const day = forecast?.periods.find((p) => p.isDaytime && new Date(p.start).toLocaleDateString('en-CA') === ymd) ?? null
  const night = forecast?.periods.find((p) => !p.isDaytime && new Date(p.end).toLocaleDateString('en-CA') === ymd) ?? null

  const flags: Briefing['flags'] = []
  const hours = c.totalH
  // Timing: start after first light (a little later when bitterly cold), be back an hour before sunset.
  const cold = day != null && day.temperature <= 15
  let start: Date | null = null, turnaround: Date | null = null, backBy: Date | null = null
  if (req?.startMin != null) {
    // You picked the start: plan forward from it.
    start = new Date(date); start.setHours(0, req.startMin, 0, 0)
    backBy = new Date(start.getTime() + hours * 3.6e6)
    turnaround = new Date(backBy.getTime() - c.downH * 3.6e6)
    if (light.sunset) {
      const ss = light.sunset.getTime()
      if (backBy.getTime() > ss) flags.push({ level: 'stop', text: `You'd finish after sunset (${clockTime(light.sunset)}). Drop a lap or start earlier, and carry headlamps.` })
      else if (backBy.getTime() > ss - 45 * 60_000) flags.push({ level: 'warn', text: `Finishing close to sunset (${clockTime(light.sunset)}): it gets cold and dark fast. Headlamps in every pack.` })
      else flags.push({ level: 'info', text: `Sunset ${clockTime(light.sunset)}: low golden light on the ridges from about ${clockTime(new Date(ss - 45 * 60_000))}. Light fades quickly after that.` })
    }
    if (req.endMaxMin != null) {
      const lim = new Date(date); lim.setHours(0, req.endMaxMin, 0, 0)
      if (backBy.getTime() > lim.getTime() + 5 * 60_000) flags.push({ level: 'warn', text: `This plan runs past ${clockTime(lim)}.` })
    }
  } else if (light.sunrise && light.sunset) {
    backBy = new Date(light.sunset.getTime() - 60 * 60_000)
    start = new Date(light.sunrise.getTime() + (cold ? 60 : 15) * 60_000)
    const descentH = c.downH
    turnaround = new Date(backBy.getTime() - descentH * 3.6e6)
    const latestStart = new Date(backBy.getTime() - hours * 3.6e6 - 30 * 60_000)
    if (latestStart < start) flags.push({ level: 'stop', text: 'This tour takes longer than the usable daylight. Pick a shorter one.' })
    else if (start.getTime() + hours * 3.6e6 > backBy.getTime() - 90 * 60_000) start = new Date(Math.max(light.sunrise.getTime(), latestStart.getTime() - 60 * 60_000))
  }

  if (day) {
    if (day.temperature <= 15) flags.push({ level: 'warn', text: `Very cold: high near ${day.temperature}°F. Extra layers, insulated gloves, a hot drink; keep your phone in an inside pocket.` })
    const wind = Number(day.windSpeed.match(/(\d+)(?!.*\d)/)?.[1] ?? 0)
    if ((day.gustMph ?? 0) >= 30 || wind >= 20) flags.push({ level: 'warn', text: `Windy (${day.windSpeed}${day.gustMph ? `, gusts ${Math.round(day.gustMph)} mph` : ''}): wind loads slopes fast and builds fresh slabs.` })
    if (day.snowIn >= 6) flags.push({ level: 'stop', text: `${day.snowIn.toFixed(0)}" of new snow forecast: avalanche danger rises during and after storms. Stay on the lowest-angle option.` })
    else if (day.snowIn >= 1) flags.push({ level: 'info', text: `Snow showers (${day.snowIn.toFixed(1)}").` })
    if (day.temperature >= 40) flags.push({ level: 'warn', text: 'Warm: wet snow avalanches become likely on sunny slopes by afternoon. Start early and be off steep sunny slopes by midday.' })
  }
  if (forecast && forecast.totals.h72 >= 12) flags.push({ level: 'warn', text: `${forecast.totals.h72.toFixed(0)}" of snow in the next 72 h.` })
  for (const al of forecast?.alerts ?? []) flags.push({ level: /avalanche|winter storm|blizzard/i.test(al.event) ? 'stop' : 'warn', text: al.headline || al.event })
  return { forecast, forecastError, day, night, light, start, turnaround, backBy, flags }
}

export const UAC_URL = 'https://utahavalanchecenter.org/forecast/salt-lake'
