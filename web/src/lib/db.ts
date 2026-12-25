// Tiny IndexedDB wrapper: everything (tours, routes, notes, photos) stays on the phone.

const DB_NAME = 'backcountry'
const VERSION = 3
export type StoreName = 'tours' | 'notes' | 'photos' | 'routes' | 'moments'

let dbp: Promise<IDBDatabase> | null = null
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      for (const s of ['tours', 'notes', 'photos', 'routes', 'moments']) {
        if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbp
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(d.transaction(store, mode).objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )
}

export const dbAll = <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)
export const dbGet = <T>(store: StoreName, id: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(id))
const changed = (store: StoreName) => { if (store === 'tours' || store === 'routes') window.dispatchEvent(new Event('tours-changed')) }
export const dbPut = <T extends { id: string }>(store: StoreName, v: T) => tx(store, 'readwrite', (s) => s.put(v)).then((r) => { changed(store); return r })
export const dbDelete = (store: StoreName, id: string) => tx(store, 'readwrite', (s) => s.delete(id)).then((r) => { changed(store); return r })
