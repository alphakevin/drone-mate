import React, { useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, Maximize2, Pause, Play, Star } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { revealInOsLabel, t } from '../i18n'
import { formatTimecode, mediaUrl, sampleTrackAtTime } from '../utils/format'
import { updatePlaybackClock } from '../utils/playbackClock'
import type { MediaBundle, TelemetryPoint } from '@shared/types'

interface Props {
  bundle: MediaBundle | null
  track: TelemetryPoint[]
  playlistIds?: string[]
}

export const VideoHudPlayer: React.FC<Props> = ({ bundle, track, playlistIds }) => {
  const { settings, currentTimeSec, setCurrentTimeSec, toggleStar, openFullscreen, handleMissingSource, showToast } =
    useAppStore()
  const lang = settings?.language || 'en'
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(bundle?.durationSec || 0)
  const [mediaError, setMediaError] = useState<string | null>(null)

  const isVideo = bundle?.kind === 'video'
  const videoSrc = isVideo && bundle ? mediaUrl(bundle.proxyPath || bundle.masterPath) : ''
  const photoSrc = !isVideo && bundle ? mediaUrl(bundle.proxyPath || bundle.masterPath) : ''

  // Sync external seeks (e.g., clicking flight line on Google Maps or Altitude Sparkline) into <video>
  useEffect(() => {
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
  }, [currentTimeSec, isVideo, bundle?.id])

  // Drive smooth 60fps clock updates directly from HTMLVideoElement.currentTime while playing
  useEffect(() => {
    if (!playing || !isVideo || !bundle) return
    let rafId = 0
    const pump = (): void => {
      const v = videoRef.current
      if (v && !v.paused) {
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
  }, [playing, isVideo, bundle?.id])

  useEffect(() => {
    setPlaying(false)
    setMediaError(null)
    setDuration(bundle?.durationSec || 0)
    if (bundle) {
      updatePlaybackClock({ bundleId: bundle.id, timeSec: 0, playing: false, playbackRate: 1 })
    }
  }, [bundle?.id])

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

  const togglePlay = async (): Promise<void> => {
    const v = videoRef.current
    if (!v || !bundle) return
    if (v.paused) {
      // Always stat file first before entering playing mode
      const activePath = bundle.proxyPath || bundle.masterPath
      const wasMissing = await handleMissingSource(bundle, activePath)
      if (wasMissing) return
      v.play()
        .then(() => setPlaying(true))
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

  const handleOpenFullscreen = (): void => {
    videoRef.current?.pause()
    setPlaying(false)
    openFullscreen(bundle.id, playlistIds)
  }

  return (
    <div className="space-y-2">
      <div
        className="relative aspect-video rounded-lg overflow-hidden border border-slate-800 bg-black flex items-center justify-center group"
        onDoubleClick={handleOpenFullscreen}
      >
        {isVideo ? (
          <video
            key={videoSrc}
            ref={videoRef}
            src={videoSrc}
            preload="metadata"
            className="w-full h-full object-contain cursor-pointer"
            onClick={() => void togglePlay()}
            onLoadedMetadata={(e) => {
              const v = e.target as HTMLVideoElement
              if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration)
              if (currentTimeSec > 0 && currentTimeSec < v.duration) {
                v.currentTime = currentTimeSec
              }
            }}
            onTimeUpdate={(e) => {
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
              handleOpenFullscreen()
            }}
            title="Full-screen player (or double-click)"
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
            className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 hover:border-amber-400 flex items-center gap-1"
          >
            <Star className={`w-3 h-3 ${bundle.starred ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}`} />
            <span>{bundle.starred ? 'Pick' : 'Star'}</span>
          </button>
          {track.length > 1 && (
            <button
              onClick={() => void handleExportGpx()}
              className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 hover:border-sky-400 flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              <span>{t(lang, 'exportGpx')}</span>
            </button>
          )}
          <button
            onClick={() => void window.droneMate.revealInExplorer(bundle.masterPath)}
            className="px-2 py-0.5 rounded border border-slate-700 bg-slate-900 hover:border-slate-500 flex items-center gap-1"
            title={revealInOsLabel(lang)}
          >
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  )
}
