import { ExternalLink } from 'lucide-react'
import { ratingInk, zoneText, type RouteForecast } from '../lib/dangerZones'
import { RATING_COLORS } from '../lib/avyforecast'

/** The official danger for a route outside the Salt Lake forecast area. */
export function ZoneForecast({ r }: { r: RouteForecast }) {
  return (
    <div className="fc-card">
      <div className="fc-head"><b>Today’s avalanche danger</b></div>
      {r.zones.map((z) => {
        const t = zoneText(z)
        return (
          <div key={z.id} className={`dz ${t.rating == null ? 'none' : ''}`} style={t.rating != null ? { background: RATING_COLORS[t.rating], color: ratingInk(t.rating) } : undefined}>
            <b>{t.head}</b>
            {t.notice && <div>{t.notice}</div>}
            <div>{t.where}</div>
            {t.note && <div>{t.note}</div>}
            {z.link && <a href={z.link} target="_blank" rel="noreferrer">Read the full forecast <ExternalLink size={12} /></a>}
          </div>
        )
      })}
      {r.outside && <div className="dz none"><b>{r.zones.length ? 'Part of this route has no avalanche forecast' : 'No avalanche forecast covers this route'}</b><div>No forecast doesn’t mean it’s safe.</div></div>}
      {r.kind === 'unknown' && <div className="dz none"><b>Avalanche danger didn’t load for this area</b><div>This route isn’t checked against a forecast.</div></div>}
      {r.fc && <p className="muted small">Only the rating is used here, so every slope of 25° or more counts as a possible problem. Read the full forecast for which slopes to avoid.</p>}
    </div>
  )
}
