export type MediaKind = 'video' | 'photo' | 'panorama' | 'hyperlapse'
export type Orientation = 'landscape' | 'portrait' | 'square'
export type OrganizationMode = 'preserve-original' | 'separate' | 'universal' | 'hybrid'
export type ImportPolicy = 'copy' | 'move' | 'instance'
export type CoordSystem = 'wgs84' | 'gcj02'
export type Language = 'en' | 'zh'
export type MapLayerType = 'satellite' | 'terrain' | 'hybrid' | 'roadmap'
export type MapProviderId = 'google' | 'osm' | 'arcgis' | 'amap'
export type FullscreenVideoSource = 'lrf' | 'master'
export type VirtualTagGroupBy = 'none' | 'year' | 'month'
export type DateFormatStyle = 'iso' | 'short' | 'long'

export type AppMenuAction =
  | 'view-browse'
  | 'view-map'
  | 'focus-search'
  | 'open-import'
  | 'open-settings'
  | 'rescan-all'
  | 'toggle-language'
  | 'open-shortcuts'

export interface TelemetryPoint {
  t: number // seconds from start
  lat: number
  lng: number
  relAlt: number
  absAlt: number
  gimbalYaw?: number // True-North calibrated camera compass yaw (-180..180, 0 = North, +90 = East)
  gimbalPitch?: number // camera tilt degrees (e.g. -90 = nadir straight down, 0 = horizon)
  flightYaw?: number // aircraft True-North nose yaw
  yawCalibrated?: boolean // true once DJI gimbal-vs-FlightYaw magnetometer bias has been corrected
  iso?: number
  shutter?: string
  fnum?: number
  ev?: number
  focalLen?: number
  colorMd?: string
  ct?: number
}

export interface SidecarFile {
  ext: string
  path: string
  size: number
  role: 'master' | 'proxy' | 'telemetry' | 'raw' | 'jpg' | 'meta'
}

export interface MediaBundle {
  id: string
  rootId: string
  folderPath: string
  folderName: string
  baseName: string
  kind: MediaKind
  deviceName: string
  cameraSerial?: string
  masterPath: string
  proxyPath?: string
  srtPath?: string
  sidecars: SidecarFile[]
  totalSize: number
  capturedAt: string
  dateKey: string
  durationSec?: number
  width?: number
  height?: number
  orientation: Orientation
  focalLength?: number
  iso?: number
  shutter?: string
  fnum?: number
  ev?: number
  colorMode?: string
  lat?: number
  lng?: number
  relAlt?: number
  absAlt?: number
  gimbalYaw?: number
  gimbalPitch?: number
  flightYaw?: number
  hasTrack: boolean
  trackPointsCount: number
  starred: boolean
  poiKey?: string
}

export interface PoiCluster {
  id: string
  name: string
  dateKey: string
  lat: number
  lng: number
  maxAbsAlt: number
  maxRelAlt: number
  videoCount: number
  photoCount: number
  devices: string[]
  lenses: number[]
  folderPaths: string[]
}

export interface FolderTreeNode {
  id: string
  name: string
  path: string
  rootId: string
  kind: 'root' | 'folder' | 'universal-root' | 'universal-group' | 'universal-trip'
  count: number
  readOnly?: boolean
  deviceName?: string
  children: FolderTreeNode[]
}

export interface LibraryRoot {
  id: string
  label: string
  path: string
  deviceName?: string
  readOnly: boolean
}

export interface DetectedDrive {
  driveLetter: string
  volumeLabel: string
  totalBytes: number
  freeBytes: number
  deviceBrand: string
  deviceModel: string
  cameraSerial?: string
  signatureReason: string
  mediaDirs: string[]
}

export interface IngestClusterPreview {
  id: string
  dateKey: string
  suggestedName: string
  lat?: number
  lng?: number
  newBundles: number
  duplicateBundles: number
  totalBytes: number
  bundlePaths: string[]
  sampleNames: string[]
}

export interface IngestScanResult {
  drive: DetectedDrive
  clusters: IngestClusterPreview[]
  totalNewBundles: number
  totalDuplicateBundles: number
  totalNewBytes: number
}

export interface IngestRequest {
  driveLetter: string
  deviceModel: string
  destinationRoot: string
  organizationMode: OrganizationMode
  importPolicy: ImportPolicy
  keepLrfProxies: boolean
  clusters: Array<{
    id: string
    folderName: string
    enabled: boolean
  }>
}

export interface IngestScanProgressEvent {
  phase: 'counting' | 'scanning' | 'clustering' | 'geocoding' | 'done'
  processedFiles: number
  totalFiles: number
  indexedBundles: number
  currentFile: string
  percent: number
}

export interface IngestProgressEvent {
  status: 'running' | 'completed' | 'error'
  percent: number
  currentFile: string
  copiedFiles: number
  totalFiles: number
  copiedBundles: number
  totalBundles: number
  bytesCopied: number
  totalBytes: number
  message?: string
}

export interface ScanProgressEvent {
  rootId: string
  rootPath: string
  scannedFiles: number
  totalFiles: number
  indexedBundles: number
  currentFile?: string
  status: 'scanning' | 'done' | 'error'
  message?: string
}

export interface AppSettings {
  libraryRoots: LibraryRoot[]
  importDestinationRoot: string
  organizationMode: OrganizationMode
  importPolicy: ImportPolicy
  keepLrfProxies: boolean
  fullscreenVideoSource: FullscreenVideoSource
  showTagDate: boolean
  showTagPlace: boolean
  virtualTagGroupBy: VirtualTagGroupBy
  dateFormat: DateFormatStyle
  language: Language
  coordSystem: CoordSystem
  mapProvider: MapProviderId
  hasGoogleMapsKey: boolean
  googleMapsKeySource: 'settings' | 'env' | 'none'
  hasArcGisKey: boolean
  arcGisKeySource: 'settings' | 'env' | 'none'
  hasAmapKey: boolean
  amapKeySource: 'settings' | 'env' | 'none'
  hasAmapSecurityCode: boolean
  amapSecurityCodeSource: 'settings' | 'env' | 'none'
}
