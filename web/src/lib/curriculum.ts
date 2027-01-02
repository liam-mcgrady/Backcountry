// The Learn curriculum. Lesson bodies use a small markdown subset (see lib/markdown.ts):
// "## " headings, "- " bullets, "> " callouts, **bold**, *italic*, [links](url), $inline$ and
// $$display$$ math (KaTeX). Bodies are String.raw so LaTeX backslashes survive.

export type Quiz = { q: string; options: string[]; answer: number; why: string }
export type Lesson = {
  id: string
  title: string
  minutes: number
  goals: string[]
  body: string
  quiz: Quiz[]
  drill?: string
  sources: string[]
  outline?: boolean // true = summary only; full lesson still to be written
}
export type Track = { id: string; title: string; blurb: string; lessons: Lesson[] }

const S = {
  tremper: 'Tremper, B. (2018). Staying Alive in Avalanche Terrain, 3rd ed. Mountaineers Books.',
  handbook: 'McClung, D. & Schaerer, P. (2006). The Avalanche Handbook, 3rd ed. Mountaineers Books.',
  cmah: 'Statham, G. et al. (2018). A conceptual model of avalanche hazard. Natural Hazards 90, 663–691.',
  scale: 'North American Public Avalanche Danger Scale (avalanche.org).',
  uac: 'Utah Avalanche Center forecasts and education pages (utahavalanchecenter.org).',
  encyclopedia: 'Avalanche Encyclopedia (avalanche.org).',
  rauch: 'Rauch, S. et al. (2024). Avalanche survival rates in Switzerland, 1981–2020. JAMA Network Open 7(9), e2435253.',
  mccammon: 'McCammon, I. (2004). Heuristic traps in recreational avalanche accidents: evidence and implications. Avalanche News 68.',
  ates: 'Statham, G., McMahon, B. & Tomm, I. (2006). The Avalanche Terrain Exposure Scale. Proc. International Snow Science Workshop.',
  ect: 'Simenhois, R. & Birkeland, K. (2009). The Extended Column Test: test effectiveness, spatial variability, and comparison with the Propagation Saw Test. Cold Regions Science and Technology 59, 210–216.',
  heierli: 'Heierli, J., Gumbsch, P. & Zaiser, M. (2008). Anticrack nucleation as triggering mechanism for snow slab avalanches. Science 321, 240–243.',
  munter: 'Munter, W. (2003). 3x3 Lawinen: Risikomanagement im Wintersport. Pohl & Schellhammer.',
}

const firstTour: Track = {
  id: 'first',
  title: 'Before your first tour',
  blurb: 'Seven short lessons that cover what you must know before skinning up anything. About 2 hours total. Do them all before you go.',
  lessons: [
    {
      id: 'how-avalanches-work',
      title: 'How avalanches actually happen',
      minutes: 15,
      goals: ['Name the ingredients of a slab avalanche', 'Explain why most victims trigger their own slide', 'Know the slope angles where slabs release'],
      body: String.raw`
Most avalanches that kill people are **slab avalanches**: a cohesive layer of snow (the *slab*) sitting on a weaker layer (the *weak layer*), on a slope steep enough to slide. When the weak layer fails, the fracture can race across the slope faster than you can react, and the whole slab releases at once.

## The ingredients
- **A slab**: snow that has bonded into a plate (wind-packed snow, settled storm snow).
- **A weak layer** underneath: sugary facets, surface hoar, or a slick crust.
- **A slope steep enough**: slab avalanches need roughly $30^\circ$ or steeper.
- **A trigger**: new snow or wind adding weight, warming, or most often, **a person**.

> Roughly 90% of avalanche victims (or someone in their group) trigger the slide that catches them (Tremper). That is good news: the trigger is the ingredient you control.

## Why slope angle matters
Below about $30^\circ$, slabs rarely release. Most slab avalanches start on slopes between $35^\circ$ and $45^\circ$, peaking around $38^\circ$, which is also the angle that skis best. Above about $50^\circ$, snow tends to sluff off continuously rather than build deep slabs.

The force pulling snow downhill grows with slope angle $\theta$. For a slab of weight $W$:

$$F_{\text{downslope}} = W \sin\theta, \qquad F_{\text{normal}} = W \cos\theta$$

At $38^\circ$, $\sin\theta \approx 0.62$: over 60% of the slab's weight is pulling it downhill, held only by the bonds in the weak layer.

## Fracture: why it releases all at once
Modern research shows the weak layer collapses under the slab like a house of cards, and that collapse can propagate as a crack across the slope (the *anticrack* model, Heierli et al. 2008). That is why you can trigger a slope from the bottom, the side, or even from flat terrain connected to it. The "whumpf" sound is this same collapse happening under your skis.
`,
      quiz: [
        { q: 'Which slope is most likely to produce a slab avalanche?', options: ['22°', '28°', '38°', '55°'], answer: 2, why: 'Slab avalanches peak around 38°. Below ~30° they rarely release; above ~50° snow sluffs before building deep slabs.' },
        { q: 'Who usually triggers the avalanche that catches a backcountry skier?', options: ['Natural cornice falls', 'The victim or their own group', 'Explosives from ski patrol', 'Earthquakes'], answer: 1, why: 'About 90% of victims are caught in slides they or their party triggered.' },
        { q: 'You hear a loud "whumpf" while skinning on a flat bench. What does it mean?', options: ['Normal settling: no concern', 'A weak layer just collapsed: the snowpack is unstable', 'Your skins are icing up', 'Thunder'], answer: 1, why: 'Collapsing is direct evidence of a weak layer failing under a slab. It is one of the clearest red flags there is.' },
      ],
      sources: [S.tremper, S.handbook, S.heierli],
    },
    {
      id: 'reading-forecast',
      title: 'Reading the avalanche forecast',
      minutes: 15,
      goals: ['Know the five danger levels and their travel advice', 'Read a danger rose', 'Understand avalanche problems'],
      body: String.raw`
The Utah Avalanche Center publishes a forecast for the Salt Lake and Provo areas every morning in winter. **Read it every time, before you leave the house.**

## The danger scale
- **1 Low**: generally safe avalanche conditions. Watch for unstable snow on isolated terrain features.
- **2 Moderate**: heightened avalanche conditions on specific terrain features. Evaluate snow and terrain carefully; identify features of concern.
- **3 Considerable**: dangerous avalanche conditions. Careful snowpack evaluation, cautious route-finding and conservative decision-making are essential.
- **4 High**: very dangerous avalanche conditions. Travel in avalanche terrain is not recommended.
- **5 Extreme**: avoid all avalanche terrain.

> More avalanche deaths happen at **Considerable** than at any other level. It feels manageable ("only a 3 of 5"), human triggering is likely, and the slides can be large.

## The danger rose
The rose is a compass split into rings for elevation bands (below treeline, near treeline, above treeline) and wedges for aspects (N, NE, E…). Each cell gets a color for its danger level. It tells you *where* the danger is today: often a specific set of aspects and elevations, while other slopes are much safer.

In this app, compare the rose with the **Aspect** layer and your route. If today's danger is Considerable on north to east aspects above 9,500 ft, your plan should avoid those slopes **and the runouts below them** (the orange stripes in the exposure layer).

## Avalanche problems
Forecasts list one to three *avalanche problems* (the Conceptual Model of Avalanche Hazard, Statham et al. 2018): what kind of avalanche to expect, where, how likely, and how big. Examples: **Wind Slab**, **Storm Slab**, **Persistent Slab**, **Wet Loose**. Each problem has its own behavior and management, covered in the Avalanche Problems track.

Size uses the destructive scale: **D1** is relatively harmless to people, **D2** could bury, injure or kill a person, **D3** could bury and destroy a car, and so on up to D5.
`,
      quiz: [
        { q: 'At which danger level do the most avalanche fatalities occur?', options: ['Low', 'Moderate', 'Considerable', 'Extreme'], answer: 2, why: 'Considerable: human-triggered slides are likely, but conditions feel manageable, so people still go into avalanche terrain.' },
        { q: 'The danger rose shows Considerable on N–E aspects near and above treeline, Moderate elsewhere. Which plan best fits?', options: ['Ski a steep north-facing chute: it has the best snow', 'Low-angle terrain or south/west aspects, avoiding runouts below steep north slopes', 'Any slope, since most of the rose is Moderate', 'Stay home: any Considerable means no touring'], answer: 1, why: 'The rose says where the danger is. Choose slopes outside the dangerous cells, and stay out from under them too.' },
        { q: 'A D2 avalanche…', options: ['is harmless sluff', 'could bury, injure or kill a person', 'only happens above treeline', 'means danger level 2'], answer: 1, why: 'D2 is a size class, not a danger level, and it is big enough to kill you.' },
      ],
      sources: [S.scale, S.cmah, S.uac],
    },
    {
      id: 'terrain',
      title: 'Terrain: the one thing you fully control',
      minutes: 20,
      goals: ['Measure slope angle from a map', 'Recognize connected slopes, runouts and terrain traps', 'Use the app\'s slope and exposure layers'],
      body: String.raw`
You can't change the snowpack or the weather. You choose the terrain, every minute.

## Measuring slope angle
On a topo map, slope comes from contour spacing. If the contour interval is $\Delta h$ and the contours are $\Delta d$ apart horizontally:

$$\theta = \arctan\!\left(\frac{\Delta h}{\Delta d}\right)$$

USGS topo maps of the Wasatch use 40 ft contours. If they are 60 ft apart: $\theta = \arctan(40/60) \approx 33.7^\circ$: avalanche terrain. The **Slope angle** layer in this app does this calculation for every pixel; tap the map for an exact reading. In the field, an inclinometer (or a phone app laid on a ski pole) checks it, but the steepest part of a slope is what matters, and that is often not where you're standing.

## It's not just the slope you're on
- **Connected terrain**: if a gentle slope is joined to a steeper one above, a fracture can propagate up into it and bring it down on you.
- **Runouts**: avalanche debris travels far beyond the slope it started on. Being *below* avalanche terrain is being *in* it. The orange stripes in the exposure layer show where slides could reach.
- **Terrain traps**: gullies, creek beds, trees and cliffs turn a small slide deadly by burying you deeply or slamming you into something.
- **Convexities, cornices, and wind-loaded ridges** are common trigger points.

## Terrain ratings (ATES)
The Avalanche Terrain Exposure Scale sorts routes into **Simple** (mostly low-angle or forested, little exposure), **Challenging** (well-defined avalanche paths, but options to avoid them), and **Complex** (multiple overlapping paths, few or no safe options). Start on Simple terrain.

> For your first tours, the rule is simple: stay where this app shows **no color** on the exposure layer: not in red, not in orange stripes.
`,
      quiz: [
        { q: 'Contours are 40 ft apart vertically and 50 ft apart horizontally. About what slope is that?', options: ['20°', '29°', '39°', '51°'], answer: 2, why: 'arctan(40/50) = arctan(0.8) ≈ 38.7°. That is prime avalanche terrain.' },
        { q: 'You\'re skinning up a 20° valley floor beneath 40° slopes. Are you in avalanche terrain?', options: ['No: 20° is too gentle to slide', 'Yes: you are in the runout zone of the slopes above', 'Only if it is snowing', 'Only at High danger'], answer: 1, why: 'Runouts are avalanche terrain. Debris from the slopes above can reach you on flat ground.' },
        { q: 'Why are gullies and creek beds called terrain traps?', options: ['They are hard to skin out of', 'Debris piles up deep there, so even a small slide can bury you deeply', 'They are always wind loaded', 'They have no cell signal'], answer: 1, why: 'Terrain traps concentrate debris; a slide that would be survivable on an open slope can bury you several meters deep in a gully.' },
      ],
      drill: 'Open the map, turn on "Avalanche terrain & exposure", and find a route from a trailhead to a viewpoint that never touches red or orange. Then tap three points along it and check the slope angle.',
      sources: [S.tremper, S.ates, S.handbook],
    },
    {
      id: 'red-flags',
      title: 'Red flags: the snowpack talking to you',
      minutes: 10,
      goals: ['Recognize the six classic red flags', 'Know what to do when you see one'],
      body: String.raw`
Some signs mean the snowpack is unstable **right now**. They need no pit, no test, no experience to see. If you notice one, treat it as a clear warning: get off and out from under slopes steeper than about $30^\circ$.

## The red flags
- **Recent avalanches** on similar slopes (today or yesterday). The best evidence there is.
- **Shooting cracks** running out from your skis.
- **Collapsing**: "whumpf" sounds, the snow dropping under you.
- **Heavy new snow**: loading at about an inch an hour, or a foot or more in 24 hours.
- **Wind loading**: snow blowing off ridges, fresh drifts, pillowy deposits, growing cornices.
- **Rapid warming or rain** on the snowpack.

> The absence of red flags does **not** mean it's safe. Persistent weak layers can sit quietly for weeks with no signs at all, then fail under the one person who finds the thin spot.

## Log it
Use **Notes → Red flag** to record what you saw, where, and when. Over a season your notes become your own dataset, and noticing becomes a habit.
`,
      quiz: [
        { q: 'Which of these is NOT a red flag?', options: ['Shooting cracks', 'A sunny, calm morning after a week of no snow', 'Recent avalanches on similar slopes', 'Snow blowing off the ridgeline'], answer: 1, why: 'A calm, sunny day is not a sign of instability, but it also doesn\'t prove stability. Persistent weak layers can be invisible.' },
        { q: 'You see shooting cracks on a 25° slope. Best response?', options: ['Keep going: 25° is too gentle to slide', 'Ski it faster', 'Treat it as a warning and stay off and out from under steeper slopes', 'Dig a quick pit on the steepest slope nearby'], answer: 2, why: 'Cracking means the slab and weak layer are reactive. Back off steeper terrain and the runouts below it.' },
      ],
      sources: [S.tremper, S.uac],
    },
    {
      id: 'rescue',
      title: 'Companion rescue: minutes matter',
      minutes: 20,
      goals: ['Know why your partner is the rescue team', 'Name the phases of a beacon search', 'Know how to dig efficiently'],
      body: String.raw`
If your partner is fully buried, **you are the rescue team**. Search and rescue can't get there in time.

## The survival curve
In a study of 1,643 people buried with their head and chest under the snow in Switzerland (Rauch et al., 2024), about **91%** survived if rescued within 10 minutes, falling to about **31%** between 10 and 30 minutes. Most early deaths are from asphyxia. Every minute counts.

## Gear: all three, every time, for everyone
**Beacon** (worn on your body, switched to send), **shovel** (metal blade), **probe**. A beacon without a shovel is useless: digging is the slowest part of a rescue.

## Beacon search phases
- **Before**: watch the victim, mark the *last seen point*. Make sure everyone else's beacon is switched to search, or turned off, so it doesn't confuse the search.
- **Signal search**: move quickly down the debris in a pattern until you pick up a signal.
- **Coarse search**: follow the beacon's direction arrow and distance numbers, moving fast.
- **Fine search**: within ~3 m, get the beacon low to the snow and bracket for the smallest distance.
- **Pinpoint**: probe in a spiral at right angles to the slope surface until you get a strike. Leave the probe in.
- **Strategic shoveling**: start digging downhill of the probe at a distance of about 1 to 1.5 times the burial depth, so you dig *in* to the victim instead of straight down. Rotate diggers.

> Practice until a single burial takes under 3 minutes from first signal to probe strike. Many shops and guide services offer beacon practice; a rescue course is the next step.
`,
      quiz: [
        { q: 'Roughly what share of buried people survive if rescued within 10 minutes (Rauch et al. 2024)?', options: ['About 30%', 'About 50%', 'About 91%', '100%'], answer: 2, why: 'About 91% in the first 10 minutes, dropping to about 31% between 10 and 30 minutes. That is why companion rescue, not SAR, saves lives.' },
        { q: 'You get a probe strike 1 m deep. Where do you start digging?', options: ['Directly on top of the probe', 'About 1–1.5 m downhill of the probe', '5 m uphill', 'Wait for SAR'], answer: 1, why: 'Starting downhill lets you dig in horizontally and move snow out efficiently instead of digging a deep vertical hole.' },
        { q: 'During a search, your partner\'s beacon should be…', options: ['Still on send', 'Switched to search (or off)', 'In their pack', 'Doesn\'t matter'], answer: 1, why: 'A beacon left on send confuses the searchers\' beacons. Only the buried victim should be transmitting.' },
      ],
      drill: 'Have a friend bury your beacon (on send) in a backpack in a yard or park with snow, and time your search from first signal to probe strike. Repeat until it is under 3 minutes.',
      sources: [S.rauch, S.tremper, S.handbook],
    },
    {
      id: 'human-factors',
      title: 'The human factor: why smart people get caught',
      minutes: 15,
      goals: ['Recognize the FACETS heuristic traps', 'Use a turnaround time and an agreed plan'],
      body: String.raw`
Most avalanche accidents involve people who had the information to avoid them. The failure is in the decision, not the knowledge.

## Heuristic traps (McCammon 2004)
McCammon analyzed more than 700 avalanche accidents and found groups exposed themselves more when these mental shortcuts were in play: **FACETS**.
- **F**amiliarity: "We ski this all the time."
- **A**cceptance: wanting to fit in or impress the group.
- **C**onsistency: sticking with the plan after conditions change.
- **E**xpert halo: following the most confident person, not the most correct one.
- **T**racks / scarcity: fresh powder, or "someone else will get it first."
- **S**ocial facilitation: other groups around makes it feel safer (it isn't).

## Habits that beat the traps
- **Decide at home**, with the forecast in front of you: which slopes are in, which are out.
- **Set a turnaround time** and keep it. The Safety tab counts down to it.
- **Anyone can veto**, no explanation needed. The most cautious person sets the pace.
- **Talk out loud** at decision points: "This slope is 34°, north-east, and that matches today's problem. I'm not comfortable."
- **One at a time** across or down any avalanche terrain, regrouping in safe spots.

> "The mountains will be there tomorrow." Turning around is never the wrong call.
`,
      quiz: [
        { q: 'Your group sees fresh powder and another party is heading up the same slope. Which traps are in play?', options: ['None', 'Scarcity (tracks) and social facilitation', 'Only familiarity', 'Expert halo only'], answer: 1, why: 'Scarcity (get it before others do) and social facilitation (others are doing it, so it feels safe) both push you toward more risk.' },
        { q: 'It\'s 1:15 pm, your turnaround was 1:00 pm, and the summit is 20 minutes away. What do you do?', options: ['Push on: it\'s close', 'Turn around', 'Vote on it', 'Go alone while others wait'], answer: 1, why: 'Turnaround times work only if you keep them. Daylight, energy and afternoon warming all argue for turning around.' },
      ],
      sources: [S.mccammon, S.tremper],
    },
    {
      id: 'first-tour-plan',
      title: 'Planning your first tour',
      minutes: 20,
      goals: ['Pick an appropriate first objective', 'Estimate time with the Munter method', 'Run the pre-trip and trailhead checks'],
      body: String.raw`
## Pick the right first objective
- **Low-angle terrain** under $30^\circ$, **not connected** to steeper slopes above, and **not in a runout**: no color on the exposure layer.
- **Go with someone experienced**, ideally a mentor or a guide. Learning skinning, kick turns and transitions is plenty for day one.
- **Short**: plan for 2–4 hours, with an early turnaround.

## Estimate your time (Munter method)
Count *units*: 1 unit = 1 km of horizontal distance or 100 m of climbing. A typical pace is about 4 units per hour uphill and 10 per hour downhill:

$$t_{\text{up}} = \frac{d_{\text{km}} + \Delta h_{\text{up}}/100}{4}\ \text{h}, \qquad t_{\text{down}} = \frac{d_{\text{km}} + \Delta h_{\text{down}}/100}{10}\ \text{h}$$

Example: 3 km and 450 m (≈1,500 ft) up: $t_{\text{up}} = (3 + 4.5)/4 \approx 1.9$ h. Expect to be slower on your first tours. After each tour, import your Garmin file in **Tours**: it measures your own uphill rate so future estimates fit *you*.

## The checklist
- **The night before**: read the forecast; pick the route and plan B on the map; download the zone in **Offline**; charge phone, watch and beacon (fresh batteries).
- **In the morning**: re-read the forecast; send your plan and the overdue reminder from **Safety**.
- **At the trailhead**: beacon check (everyone transmits, everyone receives); confirm turnaround time; confirm everyone has shovel and probe.
- **On the way**: watch for red flags; log them in **Notes**; regroup in safe spots.
- **After**: text "out safe"; import the tour; write two lines about what you saw and what you'd do differently.

## Your next steps in training
An evening of reading is a start, not training. Next: an avalanche rescue course and an **AIARE 1** (3-day avalanche course), then a season of mentored tours before you make your own calls in avalanche terrain.
`,
      quiz: [
        { q: 'Which is the best first-tour objective?', options: ['A popular 38° bowl, because lots of people ski it', 'A low-angle ridge in the trees with no steep slopes above, with an experienced partner', 'A couloir, but only if the danger is Low', 'Anything, as long as you carry a beacon'], answer: 1, why: 'Low-angle, unconnected terrain plus an experienced partner removes the avalanche question so you can learn the skills.' },
        { q: 'Using Munter: 2 km and 300 m of climbing. About how long uphill?', options: ['30 min', '1h 15m', '2h 30m', '5h'], answer: 1, why: '(2 + 300/100) / 4 = 5/4 = 1.25 h ≈ 1h 15m, at the standard pace. Plan on more as a beginner.' },
      ],
      sources: [S.munter, S.tremper, S.uac],
    },
  ],
}

const snowScience: Track = {
  id: 'snow',
  title: 'Snow science',
  blurb: 'How the snowpack changes over the winter, and why weak layers form and persist.',
  lessons: [
    {
      id: 'metamorphism',
      title: 'Why early-season Utah snow is dangerous',
      minutes: 15,
      goals: ['Explain temperature-gradient faceting', 'Connect a shallow early snowpack to persistent slab problems'],
      body: String.raw`
Snow crystals change constantly once they land (metamorphism). Two main pathways matter:

- **Rounding** (equilibrium metamorphism): with a weak temperature gradient, grains round and bond together. The snowpack gets *stronger*.
- **Faceting** (kinetic metamorphism): with a strong temperature gradient, water vapor moves quickly from warm grains to colder ones above, growing angular, poorly bonded **facets**. The snowpack gets *weaker*.

## The temperature gradient
The ground under the snow stays near $0^\circ\text{C}$. On a cold night the surface may be $-15^\circ\text{C}$. The gradient across a snowpack of depth $HS$:

$$\text{TG} = \frac{T_{\text{ground}} - T_{\text{surface}}}{HS}$$

A gradient above about $10^\circ\text{C/m}$ drives faceting. Compare two snowpacks under the same $-15^\circ\text{C}$ night:

$$\text{TG}_{0.5\,\text{m}} = \frac{0 - (-15)}{0.5} = 30^\circ\text{C/m} \qquad \text{TG}_{2\,\text{m}} = \frac{15}{2} = 7.5^\circ\text{C/m}$$

The shallow early-season snowpack facets fast; the deep midwinter one rounds.

## Why that matters now
In December, a thin early snowpack plus clear cold nights grows a layer of facets near the ground. When big storms bury it, that weak layer can persist for weeks or months: the classic **persistent slab** (or **deep persistent slab**) problem. It is a recurring story in the Wasatch and a major cause of avalanche deaths in the intermountain West. These slides can be triggered from thin spots near rocks or the edges of slopes, and they often break wide and deep.
`,
      quiz: [
        { q: 'Same −20 °C surface temperature: which snowpack has the strongest temperature gradient?', options: ['3 m deep', '1.5 m deep', '0.4 m deep', 'All equal'], answer: 2, why: 'TG = 20/0.4 = 50 °C/m, versus about 13 °C/m (1.5 m) and about 7 °C/m (3 m). Shallow snowpacks facet fastest.' },
        { q: 'Faceted grains are dangerous because they…', options: ['are very heavy', 'bond poorly and can persist as a weak layer', 'melt quickly', 'make the snow slippery on top'], answer: 1, why: 'Facets bond poorly and can stay weak for a long time once buried, creating persistent slab problems.' },
      ],
      sources: [S.handbook, S.tremper, S.encyclopedia],
    },
    outline('weak-layers', 'Weak layers: surface hoar, facets, depth hoar, crusts', 'How each forms, what it looks like in a pit, and how long it stays dangerous.', [S.handbook, S.encyclopedia]),
    outline('slabs-fracture', 'Slabs and fracture mechanics', 'Slab stiffness, crack propagation, remote triggering and the anticrack model.', [S.heierli, S.handbook]),
  ],
}

function outline(id: string, title: string, summary: string, sources: string[]): Lesson {
  return { id, title, minutes: 15, goals: [], body: summary, quiz: [], sources, outline: true }
}

export const CURRICULUM: Track[] = [
  firstTour,
  snowScience,
  {
    id: 'problems',
    title: 'Avalanche problems',
    blurb: 'The nine problem types forecasters use, and how to manage each.',
    lessons: [
      outline('problem-types', 'The nine avalanche problems', 'Loose Dry, Loose Wet, Storm Slab, Wind Slab, Persistent Slab, Deep Persistent Slab, Wet Slab, Glide and Cornice: where each occurs, how it behaves, and the travel advice for each.', [S.cmah, S.encyclopedia]),
      outline('likelihood-size', 'Likelihood × size: how forecasters think', 'The Conceptual Model of Avalanche Hazard: problem type, location, likelihood and size, and how they combine into a danger rating.', [S.cmah]),
    ],
  },
  {
    id: 'weather',
    title: 'Mountain weather',
    blurb: 'Loading, wind transport, warming and rain, and how to read weather station data.',
    lessons: [
      outline('loading', 'Loading rates and storm snow', 'Why fast loading is dangerous, precipitation intensity, and settlement.', [S.handbook, S.tremper]),
      outline('wind', 'Wind transport and wind slabs', 'Where wind deposits snow (lee slopes, cross-loaded gullies), and reading the clues: cornices, sastrugi, pillows.', [S.handbook]),
      outline('warming', 'Warming, sun and wet avalanches', 'Solar aspects, rapid warming, rain on snow, and timing your day in spring.', [S.handbook]),
    ],
  },
  {
    id: 'observations',
    title: 'Observations and stability tests',
    blurb: 'Snowpits, the Extended Column Test and the Propagation Saw Test: what results mean and what they don\'t.',
    lessons: [
      outline('pits', 'Digging and reading a snowpit', 'Site selection, hand hardness, grain types, and recording a profile.', [S.handbook]),
      outline('ect-pst', 'ECT and PST', 'How to run each test, reading results like "ECTP 14", and spatial variability: why one test never clears a slope.', [S.ect]),
    ],
  },
  {
    id: 'decisions',
    title: 'Decision-making frameworks',
    blurb: 'Structured ways to make go/no-go decisions in the field.',
    lessons: [
      outline('reduction', 'Munter\'s 3×3 and reduction method', 'Filtering decisions at home, at the trailhead and on the slope, and the reduction method\'s residual risk: danger potential (2, 4, 8, 16 for Low → High) divided by reduction factors, with acceptable risk ≤ 1.', [S.munter]),
      outline('group', 'Group decisions and communication', 'Pre-trip agreements, veto rules, and debriefing every tour.', [S.mccammon, S.tremper]),
    ],
  },
  {
    id: 'skills',
    title: 'Ski mountaineering skills',
    blurb: 'Skinning, kick turns, transitions, booting, navigation and fitness.',
    lessons: [
      outline('skinning', 'Efficient skinning and kick turns', 'Track setting (aim for ~15–20° skin tracks), heel risers, kick turns on steep switchbacks, and fast transitions.', [S.tremper]),
      outline('physiology', 'Fitness, energy and cold', 'Pacing by heart rate, fueling and hydration, altitude, and recognizing hypothermia and frostbite.', [S.tremper]),
      outline('navigation', 'Navigation and whiteouts', 'Map, compass and GPS; route planning in this app; turning back in poor visibility.', [S.tremper]),
    ],
  },
  {
    id: 'training',
    title: 'Formal training path',
    blurb: 'Courses, mentorship and how to build experience safely.',
    lessons: [
      outline('courses', 'AIARE 1, rescue, AIARE 2 and beyond', 'What each course covers, when to take it, and finding mentors and partners.', [S.uac]),
    ],
  },
]
