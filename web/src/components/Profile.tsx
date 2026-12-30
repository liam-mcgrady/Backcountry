import type { Tour } from '../lib/tour'
import { EXPOSURE_LINE_COLORS } from '../lib/tourLayer'

/** Elevation (ft) over time, with an exposure strip underneath and heart rate on top. */
export function Profile({ tour }: { tour: Tour }) {
  const pts = tour.points
  const a = tour.analysis
  if (pts.length < 2) return null
  const W = 340, H = 140, PAD = 28, STRIP = 8
  const t0 = pts[0].t, t1 = pts.at(-1)!.t
  const eles = pts.map((p) => (p.ele ?? NaN) * 3.28084)
  const valid = eles.filter((e) => !Number.isNaN(e))
  const lo = Math.min(...valid), hi = Math.max(...valid)
  const x = (t: number) => PAD + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD - 6)
  const y = (e: number) => 8 + (1 - (e - lo) / Math.max(1, hi - lo)) * (H - 30 - STRIP)
  const path = pts.map((p, i) => (Number.isNaN(eles[i]) ? '' : `L${x(p.t).toFixed(1)},${y(eles[i]).toFixed(1)}`)).join('').replace(/^L/, 'M')
  const firstT = pts.find((p) => p.ele != null)?.t ?? t0, lastT = pts.findLast((p) => p.ele != null)?.t ?? t1
  const hrs = pts.map((p) => p.hr ?? NaN)
  const hrValid = hrs.filter((h) => !Number.isNaN(h) && h > 0)
  const hlo = Math.min(...hrValid), hhi = Math.max(...hrValid)
  const yh = (h: number) => 8 + (1 - (h - hlo) / Math.max(1, hhi - hlo)) * (H - 30 - STRIP)
  const hrPath = hrValid.length ? pts.map((p, i) => (Number.isNaN(hrs[i]) ? '' : `L${x(p.t).toFixed(1)},${yh(hrs[i]).toFixed(1)}`)).join('').replace(/^L/, 'M') : ''
  const stripY = H - 20 - STRIP
  const hours = (t1 - t0) / 3.6e6
  const ticks = Array.from({ length: Math.min(8, Math.floor(hours) + 1) }, (_, i) => i * Math.ceil(hours / 6 || 1)).filter((h) => h <= hours)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="profile" role="img" aria-label="Elevation profile">
      {valid.length > 0 && <><text x={2} y={12} className="ax">{Math.round(hi).toLocaleString()}′</text>
      <text x={2} y={stripY - 2} className="ax">{Math.round(lo).toLocaleString()}′</text>
      <path d={`${path}L${x(lastT)},${stripY}L${x(firstT)},${stripY}Z`} fill="#dce8f5" />
      <path d={path} fill="none" stroke="#2d6fb5" strokeWidth={1.6} /></>}
      {hrPath && <path d={hrPath} fill="none" stroke="#e0457b" strokeWidth={0.8} opacity={0.6} />}
      {a && pts.map((p, i) => i > 0 && a.exposure[i] ? (
        <rect key={i} x={x(pts[i - 1].t)} y={stripY + 2} width={Math.max(0.6, x(p.t) - x(pts[i - 1].t))} height={STRIP}
          fill={EXPOSURE_LINE_COLORS[a.exposure[i]]} />
      ) : null)}
      {ticks.map((h) => (
        <text key={h} x={x(t0 + h * 3.6e6)} y={H - 4} className="ax" textAnchor="middle">{h}h</text>
      ))}
    </svg>
  )
}
