import { projectCoord } from '../../../utils/format'
import type { CoordSystem, PoiCluster } from '@shared/types'
import type { ScreenBubble } from '../types'

export function cleanSceneName(folderName: string): string {
  return folderName.replace(/^\d{4}-?\d{2}-?\d{2}\s+/, '').trim() || folderName
}

export function destPoint(lat: number, lng: number, bearingDeg: number, distMeters: number): { lat: number; lng: number } {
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

export function buildFovPolygon(
  lat: number,
  lng: number,
  headingDeg: number,
  focalLength?: number
): Array<{ lat: number; lng: number }> {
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
 * Web Mercator projection into pixel space at a given zoom level.
 */
export function latLngToWorldPx(lat: number, lng: number, zoom: number): { x: number; y: number } {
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
 * automatically explodes them into smaller bubbles as you zoom in.
 */
export function clusterPoisForZoom(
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
 * stepping up only if needed so it separates cleanly from neighboring POIs.
 */
export function computeSinglePoiFocusZoom(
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
 * Generates a crisp SVG circular bubble icon for single or merged POI clusters.
 */
export function buildBubbleSvgIcon(bubble: ScreenBubble): { url: string; size: number } {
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
