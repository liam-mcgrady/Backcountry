import { ASPECTS, ELEVATION_BANDS, type TerrainFilter } from '../lib/terrain'

// Compass layout for the aspect picker (centre cell empty).
const ROSE: (string | null)[] = ['NW', 'N', 'NE', 'W', null, 'E', 'SW', 'S', 'SE']
const SLOPES = [25, 30, 35, 40]

/**
 * Highlight only the terrain that matches a slope range, aspects and elevation bands,
 * e.g. the problem aspects and elevations from today's avalanche forecast rose.
 */
export function TerrainFilterControls({ value, onChange }: { value: TerrainFilter; onChange: (f: TerrainFilter) => void }) {
  const toggleAspect = (a: string) => onChange({ ...value, aspects: value.aspects ^ (1 << ASPECTS.indexOf(a as (typeof ASPECTS)[number])) })
  return (
    <div className="tfilter">
      <div className="tf-row">
        <div className="rose">
          {ROSE.map((a, i) => a ? (
            <button key={a} className={value.aspects & (1 << ASPECTS.indexOf(a as (typeof ASPECTS)[number])) ? 'on' : ''} onClick={() => toggleAspect(a)}>{a}</button>
          ) : <span key={i} className="rose-c" />)}
        </div>
        <div className="tf-side">
          <span className="muted small">Elevation</span>
          {ELEVATION_BANDS.map((b, i) => (
            <button key={b.id} className={value.bands & (1 << i) ? 'on' : ''} onClick={() => onChange({ ...value, bands: value.bands ^ (1 << i) })}>{b.label}</button>
          ))}
        </div>
      </div>
      <div className="seg small">
        <span className="muted small">Slopes</span>
        {SLOPES.map((m) => (
          <button key={m} className={value.minSlope === m ? 'on' : ''} onClick={() => onChange({ ...value, minSlope: m })}>{m}°+</button>
        ))}
      </div>
      <p className="muted small">
        Set it to today's forecast problem: the aspects and elevations shaded on the avalanche danger rose. Cyan shows every
        slope that matches, so you can see which of your options are in the problem terrain.
      </p>
    </div>
  )
}
