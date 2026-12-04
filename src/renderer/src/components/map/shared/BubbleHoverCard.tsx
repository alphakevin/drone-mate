import React, { useEffect, useState } from 'react'
import { MapPin } from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import { cleanSceneName } from './mapUtils'
import type { HoveredBubbleInfo } from '../types'

const placeNameCache = new Map<string, string>()

export const BubbleHoverCard: React.FC<{ info: HoveredBubbleInfo }> = ({ info }) => {
  const { settings } = useAppStore()
  const lang = settings?.language || 'en'
  const { bubble, x, y } = info
  const isMerged = bubble.members.length > 1
  const primary = bubble.members[0]

  const geoKey = `${lang}:${primary.lat.toFixed(2)},${primary.lng.toFixed(2)}`
  const [resolvedPlace, setResolvedPlace] = useState<string>(() => placeNameCache.get(geoKey) || '')

  useEffect(() => {
    const cached = placeNameCache.get(geoKey)
    if (cached) {
      setResolvedPlace(cached)
      return
    }
    let cancelled = false
    window.droneMate
      .reverseGeocode(primary.lat, primary.lng)
      .then((name) => {
        if (!cancelled && name) {
          placeNameCache.set(geoKey, name)
          setResolvedPlace(name)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [geoKey, primary.lat, primary.lng, lang])

  const sceneNames = bubble.members.map((m) => cleanSceneName(m.name))
  const uniqueScenes = Array.from(new Set(sceneNames))
  const primaryScene = uniqueScenes[0]
  const extraCount = uniqueScenes.length - 1

  return (
    <div
      style={{
        left: `${x}px`,
        top: `${Math.max(12, y)}px`,
        transform: 'translate(-50%, -100%)'
      }}
      className="absolute z-40 pointer-events-none max-w-[270px] rounded-xl hud-glass border border-slate-600/80 shadow-2xl px-3 py-2 text-xs"
    >
      <div className="font-semibold text-white leading-snug flex items-center gap-1.5">
        <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="truncate">
          {primaryScene}
          {isMerged && extraCount > 0 ? ` +${extraCount}` : ''}
        </span>
      </div>

      {resolvedPlace && resolvedPlace !== primaryScene && (
        <div className="text-[11px] text-sky-300/90 mt-0.5 truncate">{resolvedPlace}</div>
      )}

      {isMerged && uniqueScenes.length > 1 && (
        <div className="text-[10px] text-slate-300 mt-1 leading-relaxed line-clamp-2">
          {uniqueScenes.slice(0, 3).join(' · ')}
          {uniqueScenes.length > 3 ? ` · +${uniqueScenes.length - 3} more` : ''}
        </div>
      )}

      <div className="mt-1.5 pt-1 border-t border-slate-700/80 flex items-center justify-between gap-3 text-[10px] font-mono text-slate-400">
        <span>
          {isMerged ? `${bubble.members.length} POIs · ` : ''}
          {bubble.totalVideos}v, {bubble.totalPhotos}p
        </span>
        <span className="text-sky-400">{isMerged ? 'Click to expand' : 'Dbl-click routes'}</span>
      </div>
    </div>
  )
}
