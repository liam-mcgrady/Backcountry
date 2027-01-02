// The browser can refuse storage: site data blocked, or full. Loaded before the rest of the app, so
// that SOS, the map and the rescue guide still open. Only preferences are swallowed here: saving
// trips, contacts and recordings still throws when storage is full.

function memory(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k) },
    setItem: (k, v) => { m.set(k, String(v)) },
  }
}

/** True when the browser blocks storage and values are only kept until the page closes. */
export let storageBlocked = false

export function guardStorage(w: Window & typeof globalThis = window) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try { if (w[name]) continue } catch { /* blocked */ }
    if (name === 'localStorage') storageBlocked = true
    Object.defineProperty(w, name, { value: memory(), configurable: true })
  }
}
if (typeof window !== 'undefined') guardStorage()

/** Keeps a preference if it can. Losing one is harmless, so a full phone mustn't stop the app. */
export function remember(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* storage full */ }
}
