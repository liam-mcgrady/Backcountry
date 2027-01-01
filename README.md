# Backcountry

A free backcountry ski-touring planner for the central Wasatch: Park City ridgeline,
Big & Little Cottonwood, Millcreek, and Sundance / Timpanogos.

**Live app:** https://liam-mcgrady.github.io/Backcountry/ (open in Safari on iPhone/iPad →
Share → Add to Home Screen).

See [PLAN.md](PLAN.md) for the roadmap and design notes.

## Features

### Map
- **Slope-angle shading** with standard avalanche-terrain breaks (27° → 50°+), **aspect**,
  **hillshade**; USGS Topo, USGS satellite and OpenTopoMap base maps.
- **Avalanche terrain vs. exposure**: solid red where you're *in* avalanche terrain, orange
  stripes where you're *below* it (a possible runout), with Typical / Long / Extreme runout settings.
- **Terrain filter**: highlight only slopes that match chosen aspects, a minimum angle and
  elevation bands, to see which terrain matches today's avalanche forecast problem.
- **Immersive 3D**: one-tap 3D with sky and haze, relief exaggeration (1×/1.4×/2×), satellite
  toggle; pinch, twist and two-finger tilt on touch; Shift/Option + scroll on a laptop.
- **Ski resorts**: lifts and named runs (green/blue/black) plus boundaries for Park City (incl. Canyons),
  Deer Valley, Snowbird, Alta, Brighton, Solitude and Utah Olympic Park, from OpenStreetMap. Tap a
  lift or run for its name and type. Labels work offline. Refresh with `python3 scripts/fetch-resorts.py`.
- **Which way you're facing**: a heading cone on your location dot from the phone's compass (GPS
  direction of travel as a fallback), and a compass button that turns the map with your phone.
- **Ski it from here**: tap a spot (or use GPS) to see the fall line and where it ends, where the glide
  runs out, and which lift bases or saved trailheads you can get back to: all downhill, a short
  skate/hike, or a real climb, with the runs it follows, avalanche terrain crossed and out-of-bounds warnings.
- **Tap anywhere** for elevation, slope, aspect, exposure and nearby avalanches; start a route there.
- **Radar & forecast precipitation**: the last hour of NEXRAD radar, then the HRRR model's
  forecast radar for the next ~16 hours, with play/scrub.
- **Find a place**: search a name or address (OpenStreetMap), or paste coordinates or a map link. Flies there in 3D,
  drops a pin, reads the terrain under it, and saves satellite, topo and elevation for 5 miles around. Wasatch and San Juan
  peaks and passes, coordinates and recent places work offline. The danger rating, Auto runouts and avalanche history are Utah-only.
- **Offline maps**: download a zone on Wi-Fi; slope, aspect, exposure, 3D and tap-to-inspect
  keep working with no signal.

### Plan
- **Smart route**: tap a start and an end (and optional via points) and an A* search over a
  ~14 m terrain grid finds a skin track that avoids avalanche terrain, also runouts, or just
  the fastest line, with penalties for steep skinning and bootpacking.
- **Route builder**: or draw straight lines yourself; drag/delete points, undo.
- **Route analysis**: distance, climb, descent, Munter time estimate (from *your* pace if you've
  recorded or imported tours), steepest ground, an elevation profile shaded by slope angle with a
  scrubbable cursor, distance in and below avalanche terrain, 30°+ slopes by aspect, and the
  latest start time to finish by last light.
- **3D fly-through** of any route or tour: the camera follows the line over 3D terrain with live
  elevation, slope, aspect and exposure. Grab the map to look around.
- **GPX import/export** for routes.

### Conditions
- **Weather**: NWS point forecast for the map centre or your GPS: new snow 24/48/72 h, periods
  with wind, gusts and snow level, active NWS alerts, sunrise/sunset/last light. Viewable offline.
- **Weather hazards by activity**: lightning, high wind, heat, wind chill and every official alert, at one spot or along a
  planned route, with what to do for skiing, fishing, riding, hiking or camping. Says what it couldn't check.
- **Avalanche danger for every US zone**: official avalanche.org ratings on the map (zoom out), in the tap card and
  against planned routes. Expired ratings are dropped; the last ones are kept for no signal.
- **Public and private land**: who manages the land on the map, at a tapped spot and along a planned route, from the BLM's
  national map. It can't tell private land from land with no recorded owner, so both show as "private or unknown".
- **River gauges**: flow, water temperature and a fast-rise warning at USGS gauges, compared with the same date in past years.
- **Snow stations**: depth, 24-hour, 3-day and 7-day change and water content at about 900 USDA SNOTEL stations, on the map
  and in Weather. The station list comes from `scripts/fetch-snotel.py`.
- **Avalanche history** layer (date, outcome, trigger, size, terrain, weak layer, conditions).
  Waiting on a Utah Avalanche Center API token for real data.

### In the field and after
- **Live recording** with the phone's GPS: time, distance, climb/descent, elevation, speed or
  vertical rate, slope/aspect and avalanche exposure under you, turnaround countdown.
- **Way back**: retraces your recorded track to the start with an arrow, distance and climb left. Or follow a
  planned route. Either way, a spoken alert tells you when you've left the line. Needs GPS, not signal.
- **Tours**: import a Garmin .FIT (or Garmin Connect's *Export Original* .zip) or a GPX.
  Climbs and runs, heart rate, profile, Munter pace, aspects skied, time in/below avalanche
  terrain, and a 3D fly-through.
- **Field notes**: GPS-tagged notes, photos, red flags, snowpit/test results, observations.
- **Automatic overdue email** (optional): emails your contacts your plan if you don't check in on time, even if your phone is dead.
  Free, in your own Google account: [setup](overdue-alert/README.md).
- **Safety check-in**: trip plan and gear check for ski touring, mountaineering, hiking, fly fishing,
  mountain biking, road cycling or camping, day trips or overnight, a calendar overdue alert on
  their phone, daylight warning, and during the trip: turnaround countdown, "I'm out safe",
  text-my-location, call 911. Setup checklist for iPhone satellite SOS, Find My and Garmin.
- **Avalanche rescue guide** (SOS button): a burial clock and one step at a time from scene safety to
  first aid, in large type, fully offline. It survives a reload and has a practice mode for beacon drills.
- **Learn**: an evidence-based curriculum with quizzes and field drills. "Before your first
  tour" is complete; later tracks are outlines for now.

### Privacy
No accounts, no server, no analytics. (The optional overdue email runs in your own Google account.) Tours, routes, notes and your location stay on your device.
Map tiles are requested from their providers like any map app; the weather lookup rounds your GPS
position to ~1 km.

## Data sources

USGS 3DEP elevation (AWS Terrain Tiles), OpenStreetMap ski data (© OpenStreetMap contributors,
ODbL, via Overture Maps), USGS National Map base maps, OpenTopoMap, NWS
(api.weather.gov), NEXRAD and HRRR via Iowa Environmental Mesonet. Slope, aspect, exposure,
the terrain filter and smart routing are computed in the browser from the elevation data.

## Run it locally

```bash
cd web
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in web/dist
npm test           # unit tests (Vitest)
```

Pushes to `main` deploy to GitHub Pages via `.github/workflows/deploy.yml`.

> Planning aid only. The avalanche layers are a terrain model and know nothing about today's
> snowpack. Always read the Utah Avalanche Center forecast, carry rescue gear, travel with a
> partner, and make decisions in the field.
