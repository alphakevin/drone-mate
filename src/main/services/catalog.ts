import fs from 'fs'
import path from 'path'
import initSqlJs, { type Database } from 'sql.js'
import { app } from 'electron'
import {
  DATED_TRIP_FOLDER_RE,
  dedupeBundlesByAsset,
  getBundleAssetSignature,
  isFolderPoiKey,
  mergeAutoVirtualTagBundles,
  resolveBundlePoiKey
} from './poiKey'
import type { FolderTreeNode, LibraryRoot, MediaBundle, PoiCluster, TelemetryPoint } from '@shared/types'

export function formatIsoDate(dateKey: string): string {
  const digits = dateKey.replace(/\D/g, '')
  if (digits.length >= 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  }
  return dateKey
}

/**
 * Ensures any virtual Date & Place Tag displays ISO date format (`YYYY-MM-DD Place`),
 * converting legacy compact `YYYYMMDD Place` prefixes cleanly.
 */
export function formatVirtualTagName(rawName: string, fallbackDateKey: string): string {
  const trimmed = rawName.trim()
  const compactMatch = /^(\d{4})(\d{2})(\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (compactMatch) {
    const [, y, m, d, rest] = compactMatch
    const iso = `${y}-${m}-${d}`
    return rest && rest.trim() ? `${iso} ${rest.trim()}` : iso
  }
  if (/^\d{4}-\d{2}-\d{2}\b/.test(trimmed)) {
    return trimmed
  }
  const iso = formatIsoDate(fallbackDateKey)
  return trimmed ? `${iso} ${trimmed}` : iso
}

export class CatalogService {
  private dbPath: string
  private db: Database | null = null
  private saveTimer: NodeJS.Timeout | null = null

  constructor() {
    this.dbPath = path.join(app.getPath('userData'), 'catalog.sqlite')
  }

  public async init(): Promise<void> {
    if (this.db) return
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm')
    const SQL = await initSqlJs({
      locateFile: () => wasmPath
    })

    if (fs.existsSync(this.dbPath)) {
      try {
        const fileBuffer = fs.readFileSync(this.dbPath)
        this.db = new SQL.Database(fileBuffer)
      } catch {
        this.db = new SQL.Database()
      }
    } else {
      this.db = new SQL.Database()
    }

    this.db.run(`
      CREATE TABLE IF NOT EXISTS bundles (
        id TEXT PRIMARY KEY,
        root_id TEXT NOT NULL,
        folder_path TEXT NOT NULL,
        folder_name TEXT NOT NULL,
        base_name TEXT NOT NULL,
        kind TEXT NOT NULL,
        device_name TEXT NOT NULL,
        camera_serial TEXT,
        master_path TEXT NOT NULL,
        proxy_path TEXT,
        srt_path TEXT,
        sidecars_json TEXT NOT NULL,
        total_size INTEGER NOT NULL,
        captured_at TEXT NOT NULL,
        date_key TEXT NOT NULL,
        duration_sec REAL,
        width INTEGER,
        height INTEGER,
        orientation TEXT NOT NULL,
        focal_length INTEGER,
        iso INTEGER,
        shutter TEXT,
        fnum REAL,
        ev REAL,
        color_mode TEXT,
        lat REAL,
        lng REAL,
        rel_alt REAL,
        abs_alt REAL,
        gimbal_yaw REAL,
        gimbal_pitch REAL,
        flight_yaw REAL,
        has_track INTEGER NOT NULL DEFAULT 0,
        track_points_count INTEGER NOT NULL DEFAULT 0,
        starred INTEGER NOT NULL DEFAULT 0,
        poi_key TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_bundles_root ON bundles(root_id);
      CREATE INDEX IF NOT EXISTS idx_bundles_folder ON bundles(folder_path);
      CREATE INDEX IF NOT EXISTS idx_bundles_poi ON bundles(poi_key);
      CREATE INDEX IF NOT EXISTS idx_bundles_dedup ON bundles(base_name, total_size);

      CREATE TABLE IF NOT EXISTS tracks (
        bundle_id TEXT PRIMARY KEY,
        points_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS geocode_cache (
        grid_key TEXT PRIMARY KEY,
        place_name TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS virtual_tags (
        poi_key TEXT PRIMARY KEY,
        tag_name TEXT NOT NULL,
        date_key TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `)
    this.flushSync()
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.flushSync(), 500)
  }

  public flushSync(): void {
    if (!this.db) return
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true })
    const data = this.db.export()
    const tmp = `${this.dbPath}.tmp`
    fs.writeFileSync(tmp, Buffer.from(data))
    fs.renameSync(tmp, this.dbPath)
  }

  public upsertBundles(bundles: MediaBundle[], tracks: Map<string, TelemetryPoint[]>): void {
    if (!this.db) return
    // Preserve existing starred state
    const starredSet = new Set<string>()
    const starRes = this.db.exec('SELECT id FROM bundles WHERE starred = 1')
    if (starRes[0]) {
      for (const row of starRes[0].values) {
        starredSet.add(String(row[0]))
      }
    }

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO bundles (
        id, root_id, folder_path, folder_name, base_name, kind, device_name, camera_serial,
        master_path, proxy_path, srt_path, sidecars_json, total_size, captured_at, date_key,
        duration_sec, width, height, orientation, focal_length, iso, shutter, fnum, ev, color_mode,
        lat, lng, rel_alt, abs_alt, gimbal_yaw, gimbal_pitch, flight_yaw,
        has_track, track_points_count, starred, poi_key
      ) VALUES (
        ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
      )
    `)

    const trackStmt = this.db.prepare('INSERT OR REPLACE INTO tracks (bundle_id, points_json) VALUES (?, ?)')

    this.db.run('BEGIN TRANSACTION')
    try {
      for (const b of bundles) {
        const isStarred = starredSet.has(b.id) || b.starred ? 1 : 0
        stmt.run([
          b.id,
          b.rootId,
          b.folderPath,
          b.folderName,
          b.baseName,
          b.kind,
          b.deviceName,
          b.cameraSerial ?? null,
          b.masterPath,
          b.proxyPath ?? null,
          b.srtPath ?? null,
          JSON.stringify(b.sidecars),
          b.totalSize,
          b.capturedAt,
          b.dateKey,
          b.durationSec ?? null,
          b.width ?? null,
          b.height ?? null,
          b.orientation,
          b.focalLength ?? null,
          b.iso ?? null,
          b.shutter ?? null,
          b.fnum ?? null,
          b.ev ?? null,
          b.colorMode ?? null,
          b.lat ?? null,
          b.lng ?? null,
          b.relAlt ?? null,
          b.absAlt ?? null,
          b.gimbalYaw ?? null,
          b.gimbalPitch ?? null,
          b.flightYaw ?? null,
          b.hasTrack ? 1 : 0,
          b.trackPointsCount,
          isStarred,
          b.poiKey ?? null
        ])

        const pts = tracks.get(b.id)
        if (pts && pts.length > 0) {
          trackStmt.run([b.id, JSON.stringify(pts)])
        }
      }
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    } finally {
      stmt.free()
      trackStmt.free()
    }

    this.scheduleSave()
  }

  public removeRootBundles(rootId: string): void {
    if (!this.db) return
    this.db.run('DELETE FROM tracks WHERE bundle_id IN (SELECT id FROM bundles WHERE root_id = ?)', [rootId])
    this.db.run('DELETE FROM bundles WHERE root_id = ?', [rootId])
    this.scheduleSave()
  }

  /**
   * Replaces all catalog entries belonging strictly to `folderPath` with a fresh scan,
   * pruning any bundles whose source files were deleted on disk and returning their names.
   */
  public replaceFolderBundles(
    folderPath: string,
    freshBundles: MediaBundle[],
    tracks: Map<string, TelemetryPoint[]>
  ): { removedNames: string[] } {
    if (!this.db) return { removedNames: [] }
    const normTarget = path.resolve(folderPath).toLowerCase()

    // Find existing bundles in this exact folder (preserve starred state & track deletions)
    const existingRes = this.db.exec('SELECT id, base_name, folder_path, starred FROM bundles')
    const existingIdsInFolder: string[] = []
    const existingById = new Map<string, { baseName: string; starred: boolean }>()

    if (existingRes[0]) {
      for (const r of existingRes[0].values) {
        const fp = path.resolve(String(r[2])).toLowerCase()
        if (fp === normTarget) {
          const id = String(r[0])
          existingIdsInFolder.push(id)
          existingById.set(id, { baseName: String(r[1]), starred: Number(r[3]) === 1 })
        }
      }
    }

    const freshIds = new Set(freshBundles.map((b) => b.id))
    const removedNames: string[] = []
    const idsToDelete: string[] = []

    for (const id of existingIdsInFolder) {
      if (!freshIds.has(id)) {
        idsToDelete.push(id)
        const prev = existingById.get(id)
        if (prev) removedNames.push(prev.baseName)
      }
    }

    if (idsToDelete.length > 0) {
      this.db.run('BEGIN TRANSACTION')
      try {
        for (const id of idsToDelete) {
          this.db.run('DELETE FROM tracks WHERE bundle_id = ?', [id])
          this.db.run('DELETE FROM bundles WHERE id = ?', [id])
        }
        this.db.run('COMMIT')
      } catch (err) {
        this.db.run('ROLLBACK')
        throw err
      }
    }

    // Re-upsert remaining/new bundles (preserving existing starred flags)
    const mergedFresh = freshBundles.map((b) => ({
      ...b,
      starred: existingById.get(b.id)?.starred || b.starred
    }))
    if (mergedFresh.length > 0) {
      this.upsertBundles(mergedFresh, tracks)
    } else if (idsToDelete.length > 0) {
      this.scheduleSave()
    }

    return { removedNames }
  }

  private rowToBundle(cols: string[], row: unknown[]): MediaBundle {
    const map: Record<string, unknown> = {}
    cols.forEach((c, idx) => {
      map[c] = row[idx]
    })
    const folderPath = String(map.folder_path)
    const folderName = String(map.folder_name)
    const deviceName = String(map.device_name)
    const dateKey = String(map.date_key)
    const lat = map.lat != null ? Number(map.lat) : undefined
    const lng = map.lng != null ? Number(map.lng) : undefined
    const storedPoiKey = map.poi_key ? String(map.poi_key) : undefined
    const canonicalPoiKey = resolveBundlePoiKey({
      folderPath,
      folderName,
      dateKey,
      deviceName,
      lat,
      lng,
      existingPoiKey: storedPoiKey
    })
    return {
      id: String(map.id),
      rootId: String(map.root_id),
      folderPath,
      folderName,
      baseName: String(map.base_name),
      kind: map.kind as MediaBundle['kind'],
      deviceName,
      cameraSerial: map.camera_serial ? String(map.camera_serial) : undefined,
      masterPath: String(map.master_path),
      proxyPath: map.proxy_path ? String(map.proxy_path) : undefined,
      srtPath: map.srt_path ? String(map.srt_path) : undefined,
      sidecars: JSON.parse(String(map.sidecars_json || '[]')),
      totalSize: Number(map.total_size || 0),
      capturedAt: String(map.captured_at),
      dateKey,
      durationSec: map.duration_sec != null ? Number(map.duration_sec) : undefined,
      width: map.width != null ? Number(map.width) : undefined,
      height: map.height != null ? Number(map.height) : undefined,
      orientation: (map.orientation as MediaBundle['orientation']) || 'landscape',
      focalLength: map.focal_length != null ? Number(map.focal_length) : undefined,
      iso: map.iso != null ? Number(map.iso) : undefined,
      shutter: map.shutter ? String(map.shutter) : undefined,
      fnum: map.fnum != null ? Number(map.fnum) : undefined,
      ev: map.ev != null ? Number(map.ev) : undefined,
      colorMode: map.color_mode ? String(map.color_mode) : undefined,
      lat,
      lng,
      relAlt: map.rel_alt != null ? Number(map.rel_alt) : undefined,
      absAlt: map.abs_alt != null ? Number(map.abs_alt) : undefined,
      gimbalYaw: map.gimbal_yaw != null ? Number(map.gimbal_yaw) : undefined,
      gimbalPitch: map.gimbal_pitch != null ? Number(map.gimbal_pitch) : undefined,
      flightYaw: map.flight_yaw != null ? Number(map.flight_yaw) : undefined,
      hasTrack: Number(map.has_track) === 1,
      trackPointsCount: Number(map.track_points_count || 0),
      starred: Number(map.starred) === 1,
      poiKey: canonicalPoiKey
    }
  }

  public getAllBundles(): MediaBundle[] {
    if (!this.db) return []
    const res = this.db.exec('SELECT * FROM bundles ORDER BY captured_at DESC, base_name ASC')
    if (!res[0]) return []
    const bundles = res[0].values.map((r) => this.rowToBundle(res[0].columns, r))
    const virtualTags = this.getVirtualTags()
    return mergeAutoVirtualTagBundles(bundles, virtualTags)
  }

  public getBundleById(bundleId: string): MediaBundle | null {
    if (!this.db) return null
    const stmt = this.db.prepare('SELECT * FROM bundles WHERE id = ?')
    stmt.bind([bundleId])
    if (stmt.step()) {
      const obj = stmt.getAsObject()
      stmt.free()
      const cols = Object.keys(obj)
      return this.rowToBundle(cols, cols.map((c) => obj[c]))
    }
    stmt.free()
    return null
  }

  public getTrack(bundleId: string): TelemetryPoint[] {
    if (!this.db) return []
    const stmt = this.db.prepare('SELECT points_json FROM tracks WHERE bundle_id = ?')
    stmt.bind([bundleId])
    let pts: TelemetryPoint[] = []
    if (stmt.step()) {
      const row = stmt.getAsObject()
      pts = JSON.parse(String(row.points_json || '[]'))
    }
    stmt.free()
    return pts
  }

  public saveTrack(bundleId: string, points: TelemetryPoint[]): void {
    if (!this.db) return
    this.db.run('INSERT OR REPLACE INTO tracks (bundle_id, points_json) VALUES (?, ?)', [
      bundleId,
      JSON.stringify(points)
    ])
    this.scheduleSave()
  }

  public toggleStar(bundleId: string): boolean {
    if (!this.db) return false
    const current = this.getBundleById(bundleId)
    if (!current) return false
    const next = !current.starred
    this.db.run('UPDATE bundles SET starred = ? WHERE id = ?', [next ? 1 : 0, bundleId])
    this.scheduleSave()
    return next
  }

  public getExistingDedupKeys(): Set<string> {
    const keys = new Set<string>()
    if (!this.db) return keys
    const res = this.db.exec('SELECT base_name, date_key FROM bundles')
    if (res[0]) {
      for (const r of res[0].values) {
        keys.add(`${String(r[0]).toLowerCase()}|${String(r[1])}`)
      }
    }
    return keys
  }

  public getCachedGeocode(gridKey: string): string | null {
    if (!this.db) return null
    const stmt = this.db.prepare('SELECT place_name FROM geocode_cache WHERE grid_key = ?')
    stmt.bind([gridKey])
    let name: string | null = null
    if (stmt.step()) {
      name = String(stmt.getAsObject().place_name)
    }
    stmt.free()
    return name
  }

  public setCachedGeocode(gridKey: string, placeName: string): void {
    if (!this.db) return
    this.db.run(
      'INSERT OR REPLACE INTO geocode_cache (grid_key, place_name, updated_at) VALUES (?, ?, ?)',
      [gridKey, placeName, new Date().toISOString()]
    )
    this.scheduleSave()
  }

  public setVirtualTag(poiKey: string, tagName: string, dateKey: string): void {
    if (!this.db) return
    const normalized = formatVirtualTagName(tagName, dateKey)
    this.db.run(
      'INSERT OR REPLACE INTO virtual_tags (poi_key, tag_name, date_key, updated_at) VALUES (?, ?, ?, ?)',
      [poiKey, normalized, dateKey, new Date().toISOString()]
    )
    this.scheduleSave()
  }

  public getVirtualTags(): Map<string, string> {
    const map = new Map<string, string>()
    if (!this.db) return map
    const res = this.db.exec('SELECT poi_key, tag_name FROM virtual_tags')
    if (res[0]) {
      for (const r of res[0].values) {
        map.set(String(r[0]), String(r[1]))
      }
    }
    return map
  }

  /**
   * Builds POI clusters universally across all devices & roots.
   * Resolves virtual Date/Place tags from SQLite first, then Organized folder names.
   */
  public getPoiClusters(): PoiCluster[] {
    const bundles = this.getAllBundles().filter((b) => typeof b.lat === 'number' && typeof b.lng === 'number')
    const virtualTags = this.getVirtualTags()
    const grouped = new Map<string, MediaBundle[]>()

    for (const b of bundles) {
      const key = b.poiKey || `${b.dateKey}_${b.folderName}`
      const arr = grouped.get(key) || []
      arr.push(b)
      grouped.set(key, arr)
    }

    const clusters: PoiCluster[] = []
    for (const [key, rawList] of grouped.entries()) {
      const list = dedupeBundlesByAsset(rawList)
      let sumLat = 0
      let sumLng = 0
      let maxAbsAlt = 0
      let maxRelAlt = 0
      let videoCount = 0
      let photoCount = 0
      const devices = new Set<string>()
      const lenses = new Set<number>()
      const folderPaths = new Set<string>()

      for (const b of list) {
        sumLat += b.lat!
        sumLng += b.lng!
        if ((b.absAlt ?? 0) > maxAbsAlt) maxAbsAlt = b.absAlt!
        if ((b.relAlt ?? 0) > maxRelAlt) maxRelAlt = b.relAlt!
        if (b.kind === 'video' || b.kind === 'hyperlapse') videoCount++
        else photoCount++
        devices.add(b.deviceName)
        if (b.focalLength) lenses.add(b.focalLength)
        folderPaths.add(b.folderPath)
      }
      // Include secondary duplicate folder paths after primary ones
      for (const b of rawList) {
        folderPaths.add(b.folderPath)
      }

      // Priority: 1) User-edited Virtual Tag in SQLite, 2) Exact folder name for folder POIs,
      // 3) Dated organized folder name, 4) date + folder fallback
      const customTag = virtualTags.get(key)
      let niceName: string
      if (customTag) {
        niceName = formatVirtualTagName(customTag, list[0].dateKey)
      } else if (isFolderPoiKey(key)) {
        niceName = list[0].folderName
      } else {
        const rawName =
          list.find((b) => DATED_TRIP_FOLDER_RE.test(b.folderName))?.folderName ||
          list[0].folderName
        niceName = formatVirtualTagName(rawName, list[0].dateKey)
      }

      clusters.push({
        id: key,
        name: niceName,
        dateKey: list[0].dateKey,
        lat: Number((sumLat / list.length).toFixed(6)),
        lng: Number((sumLng / list.length).toFixed(6)),
        maxAbsAlt: Math.round(maxAbsAlt),
        maxRelAlt: Math.round(maxRelAlt),
        videoCount,
        photoCount,
        devices: Array.from(devices),
        lenses: Array.from(lenses).sort((a, b) => a - b),
        folderPaths: Array.from(folderPaths)
      })
    }

    return clusters.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || a.name.localeCompare(b.name))
  }

  /**
   * Builds the Windows Explorer-like folder tree for Browse View:
   * - Virtual "Date & Place Tags (All Devices)" generated automatically & editable without moving disk files
   * - Each physical LibraryRoot with nested folders mirroring the exact disk tree
   */
  public getFolderTree(roots: LibraryRoot[]): FolderTreeNode[] {
    const bundles = this.getAllBundles()
    const virtualTags = this.getVirtualTags()
    const tree: FolderTreeNode[] = []

    // 1. Virtual Date & Place Tags across all devices (exclude raw PANORAMA & HYPERLAPSE sequence dirs)
    // Group by deduplicated poiKey and count unique assets so duplicate copies never inflate or split tags!
    const byPoi = new Map<string, MediaBundle[]>()
    const allVirtualAssetSigs = new Set<string>()
    for (const b of bundles) {
      if (
        b.kind === 'panorama' ||
        b.kind === 'hyperlapse' ||
        /^(panorama|hyperlapse)$/i.test(b.folderName.trim())
      ) {
        continue
      }
      allVirtualAssetSigs.add(getBundleAssetSignature(b))
      const key = b.poiKey || `${b.dateKey}_${b.folderName}`
      const arr = byPoi.get(key) || []
      arr.push(b)
      byPoi.set(key, arr)
    }
    const universalEntries: Array<{ poiKey: string; name: string; count: number }> = []
    for (const [poiKey, rawItems] of byPoi.entries()) {
      const uniqueItems = dedupeBundlesByAsset(rawItems)
      const primary = uniqueItems[0]
      const rawTag =
        virtualTags.get(poiKey) ||
        uniqueItems.find((b) => DATED_TRIP_FOLDER_RE.test(b.folderName))?.folderName ||
        primary.folderName
      const tagName = formatVirtualTagName(rawTag, primary.dateKey)
      universalEntries.push({ poiKey, name: tagName, count: uniqueItems.length })
    }
    const universalChildren: FolderTreeNode[] = universalEntries
      .sort((a, b) => b.name.localeCompare(a.name))
      .map((info) => ({
        id: `universal::${info.poiKey}`,
        name: info.name,
        path: info.poiKey, // stores exact poiKey for crisp selection & editing!
        rootId: 'universal',
        kind: 'universal-trip',
        count: info.count,
        children: []
      }))

    tree.push({
      id: 'universal',
      name: 'All Media',
      path: 'universal',
      rootId: 'universal',
      kind: 'universal-root',
      count: allVirtualAssetSigs.size,
      children: universalChildren
    })

    // 2. Physical library roots
    for (const root of roots) {
      const rootBundles = bundles.filter((b) => b.rootId === root.id)
      const rootNode: FolderTreeNode = {
        id: `root::${root.id}`,
        name: root.label,
        path: root.path,
        rootId: root.id,
        kind: 'root',
        count: rootBundles.length,
        readOnly: root.readOnly,
        deviceName: root.deviceName,
        children: []
      }

      const nodeMap = new Map<string, FolderTreeNode>()
      nodeMap.set('', rootNode)

      for (const b of rootBundles) {
        const rel = path.relative(root.path, b.folderPath)
        if (!rel || rel === '.' || rel.startsWith('..')) continue
        const parts = rel.split(path.sep).filter(Boolean)
        let acc = ''
        let parent = rootNode

        for (let i = 0; i < parts.length; i++) {
          acc = acc ? path.join(acc, parts[i]) : parts[i]
          let node = nodeMap.get(acc)
          if (!node) {
            const abs = path.join(root.path, acc)
            node = {
              id: `dir::${abs}`,
              name: parts[i],
              path: abs,
              rootId: root.id,
              kind: 'folder',
              count: 0,
              readOnly: root.readOnly,
              children: []
            }
            nodeMap.set(acc, node)
            parent.children.push(node)
          }
          node.count++
          parent = node
        }
      }

      // Sort folders: Organized first, then descending date / alpha
      const sortRecursive = (n: FolderTreeNode): void => {
        n.children.sort((a, b) => {
          if (a.name.toLowerCase() === 'organized') return -1
          if (b.name.toLowerCase() === 'organized') return 1
          return b.name.localeCompare(a.name)
        })
        n.children.forEach(sortRecursive)
      }
      sortRecursive(rootNode)
      tree.push(rootNode)
    }

    return tree
  }
}
