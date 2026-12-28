import { useEffect, useState } from 'react'
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { X, LocateFixed } from 'lucide-react'
import { skiFrom } from '../lib/exposure'
import type { DescentResult, DescentTarget, ReachResult } from '../lib/descent'

const FT = 3.28084
const ft = (m: number) => `${Math.round(m * FT).toLocaleString()} ft`
const mi = (m: number) => `${(m / 1609.34).toFixed(m < 1609 ? 2 : 1)} mi`
type Feat = { type: 'Feature'; properties: Record<string, string>; geometry: { type: 'Point'; coordinates: [number, number] } | { type: 'LineString'; coordinates: [number, number][] } }
const EMPTY = { type: 'FeatureCollection' as const, features: [] }
const STATUS = {
  downhill: { label: 'All downhill', cls: 'ok' },
  short: { label: 'Short skate / hike', cls: 'warn' },
  climb: { label: 'Real climb', cls: 'bad' },
}

function ensureLayers(map: MlMap) {
  if (map.getSource('skifrom')) return
  map.addSource('skifrom', { type: 'geojson', data: EMPTY })
  map.addLayer({ id: 'skifrom-casing', type: 'line', source: 'skifrom', filter: ['==', ['get', 'k'], 'reach'],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8, 'line-opacity': 0.9 } })
  map.addLayer({ id: 'skifrom-reach', type: 'line', source: 'skifrom', filter: ['==', ['get', 'k'], 'reach'],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#16a34a', 'line-width': 4.5 } })
  map.addLayer({ id: 'skifrom-fall', type: 'line', source: 'skifrom', filter: ['==', ['get', 'k'], 'fall'],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7c3aed', 'line-width': 3.5, 'line-dasharray': [1.5, 1.2] } })
  map.addLayer({ id: 'skifrom-pts', type: 'circle', source: 'skifrom', filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 7, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5,
      'circle-color': ['match', ['get', 'k'], 'start', '#0f172a', 'glide', '#f59e0b', 'end', '#16a34a', '#7c3aed'] as never,
    } })
}

export function SkiFrom({ map, at, alpha, parking, onClose }: {
  map: MlMap; at: [number, number]; alpha: number; parking: DescentTarget[]; onClose: () => void
}) {
  const [from, setFrom] = useState(at)
  const [res, setRes] = useState<DescentResult | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(true)

  useEffect(() => setFrom(at), [at])
  useEffect(() => {
    let live = true
    setBusy(true); setErr(''); setRes(null); setSel(0)
    skiFrom({ alpha, from, targets: parking })
      .then((r) => { if (live) setRes(r) })
      .catch((e) => { if (live) setErr(String(e.message ?? e)) })
      .finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [from, alpha, parking])

  // Draw fall line, chosen path and markers.
  useEffect(() => {
    ensureLayers(map)
    const feats: Feat[] = [{ type: 'Feature', properties: { k: 'start' }, geometry: { type: 'Point', coordinates: from } }]
    if (res) {
      feats.push({ type: 'Feature', properties: { k: 'fall' }, geometry: { type: 'LineString', coordinates: res.fall.path } })
      if (res.fall.glideStop) feats.push({ type: 'Feature', properties: { k: 'glide' }, geometry: { type: 'Point', coordinates: res.fall.glideStop } })
      const r = res.reach[sel]
      if (r) {
        feats.push({ type: 'Feature', properties: { k: 'reach' }, geometry: { type: 'LineString', coordinates: r.path } })
        feats.push({ type: 'Feature', properties: { k: 'end' }, geometry: { type: 'Point', coordinates: r.path.at(-1)! } })
      }
    }
    ;(map.getSource('skifrom') as GeoJSONSource).setData({ type: 'FeatureCollection', features: feats })
  }, [map, res, sel, from])
  useEffect(() => () => { (map.getSource('skifrom') as GeoJSONSource | undefined)?.setData(EMPTY) }, [map])

  const useGps = () => navigator.geolocation?.getCurrentPosition(
    (p) => { const c: [number, number] = [p.coords.longitude, p.coords.latitude]; setFrom(c); map.easeTo({ center: c }) },
    () => setErr('No GPS fix.'), { enableHighAccuracy: true, timeout: 15000 })

  const f = res?.fall
  return (
    <div className="flycard skicard">
      <div className="fly-head">
        <b>⛷ If you ski down from here</b>
        <span style={{ display: 'flex', gap: 6 }}>
          <button className="icon-btn" onClick={useGps} title="From my location" aria-label="From my location"><LocateFixed size={17} /></button>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </span>
      </div>
      {busy && <p className="muted small">Reading the terrain…</p>}
      {err && <p className="err small">{err}</p>}
      {f && res && (
        <>
          <div className="ski-fall">
            <i className="swatch fall" />
            <div>
              <b>Fall line:</b> drops {ft(res.startElev - f.endElev)} over {mi(f.distM)}
              {f.via.length > 0 && <> via {f.via.slice(0, 3).join(' → ')}</>}
              {f.end === 'pit' ? ', then flattens out' : ', and keeps going past the map edge'}.
              {f.glideStop && <> <span className="warn-text">Glide runs out</span> at the orange dot (skate or walk from there).</>}
              {f.leavesResort && <> <span className="warn-text">Leaves the {res.startResort} boundary.</span></>}
              {f.avyM > 30 && <> <span className="warn-text">Crosses {mi(f.avyM)} of avalanche terrain.</span></>}
              {f.unknownM > 30 && <> <span className="warn-text">Avalanche data didn’t load for {mi(f.unknownM)} of it.</span></>}
            </div>
          </div>
          <div className="ski-list">
            {res.reach.length === 0 && <p className="muted small">No lift base or saved trailhead reachable nearby without a big climb.</p>}
            {res.reach.map((r: ReachResult, i) => (
              <button key={r.kind + r.name} className={`ski-item ${i === sel ? 'on' : ''}`} onClick={() => setSel(i)}>
                <span className={`chip ${STATUS[r.status].cls}`}>{r.status === 'downhill' ? '✓' : r.status === 'short' ? '~' : '↑'}</span>
                <span className="ski-name">
                  <b>{r.kind === 'lift' ? '🚡' : '🅿'} {r.name}{r.resort && r.resort !== res.startResort ? <em> · {r.resort.replace(/ (Mountain )?Resort$| Ski Area$/, '')}</em> : null}</b>
                  <small>
                    {STATUS[r.status].label}{r.climbM > 15 ? ` (${ft(r.climbM)} up)` : ''} · {mi(r.distM)}
                    {r.via.length ? ` · via ${r.via.slice(0, 2).join(', ')}` : ''}
                    {r.avyM > 30 ? ` · ⚠ ${mi(r.avyM)} avalanche terrain` : ''}
                    {r.unknownM > 30 ? ` · ? ${mi(r.unknownM)} not checked for avalanche terrain` : ''}
                  </small>
                  {r.leavesResort && <small className="warn-text">Goes out of bounds: backcountry, no patrol or avalanche control</small>}
                </span>
              </button>
            ))}
          </div>
          {!res.startResort && parking.length === 0 && (
            <p className="muted small">Tip: save your car as a <b>Trailhead / parking</b> waypoint (tap the map → Save waypoint) and this will show whether you can ski back to it.</p>
          )}
          <p className="muted tiny">From terrain and the OpenStreetMap resort map. Cliffs, trees, ropes and closures aren't fully known: follow marked runs and resort boundaries.</p>
        </>
      )}
    </div>
  )
}
