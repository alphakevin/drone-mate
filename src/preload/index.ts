import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppMenuAction,
  AppSettings,
  DetectedDrive,
  FolderTreeNode,
  IngestProgressEvent,
  IngestRequest,
  IngestScanProgressEvent,
  IngestScanResult,
  MediaBundle,
  PoiCluster,
  ScanProgressEvent,
  TelemetryPoint
} from '@shared/types'

export interface DroneMateApi {
  platform: NodeJS.Platform
  getMediaBaseUrl: () => Promise<string>
  getSettings: () => Promise<AppSettings>
  getGoogleMapsKey: () => Promise<string>
  setGoogleMapsKey: (key: string) => Promise<AppSettings>
  getArcGisKey: () => Promise<string>
  setArcGisKey: (key: string) => Promise<AppSettings>
  getAmapCredentials: () => Promise<{ key: string; securityJsCode: string }>
  setAmapCredentials: (key: string, securityJsCode: string) => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  pickFolder: () => Promise<string | null>
  addRoot: (dirPath: string, readOnly: boolean, deviceName?: string) => Promise<{ settings: AppSettings; indexedCount: number }>
  removeRoot: (rootId: string) => Promise<AppSettings>
  renameRoot: (rootId: string, newLabel: string) => Promise<{ settings: AppSettings; tree: FolderTreeNode[] }>

  getCatalog: () => Promise<{ bundles: MediaBundle[]; pois: PoiCluster[]; tree: FolderTreeNode[] }>
  scanAll: () => Promise<{ indexedCount: number; bundles: MediaBundle[]; pois: PoiCluster[]; tree: FolderTreeNode[] }>
  rescanFolder: (folderPath: string) => Promise<{
    folderPath: string
    removedNames: string[]
    bundles: MediaBundle[]
    pois: PoiCluster[]
    tree: FolderTreeNode[]
  }>
  watchFolder: (folderPath: string | null) => Promise<void>
  checkFileExists: (filePath: string) => Promise<boolean>
  getTrack: (bundleId: string) => Promise<TelemetryPoint[]>
  toggleStar: (bundleId: string) => Promise<boolean>
  setVirtualTag: (poiKey: string, tagName: string, dateKey: string) => Promise<{ pois: PoiCluster[]; tree: FolderTreeNode[] }>
  reverseGeocode: (lat: number, lng: number) => Promise<string>
  suggestNearbyPlaces: (lat: number, lng: number) => Promise<Array<{ name: string; subtitle?: string; kind?: 'scenic' | 'poi' | 'area' }>>

  listDrives: () => Promise<DetectedDrive[]>
  scanDrivesNow: () => Promise<DetectedDrive[]>
  scanDriveForIngest: (drivePath: string) => Promise<IngestScanResult>
  executeIngest: (req: IngestRequest) => Promise<{ copiedBundles: number; destinationPaths: string[] }>

  revealInExplorer: (filePath: string) => Promise<boolean>
  exportGpx: (bundleId: string) => Promise<string | null>

  onScanProgress: (cb: (ev: ScanProgressEvent) => void) => () => void
  onFolderRefreshed: (
    cb: (ev: {
      folderPath: string
      removedNames: string[]
      bundles: MediaBundle[]
      pois: PoiCluster[]
      tree: FolderTreeNode[]
    }) => void
  ) => () => void
  onTagsUpdated: (cb: (ev: { pois: PoiCluster[]; tree: FolderTreeNode[] }) => void) => () => void
  onDriveDetected: (cb: (drive: DetectedDrive) => void) => () => void
  onDrivesChanged: (cb: (drives: DetectedDrive[]) => void) => () => void
  onIngestScanProgress: (cb: (ev: IngestScanProgressEvent) => void) => () => void
  onIngestProgress: (cb: (ev: IngestProgressEvent) => void) => () => void
  onMenuAction: (cb: (action: AppMenuAction) => void) => () => void
}

const api: DroneMateApi = {
  platform: process.platform,
  getMediaBaseUrl: () => ipcRenderer.invoke('media:getBaseUrl'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  getGoogleMapsKey: () => ipcRenderer.invoke('settings:getGoogleMapsKey'),
  setGoogleMapsKey: (key) => ipcRenderer.invoke('settings:setGoogleMapsKey', key),
  getArcGisKey: () => ipcRenderer.invoke('settings:getArcGisKey'),
  setArcGisKey: (key) => ipcRenderer.invoke('settings:setArcGisKey', key),
  getAmapCredentials: () => ipcRenderer.invoke('settings:getAmapCredentials'),
  setAmapCredentials: (key, securityJsCode) => ipcRenderer.invoke('settings:setAmapCredentials', key, securityJsCode),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  pickFolder: () => ipcRenderer.invoke('settings:pickFolder'),
  addRoot: (dirPath, readOnly, deviceName) => ipcRenderer.invoke('settings:addRoot', dirPath, readOnly, deviceName),
  removeRoot: (rootId) => ipcRenderer.invoke('settings:removeRoot', rootId),
  renameRoot: (rootId, newLabel) => ipcRenderer.invoke('settings:renameRoot', rootId, newLabel),

  getCatalog: () => ipcRenderer.invoke('catalog:getAll'),
  scanAll: () => ipcRenderer.invoke('catalog:scanAll'),
  rescanFolder: (folderPath) => ipcRenderer.invoke('catalog:rescanFolder', folderPath),
  watchFolder: (folderPath) => ipcRenderer.invoke('catalog:watchFolder', folderPath),
  checkFileExists: (filePath) => ipcRenderer.invoke('catalog:checkFileExists', filePath),
  getTrack: (bundleId) => ipcRenderer.invoke('catalog:getTrack', bundleId),
  toggleStar: (bundleId) => ipcRenderer.invoke('catalog:toggleStar', bundleId),
  setVirtualTag: (poiKey, tagName, dateKey) => ipcRenderer.invoke('catalog:setVirtualTag', poiKey, tagName, dateKey),
  reverseGeocode: (lat, lng) => ipcRenderer.invoke('geocode:reverse', lat, lng),
  suggestNearbyPlaces: (lat, lng) => ipcRenderer.invoke('geocode:suggestPlaces', lat, lng),

  listDrives: () => ipcRenderer.invoke('drive:list'),
  scanDrivesNow: () => ipcRenderer.invoke('drive:scanNow'),
  scanDriveForIngest: (drivePath) => ipcRenderer.invoke('ingest:scanDrive', drivePath),
  executeIngest: (req) => ipcRenderer.invoke('ingest:execute', req),

  revealInExplorer: (filePath) => ipcRenderer.invoke('shell:reveal', filePath),
  exportGpx: (bundleId) => ipcRenderer.invoke('shell:exportGpx', bundleId),

  onScanProgress: (cb) => {
    const handler = (_e: unknown, ev: ScanProgressEvent) => cb(ev)
    ipcRenderer.on('catalog:scanProgress', handler)
    return () => ipcRenderer.removeListener('catalog:scanProgress', handler)
  },
  onFolderRefreshed: (cb) => {
    const handler = (_e: unknown, ev: { folderPath: string; removedNames: string[]; bundles: MediaBundle[]; pois: PoiCluster[]; tree: FolderTreeNode[] }) => cb(ev)
    ipcRenderer.on('catalog:folderRefreshed', handler)
    return () => ipcRenderer.removeListener('catalog:folderRefreshed', handler)
  },
  onTagsUpdated: (cb) => {
    const handler = (_e: unknown, ev: { pois: PoiCluster[]; tree: FolderTreeNode[] }) => cb(ev)
    ipcRenderer.on('catalog:tagsUpdated', handler)
    return () => ipcRenderer.removeListener('catalog:tagsUpdated', handler)
  },
  onDriveDetected: (cb) => {
    const handler = (_e: unknown, d: DetectedDrive) => cb(d)
    ipcRenderer.on('drive:detected', handler)
    return () => ipcRenderer.removeListener('drive:detected', handler)
  },
  onDrivesChanged: (cb) => {
    const handler = (_e: unknown, list: DetectedDrive[]) => cb(list)
    ipcRenderer.on('drive:changed', handler)
    return () => ipcRenderer.removeListener('drive:changed', handler)
  },
  onIngestScanProgress: (cb) => {
    const handler = (_e: unknown, ev: IngestScanProgressEvent) => cb(ev)
    ipcRenderer.on('ingest:scanProgress', handler)
    return () => ipcRenderer.removeListener('ingest:scanProgress', handler)
  },
  onIngestProgress: (cb) => {
    const handler = (_e: unknown, ev: IngestProgressEvent) => cb(ev)
    ipcRenderer.on('ingest:progress', handler)
    return () => ipcRenderer.removeListener('ingest:progress', handler)
  },
  onMenuAction: (cb) => {
    const handler = (_e: unknown, action: AppMenuAction) => cb(action)
    ipcRenderer.on('app:menuAction', handler)
    return () => ipcRenderer.removeListener('app:menuAction', handler)
  }
}

contextBridge.exposeInMainWorld('droneMate', api)
