import React, { useEffect, useMemo, useState } from 'react'
import type * as maplibregl from 'maplibre-gl'
import { AlertTriangle, KeyRound, Settings } from 'lucide-react'
import { useAppStore } from '../../../../store/useAppStore'
import { t } from '../../../../i18n'
import { MapLibreFlightMap, type MapLibreStyleAdapter } from '../../engines/maplibre/MapLibreFlightMap'
import type { FlightMapProps } from '../../types'
import type { MapLayerType } from '@shared/types'

function buildArcGisStyle(apiKey: string, initialLayer: MapLayerType): maplibregl.StyleSpecification {
  const token = encodeURIComponent(apiKey)
  const showSat = initialLayer === 'satellite' || initialLayer === 'hybrid'

  return {
    version: 8,
    sources: {
      'arcgis-imagery': {
        type: 'raster',
        tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${token}`],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© Esri, Maxar, Earthstar Geographics'
      },
      'arcgis-labels': {
        type: 'raster',
        tiles: [
          `https://ibasemaps-api.arcgis.com/arcgis/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}?token=${token}`
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© Esri'
      },
      'arcgis-topo': {
        type: 'raster',
        tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}?token=${token}`],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© Esri, HERE, Garmin, © OpenStreetMap contributors'
      },
      'arcgis-streets': {
        type: 'raster',
        tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}?token=${token}`],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© Esri, © OpenStreetMap contributors'
      }
    },
    layers: [
      {
        id: 'arcgis-imagery-layer',
        type: 'raster',
        source: 'arcgis-imagery',
        layout: { visibility: showSat ? 'visible' : 'none' }
      },
      {
        id: 'arcgis-labels-layer',
        type: 'raster',
        source: 'arcgis-labels',
        layout: { visibility: initialLayer === 'hybrid' ? 'visible' : 'none' }
      },
      {
        id: 'arcgis-topo-layer',
        type: 'raster',
        source: 'arcgis-topo',
        layout: { visibility: initialLayer === 'terrain' ? 'visible' : 'none' }
      },
      {
        id: 'arcgis-streets-layer',
        type: 'raster',
        source: 'arcgis-streets',
        layout: { visibility: initialLayer === 'roadmap' ? 'visible' : 'none' }
      }
    ]
  }
}

export const ArcGisFlightMap: React.FC<FlightMapProps> = ({ visibleBundles, activeBundle }) => {
  const { arcGisKey, settings, mapLayer, setSettingsOpen } = useAppStore()
  const lang = settings?.language || 'en'
  const [authError, setAuthError] = useState(false)

  useEffect(() => {
    setAuthError(false)
  }, [arcGisKey])

  const adapter = useMemo<MapLibreStyleAdapter>(() => {
    const applyLayer = (map: maplibregl.Map, layer: MapLayerType): void => {
      const showSat = layer === 'satellite' || layer === 'hybrid'
      const vis: Array<[string, 'visible' | 'none']> = [
        ['arcgis-imagery-layer', showSat ? 'visible' : 'none'],
        ['arcgis-labels-layer', layer === 'hybrid' ? 'visible' : 'none'],
        ['arcgis-topo-layer', layer === 'terrain' ? 'visible' : 'none'],
        ['arcgis-streets-layer', layer === 'roadmap' ? 'visible' : 'none']
      ]
      for (const [id, state] of vis) {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', state)
        }
      }
    }

    return {
      initialStyle: buildArcGisStyle(arcGisKey, mapLayer),
      onStyleLoad: () => {},
      onLayerOrTerrainChange: applyLayer,
      onError: (err) => {
        const status = (err as { status?: number } | null)?.status
        const msg = String((err as { message?: string } | null)?.message || err || '')
        if (status === 401 || status === 403 || status === 499 || /token|unauthorized|forbidden|401|403|499/i.test(msg)) {
          setAuthError(true)
        }
      }
    }
  }, [arcGisKey])

  if (!arcGisKey || authError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0d1420] p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
          {authError ? <AlertTriangle className="w-6 h-6" /> : <KeyRound className="w-6 h-6" />}
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          {authError ? t(lang, 'mapProviders.arcgis.errorTitle') : t(lang, 'mapProviders.arcgis.noKeyTitle')}
        </h3>
        <p className="text-xs text-slate-400 max-w-md leading-relaxed">
          {authError ? t(lang, 'mapProviders.arcgis.errorDesc') : t(lang, 'mapProviders.arcgis.noKeyDesc')}
        </p>
        <button
          onClick={() => setSettingsOpen(true)}
          className="mt-1 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition flex items-center gap-1.5"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>{t(lang, 'mapProviders.openSettingsSwitchProvider')}</span>
        </button>
      </div>
    )
  }

  return (
    <MapLibreFlightMap
      visibleBundles={visibleBundles}
      activeBundle={activeBundle}
      adapter={adapter}
      supports3D={false}
      styleKey={arcGisKey}
    />
  )
}
