# Backcountry — Project Plan

A free, self-built backcountry ski route planner for the central Wasatch:
Park City ridgeline, Big & Little Cottonwood Canyons, and the Sundance / Timpanogos area.

> **Safety note:** this tool helps with planning. It never replaces the Utah Avalanche
> Center forecast, avalanche training (AIARE 1+), proper gear, partners, or judgment in the field.

---

## 1. Goals

| # | Feature | What it means |
|---|---------|---------------|
| 1 | **Detailed terrain map** | High-res topo + hillshade, contour lines, zoom to individual gullies |
| 2 | **Slope angle & aspect layers** | Color-coded slope angle (the 30–45° avalanche band), aspect (N/NE/E…) and elevation bands |
| 3 | **Route drawing** | Tap to draw a route; see distance, vertical gain/loss, elevation profile, max slope, time estimate |
| 4 | **Weather** | Point forecast for the route (temp, wind, snowfall, freezing level) |
| 5 | **Snowpack** | Snow depth / new snow / SWE from nearby SNOTEL stations + a gridded snow-depth layer |
| 6 | **Avalanche forecast** | Daily UAC danger rating + danger rose (aspect × elevation), overlaid on the map |
| 7 | **Auto route planner** | Give start, end (or "loop") and time available → app proposes a route that fits the time and avoids terrain that matches today's dangerous aspects/elevations |
| 8 | **Field use** | Works on a phone, offline maps for no-service zones, GPX export to Garmin/other apps |

## 2. Free data sources

| Need | Source | Notes |
|------|--------|-------|
| Elevation (the core of everything) | **USGS 3DEP 1 m lidar DEM** (+ Utah UGRC lidar) | Free; 1 m resolution covers the whole area. Used for hillshade, slope, aspect, routing |
| Basemap | OpenTopoMap / USGS National Map tiles / OpenStreetMap | Trails, roads, trailheads, place names |
| Weather | **NWS API** (`api.weather.gov`) + **Open-Meteo** | Free, no key. NWS gridpoint forecasts include snowfall amount |
| Snowpack (stations) | **NRCS SNOTEL** (AWDB API) | Stations e.g. Brighton, Snowbird, Thaynes Canyon, Mill-D North, Cascade Mountain, Timpanogos Divide |
| Snowpack (gridded) | **NOAA NOHRSC SNODAS** | Daily ~1 km snow depth & SWE grid → map layer |
| Weather stations | MesoWest / Synoptic (free tier key) | Ridge-top wind, recent snow at UDOT/ski-area stations |
| Avalanche | **Utah Avalanche Center** forecasts (Salt Lake + Provo regions) | Danger rating, danger rose, problems, discussion |

## 3. Architecture

```
 Phone / laptop browser (installable PWA)
 ┌──────────────────────────────────────────────┐
 │ React + TypeScript + MapLibre GL             │
 │  - map, layers, route drawing, profile chart │
 │  - offline tile cache (service worker)       │
 └───────────────┬──────────────────────────────┘
                 │ JSON / tiles
 ┌───────────────▼──────────────────────────────┐
 │ API server — Python FastAPI                  │
 │  - /weather, /snowpack, /avalanche (cached)  │
 │  - /route/analyze, /route/plan (A* on DEM)   │
 └───────────────┬──────────────────────────────┘
                 │
 ┌───────────────▼──────────────────────────────┐
 │ Data pipeline (run once, then nightly)       │
 │  - download 3DEP DEM tiles for the bbox      │
 │  - build hillshade/slope/aspect raster tiles │
 │  - pull SNODAS, SNOTEL, UAC daily            │
 └──────────────────────────────────────────────┘
```

**Why a web app (PWA) first:** one codebase works on phone and laptop, can be "installed" to
the home screen, and can cache maps offline. A native app can come later if needed.

**Area of interest (rough bbox):** lon −111.85 to −111.45, lat 40.30 to 40.72
(Park City ridgeline → Cottonwoods → Timpanogos/Sundance).

## 4. Smart route planner — how it works

1. **Cost grid** from the DEM (~5–10 m cells for speed). Each cell gets a travel cost:
   - Uphill skinning: comfortable up to ~25°; steeper needs switchbacks (more distance) or is blocked.
   - Downhill: fine on skiable slopes; cliffs/very steep terrain blocked.
   - **Avalanche penalty:** slopes 30–45° get a cost multiplier scaled by today's UAC danger for
     that cell's aspect + elevation band. Runout zones below steep slopes get a penalty too.
2. **Time model:** Munter method (standard in ski touring) — up ≈ 4 units/hr, down ≈ 10 units/hr,
   where 1 unit = 1 km horizontal or 100 m of climbing. Adjustable to your personal pace
   (and later calibrated from your own Garmin/Strava tours).
3. **Search:** A* path between start and end. For "I have N hours," search candidate
   objectives/loops and pick routes that maximize good skiing within the time budget,
   returning a few options ranked by time, vertical and avalanche exposure.
4. **Output:** route on map, elevation profile, time breakdown, list of avalanche-terrain
   segments with their aspect/angle, GPX download.

## 5. Phases

| Phase | Deliverable | Rough size |
|-------|-------------|-----------|
| **0. Setup** | Repo structure, frontend + backend scaffolds, CI, this plan | small |
| **1. Terrain map** | DEM pipeline for the bbox; hillshade, slope-angle, aspect layers; MapLibre map with layer toggles | medium |
| **2. Route drawing** | Draw/edit route, stats + elevation profile, Munter time, save routes locally, GPX import/export | medium |
| **3. Conditions** | Weather panel, SNOTEL station markers with charts, SNODAS snow-depth layer, UAC danger + rose; "conditions along my route" summary | medium |
| **4. Smart planner** | Cost grid + A*, avalanche-aware penalties, time-budget routes, multiple options | large |
| **5. Field-ready** | PWA install, offline tile download for selected zones, GPS "you are here", mobile polish | medium |
| **6. Later ideas** | Personal pace from Garmin/Strava, trip log, sun/shade timing by aspect, sharing routes with partners | — |

## 6. Hosting (free options)

- Frontend: GitHub Pages / Cloudflare Pages / Vercel (free).
- Backend: Fly.io / Render free tier, or run locally on a laptop to start.
- Terrain tiles: pre-generated and served as static files (PMTiles) — cheap and fast.

## 7. Decisions (Dec 2026)

- **Phone-friendly web app (PWA) first.** A native app may come later.
- **Offline is in scope from the start.** Zones download to the phone's cache.
- **Hosted, so it works from the phone anywhere.** The app is a static site. Live data that
  browsers can't fetch directly (UAC, SNOTEL) will be pulled by a scheduled GitHub Action
  into static JSON, so no server to run or pay for.
- **Phase 1 terrain uses AWS Terrain Tiles** (USGS 3DEP, about 10 m source in this area), with
  slope and aspect computed in the browser. Moving to the 1 m lidar (pre-built tiles) is a
  later upgrade if the 10 m detail isn't enough.

## 8. Status

- [x] Phase 0: setup
- [x] Phase 1: terrain map (slope, aspect, hillshade, 3D, tap-to-inspect, GPS, offline zones)
- [x] Avalanche terrain vs. exposure layer (see below)
- [~] Avalanche history: map layer, record popups and "avalanches near here" are built;
      waiting on a Utah Avalanche Center API token to load real records
- [x] Safety check-in v1 (no server): trip plan, gear check, contacts, share plan, calendar
      overdue reminder on the contact's phone, active-trip banner, out-safe / location / late texts,
      phone + watch safety setup checklist
- [x] Tours: FIT/ZIP/GPX import + analysis (segments, pace, HR, exposure time, aspects, profile)
- [x] Field notes (GPS, photos, red flags, pits, avalanches, weather), on-device storage
- [x] Learn: "Before your first tour" track complete; snow science lesson 1; other tracks outlined
- [ ] Learn: write the outlined lessons
- [x] Phase 2: route drawing (draw/drag/undo, stats, slope-shaded profile, Munter time from your
      own pace, exposure along the route, aspects, last-light start time, GPX in/out)
- [~] Phase 3: conditions (done: radar + HRRR forecast precipitation, NWS forecast with snow
      totals, alerts and daylight, weather hazards by activity, SNOTEL snow stations, and the official
      avalanche danger for every US zone; to do: a SNODAS snow-depth layer, and UAC's problems and danger
      rose by themselves instead of pasted)
- [x] Phase 4: smart planner v1 (A* skin track that avoids avalanche terrain / runouts, or fastest)
- [x] Phase 5: field polish (live GPS recording, 3D mode + fly-through, terrain filter, redesign
      with iPad/laptop layout, first-launch welcome, new icon)

## 8b. Compared with onX Backcountry (Dec 2026)

| onX Backcountry | Here |
|---|---|
| 3D maps, pinch/tilt/rotate | Yes: 3D mode, exaggeration, satellite, touch + trackpad gestures |
| 3D route fly-through | Yes, for planned routes and recorded/imported tours |
| Slope angle, aspect, avalanche terrain layers | Yes, plus exposure-to-runout model and terrain filter |
| Route builder with stats/profile | Yes, plus smart avalanche-avoiding routing |
| Offline maps | Yes, per zone |
| Track recording | Yes, live GPS with wake lock |
| Weather, avalanche forecasts | NWS + radar/HRRR; UAC forecast/danger waiting on API token |
| Waypoints / markups, sharing with friends | Field notes cover waypoints; sharing is a later idea |
| 1 m LiDAR terrain | Not yet (10 m 3DEP); see decisions above |
| Native iOS/Android app | PWA today; see below |

### Path to a native app
The PWA installs to the home screen and works offline. If App Store presence or background GPS
(recording with the screen locked) is wanted, wrap the same build with **Capacitor**: add
`@capacitor/core`, `@capacitor/ios`, and the background-geolocation plugin, point it at
`web/dist`, and build in Xcode. Needs an Apple Developer account ($99/yr). No code rewrite.

## 9. Avalanche terrain & exposure model

Two classes, computed in the browser from elevation data (works offline):

- **Avalanche terrain (solid red):** slopes of about 30° or more, in patches big enough to slide
  (isolated steep cells such as road cuts are ignored).
- **Exposed (orange stripes):** terrain *below* avalanche terrain that a slide could reach.
  It uses the alpha-angle energy-line model from avalanche hazard mapping: a slide can reach a
  point if the line from its start down to that point is at least alpha degrees steep. Runouts
  follow the fall line (±45°). Settings: Typical (24°), Long (20°, default, for Considerable+),
  Extreme (17°).

Limits: about 14 m resolution; ignores trees, snowpack, wind loading and known path histories;
doesn't catch small terrain traps. Use it to keep a margin, not as a guarantee.

## 10. Avalanche history data

The Utah Avalanche Center's site blocks automated scraping and offers an API that needs a
token (request at utahavalanchecenter.org/api-access). Plan once a token exists:

1. Store it as a GitHub Actions secret (`UAC_API_TOKEN`).
2. A scheduled workflow pulls avalanche observations for the Salt Lake and Provo regions,
   maps them to the schema in `web/src/lib/avalanches.ts`, and commits
   `web/public/data/avalanches.json`.
3. The same job can pull the daily forecast (danger rating + danger rose) for Phase 3.

---

## 11. Vision v2: a complete backcountry companion

The app grows from a map into a companion for the whole day: **learn → plan → go → record → review**.

| Module | What it does | Works offline? | Needs a server? |
|--------|--------------|----------------|-----------------|
| **A. Map & terrain** | Slope, aspect, exposure, history, offline zones | ✅ | No (done) |
| **B. Daily briefing** | UAC forecast (danger by aspect and elevation, avalanche problems, discussion), NWS weather, SNOTEL snow. Checks *your planned route* against today's danger rose and flags the segments that match | Last download | No (GitHub Action + UAC token) |
| **C. Learn** | A structured, evidence-based curriculum (below). Forecast terms link to the lesson that explains them | ✅ | No |
| **D. Field notes** | GPS-tagged notes, photos, and structured observations (red flags, snowpit, stability tests, weather). Stored on the phone, exportable, optional "send to UAC" | ✅ | No |
| **E. Tracking & activity data** | Record tours in the app; import GPX/FIT/TCX from Garmin, Strava and others; analyse vertical, pace, time in avalanche terrain, aspects skied; calibrate your personal Munter pace | ✅ (recording and import) | Only for Strava auto-sync |
| **F. Safety & check-in** | Trip plan shared with contacts, overdue alerts, live location share when you have signal | Partly | **Yes** |

### C. Learn: curriculum outline

Each lesson is short, cites its sources, and ends with a quiz or a field drill. Order:

1. **The avalanche triangle**: terrain, snowpack, weather, and the human factor on top.
2. **Terrain**: slope angle (why 30–45°), aspect, elevation bands, convexities, terrain traps,
   runout and alpha angles, ATES terrain ratings (simple / challenging / complex).
3. **Snow science**: snowpack metamorphism (rounding vs. faceting), temperature gradients,
   surface hoar, depth hoar, crusts, wind slabs, how weak layers persist.
4. **Avalanche problems**: the nine problem types in the Conceptual Model of Avalanche Hazard
   (Statham et al., 2018), and the likelihood × size behind each one.
5. **The danger scale**: the North American Public Avalanche Danger Scale, and how to read a
   UAC forecast and danger rose.
6. **Weather**: loading rates, wind transport, rapid warming, rain on snow.
7. **Observations and tests**: red flags (cracking, collapsing, recent slides), snowpits,
   Extended Column Test, Compression Test, Propagation Saw Test, what results mean and don't.
8. **Decision-making and human factors**: heuristic traps (McCammon's FACETS), group
   communication, Munter's reduction method and 3×3, Avaluator-style checklists, turnaround times.
9. **Companion rescue**: beacon search phases, probing, strategic shoveling, time-to-survival curves.
10. **Ski mountaineering skills**: skinning technique, kick turns, booting, crampons and axe,
    navigation, fitness and physiology (altitude, energy, cold).
11. **Formal training path**: AIARE 1 → Avalanche Rescue → AIARE 2 / Pro 1; mentorship; logging
    your own observations.

### F. Safety: what's realistic

Honest limits first:
- **A web app can't reliably run in the background on an iPhone.** With the screen off, iOS
  pauses it, so it can't continuously track you or detect an accident on its own.
- **Much of the Wasatch backcountry has no cell signal.** Anything that relies on your phone
  sending a message at the moment of an accident will often fail.
- **No app should call search and rescue automatically.** False alarms put rescuers at risk.
  Rescue in Salt Lake, Summit and Utah counties is dispatched through 911 (county sheriff SAR).

So the design is layered:

1. **Trip plan + overdue alert (core feature).** Before you leave: route, party, car, gear,
   return time. A server holds it. If you don't check in by your return time plus a grace period,
   your contacts get an alert with your plan, last known location and instructions (call 911,
   ask for county SAR). This works even if your phone is dead or out of signal, because the
   *server* sends it.
2. **Live location share when you have signal.** Periodic location pings while the app is open,
   plus a private link for your contacts.
3. **Satellite SOS on a dedicated device.** For real emergencies: Garmin inReach (SOS + MapShare
   live tracking), an iPhone 14 or newer (Emergency SOS via satellite), or a PLB. The app links
   to your MapShare page rather than reinventing it.
4. **Always:** beacon, shovel, probe, a partner, and someone at home who knows your plan.

Server for F (and Strava sync): a small free-tier service (e.g. Cloudflare Workers + scheduled
triggers + a small database) that sends email, and SMS if you're OK paying a few cents per text.

### Decisions (Dec 21, 2026)

- **Safety v1 runs with no server.** The overdue alarm is a calendar event on the contact's
  phone. Since Dec 30 an optional script in your own Google account also emails contacts
  automatically (`overdue-alert/`). Live location can come later.
- **Devices:** iPhone 14+ (satellite SOS, Find My via satellite, Messages via satellite),
  Garmin Venu X1 (no built-in satellite or LTE; incident detection and LiveTrack go through the
  phone, so they only work with signal), avalanche beacon.
- **Activity data:** record on the Garmin watch (best battery, heart rate, barometric altitude)
  and import its FIT file after the tour; the phone records only while the app is open.
  Carv sensors have no public data access that we know of.
