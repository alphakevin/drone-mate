import gcoord from 'gcoord'
import type { CoordSystem, TelemetryPoint } from '@shared/types'

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let val = bytes
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024
    i++
  }
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`
}

export function formatDuration(sec?: number): string {
  if (!sec || sec <= 0) return ''
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatTimecode(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `00:${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`
}

/**
 * Formats a Virtual Tag (`YYYY-MM-DD Place` or `YYYYMMDD Place`) based on
 * the user's Date / Place visibility preferences, normalizing dates to ISO format.
 */
export function formatVirtualTagDisplay(
  rawTag: string,
  showDate = true,
  showPlace = true
): string {
  const trimmed = rawTag.trim()
  let datePart = ''
  let placePart = trimmed

  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (isoMatch) {
    datePart = isoMatch[1]
    placePart = (isoMatch[2] || '').trim()
  } else {
    const compactMatch = /^(\d{4})(\d{2})(\d{2})(?:\s+(.*))?$/.exec(trimmed)
    if (compactMatch) {
      datePart = `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`
      placePart = (compactMatch[4] || '').trim()
    }
  }

  if (showDate && showPlace) {
    return datePart && placePart ? `${datePart} ${placePart}` : datePart || placePart || trimmed
  }
  if (showDate && !showPlace) {
    return datePart || placePart || trimmed
  }
  if (!showDate && showPlace) {
    return placePart || datePart || trimmed
  }
  return trimmed
}

let _mediaBaseUrl = ''

export function setMediaBaseUrl(url: string): void {
  _mediaBaseUrl = url
}

export function mediaUrl(filePath: string): string {
  if (_mediaBaseUrl) {
    return `${_mediaBaseUrl}&path=${encodeURIComponent(filePath)}`
  }
  return `media://local/?path=${encodeURIComponent(filePath)}`
}

export function thumbUrl(bundleId: string): string {
  return `thumb://local/?id=${encodeURIComponent(bundleId)}`
}

/**
 * Transforms raw DJI WGS-84 GPS coordinates to GCJ-02 when China street/hybrid alignment is toggled on.
 */
export function projectCoord(lat: number, lng: number, coordSystem: CoordSystem): { lat: number; lng: number } {
  if (coordSystem === 'gcj02') {
    const [outLng, outLat] = gcoord.transform([lng, lat], gcoord.WGS84, gcoord.GCJ02)
    return { lat: outLat, lng: outLng }
  }
  return { lat, lng }
}

function lerpAngleDeg(a: number, b: number, f: number): number {
  let diff = ((b - a + 540) % 360) - 180
  if (diff < -180) diff += 360
  return a + diff * f
}

/**
 * Interpolates a drone's exact position, altitude, and real camera gimbal angle along a track at timeSec.
 */
export function sampleTrackAtTime(
  points: TelemetryPoint[],
  timeSec: number
): { pt: TelemetryPoint; cameraYawDeg?: number; cameraPitchDeg?: number; moveHeadingDeg: number } | null {
  if (!points || points.length === 0) return null
  if (points.length === 1) {
    return {
      pt: points[0],
      cameraYawDeg: points[0].gimbalYaw,
      cameraPitchDeg: points[0].gimbalPitch,
      moveHeadingDeg: 0
    }
  }

  let lo = 0
  let hi = points.length - 1
  if (timeSec <= points[0].t) {
    const p0 = points[0]
    const p1 = points[1]
    return {
      pt: p0,
      cameraYawDeg: p0.gimbalYaw,
      cameraPitchDeg: p0.gimbalPitch,
      moveHeadingDeg: computeBearing(p0.lat, p0.lng, p1.lat, p1.lng)
    }
  }
  if (timeSec >= points[hi].t) {
    const p0 = points[hi - 1]
    const p1 = points[hi]
    return {
      pt: p1,
      cameraYawDeg: p1.gimbalYaw,
      cameraPitchDeg: p1.gimbalPitch,
      moveHeadingDeg: computeBearing(p0.lat, p0.lng, p1.lat, p1.lng)
    }
  }

  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t <= timeSec) lo = mid
    else hi = mid
  }

  const p0 = points[lo]
  const p1 = points[hi]
  const span = Math.max(0.0001, p1.t - p0.t)
  const f = Math.max(0, Math.min(1, (timeSec - p0.t) / span))

  const cameraYawDeg =
    typeof p0.gimbalYaw === 'number' && typeof p1.gimbalYaw === 'number'
      ? lerpAngleDeg(p0.gimbalYaw, p1.gimbalYaw, f)
      : p0.gimbalYaw ?? p1.gimbalYaw

  const cameraPitchDeg =
    typeof p0.gimbalPitch === 'number' && typeof p1.gimbalPitch === 'number'
      ? p0.gimbalPitch + (p1.gimbalPitch - p0.gimbalPitch) * f
      : p0.gimbalPitch ?? p1.gimbalPitch

  return {
    pt: {
      ...p0,
      t: timeSec,
      lat: p0.lat + (p1.lat - p0.lat) * f,
      lng: p0.lng + (p1.lng - p0.lng) * f,
      relAlt: p0.relAlt + (p1.relAlt - p0.relAlt) * f,
      absAlt: p0.absAlt + (p1.absAlt - p0.absAlt) * f,
      gimbalYaw: cameraYawDeg,
      gimbalPitch: cameraPitchDeg
    },
    cameraYawDeg,
    cameraPitchDeg,
    moveHeadingDeg: computeBearing(p0.lat, p0.lng, p1.lat, p1.lng)
  }
}

export function computeBearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const y = Math.sin(((lng2 - lng1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180)
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(((lng2 - lng1) * Math.PI) / 180)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export const CLIP_PALETTE = [
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#a78bfa', // violet
  '#34d399', // emerald
  '#fb7185', // rose
  '#22d3ee'  // cyan
]
