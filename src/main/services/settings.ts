import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { app, safeStorage } from 'electron'
import dotenv from 'dotenv'
import type {
  AppSettings,
  DateFormatStyle,
  ImportPolicy,
  LibraryRoot,
  MapProviderId,
  VirtualTagGroupBy
} from '@shared/types'

interface StoredConfig {
  libraryRoots: LibraryRoot[]
  importDestinationRoot: string
  organizationMode: 'preserve-original' | 'separate' | 'universal' | 'hybrid'
  importPolicy: ImportPolicy
  keepLrfProxies: boolean
  fullscreenVideoSource: 'lrf' | 'master'
  showTagDate: boolean
  showTagPlace: boolean
  virtualTagGroupBy?: VirtualTagGroupBy
  dateFormat?: DateFormatStyle
  language: 'en' | 'zh'
  coordSystem: 'wgs84' | 'gcj02'
  mapProvider?: MapProviderId
  encryptedGoogleMapsKey?: string
  encryptedArcGisKey?: string
  encryptedAmapKey?: string
  encryptedAmapSecurityCode?: string
}

const DEFAULT_SAMPLE_DIR = 'D:\\Media\\DJI Mavic 4 Pro'

export class SettingsService {
  private configPath: string
  private config: StoredConfig
  private envKey: string = ''
  private envArcGisKey: string = ''
  private envAmapKey: string = ''
  private envAmapSecurityCode: string = ''

  constructor() {
    this.configPath = path.join(app.getPath('userData'), 'config.json')
    this.loadEnvKey()
    this.config = this.loadConfig()
  }

  private loadEnvKey(): void {
    // Load .env.local from workspace root in dev without ever logging the value
    const candidates = [
      path.join(process.cwd(), '.env.local'),
      path.join(process.cwd(), '.env')
    ]
    for (const file of candidates) {
      if (fs.existsSync(file)) {
        const parsed = dotenv.parse(fs.readFileSync(file))
        const key = (parsed.VITE_GOOGLE_MAPS_API_KEY || parsed.GOOGLE_MAPS_API_KEY || '').trim()
        const arcKey = (parsed.VITE_ARCGIS_API_KEY || parsed.ARCGIS_API_KEY || '').trim()
        const amapKey = (parsed.VITE_AMAP_API_KEY || parsed.AMAP_API_KEY || '').trim()
        const amapSec = (parsed.VITE_AMAP_SECURITY_JS_CODE || parsed.AMAP_SECURITY_JS_CODE || '').trim()
        if (arcKey && !this.envArcGisKey) {
          this.envArcGisKey = arcKey
        }
        if (amapKey && !this.envAmapKey) {
          this.envAmapKey = amapKey
        }
        if (amapSec && !this.envAmapSecurityCode) {
          this.envAmapSecurityCode = amapSec
        }
        if (key && !this.envKey) {
          this.envKey = key
        }
      }
    }
    if (!this.envKey) {
      this.envKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim()
    }
    if (!this.envArcGisKey) {
      this.envArcGisKey = (process.env.VITE_ARCGIS_API_KEY || process.env.ARCGIS_API_KEY || '').trim()
    }
    if (!this.envAmapKey) {
      this.envAmapKey = (process.env.VITE_AMAP_API_KEY || process.env.AMAP_API_KEY || '').trim()
    }
    if (!this.envAmapSecurityCode) {
      this.envAmapSecurityCode = (
        process.env.VITE_AMAP_SECURITY_JS_CODE ||
        process.env.AMAP_SECURITY_JS_CODE ||
        ''
      ).trim()
    }
  }

  private defaultRoots(): LibraryRoot[] {
    const roots: LibraryRoot[] = []
    if (fs.existsSync(DEFAULT_SAMPLE_DIR)) {
      roots.push({
        id: this.hashId(DEFAULT_SAMPLE_DIR),
        label: 'DJI Mavic 4 Pro',
        path: DEFAULT_SAMPLE_DIR,
        deviceName: 'DJI Mavic 4 Pro',
        readOnly: true // Strictly read-only by default as requested
      })
    }
    return roots
  }

  private hashId(input: string): string {
    return crypto.createHash('sha1').update(input.toLowerCase()).digest('hex').slice(0, 12)
  }

  private loadConfig(): StoredConfig {
    const fallback: StoredConfig = {
      libraryRoots: this.defaultRoots(),
      importDestinationRoot: path.join(app.getPath('videos'), 'DroneMate'),
      organizationMode: 'preserve-original',
      importPolicy: 'copy',
      keepLrfProxies: true,
      fullscreenVideoSource: 'lrf',
      showTagDate: true,
      showTagPlace: true,
      virtualTagGroupBy: 'none',
      dateFormat: 'iso',
      language: 'en',
      coordSystem: 'wgs84'
    }

    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<StoredConfig>
        return {
          ...fallback,
          ...raw,
          libraryRoots: Array.isArray(raw.libraryRoots) && raw.libraryRoots.length > 0
            ? raw.libraryRoots
            : fallback.libraryRoots
        }
      }
    } catch {
      // Fallback to defaults if config file is corrupted
    }
    return fallback
  }

  private saveConfig(): void {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true })
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8')
  }

  public getGoogleMapsApiKey(): string {
    if (this.config.encryptedGoogleMapsKey) {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          const buf = Buffer.from(this.config.encryptedGoogleMapsKey, 'base64')
          const decrypted = safeStorage.decryptString(buf).trim()
          if (decrypted) return decrypted
        }
      } catch {
        // Fallback to env key
      }
    }
    return this.envKey
  }

  public setGoogleMapsApiKey(rawKey: string): void {
    const cleaned = rawKey.trim()
    if (!cleaned) {
      delete this.config.encryptedGoogleMapsKey
    } else if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(cleaned)
      this.config.encryptedGoogleMapsKey = encrypted.toString('base64')
    }
    this.saveConfig()
  }

  public getArcGisApiKey(): string {
    if (this.config.encryptedArcGisKey) {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          const buf = Buffer.from(this.config.encryptedArcGisKey, 'base64')
          const decrypted = safeStorage.decryptString(buf).trim()
          if (decrypted) return decrypted
        }
      } catch {
        // Fallback to env key
      }
    }
    return this.envArcGisKey
  }

  public setArcGisApiKey(rawKey: string): void {
    const cleaned = rawKey.trim()
    if (!cleaned) {
      delete this.config.encryptedArcGisKey
    } else if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(cleaned)
      this.config.encryptedArcGisKey = encrypted.toString('base64')
    }
    this.saveConfig()
  }

  public getAmapCredentials(): { key: string; securityJsCode: string } {
    let key = this.envAmapKey
    if (this.config.encryptedAmapKey) {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          const buf = Buffer.from(this.config.encryptedAmapKey, 'base64')
          const decrypted = safeStorage.decryptString(buf).trim()
          if (decrypted) key = decrypted
        }
      } catch {
        // Fallback to env key
      }
    }

    let securityJsCode = this.envAmapSecurityCode
    if (this.config.encryptedAmapSecurityCode) {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          const buf = Buffer.from(this.config.encryptedAmapSecurityCode, 'base64')
          const decrypted = safeStorage.decryptString(buf).trim()
          if (decrypted) securityJsCode = decrypted
        }
      } catch {
        // Fallback to env security code
      }
    }

    return { key, securityJsCode }
  }

  public setAmapCredentials(rawKey: string, rawSecurityJsCode: string): void {
    const cleanedKey = rawKey.trim()
    const cleanedSec = rawSecurityJsCode.trim()
    if (cleanedKey) {
      if (safeStorage.isEncryptionAvailable()) {
        this.config.encryptedAmapKey = safeStorage.encryptString(cleanedKey).toString('base64')
      }
    } else if (rawKey === '') {
      // Only clear if explicitly passed empty while both are empty
      if (!cleanedSec) {
        delete this.config.encryptedAmapKey
      }
    }
    if (cleanedSec) {
      if (safeStorage.isEncryptionAvailable()) {
        this.config.encryptedAmapSecurityCode = safeStorage.encryptString(cleanedSec).toString('base64')
      }
    } else if (rawSecurityJsCode === '' && !cleanedKey) {
      delete this.config.encryptedAmapSecurityCode
    }
    this.saveConfig()
  }

  public getSettings(): AppSettings {
    const hasSettingsKey = Boolean(this.config.encryptedGoogleMapsKey)
    const hasEnvKey = Boolean(this.envKey)
    const keySource: AppSettings['googleMapsKeySource'] = hasSettingsKey
      ? 'settings'
      : hasEnvKey
        ? 'env'
        : 'none'
    const hasArcSettingsKey = Boolean(this.config.encryptedArcGisKey)
    const hasArcEnvKey = Boolean(this.envArcGisKey)
    const arcGisKeySource: AppSettings['arcGisKeySource'] = hasArcSettingsKey
      ? 'settings'
      : hasArcEnvKey
        ? 'env'
        : 'none'
    const hasAmapSettingsKey = Boolean(this.config.encryptedAmapKey)
    const hasAmapEnvKey = Boolean(this.envAmapKey)
    const amapKeySource: AppSettings['amapKeySource'] = hasAmapSettingsKey
      ? 'settings'
      : hasAmapEnvKey
        ? 'env'
        : 'none'
    const hasAmapSettingsSec = Boolean(this.config.encryptedAmapSecurityCode)
    const hasAmapEnvSec = Boolean(this.envAmapSecurityCode)
    const amapSecurityCodeSource: AppSettings['amapSecurityCodeSource'] = hasAmapSettingsSec
      ? 'settings'
      : hasAmapEnvSec
        ? 'env'
        : 'none'
    const defaultProvider: MapProviderId = hasSettingsKey || hasEnvKey ? 'google' : 'osm'

    return {
      libraryRoots: this.config.libraryRoots,
      importDestinationRoot: this.config.importDestinationRoot,
      organizationMode: this.config.organizationMode,
      importPolicy: this.config.importPolicy,
      keepLrfProxies: this.config.keepLrfProxies,
      fullscreenVideoSource: this.config.fullscreenVideoSource || 'lrf',
      showTagDate: this.config.showTagDate !== false,
      showTagPlace: this.config.showTagPlace !== false,
      virtualTagGroupBy: this.config.virtualTagGroupBy || 'none',
      dateFormat: this.config.dateFormat || 'iso',
      language: this.config.language,
      coordSystem: this.config.coordSystem,
      mapProvider: this.config.mapProvider || defaultProvider,
      hasGoogleMapsKey: hasSettingsKey || hasEnvKey,
      googleMapsKeySource: keySource,
      hasArcGisKey: hasArcSettingsKey || hasArcEnvKey,
      arcGisKeySource,
      hasAmapKey: hasAmapSettingsKey || hasAmapEnvKey,
      amapKeySource,
      hasAmapSecurityCode: hasAmapSettingsSec || hasAmapEnvSec,
      amapSecurityCodeSource
    }
  }

  public updateSettings(
    patch: Partial<
      Omit<
        AppSettings,
        | 'hasGoogleMapsKey'
        | 'googleMapsKeySource'
        | 'hasArcGisKey'
        | 'arcGisKeySource'
        | 'hasAmapKey'
        | 'amapKeySource'
        | 'hasAmapSecurityCode'
        | 'amapSecurityCodeSource'
      >
    >
  ): AppSettings {
    this.config = {
      ...this.config,
      ...patch
    }
    this.saveConfig()
    return this.getSettings()
  }

  public addLibraryRoot(
    dirPath: string,
    readOnly = false,
    deviceName?: string,
    customLabel?: string
  ): LibraryRoot {
    const normalized = path.resolve(dirPath)
    const existing = this.config.libraryRoots.find(
      (r) => path.resolve(r.path).toLowerCase() === normalized.toLowerCase()
    )
    if (existing) return existing

    const label = customLabel?.trim() || path.basename(normalized) || normalized
    const root: LibraryRoot = {
      id: this.hashId(normalized),
      label,
      path: normalized,
      deviceName: deviceName || label,
      readOnly
    }
    this.config.libraryRoots.push(root)
    this.saveConfig()
    return root
  }

  public renameLibraryRoot(rootId: string, newLabel: string): AppSettings {
    const trimmed = newLabel.trim()
    if (trimmed) {
      const target = this.config.libraryRoots.find((r) => r.id === rootId)
      if (target) {
        target.label = trimmed
        this.saveConfig()
      }
    }
    return this.getSettings()
  }

  public removeLibraryRoot(rootId: string): void {
    this.config.libraryRoots = this.config.libraryRoots.filter((r) => r.id !== rootId)
    this.saveConfig()
  }
}
