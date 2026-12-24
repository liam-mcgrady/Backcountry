# Strava auto-import helper

Your Garmin syncs each activity to Strava; the app pulls new tours from Strava by itself.
Strava's sign-in needs a secret key that can't be in a public website, so this tiny
Cloudflare Worker (free plan) holds it. It stores nothing: your tokens and tours stay on
your phone. About 15 minutes, once.

## 1. Create the worker (Cloudflare)

1. Sign up at dash.cloudflare.com (free).
2. **Workers & Pages → Create → Start with Hello World**. Name it `backcountry-strava` → **Deploy**.
3. **Edit code**, replace everything with the contents of [`worker.js`](worker.js) → **Deploy**.
4. Note its address, like `https://backcountry-strava.<your-name>.workers.dev`.

## 2. Create a Strava API app

1. Go to strava.com/settings/api (signed in to your Strava).
2. Fill in:
   - Application name: `Backcountry planner`
   - Category: `Visualizer`
   - Website: `https://liam-mcgrady.github.io/Backcountry/`
   - **Authorization Callback Domain**: the worker's domain only, e.g.
     `backcountry-strava.<your-name>.workers.dev` (no `https://`, no path)
3. Save. Note the **Client ID** and **Client Secret**. Don't paste the secret anywhere but step 3.

## 3. Give the worker its settings

In Cloudflare: the worker → **Settings → Variables and Secrets → Add**:

| Name | Type | Value |
|---|---|---|
| `STRAVA_CLIENT_ID` | Text | your Client ID |
| `STRAVA_CLIENT_SECRET` | **Secret** | your Client Secret |
| `ALLOWED_ORIGINS` | Text | `https://liam-mcgrady.github.io` |

**Deploy** again.

## 4. Connect in the app

Tours → *Auto-import from Strava* → paste the worker address (skip if it's built in) →
**Connect Strava** → approve on Strava. New backcountry tours then import whenever you
open the app (it checks at most every 10 minutes; *Check now* forces it).

Notes
- New Strava API apps allow one athlete (you) until Strava reviews them; for Kyler to
  connect his own Strava, request more capacity on the same Strava page.
- The original Garmin .FIT file isn't available through Strava. For it, use Tours →
  *Import a Garmin .FIT file* (Garmin Connect → activity → ⋯ → Export Original).
