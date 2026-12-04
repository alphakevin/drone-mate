import React, { useEffect, useRef, useState } from 'react'
import { useApiIsLoaded } from '@vis.gl/react-google-maps'
import { AlertTriangle, Compass, Loader2 } from 'lucide-react'
import { useAppStore } from '../../../../store/useAppStore'
import { CLIP_PALETTE, projectCoord, sampleTrackAtTime } from '../../../../utils/format'
import { getSmoothPlaybackTime, isPlaybackActive, subscribePlaybackClock } from '../../../../utils/playbackClock'
import type { MediaBundle, TelemetryPoint } from '@shared/types'

interface Props {
  visibleBundles: MediaBundle[]
  activeBundle: MediaBundle | null
}

function destPoint(lat: number, lng: number, bearingDeg: number, distMeters: number): { lat: number; lng: number } {
  const R = 6378137
  const brng = (bearingDeg * Math.PI) / 180
  const lat1 = (lat * Math.PI) / 180
  const lng1 = (lng * Math.PI) / 180
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(distMeters / R) + Math.cos(lat1) * Math.sin(distMeters / R) * Math.cos(brng)
  )
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(distMeters / R) * Math.cos(lat1),
      Math.cos(distMeters / R) - Math.sin(lat1) * Math.sin(lat2)
    )
  return { lat: (lat2 * 180) / Math.PI, lng: (lng2 * 180) / Math.PI }
}

/**
 * Solves the exact Map3DElement look-at camera ({ center, range, tilt, heading }) so the
 * 3D virtual camera sits at the drone's exact 3D GPS + altitude position, pointing along
 * the exact Hasselblad gimbalYaw & gimbalPitch optical axis!
 */
function solveDroneCamera3D(params: {
  lat: number
  lng: number
  absAlt: number
  relAlt: number
  gimbalYaw: number
  gimbalPitch: number
  focalLength: number
  mode: 'pov' | 'chase'
  altOffsetM: number
}): {
  center: { lat: number; lng: number; altitude: number }
  range: number
  tilt: number
  heading: number
} {
  const heading = ((params.gimbalYaw % 360) + 360) % 360
  // DJI pitch: 0° = horizon, -90° = nadir straight down
  // Google Map3D tilt: 0° = straight down, 90° = horizon
  const rawTilt = Math.max(0, Math.min(86, 90 + params.gimbalPitch))
  const droneAlt = params.absAlt + params.altOffsetM

  if (params.mode === 'chase') {
    // 3rd-person chase camera looking at the drone & 3D flight ribbon from behind/above
    const chaseTilt = Math.max(25, Math.min(76, rawTilt - 8))
    return {
      center: { lat: params.lat, lng: params.lng, altitude: droneAlt },
      range: 170,
      tilt: chaseTilt,
      heading
    }
  }

  // Exact 1st-Person Drone Camera POV:
  // Place look-at `center` D meters forward along the optical ray from the drone,
  // and set `range = D` (scaled by 28/focalLength to simulate telephoto zoom framing!).
  const tiltRad = (rawTilt * Math.PI) / 180
  const cosT = Math.cos(tiltRad)
  const sinT = Math.sin(tiltRad)

  // Estimate ray length from drone down to terrain plane (clamped for horizon shots)
  const relHeight = Math.max(15, params.relAlt || 50)
  const baseRay = cosT > 0.14 ? Math.min(650, Math.max(60, relHeight / cosT)) : 450

  const horizDist = baseRay * sinT
  const vertDrop = baseRay * cosT
  const targetPos = destPoint(params.lat, params.lng, heading, horizDist)
  const targetAlt = droneAlt - vertDrop

  // Adjust range for telephoto lenses (70mm -> 2.5x closer, 168mm -> 6x closer along the exact same optical ray!)
  const teleFactor = 28 / Math.max(20, params.focalLength || 28)
  const effectiveRange = Math.max(18, baseRay * teleFactor)

  return {
    center: {
      lat: targetPos.lat,
      lng: targetPos.lng,
      altitude: targetAlt
    },
    range: effectiveRange,
    tilt: rawTilt,
    heading
  }
}

interface Camera3DPose {
  center: { lat: number; lng: number; altitude: number }
  range: number
  tilt: number
  heading: number
}

function lerpHeadingDeg(cur: number, target: number, alpha: number): number {
  let diff = ((target - cur + 540) % 360) - 180
  if (diff < -180) diff += 360
  return (((cur + diff * alpha) % 360) + 360) % 360
}

function lerpCameraPose(cur: Camera3DPose, target: Camera3DPose, alpha: number): Camera3DPose {
  return {
    center: {
      lat: cur.center.lat + (target.center.lat - cur.center.lat) * alpha,
      lng: cur.center.lng + (target.center.lng - cur.center.lng) * alpha,
      altitude: cur.center.altitude + (target.center.altitude - cur.center.altitude) * alpha
    },
    range: cur.range + (target.range - cur.range) * alpha,
    tilt: cur.tilt + (target.tilt - cur.tilt) * alpha,
    heading: lerpHeadingDeg(cur.heading, target.heading, alpha)
  }
}

function cameraPoseDelta(a: Camera3DPose, b: Camera3DPose): number {
  const dLat = Math.abs(a.center.lat - b.center.lat) * 111000
  const dLng = Math.abs(a.center.lng - b.center.lng) * 90000
  const dAlt = Math.abs(a.center.altitude - b.center.altitude)
  const dRange = Math.abs(a.range - b.range)
  const dTilt = Math.abs(a.tilt - b.tilt)
  const dHead = Math.abs(((b.heading - a.heading + 540) % 360) - 180)
  return Math.max(dLat, dLng, dAlt, dRange, dTilt * 2, dHead * 2)
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const GoogleFlightMap3D: React.FC<Props> = ({ visibleBundles, activeBundle }) => {
  const apiLoaded = useApiIsLoaded()
  const { tracks, mapLayer, cameraSyncMode, currentTimeSec, fullscreenBundleId, selectMapBundle } = useAppStore()
  const isFullscreenOpen = Boolean(fullscreenBundleId)

  const hostRef = useRef<HTMLDivElement | null>(null)
  const map3dRef = useRef<any>(null)
  const lib3dRef = useRef<any>(null)
  const overlayElsRef = useRef<HTMLElement[]>([])
  const droneMarkerElRef = useRef<any>(null)
  const lastBundleIdRef = useRef<string | null>(null)
  const curCamRef = useRef<Camera3DPose | null>(null)
  const curDronePosRef = useRef<{ lat: number; lng: number; altitude: number } | null>(null)
  const flyUntilMsRef = useRef<number>(0)

  const [loading, setLoading] = useState(true)
  const [mapInstanceSeq, setMapInstanceSeq] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [altOffsetM, setAltOffsetM] = useState<number>(0)
  const [yawOffsetDeg, setYawOffsetDeg] = useState<number>(0)

  // NOTE: Google's 3D Photorealistic Satellite Globe uses raw WGS-84 coordinates globally (never GCJ-02).
  // Applying GCJ-02 in 3D shifts the drone ~450m off the terrain & distorts perspective angles!
  const map3dCoord = (lat: number, lng: number) => projectCoord(lat, lng, 'wgs84')

  // 1. Initialize Google Maps 3D Web Component (`Map3DElement`)
  useEffect(() => {
    if (!apiLoaded || !hostRef.current) return
    let cancelled = false

    async function init(): Promise<void> {
      setLoading(true)
      setError(null)
      try {
        const maps3d = (await (google.maps as any).importLibrary('maps3d')) as any
        if (cancelled || !hostRef.current) return
        if (!maps3d?.Map3DElement) {
          throw new Error('Map3DElement unavailable. Ensure Maps JavaScript API (beta) & WebGL are enabled.')
        }
        lib3dRef.current = maps3d

        const initialLat = activeBundle?.lat ?? visibleBundles[0]?.lat ?? 36.1446
        const initialLng = activeBundle?.lng ?? visibleBundles[0]?.lng ?? 110.4446
        const pos = map3dCoord(initialLat, initialLng)
        const initialAlt = activeBundle?.absAlt ?? 460
        const initYaw = activeBundle?.flightYaw ?? activeBundle?.gimbalYaw ?? 0

        const map3d = new maps3d.Map3DElement({
          center: { lat: pos.lat, lng: pos.lng, altitude: initialAlt },
          range: 450,
          tilt: 62,
          heading: ((initYaw % 360) + 360) % 360,
          mode: mapLayer === 'hybrid' ? 'HYBRID' : 'SATELLITE'
        })
        map3d.style.width = '100%'
        map3d.style.height = '100%'
        map3d.style.display = 'block'

        hostRef.current.innerHTML = ''
        hostRef.current.appendChild(map3d)
        map3dRef.current = map3d
        curCamRef.current = null
        lastBundleIdRef.current = null
        setLoading(false)
        setMapInstanceSeq((n) => n + 1)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        }
      }
    }

    void init()
    return () => {
      cancelled = true
      if (hostRef.current) hostRef.current.innerHTML = ''
      map3dRef.current = null
      droneMarkerElRef.current = null
      overlayElsRef.current = []
    }
  }, [apiLoaded])

  // 2. Sync SATELLITE / HYBRID mode on existing Map3DElement
  useEffect(() => {
    if (!map3dRef.current) return
    map3dRef.current.mode = mapLayer === 'hybrid' ? 'HYBRID' : 'SATELLITE'
  }, [mapLayer])

  // 3. Render 3D Floating Flight Ribbons (`Polyline3DElement`) & 3D Photo Pins (`Marker3DElement`)
  useEffect(() => {
    const map3d = map3dRef.current
    const maps3d = lib3dRef.current
    if (!map3d || !maps3d) return

    overlayElsRef.current.forEach((el) => el.remove())
    overlayElsRef.current = []

    const relMode = maps3d.AltitudeMode?.RELATIVE_TO_GROUND ?? 'RELATIVE_TO_GROUND'

    visibleBundles.forEach((bundle, idx) => {
      const isActive = activeBundle?.id === bundle.id
      const clipColor = CLIP_PALETTE[idx % CLIP_PALETTE.length]
      const track: TelemetryPoint[] | undefined = tracks[bundle.id]

      if ((bundle.kind === 'video' || bundle.kind === 'hyperlapse') && track && track.length > 1 && maps3d.Polyline3DElement) {
        const coords = track.map((pt) => {
          const p = map3dCoord(pt.lat, pt.lng)
          return {
            lat: p.lat,
            lng: p.lng,
            altitude: Math.max(2, pt.relAlt)
          }
        })

        // Keep extruded=false so the route renders as a crisp floating 3D sky ribbon
        // instead of an opaque solid vertical wall blocking other routes & icons.
        const polyOpts: Record<string, any> = {
          altitudeMode: relMode,
          strokeColor: clipColor,
          strokeWidth: isActive ? 7 : 3.5,
          extruded: false,
          drawsOccludedSegments: true
        }
        if (isActive) {
          polyOpts.outerColor = '#ffffff'
          polyOpts.outerWidth = 0.35
        }
        try {
          const poly = new maps3d.Polyline3DElement(polyOpts)
          poly.coordinates = coords
          map3d.appendChild(poly)
          overlayElsRef.current.push(poly)
        } catch {
          // ignore malformed polyline
        }
      } else if (typeof bundle.lat === 'number' && typeof bundle.lng === 'number' && (maps3d.Marker3DInteractiveElement || maps3d.Marker3DElement)) {
        const p = map3dCoord(bundle.lat, bundle.lng)
        const markerOpts: Record<string, any> = {
          position: {
            lat: p.lat,
            lng: p.lng,
            altitude: Math.max(2, bundle.relAlt ?? 20)
          },
          altitudeMode: relMode,
          extruded: true
        }
        if (isActive) {
          markerOpts.label = `📷 ${bundle.focalLength || 28}mm`
        }
        try {
          const MarkerCtor = maps3d.Marker3DInteractiveElement || maps3d.Marker3DElement
          const marker = new MarkerCtor(markerOpts)
          marker.addEventListener('gmp-click', () => selectMapBundle(bundle.id))
          map3d.appendChild(marker)
          overlayElsRef.current.push(marker)
        } catch {
          // ignore malformed marker
        }
      }
    })
  }, [visibleBundles, activeBundle?.id, tracks, mapInstanceSeq])

  // Compute live perspective telemetry for both camera sync and HUD pill
  const activeTrack = activeBundle ? tracks[activeBundle.id] || [] : []
  const sampled = activeBundle?.kind === 'video' && activeTrack.length > 0 ? sampleTrackAtTime(activeTrack, currentTimeSec) : null

  const liveAbsAlt = sampled?.pt.absAlt ?? activeBundle?.absAlt ?? 450
  const liveRelAlt = sampled?.pt.relAlt ?? activeBundle?.relAlt ?? 50
  // Prefer True-North calibrated video yaw (or True-North FlightYaw on photos) over raw uncalibrated GimbalYaw!
  const liveYaw =
    activeBundle?.kind === 'video'
      ? sampled?.cameraYawDeg
      : typeof activeBundle?.flightYaw === 'number'
        ? activeBundle.flightYaw
        : activeBundle?.gimbalYaw
  const livePitch = activeBundle?.kind === 'video' ? sampled?.cameraPitchDeg ?? -15 : activeBundle?.gimbalPitch ?? -15
  const liveFocal = sampled?.pt.focalLen ?? activeBundle?.focalLength ?? 28

  // 4. Smooth 60fps requestAnimationFrame camera & drone interpolator
  // Runs continuously without React effect teardown during playback!
  const wakeRef = useRef<(() => void) | null>(null)
  const syncRefs = useRef({
    activeBundle,
    activeTrack,
    currentTimeSec,
    cameraSyncMode,
    altOffsetM,
    yawOffsetDeg,
    isFullscreenOpen
  })
  syncRefs.current = {
    activeBundle,
    activeTrack,
    currentTimeSec,
    cameraSyncMode,
    altOffsetM,
    yawOffsetDeg,
    isFullscreenOpen
  }

  // Wake the interpolator whenever any manual control (seek, trim slider, clip, camera mode) or fullscreen state changes
  useEffect(() => {
    if (!isFullscreenOpen) {
      wakeRef.current?.()
    }
  }, [activeBundle?.id, activeTrack, currentTimeSec, cameraSyncMode, altOffsetM, yawOffsetDeg, isFullscreenOpen])

  useEffect(() => {
    const map3d = map3dRef.current
    const maps3d = lib3dRef.current
    if (!map3d || !maps3d || loading) return

    let rafId = 0
    let lastFrameMs = performance.now()
    let needsAnimate = true

    const computeTarget = (): {
      dronePos: { lat: number; lng: number; altitude: number }
      cam: Camera3DPose
      isPlaying: boolean
    } | null => {
      const {
        activeBundle: bundle,
        activeTrack: track,
        currentTimeSec: fallbackSec,
        cameraSyncMode: mode,
        altOffsetM: altTrim,
        yawOffsetDeg: yawTrim
      } = syncRefs.current

      if (!bundle) return null

      const isVid = bundle.kind === 'video' || bundle.kind === 'hyperlapse'
      const smoothT = isVid ? getSmoothPlaybackTime(bundle.id, fallbackSec) : fallbackSec
      const s = isVid && track.length > 0 ? sampleTrackAtTime(track, smoothT) : null

      const lat = s?.pt.lat ?? bundle.lat
      const lng = s?.pt.lng ?? bundle.lng
      if (typeof lat !== 'number' || typeof lng !== 'number') return null

      const absAlt = s?.pt.absAlt ?? bundle.absAlt ?? 450
      const relAlt = s?.pt.relAlt ?? bundle.relAlt ?? 50
      const rawYaw = isVid
        ? s?.cameraYawDeg ?? s?.moveHeadingDeg ?? 0
        : typeof bundle.flightYaw === 'number'
          ? bundle.flightYaw
          : bundle.gimbalYaw ?? 0
      const pitch = isVid ? s?.cameraPitchDeg ?? -15 : bundle.gimbalPitch ?? -15
      const focal = s?.pt.focalLen ?? bundle.focalLength ?? 28
      const pos = map3dCoord(lat, lng)

      const cam = solveDroneCamera3D({
        lat: pos.lat,
        lng: pos.lng,
        absAlt,
        relAlt,
        gimbalYaw: rawYaw + yawTrim,
        gimbalPitch: pitch,
        focalLength: focal,
        mode: mode === 'chase' ? 'chase' : 'pov',
        altOffsetM: altTrim
      })

      return {
        dronePos: { lat: pos.lat, lng: pos.lng, altitude: Math.max(2, relAlt) },
        cam,
        isPlaying: isVid && isPlaybackActive(bundle.id)
      }
    }

    const wake = (): void => {
      if (syncRefs.current.isFullscreenOpen) return
      if (!needsAnimate) {
        needsAnimate = true
        lastFrameMs = performance.now()
        rafId = requestAnimationFrame(step)
      }
    }

    const step = (now: number): void => {
      if (syncRefs.current.isFullscreenOpen) {
        needsAnimate = false
        return
      }
      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameMs) / 1000))
      lastFrameMs = now

      const target = computeTarget()
      const { activeBundle: bundle, cameraSyncMode: mode } = syncRefs.current
      if (!target || !bundle) {
        needsAnimate = false
        return
      }

      const relMode = maps3d.AltitudeMode?.RELATIVE_TO_GROUND ?? 'RELATIVE_TO_GROUND'

      // Update floating 3D drone marker smoothly in Chase / Free Orbit modes
      if (maps3d.Marker3DElement) {
        if (mode === 'pov') {
          if (droneMarkerElRef.current) {
            droneMarkerElRef.current.remove()
            droneMarkerElRef.current = null
          }
        } else {
          if (!droneMarkerElRef.current) {
            droneMarkerElRef.current = new maps3d.Marker3DElement({
              altitudeMode: relMode,
              extruded: true,
              label: '✈ Drone'
            })
            map3d.appendChild(droneMarkerElRef.current)
          }
          const markerAlpha = 1 - Math.exp(-dt * 12)
          if (!curDronePosRef.current) {
            curDronePosRef.current = { ...target.dronePos }
          } else {
            curDronePosRef.current = {
              lat: curDronePosRef.current.lat + (target.dronePos.lat - curDronePosRef.current.lat) * markerAlpha,
              lng: curDronePosRef.current.lng + (target.dronePos.lng - curDronePosRef.current.lng) * markerAlpha,
              altitude:
                curDronePosRef.current.altitude +
                (target.dronePos.altitude - curDronePosRef.current.altitude) * markerAlpha
            }
          }
          droneMarkerElRef.current.position = curDronePosRef.current
        }
      }

      if (mode === 'free') {
        if (target.isPlaying) {
          rafId = requestAnimationFrame(step)
        } else {
          needsAnimate = false
        }
        return
      }

      const bundleChanged = lastBundleIdRef.current !== bundle.id
      if (bundleChanged) {
        lastBundleIdRef.current = bundle.id
        const prev = curCamRef.current
        const jumpMeters = prev
          ? Math.hypot(
              (target.cam.center.lat - prev.center.lat) * 111000,
              (target.cam.center.lng - prev.center.lng) * 90000
            )
          : Infinity

        // For large jumps (>600m or first open), use Google's native flyCameraTo arc
        if (jumpMeters > 600 && typeof map3d.flyCameraTo === 'function') {
          try {
            map3d.flyCameraTo({ endCamera: target.cam, durationMillis: 850 })
            curCamRef.current = target.cam
            curDronePosRef.current = target.dronePos
            flyUntilMsRef.current = now + 880
            rafId = requestAnimationFrame(step)
            return
          } catch {
            // fall through to smooth rAF lerp
          }
        }
      }

      if (now < flyUntilMsRef.current) {
        rafId = requestAnimationFrame(step)
        return
      }

      // Frame-rate-independent exponential transition between frames!
      // Lower damping (7.5) during playback creates silky cinema inertia; slightly tighter (10) on manual scrub.
      const damping = target.isPlaying ? 7.5 : 10.5
      const alpha = 1 - Math.exp(-dt * damping)

      if (!curCamRef.current) {
        curCamRef.current = target.cam
      } else {
        curCamRef.current = lerpCameraPose(curCamRef.current, target.cam, alpha)
      }

      map3d.center = curCamRef.current.center
      map3d.range = curCamRef.current.range
      map3d.tilt = curCamRef.current.tilt
      map3d.heading = curCamRef.current.heading

      const remaining = cameraPoseDelta(curCamRef.current, target.cam)
      if (target.isPlaying || remaining > 0.08) {
        rafId = requestAnimationFrame(step)
      } else {
        // Snap final sub-centimeter residual and rest until next playback tick or interaction
        curCamRef.current = target.cam
        map3d.center = target.cam.center
        map3d.range = target.cam.range
        map3d.tilt = target.cam.tilt
        map3d.heading = target.cam.heading
        needsAnimate = false
      }
    }

    wakeRef.current = wake
    const unsub = subscribePlaybackClock(wake)
    rafId = requestAnimationFrame(step)

    return () => {
      wakeRef.current = null
      unsub()
      cancelAnimationFrame(rafId)
    }
  }, [mapInstanceSeq])

  const displayTilt = Math.max(0, Math.min(86, 90 + livePitch))

  return (
    <div className="w-full h-full relative bg-[#090e16]">
      <div ref={hostRef} className="w-full h-full" />

      {loading && (
        <div className="absolute inset-0 bg-[#0b1018]/90 flex flex-col items-center justify-center gap-2 text-xs text-slate-300 z-20">
          <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
          <span>Initializing Google Maps 3D Terrain &amp; Camera Reconstruction...</span>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 bg-[#0b1018]/95 flex flex-col items-center justify-center gap-3 p-6 text-center z-20">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <div className="text-sm font-semibold text-white">3D Map Unavailable</div>
          <div className="text-xs text-slate-400 max-w-md">{error}</div>
        </div>
      )}

      {/* Floating 3D Perspective Reconstruction HUD + Altitude Trim */}
      {!loading && !error && activeBundle && (
        <div className="absolute bottom-3 left-3 z-20 hud-glass border border-slate-700/80 rounded-xl px-3 py-2 text-[11px] font-mono space-y-1.5 max-w-md">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sky-300 font-semibold flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5" />
              <span>
                3D {cameraSyncMode === 'pov' ? 'Exact Drone POV' : cameraSyncMode === 'chase' ? 'Chase Cam' : 'Free Orbit'}
              </span>
            </span>
            <span className="text-slate-300 tabular-nums">
              {liveFocal}mm · Yaw {typeof liveYaw === 'number' ? `${liveYaw > 0 ? '+' : ''}${liveYaw.toFixed(1)}°` : '—'} · Tilt{' '}
              {displayTilt.toFixed(0)}°
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-[10px] text-slate-400">
            <span className="tabular-nums">
              ASL {liveAbsAlt.toFixed(0)}m (Rel {liveRelAlt.toFixed(0)}m)
            </span>
            <label className="flex items-center gap-1 cursor-pointer">
              <span>Yaw:</span>
              <input
                type="range"
                min={-25}
                max={25}
                step={0.5}
                value={yawOffsetDeg}
                onChange={(e) => setYawOffsetDeg(Number(e.target.value))}
                className="w-16 accent-amber-400"
              />
              <span className="w-9 text-right tabular-nums text-slate-200">
                {yawOffsetDeg >= 0 ? `+${yawOffsetDeg}°` : `${yawOffsetDeg}°`}
              </span>
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <span>Alt:</span>
              <input
                type="range"
                min={-60}
                max={60}
                step={2}
                value={altOffsetM}
                onChange={(e) => setAltOffsetM(Number(e.target.value))}
                className="w-16 accent-sky-400"
              />
              <span className="w-9 text-right tabular-nums text-slate-200">
                {altOffsetM >= 0 ? `+${altOffsetM}m` : `${altOffsetM}m`}
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  )
}
