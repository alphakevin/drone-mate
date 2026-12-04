import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Copy, FolderInput, FolderOpen, HardDrive, Link2, Loader2, Sparkles, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { t } from '../i18n'
import { formatBytes, formatDateByStyle, formatVirtualTagDisplay, getVirtualTagGroupMeta } from '../utils/format'
import { isModalSubmitShortcut } from '../utils/shortcuts'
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
    connectedDrives,
    ingestModalOpen,
    ingestDrivePath,
    setIngestDrivePath,
    closeIngestModal,
    rescanAll,
    showToast
  } = useAppStore()

  const lang = settings?.language || 'en'
  const showTagDate = settings?.showTagDate ?? true
  const showTagPlace = settings?.showTagPlace ?? true
  const virtualTagGroupBy = settings?.virtualTagGroupBy || 'none'
  const dateFormat = settings?.dateFormat || 'iso'
  const sep = window.droneMate.platform === 'win32' ? '\\' : '/'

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
  const submitHandlerRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!ingestModalOpen) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (!importing) {
          e.preventDefault()
          e.stopPropagation()
          closeIngestModal()
        }
      } else if (isModalSubmitShortcut(e)) {
        e.preventDefault()
        submitHandlerRef.current?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ingestModalOpen, importing, closeIngestModal])

  // Reset defaults when modal opens
  useEffect(() => {
    if (!ingestModalOpen) {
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
  }, [ingestModalOpen])

  // Scan whenever source path changes while modal is open
  useEffect(() => {
    if (!ingestModalOpen || !ingestDrivePath) {
      setScanResult(null)
      setScanProgress(null)
      setError(null)
      setScanning(false)
      return
    }

    let cancelled = false
    setScanning(true)
    setScanProgress(null)
    setScanResult(null)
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
          edits[c.id] = {
            name: formatVirtualTagDisplay(c.suggestedName, true, true),
            enabled: c.newBundles > 0
          }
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
  }, [ingestModalOpen, ingestDrivePath])

  const targetLibraryOptions = useMemo(() => {
    const seen = new Set<string>()
    const list: Array<{ label: string; path: string }> = []
    if (settings?.importDestinationRoot) {
      seen.add(settings.importDestinationRoot.toLowerCase())
      list.push({
        label: lang === 'zh' ? '默认导入库' : 'Default Library',
        path: settings.importDestinationRoot
      })
    }
    for (const r of settings?.libraryRoots || []) {
      if (r.readOnly) continue
      const key = r.path.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        list.push({ label: r.label, path: r.path })
      }
    }
    return list
  }, [settings, lang])

  if (!ingestModalOpen) return null

  const isInstance = importPolicy === 'instance'

  const sampleTripName = scanResult?.clusters[0]
    ? clusterEdits[scanResult.clusters[0].id]?.name || scanResult.clusters[0].suggestedName
    : '2026-10-24 Trip'

  const deviceModel = scanResult?.drive.deviceModel || 'DJI Drone'
  const destPreview =
    orgMode === 'preserve-original'
      ? `${destRoot}${sep}${deviceModel}${sep}DCIM${sep}...  +  Virtual Tag: "${sampleTripName}"`
      : orgMode === 'separate'
        ? `${destRoot}${sep}${deviceModel}${sep}Organized${sep}${sampleTripName}${sep}`
        : orgMode === 'hybrid'
          ? `${destRoot}${sep}Organized${sep}${sampleTripName}${sep}${deviceModel}${sep}`
          : `${destRoot}${sep}Organized${sep}${sampleTripName}${sep}`

  const selectedNewCount =
    scanResult?.clusters.reduce((sum, c) => sum + (clusterEdits[c.id]?.enabled ? c.newBundles : 0), 0) || 0
  const selectedNewBytes =
    scanResult?.clusters.reduce((sum, c) => sum + (clusterEdits[c.id]?.enabled ? c.totalBytes : 0), 0) || 0

  const handlePickSource = async (): Promise<void> => {
    const picked = await window.droneMate.pickFolder()
    if (picked) setIngestDrivePath(picked)
  }

  const handlePickDest = async (): Promise<void> => {
    const picked = await window.droneMate.pickFolder()
    if (picked) setDestRoot(picked)
  }

  const canSubmit =
    !importing &&
    !scanning &&
    Boolean(ingestDrivePath) &&
    Boolean(scanResult) &&
    (isInstance ? true : Boolean(destRoot.trim()) && selectedNewCount > 0)

  const handleStartImport = async (): Promise<void> => {
    if (!canSubmit || !scanResult || !ingestDrivePath) return
    setImporting(true)
    setError(null)
    try {
      const res = await window.droneMate.executeIngest({
        driveLetter: ingestDrivePath,
        deviceModel: scanResult.drive.deviceModel,
        destinationRoot: isInstance ? ingestDrivePath : destRoot,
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
      showToast(
        isInstance
          ? lang === 'zh'
            ? `已原地挂载并索引 ${res.copiedBundles} 组媒体（未复制或移动文件）`
            : `Mounted & indexed ${res.copiedBundles} bundles in place (no files copied)`
          : lang === 'zh'
            ? `已导入 ${res.copiedBundles} 组媒体并生成虚拟标签`
            : `Imported ${res.copiedBundles} bundles with virtual tags`
      )
      setTimeout(() => closeIngestModal(), 700)
    } catch (err) {
      setError(String(err))
    } finally {
      setImporting(false)
    }
  }
  submitHandlerRef.current = () => {
    void handleStartImport()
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
                <span>{scanResult?.drive.deviceModel || t(lang, 'ingest.title')}</span>
                {scanResult && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                    {scanResult.drive.deviceBrand || 'Auto-Detect'}
                  </span>
                )}
              </div>
              <div className="text-xs font-mono text-slate-400 truncate">
                {ingestDrivePath
                  ? `${ingestDrivePath}${scanResult ? ` · ${scanResult.drive.signatureReason}` : ''}`
                  : lang === 'zh'
                    ? '请选择存储卡、移动硬盘或 NAS 目录作为来源'
                    : 'Choose a TF card, external drive, or NAS folder as source'}
              </div>
            </div>
          </div>
          <button
            onClick={() => !importing && closeIngestModal()}
            className="w-7 h-7 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto custom-scroll text-xs">
          {/* 1. Source Selector (TF Card / Drive / NAS Folder) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">
                {lang === 'zh' ? '来源（存储卡 / 移动硬盘 / NAS）' : 'Source (TF Card / Drive / NAS)'}
              </span>
              <button
                type="button"
                disabled={importing}
                onClick={() => void handlePickSource()}
                className="px-2.5 py-1 rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                <span>{lang === 'zh' ? '选择来源目录...' : 'Browse Source...'}</span>
              </button>
            </div>

            {connectedDrives.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {connectedDrives.map((d) => {
                  const selected = ingestDrivePath === d.driveLetter
                  return (
                    <button
                      key={d.driveLetter}
                      type="button"
                      disabled={importing}
                      onClick={() => setIngestDrivePath(d.driveLetter)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 transition ${
                        selected
                          ? 'bg-sky-500/15 border-sky-400 text-sky-200'
                          : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <HardDrive className="w-3 h-3 text-emerald-400" />
                      <span className="font-medium">{d.deviceModel}</span>
                      <span className="font-mono text-slate-400">({d.driveLetter})</span>
                    </button>
                  )
                })}
              </div>
            )}

            <div className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-200 truncate">
              {ingestDrivePath || (lang === 'zh' ? '尚未选择来源路径' : 'No source path selected')}
            </div>
          </div>

          {/* 2. Import Mode Selector (Copy | Move | Instance) */}
          <div className="space-y-2">
            <span className="font-semibold text-slate-200">
              {lang === 'zh' ? '导入方式' : 'Import Mode'}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  [
                    'copy',
                    t(lang, 'ingest.copyVerify'),
                    lang === 'zh' ? '复制到目标媒体库并校验，保留源盘文件' : 'Copy & verify to target library, keep source intact',
                    <Copy key="copy" className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  ],
                  [
                    'move',
                    t(lang, 'ingest.moveFiles'),
                    lang === 'zh' ? '复制到目标库校验后删除源文件' : 'Copy, verify, then remove files from source',
                    <FolderInput key="move" className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  ],
                  [
                    'instance',
                    t(lang, 'ingest.instanceMode'),
                    t(lang, 'ingest.instanceModeDesc'),
                    <Link2 key="instance" className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ]
                ] as const
              ).map(([policy, title, desc, icon]) => (
                <button
                  key={policy}
                  type="button"
                  disabled={importing}
                  onClick={() => setImportPolicy(policy)}
                  className={`text-left p-2.5 rounded-xl border transition ${
                    importPolicy === policy
                      ? policy === 'instance'
                        ? 'bg-emerald-500/15 border-emerald-400 text-white'
                        : 'bg-sky-500/15 border-sky-400 text-white'
                      : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="font-semibold leading-snug flex items-center gap-1.5">
                    {icon}
                    <span>{title}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1 leading-relaxed">{desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* 3. Target Media Library (hidden in Instance mode; replaced with In-Place notice) */}
          {isInstance ? (
            <div className="p-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-200 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{lang === 'zh' ? '原地实例模式（零复制 · 只读挂载）' : 'Instance (In-Place) Mode — Zero Copy, Read-Only'}</span>
              </div>
              <p className="text-[11px] text-emerald-200/80 leading-relaxed">
                {lang === 'zh'
                  ? '媒体文件将直接保留在来源位置（移动硬盘 / NAS），不会复制、移动或修改任何文件；Drone Mate 仅将其注册为只读媒体库并保存虚拟日期/地点标签。'
                  : 'Files stay right where they are on your external drive or NAS. No files are copied, moved, or modified; Drone Mate registers the source as a read-only library root with virtual tags.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">
                  {lang === 'zh' ? '目标媒体库与归档方式' : 'Target Media Library & Organization'}
                </span>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handlePickDest()}
                  className="px-2.5 py-1 rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                  <span>{lang === 'zh' ? '选择目标媒体库...' : 'Browse Target...'}</span>
                </button>
              </div>

              {targetLibraryOptions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {targetLibraryOptions.map((opt) => {
                    const selected = destRoot.toLowerCase() === opt.path.toLowerCase()
                    return (
                      <button
                        key={opt.path}
                        type="button"
                        disabled={importing}
                        onClick={() => setDestRoot(opt.path)}
                        title={opt.path}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] transition ${
                          selected
                            ? 'bg-sky-500/15 border-sky-400 text-sky-200'
                            : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    ['preserve-original', 'Original Structure + Virtual Tags', 'Keeps DCIM intact (Recommended)'],
                    ['separate', t(lang, 'ingest.separateMode'), 'Per-device Organized folders'],
                    ['universal', t(lang, 'ingest.universalMode'), 'Merge devices by trip folder'],
                    ['hybrid', t(lang, 'ingest.hybridMode'), 'Trip folder / device subfolder']
                  ] as const
                ).map(([mode, title, desc]) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={importing}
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
                {destRoot ? destPreview : lang === 'zh' ? '请选择目标媒体库目录' : 'Select a target media library folder'}
              </div>

              <label className="p-2.5 rounded-xl border border-slate-800 bg-slate-900/50 flex items-center gap-2 cursor-pointer text-slate-200">
                <input
                  type="checkbox"
                  checked={keepLrf}
                  onChange={(e) => setKeepLrf(e.target.checked)}
                  className="accent-sky-400"
                />
                <span>{t(lang, 'ingest.keepLrf')}</span>
              </label>
            </div>
          )}

          {/* 4. Scan Status / Clusters */}
          {!ingestDrivePath ? (
            <div className="py-8 px-4 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 text-center text-slate-400">
              {lang === 'zh'
                ? '点击上方「选择来源目录...」或选择已连接的存储卡，开始扫描媒体文件。'
                : 'Click "Browse Source..." above or select a connected drive to scan media files.'}
            </div>
          ) : scanning ? (
            <div className="py-8 px-4 flex flex-col items-center justify-center gap-3 text-slate-300">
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
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Auto-Generated Virtual Tags ({scanResult.clusters.length})</span>
                </span>
                <span className="text-slate-400 font-mono">
                  {scanResult.totalNewBundles} new · {formatBytes(scanResult.totalNewBytes)} ·{' '}
                  {scanResult.totalDuplicateBundles} duplicates skipped
                </span>
              </div>

              <div className="space-y-2.5 max-h-52 overflow-y-auto custom-scroll pr-1">
                {(() => {
                  const grouped: Array<{ key: string; label: string | null; items: typeof scanResult.clusters }> = []
                  if (virtualTagGroupBy === 'none') {
                    grouped.push({ key: 'all', label: null, items: scanResult.clusters })
                  } else {
                    const map = new Map<string, { label: string; items: typeof scanResult.clusters }>()
                    for (const c of scanResult.clusters) {
                      const meta = getVirtualTagGroupMeta(c.dateKey, virtualTagGroupBy, dateFormat, lang)
                      const existing = map.get(meta.key)
                      if (existing) existing.items.push(c)
                      else map.set(meta.key, { label: meta.label, items: [c] })
                    }
                    for (const [key, g] of Array.from(map.entries()).sort(([a], [b]) => b.localeCompare(a))) {
                      grouped.push({ key, label: g.label, items: g.items })
                    }
                  }

                  return grouped.map((grp) => (
                    <div key={grp.key} className="space-y-1.5">
                      {grp.label && (
                        <div className="px-1 text-[11px] font-semibold text-amber-300/90 flex items-center justify-between">
                          <span>{grp.label}</span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {grp.items.reduce((s, x) => s + x.newBundles, 0)} new ·{' '}
                            {formatBytes(grp.items.reduce((s, x) => s + x.totalBytes, 0))}
                          </span>
                        </div>
                      )}
                      {grp.items.map((c) => {
                        const edit = clusterEdits[c.id] || {
                          name: formatVirtualTagDisplay(c.suggestedName, true, true),
                          enabled: c.newBundles > 0
                        }
                        const formattedPreview = formatVirtualTagDisplay(
                          edit.name,
                          showTagDate,
                          showTagPlace,
                          dateFormat,
                          virtualTagGroupBy,
                          lang
                        )
                        return (
                          <div
                            key={c.id}
                            className={`p-3 rounded-xl border space-y-2 ${
                              edit.enabled
                                ? 'border-sky-500/40 bg-slate-900/70'
                                : 'border-slate-800 bg-slate-950/50 opacity-70'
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
                                <span className="font-mono">
                                  {formatDateByStyle(c.dateKey, dateFormat, virtualTagGroupBy, lang)}
                                </span>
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

                            {formattedPreview !== edit.name && (
                              <div className="text-[11px] text-sky-300/85 font-mono truncate">
                                {lang === 'zh' ? '显示为:' : 'Displays as:'} {formattedPreview}
                              </div>
                            )}

                            {c.duplicateBundles > 0 && (
                              <div className="text-[11px] text-emerald-400">
                                Dedup: {c.duplicateBundles} already in library (skipped)
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ))
                })()}
              </div>
            </div>
          ) : null}

          {/* Live Copy / Mount Progress */}
          {progress && (
            <div className="p-3 rounded-xl border border-sky-500/40 bg-sky-500/10 space-y-2">
              <div className="flex items-center justify-between font-medium text-sky-200 gap-2">
                <span className="flex items-center gap-1.5 truncate">
                  {progress.status === 'completed' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
                  )}
                  <span className="truncate">{progress.message || progress.currentFile}</span>
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  {isInstance
                    ? `${progress.percent}%`
                    : `${progress.copiedFiles} / ${progress.totalFiles} files · ${progress.percent}%`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                <div className="h-full bg-sky-400 transition-all duration-150" style={{ width: `${progress.percent}%` }} />
              </div>
              {!isInstance && (
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                  <span>
                    {progress.copiedBundles} / {progress.totalBundles} bundles
                  </span>
                  <span>
                    {formatBytes(progress.bytesCopied)} / {formatBytes(progress.totalBytes)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0d1420] flex items-center justify-between">
          <span className="text-xs text-slate-400 font-mono">
            {scanResult
              ? isInstance
                ? lang === 'zh'
                  ? `原地索引 ${selectedNewCount} 组新媒体 · ${formatBytes(selectedNewBytes)}（零复制）`
                  : `Index ${selectedNewCount} bundles · ${formatBytes(selectedNewBytes)} in place (zero copy)`
                : lang === 'zh'
                  ? `已选 ${selectedNewCount} 组新媒体 · 共 ${formatBytes(selectedNewBytes)}`
                  : `${selectedNewCount} new bundles ready · ${formatBytes(selectedNewBytes)}`
              : lang === 'zh'
                ? '等待选择来源'
                : 'Select a source to scan'}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => !importing && closeIngestModal()}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:border-slate-500"
            >
              {t(lang, 'common.dismiss')}
            </button>
            <button
              disabled={!canSubmit}
              onClick={() => void handleStartImport()}
              className={`px-4 py-1.5 rounded-lg text-slate-950 text-xs font-semibold disabled:opacity-40 ${
                isInstance ? 'bg-emerald-400 hover:bg-emerald-300' : 'bg-sky-500 hover:bg-sky-400'
              }`}
            >
              {importing
                ? t(lang, 'ingest.importing')
                : isInstance
                  ? `${t(lang, 'ingest.mountInPlace')} (${selectedNewCount})`
                  : `${t(lang, 'ingest.startImport')} (${selectedNewCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
