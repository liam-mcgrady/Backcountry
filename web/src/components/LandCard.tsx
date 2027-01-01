import { useEffect, useState } from 'react'
import { AGENCIES, LAND_NOT_LOADED, landTotals, miles, routeLand, type LandSpan } from '../lib/land'

const MAX_SPANS = 6

/** Who manages the land along a route, and where it crosses private or unknown land. */
export function LandCard({ samples }: { samples: { lng: number; lat: number; d: number }[] }) {
  const [got, setGot] = useState<{ of: typeof samples; spans: LandSpan[] | null } | null>(null)
  useEffect(() => {
    let on = true
    routeLand(samples).then((spans) => { if (on) setGot({ of: samples, spans }) }).catch(() => { if (on) setGot({ of: samples, spans: null }) })
    return () => { on = false }
  }, [samples])
  const cur = got?.of === samples ? got : null
  const spans = cur?.spans ?? []
  const totals = landTotals(spans)
  const missing = cur && !cur.spans ? Infinity : totals.find((t) => t.agency === LAND_NOT_LOADED)?.meters ?? 0
  const priv = spans.filter((s) => s.agency === 0)
  const at = (m: number) => (m / 1609.344).toFixed(1)
  return (
    <div className="hz land">
      <h3>Land on this route</h3>
      {!cur && <p className="muted small">Checking who manages the land…</p>}
      {priv.length > 0 && (
        <div className="hz-item land-priv">
          <b>{miles(priv.reduce((t, s) => t + s.to - s.from, 0))} on private or unknown land</b>
          <div>{priv.slice(0, MAX_SPANS).map((s) => `${miles(s.to - s.from)} at mile ${at(s.from)}`).join(', ')}{priv.length > MAX_SPANS ? `, and ${priv.length - MAX_SPANS} more` : ''}</div>
          <div>Check for a public trail or road easement, or get permission.</div>
        </div>
      )}
      {missing > 0 && <p className="hz-item unknown"><b>Not checked:</b> {Number.isFinite(missing) ? miles(missing) : 'the whole route'}. The land map didn’t load.</p>}
      {cur?.spans && !priv.length && !missing && <p className="hz-item none">All on public or tribal land, going by the map.</p>}
      {totals.some((t) => t.agency > 0 && t.agency !== LAND_NOT_LOADED) && (
        <ul className="land-totals">{totals.filter((t) => t.agency > 0 && t.agency !== LAND_NOT_LOADED).map((t) => (
          <li key={t.agency}><i style={{ background: AGENCIES[t.agency].css }} />{AGENCIES[t.agency].short} <b>{miles(t.meters)}</b></li>
        ))}</ul>
      )}
      {cur && <p className="muted small">From the BLM’s national map. Boundaries can be off, and it isn’t a legal survey. Public land can still be closed or need a permit.</p>}
    </div>
  )
}

export function LandLegend() {
  return (
    <div className="legend">
      <div><i className="land-stripes" />Private or unknown</div>
      {[1, 2, 3, 4, 5, 6].map((k) => <div key={k}><i style={{ background: AGENCIES[k].css }} />{AGENCIES[k].short}</div>)}
      <div className="muted small">Tap the map for others</div>
    </div>
  )
}
