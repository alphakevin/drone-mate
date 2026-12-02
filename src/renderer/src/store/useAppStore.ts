import { create } from 'zustand'
import { setMediaBaseUrl } from '../utils/format'
import type {
  AppSettings,
  DetectedDrive,
  FolderTreeNode,
  MapLayerType,
  MediaBundle,
  Orientation,
  PoiCluster,
  ScanProgressEvent,
  TelemetryPoint
} from '@shared/types'

export type MainView = 'browse' | 'map'
export type ListDisplayMode = 'grid' | 'list'
export type MapDimension = '2d' | '3d'
export type CameraSyncMode = 'pov' | 'chase' | 'free'

interface AppState {
  // Core Data
  settings: AppSettings | null
  googleMapsKey: string
  bundles: MediaBundle[]
  pois: PoiCluster[]
  tree: FolderTreeNode[]
  tracks: Record<string, TelemetryPoint[]>
  connectedDrives: DetectedDrive[]
  scanProgress: ScanProgressEvent | null
  isScanning: boolean

  // Main Navigation & Modals
  mainView: MainView
  searchQuery: string
  ingestDrivePath: string | null
  settingsOpen: boolean
  editingTagPoiKey: string | null
  fullscreenBundleId: string | null
  fullscreenPlaylistIds: string[]
  toastMessage: string | null
  toastVariant: 'info' | 'warning'

  // Browse View State
  selectedTreeId: string | null
  browseMode: ListDisplayMode
  bundleMode: boolean
  browseLens: number | 'all'
  browseOrient: Orientation | 'all'
  browseKind: 'all' | 'video' | 'photo'
  selectedBrowseBundleId: string | null

  // Map View State
  mapScope: 'pois' | 'routes'
  activePoiId: string | null
  activeMapBundleId: string | null
  mapDeviceFilter: string | 'all'
  poiMode: ListDisplayMode
  poiLens: number | 'all'
  poiOrient: Orientation | 'all'
  poiKind: 'all' | 'video' | 'photo'
  mapLayer: MapLayerType
  mapDimension: MapDimension
  cameraSyncMode: CameraSyncMode
  colorByAlt: boolean
  currentTimeSec: number
  savedMapCamera: { center: { lat: number; lng: number }; zoom: number } | null
  savedPoisCamera: { center: { lat: number; lng: number }; zoom: number } | null
  mapFitRequestSeq: number

  // Actions
  bootstrap: () => Promise<void>
  rescanAll: () => Promise<void>
  ensureTrackLoaded: (bundleId: string) => Promise<TelemetryPoint[]>
  toggleStar: (bundleId: string) => Promise<void>
  setMainView: (v: MainView) => void
  setSearchQuery: (q: string) => void
  setSelectedTreeId: (id: string | null) => void
  setBrowseMode: (m: ListDisplayMode) => void
  setBundleMode: (b: boolean) => void
  setBrowseLens: (l: number | 'all') => void
  setBrowseOrient: (o: Orientation | 'all') => void
  setBrowseKind: (k: 'all' | 'video' | 'photo') => void
  setSelectedBrowseBundleId: (id: string | null) => void

  setMapScope: (s: 'pois' | 'routes') => void
  selectPoi: (poiId: string, zoomToRoutes?: boolean) => void
  selectMapBundle: (bundleId: string) => void
  jumpBundleToMap: (bundle: MediaBundle) => void
  jumpPoiToBrowse: (poi: PoiCluster) => void
  setMapDeviceFilter: (d: string | 'all') => void
  setPoiMode: (m: ListDisplayMode) => void
  setPoiLens: (l: number | 'all') => void
  setPoiOrient: (o: Orientation | 'all') => void
  setPoiKind: (k: 'all' | 'video' | 'photo') => void
  setMapLayer: (l: MapLayerType) => void
  setMapDimension: (d: MapDimension) => void
  setCameraSyncMode: (m: CameraSyncMode) => void
  setColorByAlt: (v: boolean) => void
  setCurrentTimeSec: (sec: number) => void
  setSavedMapCamera: (cam: { center: { lat: number; lng: number }; zoom: number }, scope: 'pois' | 'routes') => void
  requestMapFit: () => void

  setIngestDrivePath: (p: string | null) => void
  setSettingsOpen: (open: boolean) => void
  openEditTagModal: (poiKey: string) => void
  closeEditTagModal: () => void
  saveVirtualTag: (poiKey: string, tagName: string, dateKey: string) => Promise<void>
  openFullscreen: (bundleId: string, playlistIds?: string[]) => void
  closeFullscreen: () => void
  setConnectedDrives: (drives: DetectedDrive[]) => void
  setScanProgress: (ev: ScanProgressEvent | null) => void
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>
  saveGoogleMapsKey: (key: string) => Promise<void>
  showToast: (msg: string, variant?: 'info' | 'warning') => void
  applyFolderRefresh: (snapshot: {
    folderPath: string
    removedNames: string[]
    bundles: MediaBundle[]
    pois: PoiCluster[]
    tree: FolderTreeNode[]
  }) => void
  applyTagsUpdate: (update: { pois: PoiCluster[]; tree: FolderTreeNode[] }) => void
  handleMissingSource: (bundle: MediaBundle, specificPath?: string) => Promise<boolean>
}

let toastTimer: ReturnType<typeof setTimeout> | null = null

export const useAppStore = create<AppState>((set, get) => ({
  settings: null,
  googleMapsKey: '',
  bundles: [],
  pois: [],
  tree: [],
  tracks: {},
  connectedDrives: [],
  scanProgress: null,
  isScanning: false,

  mainView: 'browse',
  searchQuery: '',
  ingestDrivePath: null,
  settingsOpen: false,
  editingTagPoiKey: null,
  fullscreenBundleId: null,
  fullscreenPlaylistIds: [],
  toastMessage: null,
  toastVariant: 'info',

  selectedTreeId: null,
  browseMode: 'grid',
  bundleMode: true,
  browseLens: 'all',
  browseOrient: 'all',
  browseKind: 'all',
  selectedBrowseBundleId: null,

  mapScope: 'pois',
  activePoiId: null,
  activeMapBundleId: null,
  mapDeviceFilter: 'all',
  poiMode: 'grid',
  poiLens: 'all',
  poiOrient: 'all',
  poiKind: 'all',
  mapLayer: 'satellite',
  mapDimension: '2d',
  cameraSyncMode: 'pov',
  colorByAlt: false,
  currentTimeSec: 0,
  savedMapCamera: null,
  savedPoisCamera: null,
  mapFitRequestSeq: 0,

  showToast: (msg, variant = 'info') => {
    set({ toastMessage: msg, toastVariant: variant })
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => set({ toastMessage: null }), variant === 'warning' ? 4500 : 3000)
  },

  applyFolderRefresh: (snapshot) => {
    const lang = get().settings?.language || 'en'
    const currentFsId = get().fullscreenBundleId
    const stillExists = currentFsId ? snapshot.bundles.some((b) => b.id === currentFsId) : true

    set({
      bundles: snapshot.bundles,
      pois: snapshot.pois,
      tree: snapshot.tree,
      ...(currentFsId && !stillExists ? { fullscreenBundleId: null } : {})
    })

    if (snapshot.removedNames.length > 0) {
      const preview =
        snapshot.removedNames.length === 1
          ? snapshot.removedNames[0]
          : `${snapshot.removedNames[0]} (+${snapshot.removedNames.length - 1})`
      const msg =
        lang === 'zh'
          ? `源文件已被删除 (${preview})，已重新扫描当前目录`
          : `Source file deleted (${preview}) — rescanned current folder`
      get().showToast(msg, 'warning')
    }
  },

  applyTagsUpdate: (update) => {
    set({
      pois: update.pois,
      tree: update.tree
    })
  },

  handleMissingSource: async (bundle, specificPath) => {
    if (!window.droneMate.checkFileExists || !window.droneMate.rescanFolder) return false
    const targetPath = specificPath || bundle.masterPath
    const exists = await window.droneMate.checkFileExists(targetPath)
    if (exists) return false

    const snapshot = await window.droneMate.rescanFolder(bundle.folderPath)
    const lang = get().settings?.language || 'en'
    const currentFsId = get().fullscreenBundleId
    const stillExists = currentFsId ? snapshot.bundles.some((b) => b.id === currentFsId) : true

    set({
      bundles: snapshot.bundles,
      pois: snapshot.pois,
      tree: snapshot.tree,
      ...(currentFsId && !stillExists ? { fullscreenBundleId: null } : {})
    })

    const msg =
      lang === 'zh'
        ? `源文件不存在或已被删除 (${bundle.baseName})，已重新扫描当前目录`
        : `Source file deleted (${bundle.baseName}) — rescanned current folder`
    get().showToast(msg, 'warning')
    return true
  },

  bootstrap: async () => {
    const [mediaBaseUrl, settings, googleMapsKey, cat, drives] = await Promise.all([
      window.droneMate.getMediaBaseUrl(),
      window.droneMate.getSettings(),
      window.droneMate.getGoogleMapsKey(),
      window.droneMate.getCatalog(),
      window.droneMate.listDrives()
    ])
    setMediaBaseUrl(mediaBaseUrl)

    const defaultTreeId =
      cat.tree[1]?.children?.[0]?.children?.[0]?.id ||
      cat.tree[1]?.children?.[0]?.id ||
      cat.tree[0]?.children?.[0]?.id ||
      cat.tree[0]?.id ||
      null

    const firstPoi = cat.pois[0] || null

    const localFsSource = localStorage.getItem('dm_fullscreenVideoSource')
    const localShowTagDate = localStorage.getItem('dm_showTagDate')
    const localShowTagPlace = localStorage.getItem('dm_showTagPlace')
    const mergedSettings: AppSettings = {
      ...settings,
      fullscreenVideoSource:
        settings.fullscreenVideoSource ||
        (localFsSource === 'master' ? 'master' : 'lrf'),
      showTagDate:
        typeof settings.showTagDate === 'boolean'
          ? settings.showTagDate
          : localShowTagDate !== null
            ? localShowTagDate === 'true'
            : true,
      showTagPlace:
        typeof settings.showTagPlace === 'boolean'
          ? settings.showTagPlace
          : localShowTagPlace !== null
            ? localShowTagPlace === 'true'
            : true
    }

    set({
      settings: mergedSettings,
      googleMapsKey,
      bundles: cat.bundles,
      pois: cat.pois,
      tree: cat.tree,
      connectedDrives: drives,
      selectedTreeId: defaultTreeId,
      activePoiId: firstPoi?.id ?? null
    })

    // First-time launch with configured roots but empty catalog -> auto-scan read-only!
    if (cat.bundles.length === 0 && settings.libraryRoots.length > 0) {
      await get().rescanAll()
    }
  },

  rescanAll: async () => {
    if (get().isScanning) return
    set({ isScanning: true })
    try {
      const res = await window.droneMate.scanAll()
      const currentTreeId = get().selectedTreeId
      const fallbackTreeId =
        res.tree[1]?.children?.[0]?.children?.[0]?.id ||
        res.tree[1]?.children?.[0]?.id ||
        res.tree[0]?.children?.[0]?.id ||
        res.tree[0]?.id ||
        null

      set({
        bundles: res.bundles,
        pois: res.pois,
        tree: res.tree,
        selectedTreeId: currentTreeId || fallbackTreeId,
        activePoiId: get().activePoiId || res.pois[0]?.id || null,
        isScanning: false,
        scanProgress: null
      })
      get().showToast(`Indexed ${res.indexedCount} media bundles (${res.pois.length} POIs)`)
    } catch {
      set({ isScanning: false, scanProgress: null })
    }
  },

  ensureTrackLoaded: async (bundleId) => {
    const cached = get().tracks[bundleId]
    if (cached) return cached
    const pts = await window.droneMate.getTrack(bundleId)
    set((s) => ({ tracks: { ...s.tracks, [bundleId]: pts } }))
    return pts
  },

  toggleStar: async (bundleId) => {
    const next = await window.droneMate.toggleStar(bundleId)
    set((s) => ({
      bundles: s.bundles.map((b) => (b.id === bundleId ? { ...b, starred: next } : b))
    }))
  },

  setMainView: (mainView) => set({ mainView }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSelectedTreeId: (selectedTreeId) => set({ selectedTreeId }),
  setBrowseMode: (browseMode) => set({ browseMode }),
  setBundleMode: (bundleMode) => set({ bundleMode }),
  setBrowseLens: (browseLens) => set({ browseLens }),
  setBrowseOrient: (browseOrient) => set({ browseOrient }),
  setBrowseKind: (browseKind) => set({ browseKind }),
  setSelectedBrowseBundleId: (selectedBrowseBundleId) => set({ selectedBrowseBundleId }),

  setMapScope: (mapScope) => set({ mapScope }),

  selectPoi: (poiId, zoomToRoutes = false) => {
    const bundles = get().bundles.filter((b) => (b.poiKey || `${b.dateKey}_${b.folderName}`) === poiId)
    const first = bundles[0] || null
    set({
      activePoiId: poiId,
      activeMapBundleId: first?.id ?? null,
      currentTimeSec: 0,
      ...(zoomToRoutes ? { mapScope: 'routes' as const } : {})
    })
    // Preload tracks for all videos in this POI so routes appear immediately
    bundles.filter((b) => b.hasTrack).forEach((b) => void get().ensureTrackLoaded(b.id))
  },

  selectMapBundle: (bundleId) => {
    const b = get().bundles.find((x) => x.id === bundleId)
    if (!b) return
    set({ activeMapBundleId: bundleId, currentTimeSec: 0, mapScope: 'routes' })
    // Always stat file first when selected in Map thumbnails/list
    void get()
      .handleMissingSource(b, b.masterPath)
      .then((wasMissing) => {
        if (!wasMissing && b.hasTrack) {
          void get().ensureTrackLoaded(bundleId)
        }
      })
  },

  jumpBundleToMap: (bundle) => {
    const poiId = bundle.poiKey || `${bundle.dateKey}_${bundle.folderName}`
    const poiBundles = get().bundles.filter((b) => (b.poiKey || `${b.dateKey}_${b.folderName}`) === poiId)
    set({
      mainView: 'map',
      mapScope: 'routes',
      activePoiId: poiId,
      activeMapBundleId: bundle.id,
      poiLens: 'all',
      poiOrient: 'all',
      poiKind: 'all',
      mapDeviceFilter: 'all',
      currentTimeSec: 0
    })
    poiBundles.filter((b) => b.hasTrack).forEach((b) => void get().ensureTrackLoaded(b.id))
  },

  jumpPoiToBrowse: (poi) => {
    const firstPath = poi.folderPaths[0]
    set({
      mainView: 'browse',
      selectedTreeId: firstPath ? `dir::${firstPath}` : `universal::${poi.name}`
    })
  },

  setMapDeviceFilter: (mapDeviceFilter) => set({ mapDeviceFilter }),
  setPoiMode: (poiMode) => set({ poiMode }),
  setPoiLens: (poiLens) => set({ poiLens }),
  setPoiOrient: (poiOrient) => set({ poiOrient }),
  setPoiKind: (poiKind) => set({ poiKind }),
  setMapLayer: (mapLayer) => set({ mapLayer }),
  setMapDimension: (mapDimension) =>
    set((s) => ({
      mapDimension,
      // When switching into 3D mode, automatically show routes/pins if a POI is active
      mapScope: mapDimension === '3d' && s.activePoiId ? 'routes' : s.mapScope
    })),
  setCameraSyncMode: (cameraSyncMode) => set({ cameraSyncMode }),
  setColorByAlt: (colorByAlt) => set({ colorByAlt }),
  setCurrentTimeSec: (currentTimeSec) => set({ currentTimeSec }),
  setSavedMapCamera: (cam, scope) =>
    set((s) => ({
      savedMapCamera: cam,
      savedPoisCamera: scope === 'pois' ? cam : s.savedPoisCamera
    })),
  requestMapFit: () => set((s) => ({ mapFitRequestSeq: s.mapFitRequestSeq + 1 })),

  setIngestDrivePath: (ingestDrivePath) => set({ ingestDrivePath }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  openEditTagModal: (editingTagPoiKey) => set({ editingTagPoiKey }),
  closeEditTagModal: () => set({ editingTagPoiKey: null }),
  saveVirtualTag: async (poiKey, tagName, dateKey) => {
    const res = await window.droneMate.setVirtualTag(poiKey, tagName, dateKey)
    set({ pois: res.pois, tree: res.tree })
    get().showToast(`Tag updated: ${tagName}`)
  },
  openFullscreen: (bundleId, playlistIds) => {
    const b = get().bundles.find((x) => x.id === bundleId)
    if (!b) return
    const useMaster = get().settings?.fullscreenVideoSource === 'master'
    const targetPath =
      b.kind === 'video'
        ? useMaster
          ? b.masterPath
          : b.proxyPath || b.masterPath
        : b.proxyPath || b.masterPath

    // Always stat file first before entering full-screen playing mode
    void get()
      .handleMissingSource(b, targetPath)
      .then((wasMissing) => {
        if (wasMissing) return
        set({
          fullscreenBundleId: bundleId,
          fullscreenPlaylistIds: playlistIds && playlistIds.length > 0 ? playlistIds : [bundleId]
        })
        if (b.hasTrack) void get().ensureTrackLoaded(bundleId)
      })
  },
  closeFullscreen: () => set({ fullscreenBundleId: null }),
  setConnectedDrives: (connectedDrives) => set({ connectedDrives }),
  setScanProgress: (scanProgress) => set({ scanProgress }),

  updateSettings: async (patch) => {
    if (patch.fullscreenVideoSource) {
      localStorage.setItem('dm_fullscreenVideoSource', patch.fullscreenVideoSource)
    }
    if (typeof patch.showTagDate === 'boolean') {
      localStorage.setItem('dm_showTagDate', String(patch.showTagDate))
    }
    if (typeof patch.showTagPlace === 'boolean') {
      localStorage.setItem('dm_showTagPlace', String(patch.showTagPlace))
    }
    const updated = await window.droneMate.updateSettings(patch)
    set((s) => ({
      settings: {
        ...(s.settings || updated),
        ...updated,
        ...patch
      }
    }))
  },

  saveGoogleMapsKey: async (key) => {
    const updated = await window.droneMate.setGoogleMapsKey(key)
    const freshKey = await window.droneMate.getGoogleMapsKey()
    set({ settings: updated, googleMapsKey: freshKey })
    get().showToast('Google Maps API key saved securely (Windows DPAPI)')
  }
}))
