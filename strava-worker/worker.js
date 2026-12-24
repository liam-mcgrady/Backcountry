// Strava sign-in helper for the Backcountry app (Cloudflare Worker, free plan).
//
// Strava's OAuth needs a client secret, which can't live in a public web app. This worker
// holds it and does three small jobs, storing nothing:
//   GET  /login?return=<app url>   → sends you to Strava to approve read access
//   GET  /callback                 → swaps Strava's code for tokens, hands them back to the
//                                    app in the URL fragment (never sent to any server)
//   POST /refresh {refresh_token}  → a fresh access token
//   GET  /api/<path>               → passes the request on to Strava's API (adds CORS)
//
// Settings (Cloudflare dashboard → the worker → Settings → Variables and secrets):
//   STRAVA_CLIENT_ID      (text)    from strava.com/settings/api
//   STRAVA_CLIENT_SECRET  (secret)  from strava.com/settings/api
//   ALLOWED_ORIGINS       (text)    e.g. https://liam-mcgrady.github.io,http://localhost:5173
//                                   (tokens are only ever handed to these sites)

const STRAVA = 'https://www.strava.com'

function allowed(env, url) {
  try {
    const o = new URL(url).origin
    const list = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
    return list.includes(o) || o === 'capacitor://localhost'
  } catch { return false }
}

function cors(env, req, res) {
  const origin = req.headers.get('Origin') || ''
  const h = new Headers(res.headers)
  if (allowed(env, origin)) {
    h.set('Access-Control-Allow-Origin', origin)
    h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    h.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    h.set('Vary', 'Origin')
  }
  return new Response(res.body, { status: res.status, headers: h })
}

const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const text = (msg, status = 400) => new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (req.method === 'OPTIONS') return cors(env, req, new Response(null, { status: 204 }))

    if (url.pathname === '/login') {
      const ret = url.searchParams.get('return') || ''
      if (!allowed(env, ret)) return text('This app address is not allowed.', 403)
      const auth = new URL(`${STRAVA}/oauth/authorize`)
      auth.searchParams.set('client_id', env.STRAVA_CLIENT_ID)
      auth.searchParams.set('response_type', 'code')
      auth.searchParams.set('redirect_uri', `${url.origin}/callback`)
      auth.searchParams.set('approval_prompt', 'auto')
      auth.searchParams.set('scope', 'read,activity:read_all')
      auth.searchParams.set('state', ret)
      return Response.redirect(auth.toString(), 302)
    }

    if (url.pathname === '/callback') {
      const ret = url.searchParams.get('state') || ''
      if (!allowed(env, ret)) return text('This app address is not allowed.', 403)
      const back = new URL(ret)
      const code = url.searchParams.get('code')
      if (!code) { back.hash = 'strava-error=' + encodeURIComponent(url.searchParams.get('error') || 'denied'); return Response.redirect(back.toString(), 302) }
      if (!(url.searchParams.get('scope') || '').includes('activity:read')) {
        back.hash = 'strava-error=' + encodeURIComponent('Please allow "View data about your activities".')
        return Response.redirect(back.toString(), 302)
      }
      const r = await fetch(`${STRAVA}/oauth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, code, grant_type: 'authorization_code' }),
      })
      if (!r.ok) { back.hash = 'strava-error=' + encodeURIComponent(`Strava said ${r.status}`); return Response.redirect(back.toString(), 302) }
      const j = await r.json()
      back.hash = 'strava=' + b64url(JSON.stringify({
        access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at,
        athlete: j.athlete ? { id: j.athlete.id, firstname: j.athlete.firstname } : null,
      }))
      return Response.redirect(back.toString(), 302)
    }

    if (url.pathname === '/refresh' && req.method === 'POST') {
      if (!allowed(env, req.headers.get('Origin') || '')) return text('Origin not allowed.', 403)
      const { refresh_token } = await req.json().catch(() => ({}))
      if (!refresh_token) return cors(env, req, text('refresh_token missing'))
      const r = await fetch(`${STRAVA}/oauth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, refresh_token, grant_type: 'refresh_token' }),
      })
      const j = await r.json().catch(() => ({}))
      return cors(env, req, new Response(JSON.stringify({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at }), {
        status: r.status, headers: { 'Content-Type': 'application/json' },
      }))
    }

    if (url.pathname.startsWith('/api/') && req.method === 'GET') {
      if (!allowed(env, req.headers.get('Origin') || '')) return text('Origin not allowed.', 403)
      const auth = req.headers.get('Authorization')
      if (!auth) return cors(env, req, text('Not signed in', 401))
      const r = await fetch(`${STRAVA}/api/v3/${url.pathname.slice(5)}${url.search}`, { headers: { Authorization: auth } })
      return cors(env, req, new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } }))
    }

    return text('Backcountry Strava helper. Nothing to see here.', 404)
  },
}
