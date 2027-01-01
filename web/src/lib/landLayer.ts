// The land ownership layer on the map. The picture is drawn in land.ts.
import { addProtocol, type Map as MlMap } from 'maplibre-gl'
import { LAND_MIN_ZOOM, LAND_ZOOM, renderLand } from './land'

let registered = false
export function addLandLayer(map: MlMap) {
  if (!registered) {
    registered = true
    addProtocol('land', async (params) => {
      const [z, x, y] = params.url.split('://')[1].split('/').map(Number)
      return { data: await renderLand(z, x, y) }
    })
  }
  if (map.getSource('land')) return
  map.addSource('land', { type: 'raster', tiles: ['land://{z}/{x}/{y}'], tileSize: 256, minzoom: LAND_MIN_ZOOM, maxzoom: LAND_ZOOM, attribution: 'Land: BLM' })
  map.addLayer({ id: 'land', type: 'raster', source: 'land', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.6, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } }, map.getLayer('exposure') ? 'exposure' : undefined)
}
