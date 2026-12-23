// "Ask for a tour plan": turn a plain-language request into ranked, smart-routed tours
// with a day briefing (weather, daylight, timing, avalanche reminders). Runs entirely on
// the device: a keyword parser and a small catalog of known tours, routed and checked
// with the same terrain/exposure model as the rest of the app.
import { findRoute } from './exposure'
import { analyseRoute, type LngLat, type RouteAnalysis } from './route'
import { daylight, type Daylight } from './sun'
import { fetchPointForecast, type Period, type PointForecast } from './weather'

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
  if (ft) { maxClimbFt = Number(ft[1].replace(/,/g, '')); understood.push(`about ${maxClimbFt.toLocaleString()} ft of climbing`) }
  const mi = t.match(/(\d+(?:\.\d+)?)\s*(?:mi|mile|miles)\b/)
  if (mi) { maxMiles = Number(mi[1]); understood.push(`up to ${maxMiles} mi each way`) }
  if (!ft && /short|quick|half.?day|couple (?:of )?hours|morning|easy day/.test(t)) { maxClimbFt = 1200; understood.push('a short tour') }
  if (!ft && /long|big day|full.?day|all.?day/.test(t)) { minClimbFt = 1500; understood.push('a long day') }

  const wants: AskRequest['wants'] = []
  if (/lake/.test(t)) wants.push('lake')
  if (/tree|forest|glade/.test(t)) wants.push('trees')
  if (/meadow|open/.test(t)) wants.push('meadow')
  if (/view|summit|peak|ridge/.test(t)) wants.push('views')
  if (wants.length) understood.push(`wants ${wants.join(', ')}`)

  let day: 0 | 1 = now.getHours() >= 15 ? 1 : 0
  if (/tomorrow|tmr|tmrw/.test(t)) day = 1
  else if (/today|this morning|now/.test(t)) day = 0
  understood.push(day ? 'tomorrow' : 'today')

  return { text, level, area, maxClimbFt, minClimbFt, maxMiles, wants, day, understood }
}

const LEVEL_RANK: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 }

/** Quick pre-score from the catalog alone, before routing. */
function preScore(c: CatalogTour, r: AskRequest) {
  let s = 0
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

export type Candidate = {
  tour: CatalogTour
  path: LngLat[]
  analysis: RouteAnalysis
  score: number
  notes: string[]
}

const FT = 3.28084, MI = 1609.34

/** Route the best catalog matches with the exposure-avoiding router and rank them. */
export async function planTours(r: AskRequest, alpha: number, climbRate: number, descentRate: number, onProgress?: (s: string) => void) {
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
      if (r.level === 'beginner' && a.avalancheM + a.exposedM > 0) score -= 40
      if (r.maxClimbFt != null && climbFt > r.maxClimbFt * 1.15) { score -= (climbFt - r.maxClimbFt) / 40; notes.push(`More climbing than you asked for (${Math.round(climbFt).toLocaleString()} ft).`) }
      if (r.minClimbFt != null && climbFt < r.minClimbFt) score -= (r.minClimbFt - climbFt) / 60
      if (r.maxMiles != null && miles > r.maxMiles * 1.15) { score -= (miles - r.maxMiles) * 15; notes.push(`Longer than you asked for (${miles.toFixed(1)} mi).`) }
      if (a.maxSlope != null && a.maxSlope >= 30) notes.push(`Steepest step on the skin track: ${Math.round(a.maxSlope)}°.`)
      out.push({ tour: c, path: res.path, analysis: a, score, notes })
    } catch {
      // no route found (e.g. destination boxed in by terrain): skip it
    }
  }
  return out.sort((a, b) => b.score - a.score)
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
export async function briefing(c: Candidate, dayOffset: 0 | 1, now = new Date()): Promise<Briefing> {
  const [lng, lat] = c.tour.trailhead
  const date = new Date(now); date.setDate(date.getDate() + dayOffset); date.setHours(12, 0, 0, 0)
  const light = daylight(lat, lng, date)
  let forecast: PointForecast | null = null, forecastError = ''
  try { forecast = await fetchPointForecast(lat, lng) } catch (e) { forecastError = (e as Error).message }
  const ymd = date.toLocaleDateString('en-CA')
  const day = forecast?.periods.find((p) => p.isDaytime && new Date(p.start).toLocaleDateString('en-CA') === ymd) ?? null
  const night = forecast?.periods.find((p) => !p.isDaytime && new Date(p.end).toLocaleDateString('en-CA') === ymd) ?? null

  const flags: Briefing['flags'] = []
  const hours = c.analysis.hours
  // Timing: start after first light (a little later when bitterly cold), be back an hour before sunset.
  const cold = day != null && day.temperature <= 15
  let start: Date | null = null, turnaround: Date | null = null, backBy: Date | null = null
  if (light.sunrise && light.sunset) {
    backBy = new Date(light.sunset.getTime() - 60 * 60_000)
    start = new Date(light.sunrise.getTime() + (cold ? 60 : 15) * 60_000)
    const descentH = (c.analysis.distanceM / 1000 + c.analysis.descentM / 100) / c.analysis.descentRate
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
