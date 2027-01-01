import { useEffect, useState } from 'react'
import { ago, loadStations, nearest, signed, stationSnow, stationUrl, summarize, type Station, type StationSnow } from '../lib/snow'

type Row = { s: Station; mi: number; x: StationSnow | null }
const MAX_MI = 30

/** Snow on the ground at the closest stations. */
export function SnowCard({ lat, lng, refresh }: { lat: number; lng: number; refresh?: string }) {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`
  const [got, setGot] = useState<{ key: string; rows: Row[] | null; now: number } | null>(null)
  useEffect(() => {
    let on = true
    loadStations()
      .then((all) => Promise.all(nearest(all, { lat, lng }, 3, MAX_MI).map(async (n) => ({ ...n, x: await stationSnow(n.s) }))))
      .then((rows) => { if (on) setGot({ key, rows, now: Date.now() }) })
      .catch(() => { if (on) setGot({ key, rows: null, now: Date.now() }) })
    return () => { on = false }
  }, [key, refresh]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = got?.key === key ? got : null
  if (cur?.rows?.length === 0) return null // none nearby, such as in the eastern US
  return (
    <>
      <h3>Snow on the ground nearby</h3>
      {!cur && <p className="muted small">Loading snow stations…</p>}
      {cur && !cur.rows && <p className="muted small">Snow stations didn’t load.</p>}
      {cur?.rows?.map(({ s, mi, x }) => {
        const v = x && summarize(x, cur.now)
        return (
          <div key={s.id} className="snow-row">
            <div><a href={stationUrl(s)} target="_blank" rel="noreferrer">{s.name}</a><span className="muted"> {s.ft.toLocaleString()} ft, {mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi away</span></div>
            {v?.depthIn != null ? (
              <div className="snow-nums">
                <span><b>{v.depthIn}″</b> deep</span><span><b>{signed(v.d24)}</b> 24 h</span><span><b>{signed(v.d72)}</b> 3 days</span>
                {x?.pctNormal != null && <span><b>{x.pctNormal}%</b> of normal</span>}
              </div>
            ) : <div className="muted small">{!x ? 'Readings didn’t load.' : v?.at ? `No current depth. Last reading ${ago(v.at, cur.now)}.` : 'Not reporting snow depth.'}</div>}
            {v?.at != null && v.depthIn != null && cur.now - v.at > 3 * 3_600_000 && <div className="muted small">Read {ago(v.at, cur.now)}</div>}
          </div>
        )
      })}
      {cur?.rows && <p className="muted small">Change in depth. Snow settles, so more may have fallen. “Of normal” compares the water in the snow with the 1991–2020 median for the date. Source: USDA SNOTEL.</p>}
    </>
  )
}
