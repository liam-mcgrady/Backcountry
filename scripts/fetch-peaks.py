"""Build web/public/data/peaks.geojson: named peaks, saddles and passes for the central Wasatch
and the San Juan Mountains,
from Overture Maps (repackaged OpenStreetMap; data © OpenStreetMap contributors, ODbL).

Run: python3 scripts/fetch-peaks.py
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import overture
from shapely import wkb

KEEP = {'peak': 'peak', 'saddle': 'saddle', 'mountain_pass': 'saddle', 'ridge': 'ridge'}
# West, south, east, north.
REGIONS = [(-111.72, 40.54, -111.44, 40.73), (-108.3, 37.2, -106.6, 38.25)]

def region_rows():
    for overture.W, overture.S_, overture.E, overture.N in REGIONS:
        yield from overture.rows('land')

feats, seen = [], set()
for r in region_rows():
    kind = KEEP.get(r['class'])
    name = (r['names'] or {}).get('primary') or ''
    if not kind or not name: continue
    g = wkb.loads(r['geometry'])
    p = g if g.geom_type == 'Point' else g.representative_point()
    key = (name, round(p.x, 3), round(p.y, 3))
    if key in seen: continue
    seen.add(key)
    t = dict(r['source_tags'] or [])
    ele = t.get('ele', '')
    try: ft = round(float(ele) * 3.28084)
    except ValueError: ft = None
    feats.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(p.x, 5), round(p.y, 5)]},
                  'properties': {'name': name, 'kind': kind, 'ft': ft}})
out = os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'data', 'peaks.geojson')
json.dump({'type': 'FeatureCollection', 'attribution': '© OpenStreetMap contributors (via Overture Maps)', 'features': feats}, open(out, 'w'), separators=(',', ':'))
print(len(feats), 'features')
