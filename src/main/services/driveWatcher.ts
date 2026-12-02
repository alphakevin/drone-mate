import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { parsePhotoMetadata } from './exifParser'
import type { DetectedDrive } from '@shared/types'

interface RawVolume {
  DeviceID: string
  VolumeName: string | null
  Size: number | null
  FreeSpace: number | null
}

/**
 * Inspects a mounted drive or directory to fingerprint whether it is a DJI TF card
 * (or GoPro / Insta360 / Sony shooting card). Strictly read-only!
 */
export async function fingerprintMediaDrive(
  rootPath: string,
  volumeLabel = '',
  totalBytes = 0,
  freeBytes = 0
): Promise<DetectedDrive | null> {
  const dcim = path.join(rootPath, 'DCIM')
  const privateM4 = path.join(rootPath, 'PRIVATE', 'M4ROOT')

  if (!fs.existsSync(dcim) && !fs.existsSync(privateM4)) {
    return null
  }

  const mediaDirs: string[] = []
  let deviceBrand = 'Camera'
  let deviceModel = volumeLabel || 'Shooting Device'
  let cameraSerial: string | undefined
  let signatureReason = 'DCIM structure detected'

  if (fs.existsSync(dcim)) {
    let entries: fs.Dirent[] = []
    try {
      entries = await fs.promises.readdir(dcim, { withFileTypes: true })
    } catch {
      return null
    }

    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name)
    const djiDirs = dirs.filter((d) =>
      /^(DJI_\d+|100MEDIA|PANORAMA|HYPERLAPSE)$/i.test(d)
    )
    const goproDirs = dirs.filter((d) => /^\d{3}GOPRO$/i.test(d))
    const instaDirs = dirs.filter((d) => /^Camera\d+$/i.test(d))

    if (djiDirs.length > 0) {
      deviceBrand = 'DJI'
      deviceModel = 'DJI Drone'
      signatureReason = `Matched DJI TF card signature: DCIM\\${djiDirs.slice(0, 3).join(', ')}`
      djiDirs.forEach((d) => mediaDirs.push(path.join(dcim, d)))

      // Inspect first .JPG or .DNG to read exact drone-dji:ProductName + CameraSerialNumber!
      for (const d of djiDirs) {
        const subPath = path.join(dcim, d)
        const files = await fs.promises.readdir(subPath).catch(() => [] as string[])
        const samplePhoto = files.find((f) => /\.(jpe?g|dng)$/i.test(f))
        if (samplePhoto) {
          const meta = await parsePhotoMetadata(path.join(subPath, samplePhoto)).catch(() => null)
          if (meta?.productName) {
            deviceModel = meta.productName
            cameraSerial = meta.cameraSerial
            signatureReason = `DJI XMP Verified: ${meta.productName}${meta.cameraSerial ? ` (SN: ${meta.cameraSerial})` : ''}`
            break
          }
        }
        // Or verify .SRT/.LRF sidecars
        if (files.some((f) => /\.(lrf|srt)$/i.test(f))) {
          signatureReason = `DJI DCIM\\${d} with .LRF/.SRT telemetry sidecars`
        }
      }
    } else if (goproDirs.length > 0) {
      deviceBrand = 'GoPro'
      deviceModel = 'GoPro Action Cam'
      signatureReason = `Matched GoPro signature: DCIM\\${goproDirs[0]}`
      goproDirs.forEach((d) => mediaDirs.push(path.join(dcim, d)))
    } else if (instaDirs.length > 0) {
      deviceBrand = 'Insta360'
      deviceModel = 'Insta360 Camera'
      signatureReason = `Matched Insta360 signature: DCIM\\${instaDirs[0]}`
      instaDirs.forEach((d) => mediaDirs.push(path.join(dcim, d)))
    } else {
      // Generic camera DCIM
      dirs.forEach((d) => mediaDirs.push(path.join(dcim, d)))
    }
  } else if (fs.existsSync(privateM4)) {
    deviceBrand = 'Sony'
    deviceModel = 'Sony Camera'
    signatureReason = 'Matched Sony PRIVATE\\M4ROOT signature'
    mediaDirs.push(privateM4)
  }

  if (mediaDirs.length === 0) return null

  return {
    driveLetter: rootPath,
    volumeLabel: volumeLabel || path.basename(rootPath),
    totalBytes,
    freeBytes,
    deviceBrand,
    deviceModel,
    cameraSerial,
    signatureReason,
    mediaDirs
  }
}

/**
 * Lightweight Windows removable drive watcher using PowerShell CIM (`Win32_LogicalDisk`, DriveType=2).
 * Zero native C++ dependencies and notifies the renderer immediately when a drone TF card is connected!
 */
export class DriveWatcherService {
  private timer: NodeJS.Timeout | null = null
  private knownDrives = new Map<string, DetectedDrive>()
  private polling = false

  constructor(
    private onDriveDetected: (drive: DetectedDrive) => void,
    private onDrivesChanged: (drives: DetectedDrive[]) => void
  ) {}

  public start(): void {
    if (this.timer) return
    void this.poll()
    this.timer = setInterval(() => void this.poll(), 3500)
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  public getConnectedDrives(): DetectedDrive[] {
    return Array.from(this.knownDrives.values())
  }

  private queryRemovableVolumes(): Promise<RawVolume[]> {
    return new Promise((resolve) => {
      if (process.platform !== 'win32') {
        resolve([])
        return
      }
      const cmd =
        'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object DeviceID,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress'
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout: 3000 }, (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve([])
          return
        }
        try {
          const parsed = JSON.parse(stdout.trim())
          const arr = Array.isArray(parsed) ? parsed : [parsed]
          resolve(arr)
        } catch {
          resolve([])
        }
      })
    })
  }

  public async poll(): Promise<void> {
    if (this.polling) return
    this.polling = true
    try {
      const volumes = await this.queryRemovableVolumes()
      const currentKeys = new Set<string>()
      let changed = false

      for (const vol of volumes) {
        if (!vol.DeviceID) continue
        const root = vol.DeviceID.endsWith('\\') ? vol.DeviceID : `${vol.DeviceID}\\`
        currentKeys.add(root)

        if (!this.knownDrives.has(root)) {
          const detected = await fingerprintMediaDrive(
            root,
            vol.VolumeName || '',
            Number(vol.Size || 0),
            Number(vol.FreeSpace || 0)
          )
          if (detected) {
            this.knownDrives.set(root, detected)
            changed = true
            this.onDriveDetected(detected)
          }
        }
      }

      // Remove unplugged drives
      for (const key of Array.from(this.knownDrives.keys())) {
        if (!currentKeys.has(key)) {
          this.knownDrives.delete(key)
          changed = true
        }
      }

      if (changed) {
        this.onDrivesChanged(this.getConnectedDrives())
      }
    } finally {
      this.polling = false
    }
  }
}
