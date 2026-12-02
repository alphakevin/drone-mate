import fs from 'fs'
import type { TelemetryPoint } from '@shared/types'

export interface ParsedSrtResult {
  points: TelemetryPoint[] // downsampled ~1Hz for fast map rendering & scrubbing
  durationSec: number
  capturedAt?: string
  firstPoint?: TelemetryPoint
  maxRelAlt?: number
  maxAbsAlt?: number
  focalLength?: number
  iso?: number
  shutter?: string
  fnum?: number
  ev?: number
  colorMode?: string
}

const TIME_RE = /(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})/
const DATE_RE = /(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)/
const LAT_RE = /\[latitude:\s*(-?\d+(?:\.\d+)?)\]/i
const LNG_RE = /\[longitude:\s*(-?\d+(?:\.\d+)?)\]/i
const ALT_RE = /\[rel_alt:\s*(-?\d+(?:\.\d+)?)\s+abs_alt:\s*(-?\d+(?:\.\d+)?)\]/i
const SINGLE_ALT_RE = /\[altitude:\s*(-?\d+(?:\.\d+)?)\]/i
const ISO_RE = /\[iso:\s*(\d+)\]/i
const SHUTTER_RE = /\[shutter:\s*([^\]]+)\]/i
const FNUM_RE = /\[fnum:\s*(\d+(?:\.\d+)?)\]/i
const EV_RE = /\[ev:\s*(-?\d+(?:\.\d+)?)\]/i
const FOCAL_RE = /\[focal_len:\s*(\d+(?:\.\d+)?)\]/i
const COLOR_RE = /\[color_md:\s*([^\]]+)\]/i
const CT_RE = /\[ct:\s*(\d+)/i

function toSec(h: string, m: string, s: string, ms: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000
}

/**
 * High-speed streaming parser for DJI .SRT files (Mavic 4 Pro, Mini 4 Pro, Air 3S, etc.).
 * DJI records at 30-60fps (up to ~6,000-15,000 blocks per clip). We sample ~2Hz (every 0.5s)
 * plus always keep the first & last frame so tracks are silky smooth yet lightweight.
 */
export async function parseDjiSrt(srtPath: string, sampleIntervalSec = 0.5): Promise<ParsedSrtResult> {
  const raw = await fs.promises.readFile(srtPath, 'utf8')
  const blocks = raw.split(/\r?\n\r?\n/)

  const points: TelemetryPoint[] = []
  let lastSampledT = -999
  let durationSec = 0
  let capturedAt: string | undefined
  let maxRelAlt = -Infinity
  let maxAbsAlt = -Infinity
  let lastValidPoint: TelemetryPoint | undefined

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (!block || block.length < 20) continue

    const tMatch = TIME_RE.exec(block)
    if (!tMatch) continue

    const startT = toSec(tMatch[1], tMatch[2], tMatch[3], tMatch[4])
    const endT = toSec(tMatch[5], tMatch[6], tMatch[7], tMatch[8])
    if (endT > durationSec) durationSec = endT

    if (!capturedAt) {
      const dMatch = DATE_RE.exec(block)
      if (dMatch) {
        capturedAt = dMatch[1].replace(' ', 'T')
      }
    }

    const latM = LAT_RE.exec(block)
    const lngM = LNG_RE.exec(block)
    if (!latM || !lngM) continue

    const lat = Number(latM[1])
    const lng = Number(lngM[1])
    // Skip invalid 0,0 GPS lock frames
    if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) continue

    const altM = ALT_RE.exec(block)
    let relAlt = 0
    let absAlt = 0
    if (altM) {
      relAlt = Number(altM[1])
      absAlt = Number(altM[2])
    } else {
      const sAlt = SINGLE_ALT_RE.exec(block)
      if (sAlt) relAlt = Number(sAlt[1])
    }

    if (relAlt > maxRelAlt) maxRelAlt = relAlt
    if (absAlt > maxAbsAlt) maxAbsAlt = absAlt

    const isFirst = points.length === 0
    const isLast = i === blocks.length - 1
    const shouldSample = isFirst || isLast || startT - lastSampledT >= sampleIntervalSec

    const pt: TelemetryPoint = {
      t: Number(startT.toFixed(2)),
      lat,
      lng,
      relAlt: Number(relAlt.toFixed(2)),
      absAlt: Number(absAlt.toFixed(2))
    }

    if (shouldSample || !lastValidPoint) {
      const isoM = ISO_RE.exec(block)
      const shM = SHUTTER_RE.exec(block)
      const fnM = FNUM_RE.exec(block)
      const evM = EV_RE.exec(block)
      const flM = FOCAL_RE.exec(block)
      const cmM = COLOR_RE.exec(block)
      const ctM = CT_RE.exec(block)

      if (isoM) pt.iso = Number(isoM[1])
      if (shM) pt.shutter = shM[1].trim().replace(/\.0$/, '')
      if (fnM) pt.fnum = Number(fnM[1])
      if (evM) pt.ev = Number(evM[1])
      if (flM) pt.focalLen = Math.round(Number(flM[1]))
      if (cmM) pt.colorMd = cmM[1].trim()
      if (ctM) pt.ct = Number(ctM[1])
    }

    lastValidPoint = pt
    if (shouldSample) {
      points.push(pt)
      lastSampledT = startT
    }
  }

  // Ensure the final frame is included if it wasn't sampled
  if (lastValidPoint && points.length > 0 && points[points.length - 1].t !== lastValidPoint.t) {
    points.push(lastValidPoint)
  }

  const first = points[0]
  return {
    points,
    durationSec: Number(durationSec.toFixed(2)),
    capturedAt,
    firstPoint: first,
    maxRelAlt: Number.isFinite(maxRelAlt) ? Number(maxRelAlt.toFixed(2)) : undefined,
    maxAbsAlt: Number.isFinite(maxAbsAlt) ? Number(maxAbsAlt.toFixed(2)) : undefined,
    focalLength: first?.focalLen,
    iso: first?.iso,
    shutter: first?.shutter,
    fnum: first?.fnum,
    ev: first?.ev,
    colorMode: first?.colorMd
  }
}
