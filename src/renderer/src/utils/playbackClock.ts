/**
 * Lightweight 60fps playback clock shared between <video> players and 2D/3D map camera renderers.
 * Avoids triggering 60 React re-renders/sec while allowing GoogleFlightMap3D and GoogleFlightMap
 * to animate smoothly at full display refresh rate with continuous time interpolation.
 */
interface ClockSnapshot {
  bundleId: string | null
  timeSec: number
  playing: boolean
  playbackRate: number
  perfMs: number
}

const state: ClockSnapshot = {
  bundleId: null,
  timeSec: 0,
  playing: false,
  playbackRate: 1,
  perfMs: performance.now()
}

type Listener = () => void
const listeners = new Set<Listener>()

export function updatePlaybackClock(patch: {
  bundleId?: string | null
  timeSec?: number
  playing?: boolean
  playbackRate?: number
}): void {
  if (patch.bundleId !== undefined) state.bundleId = patch.bundleId
  if (patch.timeSec !== undefined) state.timeSec = patch.timeSec
  if (patch.playing !== undefined) state.playing = patch.playing
  if (patch.playbackRate !== undefined) state.playbackRate = patch.playbackRate
  state.perfMs = performance.now()
  listeners.forEach((fn) => fn())
}

/**
 * Returns the exact extrapolated video time (seconds) at the current animation frame,
 * smoothly bridging the ~250ms gap between HTML5 <video> timeupdate events!
 */
export function getSmoothPlaybackTime(expectedBundleId: string | null, fallbackSec: number): number {
  if (!expectedBundleId || state.bundleId !== expectedBundleId) {
    return fallbackSec
  }
  if (!state.playing) {
    return state.timeSec
  }
  const elapsedSec = Math.max(0, Math.min(0.4, (performance.now() - state.perfMs) / 1000))
  return state.timeSec + elapsedSec * state.playbackRate
}

export function isPlaybackActive(expectedBundleId: string | null): boolean {
  return Boolean(expectedBundleId && state.bundleId === expectedBundleId && state.playing)
}

export function getPlaybackClockSnapshot(
  expectedBundleId: string | null
): { timeSec: number; playing: boolean; playbackRate: number } | null {
  if (!expectedBundleId || state.bundleId !== expectedBundleId) return null
  const timeSec = state.playing
    ? state.timeSec + Math.max(0, Math.min(0.4, (performance.now() - state.perfMs) / 1000)) * state.playbackRate
    : state.timeSec
  return {
    timeSec,
    playing: state.playing,
    playbackRate: state.playbackRate
  }
}

export function subscribePlaybackClock(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
