import { FONT_B, GLYPHS, resortLayers, resortSource } from './resorts'
import type { StyleSpecification } from 'maplibre-gl'
import { DEM_URL, DEM_MAX_ZOOM } from './terrain'
import { DEFAULT_RUNOUT, exposureTiles } from './exposure'
import { filterTiles, type TerrainFilter } from './terrain'

export const DEFAULT_FILTER: TerrainFilter = { minSlope: 30, maxSlope: 90, aspects: 0b10000011, bands: 0b110 }

export type Basemap = {
  id: string
  name: string
  tiles: string
  maxzoom: number
  attribution: string
  /** Whether the provider's terms allow bulk download for offline use. */
  offline: boolean
}

export const BASEMAPS: Basemap[] = [
  {
    id: 'usgs-imagery',
    name: 'Satellite',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    maxzoom: 16,
    attribution: 'USGS The National Map: Orthoimagery',
    offline: true,
  },
  {
    id: 'usgs-topo',
    name: 'USGS Topo',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    maxzoom: 16,
    attribution: 'USGS The National Map',
    offline: true,
  },
  {
    id: 'opentopo',
    name: 'OpenTopoMap',
    tiles: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    maxzoom: 17,
    attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)',
    offline: false,
  },
]

/**
 * "Natural" base map: real ground colour (USGS aerial imagery, softened) with sun-and-shadow
 * relief from the elevation model, and the USGS Topo drawn faintly on top so contours,
 * peak names, trails and roads stay readable. Not a separate download: it reuses the
 * Topo and Satellite tiles (so it works offline wherever both are saved).
 */
export const NATURAL = { id: 'natural', name: 'Natural' }
export const NATURAL_LAYERS = ['natural-imagery', 'natural-relief', 'natural-topo', 'peaks'] as const
/** Drawn over the Satellite map for a winter look: snow cover by elevation plus soft relief. */
export const WINTER_LAYERS = ['winter-snow', 'winter-relief'] as const

/** Shading layers are drawn smoothly (interpolated) up to this zoom, past the DEM's own max. */
const SHADE_MAX_ZOOM = 17

export function buildStyle(): StyleSpecification {
  const sources: StyleSpecification['sources'] = {}
  for (const b of BASEMAPS) {
    sources[b.id] = {
      type: 'raster',
      tiles: [b.tiles],
      tileSize: 256,
      maxzoom: b.maxzoom,
      attribution: b.attribution,
    }
  }
  const dem = {
    type: 'raster-dem' as const,
    tiles: [DEM_URL],
    encoding: 'terrarium' as const,
    tileSize: 256,
    maxzoom: DEM_MAX_ZOOM,
    attribution: 'Terrain: USGS 3DEP via AWS Terrain Tiles',
  }
  sources['dem'] = dem
  sources['dem-terrain'] = { ...dem } // separate source for 3D terrain (recommended by MapLibre)
  sources['slope'] = { type: 'raster', tiles: ['slope://{z}/{x}/{y}'], tileSize: 256, maxzoom: SHADE_MAX_ZOOM }
  sources['exposure'] = { type: 'raster', tiles: exposureTiles(DEFAULT_RUNOUT.alpha), tileSize: 256, minzoom: 11, maxzoom: SHADE_MAX_ZOOM }
  sources['match'] = { type: 'raster', tiles: filterTiles(DEFAULT_FILTER), tileSize: 256, maxzoom: SHADE_MAX_ZOOM }
  sources['aspect'] = { type: 'raster', tiles: ['aspect://{z}/{x}/{y}'], tileSize: 256, maxzoom: SHADE_MAX_ZOOM }

  sources['resorts'] = resortSource
  sources['peaks'] = { type: 'geojson', data: `${import.meta.env.BASE_URL}data/peaks.geojson`, attribution: '© OpenStreetMap contributors' }
  return {
    version: 8,
    glyphs: GLYPHS,
    sources,
    // Zoomed out, the map becomes a globe; zoomed in it flattens to the normal map.
    projection: { type: 'globe' },
    // Sky and atmospheric haze, visible when the map is tilted in 3D.
    sky: {
      'sky-color': '#7fb3e6',
      'horizon-color': '#e8eef5',
      'fog-color': '#e8eef5',
      'fog-ground-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'sky-horizon-blend': 0.5,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0.6, 15, 0.2],
    },
    layers: [
      ...BASEMAPS.map((b, i) => ({
        id: b.id,
        type: 'raster' as const,
        source: b.id,
        layout: { visibility: (i === 0 ? 'visible' : 'none') as 'visible' | 'none' },
        // Satellite: cooler and a little washed out, like a winter day.
        ...(b.id === 'usgs-imagery' ? { paint: { 'raster-saturation': -0.45, 'raster-contrast': 0.08, 'raster-brightness-min': 0.06, 'raster-hue-rotate': 8 } } : {}),
      })),
      {
        // Winter: the USGS imagery is summer photography, so lay snow over the high ground.
        // Fades in from about 6,000 ft and is thickest above about 8,500 ft (typical late-December
        // cover in the Wasatch). An impression only, not observed snow.
        id: 'winter-snow', type: 'color-relief', source: 'dem', layout: { visibility: 'none' },
        paint: {
          'color-relief-opacity': 1,
          'color-relief-color': ['interpolate', ['linear'], ['elevation'],
            1750, 'rgba(245,249,255,0)', 2000, 'rgba(240,246,255,0.32)', 2350, 'rgba(244,248,255,0.5)', 2700, 'rgba(250,252,255,0.62)', 3300, 'rgba(255,255,255,0.7)'],
        },
      },
      {
        id: 'winter-relief', type: 'hillshade', source: 'dem', layout: { visibility: 'none' },
        paint: {
          'hillshade-method': 'multidirectional', 'hillshade-exaggeration': 0.35,
          'hillshade-highlight-color': 'rgba(255,255,255,0.35)', 'hillshade-shadow-color': 'rgba(30,45,70,0.45)', 'hillshade-accent-color': 'rgba(30,45,70,0.2)',
        },
      },
      {
        id: 'natural-imagery', type: 'raster', source: 'usgs-imagery', layout: { visibility: 'none' },
        paint: { 'raster-saturation': -0.15, 'raster-contrast': -0.08, 'raster-brightness-min': 0.06 },
      },
      {
        id: 'natural-relief', type: 'hillshade', source: 'dem', layout: { visibility: 'none' },
        paint: {
          'hillshade-method': 'multidirectional',
          'hillshade-exaggeration': 0.45,
          'hillshade-highlight-color': 'rgba(255,250,235,0.55)',
          'hillshade-shadow-color': 'rgba(40,38,30,0.55)',
          'hillshade-accent-color': 'rgba(60,55,40,0.3)',
        },
      },
      { id: 'natural-topo', type: 'raster', source: 'usgs-topo', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.38, 'raster-contrast': 0.2 } },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem',
        layout: { visibility: 'none' },
        paint: { 'hillshade-exaggeration': 0.5, 'hillshade-shadow-color': '#2b2b2b' },
      },
      { id: 'aspect', type: 'raster', source: 'aspect', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.5 } },
      { id: 'exposure', type: 'raster', source: 'exposure', layout: { visibility: 'visible' }, paint: { 'raster-opacity': 0.6, 'raster-resampling': 'nearest' } },
      { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.55, 'raster-resampling': 'nearest' } },
      { id: 'match', type: 'raster', source: 'match', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.8, 'raster-resampling': 'nearest' } },
      ...resortLayers(true),
      {
        // Named peaks and passes, crisp on the Natural and Satellite maps (the Topo prints its own).
        id: 'peaks', type: 'symbol', source: 'peaks', minzoom: 11,
        layout: {
          visibility: 'none',
          'text-field': ['case', ['all', ['==', ['get', 'kind'], 'peak'], ['has', 'ft'], ['!=', ['get', 'ft'], null]],
            ['format', '▲ ', {}, ['get', 'name'], {}, '\n', {}, ['concat', ['to-string', ['get', 'ft']], '′'], { 'font-scale': 0.8 }],
            ['concat', ['get', 'name']]],
          'text-font': FONT_B, 'text-size': 13, 'text-anchor': 'bottom', 'text-max-width': 9,
        },
        paint: { 'text-color': '#2a2a22', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.6 },
      },
    ],
  }
}
