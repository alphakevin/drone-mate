import React, { useEffect, useMemo, useRef, useState } from 'react'
import { APIProvider, Map as GoogleMap, useMap, useMapsLibrary } from '@vis.gl/react-google-maps'
import { KeyRound, MapPin } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { t } from '../i18n'
import { CLIP_PALETTE, projectCoord, sampleTrackAtTime } from '../utils/format'
import { GoogleFlightMap3D } from './GoogleFlightMap3D'
import type { CoordSystem, MediaBundle, PoiCluster, TelemetryPoint } from '@shared/types'

interface MapOverlayProps {
  visibleBundles: MediaBundle[]
  activeBundle: MediaBundle | null
  initialZoom: number
  onHoverBubble: (info: HoveredBubbleInfo | null) => void
}

interface ScreenBubble {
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

interface HoveredBubbleInfo {
  bubble: ScreenBubble
  x: number
  y: number
}

// Client-side cache of reverse-geocoded city/county/scene names (persisted in SQLite too)
const placeNameCache = new Map<string, string>()

function cleanSceneName(folderName: string): string {
  return folderName.replace(/^\d{4}-?\d{2}-?\d{2}\s+/, '').trim() || folderName
}

function destPoint(lat: number, lng: number, bearingDeg: number, distMeters: number): { lat: number; lng: number } {
  const R = 6378137
  const brng = (bearingDeg * Math.PI) / 180
  const lat1 = (lat * Math.PI) / 180
  const lng1 = (lng * Math.PI) / 180
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(distMeters / R) + Math.cos(lat1) * Math.sin(distMeters / R) * Math.cos(brng)
  )
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(distMeters / R) * Math.cos(lat1),
      Math.cos(distMeters / R) - Math.sin(lat1) * Math.sin(lat2)
    )
  return { lat: (lat2 * 180) / Math.PI, lng: (lng2 * 180) / Math.PI }
}

function buildFovPolygon(lat: number, lng: number, headingDeg: number, focalLength?: number): Array<{ lat: number; lng: number }> {
  const halfAngle = focalLength && focalLength >= 140 ? 11 : focalLength && focalLength >= 60 ? 20 : 34
  const radius = focalLength && focalLength >= 140 ? 140 : focalLength && focalLength >= 60 ? 105 : 80
  const pts: Array<{ lat: number; lng: number }> = [{ lat, lng }]
  for (let a = -halfAngle; a <= halfAngle; a += halfAngle / 3) {
    pts.push(destPoint(lat, lng, headingDeg + a, radius))
  }
  pts.push({ lat, lng })
  return pts
}

/**
 * Web Mercator projection into pixel space at a given Google Maps zoom level.
 */
function latLngToWorldPx(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = 256 * Math.pow(2, zoom)
  const x = ((lng + 180) / 360) * scale
  const sinLat = Math.sin((lat * Math.PI) / 180)
  const clampedSin = Math.max(-0.9999, Math.min(0.9999, sinLat))
  const y = (0.5 - Math.log((1 + clampedSin) / (1 - clampedSin)) / (4 * Math.PI)) * scale
  return { x, y }
}

/**
 * Screen-space agglomerative clustering (iPhone Photos Map style):
 * Merges POIs within `mergeRadiusPx` pixels at the current zoom level into larger bubbles;
 * automatically explodes them into smaller bubbles as you zoom in!
 */
function clusterPoisForZoom(
  pois: PoiCluster[],
  zoom: number,
  coordSystem: CoordSystem,
  activePoiId: string | null,
  mergeRadiusPx = 64
): ScreenBubble[] {
  const items = pois.map((poi) => {
    const pos = projectCoord(poi.lat, poi.lng, coordSystem)
    const px = latLngToWorldPx(pos.lat, pos.lng, zoom)
    return { poi, pos, px }
  })

  // Sort larger POIs first so cluster anchors naturally center on major destinations
  items.sort((a, b) => b.poi.videoCount + b.poi.photoCount - (a.poi.videoCount + a.poi.photoCount))

  const clusters: Array<{
    sumLat: number
    sumLng: number
    pxX: number
    pxY: number
    members: PoiCluster[]
  }> = []

  for (const item of items) {
    let bestCluster: (typeof clusters)[number] | null = null
    let bestDist = mergeRadiusPx

    for (const c of clusters) {
      const d = Math.hypot(item.px.x - c.pxX, item.px.y - c.pxY)
      if (d <= bestDist) {
        bestDist = d
        bestCluster = c
      }
    }

    if (bestCluster) {
      bestCluster.members.push(item.poi)
      bestCluster.sumLat += item.pos.lat
      bestCluster.sumLng += item.pos.lng
      const n = bestCluster.members.length
      const newPx = latLngToWorldPx(bestCluster.sumLat / n, bestCluster.sumLng / n, zoom)
      bestCluster.pxX = newPx.x
      bestCluster.pxY = newPx.y
    } else {
      clusters.push({
        sumLat: item.pos.lat,
        sumLng: item.pos.lng,
        pxX: item.px.x,
        pxY: item.px.y,
        members: [item.poi]
      })
    }
  }

  return clusters.map((c, idx) => {
    const n = c.members.length
    let totalVideos = 0
    let totalPhotos = 0
    let maxAbsAlt = 0
    let hasActivePoi = false
    for (const m of c.members) {
      totalVideos += m.videoCount
      totalPhotos += m.photoCount
      if (m.maxAbsAlt > maxAbsAlt) maxAbsAlt = m.maxAbsAlt
      if (m.id === activePoiId) hasActivePoi = true
    }
    return {
      id: n === 1 ? c.members[0].id : `cluster_${idx}_${c.members[0].id}`,
      lat: c.sumLat / n,
      lng: c.sumLng / n,
      members: c.members,
      totalMedia: totalVideos + totalPhotos,
      totalVideos,
      totalPhotos,
      maxAbsAlt,
      hasActivePoi
    }
  })
}

/**
 * Computes a clean regional zoom level to focus a single POI spot (base zoom 12),
 * stepping up only if needed so it separates cleanly from neighboring POIs
 * and is never hidden inside a merged cluster bubble.
 */
function computeSinglePoiFocusZoom(
  pois: PoiCluster[],
  targetPoi: PoiCluster,
  coordSystem: CoordSystem,
  mergeRadiusPx = 66
): number {
  let zoom = 12
  while (zoom < 16) {
    const bubbles = clusterPoisForZoom(pois, zoom, coordSystem, targetPoi.id, mergeRadiusPx)
    const host = bubbles.find((b) => b.members.some((m) => m.id === targetPoi.id))
    if (!host || host.members.length === 1) break
    zoom++
  }
  return zoom
}

/**
 * Generates a crisp SVG circular bubble icon:
 * - Single POI: clean compact glowing dot (uncluttered, highlights cyan with double ring when active)
 * - Merged POIs (2+): larger concentric bubble scaled proportionally to merged POI count,
 *   showing the exact count of merged POIs centered inside (explodes on zoom-in!)
 */
function buildBubbleSvgIcon(bubble: ScreenBubble): { url: string; size: number } {
  const isMerged = bubble.members.length > 1

  if (!isMerged) {
    const coreR = bubble.hasActivePoi ? 11 : 8
    const haloR = bubble.hasActivePoi ? 19 : 12
    const size = haloR * 2 + 4
    const cx = size / 2
    const fill = bubble.hasActivePoi ? '#38bdf8' : '#0ea5e9'
    const svg = bubble.hasActivePoi
      ? `
      <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${cx}" cy="${cx}" r="${haloR}" fill="${fill}" fill-opacity="0.24" stroke="${fill}" stroke-opacity="0.78" stroke-width="1.5"/>
        <circle cx="${cx}" cy="${cx}" r="${coreR}" fill="${fill}" fill-opacity="0.98" stroke="#ffffff" stroke-width="2.8"/>
        <circle cx="${cx}" cy="${cx}" r="3.2" fill="#ffffff" fill-opacity="0.95"/>
      </svg>
    `.trim()
      : `
      <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${cx}" cy="${cx}" r="${haloR}" fill="${fill}" fill-opacity="0.20"/>
        <circle cx="${cx}" cy="${cx}" r="${coreR}" fill="${fill}" fill-opacity="0.96" stroke="#ffffff" stroke-width="2"/>
        <circle cx="${cx}" cy="${cx}" r="2.6" fill="#ffffff" fill-opacity="0.9"/>
      </svg>
    `.trim()
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      size
    }
  }

  // Merged multi-POI bubble: size scales smoothly with number of merged POIs
  const count = bubble.members.length
  const coreRadius = Math.min(28, Math.round(14 + Math.log2(count) * 4.8))
  const haloRadius = coreRadius + 7
  const size = haloRadius * 2 + 4
  const cx = size / 2

  const fill = bubble.hasActivePoi
    ? '#38bdf8'
    : count >= 8
      ? '#f59e0b'
      : count >= 4
        ? '#6366f1'
        : '#0284c7'

  const label = String(count)
  const fontSize = label.length >= 3 ? 11 : count >= 8 ? 14 : 12.5

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${cx}" cy="${cx}" r="${haloRadius}" fill="${fill}" fill-opacity="0.28"/>
      <circle cx="${cx}" cy="${cx}" r="${coreRadius}" fill="${fill}" fill-opacity="0.95" stroke="#ffffff" stroke-width="${bubble.hasActivePoi ? 2.8 : 2.2}"/>
      <text x="${cx}" y="${cx + fontSize * 0.36}" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="${fontSize}" font-weight="700" fill="#ffffff">${label}</text>
    </svg>
  `.trim()

  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    size
  }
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

/**
 * Floating dark-glass hover tooltip anchored cleanly above the hovered POI/cluster bubble.
 * Shows scene name(s), resolved City / County (cached via reverseGeocode), and merged counts.
 */
const BubbleHoverCard: React.FC<{ info: HoveredBubbleInfo }> = ({ info }) => {
  const { bubble, x, y } = info
  const isMerged = bubble.members.length > 1
  const primary = bubble.members[0]
  const geoKey = `${primary.lat.toFixed(2)},${primary.lng.toFixed(2)}`

  const [resolvedPlace, setResolvedPlace] = useState<string>(placeNameCache.get(geoKey) || '')

  useEffect(() => {
    const cached = placeNameCache.get(geoKey)
    if (cached) {
      setResolvedPlace(cached)
      return
    }
    setResolvedPlace('')
    let cancelled = false
    window.droneMate
      .reverseGeocode(primary.lat, primary.lng)
      .then((name) => {
        if (!cancelled && name) {
          placeNameCache.set(geoKey, name)
          setResolvedPlace(name)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [geoKey, primary.lat, primary.lng])

  const sceneNames = bubble.members.map((m) => cleanSceneName(m.name))
  const uniqueScenes = Array.from(new Set(sceneNames))
  const primaryScene = uniqueScenes[0]
  const extraCount = uniqueScenes.length - 1

  return (
    <div
      style={{
        left: `${x}px`,
        top: `${Math.max(12, y)}px`,
        transform: 'translate(-50%, -100%)'
      }}
      className="absolute z-40 pointer-events-none max-w-[270px] rounded-xl hud-glass border border-slate-600/80 shadow-2xl px-3 py-2 text-xs"
    >
      <div className="font-semibold text-white leading-snug flex items-center gap-1.5">
        <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="truncate">
          {primaryScene}
          {isMerged && extraCount > 0 ? ` +${extraCount}` : ''}
        </span>
      </div>

      {resolvedPlace && resolvedPlace !== primaryScene && (
        <div className="text-[11px] text-sky-300/90 mt-0.5 truncate">{resolvedPlace}</div>
      )}

      {isMerged && uniqueScenes.length > 1 && (
        <div className="text-[10px] text-slate-300 mt-1 leading-relaxed line-clamp-2">
          {uniqueScenes.slice(0, 3).join(' · ')}
          {uniqueScenes.length > 3 ? ` · +${uniqueScenes.length - 3} more` : ''}
        </div>
      )}

      <div className="mt-1.5 pt-1 border-t border-slate-700/80 flex items-center justify-between gap-3 text-[10px] font-mono text-slate-400">
        <span>
          {isMerged ? `${bubble.members.length} POIs · ` : ''}
          {bubble.totalVideos}v, {bubble.totalPhotos}p
        </span>
        <span className="text-sky-400">{isMerged ? 'Click to expand' : 'Dbl-click routes'}</span>
      </div>
    </div>
  )
}

export const GoogleFlightMap: React.FC<{
  visibleBundles: MediaBundle[]
  activeBundle: MediaBundle | null
}> = ({ visibleBundles, activeBundle }) => {
  const { googleMapsKey, settings, mapLayer, mapDimension, pois, savedMapCamera, mapFocusRequest, setSettingsOpen } =
    useAppStore()
  const lang = settings?.language || 'en'
  const coordSystem = settings?.coordSystem || 'wgs84'
  const [hoveredBubble, setHoveredBubble] = useState<HoveredBubbleInfo | null>(null)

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

  if (!googleMapsKey) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0d1420] p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
          <KeyRound className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-semibold text-slate-100">{t(lang, 'noApiKeyTitle')}</h3>
        <p className="text-xs text-slate-400 max-w-md">{t(lang, 'noApiKeyDesc')}</p>
        <button
          onClick={() => setSettingsOpen(true)}
          className="px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 flex items-center gap-1.5"
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>{t(lang, 'settings')}</span>
        </button>
      </div>
    )
  }

  return (
    <div className="w-full h-full relative">
      <APIProvider apiKey={googleMapsKey} version="beta">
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
