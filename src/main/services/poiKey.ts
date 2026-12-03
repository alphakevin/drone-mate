import path from 'path'
import type { MediaBundle } from '@shared/types'

/**
 * Maximum distance (km) between auto-categorized shooting positions on the same day
 * that should merge into a single Virtual Tag instead of fragmenting into separate tags.
 */
export const AUTO_VIRTUAL_TAG_MERGE_RADIUS_KM = 15

/**
 * Raw camera / SD-card container folders that hold footage from multiple trips/dates
 * and therefore rely on Virtual Tags rather than acting as a single trip folder.
 */
export const GENERIC_CAMERA_FOLDER_RE =
  /^(?:DJI_\d+|100MEDIA|DCIM|100GOPRO|Camera\d+|M4ROOT|MISC)(?:\s*-\s*Copy)?$/i

/**
 * Organized trip folder naming pattern: `YYYYMMDD Place` or `YYYY-MM-DD Place`.
 */
export const DATED_TRIP_FOLDER_RE = /^\d{4}-?\d{2}-?\d{2}\s+\S/

/**
 * Sequence container folders created by DJI drones (`PANORAMA`, `HYPERLAPSE`).
 */
export const SEQUENCE_FOLDER_RE = /^(?:panorama|hyperlapse)$/i

export function isGenericCameraFolder(folderName: string): boolean {
  return GENERIC_CAMERA_FOLDER_RE.test(folderName.trim())
}

export function isSequenceFolder(folderName: string): boolean {
  return SEQUENCE_FOLDER_RE.test(folderName.trim())
}

export function isFolderPoiKey(poiKey: string): boolean {
  return poiKey.startsWith('folder::')
}

export function makeFolderPoiKey(folderPath: string): string {
  return `folder::${path.resolve(folderPath).toLowerCase()}`
}

/**
 * Stable asset identity across copied/organized folders (same shot even if sidecars like .LRF differ).
 */
export function getBundleAssetSignature(b: MediaBundle): string {
  return `${b.baseName.trim().toLowerCase()}|${b.dateKey}|${b.kind}`
}

function isCopyFolderName(folderName: string): boolean {
  return /\s-\s*copy(?:\s*\(\d+\))?$/i.test(folderName.trim())
}

/**
 * Scores a physical bundle copy so Virtual Tag / POI views prefer the canonical organized copy
 * over raw DCIM or "- Copy" backup duplicates.
 */
export function scoreBundleCopy(b: MediaBundle): number {
  let score = 0
  if (DATED_TRIP_FOLDER_RE.test(b.folderName.trim())) score += 40
  else if (!isGenericCameraFolder(b.folderName)) score += 25
  if (!isCopyFolderName(b.folderName)) score += 15
  if (b.hasTrack) score += 4
  if (b.proxyPath) score += 2
  if (b.starred) score += 1
  return score
}

/**
 * Deduplicates a list of bundles belonging to the same Virtual Tag / POI by asset signature,
 * keeping the highest-priority copy (preserving starred flag if any copy is starred).
 */
export function dedupeBundlesByAsset(list: MediaBundle[]): MediaBundle[] {
  const bestBySig = new Map<string, MediaBundle>()
  const starredSigs = new Set<string>()
  const order: string[] = []

  for (const b of list) {
    const sig = getBundleAssetSignature(b)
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

export interface PoiKeyInput {
  folderPath: string
  folderName: string
  dateKey: string
  deviceName?: string
  lat?: number
  lng?: number
  existingPoiKey?: string
}

/**
 * Computes the canonical POI key so every POI spot on the map strictly represents
 * either a physical folder or a Virtual Tag — never an individual shooting spot:
 *
 * 1. Dated organized folders (`20261024 Place` / `2026-10-24 Place`) -> folder name
 *    (unifies same-named trip folders across devices & matches existing Virtual Tags).
 * 2. Hybrid device subfolder (`Organized/<Dated Trip>/<Device>`) -> parent trip folder name.
 * 3. `PANORAMA` / `HYPERLAPSE` sequence folders -> parent dated trip if nested inside one,
 *    otherwise 1 folder POI (`folder::<resolvedPath>`) instead of 1 POI per sequence shot.
 * 4. Raw generic camera folders (`DCIM`, `DJI_001`, `100MEDIA`, ...) -> Virtual Tag key
 *    (preserves existing Virtual Tag key if present; otherwise date + coarse cluster key).
 * 5. Any other user-named physical folder -> 1 folder POI (`folder::<resolvedPath>`).
 */
export function resolveBundlePoiKey(input: PoiKeyInput): string {
  const folderName = input.folderName.trim()
  const parentName = path.basename(path.dirname(input.folderPath)).trim()

  // 1. Dated trip folder (e.g. "20261024 黄河壶口瀑布" or "2026-10-24 黄河壶口瀑布")
  if (DATED_TRIP_FOLDER_RE.test(folderName)) {
    return folderName
  }

  // 2. Hybrid trip subfolder (e.g. "Organized/20261024 黄河壶口瀑布/DJI Mavic 4 Pro")
  if (
    DATED_TRIP_FOLDER_RE.test(parentName) &&
    input.deviceName &&
    folderName.toLowerCase() === input.deviceName.trim().toLowerCase()
  ) {
    return parentName
  }

  // 3. PANORAMA / HYPERLAPSE sequence folders
  if (isSequenceFolder(folderName)) {
    if (DATED_TRIP_FOLDER_RE.test(parentName)) {
      return parentName
    }
    return makeFolderPoiKey(input.folderPath)
  }

  // 4. Raw generic camera folders -> grouped by Virtual Tag
  if (isGenericCameraFolder(folderName)) {
    if (input.existingPoiKey && !isFolderPoiKey(input.existingPoiKey)) {
      return input.existingPoiKey
    }
    if (typeof input.lat === 'number' && typeof input.lng === 'number') {
      return `${input.dateKey}_${(input.lat * 20).toFixed(0)}_${(input.lng * 20).toFixed(0)}`
    }
    return `${input.dateKey}_${folderName}`
  }

  // 5. Any other named physical folder -> 1 POI representing the entire folder
  return makeFolderPoiKey(input.folderPath)
}

function hasValidGps(lat?: number, lng?: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
  )
}

export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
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
 * Merges nearby auto-categorized Virtual Tag bundles (from raw generic camera folders)
 * shot on the same day into unified spatial clusters using Haversine distance, eliminating
 * arbitrary grid-cell splits while preserving any existing user/geocoded Virtual Tag keys.
 */
export function mergeAutoVirtualTagBundles(
  bundles: MediaBundle[],
  virtualTags?: Map<string, string>,
  mergeRadiusKm = AUTO_VIRTUAL_TAG_MERGE_RADIUS_KM
): MediaBundle[] {
  // Group auto-category (generic camera folder) bundles by calendar dateKey
  const byDate = new Map<string, MediaBundle[]>()
  for (const b of bundles) {
    if (!isGenericCameraFolder(b.folderName)) continue
    if (isSequenceFolder(b.folderName) || b.kind === 'panorama' || b.kind === 'hyperlapse') continue
    const list = byDate.get(b.dateKey) || []
    list.push(b)
    byDate.set(b.dateKey, list)
  }

  for (const [dateKey, dayBundles] of byDate.entries()) {
    const withGps = dayBundles
      .filter((b) => hasValidGps(b.lat, b.lng))
      .sort(
        (a, b) =>
          a.capturedAt.localeCompare(b.capturedAt) ||
          a.baseName.localeCompare(b.baseName) ||
          a.id.localeCompare(b.id)
      )
    const withoutGps = dayBundles.filter((b) => !hasValidGps(b.lat, b.lng))

    if (withGps.length === 0) continue

    interface SpatialCluster {
      sumLat: number
      sumLng: number
      items: MediaBundle[]
    }

    const clusters: SpatialCluster[] = []

    // 1. Assign each GPS bundle to the nearest same-day cluster within mergeRadiusKm
    for (const b of withGps) {
      let best: SpatialCluster | null = null
      let bestDist = mergeRadiusKm

      for (const c of clusters) {
        const cLat = c.sumLat / c.items.length
        const cLng = c.sumLng / c.items.length
        const d = haversineDistanceKm(cLat, cLng, b.lat!, b.lng!)
        if (d <= bestDist) {
          bestDist = d
          best = c
        }
      }

      if (best) {
        best.items.push(b)
        best.sumLat += b.lat!
        best.sumLng += b.lng!
      } else {
        clusters.push({
          sumLat: b.lat!,
          sumLng: b.lng!,
          items: [b]
        })
      }
    }

    // 2. Agglomerative pass: merge any two clusters whose centroids drifted within mergeRadiusKm
    let merged = true
    while (merged && clusters.length > 1) {
      merged = false
      let pairI = -1
      let pairJ = -1
      let bestDist = mergeRadiusKm

      for (let i = 0; i < clusters.length; i++) {
        const latI = clusters[i].sumLat / clusters[i].items.length
        const lngI = clusters[i].sumLng / clusters[i].items.length
        for (let j = i + 1; j < clusters.length; j++) {
          const latJ = clusters[j].sumLat / clusters[j].items.length
          const lngJ = clusters[j].sumLng / clusters[j].items.length
          const d = haversineDistanceKm(latI, lngI, latJ, lngJ)
          if (d <= bestDist) {
            bestDist = d
            pairI = i
            pairJ = j
          }
        }
      }

      if (pairI >= 0 && pairJ >= 0) {
        clusters[pairI].items.push(...clusters[pairJ].items)
        clusters[pairI].sumLat += clusters[pairJ].sumLat
        clusters[pairI].sumLng += clusters[pairJ].sumLng
        clusters.splice(pairJ, 1)
        merged = true
      }
    }

    // 3. Pick one deterministic canonical poiKey per merged cluster (preferring saved Virtual Tags)
    const clusterKeys: string[] = []
    for (const c of clusters) {
      const counts = new Map<string, number>()
      for (const b of c.items) {
        if (b.poiKey && !isFolderPoiKey(b.poiKey)) {
          counts.set(b.poiKey, (counts.get(b.poiKey) || 0) + 1)
        }
      }

      let canonicalKey: string
      if (counts.size > 0) {
        const candidates = Array.from(counts.entries()).sort((a, b) => {
          const aTagged = virtualTags?.has(a[0]) ? 1 : 0
          const bTagged = virtualTags?.has(b[0]) ? 1 : 0
          if (aTagged !== bTagged) return bTagged - aTagged
          if (a[1] !== b[1]) return b[1] - a[1]
          return a[0].localeCompare(b[0])
        })
        canonicalKey = candidates[0][0]
      } else {
        const cLat = c.sumLat / c.items.length
        const cLng = c.sumLng / c.items.length
        canonicalKey = `${dateKey}_${Math.round(cLat * 20)}_${Math.round(cLng * 20)}`
      }

      clusterKeys.push(canonicalKey)
      for (const b of c.items) {
        b.poiKey = canonicalKey
      }
    }

    // If all GPS footage on this day merged into a single spot, attach any non-GPS clips from that same day too
    if (clusterKeys.length === 1 && withoutGps.length > 0) {
      for (const b of withoutGps) {
        b.poiKey = clusterKeys[0]
      }
    }
  }

  return deduplicateVirtualTagGroups(bundles, virtualTags)
}

function getPoiGroupPriority(
  poiKey: string,
  items: MediaBundle[],
  virtualTags?: Map<string, string>
): number {
  const allCopy = items.every((b) => isCopyFolderName(b.folderName))
  if (DATED_TRIP_FOLDER_RE.test(poiKey)) return allCopy ? 35 : 40
  if (isFolderPoiKey(poiKey)) return allCopy ? 15 : 30
  if (virtualTags?.has(poiKey)) return allCopy ? 12 : 20
  return allCopy ? 5 : 10
}

/**
 * Prevents generating duplicate Virtual Tags / POIs that contain the exact same set of assets
 * (e.g., an Organized trip folder alongside raw DCIM copies or "- Copy" backup folders),
 * and folds redundant auto-categorized DCIM subsets whose assets are already 100% covered
 * by an organized/named folder into that canonical tag.
 */
export function deduplicateVirtualTagGroups(
  bundles: MediaBundle[],
  virtualTags?: Map<string, string>
): MediaBundle[] {
  interface PoiGroup {
    key: string
    items: MediaBundle[]
    sigs: Set<string>
    sigFingerprint: string
    isAutoGeneric: boolean
    priority: number
    hasSavedTag: boolean
  }

  const byKey = new Map<string, MediaBundle[]>()
  for (const b of bundles) {
    const key = b.poiKey || `${b.dateKey}_${b.folderName}`
    const arr = byKey.get(key) || []
    arr.push(b)
    byKey.set(key, arr)
  }

  const groups: PoiGroup[] = []
  for (const [key, items] of byKey.entries()) {
    const sigs = new Set(items.map(getBundleAssetSignature))
    const sigFingerprint = Array.from(sigs).sort().join('\n')
    const isAutoGeneric =
      !isFolderPoiKey(key) &&
      !DATED_TRIP_FOLDER_RE.test(key) &&
      items.every((b) => isGenericCameraFolder(b.folderName))

    groups.push({
      key,
      items,
      sigs,
      sigFingerprint,
      isAutoGeneric,
      priority: getPoiGroupPriority(key, items, virtualTags),
      hasSavedTag: Boolean(virtualTags?.has(key))
    })
  }

  const compareGroups = (a: PoiGroup, b: PoiGroup): number => {
    if (a.priority !== b.priority) return b.priority - a.priority
    if (a.hasSavedTag !== b.hasSavedTag) return a.hasSavedTag ? -1 : 1
    if (a.sigs.size !== b.sigs.size) return b.sigs.size - a.sigs.size
    return a.key.localeCompare(b.key)
  }

  const redirect = new Map<string, string>()

  // 1. Exact same asset set -> unify all duplicate groups into the highest-priority canonical key
  const byFingerprint = new Map<string, PoiGroup[]>()
  for (const g of groups) {
    if (g.sigs.size === 0) continue
    const arr = byFingerprint.get(g.sigFingerprint) || []
    arr.push(g)
    byFingerprint.set(g.sigFingerprint, arr)
  }

  const surviving: PoiGroup[] = []
  for (const sameSet of byFingerprint.values()) {
    sameSet.sort(compareGroups)
    const winner = sameSet[0]
    surviving.push(winner)
    for (let i = 1; i < sameSet.length; i++) {
      redirect.set(sameSet[i].key, winner.key)
    }
  }

  // 2. Auto-categorized generic DCIM group whose assets are 100% contained in a named/organized folder
  const namedSupersets = surviving
    .filter((g) => !g.isAutoGeneric)
    .sort(compareGroups)

  for (const g of surviving) {
    if (!g.isAutoGeneric || g.sigs.size === 0) continue
    const superset = namedSupersets.find((cand) => {
      if (cand.key === g.key || cand.sigs.size < g.sigs.size) return false
      for (const sig of g.sigs) {
        if (!cand.sigs.has(sig)) return false
      }
      return true
    })
    if (superset) {
      redirect.set(g.key, superset.key)
    }
  }

  if (redirect.size > 0) {
    const resolveTarget = (k: string): string => {
      let cur = k
      const visited = new Set<string>([cur])
      while (redirect.has(cur)) {
        const next = redirect.get(cur)!
        if (visited.has(next)) break
        visited.add(next)
        cur = next
      }
      return cur
    }
    for (const b of bundles) {
      const key = b.poiKey || `${b.dateKey}_${b.folderName}`
      const target = resolveTarget(key)
      if (target !== key) {
        b.poiKey = target
      }
    }
  }

  return bundles
}
