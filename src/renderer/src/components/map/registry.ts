import { GoogleFlightMap } from './providers/google/GoogleFlightMap'
import { OsmFlightMap } from './providers/osm/OsmFlightMap'
import { ArcGisFlightMap } from './providers/arcgis/ArcGisFlightMap'
import type { MapProviderId } from '@shared/types'
import type { MapProviderDefinition } from './types'

/**
 * Pluggable Map Provider Registry.
 * To add a new map source (e.g. Mapbox, AMap, Cesium):
 * 1. Add its ID to `MapProviderId` in `src/shared/types.ts`.
 * 2. Implement a React component conforming to `FlightMapProps`.
 * 3. Register it in `MAP_PROVIDERS` below.
 */
export const MAP_PROVIDERS: Record<MapProviderId, MapProviderDefinition> = {
  osm: {
    id: 'osm',
    label: 'OpenStreetMap (OpenFreeMap)',
    labelZh: 'OpenStreetMap（开源免 Key）',
    description: 'Keyless OpenStreetMap vector street map with 3D buildings.',
    descriptionZh: '免 Key 开源 OpenStreetMap 矢量街道地图与 3D 建筑。',
    requiresApiKey: false,
    supports3D: true,
    supportedLayers2D: ['roadmap'],
    supportedLayers3D: ['roadmap'],
    Component: OsmFlightMap
  },
  google: {
    id: 'google',
    label: 'Google Maps (BYOK)',
    labelZh: 'Google 地图（自带 Key）',
    description: 'Photorealistic 3D tiles & Google Satellite imagery using your own API key.',
    descriptionZh: '使用您自己的 API Key 加载 Google 高清卫星图与写实 3D 地形建筑。',
    requiresApiKey: true,
    supports3D: true,
    supportedLayers2D: ['satellite', 'terrain', 'hybrid'],
    supportedLayers3D: ['satellite', 'hybrid'],
    Component: GoogleFlightMap
  },
  arcgis: {
    id: 'arcgis',
    label: 'ArcGIS Online (BYOK)',
    labelZh: 'ArcGIS Online（自带 Key）',
    description: '2D Esri World Imagery, Topo, Hybrid & Streets using your ArcGIS API key.',
    descriptionZh: '使用您自己的 ArcGIS API Key 加载高清 Esri 卫星影像、地形图、混合图与街道图。',
    requiresApiKey: true,
    supports3D: false,
    supportedLayers2D: ['satellite', 'terrain', 'hybrid', 'roadmap'],
    supportedLayers3D: [],
    Component: ArcGisFlightMap
  }
}

export const MAP_PROVIDER_LIST: MapProviderDefinition[] = [
  MAP_PROVIDERS.osm,
  MAP_PROVIDERS.arcgis,
  MAP_PROVIDERS.google
]

export function getMapProvider(id?: MapProviderId | null): MapProviderDefinition {
  if (id && MAP_PROVIDERS[id]) {
    return MAP_PROVIDERS[id]
  }
  return MAP_PROVIDERS.osm
}
