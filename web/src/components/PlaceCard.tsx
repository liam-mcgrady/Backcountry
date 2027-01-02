import { useEffect, useRef, useState } from 'react'
import { Marker, type Map as MlMap } from 'maplibre-gl'
import { Download, X } from 'lucide-react'
import { DEFAULT_RUNOUT, exposureAt } from '../lib/exposure'
import { aspectName, queryPoint } from '../lib/terrain'
import { OFFLINE_WORKS, runDownload } from '../lib/offline'
import { areaAround, exposureSummary, inWasatch, planArea, pointsAround, type Place } from '../lib/places'

const MILES = 5
/** Measured average for San Juan satellite, topo and elevation tiles together. */
const MB_PER_TILE = 0.035

/** In the iPhone app, instead of a download that could never be used. */
export function NoOfflineMaps() {
  return (
    <p role="status"><b>Offline maps don’t work in the iPhone app yet.</b> Before you lose signal, open liam-mcgrady.github.io/Backcountry in Safari, add it to your Home Screen, and save your maps there.</p>
  )
}

export function PlaceCard({ map, place, alpha, hidden, longRunout, onLongRunout, onSave, onClose }: {
  map: MlMap; place: Place; alpha: number; hidden: boolean
  longRunout: boolean; onLongRunout: () => void; onSave: () => void; onClose: () => void
}) {
  const [terrain, setTerrain] = useState<{ ft: number; slope: number; aspect: string; exposure: string } | 'none' | null>(null)
  const [dl, setDl] = useState<{ done: number; total: number } | null>(null)
  const [status, setStatus] = useState('')
  const abort = useRef<AbortController | null>(null)
  const [plan] = useState(() => planArea(areaAround(place, MILES)))

  useEffect(() => {
    const m = new Marker({ color: '#e11d48' }).setLngLat([place.lng, place.lat]).addTo(map)
    return () => { m.remove() }
  }, [map, place])
  useEffect(() => () => abort.current?.abort(), [])
  // The Auto runout is set from Utah snowfall, so elsewhere never assume runouts shorter than "long".
  const reach = inWasatch(place) ? alpha : Math.min(alpha, DEFAULT_RUNOUT.alpha)
  useEffect(() => {
    let live = true
    setTerrain(null)
    Promise.all([queryPoint(place.lng, place.lat), Promise.all(pointsAround(place).map(([x, y]) => exposureAt(reach, x, y, true)))])
      .then(([p, classes]) => { if (live) setTerrain({ ft: Math.round(p.elevationM * 3.28084), slope: p.slope, aspect: aspectName(p.aspect), exposure: exposureSummary(classes) }) })
      .catch(() => { if (live) setTerrain('none') })
    return () => { live = false }
  }, [place, reach])

  const save = async () => {
    const ac = new AbortController()
    abort.current = ac
    setStatus(''); setDl({ done: 0, total: plan.urls.length })
    try {
      const r = await runDownload(plan, (done, total) => setDl({ done, total }), ac.signal)
      setStatus(ac.signal.aborted ? 'Stopped. Tap again to finish the rest.'
        : r.failed ? `${r.failed} of ${plan.urls.length} tiles failed, so parts of the map may be blank offline. Tap again to retry them.`
          : `Saved ${MILES} miles in every direction. Test it now: turn on airplane mode and look around.`)
    } catch { setStatus('Couldn’t save the maps. The phone may be out of space.') }
    setDl(null)
  }

  return (
    <div className={hidden ? 'placecard' : 'flycard skicard placecard'} hidden={hidden}>
      <div className="fly-head">
        <b>{place.name}</b>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
      <p className="muted small">{place.detail}</p>
      {place.warn && <p className="small warn-text">{place.warn}</p>}
      {terrain === null && <p className="muted small">Reading the terrain…</p>}
      {terrain === 'none' && <p className="muted small">No terrain data here (offline and not downloaded?)</p>}
      {terrain && terrain !== 'none' && (
        <p className="small">At the pin: <b>{terrain.ft.toLocaleString()} ft</b>, slope <b>{terrain.slope.toFixed(0)}°</b>, facing <b>{terrain.aspect}</b>. Terrain model: <b>{terrain.exposure}</b>. It can miss slide paths.</p>
      )}
      {!inWasatch(place) && (
        <div className="place-note small">
          <b>Outside Utah, some of this app doesn’t apply.</b> Plan’s danger rating, Auto runouts and avalanche history are from Utah.
          Read the local forecast{place.lng > -109.06 && place.lng < -102.04 && place.lat > 36.99 && place.lat < 41.01
            ? <> (<a href="https://avalanche.state.co.us/" target="_blank" rel="noreferrer">CAIC for Colorado</a>)</> : <> (<a href="https://avalanche.org/" target="_blank" rel="noreferrer">avalanche.org</a>)</>}.
          {!longRunout && <button className="link" onClick={onLongRunout}>Show long runouts instead of Auto</button>}
        </div>
      )}
      {dl ? (
        <>
          <div className="progress"><div style={{ width: `${(100 * dl.done) / Math.max(1, dl.total)}%` }} /></div>
          <div className="row"><span className="small">{dl.done.toLocaleString()} of {dl.total.toLocaleString()} tiles. Keep the app open.</span><button onClick={() => abort.current?.abort()}>Cancel</button></div>
        </>
      ) : (
        <div className="row">
          {OFFLINE_WORKS && <button className="primary" onClick={() => void save()}><Download size={15} /> Save {MILES} mi around (~{Math.round((plan.urls.length * MB_PER_TILE) / 10) * 10} MB)</button>}
          <button onClick={onSave}>Save waypoint</button>
        </div>
      )}
      {!OFFLINE_WORKS && <div className="small"><NoOfflineMaps /></div>}
      {status && <p className="small" role="status">{status}</p>}
    </div>
  )
}
