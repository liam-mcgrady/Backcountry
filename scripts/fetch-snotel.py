#!/usr/bin/env python3
"""Lists the active USDA SNOTEL snow stations for the map: web/public/data/snotel.json.

Source: USDA NRCS AWDB REST API (public domain). Re-run when stations are added or retired.
Each row: [station triplet, name, latitude, longitude, elevation ft, hours from UTC].
"""
import json
import urllib.request
from pathlib import Path

URL = ("https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/stations"
       "?stationTriplets=*:*:SNTL&activeOnly=true&returnStationElements=false")
OUT = Path(__file__).resolve().parent.parent / "web/public/data/snotel.json"

with urllib.request.urlopen(URL, timeout=60) as r:
    stations = json.load(r)
rows = sorted([s["stationTriplet"], s["name"], round(s["latitude"], 5), round(s["longitude"], 5),
               round(s["elevation"]), s.get("dataTimeZone", -8)] for s in stations)
if len(rows) < 800:
    raise SystemExit(f"Only {len(rows)} stations: keeping the old list.")
OUT.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n")
print(len(rows), "stations,", OUT.stat().st_size // 1024, "KB")
