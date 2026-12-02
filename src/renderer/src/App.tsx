import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Folder,
  HardDriveDownload,
  Languages,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Search,
  Settings
} from 'lucide-react'
import { useAppStore } from './store/useAppStore'
import { t } from './i18n'
import { BrowseView } from './components/BrowseView'
import { MapView } from './components/MapView'
import { IngestModal } from './components/IngestModal'
import { SettingsModal } from './components/SettingsModal'
import { EditTagModal } from './components/EditTagModal'
import { FullscreenPlayer } from './components/FullscreenPlayer'

export const App: React.FC = () => {
  const {
    settings,
    mainView,
    setMainView,
    searchQuery,
    setSearchQuery,
    connectedDrives,
    setConnectedDrives,
    setIngestDrivePath,
    setSettingsOpen,
    isScanning,
    scanProgress,
    setScanProgress,
    rescanAll,
    bootstrap,
    updateSettings,
    toastMessage,
    toastVariant,
    applyFolderRefresh,
    applyTagsUpdate,
    showToast
  } = useAppStore()

  const lang = settings?.language || 'en'
  // Lazy-mount MapView on first visit, then keep it mounted (hidden) so Google Maps
  // retains exact center, zoom, tiles, and avoids extra map load charges on tab switches!
  const [mapMounted, setMapMounted] = useState(false)

  useEffect(() => {
    if (mainView === 'map' && !mapMounted) {
      setMapMounted(true)
    }
  }, [mainView, mapMounted])

  useEffect(() => {
    void bootstrap()

    const unsubScan = window.droneMate.onScanProgress((ev) => setScanProgress(ev))
    const unsubFolder = window.droneMate.onFolderRefreshed
      ? window.droneMate.onFolderRefreshed((snap) => applyFolderRefresh(snap))
      : () => {}
    const unsubTags = window.droneMate.onTagsUpdated
      ? window.droneMate.onTagsUpdated((upd) => applyTagsUpdate(upd))
      : () => {}
    const unsubDetected = window.droneMate.onDriveDetected((drive) => {
      showToast(`${t(lang, 'driveDetected')}: ${drive.deviceModel} (${drive.driveLetter})`)
      setIngestDrivePath(drive.driveLetter)
    })
    const unsubChanged = window.droneMate.onDrivesChanged((drives) => setConnectedDrives(drives))

    return () => {
      unsubScan()
      unsubFolder()
      unsubTags()
      unsubDetected()
      unsubChanged()
    }
  }, [])

  const handleImportButton = async (): Promise<void> => {
    if (connectedDrives.length > 0) {
      setIngestDrivePath(connectedDrives[0].driveLetter)
      return
    }
    const picked = await window.droneMate.pickFolder()
    if (picked) setIngestDrivePath(picked)
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b1018] text-slate-100 overflow-hidden">
      {/* Top Application Bar */}
      <header className="h-12 px-4 border-b border-slate-800 bg-[#0e1520] flex items-center justify-between gap-3 shrink-0 z-30">
        {/* Left: Brand + Main View Switcher (Browse vs Map View) */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-sky-500 text-slate-950 flex items-center justify-center font-bold text-xs shadow-sm">
              DM
            </div>
            <span className="font-semibold text-sm tracking-tight hidden sm:inline">Drone Mate</span>
          </div>

          <div className="h-5 w-px bg-slate-800" />

          <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
            <button
              onClick={() => setMainView('browse')}
              className={`px-3 py-1 rounded-md font-medium flex items-center gap-1.5 transition ${
                mainView === 'browse' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Folder className="w-3.5 h-3.5" />
              <span>{t(lang, 'browse')}</span>
            </button>
            <button
              onClick={() => setMainView('map')}
              className={`px-3 py-1 rounded-md font-medium flex items-center gap-1.5 transition ${
                mainView === 'map' ? 'bg-sky-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>{t(lang, 'mapView')}</span>
            </button>
          </div>
        </div>

        {/* Center: Global Search */}
        <div className="flex-1 max-w-md hidden md:block">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t(lang, 'searchPlaceholder')}
              className="w-full h-8 pl-8 pr-3 text-xs rounded-lg bg-slate-950/90 border border-slate-800 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        {/* Right: Scan Status, Import Card, Language, Settings */}
        <div className="flex items-center gap-2 shrink-0 text-xs">
          {isScanning && (
            <div className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-300 flex items-center gap-1.5 font-mono tabular-nums">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>
                {scanProgress && scanProgress.totalFiles > 0
                  ? `${scanProgress.scannedFiles} / ${scanProgress.totalFiles} scanned`
                  : t(lang, 'scanning')}
              </span>
            </div>
          )}

          <button
            onClick={() => void handleImportButton()}
            className="h-8 px-3 rounded-lg bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 transition flex items-center gap-1.5"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>
              {connectedDrives.length > 0
                ? `${connectedDrives[0].deviceModel} (${connectedDrives[0].driveLetter})`
                : t(lang, 'importCard')}
            </span>
          </button>

          <button
            disabled={isScanning}
            onClick={() => void rescanAll()}
            title={t(lang, 'rescan')}
            className="h-8 w-8 rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 text-slate-300 flex items-center justify-center disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={() => void updateSettings({ language: lang === 'en' ? 'zh' : 'en' })}
            title="Switch EN / 简体中文"
            className="h-8 px-2 rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 text-slate-300 flex items-center gap-1 font-mono"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{lang === 'en' ? '中文' : 'EN'}</span>
          </button>

          <button
            onClick={() => setSettingsOpen(true)}
            title={t(lang, 'settings')}
            className="h-8 w-8 rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 text-slate-300 flex items-center justify-center"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Active Main Page Views (keep MapView mounted once opened to retain exact center & zoom) */}
      <div className={mainView === 'browse' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
        <BrowseView />
      </div>
      {mapMounted && (
        <div className={mainView === 'map' ? 'flex-1 flex min-h-0 overflow-hidden' : 'hidden'}>
          <MapView />
        </div>
      )}

      {/* Modals & Full-Screen Media Player */}
      <IngestModal />
      <SettingsModal />
      <EditTagModal />
      <FullscreenPlayer />

      {/* Auto-Dismiss Toast / Warning Notification */}
      {toastMessage && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-3.5 py-2.5 rounded-lg shadow-xl text-xs font-medium flex items-center gap-2 border ${
            toastVariant === 'warning'
              ? 'bg-amber-950/95 border-amber-400/70 text-amber-100'
              : 'bg-[#101826] border-sky-500/60 text-slate-100'
          }`}
        >
          {toastVariant === 'warning' ? (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          )}
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  )
}
