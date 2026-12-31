// Notes being written, kept until they're saved or thrown away, so checking the weather or closing the
// app halfway doesn't lose them. Text only: photos are already in IndexedDB, and the draft lists their ids.
import type { FieldNote } from './notes'

const KEY = 'backcountry.noteDrafts.v1'
let mem: FieldNote[] | null = null

export function noteDrafts(): FieldNote[] {
  if (!mem) try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); mem = Array.isArray(v) ? v : [] } catch { mem = [] }
  return mem!
}
function put(next: FieldNote[]) {
  mem = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage full: kept while the app is open */ }
}
export const keepDraft = (n: FieldNote) => put([n, ...noteDrafts().filter((x) => x.id !== n.id)])
export const dropDraft = (id: string) => put(noteDrafts().filter((x) => x.id !== id))

/** What someone typed or picked. The position is left out: the app fills that in by itself. */
const written = (n: FieldNote) => JSON.stringify([n.title, n.text, n.redFlags, n.hsCm ?? null, n.test || '', n.result || '', n.failureDepthCm ?? null,
  n.sky || '', n.wind || '', n.tempF ?? null, n.precip || '', n.avAspect || '', n.avSize || '', n.avTrigger || '', n.photoIds])
const BLANK = written({ title: '', text: '', redFlags: [], photoIds: [] } as unknown as FieldNote)

/** Is there anything in this note that isn't saved? `saved`: the stored copy, if there is one. */
export function unsaved(n: FieldNote, saved: FieldNote | undefined): boolean {
  return saved ? written(n) !== written(saved) || n.kind !== saved.kind || n.lat !== saved.lat || n.lng !== saved.lng : written(n) !== BLANK
}
