import { useRef } from 'react'
import type { RouteSample } from '../lib/route'
import { slopeColorCss } from '../lib/route'
import { EXPOSURE_LINE_COLORS } from '../lib/tourLayer'

const FT = 3.28084
const MI = 1609.34

/**
 * Elevation over distance. The area under the line is coloured by the slope angle of the
 * ground at each step; the strip underneath shows avalanche exposure. Drag across it to
 * move a marker along the route on the map.
 */
export function RouteProfile({ samples, cursor, onCursor }: {
  samples: RouteSample[]
  cursor?: number | null
  onCursor?: (i: number | null) => void
}) {
  const ref = useRef<SVGSVGElement>(null)
  const pts = samples.filter((s) => s.ele != null)
  if (pts.length < 2) return null
  const W = 360, H = 150, L = 38, R = 6, T = 10, STRIP = 7
  const base = H - 24 - STRIP
  const d1 = samples.at(-1)!.d
  const eles = pts.map((s) => s.ele! * FT)
  const lo = Math.min(...eles), hi = Math.max(...eles)
  const pad = Math.max(50, (hi - lo) * 0.08)
  const ylo = lo - pad, yhi = hi + pad
  const x = (d: number) => L + (d / Math.max(1, d1)) * (W - L - R)
  const y = (e: number) => T + (1 - (e * FT - ylo) / Math.max(1, yhi - ylo)) * (base - T)
  const line = pts.map((s, i) => `${i ? 'L' : 'M'}${x(s.d).toFixed(1)},${y(s.ele!).toFixed(1)}`).join('')
  const miles = d1 / MI
  const tickStep = miles > 8 ? 2 : miles > 3 ? 1 : miles > 1.2 ? 0.5 : 0.25
  const ticks = Array.from({ length: Math.floor(miles / tickStep) + 1 }, (_, i) => i * tickStep)
  const cur = cursor != null ? samples[cursor] : null

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r || !onCursor) return
    const d = ((clientX - r.left) / r.width * W - L) / (W - L - R) * d1
    let best = 0
    for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i].d - d) < Math.abs(samples[best].d - d)) best = i
    onCursor(best)
  }

  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="profile route-profile" role="img" aria-label="Elevation and slope profile"
      onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); pick(e.clientX) }}
      onPointerMove={(e) => { if (e.buttons || e.pointerType === 'mouse') pick(e.clientX) }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') onCursor?.(null) }}>
      {[0, 0.5, 1].map((f) => {
        const e = ylo + pad + f * (hi - lo)
        const yy = T + (1 - (e - ylo) / (yhi - ylo)) * (base - T)
        return (
          <g key={f}>
            <line x1={L} x2={W - R} y1={yy} y2={yy} stroke="#e2e8f0" strokeWidth={0.6} />
            <text x={L - 4} y={yy + 3} className="ax" textAnchor="end">{Math.round(e).toLocaleString()}′</text>
          </g>
        )
      })}
      {samples.map((s, i) => {
        if (i === 0 || s.ele == null || samples[i - 1].ele == null) return null
        const x0 = x(samples[i - 1].d), x1 = x(s.d)
        return (
          <path key={i} d={`M${x0},${y(samples[i - 1].ele!)}L${x1},${y(s.ele)}L${x1},${base}L${x0},${base}Z`}
            fill={slopeColorCss(s.slope != null && s.slope >= 27 ? s.slope : null)} opacity={s.slope != null && s.slope >= 27 ? 0.85 : 0.18} />
        )
      })}
      <path d={line} fill="none" stroke="#0f172a" strokeWidth={1.6} strokeLinejoin="round" />
      {samples.map((s, i) => i > 0 && s.exposure ? (
        <rect key={`e${i}`} x={x(samples[i - 1].d)} y={base + 3} width={Math.max(0.8, x(s.d) - x(samples[i - 1].d))} height={STRIP}
          fill={EXPOSURE_LINE_COLORS[s.exposure]} />
      ) : null)}
      <rect x={L} y={base + 3} width={W - L - R} height={STRIP} fill="none" stroke="#e2e8f0" strokeWidth={0.6} />
      {ticks.map((m) => (
        <text key={m} x={x(m * MI)} y={H - 6} className="ax" textAnchor="middle">{m === 0 ? '0' : `${m} mi`}</text>
      ))}
      {cur && cur.ele != null && (
        <g pointerEvents="none">
          <line x1={x(cur.d)} x2={x(cur.d)} y1={T} y2={base + STRIP + 3} stroke="#0f172a" strokeWidth={1} strokeDasharray="3 2" />
          <circle cx={x(cur.d)} cy={y(cur.ele)} r={4} fill="#0f172a" stroke="#fff" strokeWidth={1.5} />
        </g>
      )}
    </svg>
  )
}

export function sampleReadout(s: RouteSample | null) {
  if (!s) return null
  const exp = ['clear of avalanche terrain', 'below avalanche terrain', 'in avalanche terrain'][s.exposure]
  return `${(s.d / MI).toFixed(2)} mi · ${s.ele != null ? Math.round(s.ele * FT).toLocaleString() + '′' : '–'}${s.slope != null ? ` · ${s.slope.toFixed(0)}°` : ''} · ${exp}`
}
