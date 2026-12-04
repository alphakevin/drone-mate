import React, { useEffect, useMemo, useRef, useState } from 'react'
import { APIProvider, Map as GoogleMap, useMap, useMapsLibrary } from '@vis.gl/react-google-maps'
import { AlertTriangle, KeyRound, Settings } from 'lucide-react'
import { useAppStore } from '../../../../store/useAppStore'
import { t } from '../../../../i18n'
import { CLIP_PALETTE, projectCoord, sampleTrackAtTime } from '../../../../utils/format'
import { GoogleFlightMap3D } from './GoogleFlightMap3D'
import { BubbleHoverCard } from '../../shared/BubbleHoverCard'
import {
  buildBubbleSvgIcon,
  buildFovPolygon,
  clusterPoisForZoom,
  computeSinglePoiFocusZoom
} from '../../shared/mapUtils'
import type { FlightMapProps, HoveredBubbleInfo } from '../../types'
import type { MediaBundle, TelemetryPoint } from '@shared/types'

interface MapOverlayProps {
  visibleBundles: MediaBundle[]
  activeBundle: MediaBundle | null
  initialZoom: number
  onHoverBubble: (info: HoveredBubbleInfo | null) => void
}

/**
 * Imperative Google Maps overlay layer managing:
 * 1. Zoom-aware POI bubble clustering (merges nearby POIs into larger bubbles; explodes on zoom-in!)
 * 2. Hover tooltip projection (shows scene name + city/county + counts)
 * 3. Flight route polylines (clip-colored OR altitude-colored, click anywhere to jump video timestamp)
 * 4. Photo markers with exact EXIF/XMP GimbalYawDegree FOV cones
 * 5. Real-time synchronized Camera Perspective Cone & Marker (strictly using DJI `djmd` camera angle)
 */
const MapOverlays: React.FC<MapOverlayProps> = ({ visibleBundles, activeBundle, initialZoom, onHoverBubble }) => {
  const map = useMap()
  const mapsLib = useMapsLibrary('maps')

  const {
    settings,
    mainView,
    mapDimension,
    pois,
    tracks,
    mapScope,
    activePoiId,
    colorByAlt,
    currentTimeSec,
    fullscreenBundleId,
    savedPoisCamera,
    mapFocusRequest,
    setSavedMapCamera,
    selectPoi,
    selectMapBundle,
    setCurrentTimeSec
  } = useAppStore()

  const isFullscreenOpen = Boolean(fullscreenBundleId)

  const coordSystem = settings?.coordSystem || 'wgs84'

  const [zoomLevel, setZoomLevel] = useState<number>(initialZoom)
  const staticOverlaysRef = useRef<Array<{ setMap: (m: null) => void }>>([])
  const droneMarkerRef = useRef<google.maps.Marker | null>(null)
  const droneConeRef = useRef<google.maps.Polygon | null>(null)
  const projectionOverlayRef = useRef<google.maps.OverlayView | null>(null)
  const lastFitKeyRef = useRef<string>('')
  const lastHandledFocusSeqRef = useRef<number>(0)
  const prevScopeRef = useRef<'pois' | 'routes'>(mapScope)

  // Keep a lightweight OverlayView attached solely for accurate LatLng -> container pixel conversion (for hover card)
  useEffect(() => {
    if (!map || !mapsLib || typeof google === 'undefined') return
    const overlay = new google.maps.OverlayView()
    overlay.onAdd = () => {}
    overlay.draw = () => {}
    overlay.onRemove = () => {}
    overlay.setMap(map)
    projectionOverlayRef.current = overlay

    const zListener = map.addListener('zoom_changed', () => {
      const z = map.getZoom()
      if (typeof z === 'number') {
        setZoomLevel(z)
        onHoverBubble(null)
      }
    })
    const idleListener = map.addListener('idle', () => {
      const st = useAppStore.getState()
      if (st.mainView !== 'map') return
      const c = map.getCenter()
      const z = map.getZoom()
      if (c && typeof z === 'number') {
        setSavedMapCamera({ center: { lat: c.lat(), lng: c.lng() }, zoom: z }, st.mapScope)
      }
    })
    const dragListener = map.addListener('dragstart', () => onHoverBubble(null))

    const initialZ = map.getZoom()
    if (typeof initialZ === 'number') setZoomLevel(initialZ)

    return () => {
      google.maps.event.removeListener(zListener)
      google.maps.event.removeListener(idleListener)
      google.maps.event.removeListener(dragListener)
      overlay.setMap(null)
      projectionOverlayRef.current = null
    }
  }, [map, mapsLib])

  const clearStatic = (): void => {
    staticOverlaysRef.current.forEach((o) => o.setMap(null))
    staticOverlaysRef.current = []
  }

  // Focus & zoom cleanly onto the POI(s) corresponding to the folder/Virtual Tag or selected POI
  useEffect(() => {
    if (
      !map ||
      !mapsLib ||
      typeof google === 'undefined' ||
      mainView !== 'map' ||
      mapDimension !== '2d' ||
      mapScope !== 'pois' ||
      !mapFocusRequest
    ) {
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
      lastFitKeyRef.current = `pois_${pois.length}_${coordSystem}`

      // Ensure Google Maps recalculates container dimensions after transitioning from hidden -> visible
      google.maps.event.trigger(map, 'resize')

      if (targetPois.length <= 1) {
        const pos = projectCoord(primaryPoi.lat, primaryPoi.lng, coordSystem)
        const targetZoom = computeSinglePoiFocusZoom(pois, primaryPoi, coordSystem, 66)
        map.setCenter(pos)
        map.setZoom(targetZoom)
        setZoomLevel(targetZoom)
        setSavedMapCamera({ center: pos, zoom: targetZoom }, 'pois')
      } else {
        const targetBounds = new google.maps.LatLngBounds()
        targetPois.forEach((p) => targetBounds.extend(projectCoord(p.lat, p.lng, coordSystem)))
        const ne = targetBounds.getNorthEast()
        const sw = targetBounds.getSouthWest()
        const span = Math.abs(ne.lat() - sw.lat()) + Math.abs(ne.lng() - sw.lng())

        if (span < 0.002) {
          const pos = projectCoord(primaryPoi.lat, primaryPoi.lng, coordSystem)
          const targetZoom = computeSinglePoiFocusZoom(pois, primaryPoi, coordSystem, 66)
          map.setCenter(pos)
          map.setZoom(targetZoom)
          setZoomLevel(targetZoom)
          setSavedMapCamera({ center: pos, zoom: targetZoom }, 'pois')
        } else {
          map.fitBounds(targetBounds, 80)
          google.maps.event.addListenerOnce(map, 'idle', () => {
            if (cancelled) return
            const z = map.getZoom()
            if (typeof z === 'number') {
              if (z > 13) {
                map.setZoom(13)
                setZoomLevel(13)
              } else {
                setZoomLevel(z)
              }
            }
          })
        }
      }
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [map, mapsLib, mainView, mapDimension, mapScope, mapFocusRequest, pois, coordSystem])

  // Render zoom-aware POI bubbles OR Flight Routes + Photo Pins
  useEffect(() => {
    if (!map || !mapsLib || typeof google === 'undefined') return
    clearStatic()
    onHoverBubble(null)

    const bounds = new google.maps.LatLngBounds()
    let hasBounds = false

    if (mapScope === 'pois') {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)

      const switchedBackToPois = prevScopeRef.current !== 'pois'
      prevScopeRef.current = 'pois'

      const hasPendingFocus = Boolean(mapFocusRequest && lastHandledFocusSeqRef.current !== mapFocusRequest.seq)

      // Restore previous All-POIs camera when returning from Flight Routes, or fit all POIs on first open
      const fitKey = `pois_${pois.length}_${coordSystem}`
      if (!hasPendingFocus) {
        if (switchedBackToPois && savedPoisCamera) {
          map.setCenter(savedPoisCamera.center)
          map.setZoom(savedPoisCamera.zoom)
        } else if (pois.length > 0 && lastFitKeyRef.current !== fitKey && !savedPoisCamera) {
          pois.forEach((p) => bounds.extend(projectCoord(p.lat, p.lng, coordSystem)))
          map.fitBounds(bounds, 70)
          lastFitKeyRef.current = fitKey
        }
      }

      // Compute zoom-aware merged bubbles!
      const bubbles = clusterPoisForZoom(pois, zoomLevel, coordSystem, activePoiId, 66)

      bubbles.forEach((bubble) => {
        const { url, size } = buildBubbleSvgIcon(bubble)
        const isMerged = bubble.members.length > 1

        const marker = new google.maps.Marker({
          map,
          position: { lat: bubble.lat, lng: bubble.lng },
          icon: {
            url,
            scaledSize: new google.maps.Size(size, size),
            anchor: new google.maps.Point(size / 2, size / 2)
          },
          zIndex: bubble.hasActivePoi ? 300 : isMerged ? 200 + bubble.members.length : 100
        })

        marker.addListener('mouseover', () => {
          const proj = projectionOverlayRef.current?.getProjection()
          if (!proj) return
          const pt = proj.fromLatLngToContainerPixel(new google.maps.LatLng(bubble.lat, bubble.lng))
          if (pt) {
            onHoverBubble({ bubble, x: pt.x, y: pt.y - size / 2 - 8 })
          }
        })

        marker.addListener('mouseout', () => {
          onHoverBubble(null)
        })

        marker.addListener('click', () => {
          onHoverBubble(null)
          if (isMerged) {
            // Explode the merged bubble by smoothly zooming into its member POIs!
            const cb = new google.maps.LatLngBounds()
            bubble.members.forEach((m) => cb.extend(projectCoord(m.lat, m.lng, coordSystem)))
            const ne = cb.getNorthEast()
            const sw = cb.getSouthWest()
            const span = Math.abs(ne.lat() - sw.lat()) + Math.abs(ne.lng() - sw.lng())
            if (span < 0.002) {
              map.panTo({ lat: bubble.lat, lng: bubble.lng })
              map.setZoom(Math.min(18, (map.getZoom() || zoomLevel) + 2))
            } else {
              map.fitBounds(cb, 90)
            }
            // Also preview the largest POI in the right panel
            selectPoi(bubble.members[0].id, false)
          } else {
            selectPoi(bubble.members[0].id, false)
          }
        })

        marker.addListener('dblclick', () => {
          onHoverBubble(null)
          if (!isMerged) {
            selectPoi(bubble.members[0].id, true)
          }
        })

        staticOverlaysRef.current.push(marker)
      })
      return
    }

    // FLIGHT ROUTES & DIRECTIONAL PHOTO PINS MODE
    const switchedToRoutes = prevScopeRef.current !== 'routes'
    prevScopeRef.current = 'routes'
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
          bounds.extend(p.pos)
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
            const seg = new google.maps.Polyline({
              map,
              path: slice.map((s) => s.pos),
              strokeColor: `hsl(${hue}, 90%, 56%)`,
              strokeOpacity: isActive ? 0.98 : 0.55,
              strokeWeight: isActive ? 4.5 : 2.5,
              zIndex: isActive ? 120 : 60
            })
            seg.addListener('click', () => {
              selectMapBundle(bundle.id)
              setCurrentTimeSec(slice[0].pt.t)
            })
            staticOverlaysRef.current.push(seg)
          }
        } else {
          const line = new google.maps.Polyline({
            map,
            path: projected.map((p) => p.pos),
            strokeColor: clipColor,
            strokeOpacity: isActive ? 0.98 : 0.55,
            strokeWeight: isActive ? 4.5 : 2.6,
            zIndex: isActive ? 120 : 60
          })
          line.addListener('click', (e: google.maps.MapMouseEvent) => {
            selectMapBundle(bundle.id)
            if (e.latLng) {
              const cLat = e.latLng.lat()
              const cLng = e.latLng.lng()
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

        const startMarker = new google.maps.Marker({
          map,
          position: projected[0].pos,
          title: `${bundle.baseName} (${bundle.focalLength ? bundle.focalLength + 'mm' : 'Video'})`,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: isActive ? 6 : 4.5,
            fillColor: '#ffffff',
            fillOpacity: 1,
            strokeColor: clipColor,
            strokeWeight: 2.5
          },
          zIndex: isActive ? 140 : 80
        })
        startMarker.addListener('click', () => selectMapBundle(bundle.id))
        staticOverlaysRef.current.push(startMarker)
      } else if (typeof bundle.lat === 'number' && typeof bundle.lng === 'number') {
        const pos = projectCoord(bundle.lat, bundle.lng, coordSystem)
        bounds.extend(pos)
        hasBounds = true

        const photoYaw = typeof bundle.flightYaw === 'number' ? bundle.flightYaw : bundle.gimbalYaw
        if (typeof photoYaw === 'number') {
          const cone = new google.maps.Polygon({
            map,
            paths: buildFovPolygon(pos.lat, pos.lng, ((photoYaw % 360) + 360) % 360, bundle.focalLength),
            fillColor: '#facc15',
            fillOpacity: isActive ? 0.34 : 0.16,
            strokeColor: '#facc15',
            strokeOpacity: isActive ? 0.75 : 0.35,
            strokeWeight: 1,
            clickable: true,
            zIndex: isActive ? 110 : 50
          })
          cone.addListener('click', () => selectMapBundle(bundle.id))
          staticOverlaysRef.current.push(cone)
        }

        const photoPin = new google.maps.Marker({
          map,
          position: pos,
          title: `${bundle.baseName} (Photo${bundle.gimbalYaw != null ? `, Yaw ${bundle.gimbalYaw}°` : ''})`,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: isActive ? 8 : 6,
            fillColor: '#f59e0b',
            fillOpacity: 0.95,
            strokeColor: '#ffffff',
            strokeWeight: 2
          },
          zIndex: isActive ? 150 : 90
        })
        photoPin.addListener('click', () => selectMapBundle(bundle.id))
        staticOverlaysRef.current.push(photoPin)
      }
    })

    const fitKey = `routes_${activePoiId}_${visibleBundles.length}_${loadedTrackCount}_${coordSystem}`
    if (hasBounds && (switchedToRoutes || lastFitKeyRef.current !== fitKey)) {
      lastFitKeyRef.current = fitKey
      google.maps.event.trigger(map, 'resize')
      const ne = bounds.getNorthEast()
      const sw = bounds.getSouthWest()
      const span = Math.abs(ne.lat() - sw.lat()) + Math.abs(ne.lng() - sw.lng())
      if (span < 0.0004) {
        map.setCenter(bounds.getCenter())
        map.setZoom(16)
      } else {
        map.fitBounds(bounds, 70)
        google.maps.event.addListenerOnce(map, 'idle', () => {
          const z = map.getZoom()
          if (typeof z === 'number' && z > 17) {
            map.setZoom(17)
          }
        })
      }
    }

    return () => clearStatic()
  }, [
    map,
    mapsLib,
    mapScope,
    zoomLevel,
    pois,
    visibleBundles,
    tracks,
    activePoiId,
    activeBundle?.id,
    colorByAlt,
    coordSystem
  ])

  // Real-time drone position & CAMERA PERSPECTIVE CONE strictly pointed to DJI gimbal camera angle
  useEffect(() => {
    if (isFullscreenOpen) return
    if (!map || !mapsLib || typeof google === 'undefined' || mapScope !== 'routes') {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)
      return
    }
    if (!activeBundle || (activeBundle.kind !== 'video' && activeBundle.kind !== 'hyperlapse')) {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)
      return
    }
    const track = tracks[activeBundle.id]
    if (!track || track.length === 0) {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)
      return
    }

    const sampled = sampleTrackAtTime(track, currentTimeSec)
    if (!sampled) return
    const pos = projectCoord(sampled.pt.lat, sampled.pt.lng, coordSystem)
    const camYaw = sampled.cameraYawDeg

    if (!droneMarkerRef.current) {
      droneMarkerRef.current = new google.maps.Marker({
        zIndex: 500
      })
    }

    if (typeof camYaw === 'number') {
      const normalizedYaw = ((camYaw % 360) + 360) % 360
      droneMarkerRef.current.setOptions({
        map,
        position: pos,
        title: `Camera Yaw: ${camYaw.toFixed(1)}°`,
        icon: {
          path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
          scale: 6.5,
          rotation: normalizedYaw,
          fillColor: '#ffffff',
          fillOpacity: 1,
          strokeColor: '#0284c7',
          strokeWeight: 2.5
        }
      })

      if (!droneConeRef.current) {
        droneConeRef.current = new google.maps.Polygon({
          fillColor: '#38bdf8',
          fillOpacity: 0.3,
          strokeColor: '#38bdf8',
          strokeOpacity: 0.72,
          strokeWeight: 1.2,
          clickable: false,
          zIndex: 450
        })
      }
      droneConeRef.current.setOptions({
        map,
        paths: buildFovPolygon(pos.lat, pos.lng, normalizedYaw, activeBundle.focalLength)
      })
    } else {
      droneMarkerRef.current.setOptions({
        map,
        position: pos,
        title: 'Drone Position (camera angle unavailable)',
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 7,
          fillColor: '#ffffff',
          fillOpacity: 1,
          strokeColor: '#0284c7',
          strokeWeight: 2.5
        }
      })
      droneConeRef.current?.setMap(null)
    }
  }, [map, mapsLib, mapScope, activeBundle, tracks, currentTimeSec, coordSystem, isFullscreenOpen])

  useEffect(() => {
    return () => {
      droneMarkerRef.current?.setMap(null)
      droneConeRef.current?.setMap(null)
    }
  }, [])

  return null
}

export const GoogleFlightMap: React.FC<FlightMapProps> = ({ visibleBundles, activeBundle }) => {
  const { googleMapsKey, settings, mapLayer, mapDimension, pois, savedMapCamera, mapFocusRequest, setSettingsOpen } =
    useAppStore()
  const lang = settings?.language || 'en'
  const coordSystem = settings?.coordSystem || 'wgs84'
  const [hoveredBubble, setHoveredBubble] = useState<HoveredBubbleInfo | null>(null)
  const [authError, setAuthError] = useState(false)

  // Reset auth error whenever the user updates their API key
  useEffect(() => {
    setAuthError(false)
  }, [googleMapsKey])

  // Listen to Google Maps JS API global auth failure callback
  useEffect(() => {
    const win = window as unknown as { gm_authFailure?: () => void }
    const prev = win.gm_authFailure
    win.gm_authFailure = () => {
      setAuthError(true)
      prev?.()
    }
    return () => {
      win.gm_authFailure = prev
    }
  }, [])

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

  const defaultCenter = initialCamera.center
  const defaultZoom = initialCamera.zoom

  if (!googleMapsKey || authError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0d1420] p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
          {authError ? <AlertTriangle className="w-6 h-6" /> : <KeyRound className="w-6 h-6" />}
        </div>
        <h3 className="text-sm font-semibold text-slate-100">
          {authError ? t(lang, 'mapProviders.google.errorTitle') : t(lang, 'mapProviders.google.noKeyTitle')}
        </h3>
        <p className="text-xs text-slate-400 max-w-md leading-relaxed">
          {authError ? t(lang, 'mapProviders.google.errorDesc') : t(lang, 'mapProviders.google.noKeyDesc')}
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
      <APIProvider apiKey={googleMapsKey} version="beta" onError={() => setAuthError(true)}>
        {/* Keep 2D map mounted (hidden in 3D) so switching 2D <-> 3D retains camera and avoids extra loads */}
        <div className={mapDimension === '2d' ? 'w-full h-full' : 'hidden'}>
          <GoogleMap
            defaultCenter={defaultCenter}
            defaultZoom={defaultZoom}
            mapTypeId={mapLayer}
            gestureHandling="greedy"
            disableDefaultUI={false}
            mapTypeControl={false}
            streetViewControl={false}
            fullscreenControl={false}
            className="w-full h-full"
          >
            <MapOverlays
              visibleBundles={visibleBundles}
              activeBundle={activeBundle}
              initialZoom={defaultZoom}
              onHoverBubble={setHoveredBubble}
            />
          </GoogleMap>
          {hoveredBubble && <BubbleHoverCard info={hoveredBubble} />}
        </div>

        {mapDimension === '3d' && (
          <div className="w-full h-full">
            <GoogleFlightMap3D visibleBundles={visibleBundles} activeBundle={activeBundle} />
          </div>
        )}
      </APIProvider>
    </div>
  )
}
