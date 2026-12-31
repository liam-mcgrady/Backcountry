// Sunrise, sunset and civil twilight, computed on the device (NOAA solar equations,
// accurate to about a minute at these latitudes). No network needed.

const rad = Math.PI / 180

function julian(date: Date) {
  return date.getTime() / 86400000 + 2440587.5
}

/** UTC time (ms) when the sun's centre crosses `altitude` degrees on the given day. */
function crossing(date: Date, lat: number, lng: number, altitude: number, rising: boolean): number | null {
  // Day number relative to J2000, at local solar noon.
  const d0 = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12))
  const n = Math.round(julian(d0) - 2451545.0 + 0.0008 + lng / 360) - lng / 360
  const M = (357.5291 + 0.98560028 * n) % 360
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad)
  const λ = (M + C + 180 + 102.9372) % 360
  const transit = 2451545.0 + n + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * λ * rad)
  const δ = Math.asin(Math.sin(λ * rad) * Math.sin(23.4397 * rad))
  const cosH = (Math.sin(altitude * rad) - Math.sin(lat * rad) * Math.sin(δ)) / (Math.cos(lat * rad) * Math.cos(δ))
  if (cosH < -1 || cosH > 1) return null
  const H = Math.acos(cosH) / rad
  const jd = transit + ((rising ? -1 : 1) * H) / 360
  return (jd - 2440587.5) * 86400000
}

export type Daylight = {
  dawn: Date | null // civil twilight begins (sun 6° below horizon)
  sunrise: Date | null
  sunset: Date | null
  dusk: Date | null // civil twilight ends: last usable light without a headlamp
  dayLengthH: number | null
}

export function daylight(lat: number, lng: number, date = new Date()): Daylight {
  const t = (alt: number, rising: boolean) => {
    const v = crossing(date, lat, lng, alt, rising)
    return v == null ? null : new Date(v)
  }
  const sunrise = t(-0.833, true), sunset = t(-0.833, false)
  return {
    dawn: t(-6, true), sunrise, sunset, dusk: t(-6, false),
    dayLengthH: sunrise && sunset ? (sunset.getTime() - sunrise.getTime()) / 3.6e6 : null,
  }
}

export const clockTime = (d: Date | null) => (d ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '–')

/** Latest start that still finishes by last light, or null when that would be the day before. */
export function latestStart(dusk: Date, hours: number): Date | null {
  const start = new Date(dusk.getTime() - hours * 3.6e6)
  const midnight = new Date(dusk)
  midnight.setHours(0, 0, 0, 0)
  return start >= midnight ? start : null
}
