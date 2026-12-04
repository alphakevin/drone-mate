import React from 'react'
import { useAppStore } from '../../store/useAppStore'
import { getMapProvider } from './registry'
import type { FlightMapProps } from './types'

/**
 * Pluggable map host that resolves and renders the user's selected map provider.
 */
export const FlightMapContainer: React.FC<FlightMapProps> = ({ visibleBundles, activeBundle }) => {
  const mapProviderId = useAppStore((s) => s.settings?.mapProvider)
  const provider = getMapProvider(mapProviderId)
  const ProviderComponent = provider.Component
  return <ProviderComponent visibleBundles={visibleBundles} activeBundle={activeBundle} />
}
