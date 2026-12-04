import { GoogleFlightMap } from './providers/google/GoogleFlightMap'
import { OsmFlightMap } from './providers/osm/OsmFlightMap'
import { ArcGisFlightMap } from './providers/arcgis/ArcGisFlightMap'
import { AmapFlightMap } from './providers/amap/AmapFlightMap'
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
    labelKey: 'mapProviders.osm.label',
    descriptionKey: 'mapProviders.osm.description',
    requiresApiKey: false,
    supports3D: true,
    supportedLayers2D: ['roadmap'],
    supportedLayers3D: ['roadmap'],
    Component: OsmFlightMap
  },
  google: {
    id: 'google',
    labelKey: 'mapProviders.google.label',
    descriptionKey: 'mapProviders.google.description',
    requiresApiKey: true,
    supports3D: true,
    supportedLayers2D: ['satellite', 'terrain', 'hybrid'],
    supportedLayers3D: ['satellite', 'hybrid'],
    Component: GoogleFlightMap
  },
  arcgis: {
    id: 'arcgis',
    labelKey: 'mapProviders.arcgis.label',
    descriptionKey: 'mapProviders.arcgis.description',
    requiresApiKey: true,
    supports3D: false,
    supportedLayers2D: ['satellite', 'terrain', 'hybrid', 'roadmap'],
    supportedLayers3D: [],
    Component: ArcGisFlightMap
  },
  amap: {
    id: 'amap',
    labelKey: 'mapProviders.amap.label',
    descriptionKey: 'mapProviders.amap.description',
    requiresApiKey: true,
    supports3D: true,
    supportedLayers2D: ['satellite', 'hybrid', 'roadmap'],
    supportedLayers3D: ['satellite', 'hybrid', 'roadmap'],
    Component: AmapFlightMap
  }
}

export const MAP_PROVIDER_LIST: MapProviderDefinition[] = [
  MAP_PROVIDERS.osm,
  MAP_PROVIDERS.amap,
  MAP_PROVIDERS.arcgis,
  MAP_PROVIDERS.google
]

export function getMapProvider(id?: MapProviderId | null): MapProviderDefinition {
  if (id && MAP_PROVIDERS[id]) {
    return MAP_PROVIDERS[id]
  }
  return MAP_PROVIDERS.osm
}
