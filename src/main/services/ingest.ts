import fs from 'fs'
import path from 'path'
import { countMediaFiles, scanLibraryRoot } from './scanner'
import { fingerprintMediaDrive } from './driveWatcher'
import { haversineKm, type GeocoderService } from './geocoder'
import { AUTO_VIRTUAL_TAG_MERGE_RADIUS_KM } from './poiKey'
import { formatIsoDate, type CatalogService } from './catalog'
import type { SettingsService } from './settings'
import type {
  IngestClusterPreview,
  IngestProgressEvent,
  IngestRequest,
  IngestScanProgressEvent,
  IngestScanResult,
  MediaBundle,
  OrganizationMode
} from '@shared/types'

interface PendingCluster {
  id: string
  dateKey: string
  suggestedName: string
  lat?: number
  lng?: number
  newBundles: MediaBundle[]
  duplicateCount: number
  totalBytes: number
}

export class IngestService {
  // Keep latest scan in memory keyed by drive path so executeIngest knows exact bundle files
  private lastScans = new Map<string, { clusters: PendingCluster[]; deviceModel: string }>()

  constructor(
    private catalog: CatalogService,
    private geocoder: GeocoderService,
    private settings: SettingsService
  ) {}

  /**
   * Scans a connected TF card (or any user-selected DCIM folder for testing) strictly read-only,
   * clusters bundles by Date + GPS proximity (3km radius), deduplicates against SQLite catalog,
   * and reverse-geocodes each cluster's centroid to propose `YYYYMMDD <Location>`.
   */
  public async scanDriveForIngest(
    drivePath: string,
    onScanProgress?: (ev: IngestScanProgressEvent) => void
  ): Promise<IngestScanResult> {
    onScanProgress?.({
      phase: 'counting',
      processedFiles: 0,
      totalFiles: 0,
      indexedBundles: 0,
      currentFile: path.basename(drivePath) || drivePath,
      percent: 0
    })

    const drive =
      (await fingerprintMediaDrive(drivePath)) || {
        driveLetter: drivePath,
        volumeLabel: path.basename(drivePath),
        totalBytes: 0,
        freeBytes: 0,
        deviceBrand: 'DJI',
        deviceModel: 'DJI Drone',
        signatureReason: 'Manual folder scan',
        mediaDirs: [drivePath]
      }

    // Filter out duplicate " - Copy" helper dirs and pre-count total media files for exact X / Y progress
    const targetDirs = drive.mediaDirs.filter((d) => !/\s-\s*copy$/i.test(path.basename(d)))
    const dirCounts: number[] = []
    let grandTotalFiles = 0
    for (const dir of targetDirs) {
      const c = await countMediaFiles(dir)
      dirCounts.push(c)
      grandTotalFiles += c
    }

    onScanProgress?.({
      phase: 'scanning',
      processedFiles: 0,
      totalFiles: grandTotalFiles,
      indexedBundles: 0,
      currentFile: targetDirs[0] ? path.basename(targetDirs[0]) : drivePath,
      percent: 0
    })

    // Scan each media dir while reporting cumulative processedFiles / grandTotalFiles
    const allBundles: MediaBundle[] = []
    let completedPriorFiles = 0
    for (let i = 0; i < targetDirs.length; i++) {
      const dir = targetDirs[i]
      const { bundles } = await scanLibraryRoot(
        {
          id: 'ingest_temp',
          label: drive.deviceModel,
          path: dir,
          deviceName: drive.deviceModel,
          readOnly: true
        },
        (ev) => {
          const processed = Math.min(grandTotalFiles, completedPriorFiles + ev.scannedFiles)
          const pct = grandTotalFiles > 0 ? Math.min(92, Math.round((processed / grandTotalFiles) * 92)) : 50
          onScanProgress?.({
            phase: 'scanning',
            processedFiles: processed,
            totalFiles: grandTotalFiles,
            indexedBundles: allBundles.length + ev.indexedBundles,
            currentFile: ev.currentFile || path.basename(dir),
            percent: pct
          })
        },
        dirCounts[i]
      )
      completedPriorFiles += dirCounts[i]
      allBundles.push(...bundles)
    }

    onScanProgress?.({
      phase: 'clustering',
      processedFiles: grandTotalFiles,
      totalFiles: grandTotalFiles,
      indexedBundles: allBundles.length,
      currentFile: 'Clustering by date & GPS...',
      percent: 94
    })

    const existingKeys = this.catalog.getExistingDedupKeys()
    const lang = this.settings.getSettings().language

    // Group by dateKey + same-day nearby spatial clustering (using running centroid)
    const rawClusters: Array<{
      dateKey: string
      lat?: number
      lng?: number
      sumLat: number
      sumLng: number
      gpsCount: number
      bundles: MediaBundle[]
    }> = []

    const sorted = allBundles.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))
    for (const b of sorted) {
      const bHasGps =
        typeof b.lat === 'number' &&
        typeof b.lng === 'number' &&
        (Math.abs(b.lat) > 0.0001 || Math.abs(b.lng) > 0.0001)

      let target: (typeof rawClusters)[number] | null = null
      let bestDist = AUTO_VIRTUAL_TAG_MERGE_RADIUS_KM

      for (const c of rawClusters) {
        if (c.dateKey !== b.dateKey) continue
        if (c.gpsCount > 0 && bHasGps) {
          const d = haversineKm(c.lat!, c.lng!, b.lat!, b.lng!)
          if (d <= bestDist) {
            bestDist = d
            target = c
          }
        } else if (!target && (!bHasGps || c.gpsCount === 0)) {
          target = c
        }
      }

      if (!target) {
        target = {
          dateKey: b.dateKey,
          lat: bHasGps ? b.lat : undefined,
          lng: bHasGps ? b.lng : undefined,
          sumLat: bHasGps ? b.lat! : 0,
          sumLng: bHasGps ? b.lng! : 0,
          gpsCount: bHasGps ? 1 : 0,
          bundles: [b]
        }
        rawClusters.push(target)
      } else {
        target.bundles.push(b)
        if (bHasGps) {
          target.sumLat += b.lat!
          target.sumLng += b.lng!
          target.gpsCount += 1
          target.lat = target.sumLat / target.gpsCount
          target.lng = target.sumLng / target.gpsCount
        }
      }
    }

    // Merge any two same-day clusters whose centroids ended up within AUTO_VIRTUAL_TAG_MERGE_RADIUS_KM
    let mergedAny = true
    while (mergedAny && rawClusters.length > 1) {
      mergedAny = false
      for (let i = 0; i < rawClusters.length && !mergedAny; i++) {
        const a = rawClusters[i]
        if (a.gpsCount === 0) continue
        for (let j = i + 1; j < rawClusters.length; j++) {
          const c = rawClusters[j]
          if (c.dateKey !== a.dateKey || c.gpsCount === 0) continue
          if (haversineKm(a.lat!, a.lng!, c.lat!, c.lng!) <= AUTO_VIRTUAL_TAG_MERGE_RADIUS_KM) {
            a.bundles.push(...c.bundles)
            a.sumLat += c.sumLat
            a.sumLng += c.sumLng
            a.gpsCount += c.gpsCount
            a.lat = a.sumLat / a.gpsCount
            a.lng = a.sumLng / a.gpsCount
            rawClusters.splice(j, 1)
            mergedAny = true
            break
          }
        }
      }
    }

    const pendingClusters: PendingCluster[] = []
    for (let i = 0; i < rawClusters.length; i++) {
      const rc = rawClusters[i]
      const newBundles: MediaBundle[] = []
      let duplicateCount = 0
      let totalBytes = 0

      for (const b of rc.bundles) {
        const dedupKey = `${b.baseName.toLowerCase()}|${b.dateKey}`
        if (existingKeys.has(dedupKey)) {
          duplicateCount++
        } else {
          newBundles.push(b)
          totalBytes += b.totalSize
        }
      }

      let placeName = 'Flight'
      if (typeof rc.lat === 'number' && typeof rc.lng === 'number') {
        onScanProgress?.({
          phase: 'geocoding',
          processedFiles: grandTotalFiles,
          totalFiles: grandTotalFiles,
          indexedBundles: allBundles.length,
          currentFile: `Geocoding cluster ${i + 1}/${rawClusters.length}...`,
          percent: Math.min(99, 95 + Math.round(((i + 1) / Math.max(1, rawClusters.length)) * 4))
        })
        placeName = (await this.geocoder.reverseGeocode(rc.lat, rc.lng, lang)) || `${rc.lat.toFixed(2)}N_${rc.lng.toFixed(2)}E`
      }

      pendingClusters.push({
        id: `cluster_${i}_${rc.dateKey}`,
        dateKey: rc.dateKey,
        suggestedName: `${formatIsoDate(rc.dateKey)} ${placeName}`,
        lat: rc.lat,
        lng: rc.lng,
        newBundles,
        duplicateCount,
        totalBytes
      })
    }

    this.lastScans.set(drivePath, {
      clusters: pendingClusters,
      deviceModel: drive.deviceModel
    })

    const previews: IngestClusterPreview[] = pendingClusters.map((c) => ({
      id: c.id,
      dateKey: c.dateKey,
      suggestedName: c.suggestedName,
      lat: c.lat,
      lng: c.lng,
      newBundles: c.newBundles.length,
      duplicateBundles: c.duplicateCount,
      totalBytes: c.totalBytes,
      bundlePaths: c.newBundles.map((b) => b.masterPath),
      sampleNames: c.newBundles.slice(0, 4).map((b) => b.baseName)
    }))

    onScanProgress?.({
      phase: 'done',
      processedFiles: grandTotalFiles,
      totalFiles: grandTotalFiles,
      indexedBundles: allBundles.length,
      currentFile: 'Ready',
      percent: 100
    })

    return {
      drive,
      clusters: previews,
      totalNewBundles: previews.reduce((s, c) => s + c.newBundles, 0),
      totalDuplicateBundles: previews.reduce((s, c) => s + c.duplicateBundles, 0),
      totalNewBytes: previews.reduce((s, c) => s + c.totalBytes, 0)
    }
  }

  public static buildDestinationDir(
    destinationRoot: string,
    organizationMode: OrganizationMode,
    deviceModel: string,
    tripFolderName: string,
    sourceDriveRoot?: string,
    sourceFolderPath?: string
  ): string {
    const cleanDevice = deviceModel.replace(/[<>:"/\\|?*]+/g, '').trim() || 'DJI Drone'
    const cleanTrip = tripFolderName.replace(/[<>:"/\\|?*]+/g, '').trim() || 'Untitled Trip'

    if (organizationMode === 'preserve-original') {
      // Preserve exact original card structure (e.g. <Dest>\<Device>\DCIM\DJI_001\)
      // and attach Virtual Date & Place tags in SQLite!
      const rel =
        sourceDriveRoot && sourceFolderPath
          ? path.relative(sourceDriveRoot, sourceFolderPath)
          : 'DCIM'
      const safeRel = rel && !rel.startsWith('..') ? rel : 'DCIM'
      return path.join(destinationRoot, cleanDevice, safeRel)
    }
    if (organizationMode === 'separate') {
      return path.join(destinationRoot, cleanDevice, 'Organized', cleanTrip)
    }
    if (organizationMode === 'hybrid') {
      return path.join(destinationRoot, 'Organized', cleanTrip, cleanDevice)
    }
    // universal
    return path.join(destinationRoot, 'Organized', cleanTrip)
  }

  private async copyFileVerified(src: string, dest: string): Promise<number> {
    await fs.promises.mkdir(path.dirname(dest), { recursive: true })
    const srcStat = await fs.promises.stat(src)
    await fs.promises.copyFile(src, dest)
    const destStat = await fs.promises.stat(dest)
    if (destStat.size !== srcStat.size) {
      throw new Error(`Verification size mismatch on ${path.basename(src)}`)
    }
    return srcStat.size
  }

  public async executeIngest(
    req: IngestRequest,
    onProgress: (ev: IngestProgressEvent) => void
  ): Promise<{ copiedBundles: number; destinationPaths: string[] }> {
    const scan = this.lastScans.get(req.driveLetter)
    if (!scan) {
      throw new Error('No active ingest scan found for this drive.')
    }

    const selectedMap = new Map(req.clusters.filter((c) => c.enabled).map((c) => [c.id, c.folderName]))
    const workItems: Array<{ bundle: MediaBundle; destDir: string; virtualTagName: string; dateKey: string }> = []
    const destDirs = new Set<string>()
    let totalBytes = 0

    for (const c of scan.clusters) {
      const chosenName = selectedMap.get(c.id)
      if (!chosenName) continue
      for (const b of c.newBundles) {
        const destDir =
          req.importPolicy === 'instance'
            ? b.folderPath
            : IngestService.buildDestinationDir(
                req.destinationRoot,
                req.organizationMode,
                req.deviceModel,
                chosenName,
                req.driveLetter,
                b.folderPath
              )
        destDirs.add(destDir)
        workItems.push({ bundle: b, destDir, virtualTagName: chosenName, dateKey: c.dateKey })
        totalBytes += b.totalSize
      }
    }

    const sourceLeaf = path.basename(req.driveLetter.replace(/[\\/]+$/, ''))
    const defaultVirtualFolderName =
      sourceLeaf && !/^[a-zA-Z]:$/.test(sourceLeaf)
        ? sourceLeaf
        : path.basename(req.destinationRoot.replace(/[\\/]+$/, '')) || req.deviceModel

    // Instance (In-Place) mode: never copy or move files; mount the source drive/NAS read-only in place
    if (req.importPolicy === 'instance') {
      onProgress({
        status: 'running',
        percent: 25,
        currentFile: path.basename(req.driveLetter) || req.driveLetter,
        copiedFiles: 0,
        totalFiles: 0,
        copiedBundles: 0,
        totalBundles: workItems.length,
        bytesCopied: 0,
        totalBytes: 0,
        message: 'Indexing media in place (no files copied or moved)...'
      })

      const root = this.settings.addLibraryRoot(req.driveLetter, true, req.deviceModel, defaultVirtualFolderName)
      const { bundles, tracks } = await scanLibraryRoot(root)

      const tagByBase = new Map<string, { tagName: string; dateKey: string }>()
      for (const item of workItems) {
        tagByBase.set(`${item.bundle.baseName.toLowerCase()}|${item.bundle.dateKey}`, {
          tagName: item.virtualTagName,
          dateKey: item.dateKey
        })
      }
      for (const b of bundles) {
        const match = tagByBase.get(`${b.baseName.toLowerCase()}|${b.dateKey}`)
        if (match) {
          const key = b.poiKey || `${b.dateKey}_${b.folderName}`
          this.catalog.setVirtualTag(key, match.tagName, match.dateKey)
        }
      }

      this.catalog.upsertBundles(bundles, tracks)

      onProgress({
        status: 'completed',
        percent: 100,
        currentFile: 'Done',
        copiedFiles: 0,
        totalFiles: 0,
        copiedBundles: workItems.length,
        totalBundles: workItems.length,
        bytesCopied: 0,
        totalBytes: 0
      })

      return {
        copiedBundles: workItems.length,
        destinationPaths: [req.driveLetter]
      }
    }

    let bytesCopied = 0
    let copiedBundles = 0
    let copiedFiles = 0
    let totalFiles = 0

    // Count exact number of files to copy across all selected bundles
    for (const { bundle } of workItems) {
      if (bundle.kind === 'panorama' || bundle.kind === 'hyperlapse') {
        const srcSeqDir = bundle.sidecars[0]?.path
        if (srcSeqDir && fs.existsSync(srcSeqDir)) {
          const seqFiles = await fs.promises.readdir(srcSeqDir).catch(() => [] as string[])
          totalFiles += seqFiles.length
        }
      } else {
        for (const sc of bundle.sidecars) {
          if (!req.keepLrfProxies && sc.role === 'proxy') continue
          totalFiles++
        }
      }
    }

    for (const { bundle, destDir } of workItems) {
      if (bundle.kind === 'panorama' || bundle.kind === 'hyperlapse') {
        const srcSeqDir = bundle.sidecars[0]?.path
        if (srcSeqDir && fs.existsSync(srcSeqDir)) {
          const seqLeaf = path.basename(srcSeqDir)
          const targetSeqDir =
            req.organizationMode === 'preserve-original'
              ? path.join(destDir, seqLeaf)
              : path.join(destDir, bundle.baseName)
          const seqFiles = await fs.promises.readdir(srcSeqDir)
          for (const f of seqFiles) {
            const s = path.join(srcSeqDir, f)
            const d = path.join(targetSeqDir, f)
            onProgress({
              status: 'running',
              percent: totalBytes > 0 ? Math.min(99, Math.round((bytesCopied / totalBytes) * 100)) : 50,
              currentFile: f,
              copiedFiles,
              totalFiles,
              copiedBundles,
              totalBundles: workItems.length,
              bytesCopied,
              totalBytes
            })
            const copied = await this.copyFileVerified(s, d)
            bytesCopied += copied
            copiedFiles++
            if (req.importPolicy === 'move') {
              await fs.promises.unlink(s).catch(() => {})
            }
          }
        }
      } else {
        for (const sc of bundle.sidecars) {
          if (!req.keepLrfProxies && sc.role === 'proxy') continue
          const destFile = path.join(destDir, path.basename(sc.path))
          onProgress({
            status: 'running',
            percent: totalBytes > 0 ? Math.min(99, Math.round((bytesCopied / totalBytes) * 100)) : 50,
            currentFile: path.basename(sc.path),
            copiedFiles,
            totalFiles,
            copiedBundles,
            totalBundles: workItems.length,
            bytesCopied,
            totalBytes
          })
          const copied = await this.copyFileVerified(sc.path, destFile)
          bytesCopied += copied
          copiedFiles++
          if (req.importPolicy === 'move') {
            await fs.promises.unlink(sc.path).catch(() => {})
          }
        }
      }
      copiedBundles++
    }

    // Ensure destination root is registered (merges if same target folder already exists), re-indexed, AND attach Virtual Date/Place Tags in SQLite!
    const root = this.settings.addLibraryRoot(req.destinationRoot, false, req.deviceModel, defaultVirtualFolderName)
    const { bundles, tracks } = await scanLibraryRoot(root)

    // Map imported bundle baseNames -> chosen virtual tag name so original DCIM structure gets rich Date/Place tags!
    const tagByBase = new Map<string, { tagName: string; dateKey: string }>()
    for (const item of workItems) {
      tagByBase.set(`${item.bundle.baseName.toLowerCase()}|${item.bundle.dateKey}`, {
        tagName: item.virtualTagName,
        dateKey: item.dateKey
      })
    }
    for (const b of bundles) {
      const match = tagByBase.get(`${b.baseName.toLowerCase()}|${b.dateKey}`)
      if (match) {
        const key = b.poiKey || `${b.dateKey}_${b.folderName}`
        this.catalog.setVirtualTag(key, match.tagName, match.dateKey)
      }
    }

    this.catalog.upsertBundles(bundles, tracks)

    onProgress({
      status: 'completed',
      percent: 100,
      currentFile: 'Done',
      copiedFiles,
      totalFiles,
      copiedBundles,
      totalBundles: workItems.length,
      bytesCopied,
      totalBytes
    })

    return {
      copiedBundles,
      destinationPaths: Array.from(destDirs)
    }
  }
}
