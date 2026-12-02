import fs from 'fs'
import { execFile } from 'child_process'
import ffmpegPath from 'ffmpeg-static'
import type { TelemetryPoint } from '@shared/types'

export interface DjmdAttitudeSample {
  frameIndex: number
  gimbalYaw: number
  gimbalPitch: number
  flightYaw?: number
}

function resolveFfmpeg(): string | null {
  if (!ffmpegPath) return null
  const unpacked = ffmpegPath.replace('app.asar', 'app.asar.unpacked')
  if (fs.existsSync(unpacked)) return unpacked
  if (fs.existsSync(ffmpegPath)) return ffmpegPath
  return null
}

function readVarint(b: Buffer, pos: number): [bigint, number] {
  let val = 0n
  let shift = 0n
  while (pos < b.length) {
    const byte = BigInt(b[pos++])
    val |= (byte & 0x7fn) << shift
    if ((byte & 0x80n) === 0n) break
    shift += 7n
    if (shift > 70n) break
  }
  return [val, pos]
}

function toSigned64(u: bigint): number {
  return u >= 1n << 63n ? Number(u - (1n << 64n)) : Number(u)
}

interface ProtoField {
  f: number
  w: number
  v?: bigint
  f32?: number
  f64?: number
  sub?: Buffer
}

function parseFields(b: Buffer, start: number, end: number): ProtoField[] {
  let p = start
  const out: ProtoField[] = []
  while (p < end) {
    const [tag, np] = readVarint(b, p)
    p = np
    const f = Number(tag >> 3n)
    const w = Number(tag & 7n)
    if (f <= 0 || f > 1000) break
    if (w === 0) {
      const [v, np2] = readVarint(b, p)
      p = np2
      out.push({ f, w, v })
    } else if (w === 5) {
      if (p + 4 > end) break
      out.push({ f, w, f32: b.readFloatLE(p) })
      p += 4
    } else if (w === 1) {
      if (p + 8 > end) break
      out.push({ f, w, f64: b.readDoubleLE(p) })
      p += 8
    } else if (w === 2) {
      const [lenBig, np2] = readVarint(b, p)
      p = np2
      const len = Number(lenBig)
      if (len < 0 || p + len > end) break
      out.push({ f, w, sub: b.subarray(p, p + len) })
      p += len
    } else {
      break
    }
  }
  return out
}

/**
 * Extracts real per-frame camera gimbal yaw & pitch from DJI's embedded `djmd` protobuf track
 * (dvtm_Mavic4.proto / dvtm_*.proto) inside .LRF or .MP4 files.
 */
export async function extractDjmdGimbalAngles(videoPath: string): Promise<{
  fps: number
  samples: DjmdAttitudeSample[]
} | null> {
  const ffmpeg = resolveFfmpeg()
  if (!ffmpeg || !fs.existsSync(videoPath)) return null

  const buf = await new Promise<Buffer | null>((resolve) => {
    execFile(
      ffmpeg,
      ['-v', 'error', '-i', videoPath, '-map', '0:d:0', '-f', 'data', '-'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 15000 },
      (err, stdout) => {
        if (err || !stdout || stdout.length < 64) {
          resolve(null)
          return
        }
        resolve(stdout as Buffer)
      }
    )
  })

  if (!buf) return null

  const top = parseFields(buf, 0, buf.length)
  let fps = 59.94

  // Read video stream FPS from F2 -> F3 -> F3 if present
  const f2 = top.find((x) => x.f === 2 && x.sub)
  if (f2?.sub) {
    const f2Kids = parseFields(f2.sub, 0, f2.sub.length)
    const videoMeta = f2Kids.find((x) => x.f === 3 && x.sub)
    if (videoMeta?.sub) {
      const vmKids = parseFields(videoMeta.sub, 0, videoMeta.sub.length)
      const fpsField = vmKids.find((x) => x.f === 3 && typeof x.f32 === 'number')
      if (fpsField?.f32 && fpsField.f32 > 1 && fpsField.f32 <= 240) {
        fps = fpsField.f32
      }
    }
  }

  const samples: DjmdAttitudeSample[] = []
  let frameIndex = 0

  for (const msg of top) {
    if (msg.f !== 3 || !msg.sub) continue
    const kids = parseFields(msg.sub, 0, msg.sub.length)
    const drone = kids.find((k) => k.f === 3 && k.sub)
    const gimbal = kids.find((k) => k.f === 4 && k.sub)

    let gimbalYaw: number | undefined
    let gimbalPitch: number | undefined
    let flightYaw: number | undefined

    if (gimbal?.sub) {
      const gKids = parseFields(gimbal.sub, 0, gimbal.sub.length)
      // Primary: Euler angles in tenths of a degree (F3 -> F1=pitch, F2=roll, F3=yaw)
      const eul = gKids.find((k) => k.f === 3 && k.sub)
      if (eul?.sub) {
        let gp = 0
        let gy = 0
        for (const e of parseFields(eul.sub, 0, eul.sub.length)) {
          if (e.f === 1 && e.v !== undefined) gp = toSigned64(e.v) / 10
          if (e.f === 3 && e.v !== undefined) gy = toSigned64(e.v) / 10
        }
        gimbalPitch = Number(gp.toFixed(1))
        gimbalYaw = Number(gy.toFixed(1))
      } else {
        // Fallback: Quaternion (F4 -> w, x, y, z)
        const quat = gKids.find((k) => k.f === 4 && k.sub)
        if (quat?.sub) {
          let w = 1, x = 0, y = 0, z = 0
          for (const q of parseFields(quat.sub, 0, quat.sub.length)) {
            if (q.f === 1 && q.f32 !== undefined) w = q.f32
            if (q.f === 2 && q.f32 !== undefined) x = q.f32
            if (q.f === 3 && q.f32 !== undefined) y = q.f32
            if (q.f === 4 && q.f32 !== undefined) z = q.f32
          }
          const yawRad = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
          const sinP = Math.max(-1, Math.min(1, 2 * (w * y - z * x)))
          const pitchRad = Math.asin(sinP)
          gimbalYaw = Number(((yawRad * 180) / Math.PI).toFixed(1))
          gimbalPitch = Number(((pitchRad * 180) / Math.PI).toFixed(1))
        }
      }
    }

    if (drone?.sub) {
      const dKids = parseFields(drone.sub, 0, drone.sub.length)
      const dEul = dKids.find((k) => k.f === 3 && k.sub)
      if (dEul?.sub) {
        const yField = parseFields(dEul.sub, 0, dEul.sub.length).find((e) => e.f === 3 && e.v !== undefined)
        if (yField?.v !== undefined) {
          flightYaw = Number((toSigned64(yField.v) / 10).toFixed(1))
        }
      }
    }

    if (gimbalYaw !== undefined && gimbalPitch !== undefined) {
      samples.push({ frameIndex, gimbalYaw, gimbalPitch, flightYaw })
    }
    frameIndex++
  }

  return samples.length > 0 ? { fps, samples } : null
}

function wrapAngle180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180
  if (d <= -180) d += 360
  return d
}

/**
 * Merges extracted per-frame `djmd` gimbal angles into an existing SRT TelemetryPoint track.
 *
 * IMPORTANT DJI IMU FIX:
 * On DJI Mavic/Air/Mini drones, `flightYaw` is fused by the main flight controller's GNSS + IMU + WMM
 * EKF (True North), whereas raw `gimbalYaw` can carry a constant per-flight magnetometer/declination
 * bias (e.g. -5° at Hukou Waterfall, -49° near iron-rich volcanic rock at Muji Volcano).
 * When the gimbal is in follow mode (nearly constant offset from flightYaw), we subtract the median
 * gimbal bias so the camera angle preserves smooth gimbal stabilization while locked to True North!
 */
export function mergeDjmdIntoTrack(
  points: TelemetryPoint[],
  djmd: { fps: number; samples: DjmdAttitudeSample[] }
): TelemetryPoint[] {
  if (points.length === 0 || djmd.samples.length === 0) return points
  const totalDur = Math.max(0.1, points[points.length - 1].t)
  const lastIdx = djmd.samples.length - 1

  // Compute median (gimbalYaw - flightYaw) bias across samples that have both
  const diffs: number[] = []
  for (let i = 0; i < djmd.samples.length; i += Math.max(1, Math.floor(djmd.samples.length / 120))) {
    const s = djmd.samples[i]
    if (typeof s.flightYaw === 'number') {
      diffs.push(wrapAngle180(s.gimbalYaw - s.flightYaw))
    }
  }

  let gimbalBiasDeg = 0
  if (diffs.length >= 3) {
    const sorted = [...diffs].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    // Verify spread around median (follow-mode gimbal has low spread < 15°; 360° independent turret has wide spread)
    const p10 = sorted[Math.floor(sorted.length * 0.1)]
    const p90 = sorted[Math.floor(sorted.length * 0.9)]
    if (Math.abs(p90 - p10) < 15) {
      gimbalBiasDeg = median
    }
  }

  return points.map((pt) => {
    const approxIdx = Math.round(pt.t * djmd.fps)
    const idx =
      approxIdx <= lastIdx
        ? Math.max(0, approxIdx)
        : Math.max(0, Math.min(lastIdx, Math.round((pt.t / totalDur) * lastIdx)))
    const s = djmd.samples[idx]
    const calibratedYaw = Number(wrapAngle180(s.gimbalYaw - gimbalBiasDeg).toFixed(1))
    return {
      ...pt,
      gimbalYaw: calibratedYaw,
      gimbalPitch: s.gimbalPitch,
      flightYaw: s.flightYaw,
      yawCalibrated: true
    }
  })
}
