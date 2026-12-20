import type { StyleSpecification } from 'maplibre-gl'
import { DEM_URL, DEM_MAX_ZOOM } from './terrain'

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
    id: 'usgs-topo',
    name: 'USGS Topo',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    maxzoom: 16,
    attribution: 'USGS The National Map',
    offline: true,
  },
  {
    id: 'usgs-imagery',
    name: 'Satellite',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    maxzoom: 16,
    attribution: 'USGS The National Map: Orthoimagery',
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
  sources['slope'] = { type: 'raster', tiles: ['slope://{z}/{x}/{y}'], tileSize: 256, maxzoom: DEM_MAX_ZOOM }
  sources['aspect'] = { type: 'raster', tiles: ['aspect://{z}/{x}/{y}'], tileSize: 256, maxzoom: DEM_MAX_ZOOM }

  return {
    version: 8,
    sources,
    layers: [
      ...BASEMAPS.map((b, i) => ({
        id: b.id,
        type: 'raster' as const,
        source: b.id,
        layout: { visibility: (i === 0 ? 'visible' : 'none') as 'visible' | 'none' },
      })),
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem',
        layout: { visibility: 'none' },
        paint: { 'hillshade-exaggeration': 0.5, 'hillshade-shadow-color': '#2b2b2b' },
      },
      { id: 'aspect', type: 'raster', source: 'aspect', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.5 } },
      { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'visible' }, paint: { 'raster-opacity': 0.55, 'raster-resampling': 'nearest' } },
    ],
  }
}
