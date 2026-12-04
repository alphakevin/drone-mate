import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Compass,
  Copy,
  Download,
  FolderOpen,
  Globe2,
  Layers,
  LayoutGrid,
  List,
  MapPin,
  Maximize2,
  Palette,
  Pencil,
  Play,
  Star
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { revealInOsLabel, t } from '../i18n'
import {
  computeTrackSpeeds,
  dedupeBundlesByAsset,
  formatBytes,
  formatDuration,
  formatVirtualTagDisplay,
  sampleTrackAtTime,
  sampleTrackSpeedAtTime,
  thumbUrl
} from '../utils/format'
import { FlightMapContainer } from './map/FlightMapContainer'
import { getMapProvider } from './map/registry'
import { VideoHudPlayer } from './VideoHudPlayer'
import { SelectMenu } from './SelectMenu'
import {
  getShortcutLabel,
  hasNonShiftModifier,
  isCopyPathShortcut,
  isEditTagShortcut,
  isExportGpxShortcut,
  isRevealShortcut,
  isTextInputTarget,
  withShortcutHint
} from '../utils/shortcuts'
import type { Language, MediaBundle, TelemetryPoint } from '@shared/types'

const FlightTelemetrySparkline: React.FC<{
  track: TelemetryPoint[]
  currentTimeSec: number
  lang: Language
  onSeek: (sec: number) => void
}> = ({ track, currentTimeSec, lang, onSeek }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const draggingRef = useRef(false)
  const [showAlt, setShowAlt] = useState(true)
  const [showSpeed, setShowSpeed] = useState(true)
  const [canvasWidth, setCanvasWidth] = useState(0)

  const speeds = useMemo(() => computeTrackSpeeds(track), [track])
  const stats = useMemo(() => {
    if (track.length < 2) return null
    let minAlt = Infinity
    let maxAlt = -Infinity
    let maxSpeed = 0
    for (let i = 0; i < track.length; i++) {
      const a = track[i].relAlt
      if (a < minAlt) minAlt = a
      if (a > maxAlt) maxAlt = a
      if (speeds[i] > maxSpeed) maxSpeed = speeds[i]
    }
    return {
      minAlt,
      maxAlt,
      maxSpeed,
      maxT: Math.max(0.1, track[track.length - 1].t)
    }
  }, [track, speeds])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width || 0
      if (w > 0) setCanvasWidth(Math.round(w))
    })
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !stats || track.length < 2) return
    const rect = canvas.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    if (rect.width === 0 || rect.height === 0) return
    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(dpr, dpr)
    const w = rect.width
    const h = rect.height
    const padY = 5
    const plotH = Math.max(1, h - padY * 2)

    const minA = stats.minAlt - 0.5
    const maxA = stats.maxAlt + 0.5
    const altRange = Math.max(0.1, maxA - minA)
    const maxS = Math.max(1.5, stats.maxSpeed * 1.1)
    const maxT = stats.maxT

    ctx.clearRect(0, 0, w, h)

    // Subtle mid reference grid line
    ctx.beginPath()
    ctx.moveTo(0, h / 2)
    ctx.lineTo(w, h / 2)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)'
    ctx.lineWidth = 1
    ctx.stroke()

    const altY = (val: number): number => h - padY - ((val - minA) / altRange) * plotH
    const speedY = (val: number): number => h - padY - (Math.min(maxS, Math.max(0, val)) / maxS) * plotH

    // 1. Relative Altitude curve (Sky blue)
    if (showAlt) {
      ctx.beginPath()
      track.forEach((p, idx) => {
        const x = (p.t / maxT) * w
        const y = altY(p.relAlt)
        if (idx === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 2
      ctx.stroke()

      ctx.lineTo(w, h)
      ctx.lineTo(0, h)
      ctx.closePath()
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)'
      ctx.fill()
    }

    // 2. Instant Flying Speed curve overlaid (Amber)
    if (showSpeed) {
      ctx.beginPath()
      track.forEach((p, idx) => {
        const x = (p.t / maxT) * w
        const y = speedY(speeds[idx] ?? 0)
        if (idx === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.strokeStyle = '#f59e0b'
      ctx.lineWidth = 1.8
      ctx.stroke()

      ctx.lineTo(w, h)
      ctx.lineTo(0, h)
      ctx.closePath()
      ctx.fillStyle = showAlt ? 'rgba(245, 158, 11, 0.08)' : 'rgba(245, 158, 11, 0.15)'
      ctx.fill()
    }

    // 3. Synchronized playhead line + curve intersection dots
    const px = Math.min(w, Math.max(0, (currentTimeSec / maxT) * w))
    ctx.beginPath()
    ctx.moveTo(px, 0)
    ctx.lineTo(px, h)
    ctx.strokeStyle = '#f8fafc'
    ctx.lineWidth = 1.5
    ctx.stroke()

    if (showAlt) {
      const sampledAlt = sampleTrackAtTime(track, currentTimeSec)?.pt.relAlt
      if (typeof sampledAlt === 'number') {
        ctx.beginPath()
        ctx.arc(px, altY(sampledAlt), 3.2, 0, Math.PI * 2)
        ctx.fillStyle = '#38bdf8'
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1.2
        ctx.stroke()
      }
    }

    if (showSpeed) {
      const sampledSpd = sampleTrackSpeedAtTime(track, speeds, currentTimeSec)
      if (typeof sampledSpd === 'number') {
        ctx.beginPath()
        ctx.arc(px, speedY(sampledSpd), 3.2, 0, Math.PI * 2)
        ctx.fillStyle = '#f59e0b'
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1.2
        ctx.stroke()
      }
    }
  }, [track, speeds, stats, currentTimeSec, showAlt, showSpeed, canvasWidth])

  if (!stats || track.length < 2) return null

  const liveAlt = sampleTrackAtTime(track, currentTimeSec)?.pt.relAlt
  const liveSpeedMs = sampleTrackSpeedAtTime(track, speeds, currentTimeSec)

  const toggleSeries = (series: 'alt' | 'speed'): void => {
    if (series === 'alt') {
      const next = !showAlt
      setShowAlt(next)
      if (!next && !showSpeed) setShowSpeed(true)
    } else {
      const next = !showSpeed
      setShowSpeed(next)
      if (!next && !showAlt) setShowAlt(true)
    }
  }

  const seekAtClientX = (clientX: number, target: HTMLCanvasElement): void => {
    const rect = target.getBoundingClientRect()
    if (rect.width <= 0) return
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    onSeek(frac * stats.maxT)
  }

  return (
    <div className="border-t border-slate-800 px-3 py-2 bg-[#0e1520] shrink-0 select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => toggleSeries('alt')}
            title={lang === 'zh' ? '显示或隐藏相对高度曲线' : 'Toggle relative altitude curve'}
            className={`px-1.5 py-0.5 rounded border font-mono tabular-nums flex items-center gap-1.5 transition ${
              showAlt
                ? 'bg-sky-500/15 border-sky-500/45 text-sky-200'
                : 'bg-slate-900/70 border-slate-800 text-slate-500 hover:text-slate-300'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${showAlt ? 'bg-sky-400' : 'bg-slate-600'}`} />
            <span>{lang === 'zh' ? '高度' : 'ALT'}</span>
            {liveAlt != null && <strong className={showAlt ? 'text-sky-300' : 'text-slate-500'}>{liveAlt.toFixed(1)}m</strong>}
          </button>

          <button
            type="button"
            onClick={() => toggleSeries('speed')}
            title={lang === 'zh' ? '显示或隐藏飞行速度曲线' : 'Toggle flying speed curve'}
            className={`px-1.5 py-0.5 rounded border font-mono tabular-nums flex items-center gap-1.5 transition ${
              showSpeed
                ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                : 'bg-slate-900/70 border-slate-800 text-slate-500 hover:text-slate-300'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${showSpeed ? 'bg-amber-400' : 'bg-slate-600'}`} />
            <span>{lang === 'zh' ? '速度' : 'SPD'}</span>
            {liveSpeedMs != null && (
              <strong className={showSpeed ? 'text-amber-300' : 'text-slate-500'}>
                {liveSpeedMs.toFixed(1)} m/s
              </strong>
            )}
          </button>

          <span className="text-slate-500 hidden lg:inline">
            {lang === 'zh' ? '· 点击或拖动同步视频与地图' : '· Click or drag to sync video & map'}
          </span>
        </div>

        <span className="font-mono tabular-nums text-slate-400">
          {showAlt && (
            <>
              Alt {stats.minAlt.toFixed(1)}–{stats.maxAlt.toFixed(1)}m
            </>
          )}
          {showAlt && showSpeed && ' · '}
          {showSpeed && (
            <>
              Max {stats.maxSpeed.toFixed(1)} m/s ({(stats.maxSpeed * 3.6).toFixed(0)} km/h)
            </>
          )}
        </span>
      </div>

      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          draggingRef.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          seekAtClientX(e.clientX, e.currentTarget)
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return
          seekAtClientX(e.clientX, e.currentTarget)
        }}
        onPointerUp={(e) => {
          draggingRef.current = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false
        }}
        className="w-full h-14 block cursor-pointer rounded bg-slate-950/60 border border-slate-800/70"
      />
    </div>
  )
}

export const MapView: React.FC = () => {
  const {
    settings,
    bundles,
    pois,
    tracks,
    mapScope,
    setMapScope,
    activePoiId,
    activeMapBundleId,
    selectMapBundle,
    mapDeviceFilter,
    setMapDeviceFilter,
    poiMode,
    setPoiMode,
    poiLens,
    setPoiLens,
    poiOrient,
    setPoiOrient,
    poiKind,
    setPoiKind,
    mapLayer,
    setMapLayer,
    mapDimension,
    setMapDimension,
    cameraSyncMode,
    setCameraSyncMode,
    colorByAlt,
    setColorByAlt,
    currentTimeSec,
    setCurrentTimeSec,
    updateSettings,
    openFullscreen,
    openEditTagModal,
    toggleStar,
    handleMissingSource,
    showToast,
    ensureTrackLoaded
  } = useAppStore()

  const lang = settings?.language || 'en'
  const coordSystem = settings?.coordSystem || 'wgs84'
  const showTagDate = settings?.showTagDate ?? true
  const showTagPlace = settings?.showTagPlace ?? true
  const dateFormat = settings?.dateFormat || 'iso'

  const activePoi = useMemo(() => {
    return pois.find((p) => p.id === activePoiId) || pois[0] || null
  }, [pois, activePoiId])

  // All unique assets belonging to the active POI (deduplicated across copied folders)
  const poiBundles = useMemo(() => {
    if (!activePoi) return []
    return dedupeBundlesByAsset(
      bundles.filter((b) => (b.poiKey || `${b.dateKey}_${b.folderName}`) === activePoi.id)
    )
  }, [bundles, activePoi])

  // Preload tracks & watch active POI folder for external file deletions
  useEffect(() => {
    poiBundles.filter((b) => b.hasTrack).forEach((b) => void ensureTrackLoaded(b.id))
    const watchDir = activePoi?.folderPaths[0] || null
    if (watchDir && window.droneMate.watchFolder) {
      void window.droneMate.watchFolder(watchDir)
    }
  }, [activePoi?.id])

  const allDevices = useMemo(() => {
    const s = new Set<string>()
    bundles.forEach((b) => s.add(b.deviceName))
    return Array.from(s).sort()
  }, [bundles])

  const poiLenses = useMemo(() => {
    const s = new Set<number>()
    poiBundles.forEach((b) => {
      if (b.focalLength) s.add(b.focalLength)
    })
    return Array.from(s).sort((a, b) => a - b)
  }, [poiBundles])

  // Filtered bundles (drives BOTH the right panel list AND the Google Map routes/pins!)
  const visibleBundles = useMemo(() => {
    return poiBundles.filter((b) => {
      if (mapDeviceFilter !== 'all' && b.deviceName !== mapDeviceFilter) return false
      if (poiLens !== 'all' && b.focalLength !== poiLens) return false
      if (poiOrient !== 'all' && b.orientation !== poiOrient) return false
      if (poiKind === 'video' && b.kind !== 'video' && b.kind !== 'hyperlapse') return false
      if (poiKind === 'photo' && b.kind !== 'photo' && b.kind !== 'panorama') return false
      return true
    })
  }, [poiBundles, mapDeviceFilter, poiLens, poiOrient, poiKind])

  const activeBundle = useMemo(() => {
    return visibleBundles.find((b) => b.id === activeMapBundleId) || visibleBundles[0] || null
  }, [visibleBundles, activeMapBundleId])

  const activeTrack = activeBundle ? tracks[activeBundle.id] || [] : []
  const poiPlaylistIds = useMemo(() => visibleBundles.map((b) => b.id), [visibleBundles])
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; bundle: MediaBundle } | null>(null)

  useEffect(() => {
    if (!contextMenu) return
    const close = (): void => setContextMenu(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])

  const openContextMenu = (e: React.MouseEvent, bundle: MediaBundle): void => {
    e.preventDefault()
    e.stopPropagation()
    selectMapBundle(bundle.id)
    const menuW = 224
    const menuH = 240
    const x = Math.min(e.clientX, window.innerWidth - menuW - 8)
    const y = Math.min(e.clientY, window.innerHeight - menuH - 8)
    setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), bundle })
  }

  // Auto-scroll the right-side media browser smoothly to the selected thumbnail / detail row
  useEffect(() => {
    if (!activeBundle?.id) return
    const el = itemRefs.current[activeBundle.id]
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    }
  }, [activeBundle?.id, poiMode])

  // MapView keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || contextMenu) return
      const state = useAppStore.getState()
      if (state.mainView !== 'map') return
      if (
        state.fullscreenBundleId ||
        state.settingsOpen ||
        state.ingestModalOpen ||
        Boolean(state.editingTagPoiKey) ||
        state.shortcutsModalOpen
      ) {
        return
      }
      if (isTextInputTarget(e.target)) return

      // Reveal in Finder / Explorer (⌥⌘R / Shift+Alt+R)
      if (isRevealShortcut(e)) {
        const target = activeBundle?.masterPath || activePoi?.folderPaths[0]
        if (target) {
          e.preventDefault()
          void window.droneMate.revealInExplorer(target).then((ok) => {
            if (ok === false && activeBundle) void handleMissingSource(activeBundle, target)
          })
        }
        return
      }

      // Copy File Path (⌥⌘C / Ctrl+Shift+C)
      if (isCopyPathShortcut(e)) {
        if (activeBundle) {
          e.preventDefault()
          void navigator.clipboard.writeText(activeBundle.masterPath)
          showToast(lang === 'zh' ? '已复制文件路径' : 'Copied file path')
        }
        return
      }

      // Export GPX (⇧⌘E / Ctrl+Shift+E)
      if (isExportGpxShortcut(e)) {
        if (activeBundle && activeTrack.length > 1) {
          e.preventDefault()
          void window.droneMate.exportGpx(activeBundle.id).then((saved) => {
            if (saved) showToast(`Exported GPX: ${saved}`)
          })
        }
        return
      }

      // Edit POI Tag (T or Windows F2)
      if (isEditTagShortcut(e)) {
        const key = activeBundle?.poiKey || activePoi?.id
        if (key) {
          e.preventDefault()
          openEditTagModal(key)
        }
        return
      }

      if (hasNonShiftModifier(e) || e.shiftKey) return

      const lower = e.key.toLowerCase()
      if (lower === 'r') {
        e.preventDefault()
        setMapScope(mapScope === 'pois' ? 'routes' : 'pois')
      } else if (e.key === '3') {
        const provider = getMapProvider(settings?.mapProvider)
        if (provider.supports3D) {
          e.preventDefault()
          setMapDimension(mapDimension === '2d' ? '3d' : '2d')
        }
      } else if (lower === 'c') {
        const provider = getMapProvider(settings?.mapProvider)
        if (provider.supports3D && mapDimension === '3d') {
          e.preventDefault()
          const order: Array<'pov' | 'chase' | 'free'> = ['pov', 'chase', 'free']
          const idx = order.indexOf(cameraSyncMode)
          setCameraSyncMode(order[(idx + 1) % order.length])
        }
      } else if (lower === 'y') {
        const provider = getMapProvider(settings?.mapProvider)
        const effectiveDim = provider.supports3D ? mapDimension : '2d'
        const allowed = effectiveDim === '3d' ? provider.supportedLayers3D : provider.supportedLayers2D
        if (allowed.length > 1) {
          e.preventDefault()
          const idx = allowed.indexOf(mapLayer)
          setMapLayer(allowed[(idx + 1) % allowed.length])
        }
      } else if (lower === 'a' && mapDimension === '2d' && mapScope === 'routes') {
        e.preventDefault()
        setColorByAlt(!colorByAlt)
      } else if (lower === 'p' && activeBundle) {
        e.preventDefault()
        void toggleStar(activeBundle.id)
      } else if ((e.key === '[' || e.key === ']') && visibleBundles.length > 1) {
        e.preventDefault()
        const curIdx = activeBundle ? visibleBundles.findIndex((b) => b.id === activeBundle.id) : 0
        const nextIdx =
          e.key === '['
            ? Math.max(0, curIdx - 1)
            : Math.min(visibleBundles.length - 1, curIdx + 1)
        const target = visibleBundles[nextIdx]
        if (target && target.id !== activeBundle?.id) {
          selectMapBundle(target.id)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    contextMenu,
    activeBundle,
    activePoi,
    activeTrack.length,
    visibleBundles,
    mapScope,
    mapDimension,
    cameraSyncMode,
    mapLayer,
    colorByAlt,
    settings?.mapProvider,
    lang
  ])

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Left Main Map Workspace (~60%) */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 border-r border-slate-800">
        {/* Map Top Toolbar */}
        <div className="px-3 py-2 border-b border-slate-800 bg-[#101826] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* Primary Scope Switcher: All POIs vs Flight Routes */}
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
              <button
                onClick={() => setMapScope('pois')}
                title={withShortcutHint(
                  t(lang, mapScope === 'pois' ? 'map.poisActiveTip' : 'map.poisSwitchTip'),
                  'map-scope',
                  lang
                )}
                className={`px-2.5 py-1 rounded-md transition ${
                  mapScope === 'pois'
                    ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {t(lang, 'map.allPois')} ({pois.length})
              </button>
              <button
                onClick={() => setMapScope('routes')}
                title={withShortcutHint(
                  t(lang, mapScope === 'routes' ? 'map.routesActiveTip' : 'map.routesSwitchTip'),
                  'map-scope',
                  lang
                )}
                className={`px-2.5 py-1 rounded-md transition ${
                  mapScope === 'routes'
                    ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {t(lang, 'map.flightRoutes')}
              </button>
            </div>

            {/* Device Filter Dropdown */}
            <SelectMenu
              prefix={lang === 'zh' ? '设备' : 'Device'}
              align="left"
              value={mapDeviceFilter}
              onChange={(val) => setMapDeviceFilter(val)}
              options={[
                {
                  value: 'all',
                  label: lang === 'zh' ? '全部设备' : 'All Devices',
                  description: lang === 'zh' ? '在地图中合并显示所有无人机和相机素材' : 'Show footage from every drone & camera together'
                },
                ...allDevices.map((d) => ({
                  value: d,
                  label: d
                }))
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* High-Contrast 2D | 3D Mode Switcher (only shown if provider supports 3D) */}
            {getMapProvider(settings?.mapProvider).supports3D && (
              <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 font-mono">
                <button
                  onClick={() => setMapDimension('2d')}
                  title={withShortcutHint(
                    t(lang, mapDimension === '2d' ? 'map.mode2dActiveTip' : 'map.mode2dSwitchTip'),
                    'map-dimension',
                    lang
                  )}
                  className={`px-2.5 py-1 rounded-md transition ${
                    mapDimension === '2d'
                      ? 'bg-sky-500 text-slate-950 font-bold shadow-sm'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  2D
                </button>
                <button
                  onClick={() => setMapDimension('3d')}
                  title={withShortcutHint(
                    t(lang, mapDimension === '3d' ? 'map.mode3dActiveTip' : 'map.mode3dSwitchTip'),
                    'map-dimension',
                    lang
                  )}
                  className={`px-2.5 py-1 rounded-md transition ${
                    mapDimension === '3d'
                      ? 'bg-amber-400 text-slate-950 font-bold shadow-sm'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  3D
                </button>
              </div>
            )}

            {/* 3D Camera Mode Dropdown (only shown in 3D when provider supports 3D) */}
            {getMapProvider(settings?.mapProvider).supports3D && mapDimension === '3d' && (
              <SelectMenu
                prefix={lang === 'zh' ? '视角' : 'Camera'}
                icon={<Compass className="w-3.5 h-3.5 text-amber-400" />}
                value={cameraSyncMode}
                onChange={(val) => setCameraSyncMode(val)}
                options={[
                  {
                    value: 'pov',
                    label: lang === 'zh' ? '第一人称还原' : 'POV Sync',
                    badge: '1st',
                    description:
                      lang === 'zh'
                        ? '按无人机真实坐标、高度、云台偏航与俯仰还原拍摄视角'
                        : 'Reconstructs your exact drone camera lens viewpoint in real time'
                  },
                  {
                    value: 'chase',
                    label: lang === 'zh' ? '第三人称追随' : '3D Chase',
                    badge: '3rd',
                    description:
                      lang === 'zh'
                        ? '从无人机后上方跟随，同时查看空中 3D 航线'
                        : 'Follows behind the drone so you see the floating 3D flight ribbon'
                  },
                  {
                    value: 'free',
                    label: lang === 'zh' ? '自由环绕' : 'Free Orbit',
                    description:
                      lang === 'zh'
                        ? '暂停自动跟随，可自由拖动、倾斜和旋转 3D 地图'
                        : 'Pause camera auto-sync to drag, tilt, and inspect freely'
                  }
                ]}
              />
            )}

            {/* Map Layer Dropdown */}
            {(() => {
              const activeProvider = getMapProvider(settings?.mapProvider)
              const effectiveDim = activeProvider.supports3D ? mapDimension : '2d'
              const allowedLayers =
                effectiveDim === '3d' ? activeProvider.supportedLayers3D : activeProvider.supportedLayers2D
              const effectiveLayer = allowedLayers.includes(mapLayer) ? mapLayer : allowedLayers[0]
              if (allowedLayers.length <= 1) return null
              const layerOptions: Array<{ value: typeof mapLayer; label: string; description: string }> = [
                {
                  value: 'satellite',
                  label: t(lang, 'map.satellite'),
                  description:
                    mapDimension === '3d'
                      ? lang === 'zh'
                        ? '纯净 3D 卫星影像'
                        : 'Clean 3D satellite imagery'
                      : lang === 'zh'
                        ? '高清卫星航拍底图'
                        : 'High-resolution satellite imagery'
                },
                {
                  value: 'terrain',
                  label: t(lang, 'map.terrain'),
                  description:
                    lang === 'zh' ? '山脉等高线与地形起伏' : 'Topographic elevation & relief shading'
                },
                {
                  value: 'hybrid',
                  label: t(lang, 'map.hybrid'),
                  description:
                    mapDimension === '3d'
                      ? lang === 'zh'
                        ? '3D 卫星影像叠加地名标签'
                        : '3D satellite imagery with place labels'
                      : lang === 'zh'
                        ? '卫星底图叠加道路和地名'
                        : 'Satellite imagery with roads & labels'
                },
                {
                  value: 'roadmap',
                  label: t(lang, 'map.roadmap'),
                  description:
                    lang === 'zh' ? '矢量街道与道路地图' : 'Standard street & road layer'
                }
              ]
              return (
                <SelectMenu
                  prefix={lang === 'zh' ? '图层' : 'Layer'}
                  icon={<Layers className="w-3.5 h-3.5 text-sky-400" />}
                  value={effectiveLayer}
                  onChange={(val) => setMapLayer(val)}
                  options={layerOptions.filter((opt) => allowedLayers.includes(opt.value))}
                />
              )
            })()}

            {/* GPS Coordinate Datum Dropdown (2D only; hidden for AMap which always uses GCJ-02) */}
            {mapDimension === '2d' && settings?.mapProvider !== 'amap' && (
              <SelectMenu
                prefix="GPS"
                icon={<Globe2 className="w-3.5 h-3.5 text-emerald-400" />}
                value={coordSystem}
                onChange={(val) => void updateSettings({ coordSystem: val })}
                options={[
                  {
                    value: 'wgs84',
                    label: 'WGS-84',
                    badge: lang === 'zh' ? '卫星精准' : 'Satellite',
                    description:
                      lang === 'zh'
                        ? '大疆原始 GPS 坐标，精准对齐 Google 卫星图'
                        : 'Raw DJI GPS — exact match on Google Satellite tiles'
                  },
                  {
                    value: 'gcj02',
                    label: 'GCJ-02',
                    badge: lang === 'zh' ? '国内路网' : 'CN Roads',
                    description:
                      lang === 'zh'
                        ? '火星坐标系纠偏，对齐中国大陆街道/混合路网'
                        : 'China road-layer offset correction for Terrain/Hybrid streets'
                  }
                ]}
              />
            )}

            {/* Route Color Dropdown (2D Routes only) */}
            {mapDimension === '2d' && mapScope === 'routes' && (
              <SelectMenu
                prefix={lang === 'zh' ? '航线着色' : 'Route'}
                icon={<Palette className="w-3.5 h-3.5 text-violet-400" />}
                value={colorByAlt ? 'altitude' : 'clip'}
                onChange={(val) => setColorByAlt(val === 'altitude')}
                options={[
                  {
                    value: 'clip',
                    label: lang === 'zh' ? '按素材区分' : 'By Clip',
                    description:
                      lang === 'zh'
                        ? '每段视频航线使用不同颜色，便于区分'
                        : 'Distinct color per flight clip'
                  },
                  {
                    value: 'altitude',
                    label: lang === 'zh' ? '按高度渐变' : 'By Altitude',
                    description:
                      lang === 'zh'
                        ? '金色 (低空) → 青色 (高空) 显示相对高度变化'
                        : 'Gold (low) → Cyan (high) elevation gradient'
                  }
                ]}
              />
            )}
          </div>
        </div>

        {/* Pluggable Map Canvas */}
        <div className="flex-1 relative min-h-0">
          <FlightMapContainer visibleBundles={visibleBundles} activeBundle={activeBundle} />
        </div>

        {/* Synchronized Altitude & Flying Speed Sparkline */}
        {mapScope === 'routes' && activeTrack.length > 1 && (
          <FlightTelemetrySparkline
            track={activeTrack}
            currentTimeSec={currentTimeSec}
            lang={lang}
            onSeek={(sec) => setCurrentTimeSec(sec)}
          />
        )}
      </div>

      {/* Right Side Drawer (~420-480px): Clicked POI Media + Filters + Sync HUD Player */}
      <aside className="w-[410px] xl:w-[470px] shrink-0 bg-[#0e1520] flex flex-col min-h-0">
        {/* Selected POI Header + Filters */}
        <div className="px-4 py-3 border-b border-slate-800 bg-[#101826] space-y-2 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0" />
                <h2
                  className="text-sm font-semibold text-white truncate"
                  title={activePoi ? activePoi.name : undefined}
                >
                  {activePoi
                    ? formatVirtualTagDisplay(activePoi.name, showTagDate, showTagPlace, dateFormat, 'none', lang)
                    : 'No POI Selected'}
                </h2>
                {activePoi && (
                  <button
                    onClick={() => openEditTagModal(activePoi.id)}
                    title={withShortcutHint(t(lang, 'map.editTagTip'), 'map-edit-tag', lang)}
                    className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-amber-300 transition shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </div>
              {activePoi && (
                <div className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums truncate">
                  {activePoi.lat.toFixed(4)}°N, {activePoi.lng.toFixed(4)}°E · Peak {activePoi.maxAbsAlt}m ASL ·{' '}
                  {activePoi.videoCount}v, {activePoi.photoCount}p
                </div>
              )}
            </div>
            {activePoi && (
              <button
                onClick={async () => {
                  const target = activeBundle?.masterPath || activePoi.folderPaths[0]
                  if (!target) return
                  const ok = await window.droneMate.revealInExplorer(target)
                  if (ok === false && activeBundle) void handleMissingSource(activeBundle, target)
                }}
                title={withShortcutHint(revealInOsLabel(lang), 'reveal-in-os', lang)}
                className="px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:border-sky-500 text-xs text-slate-200 flex items-center gap-1 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{revealInOsLabel(lang)}</span>
              </button>
            )}
          </div>

          {/* Dynamic Lens Filter Pills (Filters BOTH right panel & map routes!) */}
          {poiLenses.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <span className="text-slate-400 mr-0.5">{t(lang, 'browse.lens')}:</span>
              <button
                onClick={() => setPoiLens('all')}
                className={`px-2 py-0.5 rounded-full border transition ${
                  poiLens === 'all'
                    ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                    : 'bg-slate-900 border-slate-700 text-slate-300'
                }`}
              >
                {t(lang, 'common.all')}
              </button>
              {poiLenses.map((fl) => (
                <button
                  key={fl}
                  onClick={() => setPoiLens(fl)}
                  className={`px-2 py-0.5 rounded-full border font-mono transition ${
                    poiLens === fl
                      ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {fl}mm
                </button>
              ))}
            </div>
          )}

          {/* Type + Orientation + Thumbnails/Details Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div className="flex items-center gap-1">
              {(['all', 'video', 'photo'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setPoiKind(k)}
                  className={`px-2 py-0.5 rounded transition ${
                    poiKind === k ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {k === 'all' ? t(lang, 'common.all') : k === 'video' ? t(lang, 'browse.videos') : t(lang, 'browse.photos')}
                </button>
              ))}
              <span className="text-slate-700 mx-0.5">|</span>
              {(['all', 'landscape', 'portrait'] as const).map((o) => (
                <button
                  key={o}
                  onClick={() => setPoiOrient(o)}
                  title={o === 'landscape' ? t(lang, 'browse.horizontal') : o === 'portrait' ? t(lang, 'browse.vertical') : t(lang, 'common.all')}
                  className={`px-1.5 py-0.5 rounded border transition ${
                    poiOrient === o
                      ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {o === 'all' ? t(lang, 'common.all') : o === 'landscape' ? '▭' : '▯'}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5">
              <button
                onClick={() => setPoiMode('grid')}
                className={`px-2 py-0.5 rounded flex items-center gap-1 ${
                  poiMode === 'grid' ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>{t(lang, 'browse.thumbnails')}</span>
              </button>
              <button
                onClick={() => setPoiMode('list')}
                className={`px-2 py-0.5 rounded flex items-center gap-1 ${
                  poiMode === 'list' ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400'
                }`}
              >
                <List className="w-3 h-3" />
                <span>{t(lang, 'browse.details')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active Video/Photo HUD Preview */}
        <div className="p-3 border-b border-slate-800 bg-[#0b1018]/70 shrink-0">
          <VideoHudPlayer bundle={activeBundle} track={activeTrack} playlistIds={poiPlaylistIds} />
        </div>

        {/* Scrollable POI Media Grid (1:1 Square Cover) or Detail List */}
        <div className="flex-1 overflow-y-auto custom-scroll p-3">
          {visibleBundles.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 space-y-2">
              <div>{t(lang, 'common.noMediaMatch')}</div>
              <button
                onClick={() => {
                  setPoiLens('all')
                  setPoiOrient('all')
                  setPoiKind('all')
                  setMapDeviceFilter('all')
                }}
                className="px-2.5 py-1 rounded border border-slate-700 bg-slate-900 text-slate-200"
              >
                {t(lang, 'common.resetFilters')}
              </button>
            </div>
          ) : poiMode === 'grid' ? (
            <div className="grid grid-cols-3 gap-2">
              {visibleBundles.map((b) => {
                const isSelected = activeBundle?.id === b.id
                return (
                  <button
                    key={b.id}
                    ref={(el) => {
                      itemRefs.current[b.id] = el
                    }}
                    onClick={() => selectMapBundle(b.id)}
                    onDoubleClick={() => openFullscreen(b.id, poiPlaylistIds)}
                    onContextMenu={(e) => openContextMenu(e, b)}
                    className={`text-left rounded-lg border overflow-hidden transition bg-[#111927] ${
                      isSelected ? 'border-sky-400 ring-1 ring-sky-400' : 'border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="aspect-square relative bg-slate-900 overflow-hidden group">
                      <img
                        src={thumbUrl(b.id)}
                        alt={b.baseName}
                        loading="lazy"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/60 pointer-events-none" />
                      <div className="absolute top-1 inset-x-1 flex justify-between text-[9px] font-mono pointer-events-none">
                        {b.focalLength ? (
                          <span className="px-1 py-0.5 rounded hud-glass text-sky-300 font-semibold">{b.focalLength}mm</span>
                        ) : (
                          <span />
                        )}
                        <span className="px-1 py-0.5 rounded hud-glass text-slate-200">
                          {b.orientation === 'portrait' ? '9:16' : '16:9'}
                        </span>
                      </div>
                      {b.kind === 'video' && (
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <span className="w-6 h-6 rounded-full bg-black/50 border border-white/35 flex items-center justify-center">
                            <Play className="w-2.5 h-2.5 fill-white text-white ml-0.5" />
                          </span>
                        </div>
                      )}
                      <div className="absolute bottom-1 right-1 text-[9px] font-mono px-1 py-0.5 rounded bg-slate-950/85 text-slate-200">
                        {b.durationSec ? formatDuration(b.durationSec) : 'IMG'}
                      </div>
                    </div>
                    <div className="p-1.5 border-t border-slate-800/70">
                      <div className="text-[10px] font-mono font-semibold text-slate-100 truncate">
                        {b.baseName.slice(-12)}
                      </div>
                      <div className="text-[9px] text-slate-400 font-mono tabular-nums truncate">
                        {b.relAlt != null ? `${b.relAlt.toFixed(0)}m` : b.kind} · {formatBytes(b.totalSize)}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="space-y-1">
              {visibleBundles.map((b) => {
                const isSelected = activeBundle?.id === b.id
                return (
                  <button
                    key={b.id}
                    ref={(el) => {
                      itemRefs.current[b.id] = el
                    }}
                    onClick={() => selectMapBundle(b.id)}
                    onDoubleClick={() => openFullscreen(b.id, poiPlaylistIds)}
                    onContextMenu={(e) => openContextMenu(e, b)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border text-xs font-mono transition flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'border-sky-400 bg-sky-500/15 text-white'
                        : 'border-slate-800 bg-[#111927] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{b.baseName}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        {b.focalLength ? `${b.focalLength}mm · ` : ''}
                        {b.orientation === 'portrait' ? '▯ 9:16' : '▭ 16:9'} · {b.relAlt != null ? `${b.relAlt.toFixed(0)}m · ` : ''}
                        {formatBytes(b.totalSize)}
                      </div>
                    </div>
                    <Star className={`w-3.5 h-3.5 shrink-0 ${b.starred ? 'fill-amber-400 text-amber-400' : 'text-slate-600'}`} />
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Right-Click Context Menu for POI Media Items */}
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl border border-slate-700 bg-[#101826] shadow-2xl p-1.5 text-xs text-slate-200 space-y-0.5"
        >
          <div className="px-2.5 py-1 text-[10px] font-mono text-slate-400 truncate border-b border-slate-800 mb-1">
            {contextMenu.bundle.baseName}
          </div>

          <button
            onClick={async () => {
              const targetBundle = contextMenu.bundle
              setContextMenu(null)
              const ok = await window.droneMate.revealInExplorer(targetBundle.masterPath)
              if (ok === false) void handleMissingSource(targetBundle, targetBundle.masterPath)
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-sky-500/15 hover:text-sky-200 flex items-center justify-between gap-2 transition"
          >
            <span className="flex items-center gap-2 min-w-0">
              <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">{revealInOsLabel(lang)}</span>
            </span>
            <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('reveal-in-os')}</span>
          </button>

          <button
            onClick={() => {
              openFullscreen(contextMenu.bundle.id, poiPlaylistIds)
              setContextMenu(null)
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Maximize2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{lang === 'zh' ? '全屏播放 / 预览' : 'Open Full-Screen Player'}</span>
            </span>
            <span className="text-[10px] font-mono text-slate-500 shrink-0">F</span>
          </button>

          <button
            onClick={() => {
              selectMapBundle(contextMenu.bundle.id)
              setContextMenu(null)
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center gap-2 transition"
          >
            <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{lang === 'zh' ? '聚焦此航线 / 机位' : 'Focus Route / Pin on Map'}</span>
          </button>

          {(contextMenu.bundle.poiKey || activePoi?.id) && (
            <button
              onClick={() => {
                const key = contextMenu.bundle.poiKey || activePoi?.id
                if (key) openEditTagModal(key)
                setContextMenu(null)
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-500/15 hover:text-amber-200 flex items-center justify-between gap-2 transition"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Pencil className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">{lang === 'zh' ? '编辑日期与地点标签...' : 'Edit Date & Place Tag...'}</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('map-edit-tag')}</span>
            </button>
          )}

          <div className="my-1 border-t border-slate-800" />

          <button
            onClick={() => {
              void toggleStar(contextMenu.bundle.id)
              setContextMenu(null)
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Star
                className={`w-3.5 h-3.5 shrink-0 ${
                  contextMenu.bundle.starred ? 'fill-amber-400 text-amber-400' : 'text-slate-400'
                }`}
              />
              <span className="truncate">
                {contextMenu.bundle.starred
                  ? lang === 'zh'
                    ? '取消星标'
                    : 'Remove Pick / Star'
                  : lang === 'zh'
                    ? '标记精选'
                    : 'Mark as Pick / Star'}
              </span>
            </span>
            <span className="text-[10px] font-mono text-slate-500 shrink-0">P</span>
          </button>

          {contextMenu.bundle.hasTrack && (
            <button
              onClick={async () => {
                const id = contextMenu.bundle.id
                setContextMenu(null)
                const saved = await window.droneMate.exportGpx(id)
                if (saved) showToast(`Exported GPX: ${saved}`)
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{t(lang, 'common.exportGpx')}</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('map-export-gpx')}</span>
            </button>
          )}

          <button
            onClick={() => {
              void navigator.clipboard.writeText(contextMenu.bundle.masterPath)
              showToast(lang === 'zh' ? '已复制文件路径' : 'Copied file path')
              setContextMenu(null)
            }}
            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{lang === 'zh' ? '复制文件路径' : 'Copy File Path'}</span>
            </span>
            <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('copy-path')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
