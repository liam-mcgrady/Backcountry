import { useEffect, useState } from 'react'
import { Phone, MessageSquareText, Satellite, Plus, Trash2 } from 'lucide-react'
import { Sheet } from './Sheet'
import { RescueGuide } from './RescueGuide'
import { loadRescue, saveRescue, type Rescue } from '../lib/rescue'
import { PRESETS, ddm, latestTrip, loadSosContacts, presetMessage, saveSosContacts, type Fix } from '../lib/sos'
import { smsLink, type Contact } from '../lib/trip'
import { queryPoint } from '../lib/terrain'

export function SosSheet({ onClose }: { onClose: () => void }) {
  const [fix, setFix] = useState<Fix | null>(null)
  const [gpsErr, setGpsErr] = useState('')
  const [contacts, setContacts] = useState<Contact[]>(loadSosContacts)
  const [editing, setEditing] = useState(false)
  const [rescue, setRescue] = useState<Rescue | null>(loadRescue)
  const trip = latestTrip()

  // Keep a live, high-accuracy fix while the sheet is open (GPS works with no cell signal).
  useEffect(() => {
    if (!navigator.geolocation) { setGpsErr('No GPS on this device.'); return }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const f: Fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy, elevM: p.coords.altitude, at: Date.now() }
        setFix(f); setGpsErr('')
        // Map elevation is usually better than GPS altitude (works offline if the area is downloaded).
        queryPoint(f.lng, f.lat).then((q) => setFix((cur) => (cur && cur.at === f.at ? { ...cur, elevM: q.elevationM } : cur))).catch(() => {})
      },
      (e) => setGpsErr(e.code === 1 ? 'Location permission is off for this site. Turn it on in Settings → Safari → Location (or the app).' : 'Still looking for GPS… go where you can see open sky.'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [])

  const phones = contacts.map((c) => c.phone).filter(Boolean)
  const setC = (next: Contact[]) => { setContacts(next); saveSosContacts(next) }

  const startRescue = (practice: boolean) => {
    const r: Rescue = { startedAt: Date.now(), step: 0, clearedAt: null, practice }
    saveRescue(r); setRescue(r)
  }

  if (rescue) {
    return (
      <Sheet title={rescue.practice ? 'Rescue practice' : 'Avalanche rescue'} onClose={onClose}>
        <RescueGuide rescue={rescue} onChange={setRescue} phones={phones} locationText={presetMessage('', fix, trip).trim()} />
      </Sheet>
    )
  }

  return (
    <Sheet title="Emergency" onClose={onClose}>
      <a className="sos-call" href="tel:911"><Phone size={22} /> Call 911</a>
      <p className="small muted sos-note">
        <Satellite size={14} /> <b>No signal?</b> Call 911 anyway. On iPhone 14 or later your phone offers
        <b> Emergency SOS via satellite</b> and walks you through pointing at the sky. Dispatch sends county search and rescue.
      </p>

      <button className="rescue-start" onClick={() => startRescue(false)}>
        <b>Someone is buried in an avalanche</b>
        <span>Start the clock and go step by step. Works with no signal.</span>
      </button>
      <button className="link" onClick={() => startRescue(true)}>Practice a rescue</button>

      <div className="sos-fix">
        <span className="muted small">Your position, to read to dispatch</span>
        {fix ? (
          <>
            <b className="sos-coords">{fix.lat.toFixed(5)}, {fix.lng.toFixed(5)}</b>
            <span className="small">{ddm(fix.lat, 'N', 'S')} · {ddm(fix.lng, 'E', 'W')}</span>
            <span className="small muted">
              ±{Math.round(fix.accuracyM * 3.28084)} ft
              {fix.elevM != null && <> · elevation ≈ {Math.round(fix.elevM * 3.28084).toLocaleString()} ft</>}
              {' '}· updated {new Date(fix.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
            </span>
          </>
        ) : <span className="small">{gpsErr || 'Getting a GPS fix…'}</span>}
      </div>

      <h3>Text my location</h3>
      {phones.length === 0 && <p className="small warn-text">Add an emergency contact below so these go straight to them.</p>}
      <div className="sos-presets">
        {PRESETS.map((p) => (
          <a key={p.id} className={`sos-preset ${p.tone}`} href={smsLink(phones, presetMessage(p.text, fix, trip))}>
            <MessageSquareText size={17} /> {p.label}
          </a>
        ))}
      </div>
      <p className="small muted">
        Opens Messages with your coordinates filled in; tap Send. With no signal, iPhone 14+ on iOS 18 can send it
        <b> via satellite</b> (Messages shows a satellite prompt). Texts to 911 also work in Utah where cell service exists.
      </p>

      <h3>Emergency contacts</h3>
      {contacts.length > 0 && !editing && (
        <p className="small">{contacts.map((c) => `${c.name || 'Contact'} (${c.phone || 'no number'})`).join(', ')}</p>
      )}
      {editing ? (
        <div className="stack">
          {contacts.map((c, i) => (
            <div key={i} className="row sos-contact">
              <input placeholder="Name" value={c.name} onChange={(e) => setC(contacts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input placeholder="Phone" inputMode="tel" value={c.phone} onChange={(e) => setC(contacts.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} />
              <button aria-label="Remove" onClick={() => setC(contacts.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
            </div>
          ))}
          <div className="row">
            <button onClick={() => setC([...contacts, { name: '', phone: '' }])}><Plus size={15} /> Add contact</button>
            <button className="primary" onClick={() => { setC(contacts.filter((c) => c.name.trim() || c.phone.trim())); setEditing(false) }}>Done</button>
          </div>
        </div>
      ) : (
        <button onClick={() => { if (!contacts.length) setC([{ name: '', phone: '' }]); setEditing(true) }}>{contacts.length ? 'Edit contacts' : 'Add contacts'}</button>
      )}

      <details className="sos-compare">
        <summary>How this compares to a Garmin inReach</summary>
        <ul className="small">
          <li><b>inReach:</b> its own satellite radio. SOS goes to Garmin's 24/7 response center, which talks back and forth with you and coordinates SAR. Works with a dead phone, sends tracking points automatically.</li>
          <li><b>This app + iPhone 14+:</b> 911 and texts go out via Apple's satellite service when there's no signal, but only while your phone is on, charged and can see the sky, and you have to start it yourself. No automatic tracking or check-ins.</li>
          <li>Best setup: one inReach in the group (like Kyler's), every phone set up for satellite SOS, a trip plan with a contact (Safety tab), and a beacon, probe and shovel on everyone.</li>
          <li>Before you need it: try Apple's <b>satellite demo</b> (Settings → Apps → Phone/Messages, or search "satellite" in Settings) so you know how pointing at the sky works.</li>
        </ul>
      </details>
    </Sheet>
  )
}
