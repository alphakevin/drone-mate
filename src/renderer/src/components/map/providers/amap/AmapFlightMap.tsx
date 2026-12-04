import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, KeyRound, Settings } from 'lucide-react'
import { useAppStore } from '../../../../store/useAppStore'
import { t } from '../../../../i18n'
import { CLIP_PALETTE, projectCoord, sampleTrackAtTime } from '../../../../utils/format'
import { getSmoothPlaybackTime, isPlaybackActive, subscribePlaybackClock } from '../../../../utils/playbackClock'
import { BubbleHoverCard } from '../../shared/BubbleHoverCard'
import {
  buildBubbleSvgIcon,
  buildFovPolygon,
  clusterPoisForZoom,
  computeSinglePoiFocusZoom,
  destPoint
} from '../../shared/mapUtils'
import {
  loadAmapJsApi,
  type AMapLayer,
  type AMapMapInstance,
  type AMapMarker,
  type AMapNamespace,
  type AMapOverlay,
  type AMapPolygon
} from './amapLoader'
import type { FlightMapProps, HoveredBubbleInfo } from '../../types'
import type { MapLayerType, TelemetryPoint } from '@shared/types'

function isFiniteCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -85 &&
    lat <= 85 &&
    lng >= -180 &&
    lng <= 180
  )
}

function clampZoom(z: unknown, fallback = 5): number {
  if (typeof z !== 'number' || !Number.isFinite(z)) return fallback
  return Math.max(3, Math.min(19, z))
}

/**
 * AMap uses GCJ-02 uniformly across roadmap, satellite, and hybrid layers in mainland China.
 */
function amapCoord(lat: number, lng: number): { lat: number; lng: number } {
  if (!isFiniteCoord(lat, lng)) {
    return { lat: 36.1446, lng: 110.4446 }
  }
  const p = projectCoord(lat, lng, 'gcj02')
  if (!isFiniteCoord(p.lat, p.lng)) {
    return { lat, lng }
  }
  return p
}

/**
 * Solves AMap 3D camera ({ center, zoom, pitch, rotation }) so that:
 * - In `pov` mode, the camera eye sits at the drone's exact (lat, lng, relAlt) looking forward
 *   along (gimbalYaw, gimbalPitch) by placing the ground look-at `center` ahead of the drone.
 * - In `chase` mode, the camera follows behind and above the drone looking at `pos`.
 */
function solveAmapCamera3D(params: {
  lat: number
  lng: number
  relAlt: number
  gimbalYaw: number
  gimbalPitch: number
  focalLength: number
  mode: 'pov' | 'chase'
  viewportHeightPx: number
}): {
  center: [number, number]
  zoom: number
  pitch: number
  rotation: number
} {
  const heading = ((params.gimbalYaw % 360) + 360) % 360
  // DJI pitch: 0° = horizon, -90° = nadir straight down
  // AMap pitch: 0° = straight down, 83° = near horizon (clamp to 72° so the horizon sits nicely in the upper third)
  const rawPitch = Math.max(5, Math.min(72, 90 + params.gimbalPitch))
  const cosLat = Math.max(0.2, Math.cos((params.lat * Math.PI) / 180))
  const viewH = Math.max(300, params.viewportHeightPx || 700)

  const zoomForRange = (rangeMeters: number): number => {
    const safeRange = Math.max(25, rangeMeters)
    // Approximate ground-plane camera distance -> Web Mercator zoom (~48° vertical FOV)
    const z = Math.log2((156543.03392 * cosLat * viewH) / (0.9 * safeRange))
    return clampZoom(z, 16)
  }

  if (params.mode === 'chase') {
    const chasePitch = Math.max(25, Math.min(72, rawPitch - 8))
    const relHeight = Math.max(20, params.relAlt || 50)
    const chaseRange = Math.max(180, relHeight * 2.2)
    return {
      center: [params.lng, params.lat],
      zoom: clampZoom(zoomForRange(chaseRange), 15.5),
      pitch: chasePitch,
      rotation: -heading
    }
  }

  // 1st-Person POV: project look-at target forward along the optical ray onto the ground plane
  const pitchRad = (rawPitch * Math.PI) / 180
  const cosP = Math.cos(pitchRad)
  const sinP = Math.sin(pitchRad)
  const relHeight = Math.max(15, params.relAlt || 50)
  // Ray length from drone down to ground plane (clamped for shallow near-horizon angles)
  const baseRay = cosP > 0.14 ? Math.min(1100, Math.max(60, relHeight / cosP)) : 850
  const horizDist = baseRay * sinP
  const lookAt = destPoint(params.lat, params.lng, heading, horizDist)

  // Scale camera range for telephoto lenses (e.g. 70mm / 168mm zoom closer along the same ray)
  const teleFactor = 28 / Math.max(20, params.focalLength || 28)
  const effectiveRange = Math.max(30, baseRay * teleFactor)

  return {
    center: [lookAt.lng, lookAt.lat],
    zoom: zoomForRange(effectiveRange),
    pitch: rawPitch,
    rotation: -heading
  }
}

function buildDroneArrowHtml(): string {
  return `<div style="width:22px;height:22px;display:flex;align-items:center;justify-content:center;pointer-events:none;"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 2 L20 20 L12 16 L4 20 Z" fill="#38bdf8" stroke="#ffffff" stroke-width="2"/></svg></div>`
}

function buildDroneDotHtml(): string {
  return `<div style="width:16px;height:16px;border-radius:9999px;background:#ffffff;border:3px solid #0284c7;box-shadow:0 1px 4px rgba(0,0,0,0.5);pointer-events:none;"></div>`
}

function buildRouteStartDotHtml(color: string, isActive: boolean): string {
  const size = isActive ? 13 : 10
  return `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:#ffffff;border:2.5px solid ${color};box-shadow:0 1px 3px rgba(0,0,0,0.45);cursor:pointer;"></div>`
}

function buildPhotoPinHtml(isActive: boolean): string {
  const size = isActive ? 16 : 12
  return `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:#f59e0b;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.5);cursor:pointer;"></div>`
}

function buildBoundsFromPoints(AMap: AMapNamespace, points: Array<{ lat: number; lng: number }>): {
  bounds: ReturnType<AMapNamespace['Bounds']['prototype']['extend']>
  center: { lat: number; lng: number }
  span: number
} | null {
  const valid = points.filter((p) => isFiniteCoord(p.lat, p.lng))
  if (valid.length === 0) return null
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity
  for (const p of valid) {
    if (p.lat < minLat) minLat = p.lat
    if (p.lat > maxLat) maxLat = p.lat
    if (p.lng < minLng) minLng = p.lng
    if (p.lng > maxLng) maxLng = p.lng
  }
  const bounds = new AMap.Bounds([minLng, minLat], [maxLng, maxLat])
  const center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 }
  const span = Math.abs(maxLat - minLat) + Math.abs(maxLng - minLng)
  return { bounds, center, span }
}

export const AmapFlightMap: React.FC<FlightMapProps> = ({ visibleBundles, activeBundle }) => {
  const {
    amapKey,
    amapSecurityCode,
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
    setCurrentTimeSec,
    setSettingsOpen
  } = useAppStore()

  const lang = settings?.language || 'en'
  const is3D = mapDimension === '3d'
  const isFullscreenOpen = Boolean(fullscreenBundleId)
  const hasCredentials = Boolean(amapKey.trim() && amapSecurityCode.trim())

  const containerRef = useRef<HTMLDivElement | null>(null)
  const amapNsRef = useRef<AMapNamespace | null>(null)
  const mapRef = useRef<AMapMapInstance | null>(null)
  const layersRef = useRef<{
    defaultLayer: AMapLayer
    satelliteLayer: AMapLayer
    roadNetLayer: AMapLayer
  } | null>(null)

  const staticOverlaysRef = useRef<AMapOverlay[]>([])
  const droneMarkerRef = useRef<AMapMarker | null>(null)
  const droneConeRef = useRef<AMapPolygon | null>(null)
  const droneHasYawRef = useRef<boolean | null>(null)

  const lastFitKeyRef = useRef<string>('')
  const lastHandledFocusSeqRef = useRef<number>(0)
  const prevScopeRef = useRef<'pois' | 'routes'>(mapScope)

  const [mapReady, setMapReady] = useState(false)
  const [hasContainerSize, setHasContainerSize] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [zoomLevel, setZoomLevel] = useState<number>(() => clampZoom(savedMapCamera?.zoom, 5))
  const [hoveredBubble, setHoveredBubble] = useState<HoveredBubbleInfo | null>(null)

  useEffect(() => {
    setLoadError(false)
  }, [amapKey, amapSecurityCode])

  // Wait until the map container has non-zero dimensions before instantiating AMap.
  // Initializing AMap inside a hidden (0x0) container causes `Invalid Object: Pixel(NaN, NaN)`.
  useEffect(() => {
    const el = containerRef.current
    if (!el || !hasCredentials) return
    const checkSize = (): void => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setHasContainerSize(true)
        if (mapRef.current) {
          mapRef.current.resize()
        }
      }
    }
    checkSize()
    const ro = new ResizeObserver(checkSize)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasCredentials, mainView])

  const safeFitBounds = (
    map: AMapMapInstance,
    AMap: AMapNamespace,
    points: Array<{ lat: number; lng: number }>,
    opts: { pad: number; fallbackZoom: number; maxZoom?: number; immediately?: boolean }
  ): void => {
    const built = buildBoundsFromPoints(AMap, points)
    if (!built) return
    const el = containerRef.current
    const w = el?.clientWidth ?? 0
    const h = el?.clientHeight ?? 0
    const immediately = opts.immediately ?? true

    // Never call AMap.setBounds on a 0x0 container or a degenerate (zero-span) bounding box,
    // as AMap computes zoom = NaN and throws `Invalid Object: Pixel(NaN, NaN)` on overlays.
    if (w < 40 || h < 40 || built.span < 0.0005) {
      map.setZoomAndCenter(clampZoom(opts.fallbackZoom, 12), [built.center.lng, built.center.lat], immediately)
      return
    }

    const safePadX = Math.max(8, Math.min(opts.pad, Math.floor(w / 4)))
    const safePadY = Math.max(8, Math.min(opts.pad, Math.floor(h / 4)))
    map.setBounds(built.bounds, immediately, [safePadY, safePadX, safePadY, safePadX])

    const z = map.getZoom()
    if (typeof z !== 'number' || !Number.isFinite(z)) {
      map.setZoomAndCenter(clampZoom(opts.fallbackZoom, 12), [built.center.lng, built.center.lat], true)
    } else if (opts.maxZoom && z > opts.maxZoom) {
      map.setZoom(opts.maxZoom, immediately)
    }
  }

  const initialCamera = useMemo(() => {
    if (mapFocusRequest) {
      const target = pois.find((p) => p.id === mapFocusRequest.primaryPoiId)
      if (target && isFiniteCoord(target.lat, target.lng)) {
        const pos = amapCoord(target.lat, target.lng)
        const zoom =
          mapFocusRequest.poiIds.length <= 1
            ? computeSinglePoiFocusZoom(pois, target, 'gcj02', 66)
            : clampZoom(savedMapCamera?.zoom, 6)
        return { center: pos, zoom: clampZoom(zoom, 6) }
      }
    }
    if (savedMapCamera && isFiniteCoord(savedMapCamera.center.lat, savedMapCamera.center.lng)) {
      return { center: savedMapCamera.center, zoom: clampZoom(savedMapCamera.zoom, 5) }
    }
    const validPoi = pois.find((p) => isFiniteCoord(p.lat, p.lng))
    if (validPoi) return { center: amapCoord(validPoi.lat, validPoi.lng), zoom: 5 }
    return { center: { lat: 36.1446, lng: 110.4446 }, zoom: 5 }
  }, [pois, savedMapCamera, mapFocusRequest])

  const applyMapLayer = (layer: MapLayerType): void => {
    const layers = layersRef.current
    if (!layers) return
    if (layer === 'roadmap') {
      layers.defaultLayer.show()
      layers.satelliteLayer.hide()
      layers.roadNetLayer.hide()
    } else if (layer === 'hybrid') {
      layers.defaultLayer.hide()
      layers.satelliteLayer.show()
      layers.roadNetLayer.show()
    } else {
      // 'satellite' (and fallback if 'terrain' was active from another provider)
      layers.defaultLayer.hide()
      layers.satelliteLayer.show()
      layers.roadNetLayer.hide()
    }
  }

  // 1. Load AMap JS API v2 and initialize map instance once container is visible
  useEffect(() => {
    if (!hasCredentials || !hasContainerSize || !containerRef.current) return
    let cancelled = false
    let ro: ResizeObserver | null = null

    const init = async (): Promise<void> => {
      try {
        const AMap = await loadAmapJsApi(amapKey, amapSecurityCode)
        if (cancelled || !containerRef.current) return

        const defaultLayer = AMap.createDefaultLayer()
        const satelliteLayer = new AMap.TileLayer.Satellite()
        const roadNetLayer = new AMap.TileLayer.RoadNet()
        layersRef.current = { defaultLayer, satelliteLayer, roadNetLayer }

        const map = new AMap.Map(containerRef.current, {
          viewMode: '3D',
          zoom: clampZoom(initialCamera.zoom, 5),
          center: [initialCamera.center.lng, initialCamera.center.lat],
          pitch: is3D ? 55 : 0,
          rotation: 0,
          pitchEnable: true,
          rotateEnable: true,
          skyColor: '#6fa0dc',
          layers: [defaultLayer, satelliteLayer, roadNetLayer],
          showBuildingBlock: true
        })

        applyMapLayer(useAppStore.getState().mapLayer)

        if (AMap.ControlBar) {
          map.addControl(
            new AMap.ControlBar({
              position: { right: '10px', bottom: '36px' }
            })
          )
        }
        if (AMap.Scale) {
          map.addControl(new AMap.Scale())
        }

        map.on('zoomend', () => {
          const z = map.getZoom()
          if (typeof z === 'number' && Number.isFinite(z)) setZoomLevel(clampZoom(z))
          setHoveredBubble(null)
        })

        map.on('dragstart', () => {
          setHoveredBubble(null)
        })

        map.on('moveend', () => {
          const st = useAppStore.getState()
          if (st.mainView !== 'map') return
          const c = map.getCenter()
          const z = map.getZoom()
          if (c && isFiniteCoord(c.getLat(), c.getLng()) && typeof z === 'number' && Number.isFinite(z)) {
            setSavedMapCamera({ center: { lat: c.getLat(), lng: c.getLng() }, zoom: clampZoom(z) }, st.mapScope)
          }
        })

        ro = new ResizeObserver(() => {
          if (containerRef.current && containerRef.current.clientWidth > 0 && containerRef.current.clientHeight > 0) {
            map.resize()
          }
        })
        ro.observe(containerRef.current)

        amapNsRef.current = AMap
        mapRef.current = map
        setLoadError(false)

        let markedReady = false
        const markReady = (): void => {
          if (cancelled || markedReady) return
          markedReady = true
          const z = map.getZoom()
          if (typeof z === 'number' && Number.isFinite(z)) {
            setZoomLevel(clampZoom(z))
          }
          setMapReady(true)
        }
        map.on('complete', markReady)
        window.setTimeout(markReady, 400)
      } catch (err) {
        console.warn('[AmapFlightMap] Failed to initialize AMap:', err)
        if (!cancelled) {
          setLoadError(true)
          setMapReady(false)
        }
      }
    }

    void init()

    return () => {
      cancelled = true
      ro?.disconnect()
      staticOverlaysRef.current.forEach((o) => o.setMap(null))
      staticOverlaysRef.current = []
      droneMarkerRef.current?.setMap(null)
      droneMarkerRef.current = null
      droneConeRef.current?.setMap(null)
      droneConeRef.current = null
      droneHasYawRef.current = null
      mapRef.current?.destroy()
      mapRef.current = null
      layersRef.current = null
      setMapReady(false)
    }
  }, [amapKey, amapSecurityCode, hasCredentials, hasContainerSize])

  // 2. Sync layer & 2D/3D pitch when toggled
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    applyMapLayer(mapLayer)
  }, [mapLayer, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    if (is3D) {
      if (map.getPitch() < 20) {
        map.setPitch(55, false)
      }
    } else {
      map.setPitch(0, false)
      map.setRotation(0, false)
    }
  }, [is3D, mapReady])

  // 3. Handle external POI focus requests (from Browse / Virtual Tags)
  useEffect(() => {
    const map = mapRef.current
    const AMap = amapNsRef.current
    if (!map || !AMap || !mapReady || mainView !== 'map' || mapScope !== 'pois' || !mapFocusRequest) {
      return
    }
    if (lastHandledFocusSeqRef.current === mapFocusRequest.seq) return

    const targetIdSet = new Set(mapFocusRequest.poiIds)
    const targetPois = pois.filter((p) => targetIdSet.has(p.id))
    const primaryPoi =
      targetPois.find((p) => p.id === mapFocusRequest.primaryPoiId) ||
      pois.find((p) => p.id === mapFocusRequest.primaryPoiId) ||
      targetPois[0] ||
      null

    if (!primaryPoi) return

    let cancelled = false
    const rafId = requestAnimationFrame(() => {
      if (cancelled) return
      lastHandledFocusSeqRef.current = mapFocusRequest.seq
      lastFitKeyRef.current = `pois_${pois.length}_gcj02`
      map.resize()

      if (targetPois.length <= 1) {
        const pos = amapCoord(primaryPoi.lat, primaryPoi.lng)
        const targetZoom = clampZoom(computeSinglePoiFocusZoom(pois, primaryPoi, 'gcj02', 66), 12)
        map.setZoomAndCenter(targetZoom, [pos.lng, pos.lat], true)
        setZoomLevel(targetZoom)
        setSavedMapCamera({ center: pos, zoom: targetZoom }, 'pois')
      } else {
        const pts = targetPois.filter((p) => isFiniteCoord(p.lat, p.lng)).map((p) => amapCoord(p.lat, p.lng))
        const targetZoom = clampZoom(computeSinglePoiFocusZoom(pois, primaryPoi, 'gcj02', 66), 12)
        safeFitBounds(map, AMap, pts, { pad: 80, fallbackZoom: targetZoom, maxZoom: 13, immediately: true })
        const z = map.getZoom()
        if (typeof z === 'number' && Number.isFinite(z)) {
          setZoomLevel(clampZoom(z))
        }
      }
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [mapReady, mainView, mapScope, mapFocusRequest, pois])

  // 4. Render POI bubbles OR Flight Routes & Photo Pins
  useEffect(() => {
    const map = mapRef.current
    const AMap = amapNsRef.current
    if (!map || !AMap || !mapReady) return

    const clearStatic = (): void => {
      staticOverlaysRef.current.forEach((o) => o.setMap(null))
      staticOverlaysRef.current = []
    }
    clearStatic()
    setHoveredBubble(null)

    if (mapScope === 'pois') {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)

      const switchedBackToPois = prevScopeRef.current !== 'pois'
      prevScopeRef.current = 'pois'

      const hasPendingFocus = Boolean(mapFocusRequest && lastHandledFocusSeqRef.current !== mapFocusRequest.seq)
      const fitKey = `pois_${pois.length}_gcj02`
      if (!hasPendingFocus) {
        if (
          switchedBackToPois &&
          savedPoisCamera &&
          isFiniteCoord(savedPoisCamera.center.lat, savedPoisCamera.center.lng)
        ) {
          map.setZoomAndCenter(
            clampZoom(savedPoisCamera.zoom, 5),
            [savedPoisCamera.center.lng, savedPoisCamera.center.lat],
            true
          )
        } else if (pois.length > 0 && lastFitKeyRef.current !== fitKey && !savedPoisCamera) {
          const validPts = pois.filter((p) => isFiniteCoord(p.lat, p.lng)).map((p) => amapCoord(p.lat, p.lng))
          safeFitBounds(map, AMap, validPts, { pad: 70, fallbackZoom: 11, maxZoom: 14, immediately: true })
          lastFitKeyRef.current = fitKey
        }
      }

      const validPois = pois.filter((p) => isFiniteCoord(p.lat, p.lng))
      const bubbles = clusterPoisForZoom(validPois, clampZoom(zoomLevel, 5), 'gcj02', activePoiId, 66)
      bubbles.forEach((bubble) => {
        if (!isFiniteCoord(bubble.lat, bubble.lng)) return
        const { url, size } = buildBubbleSvgIcon(bubble)
        const isMerged = bubble.members.length > 1

        const img = document.createElement('img')
        img.src = url
        img.width = size
        img.height = size
        img.draggable = false
        img.style.display = 'block'
        img.style.cursor = 'pointer'
        img.style.userSelect = 'none'

        const marker = new AMap.Marker({
          map,
          position: [bubble.lng, bubble.lat],
          content: img,
          anchor: 'center',
          zIndex: bubble.hasActivePoi ? 300 : isMerged ? 200 + bubble.members.length : 100
        })

        marker.on('mouseover', () => {
          try {
            const px = map.lngLatToContainer([bubble.lng, bubble.lat])
            if (px && Number.isFinite(px.getX()) && Number.isFinite(px.getY())) {
              setHoveredBubble({ bubble, x: px.getX(), y: px.getY() - size / 2 - 8 })
            }
          } catch {
            // Ignore transient projection error during map transitions
          }
        })

        marker.on('mouseout', () => {
          setHoveredBubble(null)
        })

        marker.on('click', () => {
          setHoveredBubble(null)
          if (isMerged) {
            const memberPts = bubble.members
              .filter((m) => isFiniteCoord(m.lat, m.lng))
              .map((m) => amapCoord(m.lat, m.lng))
            const curZ = clampZoom(map.getZoom(), zoomLevel)
            safeFitBounds(map, AMap, memberPts, {
              pad: 90,
              fallbackZoom: Math.min(18, curZ + 2),
              maxZoom: 18,
              immediately: false
            })
            selectPoi(bubble.members[0].id, false)
          } else {
            selectPoi(bubble.members[0].id, false)
          }
        })

        marker.on('dblclick', () => {
          setHoveredBubble(null)
          if (!isMerged) {
            selectPoi(bubble.members[0].id, true)
          }
        })

        staticOverlaysRef.current.push(marker)
      })

      return clearStatic
    }

    // FLIGHT ROUTES & DIRECTIONAL PHOTO PINS MODE
    const switchedToRoutes = prevScopeRef.current !== 'routes'
    prevScopeRef.current = 'routes'
    const allBoundPoints: Array<{ lat: number; lng: number }> = []
    let loadedTrackCount = 0

    visibleBundles.forEach((bundle, idx) => {
      const isActive = activeBundle?.id === bundle.id
      const clipColor = CLIP_PALETTE[idx % CLIP_PALETTE.length]
      const track: TelemetryPoint[] | undefined = tracks[bundle.id]

      if ((bundle.kind === 'video' || bundle.kind === 'hyperlapse') && track && track.length > 1) {
        const validTrack = track.filter((pt) => isFiniteCoord(pt.lat, pt.lng))
        if (validTrack.length < 2) return
        loadedTrackCount++
        const projected = validTrack.map((pt) => ({
          pt,
          pos: amapCoord(pt.lat, pt.lng)
        }))
        projected.forEach((p) => allBoundPoints.push(p.pos))

        if (colorByAlt) {
          const alts = validTrack.map((p) => p.relAlt)
          const minA = Math.min(...alts)
          const maxA = Math.max(minA + 1, Math.max(...alts))
          const step = Math.max(1, Math.floor(projected.length / 22))
          for (let i = 0; i < projected.length - 1; i += step) {
            const slice = projected.slice(i, Math.min(projected.length, i + step + 1))
            const norm = (slice[0].pt.relAlt - minA) / (maxA - minA)
            const hue = Math.round(40 + norm * 175)
            const seg = new AMap.Polyline({
              map,
              path: slice.map((s) => [s.pos.lng, s.pos.lat]),
              strokeColor: `hsl(${hue}, 90%, 56%)`,
              strokeOpacity: isActive ? 0.98 : 0.55,
              strokeWeight: isActive ? 4.5 : 2.5,
              lineJoin: 'round',
              lineCap: 'round',
              zIndex: isActive ? 120 : 60,
              cursor: 'pointer'
            })
            seg.on('click', () => {
              selectMapBundle(bundle.id)
              setCurrentTimeSec(slice[0].pt.t)
            })
            staticOverlaysRef.current.push(seg)
          }
        } else {
          const line = new AMap.Polyline({
            map,
            path: projected.map((p) => [p.pos.lng, p.pos.lat]),
            strokeColor: clipColor,
            strokeOpacity: isActive ? 0.98 : 0.55,
            strokeWeight: isActive ? 4.5 : 2.6,
            lineJoin: 'round',
            lineCap: 'round',
            zIndex: isActive ? 120 : 60,
            cursor: 'pointer'
          })
          line.on('click', (e) => {
            selectMapBundle(bundle.id)
            if (e.lnglat) {
              const cLat = e.lnglat.getLat()
              const cLng = e.lnglat.getLng()
              let bestT = projected[0].pt.t
              let bestD = Infinity
              for (const item of projected) {
                const d = (item.pos.lat - cLat) ** 2 + (item.pos.lng - cLng) ** 2
                if (d < bestD) {
                  bestD = d
                  bestT = item.pt.t
                }
              }
              setCurrentTimeSec(bestT)
            }
          })
          staticOverlaysRef.current.push(line)
        }

        const startMarker = new AMap.Marker({
          map,
          position: [projected[0].pos.lng, projected[0].pos.lat],
          title: `${bundle.baseName} (${bundle.focalLength ? bundle.focalLength + 'mm' : 'Video'})`,
          content: buildRouteStartDotHtml(clipColor, isActive),
          anchor: 'center',
          zIndex: isActive ? 140 : 80
        })
        startMarker.on('click', () => selectMapBundle(bundle.id))
        staticOverlaysRef.current.push(startMarker)
      } else if (isFiniteCoord(bundle.lat, bundle.lng)) {
        const pos = amapCoord(bundle.lat!, bundle.lng!)
        allBoundPoints.push(pos)

        const photoYaw = typeof bundle.flightYaw === 'number' ? bundle.flightYaw : bundle.gimbalYaw
        if (typeof photoYaw === 'number') {
          const conePts = buildFovPolygon(pos.lat, pos.lng, ((photoYaw % 360) + 360) % 360, bundle.focalLength)
          const cone = new AMap.Polygon({
            map,
            path: conePts.map((p) => [p.lng, p.lat]),
            fillColor: '#facc15',
            fillOpacity: isActive ? 0.34 : 0.16,
            strokeColor: '#facc15',
            strokeOpacity: isActive ? 0.75 : 0.35,
            strokeWeight: 1,
            zIndex: isActive ? 110 : 50,
            cursor: 'pointer'
          })
          cone.on('click', () => selectMapBundle(bundle.id))
          staticOverlaysRef.current.push(cone)
        }

        const photoPin = new AMap.Marker({
          map,
          position: [pos.lng, pos.lat],
          title: `${bundle.baseName} (Photo${bundle.gimbalYaw != null ? `, Yaw ${bundle.gimbalYaw}°` : ''})`,
          content: buildPhotoPinHtml(isActive),
          anchor: 'center',
          zIndex: isActive ? 150 : 90
        })
        photoPin.on('click', () => selectMapBundle(bundle.id))
        staticOverlaysRef.current.push(photoPin)
      }
    })

    const fitKey = `routes_${activePoiId}_${visibleBundles.length}_${loadedTrackCount}_gcj02`
    if (allBoundPoints.length > 0 && (switchedToRoutes || lastFitKeyRef.current !== fitKey)) {
      lastFitKeyRef.current = fitKey
      map.resize()
      safeFitBounds(map, AMap, allBoundPoints, { pad: 70, fallbackZoom: 16, maxZoom: 17, immediately: true })
    }

    return clearStatic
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
    mapFocusRequest,
    savedPoisCamera,
    selectPoi,
    selectMapBundle,
    setCurrentTimeSec
  ])

  // 5. Real-time 60fps drone marker, camera FOV cone & optional 3D camera sync
  useEffect(() => {
    const map = mapRef.current
    const AMap = amapNsRef.current
    if (!map || !AMap || !mapReady || isFullscreenOpen) return

    const clearDrone = (): void => {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)
    }

    if (mapScope !== 'routes' || !activeBundle) {
      clearDrone()
      return
    }

    const isVid = activeBundle.kind === 'video' || activeBundle.kind === 'hyperlapse'
    const track = isVid ? tracks[activeBundle.id] : undefined
    if (isVid && (!track || track.length === 0)) {
      clearDrone()
      return
    }

    const syncAtTime = (tSec: number): void => {
      const sampled = isVid && track ? sampleTrackAtTime(track, tSec) : null
      const rawLat = sampled?.pt.lat ?? activeBundle.lat
      const rawLng = sampled?.pt.lng ?? activeBundle.lng
      if (!isFiniteCoord(rawLat, rawLng)) return

      const pos = amapCoord(rawLat!, rawLng!)
      const camYaw = isVid
        ? sampled?.cameraYawDeg
        : typeof activeBundle.flightYaw === 'number'
          ? activeBundle.flightYaw
          : activeBundle.gimbalYaw
      const camPitch = isVid ? sampled?.cameraPitchDeg ?? -15 : activeBundle.gimbalPitch ?? -15
      const relAlt = sampled?.pt.relAlt ?? activeBundle.relAlt ?? 50
      const focal = sampled?.pt.focalLen ?? activeBundle.focalLength ?? 28
      const hasYaw = typeof camYaw === 'number' && Number.isFinite(camYaw)
      const is3DPov = is3D && cameraSyncMode === 'pov'

      // In 3D 1st-person POV mode we look FROM the drone position, so hide the drone marker & 2D cone.
      if (!isVid || is3DPov) {
        clearDrone()
      } else {
        if (!droneMarkerRef.current) {
          droneMarkerRef.current = new AMap.Marker({
            map,
            position: [pos.lng, pos.lat],
            content: hasYaw ? buildDroneArrowHtml() : buildDroneDotHtml(),
            anchor: 'center',
            zIndex: 500
          })
          droneHasYawRef.current = hasYaw
        } else {
          droneMarkerRef.current.setMap(map)
          droneMarkerRef.current.setPosition([pos.lng, pos.lat])
          if (droneHasYawRef.current !== hasYaw) {
            droneMarkerRef.current.setContent(hasYaw ? buildDroneArrowHtml() : buildDroneDotHtml())
            droneHasYawRef.current = hasYaw
          }
        }

        if (hasYaw) {
          const normalizedYaw = ((camYaw! % 360) + 360) % 360
          droneMarkerRef.current.setAngle(normalizedYaw)
          const conePts = buildFovPolygon(pos.lat, pos.lng, normalizedYaw, focal)
          const conePath = conePts.map((p): [number, number] => [p.lng, p.lat])

          if (!droneConeRef.current) {
            droneConeRef.current = new AMap.Polygon({
              map,
              path: conePath,
              fillColor: '#38bdf8',
              fillOpacity: 0.28,
              strokeColor: '#38bdf8',
              strokeOpacity: 0.8,
              strokeWeight: 1.4,
              zIndex: 450,
              bubble: true
            })
          } else {
            droneConeRef.current.setMap(map)
            droneConeRef.current.setPath(conePath)
          }
        } else {
          droneMarkerRef.current.setAngle(0)
          droneConeRef.current?.setMap(null)
        }
      }

      if (is3D && cameraSyncMode !== 'free' && hasYaw) {
        const cam = solveAmapCamera3D({
          lat: pos.lat,
          lng: pos.lng,
          relAlt,
          gimbalYaw: camYaw!,
          gimbalPitch: camPitch,
          focalLength: focal,
          mode: cameraSyncMode === 'chase' ? 'chase' : 'pov',
          viewportHeightPx: containerRef.current?.clientHeight ?? 700
        })
        map.setZoomAndCenter(cam.zoom, cam.center, true)
        map.setPitch(cam.pitch, true)
        map.setRotation(cam.rotation, true)
      }
    }

    const readCurrentSec = (): number =>
      isVid && isPlaybackActive(activeBundle.id)
        ? getSmoothPlaybackTime(activeBundle.id, currentTimeSec)
        : currentTimeSec

    syncAtTime(readCurrentSec())
    if (!isVid) return
    const unsub = subscribePlaybackClock(() => syncAtTime(readCurrentSec()))
    return () => {
      unsub()
    }
  }, [mapReady, mapScope, activeBundle, tracks, currentTimeSec, isFullscreenOpen, is3D, cameraSyncMode])

  if (!hasCredentials || loadError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0d1420] p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
          {loadError ? <AlertTriangle className="w-6 h-6" /> : <KeyRound className="w-6 h-6" />}
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          {loadError ? t(lang, 'mapProviders.amap.errorTitle') : t(lang, 'mapProviders.amap.noKeyTitle')}
        </h3>
        <p className="text-xs text-slate-400 max-w-md leading-relaxed">
          {loadError ? t(lang, 'mapProviders.amap.errorDesc') : t(lang, 'mapProviders.amap.noKeyDesc')}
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
    <div className="w-full h-full relative">
      <div
        ref={containerRef}
        className={`w-full h-full ${is3D ? 'amap-3d-sky' : 'amap-2d-bg'}`}
      />
      {hoveredBubble && <BubbleHoverCard info={hoveredBubble} />}
    </div>
  )
}
