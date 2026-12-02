import fs from 'fs'
import exifr from 'exifr'
import type { Orientation } from '@shared/types'

export interface ParsedPhotoMeta {
  make?: string
  model?: string
  productName?: string
  cameraSerial?: string
  capturedAt?: string
  lat?: number
  lng?: number
  relAlt?: number
  absAlt?: number
  gimbalYaw?: number
  gimbalPitch?: number
  flightYaw?: number
  focalLength?: number
  iso?: number
  shutter?: string
  fnum?: number
  ev?: number
  width?: number
  height?: number
  orientation: Orientation
}

function formatShutter(expTime?: number): string | undefined {
  if (!expTime || expTime <= 0) return undefined
  if (expTime >= 1) return `${expTime.toFixed(1)}s`
  return `1/${Math.round(1 / expTime)}`
}

/**
 * Reads only the first 131 KB of a .JPG or .DNG file ONCE into a Buffer so both exifr
 * (avoiding Node 22+/26+ FileHandle.stat incompatibility) and DJI's embedded XMP parser
 * run in <1ms even on 125MB Hasselblad DNG files!
 */
async function readHeaderBuffer(filePath: string): Promise<Buffer> {
  const fh = await fs.promises.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(131072)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

function parseDjiXmpFromBuffer(buf: Buffer): Record<string, string> {
  const result: Record<string, string> = {}
  const text = buf.toString('utf8')
  if (!text.includes('drone-dji:')) return result

  const regex = /drone-dji:([A-Za-z0-9_]+)="([^"]+)"/g
  let m: RegExpExecArray | null
  while ((m = regex.exec(text)) !== null) {
    result[m[1]] = m[2]
  }
  return result
}

function normalizeDeviceName(productName?: string, make?: string, model?: string): string | undefined {
  if (productName) {
    const cleaned = productName.trim()
    if (/mavic\s*4\s*pro/i.test(cleaned) || /mavic4/i.test(cleaned)) return 'DJI Mavic 4 Pro'
    if (/mini\s*4\s*pro/i.test(cleaned)) return 'DJI Mini 4 Pro'
    if (/air\s*3s/i.test(cleaned)) return 'DJI Air 3S'
    if (/air\s*3/i.test(cleaned)) return 'DJI Air 3'
    if (/avata\s*2/i.test(cleaned)) return 'DJI Avata 2'
    if (/pocket\s*3/i.test(cleaned)) return 'DJI Osmo Pocket 3'
    return cleaned.startsWith('DJI') ? cleaned : `DJI ${cleaned}`
  }
  if (make || model) {
    const combined = `${make || ''} ${model || ''}`.trim()
    if (/L3D-100c/i.test(combined)) return 'DJI Mavic 4 Pro'
    return combined
  }
  return undefined
}

export async function parsePhotoMetadata(filePath: string): Promise<ParsedPhotoMeta> {
  const headerBuf = await readHeaderBuffer(filePath).catch(() => Buffer.alloc(0))
  const djiXmp = headerBuf.length > 0 ? parseDjiXmpFromBuffer(headerBuf) : {}
  const exifData =
    headerBuf.length > 0
      ? await exifr
          .parse(headerBuf, {
            tiff: true,
            exif: true,
            gps: true,
            xmp: false,
            translateValues: false
          })
          .catch(() => null)
      : null

  const lat = djiXmp.GpsLatitude
    ? Number(djiXmp.GpsLatitude)
    : typeof exifData?.latitude === 'number'
      ? exifData.latitude
      : undefined

  const lng = djiXmp.GpsLongitude
    ? Number(djiXmp.GpsLongitude)
    : typeof exifData?.longitude === 'number'
      ? exifData.longitude
      : undefined

  const validGps =
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)

  const absAlt = djiXmp.AbsoluteAltitude
    ? Number(djiXmp.AbsoluteAltitude)
    : typeof exifData?.GPSAltitude === 'number'
      ? exifData.GPSAltitude
      : undefined

  const relAlt = djiXmp.RelativeAltitude ? Number(djiXmp.RelativeAltitude) : undefined
  const gimbalYaw = djiXmp.GimbalYawDegree ? Number(djiXmp.GimbalYawDegree) : undefined
  const gimbalPitch = djiXmp.GimbalPitchDegree ? Number(djiXmp.GimbalPitchDegree) : undefined
  const flightYaw = djiXmp.FlightYawDegree ? Number(djiXmp.FlightYawDegree) : undefined

  // Focal length in 35mm equivalent matches DJI Mavic 4 Pro's 28mm / 70mm / 168mm cameras
  const focal35 = exifData?.FocalLengthIn35mmFormat || exifData?.FocalLength
  const focalLength = typeof focal35 === 'number' && focal35 > 0 ? Math.round(focal35) : undefined

  // Determine image dimensions & orientation (accounting for EXIF rotation 5,6,7,8)
  let width = exifData?.ExifImageWidth || exifData?.ImageWidth
  let height = exifData?.ExifImageHeight || exifData?.ImageHeight
  const exifOrient = exifData?.Orientation
  if (width && height && (exifOrient === 5 || exifOrient === 6 || exifOrient === 7 || exifOrient === 8)) {
    ;[width, height] = [height, width]
  }

  let orientation: Orientation = 'landscape'
  if (width && height) {
    if (height > width * 1.05) orientation = 'portrait'
    else if (Math.abs(width - height) <= width * 0.05) orientation = 'square'
  }

  let capturedAt: string | undefined
  if (exifData?.DateTimeOriginal instanceof Date) {
    capturedAt = exifData.DateTimeOriginal.toISOString()
  } else if (typeof exifData?.DateTimeOriginal === 'string') {
    capturedAt = exifData.DateTimeOriginal.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').replace(' ', 'T')
  }

  return {
    make: exifData?.Make,
    model: exifData?.Model,
    productName: normalizeDeviceName(djiXmp.ProductName, exifData?.Make, exifData?.Model),
    cameraSerial: djiXmp.CameraSerialNumber,
    capturedAt,
    lat: validGps ? lat : undefined,
    lng: validGps ? lng : undefined,
    relAlt: typeof relAlt === 'number' && Number.isFinite(relAlt) ? Number(relAlt.toFixed(2)) : undefined,
    absAlt: typeof absAlt === 'number' && Number.isFinite(absAlt) ? Number(absAlt.toFixed(2)) : undefined,
    gimbalYaw: typeof gimbalYaw === 'number' && Number.isFinite(gimbalYaw) ? Number(gimbalYaw.toFixed(1)) : undefined,
    gimbalPitch: typeof gimbalPitch === 'number' && Number.isFinite(gimbalPitch) ? Number(gimbalPitch.toFixed(1)) : undefined,
    flightYaw: typeof flightYaw === 'number' && Number.isFinite(flightYaw) ? Number(flightYaw.toFixed(1)) : undefined,
    focalLength,
    iso: typeof exifData?.ISO === 'number' ? exifData.ISO : undefined,
    shutter: formatShutter(exifData?.ExposureTime),
    fnum: typeof exifData?.FNumber === 'number' ? Number(exifData.FNumber.toFixed(1)) : undefined,
    ev: typeof exifData?.ExposureCompensation === 'number' ? Number(exifData.ExposureCompensation.toFixed(1)) : undefined,
    width,
    height,
    orientation
  }
}
