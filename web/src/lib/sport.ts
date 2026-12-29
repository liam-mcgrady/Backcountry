// What kind of day it is. Sets the gear list and the words your contacts read to 911, so rescuers
// look for a cyclist on a road or an angler on a river, not always for a skier.

export type SportId = 'ski' | 'mountaineering' | 'hike' | 'fish' | 'mtb' | 'road' | 'camp'

export type Sport = {
  label: string
  /** Fits "a … needs rescue" and "a … is overdue". */
  who: string
  /** Example for the trailhead box. */
  start: string
  gear: readonly string[]
}

const PHONE = 'Phone charged + Emergency SOS via satellite tested'
const MAP = 'Map downloaded for offline'
const FIRST_AID = 'First aid kit'
const HEADLAMP = 'Headlamp'
const WATCH = 'Garmin watch (incident detection on)'
const LAYERS = 'Extra layers + puffy'
const RAIN = 'Rain jacket + warm layer'
const WATER = 'Water + a way to treat more'
const FOOD = 'Extra food'
const SUN = 'Sun protection'
const SHELTER = 'Emergency blanket or bivy'
const AVY = ['Avalanche beacon (on, group-checked)', 'Shovel', 'Probe'] as const

export const SPORTS: Record<SportId, Sport> = {
  ski: { label: 'Ski touring', who: 'backcountry skier', start: 'Butler Fork, BCC mile 8',
    gear: [...AVY, PHONE, WATCH, FIRST_AID, HEADLAMP, LAYERS, 'Repair kit', MAP] },
  mountaineering: { label: 'Mountaineering', who: 'mountaineer', start: 'Timpooneke trailhead',
    gear: ['Helmet', 'Ice axe + crampons', 'Rope, harness + protection (if needed)', ...AVY.map((g) => `${g}${g.includes('(') ? '' : ' (if there’s snow)'}`),
      PHONE, WATCH, FIRST_AID, HEADLAMP, LAYERS, SHELTER, FOOD, WATER, MAP] },
  hike: { label: 'Hiking', who: 'hiker', start: 'Mill B South trailhead',
    gear: [WATER, FOOD, RAIN, HEADLAMP, FIRST_AID, SHELTER, SUN, PHONE, WATCH, MAP] },
  fish: { label: 'Fly fishing', who: 'angler on the river', start: 'Trico access, Middle Provo',
    gear: ['Wading belt (snug)', 'Wading staff', 'Boots with grip (studs or felt where legal)', 'Dry change of clothes', 'Check: river flow',
      WATER, SUN, FIRST_AID, HEADLAMP, PHONE, MAP] },
  mtb: { label: 'Mountain biking', who: 'mountain biker', start: 'Mill D North trailhead',
    gear: ['Helmet', 'Tube or plugs + pump', 'Multi-tool + chain link', WATER, FOOD, RAIN, FIRST_AID, HEADLAMP, PHONE, WATCH, MAP] },
  road: { label: 'Road cycling', who: 'road cyclist', start: 'Mouth of Emigration Canyon',
    gear: ['Helmet', 'Front + rear lights', 'Bright clothing', 'Spare tube + pump', 'Multi-tool', 'ID + medical info on you', WATER, FOOD, PHONE, WATCH, MAP] },
  camp: { label: 'Camping', who: 'camper', start: 'Campsite name or coordinates',
    gear: ['Tent + stakes', 'Sleeping bag rated for tonight’s low', 'Stove + fuel', 'Food storage (bear-safe)', 'Check: fire restrictions',
      WATER, FOOD, RAIN, HEADLAMP, FIRST_AID, PHONE, MAP] },
}

export const SPORT_IDS = Object.keys(SPORTS) as SportId[]

/** Plans saved before this setting existed were all ski tours. */
export const sportOf = (t: { sport?: SportId }): Sport => SPORTS[t.sport ?? 'ski'] ?? SPORTS.ski

/** "a hiker", "an angler on the river" */
export const aWho = (s: Sport) => `${/^[aeiou]/.test(s.who) ? 'an' : 'a'} ${s.who}`
