import './lib/storage' // first: the rest reads storage while loading
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// A new version that installs right after opening takes over at once, instead of on the
// next visit. Only in the first seconds, so a recording in progress is never reloaded.
// Not on a first visit (nothing to update, and a shared link in the address would be lost).
const openedAt = Date.now()
const hadWorker = !!navigator.serviceWorker?.controller
const fromLink = /[?&](route|ask|forecast|shared-tracks)=/.test(location.search) || location.hash.length > 1
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (!hadWorker || fromLink) return
  if (Date.now() - openedAt < 10_000 && !sessionStorage.getItem('sw-reloaded')) { sessionStorage.setItem('sw-reloaded', '1'); location.reload() }
})
