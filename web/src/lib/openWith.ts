// "Open in Backcountry": track files handed to the app by the operating system.
//
// - Native iOS app (Capacitor): Files / Share sheet → the app gets a file:// URL (iOS copies
//   the file into the app's own Inbox folder), delivered through the App plugin's appUrlOpen.
// - Installed PWA, desktop Chrome/Edge: manifest file_handlers → window.launchQueue.
// - Installed PWA, Android: manifest share_target → POST to ./share-target, which
//   public/share-target-sw.js stashes in Cache Storage and redirects to ./?shared-tracks=1.
//
// The files are only read here and stored locally (IndexedDB); nothing is uploaded.

import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { TRACK_FILE_RE } from './importTrack'

export const SHARE_CACHE = 'shared-tracks'

type LaunchParams = { files: FileSystemFileHandle[] }
type LaunchQueue = { setConsumer(cb: (p: LaunchParams) => void): void }

function nameFromUrl(url: string) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || 'track') } catch { return 'track' }
}

// A new service worker reloads the page in its first seconds (main.tsx); don't let that
// throw away a file we were just handed.
const keepPage = () => sessionStorage.setItem('sw-reloaded', '1')

// URLs already imported this session (module level, so a re-subscribe never imports twice).
const seen = new Set<string>()

export function listenForOpenedFiles(onFiles: (files: File[]) => void, onFailed: (name: string) => void): () => void {
  const cleanups: (() => void)[] = []

  if (Capacitor.isNativePlatform()) {
    const take = async (url: string | undefined) => {
      if (!url || seen.has(url) || !url.startsWith('file:') || !TRACK_FILE_RE.test(new URL(url).pathname)) return
      seen.add(url)
      try {
        const res = await fetch(Capacitor.convertFileSrc(url))
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        onFiles([new File([await res.blob()], nameFromUrl(url))])
      } catch (e) {
        console.warn('Could not read opened file', e)
        seen.delete(url) // so opening it again tries again
        onFailed(nameFromUrl(url))
      }
    }
    const handle = App.addListener('appUrlOpen', ({ url }) => { void take(url) })
    cleanups.push(() => { void handle.then((h) => h.remove()) })
    // Cold launch: the event above is retained until a listener is added, but read the
    // launch URL too in case it was consumed first (the set above stops a double import).
    App.getLaunchUrl().then((r) => take(r?.url)).catch(() => {})
    return () => cleanups.forEach((c) => c())
  }

  const lq = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue
  lq?.setConsumer(async ({ files }) => {
    if (!files?.length) return
    keepPage()
    const got = await Promise.all(files.map((h) => h.getFile().catch(() => { onFailed(h.name); return null })))
    const ok = got.filter((f): f is File => !!f && (TRACK_FILE_RE.test(f.name) || f.size > 0))
    if (ok.length) onFiles(ok)
  })

  const q = new URLSearchParams(location.search)
  if (q.has('shared-tracks')) {
    keepPage()
    q.delete('shared-tracks')
    window.history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : '') + location.hash)
    ;(async () => {
      if (!('caches' in window)) return
      const cache = await caches.open(SHARE_CACHE)
      const files: File[] = []
      for (const req of await cache.keys()) {
        const res = await cache.match(req)
        if (res) files.push(new File([await res.blob()], decodeURIComponent(res.headers.get('x-name') ?? 'track'), { type: res.headers.get('content-type') ?? '' }))
        await cache.delete(req)
      }
      if (files.length) onFiles(files)
    })().catch(() => onFailed('the shared file'))
  }

  return () => cleanups.forEach((c) => c())
}
