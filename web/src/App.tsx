import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MlMap, MapMouseEvent, RasterTileSource } from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import './App.css'
import './theme.css'
import './theme-trail.css'
import {
  CloudSnow, Compass, Download, Navigation, Search, Route as RouteIcon, Footprints, GraduationCap, Layers as LayersIcon, Mountain, NotebookPen, ShieldPlus, type LucideIcon,
} from 'lucide-react'
import { BASEMAPS, DEFAULT_FILTER, NATURAL, NATURAL_LAYERS, WINTER_LAYERS, buildStyle } from './lib/layers'
import { cachedSnowRunout, loadSnowRunout, type SnowRunout } from './lib/snowRunout'
import { TerrainFilterControls } from './components/TerrainFilter'
import { Sheet } from './components/Sheet'
import { watchAlerts } from './lib/overdue'
import { AlertBanner, SafetyPanel, TripBanner, useActiveTrip } from './components/SafetyPanel'
import { NotesPanel } from './components/NotesPanel'
import { WeatherPanel } from './components/WeatherPanel'
import { Welcome } from './components/Welcome'

// Heavier panels load on first use: the Garmin FIT decoder (Tours) and KaTeX + lessons (Learn).
const ToursPanel = lazy(() => import('./components/ToursPanel').then((m) => ({ default: m.ToursPanel })))
const LearnPanel = lazy(() => import('./components/LearnPanel').then((m) => ({ default: m.LearnPanel })))
import { PrecipBar } from './components/PrecipBar'
import { Planner, type MapClick } from './components/Planner'
import { FlyThrough } from './components/FlyThrough'
import { addRouteLayer } from './lib/routeLayer'
import type { RouteSample } from './lib/route'
import { RecordCard } from './components/RecordCard'
import { getRecording, subscribe as subscribeRecorder, start as startRecording } from './lib/recorder'
import { setAlertAlpha, unlockAudio } from './lib/alerts'
import { savePasted } from './lib/avyforecast'
import { linkedTours } from './lib/share'
import { listenForOpenedFiles } from './lib/openWith'
import { importTrackFile } from './lib/importTrack'
import { syncStrava, takeCallback } from './lib/strava'
import { analyseTour, type Tour } from './lib/tour'
import { dbGet, dbPut, saveFailedText } from './lib/db'
import { finePointer, installTrackpadGestures, setTurnDir, turnDir } from './lib/trackpad'
import { addLiveLayer, addTourLayer, showTour } from './lib/tourLayer'
import { viewFromMe } from './lib/viewFromMe'
import { addMyTracksLayer, fitAllTracks, myTracksOn, refreshMyTracks, setMyTracksVisible } from './lib/myTracks'
import { SosSheet } from './components/SosSheet'
import { loadRescue } from './lib/rescue'
import { SkiFrom } from './components/SkiFrom'
import { PlaceSearch } from './components/PlaceSearch'
import { PlaceCard } from './components/PlaceCard'
import { rememberPlace, type Place } from './lib/places'
import type { DescentTarget } from './lib/descent'
import { HeadingCone, getCompassOffset, setCompassOffset } from './lib/heading'
import { RESORT_LAYERS, resortFeatureHTML } from './lib/resorts'
import { addNotesLayer, loadNotes, setNotesData, type FieldNote } from './lib/notes'
import { ASPECTS, ASPECT_COLORS, SLOPE_CLASSES, aspectName, filterTiles, queryPoint, registerTerrainProtocols, type TerrainFilter } from './lib/terrain'
import { DEFAULT_RUNOUT, EXPOSURE_CLASSES, EXPOSURE_MIN_ZOOM, RUNOUT_PRESETS, exposureAt, exposureTiles, exposureText, registerExposureProtocol } from './lib/exposure'
import { EXPOSURE_UNKNOWN, type ExposureClass } from './lib/exposureClass'
import {
  OUTCOME_STYLE, addAvalancheLayer, loadAvalanches, nearby, nearbyHTML, recordHTML, setAvalancheData,
  type AvalancheData,
} from './lib/avalanches'
import { DANGER_LAYERS, DANGER_MAX_ZOOM, addDangerLayer, setDangerData } from './lib/dangerLayer'
import { dangerHTML, getZones, refreshZones, subscribeZones } from './lib/dangerZones'
import { RATING_COLORS, RATING_NAMES } from './lib/avyforecast'
import { loadStations, stationHTML, stationSnow } from './lib/snow'
import { landAt, landHTML } from './lib/land'
import { addLandLayer } from './lib/landLayer'
import { LandLegend } from './components/LandCard'
import { LEVELS, gaugeDetail, gaugeHTML, knownGauges } from './lib/rivers'
import { RIVER_LAYERS, RIVER_MIN_ZOOM, addRiverLayer, refreshRivers } from './lib/riverLayer'
import { SNOW_LAYERS, addSnowLayer, refreshSnow } from './lib/snowLayer'
import { MAX_TILES, ZONES, clearOffline, countTiles, planDownload, runDownload, storageEstimate, type BBox } from './lib/offline'

type Panel = 'none' | 'search' | 'sos' | 'layers' | 'plan' | 'offline' | 'weather' | 'safety' | 'tours' | 'notes' | 'learn'
const M_TO_FT = 3.28084
const NEARBY_MI = 0.5

// The bundler doesn't place MapLibre's worker next to the main bundle; point at it explicitly.
maplibregl.setWorkerUrl(maplibreWorkerUrl)

export default function App() {
  const mapEl = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)
  const geoRef = useRef<maplibregl.GeolocateControl | null>(null)
  const coneRef = useRef<HeadingCone | null>(null)
  const [coneState, setConeState] = useState({ has: false, follow: false })
  const getHeading = useCallback(() => coneRef.current?.heading ?? null, [])
  const mapClickRef = useRef<MapClick | null>(null)
  const [planStart, setPlanStart] = useState<{ at: [number, number]; n: number } | null>(null)
  const [fly, setFly] = useState<{ samples: RouteSample[]; name: string; times?: number[]; startAt?: Date | null; tourId?: string } | null>(null)
  // ?ask=… opens the planner and runs "Ask for a tour plan" with that text (shareable links).
  const askParam = useMemo(() => new URLSearchParams(location.search).get('ask'), [])
  // ?forecast=<text>: today's avalanche forecast sent in (e.g. by the iPhone Shortcut from the UAC page).
  const forecastIn = useMemo(() => {
    const q = new URLSearchParams(location.search), f = q.get('forecast')
    if (!f) return false
    savePasted(f)
    q.delete('forecast')
    window.history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : '') + location.hash)
    return true
  }, [])
  const [panel, setPanel] = useState<Panel>(() => loadRescue() ? 'sos' : askParam != null || forecastIn || new URLSearchParams(location.search).has('route') ? 'plan' : 'none')
  const [basemap, setBasemap] = useState(BASEMAPS[0].id)
  const [slopeOn, setSlopeOn] = useState(false)
  const [slopeOpacity, setSlopeOpacity] = useState(0.55)
  const [aspectOn, setAspectOn] = useState(false)
  const [exposureOn, setExposureOn] = useState(true)
  const [fieldOn, setFieldOn] = useState(false)
  const [runoutAuto, setRunoutAuto] = useState(() => localStorage.getItem('backcountry.runoutAuto') !== '0')
  const [snowRun, setSnowRun] = useState<SnowRunout | null>(cachedSnowRunout)
  const [runout, setRunout] = useState<number>(() => (runoutAuto && cachedSnowRunout()?.alpha) || DEFAULT_RUNOUT.alpha)
  useEffect(() => {
    localStorage.setItem('backcountry.runoutAuto', runoutAuto ? '1' : '0')
    if (!runoutAuto) return
    loadSnowRunout().then((v) => { if (v) { setSnowRun(v); setRunout(v.alpha) } }).catch(() => {})
  }, [runoutAuto])
  const runoutRef = useRef(runout)
  runoutRef.current = runout
  const [hillshadeOn, setHillshadeOn] = useState(false)
  const [resortsOn, setResortsOn] = useState(true)
  const [tracksOn, setTracksOn] = useState(myTracksOn)
  // Opens in 3D (a shared route link then shows the route in 3D); relief at true scale.
  const [terrain3d, setTerrain3d] = useState(true)
  const [exaggeration, setExaggeration] = useState(1)
  const [precipOn, setPrecipOn] = useState(false)
  const [filterOn, setFilterOn] = useState(false)
  const [filter, setFilter] = useState<TerrainFilter>(DEFAULT_FILTER)
  const [tourOpenId, setTourOpenId] = useState<string | null>(null)
  const [toast, setToastRaw] = useState<string | null>(null)
  const toastTimer = useRef(0)
  const setToast = (t: string) => { setToastRaw(t); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToastRaw(null), 5000) }
  // Back from Strava sign-in, then a quiet check for new tours a few seconds after opening.
  useEffect(() => {
    const msg = takeCallback()
    if (msg) { sessionStorage.setItem('strava-msg', msg); setPanel('tours') }
    else { const t = setTimeout(() => { syncStrava(runoutRef.current).catch(() => {}) }, 4000); return () => clearTimeout(t) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // #tour=… / #tours=… import links (Garmin/Strava activities sent by Claude): save them and show them.
  useEffect(() => {
    const lts = linkedTours().filter((lt) => lt.points.length >= 10)
    if (!lts.length) return
    window.history.replaceState(null, '', location.pathname + location.search)
    ;(async () => {
      let last = ''
      for (const lt of lts) {
        const id = `link-${lt.points[0].t}`
        if (!(await dbGet<Tour>('tours', id))) {
          const tour: Tour = { id, name: lt.name, source: 'link', sport: 'Backcountry ski', importedAt: new Date().toISOString(), points: lt.points, analysis: await analyseTour(lt.points, runoutRef.current) }
          await dbPut('tours', tour)
        }
        last = id
      }
      if (lts.length === 1) { setTourOpenId(last); setPanel('tours') }
      else {
        const m = mapRef.current
        if (m) { if (m.loaded()) { await refreshMyTracks(m); setTracksOn(true); fitAllTracks(m) } else m.once('idle', async () => { await refreshMyTracks(m); setTracksOn(true); fitAllTracks(m) }) }
        setToast(`${lts.length} tours added. They stay on the map (Map → My tracks).`)
      }
    })().catch(() => setToast(saveFailedText('The tour in this link')))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // "Open in Backcountry" (iOS Share sheet / Files app, or the installed PWA's file and share
  // handlers): save each track file as a tour on this device and open it.
  const [toursKey, setToursKey] = useState(0)
  useEffect(() => listenForOpenedFiles(async (files) => {
    let last: Tour | null = null
    const failed: string[] = []
    for (const f of files) {
      setToast(`Importing ${f.name}…`)
      try { last = await importTrackFile(f, runoutRef.current) } catch (e) { failed.push(`${f.name} (${(e as Error).message})`) }
    }
    if (last) { setTourOpenId(last.id); setToursKey((k) => k + 1); setPanel('tours') }
    if (failed.length) setToast(`Couldn't import ${failed.join(', ')}`)
    else if (last) setToast(files.length > 1 ? `${files.length} tours saved on this device.` : `Saved “${last.name}” to your tours on this device.`)
  }, (name) => setToast(`Couldn't open ${name}. Try sharing it to the app again.`)), []) // eslint-disable-line react-hooks/exhaustive-deps
  const recording = useSyncExternalStore(subscribeRecorder, getRecording)
  useEffect(() => { setAlertAlpha(runout) }, [runout])
  // Keep the screen on in field mode: a locked iPhone stops GPS and sound for web pages.
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null)
  const keepAwake = async (on: boolean) => {
    try {
      if (!on) { await wakeRef.current?.release(); wakeRef.current = null; return }
      const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
      wakeRef.current = (await wl?.request('screen')) ?? null
    } catch { /* not supported: the phone may sleep */ }
  }
  useEffect(() => {
    // The lock drops when the app is hidden; take it again on return.
    const back = () => { if (fieldOn && document.visibilityState === 'visible') void keepAwake(true) }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [fieldOn]) // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Field mode (one tap, so iPhone allows sound, GPS and compass): record the tour, show
   * avalanche terrain, follow me heading-up and call out avalanche terrain out loud.
   */
  const startField = () => {
    const map = mapRef.current, geo = geoRef.current, cone = coneRef.current
    unlockAudio()
    void cone?.enable()
    setExposureOn(true)
    setLandOn(false)
    setSlopeOn(false) // one clear overlay in the field: avalanche terrain and runouts
    setPanel('none')
    if (!getRecording()) startRecording()
    const dot = document.querySelector('.maplibregl-user-location-dot')
    if (geo && !dot) geo.trigger()
    setTimeout(() => {
      cone?.setFollow(true)
      if (map && map.getZoom() < 15) map.easeTo({ zoom: 15.5, pitch: 45, duration: 800 })
    }, dot ? 0 : 1500)
    setFieldOn(true)
    void keepAwake(true)
  }
  const stopField = () => { void keepAwake(false); coneRef.current?.setFollow(false); mapRef.current?.easeTo({ pitch: 0, duration: 500 }); setFieldOn(false) }
  const [online, setOnline] = useState(navigator.onLine)
  const [mapReady, setMapReady] = useState(false)
  const tripStore = useActiveTrip()
  useEffect(() => watchAlerts(), [])
  const [notes, setNotes] = useState<FieldNote[]>([])
  const [openNoteId, setOpenNoteId] = useState<string | null>(null)
  const [skiAt, setSkiAt] = useState<[number, number] | null>(null)
  const [place, setPlace] = useState<Place | null>(null)
  const parking = useMemo<DescentTarget[]>(() => notes.filter((n) => n.kind === 'parking' && n.lat != null)
    .map((n) => ({ name: n.title || 'Parking', kind: 'parking', lng: n.lng!, lat: n.lat! })), [notes])
  const [noteAt, setNoteAt] = useState<{ lng: number; lat: number; n: number } | null>(null)
  const panelRef = useRef<(p: Panel) => void>(() => {})
  panelRef.current = (p: Panel) => setPanel(p)
  const [avOn, setAvOn] = useState(true)
  const [dangerOn, setDangerOn] = useState(true)
  const [landOn, setLandOn] = useState(false)
  const exposureBeforeLand = useRef(true)
  const [riversOn, setRiversOn] = useState(() => localStorage.getItem('backcountry.riversOn') === '1')
  const [riverNote, setRiverNote] = useState<string | undefined>()
  const [snowOn, setSnowOn] = useState(() => localStorage.getItem('backcountry.snowOn') === '1')
  const [wideView, setWideView] = useState(false)
  const [popupOpen, setPopupOpen] = useState(false)
  const zones = useSyncExternalStore(subscribeZones, getZones)
  const [avData, setAvData] = useState<AvalancheData | null>(null)
  const avRef = useRef<AvalancheData | null>(null)
  avRef.current = avData

  useEffect(() => {
    registerTerrainProtocols()
    registerExposureProtocol()
    const map = new maplibregl.Map({
      container: mapEl.current!,
      style: buildStyle(),
      center: [-111.66, 40.6],
      zoom: 12,
      pitch: 60,
      maxPitch: 85,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2), // 3× phones: a third of the pixels, much smoother 3D
      attributionControl: { compact: true },
    })
    mapRef.current = map
    map.on('zoom', () => setWideView(map.getZoom() < DANGER_MAX_ZOOM))
    map.once('load', () => {
      addDangerLayer(map)
      addAvalancheLayer(map)
      addTourLayer(map)
      addMyTracksLayer(map)
      addLiveLayer(map)
      addRouteLayer(map)
      addLandLayer(map)
      addRiverLayer(map)
      addSnowLayer(map)
      addNotesLayer(map)
      setMapReady(true)
    })
    loadNotes().then(setNotes).catch(() => {})
    loadAvalanches().then(setAvData).catch(() => setAvData({ updated: null, source: '', records: [] }))
    ;(window as unknown as { __map: MlMap }).__map = map // handy for debugging in the console
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    const geo = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true })
    geoRef.current = geo
    map.addControl(geo, 'top-right')
    const cone = new HeadingCone(map, geo)
    coneRef.current = cone
    cone.onChange = () => setConeState({ has: cone.heading != null, follow: cone.following })
    // The iPhone compass permission prompt has to come from a tap: hook the locate button.
    map.getContainer().addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.maplibregl-ctrl-geolocate')) void cone.enable()
    }, true)
    geo.on('trackuserlocationstart', () => { void cone.enable() }) // Android: no prompt needed
    map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-left')
    installTrackpadGestures(map)

    const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: '280px' })
    let tapN = 0
    const showRecord = (id: string) => {
      const r = avRef.current?.records.find((x) => x.id === id)
      tapN++ // a tap still loading must not replace this
      if (r) popup.setLngLat([r.lng, r.lat]).setHTML(recordHTML(r)).addTo(map)
    }
    // Tapping an item in the "nearby avalanches" list opens that record.
    popup.on('close', () => setPopupOpen(false))
    popup.on('open', () => {
      setPopupOpen(true)
      popup.getElement()?.addEventListener('click', (ev) => {
        const li = (ev.target as HTMLElement).closest('[data-av]') as HTMLElement | null
        if (li) showRecord(li.dataset.av!)
        const ski = (ev.target as HTMLElement).closest('[data-ski]') as HTMLElement | null
        if (ski) {
          const [x, y] = ski.dataset.ski!.split(',').map(Number)
          popup.remove()
          panelRef.current('none')
          setSkiAt([x, y])
        }
        const wp = (ev.target as HTMLElement).closest('[data-wp]') as HTMLElement | null
        if (wp) {
          const [x, y] = wp.dataset.wp!.split(',').map(Number)
          popup.remove()
          setOpenNoteId(null)
          setNoteAt({ lng: x, lat: y, n: Date.now() })
          panelRef.current('notes')
        }
        const act = (ev.target as HTMLElement).closest('[data-route]') as HTMLElement | null
        if (act) {
          const [x, y] = act.dataset.route!.split(',').map(Number)
          popup.remove()
          setPlanStart({ at: [x, y], n: Date.now() })
          panelRef.current('plan')
        }
      })
    })
    map.on('click', async (e: MapMouseEvent) => {
      const { lng, lat } = e.lngLat
      const tap = ++tapN
      popup.remove() // MapLibre's own closeOnClick also closed the popup this tap opens, so every second tap showed nothing
      if (mapClickRef.current?.([lng, lat])) return // route drawing
      const hit = map.getLayer('avalanches') && map.getLayoutProperty('avalanches', 'visibility') !== 'none'
        ? map.queryRenderedFeatures(e.point, { layers: ['avalanches'] })[0] : undefined
      if (hit) return showRecord(String(hit.properties.id))
      const snowHit = map.getLayer('snow-dot') && map.getLayoutProperty('snow-dot', 'visibility') !== 'none'
        ? map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: [...SNOW_LAYERS] })[0] : undefined
      if (snowHit) {
        const st = (await loadStations().catch(() => [])).find((s) => s.id === snowHit.properties.id)
        if (tap !== tapN) return
        if (st) {
          popup.setLngLat([st.lng, st.lat]).setHTML('<div class="pt">Reading the station…</div>').addTo(map)
          const snow = await stationSnow(st)
          if (tap === tapN) popup.setHTML(stationHTML(st, snow))
          return
        }
      }
      const riverHit = map.getLayer('river-dot') && map.getLayoutProperty('river-dot', 'visibility') !== 'none'
        ? map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: [...RIVER_LAYERS] })[0] : undefined
      if (riverHit) {
        const g = (await knownGauges()).find((x) => x.id === riverHit.properties.id)
        if (tap !== tapN) return
        if (g) {
          popup.setLngLat([g.lng, g.lat]).setHTML(gaugeHTML(g, undefined)).addTo(map)
          // Put the gauge low and centered, so the whole card fits between the top buttons and the credits.
          map.easeTo({ center: [g.lng, g.lat], offset: [0, map.getContainer().clientHeight * 0.18], duration: 400 })
          const d = await gaugeDetail(g)
          if (tap !== tapN) return
          popup.setHTML(gaugeHTML(g, d))
          // The popup focuses its first link, which can scroll a rising-water warning out of view.
          popup.getElement()?.querySelector('.snow-pop')?.scrollTo(0, 0)
          return
        }
      }
      const noteHit = map.getLayer('notes') ? map.queryRenderedFeatures(e.point, { layers: ['notes'] })[0] : undefined
      if (noteHit) {
        setOpenNoteId(String(noteHit.properties.id))
        return panelRef.current('notes')
      }
      const box: [[number, number], [number, number]] = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]]
      const resortHits = map.getLayer('lift-line') && map.getLayoutProperty('lift-line', 'visibility') !== 'none'
        ? map.queryRenderedFeatures(box, { layers: ['lift-line', 'run-line', 'run-area'] }) : []
      const seen = new Set<string>()
      const resortHTML = resortHits
        .sort((a, b) => (a.layer.id === 'lift-line' ? -1 : 0) - (b.layer.id === 'lift-line' ? -1 : 0))
        .filter((f) => { const k = `${f.properties.kind}${f.properties.name}`; if (seen.has(k)) return false; seen.add(k); return true })
        .slice(0, 3).map((f) => resortFeatureHTML(f.properties)).join('')
      const danger = dangerHTML(getZones(), [lng, lat])
      // Who manages the land can take longer than the terrain, so it fills in when it's ready.
      let land = 'Checking who manages this land…'
      void landAt(lng, lat).then(landHTML).catch(() => landHTML({ at: 255, near: [] })).then((html) => {
        land = html
        const el = tap === tapN ? popup.getElement()?.querySelector('[data-land]') : null
        if (el) el.innerHTML = html
      })
      popup.setLngLat(e.lngLat).setHTML(`<div class="pt">${danger}Reading terrain…</div>`).addTo(map)
      try {
        const [p, cls] = await Promise.all([queryPoint(lng, lat), exposureAt(runoutRef.current, lng, lat, map.getZoom() >= 14).catch(() => EXPOSURE_UNKNOWN as ExposureClass)])
        if (tap !== tapN) return // a newer tap has the popup: never show this spot's slope at that one
        popup.setHTML(
          `<div class="pt">${danger}${resortHTML}<b>${Math.round(p.elevationM * M_TO_FT).toLocaleString()} ft</b>
           <div>Slope <b>${p.slope.toFixed(0)}°</b> · Aspect <b>${aspectName(p.aspect)}</b> (${p.aspect.toFixed(0)}°)</div>
           <div>${exposureText(cls)}</div>
           <div data-land>${land}</div>
           ${avRef.current?.records.length ? nearbyHTML(nearby(avRef.current.records, lat, lng, NEARBY_MI * 1609.34), NEARBY_MI) : ''}
           <div class="muted">${lat.toFixed(5)}, ${lng.toFixed(5)}</div>
           <div class="popup-acts"><button class="popup-act" data-route="${lng},${lat}">Plan a route from here</button>
           <button class="popup-act ghost" data-wp="${lng},${lat}">Save waypoint</button></div>
           <button class="popup-act ski" data-ski="${lng},${lat}">⛷ Ski it from here: where does it go?</button></div>`,
        )
      } catch {
        if (tap !== tapN) return
        popup.setHTML(`<div class="pt">${danger}No terrain data here (offline and not downloaded?)</div>`)
      }
    })

    const up = () => setOnline(true), down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Sync layer state to the map once the style is ready.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    {
      for (const b of BASEMAPS) map.setLayoutProperty(b.id, 'visibility', b.id === basemap ? 'visible' : 'none')
      for (const id of NATURAL_LAYERS) map.setLayoutProperty(id, 'visibility', basemap === NATURAL.id || (id === 'peaks' && basemap === 'usgs-imagery') ? 'visible' : 'none')
      for (const id of WINTER_LAYERS) map.setLayoutProperty(id, 'visibility', basemap === 'usgs-imagery' ? 'visible' : 'none')
      map.setLayoutProperty('land', 'visibility', landOn ? 'visible' : 'none')
      map.setLayoutProperty('slope', 'visibility', slopeOn ? 'visible' : 'none')
      map.setPaintProperty('slope', 'raster-opacity', slopeOpacity)
      map.setLayoutProperty('aspect', 'visibility', aspectOn ? 'visible' : 'none')
      map.setLayoutProperty('exposure', 'visibility', exposureOn ? 'visible' : 'none')
      map.setLayoutProperty('avalanches', 'visibility', avOn ? 'visible' : 'none')
      if (avData) setAvalancheData(map, avData.records)
      const src = map.getSource('exposure') as RasterTileSource | undefined
      const tiles = exposureTiles(runout)
      if (src && src.tiles?.[0] !== tiles[0]) src.setTiles(tiles)
      map.setLayoutProperty('hillshade', 'visibility', hillshadeOn ? 'visible' : 'none')
      for (const id of RESORT_LAYERS) map.setLayoutProperty(id, 'visibility', resortsOn ? 'visible' : 'none')
      map.setLayoutProperty('match', 'visibility', filterOn ? 'visible' : 'none')
      const ms = map.getSource('match') as RasterTileSource | undefined
      const mt = filterTiles(filter)
      if (ms && ms.tiles?.[0] !== mt[0]) ms.setTiles(mt)
      map.setTerrain(terrain3d ? { source: 'dem-terrain', exaggeration } : null)
    }
  }, [mapReady, avOn, avData, basemap, landOn, slopeOn, slopeOpacity, aspectOn, exposureOn, runout, hillshadeOn, resortsOn, terrain3d, exaggeration, filterOn, filter])

  // Avalanche danger by zone: check for new ratings while the app is open, and redraw so expired ones drop off.
  useEffect(() => {
    const go = () => { if (document.visibilityState === 'visible') refreshZones().then(() => { if (mapReady && mapRef.current) setDangerData(mapRef.current, getZones()) }).catch(() => {}) }
    go()
    const t = setInterval(go, 5 * 60_000)
    document.addEventListener('visibilitychange', go)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', go) }
  }, [mapReady])
  useEffect(() => {
    const m = mapRef.current
    if (mapReady && m) for (const id of DANGER_LAYERS) m.setLayoutProperty(id, 'visibility', dangerOn ? 'visible' : 'none')
  }, [mapReady, dangerOn])

  useEffect(() => {
    const m = mapRef.current
    try { localStorage.setItem('backcountry.riversOn', riversOn ? '1' : '0') } catch { /* storage full or blocked */ }
    if (!mapReady || !m) return
    for (const id of RIVER_LAYERS) m.setLayoutProperty(id, 'visibility', riversOn ? 'visible' : 'none')
    if (!riversOn) return
    let t = 0
    const go = () => { clearTimeout(t); t = window.setTimeout(() => { refreshRivers(m).then(setRiverNote).catch(() => setRiverNote('River gauges didn’t load.')) }, 600) }
    go()
    const every = setInterval(go, 15 * 60_000)
    m.on('moveend', go)
    return () => { clearTimeout(t); clearInterval(every); m.off('moveend', go) }
  }, [mapReady, riversOn])

  useEffect(() => {
    const m = mapRef.current
    localStorage.setItem('backcountry.snowOn', snowOn ? '1' : '0')
    if (!mapReady || !m) return
    for (const id of SNOW_LAYERS) m.setLayoutProperty(id, 'visibility', snowOn ? 'visible' : 'none')
    if (!snowOn) return
    let t = 0
    const go = () => { clearTimeout(t); t = window.setTimeout(() => { loadStations().then((all) => refreshSnow(m, all)).catch(() => setToast('Snow stations didn’t load.')) }, 400) }
    go()
    m.on('moveend', go)
    return () => { clearTimeout(t); m.off('moveend', go) }
  }, [mapReady, snowOn])

  useEffect(() => {
    if (mapReady && mapRef.current) setNotesData(mapRef.current, notes)
  }, [mapReady, notes])

  const toggle = (p: Panel) => {
    // From the menu these open at their list, not at the note, new waypoint or tour opened last time.
    if (p === 'notes') { setOpenNoteId(null); setNoteAt(null) }
    if (p === 'tours') setTourOpenId(null)
    setPanel(panel === p ? 'none' : p)
  }

  // Entering 3D tilts the camera into the mountains; leaving it flattens back to a map.
  const toggle3d = (on: boolean) => {
    setTerrain3d(on)
    const m = mapRef.current
    if (!m) return
    if (on) m.easeTo({ pitch: 68, zoom: Math.max(m.getZoom(), 12.5), duration: 1200 })
    else m.easeTo({ pitch: 0, bearing: 0, duration: 800 })
  }

  const flyTo = (zoneId: string) => {
    const z = ZONES.find((z) => z.id === zoneId)
    if (z) mapRef.current?.flyTo({ center: z.center, zoom: z.zoom })
  }

  // Fly to a searched place, tilted so the mountains stand up.
  const goTo = (p: Place) => {
    rememberPlace(p)
    setSkiAt(null)
    setPlace(p)
    setPanel('none')
    const m = mapRef.current
    if (!m) return
    const fit = p.zoom == null && p.bbox ? m.cameraForBounds(p.bbox, { padding: 40, maxZoom: 14 }) : undefined
    m.flyTo({ center: fit?.center ?? [p.lng, p.lat], zoom: p.zoom ?? fit?.zoom ?? 14, pitch: terrain3d ? 62 : 0, duration: 2500,
      offset: [0, -m.getContainer().clientHeight * (window.innerWidth < 768 ? 0.2 : 0)] }) // clear of the card on a phone
  }

  return (
    <div className="app">
      <div ref={mapEl} className="map" />
      <Welcome />

      <div className="topbar">
        <div className="brand"><Mountain size={18} strokeWidth={2.4} /><span>Backcountry</span></div>
        <button className="search-btn" onClick={() => toggle('search')} aria-label="Find a place" title="Find a place"><Search size={18} /></button>
        <button className="sos-btn" onClick={() => setPanel(panel === 'sos' ? 'none' : 'sos')} aria-label="Emergency SOS">SOS</button>
        <select defaultValue="" onChange={(e) => flyTo(e.target.value)} aria-label="Jump to zone">
          <option value="" disabled>Jump to…</option>
          {ZONES.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </select>
        {!online && <span className="badge">Offline</span>}
        {recording && panel !== 'none' && (
          <button className="badge rec" onClick={() => setPanel('none')}>● {recording.status === 'paused' ? 'Paused' : 'REC'}</button>
        )}
      </div>
      {tripStore.active ? <TripBanner trip={tripStore.active} onOpen={() => setPanel('safety')} /> : <AlertBanner onOpen={() => setPanel('safety')} />}

      <div className="fab-col">
        <button className={`fab field ${fieldOn ? 'on' : ''}`} onClick={() => (fieldOn ? stopField() : startField())}
          aria-label={fieldOn ? 'Leave field mode' : 'Field mode: record, follow me and alert in avalanche terrain'} title="Field mode">
          <Navigation size={19} />
        </button>
        {coneState.has && (
          <button className={`fab ${coneState.follow ? 'on' : ''}`} onClick={() => coneRef.current?.setFollow(!coneState.follow)}
            aria-label="Turn the map with my phone" title="Turn the map with my phone"><Compass size={19} /></button>
        )}
        <button className={`fab ${terrain3d ? 'on' : ''}`} onClick={() => toggle3d(!terrain3d)} aria-label="3D terrain" title="3D terrain">3D</button>
      </div>
      {toast && <div className="toast glass" onClick={() => setToastRaw(null)}>{toast}</div>}
      {coneState.follow && panel === 'none' && <CompassTune />}
      {terrain3d && panel === 'none' && !popupOpen && ( // it would cover the popup on a phone
        <div className="view3d glass">
          <span>Relief</span>
          {[1, 1.4, 2].map((x) => (
            <button key={x} className={exaggeration === x ? 'on' : ''} onClick={() => setExaggeration(x)}>{x}×</button>
          ))}
          <span className="sep" />
          <span>Look</span>
          <div className="face4">
            {([['N', 0], ['E', 90], ['S', 180], ['W', 270]] as const).map(([l, b]) => (
              <button key={l} title={`Look ${({ N: 'north', E: 'east', S: 'south', W: 'west' })[l]}`}
                onClick={() => mapRef.current?.easeTo({ bearing: b, pitch: Math.max(mapRef.current.getPitch(), 60), duration: 900 })}>{l}</button>
            ))}
          </div>
          <button className="from-me" title="See it from where you're standing" onClick={async () => {
            const m = mapRef.current; if (!m) return
            try { setToast(await viewFromMe(m)) } catch { setToast('Turn on location for this site to see the view from where you are.') }
          }}>From me</button>
          <span className="sep" />
          <button className={basemap === NATURAL.id ? 'on' : ''} onClick={() => setBasemap(basemap === NATURAL.id ? 'usgs-topo' : NATURAL.id)}>Natural</button>
          <button className={basemap === 'usgs-imagery' ? 'on' : ''} onClick={() => setBasemap(basemap === 'usgs-imagery' ? 'usgs-topo' : 'usgs-imagery')}>Satellite</button>
        </div>
      )}
      {filterOn ? <div className="legend"><div><i style={{ background: 'rgb(0,214,255)' }} />Matches your filter</div></div> : landOn ? <LandLegend /> : wideView && dangerOn && zones ? <DangerLegend /> : exposureOn ? <ExposureLegend /> : slopeOn ? <SlopeLegend /> : aspectOn ? <AspectLegend /> : null}

      <nav className="nav">
        <div className="nav-brand"><Mountain size={24} strokeWidth={2.4} /><span>Backcountry</span></div>
        {([
          ['layers', LayersIcon, 'Map'], ['plan', RouteIcon, 'Plan'], ['weather', CloudSnow, 'Weather'], ['tours', Footprints, 'Tours'],
          ['notes', NotebookPen, 'Notes'], ['learn', GraduationCap, 'Learn'], ['safety', ShieldPlus, 'Safety'],
        ] as [Panel, LucideIcon, string][]).map(([id, Icon, label]) => (
          <button key={id} className={`${panel === id ? 'on' : ''} ${id === 'safety' ? 'safety' : ''}`} onClick={() => toggle(id)}>
            <Icon size={22} strokeWidth={panel === id ? 2.4 : 1.9} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {panel === 'layers' && (
        <Sheet title="Map layers" onClose={() => setPanel('none')}>
          <button className="offline-entry" onClick={() => setPanel('offline')}>
            <Download size={18} /> <span><b>Offline maps</b><small>Download a zone for no-signal use</small></span>
          </button>
          <h3>Base map</h3>
          <div className="seg">
            {[NATURAL, ...BASEMAPS].map((b) => (
              <button key={b.id} className={b.id === basemap ? 'on' : ''} onClick={() => setBasemap(b.id)}>{b.name}</button>
            ))}
          </div>
          <h3>Overlays</h3>
          <label>
            <input type="checkbox" checked={tracksOn} onChange={(e) => { setTracksOn(e.target.checked); if (mapRef.current) setMyTracksVisible(mapRef.current, e.target.checked) }} />
            My tours &amp; plans (pink: tours you've done, dashed = skinning up, solid = skiing down; violet: planned routes)
          </label>
          <label>
            <input type="checkbox" checked={exposureOn} onChange={(e) => {
              setExposureOn(e.target.checked)
              if (e.target.checked) { setSlopeOn(false); setLandOn(false) }
              const m = mapRef.current
              if (e.target.checked && m && m.getZoom() < EXPOSURE_MIN_ZOOM) m.easeTo({ zoom: EXPOSURE_MIN_ZOOM })
            }} />
            Avalanche terrain &amp; exposure
          </label>
          {exposureOn && (
            <>
              <div className="seg">
                <button className={runoutAuto ? 'on' : ''} onClick={() => setRunoutAuto(true)}>Auto (from snowfall)</button>
                {RUNOUT_PRESETS.map((r) => (
                  <button key={r.id} className={!runoutAuto && r.alpha === runout ? 'on' : ''} onClick={() => { setRunoutAuto(false); setRunout(r.alpha) }}>
                    {r.label} runout
                  </button>
                ))}
              </div>
              {runoutAuto ? (
                <p className="muted">
                  {snowRun ? <>{snowRun.reason}. From {snowRun.stations.map((x) => `${x.name} (${x.date.slice(5)})`).join(', ')} snow reports and the NWS forecast. A rule of thumb (about 1° longer per 5″ of new snow), not a forecast: check the UAC.</> : 'Reading recent snowfall…'}
                </p>
              ) : <p className="muted">{RUNOUT_PRESETS.find((r) => r.alpha === runout)?.help}</p>}
            </>
          )}
          <label><input type="checkbox" checked={precipOn} onChange={(e) => setPrecipOn(e.target.checked)} /> Radar &amp; forecast precipitation</label>
          <label><input type="checkbox" checked={dangerOn} onChange={(e) => setDangerOn(e.target.checked)} /> Avalanche danger by forecast zone (zoom out to see it)</label>
          {dangerOn && <p className="muted small">{zones ? `Official ratings from avalanche.org, checked ${new Date(zones.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Tap a zone for its rating and full forecast.` : zones === null ? 'Danger ratings didn’t load. They need signal the first time.' : 'Loading danger ratings…'}</p>}
          <label><input type="checkbox" checked={landOn} onChange={(e) => {
            const on = e.target.checked
            setLandOn(on)
            if (on) { exposureBeforeLand.current = exposureOn; setExposureOn(false); setSlopeOn(false) } else if (exposureBeforeLand.current) setExposureOn(true)
          }} /> Public and private land</label>
          {landOn && <p className="muted small">Avalanche terrain is hidden while this is on. Stripes mean private, or that the map doesn’t say who owns it. From the BLM. Boundaries can be off.</p>}
          <label><input type="checkbox" checked={riversOn} onChange={(e) => {
            setRiversOn(e.target.checked)
            const m = mapRef.current
            if (e.target.checked && m && m.getZoom() < RIVER_MIN_ZOOM) m.easeTo({ zoom: RIVER_MIN_ZOOM })
          }} /> River gauges: flow and water temperature</label>
          {riversOn && <>
            <p className="muted small river-key">{Object.values(LEVELS).map((l) => <span key={l.words}><i style={{ background: l.color }} />{l.words}</span>)}<span><i style={{ background: '#6b7280' }} />Can’t compare</span></p>
            <p className="muted small">Compared with this date in past years. Tap a gauge for its last 7 days.{riverNote ? ` ${riverNote}` : ''}</p>
          </>}
          <label><input type="checkbox" checked={snowOn} onChange={(e) => setSnowOn(e.target.checked)} /> Snow stations: depth and 24-hour change</label>
          {snowOn && <p className="muted small">Tap a station for the last 7 days. Gray stations have no current reading, or haven’t loaded: zoom in.</p>}
          <label><input type="checkbox" checked={avOn} onChange={(e) => setAvOn(e.target.checked)} /> Avalanche history</label>
          {avOn && <AvalancheStatus data={avData} />}
          <label><input type="checkbox" checked={filterOn} onChange={(e) => { setFilterOn(e.target.checked); if (e.target.checked) setSlopeOn(false) }} /> Terrain filter (match the forecast)</label>
          {filterOn && <TerrainFilterControls value={filter} onChange={setFilter} />}
          <label><input type="checkbox" checked={slopeOn} onChange={(e) => { setSlopeOn(e.target.checked); if (e.target.checked) setLandOn(false) }} /> Slope angle</label>
          {slopeOn && (
            <input type="range" min={0.2} max={0.9} step={0.05} value={slopeOpacity}
              onChange={(e) => setSlopeOpacity(Number(e.target.value))} aria-label="Slope opacity" />
          )}
          <label><input type="checkbox" checked={aspectOn} onChange={(e) => setAspectOn(e.target.checked)} /> Aspect</label>
          <label><input type="checkbox" checked={hillshadeOn} onChange={(e) => setHillshadeOn(e.target.checked)} /> Hillshade</label>
          <label><input type="checkbox" checked={resortsOn} onChange={(e) => setResortsOn(e.target.checked)} /> Ski resorts: lifts &amp; runs</label>
          {resortsOn && <p className="muted small"><span className="runkey"><i style={{ background: '#16a34a' }} />Easier <i style={{ background: '#2563eb' }} />Intermediate <i style={{ background: '#111827' }} />Advanced/expert <i className="lift" />Lift</span>Lift and run names appear as you zoom in. Resorts are closed to uphill travel on many days; check each resort's uphill policy.</p>}
          <label><input type="checkbox" checked={terrain3d} onChange={(e) => toggle3d(e.target.checked)} /> 3D terrain</label>
          {aspectOn && <AspectLegend inline />}
          <p className="muted">Tap anywhere on the map for elevation, slope and aspect.</p>
          {finePointer() && (
            <p className="muted">
              <b>Laptop:</b> in 3D, move two fingers to look around (sideways orbits, up/down tilts) and pinch to zoom. In 2D, swipe sideways to turn the map.
              <label className="turn-dir"><input type="checkbox" defaultChecked={turnDir() === -1} onChange={(e) => setTurnDir(e.target.checked ? -1 : 1)} /> Reverse the sideways turn (on by default)</label>
              Tap the compass (top right) to face north again. ◎ centres the map on you.
            </p>
          )}
        </Sheet>
      )}

      <div className="bottomstack">
        {precipOn && mapReady && mapRef.current && <PrecipBar map={mapRef.current} onClose={() => setPrecipOn(false)} />}
        {recording && mapReady && mapRef.current && (
          <RecordCard map={mapRef.current} alpha={runout} trip={tripStore.active} getHeading={getHeading}
            onFinished={(t) => { setTourOpenId(t.id); setPanel('tours') }} />
        )}
      </div>

      {panel === 'search' && <PlaceSearch onPick={goTo} onClose={() => setPanel('none')} />}
      {place && mapRef.current && (
        <PlaceCard key={`${place.lng},${place.lat}`} map={mapRef.current} place={place} alpha={runout} hidden={panel !== 'none' || !!skiAt || !!fly || !!recording}
          longRunout={!runoutAuto && runout <= DEFAULT_RUNOUT.alpha} onLongRunout={() => { setRunoutAuto(false); setRunout(DEFAULT_RUNOUT.alpha) }}
          onSave={() => { setOpenNoteId(null); setNoteAt({ lng: place.lng, lat: place.lat, n: Date.now() }); setPanel('notes') }}
          onClose={() => setPlace(null)} />
      )}
      {skiAt && !fly && mapRef.current && (
        <SkiFrom map={mapRef.current} at={skiAt} alpha={runout} parking={parking} onClose={() => setSkiAt(null)} />
      )}
      {fly && mapRef.current && (
        <FlyThrough map={mapRef.current} samples={fly.samples} name={fly.name} times={fly.times} startAt={fly.startAt} tourId={fly.tourId} onClose={() => setFly(null)}
          ensure3d={() => { if (!terrain3d) toggle3d(true) }} />
      )}

      {mapReady && mapRef.current && (
        <Planner map={mapRef.current} ask={askParam} active={panel === 'plan'} alpha={runout} clickRef={mapClickRef} startAt={planStart}
          onClose={() => setPanel('none')}
          onFly={(samples, name, opts) => { setPanel('none'); setFly({ samples, name, ...opts }) }} />
      )}

      {panel === 'weather' && (
        <WeatherPanel onClose={() => setPanel('none')} precipOn={precipOn}
          onTogglePrecip={() => { setPrecipOn(!precipOn); if (!precipOn) setPanel('none') }}
          getMapCenter={() => { const c = mapRef.current!.getCenter(); return { lat: c.lat, lng: c.lng } }} />
      )}

      {panel === 'safety' && <SafetyPanel store={tripStore} onClose={() => setPanel('none')} />}

      {panel === 'tours' && (
        <Suspense fallback={<LoadingSheet />}>
        <ToursPanel key={toursKey} alpha={runout} notes={notes} openId={tourOpenId}
          onFly={(samples, name, opts) => { setPanel('none'); setFly({ samples, name, ...opts }) }}
          onRecordStart={() => { setPanel('none'); void coneRef.current?.enable(); geoRef.current?.trigger() }}
          onClose={() => { setPanel('none'); setTourOpenId(null) }}
          onShow={(t) => mapRef.current && showTour(mapRef.current, t)}
          onShowAll={() => { const m = mapRef.current; if (!m) return; setPanel('none'); setTracksOn(true); const n = fitAllTracks(m); if (!n) setToast('No saved tours or planned routes yet.') }} />
        </Suspense>
      )}

      {panel === 'notes' && (
        <NotesPanel notes={notes} onChange={setNotes} openId={openNoteId} newAt={noteAt}
          onClose={() => { setPanel('none'); setOpenNoteId(null); setNoteAt(null) }}
          getMapCenter={() => { const c = mapRef.current!.getCenter(); return { lat: c.lat, lng: c.lng } }}
          onFocus={(n) => n.lat != null && mapRef.current?.flyTo({ center: [n.lng!, n.lat], zoom: Math.max(14, mapRef.current.getZoom()) })} />
      )}

      {panel === 'sos' && <SosSheet onClose={() => setPanel('none')} />}
      {panel === 'learn' && <Suspense fallback={<LoadingSheet />}><LearnPanel onClose={() => setPanel('none')} /></Suspense>}

      {panel === 'offline' && (
        <OfflinePanel
          onClose={() => setPanel('none')}
          basemap={basemap}
          getViewBBox={() => {
            const b = mapRef.current!.getBounds()
            return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
          }}
        />
      )}
    </div>
  )
}

function LoadingSheet() {
  return <div className="sheet"><p className="muted" style={{ padding: '24px 0' }}>Loading…</p></div>
}

function AvalancheStatus({ data }: { data: AvalancheData | null }) {
  if (!data) return <p className="muted">Loading avalanche records…</p>
  if (!data.records.length) {
    return <p className="muted">No avalanche records loaded yet. They'll appear once the Utah Avalanche Center data feed is connected.</p>
  }
  return (
    <>
      <div className="legend inline">
        {Object.values(OUTCOME_STYLE).map((o) => (
          <div key={o.label}><i style={{ background: o.color, borderRadius: '50%' }} />{o.label}</div>
        ))}
      </div>
      <p className="muted">
        {data.records.length.toLocaleString()} records from {data.source}
        {data.updated ? `, updated ${new Date(data.updated).toLocaleDateString()}` : ''}. Bigger dot = bigger slide; faded = older.
      </p>
    </>
  )
}

function DangerLegend() {
  return (
    <div className="legend danger-legend">
      <b>Avalanche danger today</b>
      {RATING_NAMES.map((n, i) => <div key={n}><i style={{ background: RATING_COLORS[i] }} />{i + 1} {n}</div>)}
      <div><i style={{ background: '#9ca3af' }} />No rating: don’t assume it’s safe</div>
    </div>
  )
}

function ExposureLegend() {
  return (
    <div className="legend">
      {EXPOSURE_CLASSES.map((k) => (
        <div key={k.cls}><i style={{ background: k.css }} />{k.label}</div>
      ))}
      <div className="muted small">Uncolored = not in or below avalanche terrain</div>
    </div>
  )
}

function SlopeLegend() {
  return (
    <div className="legend">
      {SLOPE_CLASSES.map((k) => (
        <div key={k.label}><i style={{ background: `rgb(${k.color.join(',')})` }} />{k.label}</div>
      ))}
    </div>
  )
}

function AspectLegend({ inline }: { inline?: boolean }) {
  return (
    <div className={inline ? 'legend inline' : 'legend'}>
      {ASPECTS.map((a) => (
        <div key={a}><i style={{ background: `rgb(${ASPECT_COLORS[a].join(',')})` }} />{a}</div>
      ))}
    </div>
  )
}

function OfflinePanel({ basemap, getViewBBox, onClose }: { basemap: string; getViewBBox: () => BBox; onClose: () => void }) {
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null)
  const [status, setStatus] = useState('')
  const [usage, setUsage] = useState<string>('')
  const abortRef = useRef<AbortController | null>(null)
  const base = BASEMAPS.find((b) => b.id === basemap) ?? BASEMAPS[0]
  const offlineBase = base.offline ? base : BASEMAPS[0]

  const refreshUsage = async () => {
    const e = await storageEstimate()
    if (e) setUsage(`${e.usedMB.toFixed(0)} MB used of ~${(e.quotaMB / 1000).toFixed(1)} GB available`)
  }
  useEffect(() => { refreshUsage() }, [])

  const download = async (bbox: BBox, name: string) => {
    const n = countTiles(bbox, offlineBase.id)
    if (n > MAX_TILES) { setStatus(`That area is too big to save (${n.toLocaleString()} tiles, the most is ${MAX_TILES.toLocaleString()}). Zoom in and try again.`); return }
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    const plan = planDownload(bbox, offlineBase.id)
    setStatus(`Downloading ${name} (${plan.urls.length.toLocaleString()} tiles)…`)
    setProgress({ done: 0, total: plan.urls.length, failed: 0 })
    // Starting another area cancels this download, and then the panel belongs to the new one.
    const current = () => abortRef.current === ac
    try {
      const r = await runDownload(plan, (done, total, failed) => { if (current() && !ac.signal.aborted) setProgress({ done, total, failed }) }, ac.signal)
      if (!current()) return
      setStatus(ac.signal.aborted ? 'Cancelled.' : `${name} saved for offline${r.failed ? ` (${r.failed} tiles failed — try again)` : ''}.`)
      if (ac.signal.aborted) setProgress(null)
    } catch (e) {
      if (!current()) return
      setProgress(null)
      // Clearing offline data stops the download and shows its own message.
      if ((e as Error).name !== 'AbortError') setStatus(`${name} wasn't saved: ${(e as Error).message}`)
    }
    refreshUsage()
  }

  return (
    <Sheet title="Offline maps" onClose={onClose}>
      <p className="muted">
        Saves {offlineBase.name} + terrain data (slope, aspect, 3D all work offline). Download on Wi-Fi before you go.
        {!base.offline && ` ${base.name} can't be saved offline; USGS Topo will be used.`}
      </p>
      <div className="zones">
        {ZONES.map((z) => (
          <button key={z.id} onClick={() => download(z.bbox, z.name)}>{z.name}</button>
        ))}
        <button onClick={() => download(getViewBBox(), 'Current view')}>Current view</button>
      </div>
      {progress && (
        <div className="progress">
          <div style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} />
        </div>
      )}
      {status && <p>{status}</p>}
      <div className="row">
        {progress && progress.done < progress.total && <button onClick={() => abortRef.current?.abort()}>Cancel</button>}
        <button className="danger" onClick={async () => { await clearOffline(); setStatus('Offline data cleared.'); refreshUsage() }}>
          Clear offline data
        </button>
      </div>
      <p className="muted">{usage}</p>
    </Sheet>
  )
}

/** Fine-tune the compass while following heading: point at something you can see on the map. */
function CompassTune() {
  const [off, setOff] = useState(getCompassOffset)
  const nudge = (d: number) => setOff(setCompassOffset(off + d))
  return (
    <div className="compass-tune glass">
      <span>Cone off? Point at a lift or peak and nudge</span>
      <div>
        <button onClick={() => nudge(-2)} aria-label="Rotate cone left">⟲ 2°</button>
        <b onClick={() => setOff(setCompassOffset(0))} title="Reset">{off > 0 ? '+' : ''}{off}°</b>
        <button onClick={() => nudge(2)} aria-label="Rotate cone right">2° ⟳</button>
      </div>
    </div>
  )
}
