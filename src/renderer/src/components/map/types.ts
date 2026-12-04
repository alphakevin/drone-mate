import type React from 'react'
import type { TranslationKey } from '@shared/i18n'
import type { MapLayerType, MapProviderId, MediaBundle, PoiCluster } from '@shared/types'

/**
 * Shared component props contract that every pluggable map provider must implement.
 */
export interface FlightMapProps {
  visibleBundles: MediaBundle[]
  activeBundle: MediaBundle | null
}

/**
 * Metadata and React component registration for a pluggable map provider.
 */
export interface MapProviderDefinition {
  id: MapProviderId
  labelKey: TranslationKey
  descriptionKey: TranslationKey
  requiresApiKey: boolean
  supports3D: boolean
  supportedLayers2D: MapLayerType[]
  supportedLayers3D: MapLayerType[]
  Component: React.ComponentType<FlightMapProps>
}

export interface ScreenBubble {
  id: string
  lat: number
  lng: number
  members: PoiCluster[]
  totalMedia: number
  totalVideos: number
  totalPhotos: number
  maxAbsAlt: number
  hasActivePoi: boolean
}

export interface HoveredBubbleInfo {
  bubble: ScreenBubble
  x: number
  y: number
}
