import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerCode from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useAppStore } from '../../../../store/useAppStore'
import { CLIP_PALETTE, projectCoord, sampleTrackAtTime } from '../../../../utils/format'
import { getSmoothPlaybackTime, isPlaybackActive, subscribePlaybackClock } from '../../../../utils/playbackClock'
import { BubbleHoverCard } from '../../shared/BubbleHoverCard'
import {
  buildBubbleSvgIcon,
  buildFovPolygon,
  clusterPoisForZoom,
  computeSinglePoiFocusZoom
} from '../../shared/mapUtils'
import type { FlightMapProps, HoveredBubbleInfo } from '../../types'
import type { MapLayerType, TelemetryPoint } from '@shared/types'

export interface MapLibreStyleAdapter {
  initialStyle: string | maplibregl.StyleSpecification
  onStyleLoad: (map: maplibregl.Map, layer: MapLayerType, is3D: boolean) => void
  onLayerOrTerrainChange: (map: maplibregl.Map, layer: MapLayerType, is3D: boolean) => void
  onError?: (error: unknown) => void
}

// MapLibre GL v6 ships its worker as a separate file (`maplibre-gl-worker.mjs`).
// Auto-resolving it relative to `import.meta.url` fails in Vite dev pre-bundling
// and Electron `file://` production builds, breaking vector tiles & GeoJSON layers.
let maplibreWorkerInitialized = false
function ensureMapLibreWorker(): void {
  if (maplibreWorkerInitialized) return
  maplibreWorkerInitialized = true
  const blobUrl = URL.createObjectURL(new Blob([maplibreWorkerCode], { type: 'text/javascript' }))
  maplibregl.setWorkerUrl(blobUrl)
}

interface MapLibreFlightMapProps extends FlightMapProps {
  adapter: MapLibreStyleAdapter
  supports3D?: boolean
  styleKey?: string
}

export const MapLibreFlightMap: React.FC<MapLibreFlightMapProps> = ({
  visibleBundles,
  activeBundle,
  adapter,
  supports3D = false,
  styleKey = 'default'
}) => {
  const {
    settings,
    mainView,
    mapLayer,
    mapDimension,
    cameraSyncMode,
    pois,
    tracks,
    mapScope,
    activePoiId,
    colorByAlt,
    currentTimeSec,
    fullscreenBundleId,
    savedMapCamera,
    savedPoisCamera,
    mapFocusRequest,
    setSavedMapCamera,
    selectPoi,
    selectMapBundle,
    setCurrentTimeSec
  } = useAppStore()

  const coordSystem = settings?.coordSystem || 'wgs84'
  const is3D = supports3D && mapDimension === '3d'
  const isFullscreenOpen = Boolean(fullscreenBundleId)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [zoomLevel, setZoomLevel] = useState<number>(() => savedMapCamera?.zoom ?? 5)
  const [hoveredBubble, setHoveredBubble] = useState<HoveredBubbleInfo | null>(null)

  const markersRef = useRef<maplibregl.Marker[]>([])
  const droneMarkerRef = useRef<maplibregl.Marker | null>(null)
  const lastFitKeyRef = useRef<string>('')
  const lastHandledFocusSeqRef = useRef<number>(0)
  const prevScopeRef = useRef<'pois' | 'routes'>(mapScope)
  const latestLayerRef = useRef<{ mapLayer: MapLayerType; is3D: boolean }>({ mapLayer, is3D })
  latestLayerRef.current = { mapLayer, is3D }
  const adapterRef = useRef(adapter)
  adapterRef.current = adapter

  const initialCamera = useMemo(() => {
    if (mapFocusRequest) {
      const target = pois.find((p) => p.id === mapFocusRequest.primaryPoiId)
      if (target) {
        const pos = projectCoord(target.lat, target.lng, coordSystem)
        const zoom =
          mapFocusRequest.poiIds.length <= 1
            ? computeSinglePoiFocusZoom(pois, target, coordSystem, 66)
            : savedMapCamera?.zoom ?? 6
        return { center: pos, zoom }
      }
    }
    if (savedMapCamera) return savedMapCamera
    if (pois.length > 0) return { center: projectCoord(pois[0].lat, pois[0].lng, coordSystem), zoom: 5 }
    return { center: { lat: 36.1446, lng: 110.4446 }, zoom: 5 }
  }, [pois, savedMapCamera, mapFocusRequest, coordSystem])

  // 1. Initialize MapLibre GL instance
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    ensureMapLibreWorker()

    const map = new maplibregl.Map({
      container: el,
      style: adapterRef.current.initialStyle,
      center: [initialCamera.center.lng, initialCamera.center.lat],
      zoom: initialCamera.zoom,
      pitch: is3D ? 55 : 0,
      bearing: 0,
      maxPitch: 85,
      localIdeographFontFamily: "'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif",
      attributionControl: { compact: true }
    })

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right')

    const ensureOverlayLayers = (): void => {
      adapterRef.current.onStyleLoad(map, latestLayerRef.current.mapLayer, latestLayerRef.current.is3D)
      if (!map.getSource('fov-cones-source')) {
        map.addSource('fov-cones-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        })
        map.addLayer({
          id: 'fov-cones-fill',
          type: 'fill',
          source: 'fov-cones-source',
          paint: {
            'fill-color': '#facc15',
            'fill-opacity': ['get', 'fillOpacity']
          }
        })
        map.addLayer({
          id: 'fov-cones-line',
          type: 'line',
          source: 'fov-cones-source',
          paint: {
            'line-color': '#facc15',
            'line-opacity': ['get', 'strokeOpacity'],
            'line-width': 1
          }
        })
      }

      if (!map.getSource('routes-source')) {
        map.addSource('routes-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        })
        map.addLayer({
          id: 'routes-layer',
          type: 'line',
          source: 'routes-source',
          layout: {
            'line-join': 'round',
            'line-cap': 'round'
          },
          paint: {
            'line-color': ['get', 'color'],
            'line-opacity': ['get', 'opacity'],
            'line-width': ['get', 'width']
          }
        })
      }

      if (!map.getSource('drone-cone-source')) {
        map.addSource('drone-cone-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        })
        map.addLayer({
          id: 'drone-cone-fill',
          type: 'fill',
          source: 'drone-cone-source',
          paint: {
            'fill-color': '#38bdf8',
            'fill-opacity': 0.24
          }
        })
        map.addLayer({
          id: 'drone-cone-line',
          type: 'line',
          source: 'drone-cone-source',
          paint: {
            'line-color': '#38bdf8',
            'line-opacity': 0.85,
            'line-width': 1.5
          }
        })
      }
    }

    const onStyleReady = (): void => {
      ensureOverlayLayers()
      adapterRef.current.onLayerOrTerrainChange(
        map,
        latestLayerRef.current.mapLayer,
        latestLayerRef.current.is3D
      )
      setMapReady(true)
      setZoomLevel(map.getZoom())
    }

    map.on('error', (ev) => {
      adapterRef.current.onError?.(ev?.error || ev)
    })

    map.on('style.load', onStyleReady)
    map.on('load', onStyleReady)
    if (map.isStyleLoaded()) {
      onStyleReady()
    }

    map.on('zoomend', () => {
      setZoomLevel(map.getZoom())
      setHoveredBubble(null)
    })

    map.on('dragstart', () => {
      setHoveredBubble(null)
    })

    map.on('moveend', () => {
      const st = useAppStore.getState()
      if (st.mainView !== 'map') return
      const c = map.getCenter()
      setSavedMapCamera({ center: { lat: c.lat, lng: c.lng }, zoom: map.getZoom() }, st.mapScope)
    })

    map.on('click', 'routes-layer', (e: maplibregl.MapLayerMouseEvent) => {
      const feat = e.features?.[0]
      const bundleId = feat?.properties?.bundleId as string | undefined
      if (!bundleId) return
      const st = useAppStore.getState()
      st.selectMapBundle(bundleId)
      const track = st.tracks[bundleId]
      if (track && track.length > 0 && e.lngLat) {
        let bestT = track[0].t
        let bestD = Infinity
        for (const pt of track) {
          const pos = projectCoord(pt.lat, pt.lng, st.settings?.coordSystem || 'wgs84')
          const d = (pos.lat - e.lngLat.lat) ** 2 + (pos.lng - e.lngLat.lng) ** 2
          if (d < bestD) {
            bestD = d
            bestT = pt.t
          }
        }
        st.setCurrentTimeSec(bestT)
      }
    })

    map.on('click', 'fov-cones-fill', (e: maplibregl.MapLayerMouseEvent) => {
      const bundleId = e.features?.[0]?.properties?.bundleId as string | undefined
      if (bundleId) useAppStore.getState().selectMapBundle(bundleId)
    })

    map.on('mouseenter', 'routes-layer', () => {
      map.getCanvas().style.cursor = 'pointer'
    })
    map.on('mouseleave', 'routes-layer', () => {
      map.getCanvas().style.cursor = ''
    })

    const ro = new ResizeObserver(() => map.resize())
    ro.observe(el)

    mapRef.current = map

    return () => {
      ro.disconnect()
      markersRef.current.forEach((m) => m.remove())
      markersRef.current = []
      droneMarkerRef.current?.remove()
      droneMarkerRef.current = null
      map.remove()
      mapRef.current = null
      setMapReady(false)
    }
  }, [styleKey])

  // 2. Sync layer visibility & 2D/3D terrain when mapLayer or mapDimension changes
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    adapterRef.current.onLayerOrTerrainChange(map, mapLayer, is3D)
    if (is3D) {
      if (map.getPitch() < 20) {
        map.easeTo({ pitch: 55, duration: 450 })
      }
    } else {
      map.easeTo({ pitch: 0, bearing: 0, duration: 350 })
    }
  }, [mapLayer, is3D, mapReady])

  // 3. Handle mapFocusRequest in POI mode
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || mainView !== 'map' || mapScope !== 'pois' || !mapFocusRequest) return
    if (lastHandledFocusSeqRef.current === mapFocusRequest.seq) return

    const targetIdSet = new Set(mapFocusRequest.poiIds)
    const targetPois = pois.filter((p) => targetIdSet.has(p.id))
    const primaryPoi =
      targetPois.find((p) => p.id === mapFocusRequest.primaryPoiId) ||
      pois.find((p) => p.id === mapFocusRequest.primaryPoiId) ||
      targetPois[0] ||
      null
    if (!primaryPoi) return

    lastHandledFocusSeqRef.current = mapFocusRequest.seq
    lastFitKeyRef.current = `pois_${pois.length}_${coordSystem}`

    if (targetPois.length <= 1) {
      const pos = projectCoord(primaryPoi.lat, primaryPoi.lng, coordSystem)
      const targetZoom = computeSinglePoiFocusZoom(pois, primaryPoi, coordSystem, 66)
      map.jumpTo({ center: [pos.lng, pos.lat], zoom: targetZoom })
      setZoomLevel(targetZoom)
      setSavedMapCamera({ center: pos, zoom: targetZoom }, 'pois')
    } else {
      const bounds = new maplibregl.LngLatBounds()
      targetPois.forEach((p) => {
        const pos = projectCoord(p.lat, p.lng, coordSystem)
        bounds.extend([pos.lng, pos.lat])
      })
      const ne = bounds.getNorthEast()
      const sw = bounds.getSouthWest()
      const span = Math.abs(ne.lat - sw.lat) + Math.abs(ne.lng - sw.lng)
      if (span < 0.002) {
        const pos = projectCoord(primaryPoi.lat, primaryPoi.lng, coordSystem)
        const targetZoom = computeSinglePoiFocusZoom(pois, primaryPoi, coordSystem, 66)
        map.jumpTo({ center: [pos.lng, pos.lat], zoom: targetZoom })
        setZoomLevel(targetZoom)
        setSavedMapCamera({ center: pos, zoom: targetZoom }, 'pois')
      } else {
        map.fitBounds(bounds, { padding: 80, maxZoom: 13, duration: 0 })
      }
    }
  }, [mapReady, mainView, mapScope, mapFocusRequest, pois, coordSystem, setSavedMapCamera])

  // 4. Render POI bubbles OR Flight Routes + Photo Pins
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    const clearMarkers = (): void => {
      markersRef.current.forEach((m) => m.remove())
      markersRef.current = []
    }
    clearMarkers()
    setHoveredBubble(null)

    const setGeoJson = (sourceId: string, features: GeoJSON.Feature[]): void => {
      const src = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined
      if (src) {
        src.setData({ type: 'FeatureCollection', features })
      }
    }

    if (mapScope === 'pois') {
      setGeoJson('routes-source', [])
      setGeoJson('fov-cones-source', [])
      setGeoJson('drone-cone-source', [])
      droneMarkerRef.current?.remove()
      droneMarkerRef.current = null

      const switchedBackToPois = prevScopeRef.current !== 'pois'
      prevScopeRef.current = 'pois'

      const hasPendingFocus = Boolean(mapFocusRequest && lastHandledFocusSeqRef.current !== mapFocusRequest.seq)
      const fitKey = `pois_${pois.length}_${coordSystem}`
      if (!hasPendingFocus) {
        if (switchedBackToPois && savedPoisCamera) {
          map.jumpTo({ center: [savedPoisCamera.center.lng, savedPoisCamera.center.lat], zoom: savedPoisCamera.zoom })
        } else if (pois.length > 0 && lastFitKeyRef.current !== fitKey && !savedPoisCamera) {
          const bounds = new maplibregl.LngLatBounds()
          pois.forEach((p) => {
            const pos = projectCoord(p.lat, p.lng, coordSystem)
            bounds.extend([pos.lng, pos.lat])
          })
          map.fitBounds(bounds, { padding: 70, maxZoom: 14, duration: 0 })
          lastFitKeyRef.current = fitKey
        }
      }

      const bubbles = clusterPoisForZoom(pois, zoomLevel, coordSystem, activePoiId, 66)
      bubbles.forEach((bubble) => {
        const { url, size } = buildBubbleSvgIcon(bubble)
        const isMerged = bubble.members.length > 1

        const el = document.createElement('button')
        el.type = 'button'
        el.style.width = `${size}px`
        el.style.height = `${size}px`
        el.style.backgroundImage = `url("${url}")`
        el.style.backgroundSize = 'contain'
        el.style.backgroundRepeat = 'no-repeat'
        el.style.border = 'none'
        el.style.padding = '0'
        el.style.cursor = 'pointer'
        el.style.backgroundColor = 'transparent'

        el.addEventListener('mouseenter', () => {
          const pt = map.project([bubble.lng, bubble.lat])
          setHoveredBubble({ bubble, x: pt.x, y: pt.y - size / 2 - 8 })
        })
        el.addEventListener('mouseleave', () => setHoveredBubble(null))
        el.addEventListener('click', (ev) => {
          ev.stopPropagation()
          setHoveredBubble(null)
          if (isMerged) {
            const cb = new maplibregl.LngLatBounds()
            bubble.members.forEach((m) => {
              const p = projectCoord(m.lat, m.lng, coordSystem)
              cb.extend([p.lng, p.lat])
            })
            const ne = cb.getNorthEast()
            const sw = cb.getSouthWest()
            const span = Math.abs(ne.lat - sw.lat) + Math.abs(ne.lng - sw.lng)
            if (span < 0.002) {
              map.easeTo({ center: [bubble.lng, bubble.lat], zoom: Math.min(18, map.getZoom() + 2) })
            } else {
              map.fitBounds(cb, { padding: 90 })
            }
            selectPoi(bubble.members[0].id, false)
          } else {
            selectPoi(bubble.members[0].id, false)
          }
        })
        el.addEventListener('dblclick', (ev) => {
          ev.stopPropagation()
          setHoveredBubble(null)
          if (!isMerged) {
            selectPoi(bubble.members[0].id, true)
          }
        })

        const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([bubble.lng, bubble.lat])
          .addTo(map)
        markersRef.current.push(marker)
      })

      return clearMarkers
    }

    // ROUTES & PHOTO PINS MODE
    const switchedToRoutes = prevScopeRef.current !== 'routes'
    prevScopeRef.current = 'routes'

    const routeFeatures: GeoJSON.Feature[] = []
    const coneFeatures: GeoJSON.Feature[] = []
    const bounds = new maplibregl.LngLatBounds()
    let hasBounds = false
    let loadedTrackCount = 0

    visibleBundles.forEach((bundle, idx) => {
      const isActive = activeBundle?.id === bundle.id
      const clipColor = CLIP_PALETTE[idx % CLIP_PALETTE.length]
      const track: TelemetryPoint[] | undefined = tracks[bundle.id]

      if ((bundle.kind === 'video' || bundle.kind === 'hyperlapse') && track && track.length > 1) {
        loadedTrackCount++
        const projected = track.map((pt) => ({
          pt,
          pos: projectCoord(pt.lat, pt.lng, coordSystem)
        }))
        projected.forEach((p) => {
          bounds.extend([p.pos.lng, p.pos.lat])
          hasBounds = true
        })

        if (colorByAlt) {
          const alts = track.map((p) => p.relAlt)
          const minA = Math.min(...alts)
          const maxA = Math.max(minA + 1, Math.max(...alts))
          const step = Math.max(1, Math.floor(projected.length / 22))
          for (let i = 0; i < projected.length - 1; i += step) {
            const slice = projected.slice(i, Math.min(projected.length, i + step + 1))
            const norm = (slice[0].pt.relAlt - minA) / (maxA - minA)
            const hue = Math.round(40 + norm * 175)
            routeFeatures.push({
              type: 'Feature',
              properties: {
                bundleId: bundle.id,
                color: `hsl(${hue}, 90%, 56%)`,
                opacity: isActive ? 0.98 : 0.55,
                width: isActive ? 4.5 : 2.5
              },
              geometry: {
                type: 'LineString',
                coordinates: slice.map((s) => [s.pos.lng, s.pos.lat])
              }
            })
          }
        } else {
          routeFeatures.push({
            type: 'Feature',
            properties: {
              bundleId: bundle.id,
              color: clipColor,
              opacity: isActive ? 0.98 : 0.55,
              width: isActive ? 4.5 : 2.6
            },
            geometry: {
              type: 'LineString',
              coordinates: projected.map((p) => [p.pos.lng, p.pos.lat])
            }
          })
        }

        const startEl = document.createElement('button')
        startEl.type = 'button'
        startEl.title = `${bundle.baseName} (${bundle.focalLength ? `${bundle.focalLength}mm` : 'Video'})`
        const d = isActive ? 12 : 9
        startEl.style.width = `${d}px`
        startEl.style.height = `${d}px`
        startEl.style.borderRadius = '9999px'
        startEl.style.backgroundColor = '#ffffff'
        startEl.style.border = `2.5px solid ${clipColor}`
        startEl.style.cursor = 'pointer'
        startEl.addEventListener('click', () => selectMapBundle(bundle.id))

        markersRef.current.push(
          new maplibregl.Marker({ element: startEl, anchor: 'center' })
            .setLngLat([projected[0].pos.lng, projected[0].pos.lat])
            .addTo(map)
        )
      } else if (typeof bundle.lat === 'number' && typeof bundle.lng === 'number') {
        const pos = projectCoord(bundle.lat, bundle.lng, coordSystem)
        bounds.extend([pos.lng, pos.lat])
        hasBounds = true

        const photoYaw = typeof bundle.flightYaw === 'number' ? bundle.flightYaw : bundle.gimbalYaw
        if (typeof photoYaw === 'number') {
          const polyPts = buildFovPolygon(pos.lat, pos.lng, ((photoYaw % 360) + 360) % 360, bundle.focalLength)
          coneFeatures.push({
            type: 'Feature',
            properties: {
              bundleId: bundle.id,
              fillOpacity: isActive ? 0.34 : 0.16,
              strokeOpacity: isActive ? 0.75 : 0.35
            },
            geometry: {
              type: 'Polygon',
              coordinates: [polyPts.map((pt) => [pt.lng, pt.lat])]
            }
          })
        }

        const photoEl = document.createElement('button')
        photoEl.type = 'button'
        photoEl.title = `${bundle.baseName} (Photo${bundle.gimbalYaw != null ? `, Yaw ${bundle.gimbalYaw}°` : ''})`
        const d = isActive ? 16 : 12
        photoEl.style.width = `${d}px`
        photoEl.style.height = `${d}px`
        photoEl.style.borderRadius = '9999px'
        photoEl.style.backgroundColor = '#f59e0b'
        photoEl.style.border = '2px solid #ffffff'
        photoEl.style.cursor = 'pointer'
        photoEl.addEventListener('click', () => selectMapBundle(bundle.id))

        markersRef.current.push(
          new maplibregl.Marker({ element: photoEl, anchor: 'center' })
            .setLngLat([pos.lng, pos.lat])
            .addTo(map)
        )
      }
    })

    setGeoJson('routes-source', routeFeatures)
    setGeoJson('fov-cones-source', coneFeatures)

    const fitKey = `routes_${activePoiId}_${visibleBundles.length}_${loadedTrackCount}_${coordSystem}`
    if (hasBounds && (switchedToRoutes || lastFitKeyRef.current !== fitKey)) {
      lastFitKeyRef.current = fitKey
      const ne = bounds.getNorthEast()
      const sw = bounds.getSouthWest()
      const span = Math.abs(ne.lat - sw.lat) + Math.abs(ne.lng - sw.lng)
      if (span < 0.0004) {
        const c = bounds.getCenter()
        map.jumpTo({ center: [c.lng, c.lat], zoom: 16 })
      } else {
        map.fitBounds(bounds, { padding: 70, maxZoom: 17, duration: 0 })
      }
    }

    return clearMarkers
  }, [
    mapReady,
    mapScope,
    zoomLevel,
    pois,
    visibleBundles,
    tracks,
    activePoiId,
    activeBundle?.id,
    colorByAlt,
    coordSystem,
    mapFocusRequest,
    savedPoisCamera,
    selectPoi,
    selectMapBundle
  ])

  // 5. Real-time drone marker, camera FOV cone, and optional 3D camera sync
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || isFullscreenOpen) return

    const clearDrone = (): void => {
      droneMarkerRef.current?.remove()
      droneMarkerRef.current = null
      const src = map.getSource('drone-cone-source') as maplibregl.GeoJSONSource | undefined
      src?.setData({ type: 'FeatureCollection', features: [] })
    }

    if (
      mapScope !== 'routes' ||
      !activeBundle ||
      (activeBundle.kind !== 'video' && activeBundle.kind !== 'hyperlapse')
    ) {
      clearDrone()
      return
    }

    const track = tracks[activeBundle.id]
    if (!track || track.length === 0) {
      clearDrone()
      return
    }

    const syncAtTime = (tSec: number): void => {
      const sampled = sampleTrackAtTime(track, tSec)
      if (!sampled) return
      const pos = projectCoord(sampled.pt.lat, sampled.pt.lng, coordSystem)
      const camYaw = sampled.cameraYawDeg

      if (!droneMarkerRef.current) {
        const el = document.createElement('div')
        el.style.width = '22px'
        el.style.height = '22px'
        el.style.display = 'flex'
        el.style.alignItems = 'center'
        el.style.justifyContent = 'center'
        el.style.pointerEvents = 'none'
        el.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 2 L20 20 L12 16 L4 20 Z" fill="#38bdf8" stroke="#ffffff" stroke-width="2"/></svg>`
        droneMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center', rotationAlignment: 'map' })
          .setLngLat([pos.lng, pos.lat])
          .addTo(map)
      } else {
        droneMarkerRef.current.setLngLat([pos.lng, pos.lat])
      }

      if (typeof camYaw === 'number') {
        const normalizedYaw = ((camYaw % 360) + 360) % 360
        droneMarkerRef.current.setRotation(normalizedYaw)
        const conePts = buildFovPolygon(pos.lat, pos.lng, normalizedYaw, activeBundle.focalLength)
        const src = map.getSource('drone-cone-source') as maplibregl.GeoJSONSource | undefined
        src?.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Polygon',
                coordinates: [conePts.map((p) => [p.lng, p.lat])]
              }
            }
          ]
        })
      }

      if (is3D && cameraSyncMode !== 'free' && typeof camYaw === 'number') {
        const heading = ((camYaw % 360) + 360) % 360
        const gimbalPitch = sampled.pt.gimbalPitch ?? -30
        const pitch =
          cameraSyncMode === 'pov'
            ? Math.max(10, Math.min(82, 90 + gimbalPitch))
            : Math.max(25, Math.min(72, 82 + gimbalPitch))
        map.jumpTo({
          center: [pos.lng, pos.lat],
          bearing: heading,
          pitch,
          zoom: cameraSyncMode === 'pov' ? 16.2 : 15.2
        })
      }
    }

    const readCurrentSec = (): number =>
      isPlaybackActive(activeBundle.id)
        ? getSmoothPlaybackTime(activeBundle.id, currentTimeSec)
        : currentTimeSec

    syncAtTime(readCurrentSec())
    const unsub = subscribePlaybackClock(() => syncAtTime(readCurrentSec()))
    return () => {
      unsub()
    }
  }, [mapReady, mapScope, activeBundle, tracks, currentTimeSec, coordSystem, isFullscreenOpen, is3D, cameraSyncMode])

  return (
    <div className="w-full h-full relative">
      <div ref={containerRef} className="w-full h-full" />
      {hoveredBubble && <BubbleHoverCard info={hoveredBubble} />}
    </div>
  )
}
