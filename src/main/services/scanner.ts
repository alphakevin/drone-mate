import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { parseDjiSrt } from './srtParser'
import { parsePhotoMetadata } from './exifParser'
import { mergeAutoVirtualTagBundles, resolveBundlePoiKey } from './poiKey'
import type {
  LibraryRoot,
  MediaBundle,
  Orientation,
  ScanProgressEvent,
  SidecarFile,
  TelemetryPoint
} from '@shared/types'

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.insv'])
const PROXY_EXTS = new Set(['.lrf'])
const TELEMETRY_EXTS = new Set(['.srt'])
const PHOTO_JPG_EXTS = new Set(['.jpg', '.jpeg'])
const PHOTO_RAW_EXTS = new Set(['.dng', '.arw', '.cr3', '.nef'])
const META_EXTS = new Set(['.html', '.thm'])

const DJI_FILENAME_DATE_RE = /(?:DJI|PANO|HYPER)_(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/i
const FOLDER_DATE_RE = /^(\d{8})\b/

function hashId(input: string): string {
  return crypto.createHash('sha1').update(input.toLowerCase()).digest('hex').slice(0, 16)
}

function extractDateFromFilename(baseName: string, folderName: string, mtime: Date): { capturedAt: string; dateKey: string } {
  const m = DJI_FILENAME_DATE_RE.exec(baseName)
  if (m) {
    const [, y, mo, d, h, mi, s] = m
    return {
      capturedAt: `${y}-${mo}-${d}T${h}:${mi}:${s}`,
      dateKey: `${y}${mo}${d}`
    }
  }
  const fm = FOLDER_DATE_RE.exec(folderName)
  const iso = mtime.toISOString()
  return {
    capturedAt: iso,
    dateKey: fm ? fm[1] : iso.slice(0, 10).replace(/-/g, '')
  }
}

/**
 * Pure-JS ultra-fast MP4/LRF track header (`tkhd`) reader.
 * Reads display width, height, and rotation matrix (90°/270° vertical videos) without spawning ffprobe!
 */
async function probeMp4Dimensions(filePath: string): Promise<{ width?: number; height?: number; orientation: Orientation }> {
  const fh = await fs.promises.open(filePath, 'r')
  try {
    const stat = await fh.stat()
    const fileSize = stat.size

    // Scan top-level atoms to locate `moov` (can be at start or end of MP4/LRF)
    let offset = 0
    let moovOffset = -1
    let moovSize = 0
    const header = Buffer.alloc(16)

    while (offset + 8 <= fileSize) {
      const { bytesRead } = await fh.read(header, 0, 16, offset)
      if (bytesRead < 8) break
      let atomSize = header.readUInt32BE(0)
      const atomType = header.toString('ascii', 4, 8)
      if (atomSize === 1 && bytesRead >= 16) {
        atomSize = Number(header.readBigUInt64BE(8))
      } else if (atomSize === 0) {
        atomSize = fileSize - offset
      }
      if (atomSize < 8) break
      if (atomType === 'moov') {
        moovOffset = offset
        moovSize = Math.min(atomSize, 4 * 1024 * 1024) // cap at 4MB read
        break
      }
      offset += atomSize
    }

    if (moovOffset < 0 || moovSize <= 0) return { orientation: 'landscape' }

    const moovBuf = Buffer.alloc(moovSize)
    await fh.read(moovBuf, 0, moovSize, moovOffset)

    // Find every `tkhd` atom inside `moov` and pick the first video track (width > 0 && height > 0)
    let idx = 0
    while ((idx = moovBuf.indexOf('tkhd', idx)) !== -1) {
      const boxStart = idx - 4
      if (boxStart >= 0 && boxStart + 92 <= moovBuf.length) {
        const version = moovBuf[boxStart + 8]
        // tkhd offsets: v0 -> matrix at +48 (36 bytes), width at +84, height at +88
        //               v1 -> matrix at +60 (36 bytes), width at +96, height at +100
        const matrixOff = version === 1 ? boxStart + 60 : boxStart + 48
        const dimOff = version === 1 ? boxStart + 96 : boxStart + 84
        if (dimOff + 8 <= moovBuf.length) {
          let width = moovBuf.readUInt32BE(dimOff) >> 16
          let height = moovBuf.readUInt32BE(dimOff + 4) >> 16
          if (width > 0 && height > 0) {
            // Check 3x3 fixed-point 16.16 rotation matrix (a, b, _, c, d, _)
            const a = moovBuf.readInt32BE(matrixOff) / 65536
            const b = moovBuf.readInt32BE(matrixOff + 4) / 65536
            const isRotated90 = Math.abs(a) < 0.1 && Math.abs(b) > 0.9
            if (isRotated90) {
              ;[width, height] = [height, width]
            }
            let orientation: Orientation = 'landscape'
            if (height > width * 1.05) orientation = 'portrait'
            else if (Math.abs(width - height) <= width * 0.05) orientation = 'square'
            return { width, height, orientation }
          }
        }
      }
      idx += 4
    }
  } catch {
    // ignore malformed mp4
  } finally {
    await fh.close()
  }
  return { orientation: 'landscape' }
}

export function isSupportedMediaFile(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase()
  return (
    VIDEO_EXTS.has(ext) ||
    PROXY_EXTS.has(ext) ||
    TELEMETRY_EXTS.has(ext) ||
    PHOTO_JPG_EXTS.has(ext) ||
    PHOTO_RAW_EXTS.has(ext) ||
    META_EXTS.has(ext)
  )
}

/**
 * Fast read-only pre-count of all supported media files under a directory tree
 * so progress indicators can accurately display `processed / total scanned`.
 */
export async function countMediaFiles(dirPath: string): Promise<number> {
  if (!fs.existsSync(dirPath)) return 0
  let count = 0
  async function walk(p: string): Promise<void> {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(p, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== '$RECYCLE.BIN' && entry.name !== 'System Volume Information') {
          await walk(path.join(p, entry.name))
        }
      } else if (entry.isFile() && isSupportedMediaFile(entry.name)) {
        count++
      }
    }
  }
  await walk(dirPath)
  return count
}

/**
 * Strictly read-only directory walker & DJI/multi-device bundle indexer.
 * Never creates, modifies, or deletes any file in scanned media roots.
 */
export async function scanLibraryRoot(
  root: LibraryRoot,
  onProgress?: (ev: ScanProgressEvent) => void,
  precomputedTotalFiles?: number
): Promise<{ bundles: MediaBundle[]; tracks: Map<string, TelemetryPoint[]> }> {
  const bundles: MediaBundle[] = []
  const tracks = new Map<string, TelemetryPoint[]>()
  let scannedFiles = 0
  let lastEmitTs = 0

  if (!fs.existsSync(root.path)) {
    return { bundles, tracks }
  }

  const totalFiles = precomputedTotalFiles ?? (await countMediaFiles(root.path))
  const emitProgress = (currentFile?: string, force = false): void => {
    if (!onProgress) return
    const now = Date.now()
    if (!force && now - lastEmitTs < 60) return
    lastEmitTs = now
    onProgress({
      rootId: root.id,
      rootPath: root.path,
      scannedFiles,
      totalFiles: Math.max(totalFiles, scannedFiles),
      indexedBundles: bundles.length,
      currentFile,
      status: 'scanning'
    })
  }
  emitProgress(undefined, true)

  // Detect default device name from root label/path
  const defaultDevice = root.deviceName || root.label || 'DJI Drone'

  async function walkDir(dirPath: string): Promise<void> {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
    } catch {
      return
    }

    const dirName = path.basename(dirPath)
    const parentName = path.basename(path.dirname(dirPath)).toUpperCase()

    // Special handling for DJI PANORAMA/001_xxxx and HYPERLAPSE/001_xxxx sub-folders:
    // Collapse an entire sequence folder of 20-300 source JPGs into 1 clean logical MediaBundle!
    if ((parentName === 'PANORAMA' || parentName === 'HYPERLAPSE') && /^\d+_\d+/.test(dirName)) {
      const jpgs = entries
        .filter((e) => e.isFile() && PHOTO_JPG_EXTS.has(path.extname(e.name).toLowerCase()))
        .map((e) => path.join(dirPath, e.name))
        .sort()

      if (jpgs.length > 0) {
        scannedFiles += jpgs.length
        emitProgress(`${parentName}/${dirName}`)
        const firstJpg = jpgs[0]
        const stat = await fs.promises.stat(firstJpg)
        const meta = await parsePhotoMetadata(firstJpg)
        const kind = parentName === 'PANORAMA' ? 'panorama' : 'hyperlapse'
        const bundleId = hashId(`${root.id}|${dirPath}`)
        const dateFallback = extractDateFromFilename(dirName, parentName, stat.mtime)
        const capturedAt = meta.capturedAt || dateFallback.capturedAt
        const dateKey = capturedAt.slice(0, 10).replace(/-/g, '')

        // For HYPERLAPSE, sample up to 20 frames across the folder to plot the hyperlapse flight path!
        const seqPoints: TelemetryPoint[] = []
        if (kind === 'hyperlapse' && jpgs.length >= 2) {
          const step = Math.max(1, Math.floor(jpgs.length / 20))
          for (let i = 0; i < jpgs.length; i += step) {
            const pm = i === 0 ? meta : await parsePhotoMetadata(jpgs[i])
            if (typeof pm.lat === 'number' && typeof pm.lng === 'number') {
              seqPoints.push({
                t: seqPoints.length,
                lat: pm.lat,
                lng: pm.lng,
                relAlt: pm.relAlt ?? 0,
                absAlt: pm.absAlt ?? 0,
                focalLen: pm.focalLength
              })
            }
          }
          if (seqPoints.length > 1) tracks.set(bundleId, seqPoints)
        }

        let totalSize = 0
        for (const f of jpgs) {
          const s = await fs.promises.stat(f).catch(() => null)
          if (s) totalSize += s.size
        }

        const seqFolderPath = path.dirname(dirPath)
        const seqDeviceName = meta.productName || defaultDevice
        const seqPoiKey = resolveBundlePoiKey({
          folderPath: seqFolderPath,
          folderName: parentName,
          dateKey,
          deviceName: seqDeviceName,
          lat: meta.lat,
          lng: meta.lng
        })

        bundles.push({
          id: bundleId,
          rootId: root.id,
          folderPath: seqFolderPath,
          folderName: parentName,
          baseName: `${parentName}_${dirName}`,
          kind,
          deviceName: seqDeviceName,
          cameraSerial: meta.cameraSerial,
          masterPath: firstJpg,
          proxyPath: firstJpg,
          sidecars: [{ ext: `${jpgs.length} JPGs`, path: dirPath, size: totalSize, role: 'jpg' }],
          totalSize,
          capturedAt,
          dateKey,
          width: meta.width,
          height: meta.height,
          orientation: meta.orientation,
          focalLength: meta.focalLength,
          iso: meta.iso,
          shutter: meta.shutter,
          fnum: meta.fnum,
          ev: meta.ev,
          lat: meta.lat,
          lng: meta.lng,
          relAlt: meta.relAlt,
          absAlt: meta.absAlt,
          gimbalYaw: meta.gimbalYaw,
          gimbalPitch: meta.gimbalPitch,
          flightYaw: meta.flightYaw,
          hasTrack: seqPoints.length > 1,
          trackPointsCount: seqPoints.length,
          starred: false,
          poiKey: seqPoiKey
        })
      }
      return
    }

    // Group files in current directory by main base name (e.g. DJI_20261024120056_0037_D)
    const groups = new Map<string, Array<{ fullPath: string; ext: string; size: number; mtime: Date }>>()
    const subdirs: string[] = []

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name)
      if (entry.isDirectory()) {
        // Skip duplicate backup folders like "DJI_001 - Copy" only if needed? No, keep visible in Explorer tree!
        if (!entry.name.startsWith('.') && entry.name !== '$RECYCLE.BIN' && entry.name !== 'System Volume Information') {
          subdirs.push(fullPath)
        }
        continue
      }
      if (!entry.isFile()) continue
      if (!isSupportedMediaFile(entry.name)) continue

      const ext = path.extname(entry.name).toLowerCase()
      const baseName = path.basename(entry.name, path.extname(entry.name))
      const stat = await fs.promises.stat(fullPath).catch(() => null)
      if (!stat) continue

      const arr = groups.get(baseName) || []
      arr.push({ fullPath, ext, size: stat.size, mtime: stat.mtime })
      groups.set(baseName, arr)
    }

    // Convert each file group into an atomic MediaBundle
    for (const [baseName, files] of groups.entries()) {
      scannedFiles += files.length
      emitProgress(baseName)
      const videoFile = files.find((f) => VIDEO_EXTS.has(f.ext))
      const proxyFile = files.find((f) => PROXY_EXTS.has(f.ext))
      const srtFile = files.find((f) => TELEMETRY_EXTS.has(f.ext))
      const jpgFile = files.find((f) => PHOTO_JPG_EXTS.has(f.ext))
      const rawFile = files.find((f) => PHOTO_RAW_EXTS.has(f.ext))

      // Skip orphan metadata-only groups (like standalone .html without media)
      if (!videoFile && !proxyFile && !jpgFile && !rawFile) continue

      const isVideo = Boolean(videoFile || proxyFile)
      const master = videoFile || proxyFile || jpgFile || rawFile!
      const bundleId = hashId(`${root.id}|${dirPath}|${baseName}`)

      const sidecars: SidecarFile[] = files.map((f) => {
        let role: SidecarFile['role'] = 'meta'
        if (VIDEO_EXTS.has(f.ext)) role = 'master'
        else if (PROXY_EXTS.has(f.ext)) role = 'proxy'
        else if (TELEMETRY_EXTS.has(f.ext)) role = 'telemetry'
        else if (PHOTO_RAW_EXTS.has(f.ext)) role = 'raw'
        else if (PHOTO_JPG_EXTS.has(f.ext)) role = 'jpg'
        return { ext: f.ext.toUpperCase(), path: f.fullPath, size: f.size, role }
      })

      const totalSize = files.reduce((acc, f) => acc + f.size, 0)
      const fallbackDate = extractDateFromFilename(baseName, dirName, master.mtime)

      let capturedAt = fallbackDate.capturedAt
      let dateKey = fallbackDate.dateKey
      let deviceName = defaultDevice
      let cameraSerial: string | undefined
      let durationSec: number | undefined
      let width: number | undefined
      let height: number | undefined
      let orientation: Orientation = 'landscape'
      let focalLength: number | undefined
      let iso: number | undefined
      let shutter: string | undefined
      let fnum: number | undefined
      let ev: number | undefined
      let colorMode: string | undefined
      let lat: number | undefined
      let lng: number | undefined
      let relAlt: number | undefined
      let absAlt: number | undefined
      let gimbalYaw: number | undefined
      let gimbalPitch: number | undefined
      let flightYaw: number | undefined
      let trackPointsCount = 0

      if (isVideo) {
        // 1. Parse .SRT flight telemetry if present
        if (srtFile) {
          const srt = await parseDjiSrt(srtFile.fullPath).catch(() => null)
          if (srt) {
            durationSec = srt.durationSec
            if (srt.capturedAt) {
              capturedAt = srt.capturedAt
              dateKey = srt.capturedAt.slice(0, 10).replace(/-/g, '')
            }
            if (srt.firstPoint) {
              lat = srt.firstPoint.lat
              lng = srt.firstPoint.lng
              relAlt = srt.firstPoint.relAlt
              absAlt = srt.firstPoint.absAlt
            }
            focalLength = srt.focalLength
            iso = srt.iso
            shutter = srt.shutter
            fnum = srt.fnum
            ev = srt.ev
            colorMode = srt.colorMode
            if (srt.points.length > 0) {
              tracks.set(bundleId, srt.points)
              trackPointsCount = srt.points.length
            }
          }
        }
        // 2. Fast MP4/LRF track-header probe for exact vertical vs horizontal orientation
        const dimTarget = proxyFile?.fullPath || videoFile?.fullPath
        if (dimTarget) {
          const dims = await probeMp4Dimensions(dimTarget)
          width = dims.width
          height = dims.height
          orientation = dims.orientation
        }
      } else {
        // Photo (.JPG / .DNG): fast header EXIF + DJI XMP extraction
        const photoSrc = jpgFile?.fullPath || rawFile!.fullPath
        const meta = await parsePhotoMetadata(photoSrc)
        if (meta.productName) deviceName = meta.productName
        cameraSerial = meta.cameraSerial
        if (meta.capturedAt) {
          capturedAt = meta.capturedAt
          dateKey = meta.capturedAt.slice(0, 10).replace(/-/g, '')
        }
        width = meta.width
        height = meta.height
        orientation = meta.orientation
        focalLength = meta.focalLength
        iso = meta.iso
        shutter = meta.shutter
        fnum = meta.fnum
        ev = meta.ev
        lat = meta.lat
        lng = meta.lng
        relAlt = meta.relAlt
        absAlt = meta.absAlt
        gimbalYaw = meta.gimbalYaw
        gimbalPitch = meta.gimbalPitch
        flightYaw = meta.flightYaw
      }

      // Compute canonical POI key representing the folder or Virtual Tag (not individual shooting spots)
      const poiKey = resolveBundlePoiKey({
        folderPath: dirPath,
        folderName: dirName,
        dateKey,
        deviceName,
        lat,
        lng
      })

      bundles.push({
        id: bundleId,
        rootId: root.id,
        folderPath: dirPath,
        folderName: dirName,
        baseName,
        kind: isVideo ? 'video' : 'photo',
        deviceName,
        cameraSerial,
        masterPath: master.fullPath,
        proxyPath: isVideo ? proxyFile?.fullPath : jpgFile?.fullPath,
        srtPath: srtFile?.fullPath,
        sidecars,
        totalSize,
        capturedAt,
        dateKey,
        durationSec,
        width,
        height,
        orientation,
        focalLength,
        iso,
        shutter,
        fnum,
        ev,
        colorMode,
        lat,
        lng,
        relAlt,
        absAlt,
        gimbalYaw,
        gimbalPitch,
        flightYaw,
        hasTrack: trackPointsCount > 1,
        trackPointsCount,
        starred: false,
        poiKey
      })
    }

    emitProgress(dirName, true)

    for (const sub of subdirs) {
      await walkDir(sub)
    }
  }

  await walkDir(root.path)

  // Merge nearby same-day positions in raw camera folders into unified Virtual Tags
  mergeAutoVirtualTagBundles(bundles)

  if (onProgress) {
    onProgress({
      rootId: root.id,
      rootPath: root.path,
      scannedFiles,
      totalFiles: Math.max(totalFiles, scannedFiles),
      indexedBundles: bundles.length,
      status: 'done'
    })
  }

  return { bundles, tracks }
}

/**
 * Fast non-recursive rescan of a single folder (used when a source file is deleted or modified
 * so the UI refreshes immediately without re-scanning the entire library).
 */
export async function scanSingleFolder(
  root: LibraryRoot,
  folderPath: string
): Promise<{ bundles: MediaBundle[]; tracks: Map<string, TelemetryPoint[]> }> {
  if (!fs.existsSync(folderPath)) {
    return { bundles: [], tracks: new Map() }
  }
  const { bundles, tracks } = await scanLibraryRoot({
    ...root,
    path: folderPath
  })
  const normFolder = path.resolve(folderPath).toLowerCase()
  const directBundles = bundles.filter((b) => path.resolve(b.folderPath).toLowerCase() === normFolder)
  const directTracks = new Map<string, TelemetryPoint[]>()
  for (const b of directBundles) {
    const t = tracks.get(b.id)
    if (t) directTracks.set(b.id, t)
  }
  return { bundles: directBundles, tracks: directTracks }
}
