import gcoord from 'gcoord'
import type { CoordSystem, DateFormatStyle, Language, MediaBundle, TelemetryPoint, VirtualTagGroupBy } from '@shared/types'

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

export interface ParsedTagDate {
  year: number
  month: number
  day: number
  isoDate: string
  place: string
}

export function parseVirtualTag(rawTag: string): ParsedTagDate | null {
  const trimmed = rawTag.trim()
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (isoMatch) {
    const year = Number(isoMatch[1])
    const month = Number(isoMatch[2])
    const day = Number(isoMatch[3])
    return {
      year,
      month,
      day,
      isoDate: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`,
      place: (isoMatch[4] || '').trim()
    }
  }
  const compactMatch = /^(\d{4})(\d{2})(\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (compactMatch) {
    const year = Number(compactMatch[1])
    const month = Number(compactMatch[2])
    const day = Number(compactMatch[3])
    return {
      year,
      month,
      day,
      isoDate: `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`,
      place: (compactMatch[4] || '').trim()
    }
  }
  return null
}

/**
 * Formats a YYYY-MM-DD or YYYYMMDD date string according to the user's dateFormat and grouping scope.
 * - `iso`: always `2026-01-20`
 * - `short`: `2026/1/20` (full), `1/20` (year-grouped), `20` (month-grouped)
 * - `long`: `Jan 20, 2026` (full), `Jan 20` (year-grouped), `20` (month-grouped)
 */
export function formatDateByStyle(
  rawDate: string,
  dateFormat: DateFormatStyle = 'iso',
  groupBy: VirtualTagGroupBy = 'none',
  lang: Language = 'en'
): string {
  const parsed = parseVirtualTag(rawDate)
  if (!parsed) return rawDate
  if (dateFormat === 'iso') {
    return parsed.isoDate
  }

  const { year, month, day } = parsed
  if (dateFormat === 'short') {
    if (groupBy === 'month') return lang === 'zh' ? `${day}日` : String(day)
    if (groupBy === 'year') return `${month}/${day}`
    return `${year}/${month}/${day}`
  }

  // 'long' localized format
  if (groupBy === 'month') {
    return lang === 'zh' ? `${day}日` : String(day)
  }
  const d = new Date(year, month - 1, day)
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'
  if (groupBy === 'year') {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(d)
  }
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(d)
}

/**
 * Returns the group key & display label for a virtual tag when grouped by year or month.
 */
export function getVirtualTagGroupMeta(
  rawTagOrDate: string,
  groupBy: VirtualTagGroupBy,
  dateFormat: DateFormatStyle = 'iso',
  lang: Language = 'en'
): { key: string; label: string } {
  const parsed = parseVirtualTag(rawTagOrDate)
  if (!parsed) {
    return { key: '0000', label: lang === 'zh' ? '未标注日期' : 'Undated' }
  }
  const { year, month } = parsed
  const mm = String(month).padStart(2, '0')
  if (groupBy === 'year') {
    return {
      key: String(year),
      label: lang === 'zh' ? `${year}年` : String(year)
    }
  }
  // groupBy === 'month'
  const key = `${year}-${mm}`
  if (dateFormat === 'iso') {
    return { key, label: key }
  }
  if (dateFormat === 'short') {
    return { key, label: `${year}/${month}` }
  }
  const d = new Date(year, month - 1, 1)
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'
  return {
    key,
    label: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short' }).format(d)
  }
}

/**
 * Formats a Virtual Tag (`YYYY-MM-DD Place` or `YYYYMMDD Place`) based on
 * Date / Place visibility, Date Format (`iso` | `short` | `long`), and Grouping (`none` | `year` | `month`).
 */
export function formatVirtualTagDisplay(
  rawTag: string,
  showDate = true,
  showPlace = true,
  dateFormat: DateFormatStyle = 'iso',
  groupBy: VirtualTagGroupBy = 'none',
  lang: Language = 'en'
): string {
  const trimmed = rawTag.trim()
  const parsed = parseVirtualTag(trimmed)
  const datePart = parsed ? formatDateByStyle(parsed.isoDate, dateFormat, groupBy, lang) : ''
  const placePart = parsed ? parsed.place : trimmed

  if (showDate && showPlace) {
    if (datePart && placePart) {
      const sep = dateFormat === 'iso' && groupBy === 'none' ? ' ' : ' - '
      return `${datePart}${sep}${placePart}`
    }
    return datePart || placePart || trimmed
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

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Computes smoothed instantaneous 3D flying speed (m/s) at every point in a telemetry track,
 * using a ~1.0s central-difference window + 3-tap smoothing to suppress GPS quantization jitter.
 */
export function computeTrackSpeeds(points: TelemetryPoint[]): number[] {
  const n = points.length
  if (n === 0) return []
  if (n === 1) return [0]

  const raw: number[] = new Array(n).fill(0)
  const halfWindowSec = 0.5

  for (let i = 0; i < n; i++) {
    let lo = i
    while (lo > 0 && points[i].t - points[lo].t < halfWindowSec) lo--
    let hi = i
    while (hi < n - 1 && points[hi].t - points[i].t < halfWindowSec) hi++

    if (lo === hi) {
      if (i > 0) lo = i - 1
      else if (i < n - 1) hi = i + 1
    }

    const p0 = points[lo]
    const p1 = points[hi]
    const dt = p1.t - p0.t
    if (dt <= 0.05) {
      raw[i] = 0
      continue
    }

    const horizM = haversineMeters(p0.lat, p0.lng, p1.lat, p1.lng)
    const vertM = p1.relAlt - p0.relAlt
    const speedMs = Math.hypot(horizM, vertM) / dt
    // Guard against corrupted single-frame GPS jump outliers (>45 m/s ≈ 162 km/h)
    raw[i] = Number.isFinite(speedMs) && speedMs <= 45 ? speedMs : 0
  }

  if (n < 3) return raw
  const smooth: number[] = new Array(n)
  smooth[0] = raw[0] * 0.75 + raw[1] * 0.25
  for (let i = 1; i < n - 1; i++) {
    smooth[i] = raw[i - 1] * 0.25 + raw[i] * 0.5 + raw[i + 1] * 0.25
  }
  smooth[n - 1] = raw[n - 2] * 0.25 + raw[n - 1] * 0.75
  return smooth
}

/**
 * Samples interpolated instant flying speed (m/s) at `timeSec` from precomputed track speeds.
 */
export function sampleTrackSpeedAtTime(
  points: TelemetryPoint[],
  speeds: number[],
  timeSec: number
): number | null {
  if (!points || points.length < 2 || speeds.length !== points.length) return null
  if (timeSec <= points[0].t) return speeds[0]
  const last = points.length - 1
  if (timeSec >= points[last].t) return speeds[last]

  let lo = 0
  let hi = last
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t <= timeSec) lo = mid
    else hi = mid
  }
  const span = Math.max(0.0001, points[hi].t - points[lo].t)
  const f = Math.max(0, Math.min(1, (timeSec - points[lo].t) / span))
  return speeds[lo] + (speeds[hi] - speeds[lo]) * f
}

export const CLIP_PALETTE = [
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#a78bfa', // violet
  '#34d399', // emerald
  '#fb7185', // rose
  '#22d3ee'  // cyan
]

const GENERIC_CAMERA_FOLDER_RE =
  /^(?:DJI_\d+|100MEDIA|DCIM|100GOPRO|Camera\d+|M4ROOT|MISC)(?:\s*-\s*Copy)?$/i
const DATED_TRIP_FOLDER_RE = /^\d{4}-?\d{2}-?\d{2}\s+\S/
const COPY_FOLDER_RE = /\s-\s*copy(?:\s*\(\d+\))?$/i

function scoreBundleCopy(b: MediaBundle): number {
  let score = 0
  if (DATED_TRIP_FOLDER_RE.test(b.folderName.trim())) score += 40
  else if (!GENERIC_CAMERA_FOLDER_RE.test(b.folderName.trim())) score += 25
  if (!COPY_FOLDER_RE.test(b.folderName.trim())) score += 15
  if (b.hasTrack) score += 4
  if (b.proxyPath) score += 2
  if (b.starred) score += 1
  return score
}

/**
 * Deduplicates bundles belonging to a Virtual Tag or Map POI by asset identity
 * (`baseName|dateKey|kind`), keeping the canonical copy (preferring organized
 * non-copy folders over raw DCIM / "- Copy" duplicates).
 */
export function dedupeBundlesByAsset(list: MediaBundle[]): MediaBundle[] {
  const bestBySig = new Map<string, MediaBundle>()
  const starredSigs = new Set<string>()
  const order: string[] = []

  for (const b of list) {
    const sig = `${b.baseName.trim().toLowerCase()}|${b.dateKey}|${b.kind}`
    if (b.starred) starredSigs.add(sig)
    const prev = bestBySig.get(sig)
    if (!prev) {
      bestBySig.set(sig, b)
      order.push(sig)
    } else if (scoreBundleCopy(b) > scoreBundleCopy(prev)) {
      bestBySig.set(sig, b)
    }
  }

  return order.map((sig) => {
    const chosen = bestBySig.get(sig)!
    return starredSigs.has(sig) && !chosen.starred ? { ...chosen, starred: true } : chosen
  })
}
