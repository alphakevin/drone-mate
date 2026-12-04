import fs from 'fs'
import path from 'path'
import http from 'http'
import crypto from 'crypto'
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron'
import { SettingsService } from './services/settings'
import { CatalogService, formatIsoDate } from './services/catalog'
import { isFolderPoiKey } from './services/poiKey'
import { ThumbnailService } from './services/thumbnails'
import { scanLibraryRoot, scanSingleFolder } from './services/scanner'
import { GeocoderService } from './services/geocoder'
import { DriveWatcherService } from './services/driveWatcher'
import { IngestService } from './services/ingest'
import { extractDjmdGimbalAngles, mergeDjmdIntoTrack } from './services/djmdParser'
import type { AppSettings, IngestRequest } from '@shared/types'

// Register custom schemes before app is ready so HTML5 <video> streaming & Range scrubbing work smoothly
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  },
  {
    scheme: 'thumb',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true
    }
  }
])

let mainWindow: BrowserWindow | null = null
let settingsService: SettingsService
let catalogService: CatalogService
let thumbnailService: ThumbnailService
let geocoderService: GeocoderService
let driveWatcher: DriveWatcherService
let ingestService: IngestService
let mediaServer: http.Server | null = null
let mediaServerPort = 0
const mediaServerToken = crypto.randomBytes(16).toString('hex')
let activeFolderWatcher: fs.FSWatcher | null = null
let watchedFolderPath: string | null = null
let watchDebounceTimer: NodeJS.Timeout | null = null
let isEnrichingTags = false

/**
 * Asynchronously resolves shooting place names via Google Maps Geocoding API (with Nominatim
 * fallback & SQLite caching) for any raw DCIM / generic-folder POI clusters that don't yet have
 * a human-readable Virtual Date & Place Tag, pushing live updates to the renderer as each resolves!
 */
async function enrichVirtualPlaceTagsAsync(): Promise<void> {
  if (isEnrichingTags) return
  isEnrichingTags = true
  try {
    const settings = settingsService.getSettings()
    const existingTags = catalogService.getVirtualTags()
    const pois = catalogService.getPoiClusters()

    const GENERIC_FOLDER_RE = /^(?:\d{4}-?\d{2}-?\d{2}\s+)?(?:DJI_\d+|100MEDIA|DCIM|PANORAMA|HYPERLAPSE|100GOPRO|Camera\d+|M4ROOT)(?:\s*-\s*Copy)?$/i

    const targets = pois.filter((p) => {
      if (existingTags.has(p.id)) return false
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return false
      // Skip explicit named folder POIs (their folder name is already the POI identity)
      if (isFolderPoiKey(p.id)) return false
      // Skip already-named Organized folders like "2026-10-24 黄河壶口瀑布"
      const isAlreadyNamed = /^\d{4}-?\d{2}-?\d{2}\s+\S+/.test(p.name) && !GENERIC_FOLDER_RE.test(p.name)
      if (isAlreadyNamed) return false
      // Skip pure PANORAMA / HYPERLAPSE entries
      if (/panorama|hyperlapse/i.test(p.id)) return false
      return true
    })

    if (targets.length === 0) return

    let updatedCount = 0
    for (const poi of targets) {
      const place = await geocoderService.reverseGeocode(poi.lat, poi.lng, settings.language)
      if (place) {
        const tagName = `${formatIsoDate(poi.dateKey)} ${place}`
        catalogService.setVirtualTag(poi.id, tagName, poi.dateKey)
        updatedCount++
        // Push live incremental update to UI so tree & map POIs update smoothly as names arrive!
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('catalog:tagsUpdated', {
            pois: catalogService.getPoiClusters(),
            tree: catalogService.getFolderTree(settingsService.getSettings().libraryRoots)
          })
        }
      }
      // Small courtesy delay between uncached API lookups
      if (updatedCount > 0) {
        await new Promise((r) => setTimeout(r, 120))
      }
    }
  } catch {
    // Non-fatal background enrichment
  } finally {
    isEnrichingTags = false
  }
}

function mimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.mp4' || ext === '.lrf' || ext === '.mov') return 'video/mp4'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  return 'application/octet-stream'
}

async function startLocalMediaServer(): Promise<void> {
  if (mediaServer) return
  mediaServer = http.createServer((req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.searchParams.get('token') !== mediaServerToken) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }
      const filePath = url.searchParams.get('path')
      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404)
        res.end('Not found')
        return
      }

      const stat = fs.statSync(filePath)
      const fileSize = stat.size
      const contentType = mimeFromExt(filePath)
      const range = req.headers.range

      if (range) {
        const match = /bytes=(\d+)-(\d*)/.exec(range)
        const start = match ? Number(match[1]) : 0
        const end = match && match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1
        if (start >= fileSize || end < start) {
          res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` })
          res.end()
          return
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Content-Type': contentType,
          'Access-Control-Allow-Origin': '*'
        })
        const stream = fs.createReadStream(filePath, { start, end })
        req.on('close', () => stream.destroy())
        stream.pipe(res)
      } else {
        res.writeHead(200, {
          'Content-Length': String(fileSize),
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
          'Access-Control-Allow-Origin': '*'
        })
        const stream = fs.createReadStream(filePath)
        req.on('close', () => stream.destroy())
        stream.pipe(res)
      }
    } catch {
      res.writeHead(500)
      res.end('Media error')
    }
  })

  await new Promise<void>((resolve) => {
    mediaServer!.listen(0, '127.0.0.1', () => {
      const addr = mediaServer!.address()
      if (addr && typeof addr === 'object') mediaServerPort = addr.port
      resolve()
    })
  })
}

function registerProtocols(): void {
  // On-demand 1:1 square cover auto-cropped thumbnail protocol
  protocol.handle('thumb', async (request) => {
    try {
      const url = new URL(request.url)
      const bundleId = url.searchParams.get('id')
      if (!bundleId) return new Response('Missing id', { status: 400 })

      const bundle = catalogService.getBundleById(bundleId)
      if (!bundle) return new Response('Bundle not found', { status: 404 })

      const thumbPath = await thumbnailService.getOrCreateThumbnail(bundle)
      if (!thumbPath || !fs.existsSync(thumbPath)) {
        return new Response('Thumbnail unavailable', { status: 404 })
      }
      const data = await fs.promises.readFile(thumbPath)
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=31536000'
        }
      })
    } catch {
      return new Response('Thumbnail error', { status: 500 })
    }
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    title: 'Drone Mate',
    backgroundColor: '#0b1018',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  // Settings & encrypted API key
  ipcMain.handle('media:getBaseUrl', () => `http://127.0.0.1:${mediaServerPort}/media?token=${mediaServerToken}`)
  ipcMain.handle('settings:get', () => settingsService.getSettings())
  ipcMain.handle('settings:getGoogleMapsKey', () => settingsService.getGoogleMapsApiKey())
  ipcMain.handle('settings:setGoogleMapsKey', (_e, key: string) => {
    settingsService.setGoogleMapsApiKey(key)
    return settingsService.getSettings()
  })
  ipcMain.handle('settings:getArcGisKey', () => settingsService.getArcGisApiKey())
  ipcMain.handle('settings:setArcGisKey', (_e, key: string) => {
    settingsService.setArcGisApiKey(key)
    return settingsService.getSettings()
  })
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => settingsService.updateSettings(patch))

  ipcMain.handle('settings:pickFolder', async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory']
    })
    return res.canceled ? null : res.filePaths[0]
  })

  ipcMain.handle('settings:addRoot', async (_e, dirPath: string, readOnly: boolean, deviceName?: string) => {
    const root = settingsService.addLibraryRoot(dirPath, readOnly, deviceName)
    const { bundles, tracks } = await scanLibraryRoot(root, (ev) => {
      mainWindow?.webContents.send('catalog:scanProgress', ev)
    })
    catalogService.upsertBundles(bundles, tracks)
    void enrichVirtualPlaceTagsAsync()
    return {
      settings: settingsService.getSettings(),
      indexedCount: bundles.length
    }
  })

  ipcMain.handle('settings:removeRoot', (_e, rootId: string) => {
    settingsService.removeLibraryRoot(rootId)
    catalogService.removeRootBundles(rootId)
    return settingsService.getSettings()
  })

  ipcMain.handle('settings:renameRoot', (_e, rootId: string, newLabel: string) => {
    const settings = settingsService.renameLibraryRoot(rootId, newLabel)
    return {
      settings,
      tree: catalogService.getFolderTree(settings.libraryRoots)
    }
  })

  // Catalog & Scanning
  ipcMain.handle('catalog:getAll', () => {
    const settings = settingsService.getSettings()
    // Kick off non-blocking background place-name enrichment for any untagged DCIM clusters
    void enrichVirtualPlaceTagsAsync()
    return {
      bundles: catalogService.getAllBundles(),
      pois: catalogService.getPoiClusters(),
      tree: catalogService.getFolderTree(settings.libraryRoots)
    }
  })

  ipcMain.handle('catalog:scanAll', async () => {
    const settings = settingsService.getSettings()
    let total = 0
    for (const root of settings.libraryRoots) {
      if (!fs.existsSync(root.path)) continue
      const { bundles, tracks } = await scanLibraryRoot(root, (ev) => {
        mainWindow?.webContents.send('catalog:scanProgress', ev)
      })
      catalogService.upsertBundles(bundles, tracks)
      total += bundles.length
    }
    void enrichVirtualPlaceTagsAsync()
    return {
      indexedCount: total,
      bundles: catalogService.getAllBundles(),
      pois: catalogService.getPoiClusters(),
      tree: catalogService.getFolderTree(settings.libraryRoots)
    }
  })

  ipcMain.handle('catalog:getTrack', async (_e, bundleId: string) => {
    const pts = catalogService.getTrack(bundleId)
    if (pts.length === 0) return pts
    // Lazily enrich & calibrate track with True-North DJI camera angle (`djmd` protobuf) once & cache in SQLite!
    const isCalibrated = pts.some((p) => p.yawCalibrated === true)
    if (!isCalibrated) {
      const bundle = catalogService.getBundleById(bundleId)
      const srcVideo =
        bundle && bundle.kind === 'video'
          ? bundle.proxyPath && fs.existsSync(bundle.proxyPath)
            ? bundle.proxyPath
            : bundle.masterPath
          : null
      if (srcVideo && fs.existsSync(srcVideo)) {
        const djmd = await extractDjmdGimbalAngles(srcVideo).catch(() => null)
        if (djmd) {
          const enriched = mergeDjmdIntoTrack(pts, djmd)
          catalogService.saveTrack(bundleId, enriched)
          return enriched
        }
      }
    }
    return pts
  })
  ipcMain.handle('catalog:toggleStar', (_e, bundleId: string) => catalogService.toggleStar(bundleId))
  ipcMain.handle('catalog:checkFileExists', async (_e, filePath: string) => {
    if (!filePath) return false
    try {
      const st = await fs.promises.stat(filePath)
      return st.isFile() || st.isDirectory()
    } catch {
      return false
    }
  })

  const runFolderRescan = async (folderPath: string) => {
    const settings = settingsService.getSettings()
    const normFolder = path.resolve(folderPath).toLowerCase()
    const matchedRoot =
      settings.libraryRoots.find((r) => {
        const nr = path.resolve(r.path).toLowerCase()
        return normFolder === nr || normFolder.startsWith(nr + path.sep)
      }) || {
        id: 'adhoc',
        label: path.basename(folderPath),
        path: folderPath,
        readOnly: true
      }

    const { bundles, tracks } = await scanSingleFolder(matchedRoot, folderPath)
    const { removedNames } = catalogService.replaceFolderBundles(folderPath, bundles, tracks)

    return {
      folderPath,
      removedNames,
      bundles: catalogService.getAllBundles(),
      pois: catalogService.getPoiClusters(),
      tree: catalogService.getFolderTree(settings.libraryRoots)
    }
  }

  ipcMain.handle('catalog:rescanFolder', async (_e, folderPath: string) => runFolderRescan(folderPath))

  ipcMain.handle('catalog:watchFolder', (_e, folderPath: string | null) => {
    const normalized = folderPath && fs.existsSync(folderPath) ? path.resolve(folderPath) : null
    if (normalized === watchedFolderPath) return
    if (activeFolderWatcher) {
      activeFolderWatcher.close()
      activeFolderWatcher = null
    }
    watchedFolderPath = normalized
    if (!normalized) return

    try {
      activeFolderWatcher = fs.watch(normalized, { persistent: false }, (_eventType, _fileName) => {
        if (watchDebounceTimer) clearTimeout(watchDebounceTimer)
        watchDebounceTimer = setTimeout(async () => {
          if (!watchedFolderPath) return
          try {
            const snapshot = await runFolderRescan(watchedFolderPath)
            mainWindow?.webContents.send('catalog:folderRefreshed', snapshot)
          } catch {
            // ignore transient FS errors
          }
        }, 450)
      })
      activeFolderWatcher.on('error', () => {
        activeFolderWatcher?.close()
        activeFolderWatcher = null
      })
    } catch {
      // ignore unwatched directory
    }
  })

  ipcMain.handle('catalog:setVirtualTag', (_e, poiKey: string, tagName: string, dateKey: string) => {
    const settings = settingsService.getSettings()
    catalogService.setVirtualTag(poiKey, tagName, dateKey)
    return {
      pois: catalogService.getPoiClusters(),
      tree: catalogService.getFolderTree(settings.libraryRoots)
    }
  })

  ipcMain.handle('geocode:reverse', (_e, lat: number, lng: number) => {
    const lang = settingsService.getSettings().language
    return geocoderService.reverseGeocode(lat, lng, lang)
  })

  ipcMain.handle('geocode:suggestPlaces', (_e, lat: number, lng: number) => {
    const lang = settingsService.getSettings().language
    return geocoderService.suggestNearbyPlaces(lat, lng, lang)
  })

  // Drives & TF Card Ingest
  ipcMain.handle('drive:list', () => driveWatcher.getConnectedDrives())
  ipcMain.handle('drive:scanNow', async () => {
    await driveWatcher.poll()
    return driveWatcher.getConnectedDrives()
  })
  ipcMain.handle('ingest:scanDrive', (_e, drivePath: string) =>
    ingestService.scanDriveForIngest(drivePath, (ev) => {
      mainWindow?.webContents.send('ingest:scanProgress', ev)
    })
  )
  ipcMain.handle('ingest:execute', (_e, req: IngestRequest) =>
    ingestService.executeIngest(req, (ev) => {
      mainWindow?.webContents.send('ingest:progress', ev)
    })
  )

  // Shell helpers (Reveal in Explorer / Open externally / Export GPX)
  ipcMain.handle('shell:reveal', (_e, filePath: string) => {
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath)
      return true
    }
    return false
  })
  ipcMain.handle('shell:exportGpx', async (_e, bundleId: string) => {
    const bundle = catalogService.getBundleById(bundleId)
    const pts = catalogService.getTrack(bundleId)
    if (!bundle || pts.length === 0) return null

    const save = await dialog.showSaveDialog({
      title: 'Export Flight Route as GPX',
      defaultPath: `${bundle.baseName}.gpx`,
      filters: [{ name: 'GPX Route', extensions: ['gpx'] }]
    })
    if (save.canceled || !save.filePath) return null

    const gpx = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Drone Mate">',
      `  <trk><name>${bundle.baseName}</name><trkseg>`,
      ...pts.map(
        (p) => `    <trkpt lat="${p.lat}" lon="${p.lng}"><ele>${p.absAlt}</ele></trkpt>`
      ),
      '  </trkseg></trk>',
      '</gpx>'
    ].join('\n')
    await fs.promises.writeFile(save.filePath, gpx, 'utf8')
    return save.filePath
  })
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  settingsService = new SettingsService()
  catalogService = new CatalogService()
  await catalogService.init()
  thumbnailService = new ThumbnailService()
  geocoderService = new GeocoderService(catalogService, settingsService)
  ingestService = new IngestService(catalogService, geocoderService, settingsService)

  driveWatcher = new DriveWatcherService(
    (drive) => mainWindow?.webContents.send('drive:detected', drive),
    (drives) => mainWindow?.webContents.send('drive:changed', drives)
  )

  await startLocalMediaServer()
  registerProtocols()
  registerIpc()
  createWindow()
  driveWatcher.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  activeFolderWatcher?.close()
  driveWatcher?.stop()
  mediaServer?.close()
  catalogService?.flushSync()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
