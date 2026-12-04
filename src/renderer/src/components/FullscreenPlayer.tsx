import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  MapPin,
  Pause,
  Play,
  RotateCcw,
  Star,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { revealInOsLabel, t } from '../i18n'
import {
  computeTrackSpeeds,
  formatBytes,
  formatTimecode,
  mediaUrl,
  sampleTrackAtTime,
  sampleTrackSpeedAtTime
} from '../utils/format'
import {
  hasNonShiftModifier,
  isMacPlatform,
  isRevealShortcut,
  isTextInputTarget,
  withShortcutHint
} from '../utils/shortcuts'

export const FullscreenPlayer: React.FC = () => {
  const {
    settings,
    bundles,
    tracks,
    fullscreenBundleId,
    fullscreenPlaylistIds,
    fullscreenInitialPlayback,
    openFullscreen,
    closeFullscreen,
    toggleStar,
    jumpBundleToMap,
    ensureTrackLoaded,
    handleMissingSource
  } = useAppStore()

  const lang = settings?.language || 'en'
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const pendingPlaybackRef = useRef<{ timeSec: number; playing: boolean } | null>(null)
  const latestPlaybackRef = useRef<{ timeSec: number; playing: boolean }>({ timeSec: 0, playing: false })

  const [useMaster, setUseMaster] = useState(() => settings?.fullscreenVideoSource === 'master')
  const [showHud, setShowHud] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [timeSec, setTimeSec] = useState(0)
  const [duration, setDuration] = useState(0)
  const [mediaError, setMediaError] = useState<string | null>(null)
  latestPlaybackRef.current = { timeSec, playing }

  // Photo zoom & pan state
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)

  const bundle = useMemo(
    () => (fullscreenBundleId ? bundles.find((b) => b.id === fullscreenBundleId) || null : null),
    [bundles, fullscreenBundleId]
  )

  const currentIdx = fullscreenBundleId ? fullscreenPlaylistIds.indexOf(fullscreenBundleId) : -1
  const hasPrev = currentIdx > 0
  const hasNext = currentIdx >= 0 && currentIdx < fullscreenPlaylistIds.length - 1

  const goPrev = (): void => {
    if (hasPrev) {
      openFullscreen(fullscreenPlaylistIds[currentIdx - 1], fullscreenPlaylistIds, { timeSec: 0, playing: true })
    }
  }
  const goNext = (): void => {
    if (hasNext) {
      openFullscreen(fullscreenPlaylistIds[currentIdx + 1], fullscreenPlaylistIds, { timeSec: 0, playing: true })
    }
  }

  const handleClose = (): void => {
    if (bundle && bundle.kind === 'video') {
      const v = videoRef.current
      const finalTime = v && Number.isFinite(v.currentTime) ? v.currentTime : latestPlaybackRef.current.timeSec
      const finalPlaying = Boolean(v ? !v.paused && !v.ended : latestPlaybackRef.current.playing)
      v?.pause()
      closeFullscreen({
        bundleId: bundle.id,
        timeSec: finalTime,
        playing: finalPlaying
      })
    } else {
      closeFullscreen()
    }
  }

  useEffect(() => {
    if (!bundle) {
      pendingPlaybackRef.current = null
      return
    }
    const isVid = bundle.kind === 'video'
    const initialTime = isVid ? Math.max(0, fullscreenInitialPlayback?.timeSec ?? 0) : 0
    const initialPlaying = isVid ? (fullscreenInitialPlayback ? fullscreenInitialPlayback.playing : true) : false
    const preferredMaster = settings?.fullscreenVideoSource === 'master'

    pendingPlaybackRef.current = isVid ? { timeSec: initialTime, playing: initialPlaying } : null
    setUseMaster(preferredMaster)
    setPlaying(initialPlaying)
    setTimeSec(initialTime)
    setDuration(bundle.durationSec || 0)
    setMediaError(null)
    setZoom(1)
    setPan({ x: 0, y: 0 })
    if (bundle.hasTrack) {
      void ensureTrackLoaded(bundle.id)
    }

    // If metadata was already cached synchronously on the same <video> source, apply immediately
    const sourceWillChange = preferredMaster !== useMaster
    const v = videoRef.current
    if (isVid && !sourceWillChange && v && v.readyState >= 1 && pendingPlaybackRef.current) {
      const pending = pendingPlaybackRef.current
      pendingPlaybackRef.current = null
      const clamped =
        Number.isFinite(v.duration) && v.duration > 0
          ? Math.max(0, Math.min(pending.timeSec, Math.max(0, v.duration - 0.01)))
          : Math.max(0, pending.timeSec)
      v.currentTime = clamped
      setTimeSec(clamped)
      if (pending.playing) {
        v.play()
          .then(() => setPlaying(true))
          .catch(() => setPlaying(false))
      } else {
        v.pause()
        setPlaying(false)
      }
    }
  }, [bundle?.id])

  // Keyboard shortcuts: Esc/F, Space/K, ←/→ seek, Shift+←/→ prev/next, J/L, ,/., 0-9, [/]/\, M, ↑/↓, Q, +/-/0 zoom, H, P, G, Reveal
  useEffect(() => {
    if (!fullscreenBundleId || !bundle) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      const state = useAppStore.getState()
      if (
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
        e.preventDefault()
        void window.droneMate.revealInExplorer(bundle.masterPath)
        return
      }

      if (hasNonShiftModifier(e)) return

      const isVid = bundle.kind === 'video'
      const v = videoRef.current
      const maxDur = v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration || 9999

      if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
        return
      }

      // Shift + Left / Right -> Previous / Next media (works for both video & photo)
      if (e.shiftKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        goPrev()
        return
      }
      if (e.shiftKey && e.key === 'ArrowRight') {
        e.preventDefault()
        goNext()
        return
      }

      // Photo zoom in with '+' (which requires Shift on most keyboards)
      if (!isVid && (e.key === '+' || e.key === '=')) {
        e.preventDefault()
        setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))
        return
      }

      if (e.shiftKey) return

      const lower = e.key.toLowerCase()

      if (lower === 'f') {
        e.preventDefault()
        handleClose()
      } else if ((e.key === ' ' || lower === 'k') && isVid) {
        e.preventDefault()
        void togglePlay()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (isVid && v) {
          const next = Math.max(0, v.currentTime - 5)
          v.currentTime = next
          setTimeSec(next)
        } else if (!isVid) {
          goPrev()
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (isVid && v) {
          const next = Math.min(maxDur, v.currentTime + 5)
          v.currentTime = next
          setTimeSec(next)
        } else if (!isVid) {
          goNext()
        }
      } else if (lower === 'j' && isVid && v) {
        e.preventDefault()
        const next = Math.max(0, v.currentTime - 5)
        v.currentTime = next
        setTimeSec(next)
      } else if (lower === 'l' && isVid && v) {
        e.preventDefault()
        const next = Math.min(maxDur, v.currentTime + 5)
        v.currentTime = next
        setTimeSec(next)
      } else if ((e.key === ',' || e.key === '.') && isVid && v) {
        e.preventDefault()
        if (!v.paused) {
          v.pause()
          setPlaying(false)
        }
        const delta = e.key === '.' ? 1 / 30 : -1 / 30
        const next = Math.max(0, Math.min(maxDur, v.currentTime + delta))
        v.currentTime = next
        setTimeSec(next)
      } else if (/^[0-9]$/.test(e.key)) {
        if (isVid && v && Number.isFinite(maxDur) && maxDur > 0 && maxDur < 9999) {
          e.preventDefault()
          const next = (Number(e.key) / 10) * maxDur
          v.currentTime = next
          setTimeSec(next)
        } else if (!isVid && e.key === '0') {
          e.preventDefault()
          setZoom(1)
          setPan({ x: 0, y: 0 })
        }
      } else if ((e.key === '[' || e.key === ']' || e.key === '\\') && isVid) {
        e.preventDefault()
        const rates = [0.5, 1, 1.5, 2]
        let nextRate = 1
        if (e.key === '[') {
          const idx = rates.indexOf(speed)
          nextRate = rates[Math.max(0, (idx < 0 ? 1 : idx) - 1)]
        } else if (e.key === ']') {
          const idx = rates.indexOf(speed)
          nextRate = rates[Math.min(rates.length - 1, (idx < 0 ? 1 : idx) + 1)]
        }
        setSpeed(nextRate)
        if (v) v.playbackRate = nextRate
      } else if (lower === 'm' && isVid) {
        e.preventDefault()
        setMuted((m) => {
          if (v) v.muted = !m
          return !m
        })
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && isVid && v) {
        e.preventDefault()
        const nextVol = Math.max(0, Math.min(1, Number((v.volume + (e.key === 'ArrowUp' ? 0.1 : -0.1)).toFixed(2))))
        v.volume = nextVol
        if (nextVol > 0 && muted) {
          v.muted = false
          setMuted(false)
        }
      } else if (lower === 'q' && isVid && Boolean(bundle.proxyPath) && bundle.proxyPath !== bundle.masterPath) {
        e.preventDefault()
        switchVideoSource(!useMaster)
      } else if (!isVid && e.key === '-') {
        e.preventDefault()
        setZoom((z) => {
          const next = Math.max(1, Number((z - 0.5).toFixed(1)))
          if (next === 1) setPan({ x: 0, y: 0 })
          return next
        })
      } else if (lower === 'h') {
        e.preventDefault()
        setShowHud((prev) => !prev)
      } else if (lower === 'p') {
        e.preventDefault()
        void toggleStar(bundle.id)
      } else if (lower === 'g' && bundle.lat != null) {
        e.preventDefault()
        handleLocateOnMap()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreenBundleId, bundle, currentIdx, fullscreenPlaylistIds, duration, speed, muted, useMaster, timeSec, playing])

  const track = useMemo(() => (bundle ? tracks[bundle.id] || [] : []), [bundle?.id, tracks])
  const trackSpeeds = useMemo(() => computeTrackSpeeds(track), [track])

  if (!bundle) return null

  const isVideo = bundle.kind === 'video'
  const canToggleMaster = isVideo && Boolean(bundle.proxyPath) && bundle.proxyPath !== bundle.masterPath
  const activeVideoPath = useMaster ? bundle.masterPath : bundle.proxyPath || bundle.masterPath
  const srcUrl = mediaUrl(isVideo ? activeVideoPath : bundle.proxyPath || bundle.masterPath)

  const sampled = track.length > 0 ? sampleTrackAtTime(track, timeSec) : null
  const liveSpeedMs = isVideo || bundle.kind === 'hyperlapse' ? sampleTrackSpeedAtTime(track, trackSpeeds, timeSec) : null
  const liveRelAlt = sampled ? sampled.pt.relAlt : bundle.relAlt
  const liveAbsAlt = sampled ? sampled.pt.absAlt : bundle.absAlt
  const liveIso = sampled?.pt.iso ?? bundle.iso
  const liveShutter = sampled?.pt.shutter ?? bundle.shutter
  const liveFnum = sampled?.pt.fnum ?? bundle.fnum
  const liveFocal = sampled?.pt.focalLen ?? bundle.focalLength
  const liveCamYaw = isVideo ? sampled?.cameraYawDeg : bundle.gimbalYaw
  const liveCamPitch = isVideo ? sampled?.cameraPitchDeg : bundle.gimbalPitch
  const liveLat = sampled?.pt.lat ?? bundle.lat
  const liveLng = sampled?.pt.lng ?? bundle.lng

  const togglePlay = async (): Promise<void> => {
    const v = videoRef.current
    if (!v || !bundle) return
    if (v.paused) {
      const wasMissing = await handleMissingSource(bundle, activeVideoPath)
      if (wasMissing) return
      v.play()
        .then(() => setPlaying(true))
        .catch((err) => setMediaError(String(err)))
    } else {
      v.pause()
      setPlaying(false)
    }
  }

  const cycleSpeed = (): void => {
    const rates = [0.5, 1, 1.5, 2]
    const next = rates[(rates.indexOf(speed) + 1) % rates.length]
    setSpeed(next)
    if (videoRef.current) videoRef.current.playbackRate = next
  }

  const switchVideoSource = (nextMaster: boolean): void => {
    if (useMaster === nextMaster) return
    const v = videoRef.current
    const curTime = v && Number.isFinite(v.currentTime) ? v.currentTime : timeSec
    const curPlaying = Boolean(v ? !v.paused && !v.ended : playing)
    pendingPlaybackRef.current = { timeSec: curTime, playing: curPlaying }
    setMediaError(null)
    setUseMaster(nextMaster)
  }

  const handleLocateOnMap = (): void => {
    if (isVideo) {
      const v = videoRef.current
      const finalTime = v && Number.isFinite(v.currentTime) ? v.currentTime : timeSec
      const finalPlaying = Boolean(v ? !v.paused && !v.ended : playing)
      v?.pause()
      jumpBundleToMap(bundle, { timeSec: finalTime, playing: finalPlaying })
      closeFullscreen()
    } else {
      closeFullscreen()
      jumpBundleToMap(bundle)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/95 flex flex-col select-none">
      {/* Top Floating Bar */}
      <header className="h-12 px-4 bg-gradient-to-b from-black/90 to-black/40 border-b border-slate-800/70 flex items-center justify-between gap-3 shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-xs font-semibold text-white truncate">{bundle.baseName}</span>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-slate-300 shrink-0">
            {currentIdx + 1} / {fullscreenPlaylistIds.length}
          </span>
          <span className="text-[11px] font-mono text-slate-400 hidden md:inline truncate">
            {bundle.deviceName} · {bundle.folderName} · {formatBytes(bundle.totalSize)}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {canToggleMaster && (
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 font-mono text-[11px]">
              <button
                onClick={() => switchVideoSource(false)}
                title={withShortcutHint(
                  t(lang, useMaster ? 'player.proxySwitchTip' : 'player.proxyActiveTip'),
                  'fs-source',
                  lang
                )}
                className={`px-2.5 py-1 rounded-md transition ${
                  !useMaster
                    ? 'bg-emerald-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                LRF Proxy
              </button>
              <button
                onClick={() => switchVideoSource(true)}
                title={withShortcutHint(
                  t(lang, useMaster ? 'player.masterActiveTip' : 'player.masterSwitchTip'),
                  'fs-source',
                  lang
                )}
                className={`px-2.5 py-1 rounded-md transition ${
                  useMaster
                    ? 'bg-amber-400 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Master MP4
              </button>
            </div>
          )}

          {!isVideo && (
            <div className="flex items-center gap-1 border border-slate-700 rounded-md bg-slate-900/80 px-1 py-0.5">
              <button
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                className="p-1 text-slate-300 hover:text-white"
                title={`${t(lang, 'player.zoomOut')} (-)`}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[11px] w-10 text-center text-slate-200">{Math.round(zoom * 100)}%</span>
              <button
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                className="p-1 text-slate-300 hover:text-white"
                title={`${t(lang, 'player.zoomIn')} (+)`}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {zoom > 1 && (
                <button
                  onClick={() => {
                    setZoom(1)
                    setPan({ x: 0, y: 0 })
                  }}
                  className="p-1 text-slate-300 hover:text-white"
                  title={`${t(lang, 'player.resetZoom')} (0)`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <button
            onClick={() => void toggleStar(bundle.id)}
            className="h-8 px-2.5 rounded-md border border-slate-700 bg-slate-900/90 hover:border-amber-400 text-slate-200 flex items-center gap-1"
            title={withShortcutHint(t(lang, 'player.pickStar'), 'fs-star', lang)}
          >
            <Star className={`w-3.5 h-3.5 ${bundle.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
          </button>

          <button
            onClick={() => setShowHud((v) => !v)}
            className="h-8 px-2.5 rounded-md border border-slate-700 bg-slate-900/90 hover:border-sky-400 text-slate-200 flex items-center gap-1"
            title={withShortcutHint(t(lang, 'player.toggleHud'), 'fs-hud', lang)}
          >
            {showHud ? <Eye className="w-3.5 h-3.5 text-sky-400" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
            <span className="hidden sm:inline">HUD</span>
          </button>

          {bundle.lat != null && (
            <button
              onClick={handleLocateOnMap}
              title={withShortcutHint(t(lang, 'browse.locateOnMap'), 'fs-locate-map', lang)}
              className="h-8 px-2.5 rounded-md bg-sky-500/20 border border-sky-500/40 hover:bg-sky-500/30 text-sky-300 flex items-center gap-1"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t(lang, 'browse.locateOnMap')}</span>
            </button>
          )}

          <button
            onClick={() => void window.droneMate.revealInExplorer(bundle.masterPath)}
            className="h-8 w-8 rounded-md border border-slate-700 bg-slate-900/90 hover:border-slate-500 text-slate-300 flex items-center justify-center"
            title={withShortcutHint(revealInOsLabel(lang), 'reveal-in-os', lang)}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={handleClose}
            className="h-8 w-8 rounded-md border border-slate-700 bg-slate-900/90 hover:border-rose-400 hover:text-rose-300 text-slate-200 flex items-center justify-center"
            title={withShortcutHint(t(lang, 'common.close'), 'fs-close', lang)}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Cinema Stage */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-hidden min-h-0"
        onWheel={(e) => {
          if (isVideo) return
          e.preventDefault()
          const delta = e.deltaY < 0 ? 0.25 : -0.25
          setZoom((z) => {
            const next = Math.max(1, Math.min(4, Number((z + delta).toFixed(2))))
            if (next === 1) setPan({ x: 0, y: 0 })
            return next
          })
        }}
        onMouseDown={(e) => {
          if (isVideo || zoom <= 1) return
          draggingRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
        }}
        onMouseMove={(e) => {
          if (!draggingRef.current) return
          setPan({
            x: draggingRef.current.origX + (e.clientX - draggingRef.current.startX),
            y: draggingRef.current.origY + (e.clientY - draggingRef.current.startY)
          })
        }}
        onMouseUp={() => {
          draggingRef.current = null
        }}
        onMouseLeave={() => {
          draggingRef.current = null
        }}
      >
        {isVideo ? (
          <video
            key={srcUrl}
            ref={videoRef}
            src={srcUrl}
            muted={muted}
            playsInline
            onClick={() => void togglePlay()}
            onLoadedMetadata={(e) => {
              const v = e.target as HTMLVideoElement
              v.playbackRate = speed
              if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration)
              const pending = pendingPlaybackRef.current
              if (pending) {
                pendingPlaybackRef.current = null
                const clamped =
                  Number.isFinite(v.duration) && v.duration > 0
                    ? Math.max(0, Math.min(pending.timeSec, Math.max(0, v.duration - 0.01)))
                    : Math.max(0, pending.timeSec)
                v.currentTime = clamped
                setTimeSec(clamped)
                if (pending.playing) {
                  v.play()
                    .then(() => setPlaying(true))
                    .catch(() => setPlaying(false))
                } else {
                  v.pause()
                  setPlaying(false)
                }
              }
            }}
            onTimeUpdate={(e) => {
              const ct = (e.target as HTMLVideoElement).currentTime
              setTimeSec(ct)
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => {
              void handleMissingSource(bundle, activeVideoPath).then((wasMissing) => {
                if (!wasMissing) {
                  setMediaError(
                    useMaster
                      ? 'Master HEVC 10-bit codec unsupported in software decode — switch back to LRF Proxy'
                      : 'Unable to play media file'
                  )
                }
              })
            }}
            className="max-w-full max-h-full w-full h-full object-contain cursor-pointer"
          />
        ) : (
          <img
            src={srcUrl}
            alt={bundle.baseName}
            draggable={false}
            onError={() => void handleMissingSource(bundle, bundle.proxyPath || bundle.masterPath)}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              cursor: zoom > 1 ? 'grab' : 'default'
            }}
            className="max-w-full max-h-full object-contain transition-transform duration-75"
          />
        )}

        {mediaError && (
          <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="text-sm text-rose-300">{mediaError}</div>
            {useMaster && canToggleMaster && (
              <button
                onClick={() => switchVideoSource(false)}
                className="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold"
              >
                Switch to LRF Proxy
              </button>
            )}
          </div>
        )}

        {/* Previous / Next Floating Arrows (half-transparent background) */}
        {hasPrev && (
          <button
            onClick={goPrev}
            className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 backdrop-blur-md border border-white/15 hover:bg-black/65 hover:border-sky-400 text-white flex items-center justify-center transition z-20"
            title={`${t(lang, 'player.previous')} (${isMacPlatform() ? '⇧←' : 'Shift+←'})`}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {hasNext && (
          <button
            onClick={goNext}
            className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 backdrop-blur-md border border-white/15 hover:bg-black/65 hover:border-sky-400 text-white flex items-center justify-center transition z-20"
            title={`${t(lang, 'player.next')} (${isMacPlatform() ? '⇧→' : 'Shift+→'})`}
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}

        {/* Avionics Telemetry HUD Overlay (half-transparent background) */}
        {showHud && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-black/50 backdrop-blur-md border border-white/15 rounded-xl px-4 py-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums pointer-events-none z-20">
            {liveFocal && (
              <span>
                <span className="text-slate-400">LENS </span>
                <strong className="text-sky-300">{liveFocal}mm</strong>
              </span>
            )}
            <span>
              <span className="text-slate-400">EXP </span>
              <strong className="text-slate-100">
                ISO {liveIso ?? '—'} · {liveShutter ?? '—'} · f/{liveFnum ?? '—'}
              </strong>
            </span>
            <span>
              <span className="text-slate-400">ALT </span>
              <strong className="text-emerald-300">
                {liveRelAlt != null ? `${liveRelAlt.toFixed(1)}m` : '—'}
              </strong>
              {liveAbsAlt != null && <span className="text-slate-400"> (ASL {liveAbsAlt.toFixed(0)}m)</span>}
            </span>
            {liveSpeedMs != null && (
              <span>
                <span className="text-slate-400">SPD </span>
                <strong className="text-amber-300">{liveSpeedMs.toFixed(1)} m/s</strong>
                <span className="text-slate-400"> ({(liveSpeedMs * 3.6).toFixed(0)} km/h)</span>
              </span>
            )}
            <span>
              <span className="text-slate-400">CAM </span>
              <strong className="text-cyan-300">
                {typeof liveCamYaw === 'number' ? `Yaw ${liveCamYaw > 0 ? '+' : ''}${liveCamYaw.toFixed(1)}°` : '—'}
                {typeof liveCamPitch === 'number' ? ` · Pitch ${liveCamPitch.toFixed(1)}°` : ''}
              </strong>
            </span>
            {liveLat != null && liveLng != null && (
              <span className="text-slate-300">
                {liveLat.toFixed(5)}°N, {liveLng.toFixed(5)}°E
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Video Transport Bar */}
      {isVideo && (
        <footer className="px-5 py-3 bg-[#0c111a] border-t border-slate-800 flex items-center gap-3 shrink-0 z-20">
          <button
            onClick={() => void togglePlay()}
            className="w-8 h-8 rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 flex items-center justify-center shrink-0"
            title={withShortcutHint(t(lang, 'player.playPause'), 'fs-play-pause', lang)}
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-slate-950 ml-0.5" />}
          </button>

          <span className="text-xs font-mono tabular-nums text-slate-300 w-20 shrink-0">
            {formatTimecode(timeSec)}
          </span>

          <input
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.05}
            value={Math.min(timeSec, Math.max(0.1, duration))}
            onChange={(e) => {
              const sec = Number(e.target.value)
              setTimeSec(sec)
              if (videoRef.current) videoRef.current.currentTime = sec
            }}
            className="flex-1 accent-sky-400 cursor-pointer"
          />

          <span className="text-xs font-mono tabular-nums text-slate-400 w-20 text-right shrink-0">
            {formatTimecode(duration)}
          </span>

          <button
            onClick={cycleSpeed}
            className="px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:border-sky-400 font-mono text-xs text-slate-200 w-12 text-center"
            title={withShortcutHint(t(lang, 'player.playbackSpeed'), 'fs-speed', lang)}
          >
            {speed}x
          </button>

          <button
            onClick={() => {
              setMuted((m) => {
                if (videoRef.current) videoRef.current.muted = !m
                return !m
              })
            }}
            className="p-1.5 rounded border border-slate-700 bg-slate-900 hover:border-slate-500 text-slate-200"
            title={withShortcutHint(t(lang, 'player.muteUnmute'), 'fs-mute', lang)}
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </footer>
      )}
    </div>
  )
}
