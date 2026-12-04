import React, { useEffect, useMemo, useState } from 'react'
import { Loader2, MapPin, Pencil, Sparkles, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { isModalSubmitShortcut } from '../utils/shortcuts'

interface Suggestion {
  name: string
  subtitle?: string
  kind?: 'scenic' | 'poi' | 'area'
}

function splitIsoTag(fullName: string, fallbackDateKey: string): { isoDate: string; place: string } {
  const trimmed = fullName.trim()
  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (isoMatch) {
    return { isoDate: isoMatch[1], place: (isoMatch[2] || '').trim() }
  }
  const compactMatch = /^(\d{4})(\d{2})(\d{2})(?:\s+(.*))?$/.exec(trimmed)
  if (compactMatch) {
    return {
      isoDate: `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`,
      place: (compactMatch[4] || '').trim()
    }
  }
  const digits = fallbackDateKey.replace(/\D/g, '')
  const isoDate =
    digits.length >= 8 ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}` : fallbackDateKey
  return { isoDate, place: trimmed }
}

export const EditTagModal: React.FC = () => {
  const {
    settings,
    pois,
    bundles,
    editingTagPoiKey,
    closeEditTagModal,
    saveVirtualTag
  } = useAppStore()

  const lang = settings?.language || 'en'

  const targetInfo = useMemo(() => {
    if (!editingTagPoiKey) return null
    const poi = pois.find((p) => p.id === editingTagPoiKey)
    if (poi) {
      return {
        poiKey: poi.id,
        currentName: poi.name,
        dateKey: poi.dateKey,
        lat: poi.lat,
        lng: poi.lng,
        count: poi.videoCount + poi.photoCount
      }
    }
    // Fallback for a folder/tag that might have bundles without GPS
    const matching = bundles.filter((b) => (b.poiKey || `${b.dateKey}_${b.folderName}`) === editingTagPoiKey)
    if (matching.length === 0) return null
    const first = matching[0]
    return {
      poiKey: editingTagPoiKey,
      currentName: first.folderName,
      dateKey: first.dateKey,
      lat: first.lat,
      lng: first.lng,
      count: matching.length
    }
  }, [editingTagPoiKey, pois, bundles])

  const [isoDate, setIsoDate] = useState('')
  const [placeName, setPlaceName] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!targetInfo) {
      setSuggestions([])
      return
    }
    const { isoDate: d, place } = splitIsoTag(targetInfo.currentName, targetInfo.dateKey)
    setIsoDate(d)
    setPlaceName(place)

    if (typeof targetInfo.lat !== 'number' || typeof targetInfo.lng !== 'number' || !window.droneMate.suggestNearbyPlaces) {
      setSuggestions([])
      return
    }

    let cancelled = false
    setLoadingSuggestions(true)
    setSuggestions([])

    window.droneMate
      .suggestNearbyPlaces(targetInfo.lat, targetInfo.lng)
      .then((list) => {
        if (!cancelled) setSuggestions(list || [])
      })
      .catch(() => {
        if (!cancelled) setSuggestions([])
      })
      .finally(() => {
        if (!cancelled) setLoadingSuggestions(false)
      })

    return () => {
      cancelled = true
    }
  }, [targetInfo?.poiKey])

  const combinedTag = placeName.trim() ? `${isoDate.trim()} ${placeName.trim()}` : isoDate.trim()

  const handleSave = async (e?: React.FormEvent): Promise<void> => {
    e?.preventDefault()
    if (!targetInfo || !combinedTag || saving) return
    setSaving(true)
    try {
      const compactDate = isoDate.replace(/\D/g, '').slice(0, 8) || targetInfo.dateKey
      await saveVirtualTag(targetInfo.poiKey, combinedTag, compactDate)
      closeEditTagModal()
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!targetInfo) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeEditTagModal()
      } else if (isModalSubmitShortcut(e)) {
        e.preventDefault()
        void handleSave()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [targetInfo, combinedTag, isoDate, saving])

  if (!targetInfo) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      onClick={closeEditTagModal}
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[#101826] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 bg-[#0d1420] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-400 flex items-center justify-center shrink-0">
              <Pencil className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">
                {lang === 'zh' ? '编辑日期与地点标签' : 'Edit Date & Place Tag'}
              </h2>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {targetInfo.lat != null && targetInfo.lng != null
                  ? `${targetInfo.lat.toFixed(5)}°N, ${targetInfo.lng.toFixed(5)}°E · ${targetInfo.count} items`
                  : `${targetInfo.count} items`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={closeEditTagModal}
            className="w-7 h-7 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* ISO Date + Place Name Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5 space-y-1">
              <label className="block text-slate-400 font-medium">
                {lang === 'zh' ? '日期 (ISO)' : 'Date (ISO)'}
              </label>
              <input
                type="date"
                value={isoDate}
                onChange={(e) => setIsoDate(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="sm:col-span-7 space-y-1">
              <label className="block text-slate-400 font-medium">
                {lang === 'zh' ? '拍摄地点 / 景区名称' : 'Shooting Place / Scenic Area'}
              </label>
              <input
                type="text"
                autoFocus
                value={placeName}
                onChange={(e) => setPlaceName(e.target.value)}
                placeholder={lang === 'zh' ? '输入地点名称，或点击下方推荐...' : 'Type place name or pick below...'}
                className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* Live Tag Preview */}
          <div className="px-3 py-2 rounded-lg bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-2">
            <span className="text-slate-400">{lang === 'zh' ? '标签预览:' : 'Tag Preview:'}</span>
            <span className="font-mono font-semibold text-sky-300 truncate">{combinedTag}</span>
          </div>

          {/* Map-Suggested Nearby Places & Scenic Areas */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {lang === 'zh' ? '地图推荐的附近地点与景区' : 'Map-Suggested Nearby Places & Scenic Areas'}
                </span>
              </span>
              {loadingSuggestions && (
                <span className="text-[11px] text-sky-400 flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{lang === 'zh' ? '查询地图中...' : 'Querying map...'}</span>
                </span>
              )}
            </div>

            {loadingSuggestions && suggestions.length === 0 ? (
              <div className="py-6 flex items-center justify-center gap-2 text-slate-400 rounded-xl border border-slate-800 bg-slate-950/40">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span>{lang === 'zh' ? '正在搜索附近景区和地标...' : 'Searching nearby scenic spots & landmarks...'}</span>
              </div>
            ) : suggestions.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto custom-scroll pr-1">
                {suggestions.map((s) => {
                  const isActive = placeName.trim() === s.name
                  return (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => setPlaceName(s.name)}
                      className={`text-left px-2.5 py-2 rounded-lg border transition flex items-start gap-2 ${
                        isActive
                          ? 'bg-sky-500/15 border-sky-400 text-white'
                          : 'bg-slate-900/70 border-slate-800 text-slate-200 hover:border-sky-500/60 hover:bg-slate-800/80'
                      }`}
                    >
                      <MapPin
                        className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                          s.kind === 'scenic' ? 'text-amber-400' : 'text-sky-400'
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{s.name}</div>
                        {s.subtitle && <div className="text-[10px] text-slate-400 truncate">{s.subtitle}</div>}
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="py-4 text-center text-slate-500 rounded-xl border border-slate-800 bg-slate-950/40">
                {lang === 'zh'
                  ? '暂无地图推荐地点，可直接手动输入自定义名称。'
                  : 'No nearby suggestions returned — enter a custom place name above.'}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0d1420] flex items-center justify-between">
          <span className="text-[11px] text-slate-400">
            {lang === 'zh' ? '仅更新虚拟标签，不会修改磁盘上的原始文件。' : 'Updates virtual library tag only — disk files stay untouched.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeEditTagModal}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:border-slate-500"
            >
              {lang === 'zh' ? '取消' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={!combinedTag || saving}
              className="px-4 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-40"
            >
              {saving ? (lang === 'zh' ? '保存中...' : 'Saving...') : lang === 'zh' ? '保存标签' : 'Save Tag'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
