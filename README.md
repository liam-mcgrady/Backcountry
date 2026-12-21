# Backcountry

A free backcountry ski-touring planner for the central Wasatch: Park City ridgeline,
Big & Little Cottonwood, Millcreek, and Sundance / Timpanogos.

See [PLAN.md](PLAN.md) for the full roadmap.

## What works now (Phase 1)

- **Slope-angle shading** with standard avalanche-terrain breaks (27° → 50°+)
- **Aspect** layer (N/NE/E/…), **hillshade**, and **3D terrain**
- **Tap anywhere** for elevation (ft), slope angle and aspect
- Base maps: USGS Topo, USGS satellite, OpenTopoMap
- **GPS** "you are here"
- **Offline maps**: download a zone (or the current view) on Wi-Fi; slope, aspect,
  3D and tap-to-inspect all keep working with no signal
- Installable on your phone's home screen (PWA)
- **Avalanche terrain vs. exposure**: solid red where you're *in* avalanche terrain, orange
  stripes where you're *below* it (in a possible runout), with Typical / Long / Extreme runout settings.
  Tapping a point tells you which one you're in.
- **Safety check-in**: trip plan + gear check, send it to contacts, and send them a calendar
  reminder that goes off at your overdue time (works even if you lose signal). During the trip:
  turnaround countdown, "I'm out safe", text-my-location, call 911. Plus a setup checklist for
  iPhone satellite SOS, Find My, Medical ID and Garmin incident detection.
- **Live recording**: record a tour with the phone's GPS. Shows time, distance, climbed/descended,
  elevation, speed or vertical rate, slope and aspect under you, whether you're in or below avalanche
  terrain, and your turnaround countdown. Saves as a tour with the full analysis. Stays on the phone
- **Laptop gestures**: Shift + scroll rotates, Option + scroll tilts (plus two-finger click-drag)
- **Tours**: import a Garmin .FIT (or the .zip from Garmin Connect's *Export Original*) or a
  .GPX from Strava. You get climbs and runs, vertical, heart rate, an elevation profile, your
  personal Munter pace, aspects skied, and how long you spent in or below avalanche terrain,
  with the track drawn on the map colored by exposure.
- **Field notes**: GPS-tagged notes, photos, red-flag checklist, snowpit/test results, avalanche
  sightings and weather. Stored on the phone, shareable as text, shown on the map.
- **Learn**: an evidence-based curriculum with quizzes and field drills. "Before your first
  tour" (7 lessons, ~2 h) is complete; later tracks are outlines for now.
- **Radar & forecast precipitation**: the last hour of NEXRAD radar, then the HRRR model's
  forecast radar for the next ~16 hours, with play/scrub (Iowa Environmental Mesonet tiles)
- **Weather**: NWS point forecast for the map centre or your GPS: forecast new snow (24/48/72 h),
  periods with wind, gusts and snow level, and active NWS alerts. The last forecast stays viewable offline
- **Avalanche history** layer (date, outcome, trigger, size, terrain, weak layer, conditions,
  and "avalanches near here" when you tap the map). Waiting on a UAC API token for real data.

Slope and aspect are computed in the browser from USGS 3DEP elevation (via the free
AWS Terrain Tiles dataset). That's why they work offline once the zone is downloaded.

## Run it locally

```bash
cd web
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in web/dist
```

## Install on your phone

Open the hosted URL in Safari, tap **Share → Add to Home Screen**. Then open
**Offline** and download the zones you ski, while you're on Wi-Fi.

> Planning aid only. Always read the Utah Avalanche Center forecast, carry rescue gear,
> and make decisions in the field.
