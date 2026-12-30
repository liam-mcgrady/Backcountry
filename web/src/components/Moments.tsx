import { useEffect, useMemo, useState } from 'react'
import { ImagePlus, Pencil, Play, Trash2, X } from 'lucide-react'
import { toMedia, type Moment } from '../lib/moments'
import { saveFailedText } from '../lib/db'

/** Object URLs for a moment's media, released when it goes away. */
function useUrls(m: Moment | null) {
  const urls = useMemo(() => (m ? m.media.map((x) => URL.createObjectURL(x.blob)) : []), [m])
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls])
  return urls
}

export function fmtClock(start: Date | null | undefined, t: number) {
  if (start) return new Date(start.getTime() + t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const m = Math.round(t / 60)
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}

/** Shown when the recap reaches a moment: note, photos, videos. */
export function MomentCard({ m, startAt, onContinue, onEdit, onDelete }: {
  m: Moment
  startAt?: Date | null
  onContinue: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const urls = useUrls(m)
  return (
    <div className="moment-card glass-light">
      <div className="fly-head">
        <b>{fmtClock(startAt, m.t)}</b>
        <span className="row">
          <button className="link" onClick={onEdit} aria-label="Edit moment"><Pencil size={16} /></button>
          <button className="link" onClick={() => { if (confirm('Delete this moment?')) onDelete() }} aria-label="Delete moment"><Trash2 size={16} /></button>
        </span>
      </div>
      {m.note && <p className="moment-note">{m.note}</p>}
      {m.media.length > 0 && (
        <div className="moment-media">
          {m.media.map((x, i) => x.kind === 'video'
            ? <video key={x.id} src={urls[i]} controls playsInline preload="metadata" />
            : <img key={x.id} src={urls[i]} alt={x.name} />)}
        </div>
      )}
      <button className="primary" onClick={onContinue}><Play size={16} /> Continue</button>
    </div>
  )
}

/** Add or edit a moment: note plus photos/videos. */
export function MomentEditor({ m, startAt, onSave, onCancel }: {
  m: Moment
  startAt?: Date | null
  onSave: (m: Moment) => Promise<void>
  onCancel: () => void
}) {
  const [note, setNote] = useState(m.note)
  const [media, setMedia] = useState(m.media)
  const [failed, setFailed] = useState(false)
  const urls = useUrls(useMemo(() => ({ ...m, media }), [m, media]))
  return (
    <div className="moment-card glass-light">
      <div className="fly-head">
        <b>Moment at {fmtClock(startAt, m.t)}</b>
        <button className="close" onClick={onCancel} aria-label="Cancel"><X size={16} /></button>
      </div>
      <textarea rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)}
        placeholder="What happened here? Snow, views, a whumpf, the line you skied…" />
      {media.length > 0 && (
        <div className="moment-media small">
          {media.map((x, i) => (
            <div key={x.id} className="thumb">
              {x.kind === 'video' ? <video src={urls[i]} muted playsInline preload="metadata" /> : <img src={urls[i]} alt="" />}
              <button className="link" onClick={() => setMedia(media.filter((y) => y.id !== x.id))} aria-label="Remove"><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
      <label className="btn-like">
        <ImagePlus size={16} /> Add photos or videos
        <input type="file" accept="image/*,video/*" multiple hidden
          onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; setMedia([...media, ...fs.map(toMedia)]) }} />
      </label>
      {failed && <p className="small err" role="alert">{saveFailedText('This moment')}</p>}
      <button className="primary" disabled={!note.trim() && !media.length} onClick={() => { setFailed(false); onSave({ ...m, note: note.trim(), media }).catch(() => setFailed(true)) }}>Save moment</button>
    </div>
  )
}
