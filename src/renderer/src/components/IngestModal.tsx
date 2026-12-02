import React, { useEffect, useState } from 'react'
import { CheckCircle2, FolderOpen, HardDrive, Loader2, Sparkles, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { t } from '../i18n'
import { formatBytes } from '../utils/format'
import type {
  ImportPolicy,
  IngestProgressEvent,
  IngestScanProgressEvent,
  IngestScanResult,
  OrganizationMode
} from '@shared/types'

export const IngestModal: React.FC = () => {
  const {
    settings,
    ingestDrivePath,
    setIngestDrivePath,
    rescanAll,
    showToast
  } = useAppStore()

  const lang = settings?.language || 'en'

  const [scanning, setScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState<IngestScanProgressEvent | null>(null)
  const [scanResult, setScanResult] = useState<IngestScanResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [destRoot, setDestRoot] = useState(settings?.importDestinationRoot || '')
  const [orgMode, setOrgMode] = useState<OrganizationMode>(settings?.organizationMode || 'preserve-original')
  const [importPolicy, setImportPolicy] = useState<ImportPolicy>(settings?.importPolicy || 'copy')
  const [keepLrf, setKeepLrf] = useState<boolean>(settings?.keepLrfProxies ?? true)
  const [clusterEdits, setClusterEdits] = useState<Record<string, { name: string; enabled: boolean }>>({})

  const [progress, setProgress] = useState<IngestProgressEvent | null>(null)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    if (!ingestDrivePath) {
      setScanResult(null)
      setScanProgress(null)
      setError(null)
      setProgress(null)
      setImporting(false)
      return
    }

    setDestRoot(settings?.importDestinationRoot || '')
    setOrgMode(settings?.organizationMode || 'preserve-original')
    setImportPolicy(settings?.importPolicy || 'copy')
    setKeepLrf(settings?.keepLrfProxies ?? true)

    let cancelled = false
    setScanning(true)
    setScanProgress(null)
    setError(null)

    const unsubScan = window.droneMate.onIngestScanProgress((ev) => {
      if (!cancelled) setScanProgress(ev)
    })

    window.droneMate
      .scanDriveForIngest(ingestDrivePath)
      .then((res) => {
        if (cancelled) return
        setScanResult(res)
        const edits: Record<string, { name: string; enabled: boolean }> = {}
        res.clusters.forEach((c) => {
          edits[c.id] = { name: c.suggestedName, enabled: c.newBundles > 0 }
        })
        setClusterEdits(edits)
      })
      .catch((err) => {
        if (!cancelled) setError(String(err))
      })
      .finally(() => {
        if (!cancelled) setScanning(false)
      })

    const unsub = window.droneMate.onIngestProgress((ev) => setProgress(ev))
    return () => {
      cancelled = true
      unsubScan()
      unsub()
    }
  }, [ingestDrivePath])

  if (!ingestDrivePath) return null

  const sampleTripName = scanResult?.clusters[0]
    ? clusterEdits[scanResult.clusters[0].id]?.name || scanResult.clusters[0].suggestedName
    : '20261024 Trip'

  const deviceModel = scanResult?.drive.deviceModel || 'DJI Drone'
  const destPreview =
    orgMode === 'preserve-original'
      ? `${destRoot}\\${deviceModel}\\DCIM\\...  +  Virtual Tag: "${sampleTripName}"`
      : orgMode === 'separate'
        ? `${destRoot}\\${deviceModel}\\Organized\\${sampleTripName}\\`
        : orgMode === 'hybrid'
          ? `${destRoot}\\Organized\\${sampleTripName}\\${deviceModel}\\`
          : `${destRoot}\\Organized\\${sampleTripName}\\`

  const selectedNewCount =
    scanResult?.clusters.reduce(
      (sum, c) => sum + (clusterEdits[c.id]?.enabled ? c.newBundles : 0),
      0
    ) || 0

  const handlePickDest = async (): Promise<void> => {
    const picked = await window.droneMate.pickFolder()
    if (picked) setDestRoot(picked)
  }

  const handleStartImport = async (): Promise<void> => {
    if (!scanResult || selectedNewCount === 0) return
    setImporting(true)
    setError(null)
    try {
      const res = await window.droneMate.executeIngest({
        driveLetter: ingestDrivePath,
        deviceModel: scanResult.drive.deviceModel,
        destinationRoot: destRoot,
        organizationMode: orgMode,
        importPolicy,
        keepLrfProxies: keepLrf,
        clusters: scanResult.clusters.map((c) => ({
          id: c.id,
          folderName: clusterEdits[c.id]?.name || c.suggestedName,
          enabled: Boolean(clusterEdits[c.id]?.enabled)
        }))
      })
      await rescanAll()
      showToast(`Imported ${res.copiedBundles} bundles with virtual tags`)
      setTimeout(() => setIngestDrivePath(null), 700)
    } catch (err) {
      setError(String(err))
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm">
      <div className="w-full max-w-2xl bg-[#101826] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 bg-[#0d1420] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/35 text-sky-400 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <span>{scanResult?.drive.deviceModel || t(lang, 'ingestTitle')}</span>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                  {scanResult?.drive.deviceBrand || 'Auto-Detect'}
                </span>
              </div>
              <div className="text-xs font-mono text-slate-400 truncate">
                {ingestDrivePath} {scanResult ? `· ${scanResult.drive.signatureReason}` : ''}
              </div>
            </div>
          </div>
          <button
            onClick={() => !importing && setIngestDrivePath(null)}
            className="w-7 h-7 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto custom-scroll text-xs">
          {scanning ? (
            <div className="py-10 px-4 flex flex-col items-center justify-center gap-3 text-slate-300">
              <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
              <div className="text-sm font-semibold text-white tabular-nums">
                {scanProgress && scanProgress.totalFiles > 0
                  ? lang === 'zh'
                    ? `已扫描 ${scanProgress.processedFiles} / ${scanProgress.totalFiles} 个媒体文件`
                    : `${scanProgress.processedFiles} / ${scanProgress.totalFiles} scanned`
                  : lang === 'zh'
                    ? '正在统计媒体文件...'
                    : 'Counting media files...'}
              </div>
              <div className="w-full max-w-md space-y-1.5">
                <div className="h-2.5 rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-sky-400 transition-all duration-150"
                    style={{ width: `${scanProgress?.percent ?? 4}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                  <span className="truncate max-w-[280px]">
                    {scanProgress?.currentFile || 'Inspecting DCIM & telemetry...'}
                  </span>
                  <span>
                    {scanProgress?.percent ?? 0}% · {scanProgress?.indexedBundles ?? 0} bundles
                  </span>
                </div>
              </div>
            </div>
          ) : error ? (
            <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-300">{error}</div>
          ) : scanResult ? (
            <>
              {/* Destination & Organization Mode */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">Destination &amp; Organization Mode</span>
                  <button
                    onClick={() => void handlePickDest()}
                    className="px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-200 flex items-center gap-1"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Change Folder</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      ['preserve-original', 'Original Structure + Virtual Tags', 'Keeps DCIM intact (Recommended)'],
                      ['separate', t(lang, 'separateMode'), 'Per-device Organized folders'],
                      ['universal', t(lang, 'universalMode'), 'Merge devices by trip folder'],
                      ['hybrid', t(lang, 'hybridMode'), 'Trip folder / device subfolder']
                    ] as const
                  ).map(([mode, title, desc]) => (
                    <button
                      key={mode}
                      onClick={() => setOrgMode(mode)}
                      className={`text-left p-2.5 rounded-xl border transition ${
                        orgMode === mode
                          ? 'bg-sky-500/15 border-sky-400 text-white'
                          : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="font-semibold leading-snug">{title}</div>
                      <div className="text-[10px] text-slate-400 mt-1">{desc}</div>
                    </button>
                  ))}
                </div>

                <div className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-sky-300 truncate">
                  {destPreview}
                </div>
              </div>

              {/* Detected Spatial-Temporal Clusters (Virtual Date & Place Tags) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>Auto-Generated Virtual Tags ({scanResult.clusters.length})</span>
                  </span>
                  <span className="text-slate-400 font-mono">
                    {scanResult.totalNewBundles} new · {scanResult.totalDuplicateBundles} duplicates skipped
                  </span>
                </div>

                <div className="space-y-2 max-h-56 overflow-y-auto custom-scroll pr-1">
                  {scanResult.clusters.map((c) => {
                    const edit = clusterEdits[c.id] || { name: c.suggestedName, enabled: c.newBundles > 0 }
                    return (
                      <div
                        key={c.id}
                        className={`p-3 rounded-xl border space-y-2 ${
                          edit.enabled ? 'border-sky-500/40 bg-slate-900/70' : 'border-slate-800 bg-slate-950/50 opacity-70'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 font-medium text-slate-100 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={edit.enabled}
                              disabled={c.newBundles === 0}
                              onChange={(e) =>
                                setClusterEdits((prev) => ({
                                  ...prev,
                                  [c.id]: { ...edit, enabled: e.target.checked }
                                }))
                              }
                              className="accent-sky-400"
                            />
                            <span className="font-mono">{c.dateKey}</span>
                            {c.lat != null && c.lng != null && (
                              <span className="text-slate-400 font-mono text-[11px]">
                                ({c.lat.toFixed(4)}°N, {c.lng.toFixed(4)}°E)
                              </span>
                            )}
                          </label>
                          <span className="font-mono text-slate-400">
                            {c.newBundles} new · {formatBytes(c.totalBytes)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-slate-400 shrink-0">Virtual Tag / Name:</span>
                          <input
                            type="text"
                            value={edit.name}
                            onChange={(e) =>
                              setClusterEdits((prev) => ({
                                ...prev,
                                [c.id]: { ...edit, name: e.target.value }
                              }))
                            }
                            className="flex-1 h-7 px-2.5 rounded-md bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                        </div>

                        {c.duplicateBundles > 0 && (
                          <div className="text-[11px] text-emerald-400">
                            Dedup: {c.duplicateBundles} already in library (skipped)
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Policy Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl border border-slate-800 bg-slate-900/50 flex items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-200">
                    <input
                      type="radio"
                      checked={importPolicy === 'copy'}
                      onChange={() => setImportPolicy('copy')}
                      className="accent-sky-400"
                    />
                    <span>{t(lang, 'copyVerify')}</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                    <input
                      type="radio"
                      checked={importPolicy === 'move'}
                      onChange={() => setImportPolicy('move')}
                      className="accent-sky-400"
                    />
                    <span>{t(lang, 'moveFiles')}</span>
                  </label>
                </div>

                <label className="p-2.5 rounded-xl border border-slate-800 bg-slate-900/50 flex items-center gap-2 cursor-pointer text-slate-200">
                  <input
                    type="checkbox"
                    checked={keepLrf}
                    onChange={(e) => setKeepLrf(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <span>{t(lang, 'keepLrf')}</span>
                </label>
              </div>

              {/* Live Copy/Import Progress */}
              {progress && (
                <div className="p-3 rounded-xl border border-sky-500/40 bg-sky-500/10 space-y-2">
                  <div className="flex items-center justify-between font-medium text-sky-200 gap-2">
                    <span className="flex items-center gap-1.5 truncate">
                      {progress.status === 'completed' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
                      )}
                      <span className="truncate">{progress.currentFile}</span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      {progress.copiedFiles} / {progress.totalFiles} files · {progress.percent}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                    <div className="h-full bg-sky-400 transition-all duration-150" style={{ width: `${progress.percent}%` }} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                    <span>
                      {progress.copiedBundles} / {progress.totalBundles} bundles
                    </span>
                    <span>
                      {formatBytes(progress.bytesCopied)} / {formatBytes(progress.totalBytes)}
                    </span>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0d1420] flex items-center justify-between">
          <span className="text-xs text-slate-400">
            {scanResult ? `${selectedNewCount} new bundles ready` : 'Read-only scan'}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => !importing && setIngestDrivePath(null)}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:border-slate-500"
            >
              {t(lang, 'dismiss')}
            </button>
            <button
              disabled={importing || scanning || selectedNewCount === 0}
              onClick={() => void handleStartImport()}
              className="px-4 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-40"
            >
              {importing ? t(lang, 'importing') : `${t(lang, 'startImport')} (${selectedNewCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
