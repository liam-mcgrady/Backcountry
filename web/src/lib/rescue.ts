// Avalanche companion rescue: the steps, the burial clock and what to do once the face is clear.
// Everything is text and arithmetic, stored on this phone, so it works with no signal.
//
// Sources
// - Survival by burial time: Rauch et al. 2024, https://doi.org/10.1001/jamanetworkopen.2024.35253
//   (91% when rescued within 10 minutes, 31% between 10 and 30).
// - Care after a burial: ICAR MedCom 2023, https://doi.org/10.1016/j.resuscitation.2023.109708
//   (no signs of life, buried 60 minutes or less: presume asphyxia, rescue breaths as soon as possible;
//   longer with an open or unknown airway: start CPR).
// - Phones near beacons: 20 cm sending and 50 cm searching; a phone on a call 10 m (UIAA).
//
// ICAR also describes when rescuers may *not* start CPR (over 60 minutes with a blocked airway). The app
// leaves that out on purpose: that call belongs to trained rescuers or the 911 dispatcher, not a phone.

export type RescueStep = { id: string; title: string; lines: string[]; call911?: true; clearsFace?: true }

export const RESCUE_STEPS: RescueStep[] = [
  { id: 'look', title: 'Stop. Is it safe to go in?', lines: [
    'Look for more snow that could slide, and a way out.',
    'Fix your eyes on where you last saw them.',
    'Count heads. How many are missing?',
  ] },
  { id: 'search-mode', title: 'All beacons to SEARCH', lines: [
    'Everyone who isn’t buried: switch to search. Check that nobody is still sending.',
    'Keep phones, radios and heated gear at least 20 inches from a searching beacon. Turn off what you don’t need.',
    'If you have others with you, someone who isn’t searching should hold this phone.',
  ] },
  { id: 'call', title: 'Call 911 without stopping the search', call911: true, lines: [
    'Others with you: one person calls, at least 30 feet from any searching beacon. Everyone else searches.',
    'Alone: search first, unless a call will connect right now. Put it on speaker and keep it short.',
    'Don’t leave to get help. You are their best chance.',
  ] },
  { id: 'signal', title: 'Find a signal', lines: [
    'Start where you last saw them and move fast down the debris.',
    'Alone: zigzag. In a group: spread out. Keep to the search width printed on your beacon.',
    'Look for gloves, skis or a hand. Pull on anything you see.',
  ] },
  { id: 'follow', title: 'Follow the beacon', lines: [
    'Follow the arrow. The number should drop.',
    'If the number climbs, turn around.',
    'Others: get probes and shovels out now and follow.',
  ] },
  { id: 'fine', title: 'Under 10 feet: slow down, get low', lines: [
    'Hold the beacon right at the snow surface. Keep it pointing the same way.',
    'Move in a straight line past the lowest number, then back to it. Do the same across.',
    'Mark the lowest number.',
  ] },
  { id: 'probe', title: 'Probe', lines: [
    'Push straight in at a right angle to the slope, not straight down.',
    'Start at your mark and spiral out, 10 inches between holes.',
    'Hit something soft? Leave the probe in. Read the depth.',
  ] },
  { id: 'dig', title: 'Dig in from downhill', lines: [
    'Step downhill of the probe about 1½ times the burial depth. Start there.',
    'Dig in toward the probe, not down on top of them. Throw snow downhill or to the side.',
    'Swap the front digger often. Get to the head first.',
  ] },
  { id: 'face', title: 'Clear the face and chest', clearsFace: true, lines: [
    'Clear snow from the mouth and nose, then off the chest so it can move.',
    'Notice whether the mouth and nose were packed with snow. Rescuers will ask.',
    'Do this before you dig out the rest of the body.',
  ] },
]

export type Rescue = { startedAt: number; step: number; clearedAt: number | null; practice: boolean }

const KEY = 'backcountry.rescue.v1'
/** An unfinished rescue older than this is forgotten rather than reopened. */
export const STALE_MS = 6 * 3600_000

export function loadRescue(now = Date.now()): Rescue | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Rescue | null
    if (!r || !Number.isFinite(r.startedAt) || now - r.startedAt > STALE_MS) return null
    return { ...r, step: Math.min(Math.max(0, Math.trunc(r.step) || 0), RESCUE_STEPS.length - 1) }
  } catch { return null }
}

export function saveRescue(r: Rescue | null) {
  try {
    if (r) localStorage.setItem(KEY, JSON.stringify(r))
    else localStorage.removeItem(KEY)
  } catch { /* storage full or blocked: the guide still runs, it just won't survive a reload */ }
}

/** Time under the snow: stops when the face is clear. */
export const buriedMs = (r: Rescue, now: number) => Math.max(0, (r.clearedAt ?? now) - r.startedAt)

export function clockText(ms: number) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

/** What to do for someone with no signs of life. 60 minutes itself counts as a short burial. */
export function careFor(ms: number): { title: string; lines: string[] } {
  if (ms <= 60 * 60_000) return {
    title: 'Not breathing: rescue breaths now',
    lines: [
      'They most likely ran out of air. Give rescue breaths right away, even if the mouth was packed with snow.',
      'Still no signs of life? CPR with rescue breaths, the way you were trained. The 911 dispatcher can talk you through it.',
      'Keep going until rescuers take over, they start breathing, or it isn’t safe to stay.',
    ],
  }
  return {
    title: 'Not breathing: start CPR',
    lines: [
      'After an hour they may be very cold, and very cold people have been revived. Start CPR with rescue breaths.',
      'Move them gently and keep them flat.',
      'Tell 911 how long they were buried and whether the mouth and nose were blocked. Keep going until rescuers take over or it isn’t safe to stay.',
    ],
  }
}

/** The facts rescuers ask for, as a text message. */
export function rescueSummary(r: Rescue, now: number) {
  const t = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const min = Math.floor(buriedMs(r, now) / 60_000)
  return r.clearedAt
    ? `AVALANCHE. Buried about ${t(r.startedAt)}, face clear ${t(r.clearedAt)} (about ${min} min).`
    : `AVALANCHE. Person buried since about ${t(r.startedAt)} (${min} min so far). We are searching.`
}
