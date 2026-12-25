// Adaptive runout: how far avalanches may run, from how much snow has fallen.
//
// The exposure layer marks ground below avalanche terrain out to a runout angle ("alpha":
// the angle from a slide path's top to where debris stops). Longer runouts = smaller alpha.
// Fresh, deep snow makes larger, longer-running slides more likely, so this picks alpha from
// recent snowfall at Wasatch snow-study stations (NWS co-op reports via the Iowa Environmental
// Mesonet) plus the next 24 h forecast snowfall (NWS). It's a rule of thumb on top of a terrain
// model, not an avalanche forecast: read the UAC forecast for the real danger.

export type SnowRunout = {
  alpha: number
  newIn: number // last 3 days, inches (station average)
  depthIn: number | null
  forecastIn: number | null // next 24 h
  stations: { name: string; newIn: number; depthIn: number | null; date: string }[]
  reason: string
  at: number
}

const STATIONS = [
  { id: 'ATAU1', name: 'Alta' },
  { id: 'PKCU1', name: 'Brighton (Silver Lake)' },
]
const GRID = 'https://api.weather.gov/gridpoints/SLC/110,167' // around Brighton / upper Big Cottonwood
const KEY = 'backcountry.snowRunout.v1'

async function station(id: string, name: string) {
  const now = new Date()
  const months = [now, new Date(now.getFullYear(), now.getMonth() - 1, 15)]
  const rows: { date: string; snow: number | null; snowd: number | null }[] = []
  for (const d of months) {
    const r = await fetch(`https://mesonet.agron.iastate.edu/api/1/daily.json?station=${id}&network=UT_COOP&year=${d.getFullYear()}&month=${d.getMonth() + 1}`)
    if (r.ok) rows.push(...(await r.json()).data)
  }
  const obs = rows.filter((x) => x.snow != null || x.snowd != null).sort((a, b) => a.date.localeCompare(b.date))
  if (!obs.length) return null
  const last = obs[obs.length - 1]
  // Only trust reports from the last 3 days.
  if ((Date.now() - new Date(last.date + 'T12:00:00').getTime()) / 864e5 > 3.5) return null
  const cutoff = new Date(new Date(last.date + 'T12:00:00').getTime() - 2 * 864e5).toISOString().slice(0, 10)
  const newIn = obs.filter((x) => x.date >= cutoff).reduce((t, x) => t + (x.snow && x.snow > 0.01 ? x.snow : 0), 0)
  return { name, newIn, depthIn: last.snowd, date: last.date }
}

async function forecast24(): Promise<number | null> {
  const r = await fetch(GRID, { headers: { Accept: 'application/geo+json' } })
  if (!r.ok) return null
  const v = (await r.json()).properties?.snowfallAmount?.values as { validTime: string; value: number | null }[] | undefined
  if (!v) return null
  const end = Date.now() + 24 * 3600e3
  let mm = 0
  for (const x of v) { const t = new Date(x.validTime.split('/')[0]).getTime(); if (t >= Date.now() - 3600e3 && t < end) mm += x.value ?? 0 }
  return mm / 25.4
}

/** The rule: alpha 24° (typical) with little new snow, down to 17° (extreme) after a big cycle. */
export function alphaFor(newIn: number, depthIn: number | null, forecastIn: number | null) {
  const load = newIn + 0.7 * (forecastIn ?? 0)
  let a = 24 - Math.min(7, load / 5) // about 1° longer per 5" of new snow
  if (depthIn != null && depthIn < 30) a += 1 // thin snowpack: rough ground stops slides sooner
  if (depthIn != null && depthIn > 80) a -= 0.5 // deep, smooth snowpack: slides run farther
  return Math.round(Math.max(17, Math.min(25, a)))
}

export function cachedSnowRunout(): SnowRunout | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) || 'null') as SnowRunout | null; return v && Date.now() - v.at < 6 * 3600e3 ? v : null } catch { return null }
}

export async function loadSnowRunout(): Promise<SnowRunout | null> {
  const c = cachedSnowRunout()
  if (c) return c
  const st = (await Promise.all(STATIONS.map((s) => station(s.id, s.name).catch(() => null)))).filter((x): x is NonNullable<typeof x> => !!x)
  if (!st.length) return null
  const fc = await forecast24().catch(() => null)
  const newIn = st.reduce((t, x) => t + x.newIn, 0) / st.length
  const ds = st.map((x) => x.depthIn).filter((x): x is number => x != null)
  const depthIn = ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : null
  const alpha = alphaFor(newIn, depthIn, fc)
  const size = alpha >= 23 ? 'typical' : alpha >= 20 ? 'longer than usual' : 'very long'
  const reason = `${Math.round(newIn)}″ new snow in 3 days${depthIn != null ? `, ${Math.round(depthIn)}″ on the ground` : ''}${fc && fc >= 1 ? `, ${Math.round(fc)}″ more forecast in 24 h` : ''} → ${size} runouts (${alpha}°)`
  const v: SnowRunout = { alpha, newIn, depthIn, forecastIn: fc, stations: st, reason, at: Date.now() }
  localStorage.setItem(KEY, JSON.stringify(v))
  return v
}
