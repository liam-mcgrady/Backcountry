import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { mayReload } from './lib/appUpdate'
import { getRecording } from './lib/recorder'
import { loadRescue } from './lib/rescue'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// A new version that installs right after opening takes over at once, instead of on the
// next visit. Only in the first seconds, and never during a recording or a rescue.
// Not on a first visit (nothing to update, and a shared link in the address would be lost).
const openedAt = Date.now()
const hadWorker = !!navigator.serviceWorker?.controller
const fromLink = /[?&](route|ask|forecast|shared-tracks)=/.test(location.search) || location.hash.length > 1
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  const busy = !!getRecording() || !!loadRescue()
  if (mayReload({ hadWorker, fromLink, openMs: Date.now() - openedAt, already: !!sessionStorage.getItem('sw-reloaded'), busy })) { sessionStorage.setItem('sw-reloaded', '1'); location.reload() }
})
