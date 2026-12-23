#!/usr/bin/env python3
"""Fetch today's Salt Lake avalanche forecast from the Utah Avalanche Center feed and save
its text to web/public/data/forecast.json for the app to read (it parses the text itself).

Needs the UAC_API_TOKEN environment variable (request one at utahavalanchecenter.org/api-access).
Leaves the existing file alone if there's no token or the fetch fails."""
import datetime, html, json, os, re, sys, urllib.parse, urllib.request
from zoneinfo import ZoneInfo

OUT = os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'data', 'forecast.json')
URL = 'https://utahavalanchecenter.org/forecast/salt-lake/json'
token = os.environ.get('UAC_API_TOKEN', '').strip()
if not token:
    sys.exit('No UAC_API_TOKEN: keeping the existing forecast.json')

def get(url, headers):
    req = urllib.request.Request(url, headers={'User-Agent': 'backcountry-planner', **headers})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

data = None
for url, headers in [(URL + '?' + urllib.parse.urlencode({'token': token}), {}), (URL, {'Authorization': f'Bearer {token}'})]:
    try:
        data = get(url, headers)
        if not (isinstance(data, dict) and data.get('result') == 'error'):
            break
    except Exception as e:  # noqa: BLE001
        print('fetch failed:', type(e).__name__)
        data = None
if not data or (isinstance(data, dict) and data.get('result') == 'error'):
    sys.exit('UAC feed unavailable: keeping the existing forecast.json')

# Every text field, HTML stripped, in document order: the app's parser reads the words.
parts, issued = [], None
def walk(v, key=''):
    global issued
    if isinstance(v, dict):
        for k, x in v.items(): walk(x, k)
    elif isinstance(v, list):
        for x in v: walk(x, key)
    elif isinstance(v, str):
        if 'date' in key and not issued: issued = v
        if 'image' in key or v.startswith('http') or re.fullmatch(r'[\d,\s.-]*', v): return
        t = html.unescape(re.sub(r'<[^>]+>', ' ', v))
        t = re.sub(r'\s+', ' ', t).strip()
        if len(t) > 3: parts.append(t)
walk(data)
text = '\n'.join(dict.fromkeys(parts))[:30000]
today = datetime.datetime.now(ZoneInfo('America/Denver')).date().isoformat()
json.dump({'date': today, 'source': 'uac', 'issued': issued, 'text': text}, open(OUT, 'w'), indent=1)
print(f'Saved forecast ({len(text)} chars, issued {issued})')
