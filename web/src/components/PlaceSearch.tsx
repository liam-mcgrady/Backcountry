import { useEffect, useRef, useState } from 'react'
import { MapPin, Search } from 'lucide-react'
import { Sheet } from './Sheet'
import { loadPeaks, parseCoords, recentPlaces, searchLocal, searchOnline, type Place } from '../lib/places'

export function PlaceSearch({ onPick, onClose }: { onPick: (p: Place) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [peaks, setPeaks] = useState<Place[]>([])
  const [found, setFound] = useState<Place[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [recent] = useState(recentPlaces)
  const req = useRef<AbortController | null>(null)
  useEffect(() => { loadPeaks().then(setPeaks); return () => req.current?.abort() }, [])

  const coords = parseCoords(q)
  const local = coords ? [coords] : searchLocal(q, peaks, recent)
  const online = (found ?? []).filter((f) => !local.some((l) => l.name === f.name && Math.abs(l.lng - f.lng) < 0.02 && Math.abs(l.lat - f.lat) < 0.02))

  const type = (v: string) => { req.current?.abort(); setQ(v); setFound(null); setMsg(''); setBusy(false) }
  const submit = async () => {
    const text = q.trim()
    if (!text || busy) return
    if (coords) return onPick(coords)
    if (/^https?:/i.test(text)) return setMsg('That link has no coordinates in it. Open it, press and hold on the cabin, then copy the two numbers here.')
    const ac = new AbortController()
    req.current = ac
    setBusy(true); setMsg('')
    try {
      const r = await searchOnline(text, ac.signal)
      if (ac.signal.aborted) return
      setFound(r)
      if (!r.length) setMsg('Nothing found by that name or address. Many huts and mountain roads aren’t in the map data: paste the coordinates instead.')
    } catch {
      if (!ac.signal.aborted) setMsg('Online search isn’t reachable. Coordinates, places you opened before, and San Juan and Wasatch peaks still work.')
    } finally { if (!ac.signal.aborted) setBusy(false) }
  }
  const list = (items: Place[]) => (
    <div className="place-list">
      {items.map((p, i) => (
        <button key={`${p.name}${p.lng}${p.lat}${i}`} onClick={() => onPick(p)}>
          <MapPin size={17} /><span><b>{p.name}</b><small>{p.detail}</small>{p.warn && <small className="warn-text">{p.warn}</small>}</span>
        </button>
      ))}
    </div>
  )
  return (
    <Sheet title="Find a place" onClose={onClose}>
      <form className="place-form" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <input autoFocus type="search" enterKeyHint="search" autoComplete="off" value={q} onChange={(e) => type(e.target.value)}
          placeholder="Name, address or coordinates" aria-label="Name, address or coordinates" />
        <button className="primary" type="submit" disabled={busy || !q.trim()} aria-label="Search"><Search size={18} /></button>
      </form>
      {local.length > 0 && list(local)}
      {online.length > 0 && <><h3>OpenStreetMap</h3>{list(online)}</>}
      {busy && <p className="muted">Searching…</p>}
      {msg && <p>{msg}</p>}
      {!q && recent.length > 0 && <><h3>Recent</h3>{list(recent)}</>}
      <p className="muted small">
        For a cabin, coordinates are the most reliable: ask the host, or press and hold on it in Google Maps and paste the numbers.
        Search sends what you typed to OpenStreetMap; coordinates stay on your phone. © OpenStreetMap contributors.
      </p>
    </Sheet>
  )
}
