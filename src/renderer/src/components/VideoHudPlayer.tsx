import React, { useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, Maximize2, Pause, Play, Star } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { revealInOsLabel, t } from '../i18n'
import { formatTimecode, mediaUrl, sampleTrackAtTime } from '../utils/format'
import { updatePlaybackClock } from '../utils/playbackClock'
import { hasNonShiftModifier, isTextInputTarget, withShortcutHint } from '../utils/shortcuts'
import type { MediaBundle, TelemetryPoint } from '@shared/types'

interface Props {
  bundle: MediaBundle | null
  track: TelemetryPoint[]
  playlistIds?: string[]
}

export const VideoHudPlayer: React.FC<Props> = ({ bundle, track, playlistIds }) => {
  const {
    settings,
    currentTimeSec,
    setCurrentTimeSec,
    fullscreenBundleId,
    embeddedPlaybackResume,
    toggleStar,
    openFullscreen,
    handleMissingSource,
    showToast
  } = useAppStore()
  const lang = settings?.language || 'en'
  const isFullscreenOpen = Boolean(fullscreenBundleId)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const playAttemptSeqRef = useRef(0)
  const lastClickInfoRef = useRef<{ ts: number; wasPlaying: boolean } | null>(null)
  const lastAppliedResumeSeqRef = useRef(0)
  const pendingResumeRef = useRef<{ bundleId: string; timeSec: number; playing: boolean } | null>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(bundle?.durationSec || 0)
  const [mediaError, setMediaError] = useState<string | null>(null)

  const isVideo = bundle?.kind === 'video'
  const videoSrc = isVideo && bundle ? mediaUrl(bundle.proxyPath || bundle.masterPath) : ''
  const photoSrc = !isVideo && bundle ? mediaUrl(bundle.proxyPath || bundle.masterPath) : ''

  const applyResumeToVideo = (
    v: HTMLVideoElement,
    targetBundleId: string,
    timeSec: number,
    shouldPlay: boolean
  ): void => {
    const clamped =
      Number.isFinite(v.duration) && v.duration > 0
        ? Math.max(0, Math.min(timeSec, Math.max(0, v.duration - 0.01)))
        : Math.max(0, timeSec)
    v.currentTime = clamped
    updatePlaybackClock({
      bundleId: targetBundleId,
      timeSec: clamped,
      playing: shouldPlay,
      playbackRate: v.playbackRate
    })
    if (shouldPlay) {
      const seq = ++playAttemptSeqRef.current
      v.play()
        .then(() => {
          if (playAttemptSeqRef.current !== seq || useAppStore.getState().fullscreenBundleId) {
            v.pause()
            return
          }
          setPlaying(true)
        })
        .catch(() => {
          setPlaying(false)
          updatePlaybackClock({
            bundleId: targetBundleId,
            timeSec: clamped,
            playing: false,
            playbackRate: v.playbackRate
          })
        })
    } else {
      if (!v.paused) v.pause()
      setPlaying(false)
    }
  }

  // Pause embedded player & halt map clock sync immediately whenever fullscreen opens
  useEffect(() => {
    if (!isFullscreenOpen) return
    playAttemptSeqRef.current += 1
    const v = videoRef.current
    if (v && !v.paused) {
      v.pause()
    }
    setPlaying(false)
    if (bundle) {
      updatePlaybackClock({
        bundleId: bundle.id,
        timeSec: v && Number.isFinite(v.currentTime) ? v.currentTime : currentTimeSec,
        playing: false,
        playbackRate: v ? v.playbackRate : 1
      })
    }
  }, [isFullscreenOpen])

  // Resume playback position & play/pause state returned when exiting fullscreen
  useEffect(() => {
    if (isFullscreenOpen || !bundle || !isVideo || !embeddedPlaybackResume) return
    if (embeddedPlaybackResume.bundleId !== bundle.id) return
    if (lastAppliedResumeSeqRef.current === embeddedPlaybackResume.seq) return
    lastAppliedResumeSeqRef.current = embeddedPlaybackResume.seq

    const v = videoRef.current
    if (v && v.readyState >= 1) {
      pendingResumeRef.current = null
      applyResumeToVideo(v, bundle.id, embeddedPlaybackResume.timeSec, embeddedPlaybackResume.playing)
    } else {
      pendingResumeRef.current = {
        bundleId: bundle.id,
        timeSec: embeddedPlaybackResume.timeSec,
        playing: embeddedPlaybackResume.playing
      }
    }
  }, [isFullscreenOpen, bundle?.id, isVideo, embeddedPlaybackResume])

  // Sync external seeks (e.g., clicking flight line on Google Maps or Altitude Sparkline) into <video>
  useEffect(() => {
    if (isFullscreenOpen) return
    const v = videoRef.current
    if (bundle) {
      updatePlaybackClock({
        bundleId: bundle.id,
        timeSec: currentTimeSec,
        playing: v ? !v.paused : false,
        playbackRate: v ? v.playbackRate : 1
      })
    }
    if (!v || !isVideo || v.readyState < 1) return
    if (Math.abs(v.currentTime - currentTimeSec) > 0.35) {
      v.currentTime = currentTimeSec
    }
  }, [currentTimeSec, isVideo, bundle?.id, isFullscreenOpen])

  // Drive smooth 60fps clock updates directly from HTMLVideoElement.currentTime while playing
  useEffect(() => {
    if (!playing || !isVideo || !bundle || isFullscreenOpen) return
    let rafId = 0
    const pump = (): void => {
      const v = videoRef.current
      if (v && !v.paused && !useAppStore.getState().fullscreenBundleId) {
        updatePlaybackClock({
          bundleId: bundle.id,
          timeSec: v.currentTime,
          playing: true,
          playbackRate: v.playbackRate
        })
      }
      rafId = requestAnimationFrame(pump)
    }
    rafId = requestAnimationFrame(pump)
    return () => cancelAnimationFrame(rafId)
  }, [playing, isVideo, bundle?.id, isFullscreenOpen])

  useEffect(() => {
    playAttemptSeqRef.current += 1
    lastClickInfoRef.current = null
    setPlaying(false)
    setMediaError(null)
    setDuration(bundle?.durationSec || 0)
    if (bundle) {
      const resume = useAppStore.getState().embeddedPlaybackResume
      const hasMatchingPendingResume = Boolean(
        resume && resume.bundleId === bundle.id && resume.seq !== lastAppliedResumeSeqRef.current
      )
      if (!hasMatchingPendingResume && !useAppStore.getState().fullscreenBundleId) {
        updatePlaybackClock({ bundleId: bundle.id, timeSec: 0, playing: false, playbackRate: 1 })
      }
    }
  }, [bundle?.id])

  // Embedded player keyboard shortcuts in Map View: Space/K (play/pause), J/L (seek -/+5s), F/Enter (fullscreen)
  useEffect(() => {
    if (!bundle) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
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
      if (isTextInputTarget(e.target) || hasNonShiftModifier(e) || e.shiftKey) return

      const lower = e.key.toLowerCase()
      if ((e.key === ' ' || lower === 'k') && isVideo) {
        e.preventDefault()
        void togglePlay(false)
      } else if (lower === 'j' && isVideo && videoRef.current) {
        e.preventDefault()
        const next = Math.max(0, videoRef.current.currentTime - 5)
        videoRef.current.currentTime = next
        setCurrentTimeSec(next)
        updatePlaybackClock({ bundleId: bundle.id, timeSec: next })
      } else if (lower === 'l' && isVideo && videoRef.current) {
        e.preventDefault()
        const maxDur = Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0
          ? videoRef.current.duration
          : duration || 9999
        const next = Math.min(maxDur, videoRef.current.currentTime + 5)
        videoRef.current.currentTime = next
        setCurrentTimeSec(next)
        updatePlaybackClock({ bundleId: bundle.id, timeSec: next })
      } else if (lower === 'f' || e.key === 'Enter') {
        e.preventDefault()
        handleOpenFullscreen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [bundle, isVideo, duration, playlistIds, currentTimeSec])

  if (!bundle) {
    return (
      <div className="aspect-video rounded-lg border border-slate-800 bg-slate-950/70 flex items-center justify-center text-xs text-slate-500">
        Select a video or photo to inspect
      </div>
    )
  }

  const sampled = track.length > 0 ? sampleTrackAtTime(track, currentTimeSec) : null
  const liveRelAlt = sampled ? sampled.pt.relAlt : bundle.relAlt
  const liveAbsAlt = sampled ? sampled.pt.absAlt : bundle.absAlt
  const liveIso = sampled?.pt.iso ?? bundle.iso
  const liveShutter = sampled?.pt.shutter ?? bundle.shutter
  const liveFocal = sampled?.pt.focalLen ?? bundle.focalLength
  const liveCamYaw = isVideo ? sampled?.cameraYawDeg : bundle.gimbalYaw
  const liveCamPitch = isVideo ? sampled?.cameraPitchDeg : bundle.gimbalPitch

  const togglePlay = async (fromVideoClick = false): Promise<void> => {
    const v = videoRef.current
    if (!v || !bundle || useAppStore.getState().fullscreenBundleId) return
    const now = performance.now()
    if (fromVideoClick && (!lastClickInfoRef.current || now - lastClickInfoRef.current.ts > 450)) {
      lastClickInfoRef.current = { ts: now, wasPlaying: !v.paused && !v.ended }
    }
    const seq = ++playAttemptSeqRef.current
    if (v.paused) {
      // Always stat file first before entering playing mode
      const activePath = bundle.proxyPath || bundle.masterPath
      const wasMissing = await handleMissingSource(bundle, activePath)
      if (wasMissing || playAttemptSeqRef.current !== seq || useAppStore.getState().fullscreenBundleId) return
      v.play()
        .then(() => {
          if (playAttemptSeqRef.current !== seq || useAppStore.getState().fullscreenBundleId) {
            v.pause()
            return
          }
          setPlaying(true)
        })
        .catch((err) => setMediaError(String(err)))
    } else {
      v.pause()
      setPlaying(false)
    }
  }

  const handleExportGpx = async (): Promise<void> => {
    const saved = await window.droneMate.exportGpx(bundle.id)
    if (saved) showToast(`Exported GPX: ${saved}`)
  }

  const handleOpenFullscreen = (fromDoubleClick = false): void => {
    playAttemptSeqRef.current += 1
    const v = videoRef.current
    const now = performance.now()
    const wasPlaying = isVideo
      ? fromDoubleClick && lastClickInfoRef.current && now - lastClickInfoRef.current.ts <= 450
        ? lastClickInfoRef.current.wasPlaying
        : Boolean(v && !v.paused && !v.ended)
      : false
    lastClickInfoRef.current = null

    const exactTime = isVideo ? (v && Number.isFinite(v.currentTime) ? v.currentTime : currentTimeSec) : 0
    if (v && !v.paused) {
      v.pause()
    }
    setPlaying(false)
    if (isVideo) {
      updatePlaybackClock({
        bundleId: bundle.id,
        timeSec: exactTime,
        playing: false,
        playbackRate: v ? v.playbackRate : 1
      })
    }
    openFullscreen(bundle.id, playlistIds, isVideo ? { timeSec: exactTime, playing: wasPlaying } : undefined)
  }

  return (
    <div className="space-y-2">
      <div
        className="relative aspect-video rounded-lg overflow-hidden border border-slate-800 bg-black flex items-center justify-center group"
        onDoubleClick={() => handleOpenFullscreen(true)}
      >
        {isVideo ? (
          <video
            key={videoSrc}
            ref={videoRef}
            src={videoSrc}
            preload="metadata"
            className="w-full h-full object-contain cursor-pointer"
            onClick={() => void togglePlay(true)}
            onLoadedMetadata={(e) => {
              const v = e.target as HTMLVideoElement
              if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration)
              const pending = pendingResumeRef.current
              if (pending && pending.bundleId === bundle.id && !useAppStore.getState().fullscreenBundleId) {
                pendingResumeRef.current = null
                applyResumeToVideo(v, bundle.id, pending.timeSec, pending.playing)
              } else if (currentTimeSec > 0 && currentTimeSec < v.duration) {
                v.currentTime = currentTimeSec
              }
            }}
            onTimeUpdate={(e) => {
              if (useAppStore.getState().fullscreenBundleId) return
              const v = e.target as HTMLVideoElement
              setCurrentTimeSec(v.currentTime)
              updatePlaybackClock({
                bundleId: bundle.id,
                timeSec: v.currentTime,
                playing: !v.paused,
                playbackRate: v.playbackRate
              })
            }}
            onPlay={(e) => {
              const v = e.target as HTMLVideoElement
              if (useAppStore.getState().fullscreenBundleId) {
                v.pause()
                setPlaying(false)
                return
              }
              setPlaying(true)
              updatePlaybackClock({
                bundleId: bundle.id,
                timeSec: v.currentTime,
                playing: true,
                playbackRate: v.playbackRate
              })
            }}
            onPause={(e) => {
              const v = e.target as HTMLVideoElement
              setPlaying(false)
              updatePlaybackClock({
                bundleId: bundle.id,
                timeSec: v.currentTime,
                playing: false,
                playbackRate: v.playbackRate
              })
            }}
            onEnded={(e) => {
              const v = e.target as HTMLVideoElement
              setPlaying(false)
              updatePlaybackClock({
                bundleId: bundle.id,
                timeSec: v.currentTime,
                playing: false,
                playbackRate: v.playbackRate
              })
            }}
            onError={() => {
              const activePath = bundle.proxyPath || bundle.masterPath
              void handleMissingSource(bundle, activePath).then((wasMissing) => {
                if (!wasMissing) {
                  setMediaError('Playback error — try switching to Fullscreen or check file access')
                }
              })
            }}
            playsInline
          />
        ) : (
          <img
            src={photoSrc}
            alt={bundle.baseName}
            onError={() => {
              const activePath = bundle.proxyPath || bundle.masterPath
              void handleMissingSource(bundle, activePath)
            }}
            className="w-full h-full object-contain cursor-pointer"
          />
        )}

        {mediaError && (
          <div className="absolute inset-0 bg-black/80 flex items-center justify-center p-4 text-center text-xs text-rose-300">
            {mediaError}
          </div>
        )}

        {/* Top-Left Lens & Proxy Badges */}
        <div className="absolute top-2 left-2 flex items-center gap-1.5 pointer-events-none">
          {liveFocal && (
            <span className="hud-glass border border-slate-700/80 px-2 py-0.5 rounded text-[11px] font-mono font-semibold text-sky-300">
              {liveFocal}mm
            </span>
          )}
          <span className="hud-glass border border-slate-700/80 px-2 py-0.5 rounded text-[11px] font-mono text-emerald-300">
            {isVideo ? (bundle.proxyPath ? 'LRF Proxy' : 'Master MP4') : 'EXIF+XMP'}
          </span>
          <span className="hud-glass border border-slate-700/80 px-1.5 py-0.5 rounded text-[10px] font-mono text-slate-200">
            {bundle.orientation === 'portrait' ? '9:16' : '16:9'}
          </span>
        </div>

        {/* Top-Right Timecode + Fullscreen Trigger */}
        <div className="absolute top-2 right-2 flex items-center gap-1.5">
          <span className="hud-glass border border-slate-700/80 px-2 py-0.5 rounded text-[11px] font-mono tabular-nums text-slate-100 pointer-events-none">
            {isVideo ? formatTimecode(currentTimeSec) : bundle.capturedAt.slice(11, 19)}
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation()
              handleOpenFullscreen(false)
            }}
            title={withShortcutHint(t(lang, 'player.fullscreenPlayer'), 'map-fullscreen', lang)}
            className="hud-glass border border-slate-700/80 hover:border-sky-400 p-1 rounded text-slate-200 hover:text-sky-300 transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Bottom Avionics HUD Strip */}
        <div className="absolute bottom-2 inset-x-2 hud-glass border border-slate-700/70 rounded-md px-2.5 py-1 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums pointer-events-none">
          <div>
            <span className="text-slate-400">ALT </span>
            <strong className="text-sky-300">
              {liveRelAlt != null ? `${liveRelAlt.toFixed(1)}m` : '—'}
            </strong>
            {liveAbsAlt != null && <span className="text-slate-500"> /{liveAbsAlt.toFixed(0)}</span>}
          </div>
          <div className="truncate">
            <span className="text-slate-400">EXP </span>
            <strong className="text-slate-100">
              {liveIso ?? '—'} · {liveShutter ?? '—'}
            </strong>
          </div>
          <div className="text-right truncate">
            <span className="text-slate-400">CAM </span>
            <strong className="text-amber-300">
              {typeof liveCamYaw === 'number' ? `${liveCamYaw > 0 ? '+' : ''}${liveCamYaw.toFixed(1)}°` : '—'}
            </strong>
            {typeof liveCamPitch === 'number' && (
              <span className="text-slate-400"> / {liveCamPitch.toFixed(0)}°</span>
            )}
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      {isVideo ? (
        <div className="flex items-center gap-2">
          <button
            onClick={() => void togglePlay()}
            title={withShortcutHint(t(lang, 'player.playPause'), 'map-play-pause', lang)}
            className="w-7 h-7 rounded-md bg-sky-500 text-slate-950 flex items-center justify-center hover:bg-sky-400 shrink-0"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-slate-950 ml-0.5" />}
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.1}
            value={Math.min(currentTimeSec, Math.max(0.1, duration))}
            onChange={(e) => {
              const sec = Number(e.target.value)
              setCurrentTimeSec(sec)
              updatePlaybackClock({ bundleId: bundle.id, timeSec: sec })
              if (videoRef.current) videoRef.current.currentTime = sec
            }}
            className="flex-1 accent-sky-400 cursor-pointer"
          />
          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
            {duration > 0 ? `${Math.round((currentTimeSec / duration) * 100)}%` : '0%'}
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
          <span>
            {bundle.deviceName}
            {bundle.gimbalPitch != null ? ` · Pitch ${bundle.gimbalPitch}°` : ''}
          </span>
          <span>{bundle.sidecars.map((s) => s.ext.replace(/^\./, '')).join(' + ')}</span>
        </div>
      )}

      {/* Quick Action Row */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-mono text-slate-300 truncate">{bundle.baseName}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => void toggleStar(bundle.id)}
            title={withShortcutHint(t(lang, 'player.pickStar'), 'map-star', lang)}
            className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 hover:border-amber-400 flex items-center gap-1"
          >
            <Star className={`w-3 h-3 ${bundle.starred ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}`} />
            <span>{bundle.starred ? t(lang, 'player.pick') : t(lang, 'player.star')}</span>
          </button>
          {track.length > 1 && (
            <button
              onClick={() => void handleExportGpx()}
              title={withShortcutHint(t(lang, 'common.exportGpx'), 'map-export-gpx', lang)}
              className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 hover:border-sky-400 flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              <span>{t(lang, 'common.exportGpx')}</span>
            </button>
          )}
          <button
            onClick={() => void window.droneMate.revealInExplorer(bundle.masterPath)}
            className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 hover:border-slate-500 flex items-center gap-1"
            title={withShortcutHint(revealInOsLabel(lang), 'reveal-in-os', lang)}
          >
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  )
}
