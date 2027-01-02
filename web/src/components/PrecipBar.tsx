import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import {
  PRECIP_COLORS, clearPrecip, frameLabel, frameOfSource, loadPrecipFrames, precipFrameLoaded, precipWarning, showPrecipFrame, type FrameTiles, type PrecipFrame,
} from '../lib/precip'

const TICK_MS = 650
const REFRESH_MS = 10 * 60_000

/** Timeline for radar (past hour) and model forecast (next ~16 h), floating above the nav bar. */
export function PrecipBar({ map, onClose }: { map: MlMap; onClose: () => void }) {
  const [frames, setFrames] = useState<PrecipFrame[]>([])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState(false)
  const [tiles, setTiles] = useState<Record<string, FrameTiles>>({})
  const [now, setNow] = useState(Date.now)
  const waits = useRef(0)

  // The age of what's drawn has to keep counting, above all when updates stop coming.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000)
    return () => clearInterval(t)
  }, [])

  // Count each frame's pictures as they arrive or fail. Before loading frames, so none is missed.
  useEffect(() => {
    const count = (e: object, key: keyof FrameTiles) => {
      const { sourceId, tile } = e as { sourceId?: string; tile?: unknown }
      const id = frameOfSource(sourceId)
      if (id && tile) setTiles((all) => { const was = all[id] ?? { ok: 0, bad: 0 }; return { ...all, [id]: { ...was, [key]: was[key] + 1 } } })
    }
    const ok = (e: object) => count(e, 'ok'), bad = (e: object) => count(e, 'bad')
    map.on('sourcedata', ok)
    map.on('error', bad)
    return () => { map.off('sourcedata', ok); map.off('error', bad) }
  }, [map])

  // Load the frame list, and rebuild it every 10 minutes so "latest" stays current.
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const f = await loadPrecipFrames()
        if (!alive) return
        clearPrecip(map)
        setTiles({})
        setNow(Date.now())
        setFrames(f)
        setIndex(f.filter((x) => x.kind === 'radar').length - 1) // start on the latest radar
        setError('')
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Precipitation data is unavailable.')
      }
    }
    load()
    const t = setInterval(load, REFRESH_MS)
    return () => { alive = false; clearInterval(t); clearPrecip(map) }
  }, [map])

  useEffect(() => {
    if (frames.length) showPrecipFrame(map, frames, index)
  }, [map, frames, index])

  // Playback: wait (briefly) for the next frame's tiles before advancing.
  useEffect(() => {
    if (!playing || !frames.length) return
    const t = setInterval(() => {
      setIndex((i) => {
        const next = (i + 1) % frames.length
        if (!precipFrameLoaded(map, frames[next]) && waits.current < 4) { waits.current++; return i }
        waits.current = 0
        return next
      })
    }, TICK_MS)
    return () => clearInterval(t)
  }, [playing, frames, map])

  const f = frames[index]
  const label = f ? frameLabel(f, now) : null
  const warning = precipWarning(f, f && tiles[f.id], !!error)
  const nRadar = frames.filter((x) => x.kind === 'radar').length

  return (
    <div className="precipbar">
      <div className="precip-row">
        <button className="play" onClick={() => setPlaying(!playing)} disabled={!frames.length} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <div className="precip-main">
          <div className="precip-label">
            {label ? (
              <><b>{label.when}</b> <span className={f!.kind === 'forecast' ? 'fc' : ''}>{label.rel}</span></>
            ) : error ? <span className="err">{error}</span> : 'Loading radar…'}
          </div>
          <input type="range" min={0} max={Math.max(0, frames.length - 1)} value={index}
            style={{ '--split': frames.length > 1 ? `${((nRadar - 1) / (frames.length - 1)) * 100}%` : '100%' } as CSSProperties}
            onChange={(e) => { setPlaying(false); setIndex(Number(e.target.value)) }} aria-label="Time" />
        </div>
        <button className="close" onClick={onClose} aria-label="Hide precipitation">✕</button>
      </div>
      {warning && <p className="small err" role="status">{warning}</p>}
      <div className="precip-legend">
        <span>Light</span>
        <i style={{ background: `linear-gradient(90deg, ${PRECIP_COLORS.join(',')})` }} />
        <span>Heavy</span>
        <button className="link" onClick={() => setInfo(!info)}>{info ? 'Less' : 'What am I seeing?'}</button>
      </div>
      {info && (
        <p className="muted small">
          Blue/green = light snow or rain, yellow/red = heavy. The past hour is real radar (NEXRAD). After "now" it is the
          HRRR weather model's forecast radar, updated hourly; treat it as a guide to timing, not exact amounts. Radar
          beams can overshoot shallow snow over the Wasatch, so snow can be falling where the map shows nothing.
          Check the Weather tab for forecast snowfall totals.
        </p>
      )}
    </div>
  )
}
