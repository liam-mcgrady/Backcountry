import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import './App.css'
import { BASEMAPS, buildStyle } from './lib/layers'
import { ASPECTS, ASPECT_COLORS, SLOPE_CLASSES, aspectName, queryPoint, registerTerrainProtocols } from './lib/terrain'
import { ZONES, clearOffline, planDownload, runDownload, storageEstimate, type BBox } from './lib/offline'

type Panel = 'none' | 'layers' | 'offline'
const M_TO_FT = 3.28084

// The bundler doesn't place MapLibre's worker next to the main bundle; point at it explicitly.
maplibregl.setWorkerUrl(maplibreWorkerUrl)

export default function App() {
  const mapEl = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)
  const [panel, setPanel] = useState<Panel>('none')
  const [basemap, setBasemap] = useState(BASEMAPS[0].id)
  const [slopeOn, setSlopeOn] = useState(true)
  const [slopeOpacity, setSlopeOpacity] = useState(0.55)
  const [aspectOn, setAspectOn] = useState(false)
  const [hillshadeOn, setHillshadeOn] = useState(false)
  const [terrain3d, setTerrain3d] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)

  useEffect(() => {
    registerTerrainProtocols()
    const map = new maplibregl.Map({
      container: mapEl.current!,
      style: buildStyle(),
      center: [-111.66, 40.6],
      zoom: 11.3,
      maxPitch: 75,
      attributionControl: { compact: true },
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    map.addControl(
      new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }),
      'top-right',
    )
    map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-left')

    const popup = new maplibregl.Popup({ closeButton: true, maxWidth: '240px' })
    map.on('click', async (e: MapMouseEvent) => {
      const { lng, lat } = e.lngLat
      popup.setLngLat(e.lngLat).setHTML('<div class="pt">Reading terrain…</div>').addTo(map)
      try {
        const p = await queryPoint(lng, lat)
        popup.setHTML(
          `<div class="pt"><b>${Math.round(p.elevationM * M_TO_FT).toLocaleString()} ft</b>
           <div>Slope <b>${p.slope.toFixed(0)}°</b> · Aspect <b>${aspectName(p.aspect)}</b> (${p.aspect.toFixed(0)}°)</div>
           <div class="muted">${lat.toFixed(5)}, ${lng.toFixed(5)}</div></div>`,
        )
      } catch {
        popup.setHTML('<div class="pt">No terrain data here (offline and not downloaded?)</div>')
      }
    })

    const up = () => setOnline(true), down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Sync layer state to the map once the style is ready.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      for (const b of BASEMAPS) map.setLayoutProperty(b.id, 'visibility', b.id === basemap ? 'visible' : 'none')
      map.setLayoutProperty('slope', 'visibility', slopeOn ? 'visible' : 'none')
      map.setPaintProperty('slope', 'raster-opacity', slopeOpacity)
      map.setLayoutProperty('aspect', 'visibility', aspectOn ? 'visible' : 'none')
      map.setLayoutProperty('hillshade', 'visibility', hillshadeOn ? 'visible' : 'none')
      map.setTerrain(terrain3d ? { source: 'dem-terrain', exaggeration: 1.2 } : null)
      if (terrain3d && map.getPitch() < 30) map.easeTo({ pitch: 60 })
      if (!terrain3d && map.getPitch() > 0) map.easeTo({ pitch: 0 })
    }
    if (map.isStyleLoaded()) apply()
    else map.once('load', apply)
  }, [basemap, slopeOn, slopeOpacity, aspectOn, hillshadeOn, terrain3d])

  const flyTo = (zoneId: string) => {
    const z = ZONES.find((z) => z.id === zoneId)
    if (z) mapRef.current?.flyTo({ center: z.center, zoom: z.zoom })
  }

  return (
    <div className="app">
      <div ref={mapEl} className="map" />

      <div className="topbar">
        <select defaultValue="" onChange={(e) => flyTo(e.target.value)} aria-label="Jump to zone">
          <option value="" disabled>Jump to…</option>
          {ZONES.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </select>
        {!online && <span className="badge">Offline</span>}
      </div>

      {slopeOn && <SlopeLegend />}
      {aspectOn && !slopeOn && <AspectLegend />}

      <div className="fabs">
        <button onClick={() => setPanel(panel === 'layers' ? 'none' : 'layers')}>Layers</button>
        <button onClick={() => setPanel(panel === 'offline' ? 'none' : 'offline')}>Offline</button>
      </div>

      {panel === 'layers' && (
        <Sheet title="Map layers" onClose={() => setPanel('none')}>
          <h3>Base map</h3>
          <div className="seg">
            {BASEMAPS.map((b) => (
              <button key={b.id} className={b.id === basemap ? 'on' : ''} onClick={() => setBasemap(b.id)}>{b.name}</button>
            ))}
          </div>
          <h3>Overlays</h3>
          <label><input type="checkbox" checked={slopeOn} onChange={(e) => setSlopeOn(e.target.checked)} /> Slope angle</label>
          {slopeOn && (
            <input type="range" min={0.2} max={0.9} step={0.05} value={slopeOpacity}
              onChange={(e) => setSlopeOpacity(Number(e.target.value))} aria-label="Slope opacity" />
          )}
          <label><input type="checkbox" checked={aspectOn} onChange={(e) => setAspectOn(e.target.checked)} /> Aspect</label>
          <label><input type="checkbox" checked={hillshadeOn} onChange={(e) => setHillshadeOn(e.target.checked)} /> Hillshade</label>
          <label><input type="checkbox" checked={terrain3d} onChange={(e) => setTerrain3d(e.target.checked)} /> 3D terrain</label>
          {aspectOn && <AspectLegend inline />}
          <p className="muted">Tap anywhere on the map for elevation, slope and aspect.</p>
        </Sheet>
      )}

      {panel === 'offline' && (
        <OfflinePanel
          onClose={() => setPanel('none')}
          basemap={basemap}
          getViewBBox={() => {
            const b = mapRef.current!.getBounds()
            return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
          }}
        />
      )}
    </div>
  )
}

function SlopeLegend() {
  return (
    <div className="legend">
      {SLOPE_CLASSES.map((k) => (
        <div key={k.label}><i style={{ background: `rgb(${k.color.join(',')})` }} />{k.label}</div>
      ))}
    </div>
  )
}

function AspectLegend({ inline }: { inline?: boolean }) {
  return (
    <div className={inline ? 'legend inline' : 'legend'}>
      {ASPECTS.map((a) => (
        <div key={a}><i style={{ background: `rgb(${ASPECT_COLORS[a].join(',')})` }} />{a}</div>
      ))}
    </div>
  )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="sheet">
      <div className="sheet-head">
        <h2>{title}</h2>
        <button className="close" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {children}
    </div>
  )
}

function OfflinePanel({ basemap, getViewBBox, onClose }: { basemap: string; getViewBBox: () => BBox; onClose: () => void }) {
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null)
  const [status, setStatus] = useState('')
  const [usage, setUsage] = useState<string>('')
  const abortRef = useRef<AbortController | null>(null)
  const base = BASEMAPS.find((b) => b.id === basemap)!
  const offlineBase = base.offline ? base : BASEMAPS[0]

  const refreshUsage = async () => {
    const e = await storageEstimate()
    if (e) setUsage(`${e.usedMB.toFixed(0)} MB used of ~${(e.quotaMB / 1000).toFixed(1)} GB available`)
  }
  useEffect(() => { refreshUsage() }, [])

  const download = async (bbox: BBox, name: string) => {
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    const plan = planDownload(bbox, offlineBase.id)
    setStatus(`Downloading ${name} (${plan.urls.length.toLocaleString()} tiles)…`)
    setProgress({ done: 0, total: plan.urls.length, failed: 0 })
    const r = await runDownload(plan, (done, total, failed) => setProgress({ done, total, failed }), ac.signal)
    setStatus(ac.signal.aborted ? 'Cancelled.' : `${name} saved for offline${r.failed ? ` (${r.failed} tiles failed — try again)` : ''}.`)
    refreshUsage()
  }

  return (
    <Sheet title="Offline maps" onClose={onClose}>
      <p className="muted">
        Saves {offlineBase.name} + terrain data (slope, aspect, 3D all work offline). Download on Wi-Fi before you go.
        {!base.offline && ` ${base.name} can't be saved offline; USGS Topo will be used.`}
      </p>
      <div className="zones">
        {ZONES.map((z) => (
          <button key={z.id} onClick={() => download(z.bbox, z.name)}>{z.name}</button>
        ))}
        <button onClick={() => download(getViewBBox(), 'Current view')}>Current view</button>
      </div>
      {progress && (
        <div className="progress">
          <div style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} />
        </div>
      )}
      {status && <p>{status}</p>}
      <div className="row">
        {progress && progress.done < progress.total && <button onClick={() => abortRef.current?.abort()}>Cancel</button>}
        <button className="danger" onClick={async () => { await clearOffline(); setStatus('Offline data cleared.'); refreshUsage() }}>
          Clear offline data
        </button>
      </div>
      <p className="muted">{usage}</p>
    </Sheet>
  )
}
