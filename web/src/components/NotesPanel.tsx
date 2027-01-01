import { useEffect, useRef, useState } from 'react'
import { Sheet } from './Sheet'
import {
  NOTE_KINDS, RED_FLAGS, STABILITY_TESTS, blankNote, deleteNote, loadPhoto, noteText, saveNote, savePhoto,
  type FieldNote, type NoteKind,
} from '../lib/notes'
import { ASPECTS } from '../lib/terrain'
import { shareText } from '../lib/trip'
import { dbDelete, saveFailedText } from '../lib/db'
import { dropDraft, keepDraft, noteDrafts, unsaved } from '../lib/noteDrafts'

function PhotoThumb({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let u: string | null = null
    loadPhoto(id).then((p) => { if (p) { u = URL.createObjectURL(p.blob); setUrl(u) } })
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [id])
  return url ? <a href={url} target="_blank" rel="noopener"><img src={url} className="thumb" alt="" /></a> : <div className="thumb" />
}

const num = (v: string) => (v === '' ? null : Number(v))

export function NotesPanel({ notes, onChange, onClose, getMapCenter, onFocus, openId, newAt }: {
  notes: FieldNote[]
  onChange: (notes: FieldNote[]) => void
  onClose: () => void
  getMapCenter: () => { lat: number; lng: number }
  onFocus: (n: FieldNote) => void
  openId: string | null
  /** Start a new waypoint at a tapped map point. */
  newAt?: { lng: number; lat: number; n: number } | null
}) {
  const saved = (id: string) => notes.find((x) => x.id === id)
  /** A note as it was left: with its unsaved changes, if there are any. */
  const asLeft = (id: string | null) => noteDrafts().find((x) => x.id === id) ?? notes.find((x) => x.id === id) ?? null
  const [edit, setEdit] = useState<FieldNote | null>(() => asLeft(openId))
  // Kept as it's written, so nothing typed is lost by going to another screen or closing the app.
  useEffect(() => {
    if (!edit) return
    if (unsaved(edit, saved(edit.id))) keepDraft(edit)
    else dropDraft(edit.id)
  }, [edit]) // eslint-disable-line react-hooks/exhaustive-deps
  const throwAway = async (n: FieldNote) => {
    if (!confirm(saved(n.id) ? 'Throw away the changes you haven’t saved?' : 'Throw away this unsaved note?')) return
    dropDraft(n.id)
    setEdit(null)
    setMsg('')
    const keep = saved(n.id)?.photoIds ?? []
    await Promise.all(n.photoIds.filter((id) => !keep.includes(id)).map((id) => dbDelete('photos', id).catch(() => {})))
  }
  const [gpsMsg, setGpsMsg] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => { setMsg('') }, [edit?.id])
  const photoRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const n = asLeft(openId)
    if (n) setEdit(n)
  }, [openId]) // eslint-disable-line react-hooks/exhaustive-deps -- saving changes `notes`, and must not reopen the note

  useEffect(() => {
    if (newAt) setEdit(blankNote(newAt))
  }, [newAt])

  const locate = (n: FieldNote) => {
    if (!navigator.geolocation) return setGpsMsg('No GPS on this device.')
    setGpsMsg('Getting GPS fix…')
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setGpsMsg('')
        setEdit((cur) => (cur && cur.id === n.id
          ? { ...cur, lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy, locationSource: 'gps' }
          : cur))
      },
      () => setGpsMsg('No GPS fix. You can use the map center instead.'),
      { enableHighAccuracy: true, timeout: 20000 },
    )
  }

  const startNew = () => {
    const n = blankNote()
    setEdit(n)
    locate(n)
  }

  const persist = async (n: FieldNote) => {
    await saveNote(n)
    dropDraft(n.id)
    onChange([n, ...notes.filter((x) => x.id !== n.id)].sort((a, b) => b.createdAt - a.createdAt))
  }

  if (edit) {
    const set = <K extends keyof FieldNote>(k: K, v: FieldNote[K]) => setEdit({ ...edit, [k]: v })
    const isSaved = notes.some((x) => x.id === edit.id)
    const dirty = unsaved(edit, saved(edit.id))
    return (
      <Sheet title={isSaved ? 'Field note' : edit.locationSource === 'map' && edit.kind !== 'general' ? 'New waypoint' : 'New field note'} onClose={() => { setEdit(null); onClose() }}>
        <button className="link" onClick={() => setEdit(null)}>← All notes</button>
        <div className="seg">
          {(Object.keys(NOTE_KINDS) as NoteKind[]).map((k) => (
            <button key={k} className={edit.kind === k ? 'on' : ''} onClick={() => set('kind', k)}>{NOTE_KINDS[k].label}</button>
          ))}
        </div>
        <input placeholder="Title (e.g. Whumpf on NE ridge, 9,800′)" value={edit.title} onChange={(e) => set('title', e.target.value)} />

        <p className="muted">
          {edit.lat != null
            ? `📍 ${edit.lat.toFixed(5)}, ${edit.lng!.toFixed(5)} ${edit.locationSource === 'gps' ? `(GPS ±${Math.round((edit.accuracyM ?? 0) * 3.28)} ft)` : '(on map)'}`
            : 'No location yet.'}{' '}
          {gpsMsg}
        </p>
        <div className="row">
          <button onClick={() => locate(edit)}>Use GPS</button>
          <button onClick={() => { const c = getMapCenter(); setEdit({ ...edit, ...c, accuracyM: null, locationSource: 'map' }) }}>Use map center</button>
        </div>

        {(edit.kind === 'redflag' || edit.redFlags.length > 0) && (
          <>
            <h3>Red flags observed</h3>
            {RED_FLAGS.map((f) => (
              <label key={f}>
                <input type="checkbox" checked={edit.redFlags.includes(f)}
                  onChange={(e) => set('redFlags', e.target.checked ? [...edit.redFlags, f] : edit.redFlags.filter((x) => x !== f))} />
                {f}
              </label>
            ))}
          </>
        )}

        {edit.kind === 'snowpit' && (
          <>
            <h3>Snowpit</h3>
            <div className="grid3">
              <label className="field">Snow depth (cm)<input inputMode="numeric" value={edit.hsCm ?? ''} onChange={(e) => set('hsCm', num(e.target.value))} /></label>
              <label className="field">Test
                <select value={edit.test ?? ''} onChange={(e) => set('test', e.target.value)}>
                  <option value="">–</option>
                  {STABILITY_TESTS.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label className="field">Failure depth (cm)<input inputMode="numeric" value={edit.failureDepthCm ?? ''} onChange={(e) => set('failureDepthCm', num(e.target.value))} /></label>
            </div>
            <input placeholder="Result (e.g. ECTP 14, Q1, on facets)" value={edit.result ?? ''} onChange={(e) => set('result', e.target.value)} />
          </>
        )}

        {edit.kind === 'avalanche' && (
          <>
            <h3>The avalanche</h3>
            <div className="grid3">
              <label className="field">Size
                <select value={edit.avSize ?? ''} onChange={(e) => set('avSize', e.target.value)}>
                  <option value="">–</option>{['D1', 'D1.5', 'D2', 'D2.5', 'D3', 'D3.5', 'D4'].map((d) => <option key={d}>{d}</option>)}
                </select>
              </label>
              <label className="field">Aspect
                <select value={edit.avAspect ?? ''} onChange={(e) => set('avAspect', e.target.value)}>
                  <option value="">–</option>{ASPECTS.map((a) => <option key={a}>{a}</option>)}
                </select>
              </label>
              <label className="field">Trigger
                <select value={edit.avTrigger ?? ''} onChange={(e) => set('avTrigger', e.target.value)}>
                  <option value="">–</option>{['Natural', 'Skier', 'Snowboarder', 'Snowmobile', 'Cornice fall', 'Unknown'].map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
            </div>
          </>
        )}

        {edit.kind === 'weather' && (
          <>
            <h3>Weather</h3>
            <div className="grid3">
              <label className="field">Sky
                <select value={edit.sky ?? ''} onChange={(e) => set('sky', e.target.value)}>
                  <option value="">–</option>{['Clear', 'Few clouds', 'Scattered', 'Broken', 'Overcast', 'Obscured'].map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label className="field">Wind
                <select value={edit.wind ?? ''} onChange={(e) => set('wind', e.target.value)}>
                  <option value="">–</option>{['Calm', 'Light', 'Moderate', 'Strong', 'Extreme'].map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label className="field">Temp (°F)<input type="number" value={edit.tempF ?? ''} onChange={(e) => set('tempF', num(e.target.value))} /></label>
            </div>
            <input placeholder="Precip (e.g. S1, light snow; blowing snow off ridges)" value={edit.precip ?? ''} onChange={(e) => set('precip', e.target.value)} />
          </>
        )}

        <textarea placeholder="What did you see, feel, test, decide?" value={edit.text} onChange={(e) => set('text', e.target.value)} />

        <div className="photos">
          {edit.photoIds.map((id) => <PhotoThumb key={id} id={id} />)}
          <button onClick={() => photoRef.current?.click()}>+ Photo</button>
          <input ref={photoRef} type="file" accept="image/*" capture="environment" hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) {
                try {
                  const id = await savePhoto(f)
                  setEdit((cur) => (cur ? { ...cur, photoIds: [...cur.photoIds, id] } : cur))
                  setMsg('')
                } catch { setMsg(saveFailedText('The photo')) }
              }
            }} />
        </div>

        {msg && <p className="small" role="alert">{msg}</p>}
        <div className="stack">
          <button className="primary" onClick={async () => {
            try { await persist(edit); setEdit(null) } catch { setMsg(saveFailedText('This note')) }
          }}>Save note</button>
          <button onClick={async () => {
            const r = await shareText(noteText(edit))
            if (r === 'copied') setMsg('Note copied: paste it into a message.')
            if (r === 'failed') setMsg('Couldn’t share or copy the note.')
          }}>Share as text</button>
          {dirty && <button onClick={() => void throwAway(edit)}>{isSaved ? 'Throw away changes' : 'Throw away'}</button>}
          {isSaved && (
            <button className="danger" onClick={async () => {
              if (!confirm('Delete this note?')) return
              await deleteNote(edit)
              dropDraft(edit.id)
              onChange(notes.filter((x) => x.id !== edit.id))
              setEdit(null)
            }}>Delete</button>
          )}
        </div>
      </Sheet>
    )
  }

  const drafts = noteDrafts()
  const listed = notes.filter((n) => !drafts.some((d) => d.id === n.id))
  return (
    <Sheet title="Notes & waypoints" onClose={onClose}>
      <div className="stack"><button className="primary" onClick={startNew}>+ New note here</button></div>
      <p className="muted">Saved on your phone and work with no signal. Log red flags, slides you see, pit results and weather. Writing observations down is how you build judgment. To drop a waypoint (trailhead, objective, transition, hazard), tap the map and choose <b>Save waypoint</b>.</p>
      {drafts.length > 0 && <h3>Not saved yet</h3>}
      {drafts.map((n) => (
        <button key={n.id} className="tour-item" onClick={() => { setEdit(n); onFocus(n) }}>
          <b><i className="dot" style={{ background: NOTE_KINDS[n.kind].color }} />{n.title || n.text.slice(0, 40) || NOTE_KINDS[n.kind].label}</b>
          <span className="warn-text">{saved(n.id) ? 'Changes not saved: tap to finish' : 'Not saved: tap to finish'}</span>
        </button>
      ))}
      {drafts.length > 0 && listed.length > 0 && <h3>Saved</h3>}
      {notes.length === 0 && !drafts.length && <p className="muted">No notes yet.</p>}
      {listed.map((n) => (
        <button key={n.id} className="tour-item" onClick={() => { setEdit(n); onFocus(n) }}>
          <b><i className="dot" style={{ background: NOTE_KINDS[n.kind].color }} />{n.title || NOTE_KINDS[n.kind].label}</b>
          <span className="muted">
            {new Date(n.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            {n.redFlags.length ? ` · ${n.redFlags.length} red flag${n.redFlags.length > 1 ? 's' : ''}` : ''}
            {n.photoIds.length ? ` · ${n.photoIds.length} photo${n.photoIds.length > 1 ? 's' : ''}` : ''}
          </span>
        </button>
      ))}
    </Sheet>
  )
}
