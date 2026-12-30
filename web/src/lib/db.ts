// Tiny IndexedDB wrapper: everything (tours, routes, notes, photos) stays on the phone.

const DB_NAME = 'backcountry'
const VERSION = 3
export type StoreName = 'tours' | 'notes' | 'photos' | 'routes' | 'moments'

let dbp: Promise<IDBDatabase> | null = null
function db() {
  if (dbp) return dbp
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      for (const s of ['tours', 'notes', 'photos', 'routes', 'moments']) {
        if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => {
      // iOS can drop the connection while the app is in the background: open a new one next time.
      req.result.onclose = () => { if (dbp === p) dbp = null }
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
  dbp = p
  // Don't remember a failed open, or nothing would load or save until the app is restarted.
  p.catch(() => { if (dbp === p) dbp = null })
  return p
}

/** Resolves only once the phone has committed the change: a full phone can still undo a write whose request succeeded. */
function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const run = (d: IDBDatabase) => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined)
    let req: IDBRequest<T> | null = null
    t.oncomplete = () => resolve(req!.result)
    t.onabort = () => reject(t.error ?? req?.error ?? new Error('The phone undid the save'))
    req = fn(t.objectStore(store))
  })
  return db().then((d) => run(d).catch((e) => {
    // The connection had already closed, so nothing was attempted: open a new one and try once more.
    if ((e as Error)?.name !== 'InvalidStateError') throw e
    dbp = null
    return db().then(run)
  }))
}

/** What to tell someone when a save fails. */
export const saveFailedText = (what: string) => `${what} didn’t save. Free up some space on your phone, then try again.`

export const dbAll = <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)
export const dbGet = <T>(store: StoreName, id: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(id))
const changed = (store: StoreName) => { if (store === 'tours' || store === 'routes') window.dispatchEvent(new Event('tours-changed')) }
export const dbPut = <T extends { id: string }>(store: StoreName, v: T) => tx(store, 'readwrite', (s) => s.put(v)).then((r) => { changed(store); return r })
export const dbDelete = (store: StoreName, id: string) => tx(store, 'readwrite', (s) => s.delete(id)).then((r) => { changed(store); return r })
