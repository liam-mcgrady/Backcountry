// Today's avalanche forecast, turned into rules the tour planner can follow.
//
// Where it comes from, in order:
//  1. A forecast pasted or typed into the app (kept on this device for that day).
//  2. data/forecast.json: a forecast summary saved with the app for a given day.
//  3. The official rating from the National Avalanche Center's public API (avalanche.org),
//     fetched live: rating only, no problem details.
// Both are plain text read by the same parser, so it doesn't depend on the feed's layout.
// The parser is keyword-based and deliberately cautious: anything it can't place widens
// the rules (all aspects, all elevations) rather than narrowing them.
import { aspectName } from './terrain'
import type { RouteSample } from './route'

export const RATINGS = ['low', 'moderate', 'considerable', 'high', 'extreme'] as const
export type Rating = 0 | 1 | 2 | 3 | 4
export const RATING_NAMES = ['Low', 'Moderate', 'Considerable', 'High', 'Extreme']
export const RATING_COLORS = ['#4db848', '#fff200', '#f7941e', '#ed1c24', '#231f20']

export const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const
export type Aspect = typeof ASPECTS[number]
export type Band = 'low' | 'mid' | 'upper'
/** UAC Salt Lake elevation bands, ft. */
export const BAND_FT: Record<Band, [number, number]> = { low: [0, 8000], mid: [8000, 9500], upper: [9500, 99999] }
export const bandOf = (ft: number): Band => (ft < 8000 ? 'low' : ft < 9500 ? 'mid' : 'upper')

export type ProblemKind = 'persistent' | 'wind' | 'storm' | 'loose-dry' | 'wet' | 'cornice' | 'unknown'
export const PROBLEM_NAMES: Record<ProblemKind, string> = {
  persistent: 'Buried weak layer', wind: 'Wind slabs', storm: 'Storm slabs', 'loose-dry': 'Loose snow', wet: 'Wet snow', cornice: 'Cornices', unknown: 'Avalanche problems (details not loaded)',
}

export type Problem = {
  kind: ProblemKind
  aspects: Aspect[]
  bands: Band[]
  /** Only on steep slopes (loose snow), i.e. matters where the slope is near avalanche angle. */
  steepOnly: boolean
}

export type AvyForecast = {
  /** Day it applies to, YYYY-MM-DD (Mountain time). */
  date: string
  source: 'uac' | 'manual' | 'pasted' | 'nac'
  issued?: string
  /** The official rating published to avalanche.org, when it was fetched. */
  official?: { rating: Rating; issued: string }
  /** Rating by elevation: either explicit bands or one overall rating. */
  bands: { minFt: number; maxFt: number; rating: Rating }[]
  overall: Rating
  problems: Problem[]
  /** Forecaster's advice the planner can act on. */
  prefer: { sunny: boolean; lowAngle: boolean; sheltered: boolean }
  uncertain: boolean
  windRising: boolean
  text: string
}

const KEY = 'backcountry.avyforecast.v1'
const KIND_RE: [ProblemKind, RegExp][] = [
  ['persistent', /persistent|weak layer|faceted|facets|depth hoar|buried surface hoar/i],
  ['wind', /wind[ -]?slab|wind[- ]drift|drifts|drifted|wind[- ]loaded/i],
  ['storm', /storm slab|new[- ]snow slab/i],
  ['loose-dry', /loose (?:dry|snow)|sluff/i],
  ['wet', /wet (?:loose|slab|snow|avalanche)/i],
  ['cornice', /cornice/i],
]
// Words match in any case ("North through east facing"); letters only as capitals.
const ASPECT_WORDS: [RegExp, RegExp, Aspect][] = [
  [/\bnorth[- ]?east(?:ern|erly)?\b/gi, /\bNE\b/g, 'NE'], [/\bnorth[- ]?west(?:ern|erly)?\b/gi, /\bNW\b/g, 'NW'],
  [/\bsouth[- ]?east(?:ern|erly)?\b/gi, /\bSE\b/g, 'SE'], [/\bsouth[- ]?west(?:ern|erly)?\b/gi, /\bSW\b/g, 'SW'],
  [/\bnorth(?:ern|erly)?\b/gi, /\bN\b/g, 'N'], [/\beast(?:ern|erly)?\b/gi, /\bE\b/g, 'E'],
  [/\bsouth(?:ern|erly)?\b/gi, /\bS\b/g, 'S'], [/\bwest(?:ern|erly)?\b/gi, /\bW\b/g, 'W'],
]
/** "North Ogden", "South Fork": a capitalised compass word before another name is a place, not an aspect. */
const isPlace = (word: string, after: string) => /^[A-Z][a-z]/.test(word) && /^ (?!Facing|Aspect|Slope|Face|Through|Thru|To\b|And\b)[A-Z][a-z]/.test(after)
const idx = (a: Aspect) => ASPECTS.indexOf(a)

/** Clockwise from a to b inclusive ("north through east to south" = N NE E SE S). */
function arc(a: Aspect, b: Aspect): Aspect[] {
  const out: Aspect[] = []
  for (let i = idx(a); ; i = (i + 1) % 8) { out.push(ASPECTS[i]); if (ASPECTS[i] === b) break }
  return out
}

/** Aspects named in a sentence, with ranges ("north through east to south") expanded. */
function aspectsIn(s: string): Aspect[] {
  if (/\b(?:all|every|any) aspects?\b|\bon all slopes\b/i.test(s)) return [...ASPECTS]
  // Leave out wind directions ("northwest winds") and compass words used as place names.
  const clean = s.replace(/\b(north|south|east|west|north[- ]?(?:east|west)|south[- ]?(?:east|west))(?:erly)?\s+winds?\b/gi, ' ')
  const hits: { i: number; a: Aspect }[] = []
  let masked = clean
  for (const [words, letters, a] of ASPECT_WORDS) {
    for (const re of [words, letters]) {
      masked = masked.replace(re, (m, off: number) => {
        if (!isPlace(m, clean.slice(off + m.length, off + m.length + 12))) hits.push({ i: off, a })
        return ' '.repeat(m.length)
      })
    }
  }
  hits.sort((x, y) => x.i - y.i)
  const out = new Set<Aspect>()
  for (let k = 0; k < hits.length; k++) {
    const h = hits[k], next = hits[k + 1]
    if (next && /^\s*(?:through|thru|to|-|–|around to)\s*$/i.test(clean.slice(h.i, next.i).replace(/^\S+/, ''))) {
      // "north through east to south": chain the whole range.
      let end = k + 1
      while (hits[end + 1] && /^\s*(?:through|thru|to|-|–|and)\s*$/i.test(clean.slice(hits[end].i, hits[end + 1].i).replace(/^\S+/, ''))) end++
      const path = hits.slice(k, end + 1).map((x) => x.a)
      for (let p = 0; p < path.length - 1; p++) arc(path[p], path[p + 1]).forEach((a) => out.add(a))
      k = end
    } else {
      out.add(h.a)
      // "north-facing" / "northerly" slopes in general include the neighbours.
      if (/^(?:north|south|east|west)(?:erly|-facing| facing)/i.test(clean.slice(h.i, h.i + 14)) && h.a.length === 1) {
        out.add(ASPECTS[(idx(h.a) + 7) % 8]); out.add(ASPECTS[(idx(h.a) + 1) % 8])
      }
    }
  }
  return [...out]
}

function bandsIn(s: string): Band[] {
  if (/\b(?:all|every|any) elevations?\b/i.test(s)) return ['low', 'mid', 'upper']
  const out = new Set<Band>()
  if (/\bupper\b|\bhigh(?:er)? elevations?\b|\bup high\b|\balpine\b/i.test(s)) out.add('upper')
  if (/\bmid(?:dle|-)?\s*(?:and upper\s*)?(?:elevations?)?\b|\bmid\b/i.test(s)) out.add('mid')
  if (/\blow(?:er)? elevations?\b|\blow and mid\b/i.test(s)) out.add('low')
  const above = s.match(/above\s+(\d{1,2},?\d{3})\s*(?:ft|feet|')/i)
  if (above) { const f = +above[1].replace(',', ''); (['low', 'mid', 'upper'] as Band[]).filter((b) => BAND_FT[b][1] > f).forEach((b) => out.add(b)) }
  const below = s.match(/below\s+(\d{1,2},?\d{3})\s*(?:ft|feet|')/i)
  if (below) { const f = +below[1].replace(',', ''); (['low', 'mid', 'upper'] as Band[]).filter((b) => BAND_FT[b][0] < f).forEach((b) => out.add(b)) }
  return [...out]
}

const ratingOf = (w: string) => RATINGS.indexOf(w.toLowerCase() as typeof RATINGS[number]) as Rating

function mtDate(d = new Date()) {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Denver' }) // YYYY-MM-DD
}

/** Read forecast text (the UAC feed's text fields, or a pasted summary). */
export function parseForecast(text: string, source: AvyForecast['source'], date = mtDate()): AvyForecast {
  const t = text.replace(/\s+/g, ' ')
  const sentences = t.split(/(?<=[.!?])\s+|\s*[•\n]\s*/).filter((s) => s.trim())

  // Ratings by elevation: "MODERATE above 8,000 ft", "LOW below 8,000'".
  const bands: AvyForecast['bands'] = []
  for (const m of t.matchAll(/\b(low|moderate|considerable|high|extreme)\b[^.]{0,40}?\b(above|below)\s+(\d{1,2},?\d{3})\s*(?:ft|feet|')/gi)) {
    const f = +m[3].replace(',', '')
    bands.push(m[2].toLowerCase() === 'above' ? { minFt: f, maxFt: 99999, rating: ratingOf(m[1]) } : { minFt: 0, maxFt: f, rating: ratingOf(m[1]) })
  }
  // Overall: the highest rating said about danger (or the highest band).
  let overall = bands.reduce((m, b) => Math.max(m, b.rating), -1)
  // "The avalanche danger is MODERATE", "CONSIDERABLE avalanche danger": the forecast's own words,
  // so a whole web page (with its danger-scale legend) doesn't read as Extreme. Read even when there
  // are ratings by elevation: "LOW below 8,000 ft" must not hide "the danger is HIGH" up top.
  {
    for (const m of t.matchAll(/\bdanger (?:is|remains|rises to|will be|of)\s+(low|moderate|considerable|high|extreme)\b|\b(low|moderate|considerable|high|extreme)\s+(?:avalanche\s+)?danger\b|\bforecast\b[^.]{0,60}\bis\s+(low|moderate|considerable|high|extreme)\b/gi)) {
      overall = Math.max(overall, ratingOf(m[1] ?? m[2] ?? m[3]))
    }
  }
  if (overall < 0) {
    for (const m of t.matchAll(/\b(low|moderate|considerable|high|extreme)\b/gi)) {
      const near = t.slice(Math.max(0, m.index! - 60), m.index! + 60)
      if (/danger|forecast|rating|avalanche/i.test(near)) overall = Math.max(overall, ratingOf(m[1]))
    }
  }
  if (overall < 0) overall = 1 // couldn't tell: assume at least Moderate

  // Problems: every sentence that names one adds its aspects and elevations.
  const problems = new Map<ProblemKind, { aspects: Set<Aspect>; bands: Set<Band>; steep: boolean; named: boolean }>()
  for (const s of sentences) {
    const advice = /\b(suggest|recommend|stick to|choose|prefer|avoid|best)\b/i.test(s)
    for (const [kind, re] of KIND_RE) {
      if (!re.test(s)) continue
      const p = problems.get(kind) ?? { aspects: new Set(), bands: new Set(), steep: false, named: false }
      if (!advice) {
        aspectsIn(s).forEach((a) => p.aspects.add(a))
        bandsIn(s).forEach((b) => p.bands.add(b))
      }
      if (/\bsteep\b/i.test(s)) p.steep = true
      p.named = true
      problems.set(kind, p)
    }
  }
  // Unplaced aspects or elevations: assume all (cautious).
  const list: Problem[] = [...problems].map(([kind, p]) => ({
    kind,
    aspects: p.aspects.size ? ASPECTS.filter((a) => p.aspects.has(a)) : [...ASPECTS],
    bands: p.bands.size ? (['low', 'mid', 'upper'] as Band[]).filter((b) => p.bands.has(b)) : ['low', 'mid', 'upper'],
    steepOnly: kind === 'loose-dry', // slabs count from 25° even when the text says "steep"
  }))

  return {
    date, source, bands, overall: overall as Rating, problems: list,
    prefer: {
      sunny: /\b(suggest|recommend|stick to|prefer|choose|points? to|better|best)\b[^.]{0,80}\b(sunny|south[- ]facing|solar)\b|\b(sunny|south[- ]facing)\b[^.]{0,40}\b(suggest|recommend|better|best)\b/i.test(t),
      lowAngle: /\blow(?:er)?[- ]angle\b|\bunder 30\b|\bless than 30\b|\bgentle\b/i.test(t),
      sheltered: /\bsheltered\b|\bout of the wind\b|\bwind[- ]protected\b/i.test(t),
    },
    uncertain: /\b(unsure|uncertain|uncertainty|low confidence|not confident|tricky|unknown)\b/i.test(t),
    windRising: /\bwinds?\b[^.]{0,60}\b(increas|stronger|pick(?:ing)? up|rising|ramp)/i.test(t),
    text: text.trim(),
  }
}

/** Danger rating at an elevation (ft). */
export function ratingAt(fc: AvyForecast, ft: number): Rating {
  const b = fc.bands.filter((x) => ft >= x.minFt && ft < x.maxFt)
  return b.length ? (Math.max(...b.map((x) => x.rating)) as Rating) : fc.overall
}

// ---- Storage and loading -----------------------------------------------------------

export function savePasted(text: string): AvyForecast {
  const fc = parseForecast(text, 'pasted')
  localStorage.setItem(KEY, JSON.stringify({ date: fc.date, text }))
  return fc
}
export function clearPasted() { localStorage.removeItem(KEY) }

const NAC_KEY = 'backcountry.nac.v1'
const NAC_URL = 'https://api.avalanche.org/v2/public/products/map-layer/UAC'

/**
 * Today's official Salt Lake danger rating from the National Avalanche Center's public API
 * (avalanche.org), which UAC publishes to. Only the rating: the avalanche problems aren't
 * published there. Cached for offline use while it's valid.
 */
export async function fetchOfficialRating(now = new Date()): Promise<AvyForecast['official'] | null> {
  const valid = (x: { rating: Rating; issued: string; expires: string } | null) =>
    x && now >= new Date(x.issued) && now < new Date(x.expires) ? { rating: x.rating, issued: x.issued } : null
  try {
    const r = await fetch(NAC_URL, { cache: 'no-cache' })
    if (r.ok) {
      const j = await r.json() as { features: { properties: { name: string; danger_level: number; start_date: string | null; end_date: string | null } }[] }
      const z = j.features.find((f) => f.properties.name === 'Salt Lake')?.properties
      if (z && z.danger_level >= 1 && z.start_date && z.end_date) {
        // Times are UTC without a zone mark.
        const x = { rating: (z.danger_level - 1) as Rating, issued: z.start_date + 'Z', expires: z.end_date + 'Z' }
        localStorage.setItem(NAC_KEY, JSON.stringify(x))
        return valid(x)
      }
    }
  } catch { /* offline: use the cached one */ }
  try { return valid(JSON.parse(localStorage.getItem(NAC_KEY) || 'null')) } catch { return null }
}

/** Forecast text for today: pasted on this device, else the site's forecast.json. */
async function forecastText(today: string): Promise<AvyForecast | null> {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null') as { date: string; text: string } | null
    if (p?.date === today) return parseForecast(p.text, 'pasted', today)
  } catch { /* ignore */ }
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}data/forecast.json`, { cache: 'no-cache' })
    if (!r.ok) return null
    const j = await r.json() as { date: string; source: 'uac' | 'manual'; issued?: string; text: string }
    if (j.date !== today || !j.text) return null
    return { ...parseForecast(j.text, j.source, j.date), issued: j.issued }
  } catch { return null }
}

/**
 * Today's forecast. The official rating (avalanche.org) is fetched automatically; the full
 * forecast (problems, aspects, advice) comes from pasted text or the site's file. If the two
 * disagree, the higher rating wins. With only the rating, every slope counts as a possible
 * problem (no 25°+ skiing anywhere) until the details are added.
 */
export async function loadForecast(now = new Date()): Promise<AvyForecast | null> {
  const today = mtDate(now)
  const [text, official] = await Promise.all([forecastText(today), fetchOfficialRating(now)])
  if (text) {
    if (official && official.rating > text.overall) {
      text.overall = official.rating
      text.bands = text.bands.map((b) => ({ ...b, rating: Math.max(b.rating, official.rating) as Rating }))
    }
    return { ...text, official: official ?? undefined }
  }
  if (!official) return null
  return {
    date: today, source: 'nac', issued: official.issued, official,
    bands: [], overall: official.rating,
    problems: [{ kind: 'unknown', aspects: [...ASPECTS], bands: ['low', 'mid', 'upper'], steepOnly: false }],
    prefer: { sunny: false, lowAngle: false, sheltered: false },
    uncertain: true, windRising: false, text: '',
  }
}

// ---- Applying it to a route ------------------------------------------------------

const FT = 3.28084
/** Slopes this steep are close enough to avalanche angle that a listed problem matters. */
const NEAR_AVY = 25

export type Alignment = {
  ok: boolean
  /** The steeper face is on a problem slope: drop that plan. */
  faceBad: boolean
  /** Penalty added to the plan's score (higher = worse). */
  penalty: number
  lines: { level: 'ok' | 'warn' | 'stop'; text: string }[]
}

const sampleAspect = (s: RouteSample): Aspect | null => (s.aspect == null ? null : aspectName(s.aspect) as Aspect)

/**
 * How a route lines up with the forecast: danger at the elevations it reaches, and any
 * steeper ground (25°+) on the aspects and elevations of today's problems.
 * `skied` = samples you ski down (laps, faces, the run out); `all` = the whole line.
 */
export function alignRoute(fc: AvyForecast, all: RouteSample[], skied: RouteSample[], extra: { faceAspect?: string; faceMaxSlope?: number; runoutM: number; unknownM: number }): Alignment {
  const lines: Alignment['lines'] = []
  let penalty = 0, faceBad = false
  const fmt = (m: number) => Math.round(m * FT).toLocaleString()
  const eles = all.map((s) => (s.ele ?? 0) * FT).filter((x) => x > 0)
  const lo = Math.min(...eles), hi = Math.max(...eles)
  const rLo = ratingAt(fc, lo), rHi = ratingAt(fc, hi)
  const rangeTxt = `${Math.round(lo / 10) * 10 | 0}–${Math.round(hi / 10) * 10 | 0} ft`.replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1,')
  if (!eles.length) lines.push({ level: 'warn', text: `Elevations didn’t load for this route, so this uses the forecast’s highest danger: ${RATING_NAMES[rHi]}.` })
  else lines.push({
    level: rHi >= 2 ? 'warn' : 'ok',
    text: rLo === rHi ? `Route ${rangeTxt}: ${RATING_NAMES[rHi]} danger the whole way.` : `Route ${rangeTxt}: ${RATING_NAMES[rLo]} below ${fc.bands.find((b) => b.maxFt < 99999)?.maxFt.toLocaleString() ?? ''} ft, ${RATING_NAMES[rHi]} above.`,
  })
  if (rHi >= 3) { penalty += 200; lines.push({ level: 'stop', text: `${RATING_NAMES[rHi]} danger: the forecast advises staying off and out from under avalanche terrain entirely. Consider not going.` }) }

  for (const p of fc.problems) {
    const asp = new Set(p.aspects), bnd = new Set(p.bands)
    // "Steep slopes" problems (loose snow) matter at avalanche angle; the rest from 25°.
    const near = p.steepOnly ? 30 : NEAR_AVY
    let steepM = 0, maxS = 0
    for (let i = 1; i < skied.length; i++) {
      const s = skied[i], a = sampleAspect(s)
      if (s.slope == null || s.ele == null || !a) continue
      if (!asp.has(a) || !bnd.has(bandOf(s.ele * FT))) continue
      maxS = Math.max(maxS, s.slope)
      if (s.slope >= near) steepM += Math.abs(s.d - skied[i - 1].d)
    }
    const where = `${p.aspects.length === 8 ? 'all aspects' : p.aspects.join(' ')}, ${p.bands.length === 3 ? 'all elevations' : p.bands.join(' & ')}`
    const faceHit = extra.faceAspect && asp.has(extra.faceAspect as Aspect)
    if (faceHit && (extra.faceMaxSlope ?? 0) >= near) {
      penalty += p.kind === 'persistent' ? 80 : 45
      faceBad = true
      lines.push({ level: 'warn', text: `${PROBLEM_NAMES[p.kind]} (${where}): the steeper face faces ${extra.faceAspect} and reaches ${Math.round(extra.faceMaxSlope!)}°. Skip it today.` })
    } else if (steepM > 15) {
      penalty += (p.kind === 'persistent' ? 40 : 25) + steepM / 10
      lines.push({ level: 'warn', text: `${PROBLEM_NAMES[p.kind]} (${where}): ${fmt(steepM)} ft of ${near}°+ skiing on those slopes (up to ${Math.round(maxS)}°).` })
    } else {
      lines.push({ level: 'ok', text: `${PROBLEM_NAMES[p.kind]} (${where}): ${maxS ? `steepest skiing on those slopes ${Math.round(maxS)}°, under ${near}°.` : 'you don’t ski those slopes.'}` })
    }
  }
  if (extra.unknownM > 0) lines.push({ level: 'warn', text: `Avalanche terrain data didn’t load for ${fmt(extra.unknownM)} ft of this route, so that part isn’t checked.` })
  if (skied.some((s) => s.slope == null)) lines.push({ level: 'warn', text: 'Slope data didn’t load for part of this route, so the slope checks here are incomplete.' })
  if (extra.runoutM > 0) {
    penalty += 10 + extra.runoutM / (fc.overall >= 2 ? 10 : 25)
    const long = fc.overall >= 2 || extra.runoutM * FT > 400
    lines.push({ level: long ? 'warn' : 'ok', text: `${fmt(extra.runoutM)} ft passes below avalanche terrain${long ? ', a long way to be exposed today' : ''}: keep moving, one at a time, don’t stop there.` })
  }
  // Forecaster's advice.
  const skiedAsp = skied.map(sampleAspect).filter(Boolean) as Aspect[]
  const sunnyShare = skiedAsp.length ? skiedAsp.filter((a) => ['SE', 'S', 'SW', 'W'].includes(a)).length / skiedAsp.length : 0
  if (fc.prefer.sunny) {
    penalty -= sunnyShare * 20
    lines.push({ level: sunnyShare >= 0.4 ? 'ok' : 'warn', text: `Forecaster suggests sunny slopes: ${Math.round(sunnyShare * 100)}% of your skiing faces SE–W.` })
  }
  const maxSkied = Math.max(0, ...skied.map((s) => s.slope ?? 0))
  if (fc.prefer.lowAngle) {
    if (maxSkied >= 30) penalty += 40
    lines.push({ level: maxSkied < 30 ? 'ok' : 'warn', text: `Forecaster suggests lower-angle terrain: steepest skiing ${Math.round(maxSkied)}°${maxSkied < 30 ? ', under 30°' : ''}.` })
  }
  if (fc.windRising) lines.push({ level: 'ok', text: 'Wind picks up later: watch for fresh drifts on lee slopes, and finish early if it’s blowing snow.' })
  if (fc.uncertain && fc.source !== 'nac') lines.push({ level: 'ok', text: 'The forecaster is unsure about the weak layer: cracking or collapsing (“whumpfs”) means head for lower-angle ground.' })
  return { ok: !lines.some((l) => l.level === 'stop' || l.level === 'warn'), faceBad, penalty, lines }
}

/** Today's problems this spot is on: its aspect and elevation are listed, and it's steep enough to matter. */
export function problemsAt(fc: AvyForecast, s: RouteSample): Problem[] {
  const a = sampleAspect(s)
  if (!a || s.slope == null || s.ele == null) return []
  const band = bandOf(s.ele * FT)
  return fc.problems.filter((p) => p.kind !== 'unknown' && p.aspects.includes(a) && p.bands.includes(band) && s.slope! >= (p.steepOnly ? 30 : NEAR_AVY))
}

/** Plan-wide rules from the forecast. */
export function forecastRules(fc: AvyForecast | null) {
  if (!fc) return { allowFaces: true, faceMax: 30, alphaBump: 0 }
  return {
    // Considerable or higher, or a weak layer the forecaster is unsure of on steeper ground: no faces.
    allowFaces: fc.overall <= 1,
    faceMax: fc.overall >= 1 && fc.uncertain ? 28 : 30,
    // Longer runouts on Considerable+ days.
    alphaBump: fc.overall >= 2 ? -4 : 0,
  }
}
