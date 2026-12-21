"""Build web/public/data/resorts.geojson: ski lifts, runs and resort boundaries for the central
Wasatch, from Overture Maps (which repackages OpenStreetMap; data © OpenStreetMap contributors, ODbL).

Reads only the parts of Overture's GeoParquet files that overlap the bounding box, using HTTP
range requests. Needs: pip install pyarrow requests shapely

Run: python3 scripts/fetch-resorts.py [release]   e.g. 2026-12-16.0
"""
import json, os, sys, datetime
sys.path.insert(0, os.path.dirname(__file__))
import overture
from shapely import wkb
from shapely.geometry import mapping

if len(sys.argv) > 1: overture.RELEASE = sys.argv[1]
LIFT_SKIP = {'pylon', 'aerialway_station', 'zip_line', 'goods'}
RUN_KEEP = {'downhill', 'skitour', 'connection', 'snow_park', 'nordic', 'sled'}

def r5(g):
    m = mapping(g)
    def rnd(c): return [rnd(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], 5), round(c[1], 5)]
    return {'type': m['type'], 'coordinates': rnd(m['coordinates'])}

def tags(r): return dict(r['source_tags'] or [])
def name(r): return (r['names'] or {}).get('primary') or ''

feats = []
for r in overture.rows('infrastructure'):
    if r['subtype'] != 'aerialway' or r['class'] in LIFT_SKIP: continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    t = tags(r)
    feats.append({'type': 'Feature', 'geometry': r5(g), 'properties': {
        'kind': 'lift', 'name': name(r), 'type': r['class'], 'occupancy': t.get('aerialway:occupancy', '')}})

for r in overture.rows('land_use'):
    if r['subtype'] != 'winter_sports': continue
    g = wkb.loads(r['geometry'])
    t = tags(r)
    if r['class'] == 'winter_sports':
        feats.append({'type': 'Feature', 'geometry': r5(g), 'properties': {'kind': 'resort', 'name': name(r)}})
    elif r['class'] in RUN_KEEP:
        feats.append({'type': 'Feature', 'geometry': r5(g), 'properties': {
            'kind': 'run', 'piste': r['class'], 'name': name(r) or t.get('piste:name', ''),
            'diff': t.get('piste:difficulty', ''), 'grooming': t.get('piste:grooming', ''),
            'area': 1 if g.geom_type != 'LineString' else 0}})

out = os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'data', 'resorts.geojson')
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, 'w') as f:
    json.dump({'type': 'FeatureCollection', 'attribution': '© OpenStreetMap contributors (ODbL), via Overture Maps',
               'release': overture.RELEASE, 'built': datetime.date.today().isoformat(), 'features': feats}, f, separators=(',', ':'))
c = lambda k: sum(1 for x in feats if x['properties']['kind'] == k)
print(f"lifts {c('lift')}, runs {c('run')}, resorts {c('resort')} -> {os.path.getsize(out)//1024} KB")
