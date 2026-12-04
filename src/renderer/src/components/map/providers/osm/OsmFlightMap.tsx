import React, { useMemo } from 'react'
import { MapLibreFlightMap, type MapLibreStyleAdapter } from '../../engines/maplibre/MapLibreFlightMap'
import type { FlightMapProps } from '../../types'

const OPENFREEMAP_BRIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright'

export const OsmFlightMap: React.FC<FlightMapProps> = ({ visibleBundles, activeBundle }) => {
  const adapter = useMemo<MapLibreStyleAdapter>(
    () => ({
      initialStyle: OPENFREEMAP_BRIGHT_STYLE,
      onStyleLoad: () => {},
      onLayerOrTerrainChange: () => {},
      onError: (err) => {
        console.warn('[OsmFlightMap] MapLibre tile/style error:', err)
      }
    }),
    []
  )

  return <MapLibreFlightMap visibleBundles={visibleBundles} activeBundle={activeBundle} adapter={adapter} supports3D />
}
