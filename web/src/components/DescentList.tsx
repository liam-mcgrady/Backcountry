import { slopeColorCss, type Descent, type Pitch } from '../lib/route'

const FT = 3.28084, MI = 1609.34
const deg = (s: number | null) => (s == null ? '?' : `${Math.round(s)}°`)
const EXPO = ['', 'below avalanche terrain', 'in avalanche terrain', 'avalanche data missing on part of this pitch']

/** Every planned descent, pitch by pitch: ground slope angle, aspect and exposure. */
export function DescentList({ descents, title, laps, note = true, picked, onPick, flag }: {
  descents: Descent[]; title?: string; laps?: number; note?: boolean
  /** Key `${descent}-${pitch}` of the highlighted pitch. */
  picked?: string | null
  onPick?: (key: string | null, p: Pitch | null) => void
  /** Forecast problem this pitch is on, if any (short text). */
  flag?: (p: Pitch) => string | null
}) {
  if (!descents.length) return <p className="muted small">No downhill stretches over 80 ft on this line.</p>
  return (
    <div className="descents">
      {descents.map((d, k) => (
        <div key={k} className="descent">
          <div className="descent-head">
            <b>{title ?? 'Descent'}{descents.length > 1 ? ` ${k + 1}` : ''}{laps ? ` (×${laps + 1})` : ''}</b>
            <span>{Math.round(d.dropM * FT).toLocaleString()}′ down · {(d.lengthM / MI).toFixed(2)} mi · max <b style={{ color: slopeColorCss(d.maxSlope) }}>{deg(d.maxSlope)}</b></span>
          </div>
          <table className="pitches">
            <thead><tr><th>Pitch</th><th>Slope</th><th>Max</th><th>Faces</th><th>Length</th></tr></thead>
            <tbody>
              {d.pitches.map((p, i) => (
                <tr key={i} title={EXPO[p.exposure]}
                  className={[p.exposure ? `x${p.exposure}` : '', onPick ? 'pickable' : '', picked === `${k}-${i}` ? 'picked' : ''].join(' ')}
                  onClick={onPick ? () => onPick(picked === `${k}-${i}` ? null : `${k}-${i}`, picked === `${k}-${i}` ? null : p) : undefined}>
                  <td>{i + 1}{p.exposure ? (p.exposure === 2 ? ' ⚠' : p.exposure === 3 ? ' ?' : ' !') : ''}{flag?.(p) ? <span className="fc-flag" title={flag(p)!}> ⚑</span> : ''}</td>
                  <td><i className="sw" style={{ background: slopeColorCss(p.avgSlope) }} />{deg(p.avgSlope)}</td>
                  <td>{deg(p.maxSlope)}</td>
                  <td>{p.aspect}</td>
                  <td>{Math.round(p.lengthM * FT).toLocaleString()}′</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(() => { const i = picked?.startsWith(`${k}-`) ? +picked.split('-')[1] : -1; const f = i >= 0 && d.pitches[i] && flag?.(d.pitches[i]); return f ? <p className="small fc-flag-note">⚑ Pitch {i + 1}: {f}</p> : null })()}
        </div>
      ))}
      {note && <p className="muted small">
        Ground slope angle under the line from the 10 m terrain model, top to bottom. Avalanches mostly start on slopes of 30° and
        up. ! = passes below steeper slopes (runout), ⚠ = in avalanche terrain, ? = avalanche or slope data didn’t load{flag ? ', ⚑ = on an aspect and elevation in today’s avalanche forecast' : ''}.
        {onPick ? ' Tap a pitch to see it on the map.' : ''}
      </p>}
    </div>
  )
}
