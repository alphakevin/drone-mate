import React, { useEffect, useMemo, useState } from 'react'
import { Keyboard, Search, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { t } from '../i18n'
import {
  formatKeyCombo,
  getScopeTitle,
  getShortcutName,
  getShortcutNote,
  getShortcutsByScope,
  isMacPlatform,
  type ShortcutId,
  type ShortcutScope
} from '../utils/shortcuts'

const SCOPES: ShortcutScope[] = ['global', 'browse', 'map', 'fullscreen', 'modals']

export const ShortcutsModal: React.FC = () => {
  const { settings, shortcutsModalOpen, setShortcutsModalOpen } = useAppStore()
  const [query, setQuery] = useState('')
  const lang = settings?.language || 'en'
  const isMac = isMacPlatform()

  useEffect(() => {
    if (!shortcutsModalOpen) {
      setQuery('')
      return
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setShortcutsModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [shortcutsModalOpen, setShortcutsModalOpen])

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase()
    return SCOPES.map((scope) => {
      const items = getShortcutsByScope(scope).filter((item) => {
        if (!q) return true
        const id = item.id as ShortcutId
        const keyStr = formatKeyCombo(isMac ? item.mac : item.win, lang)
        const nameEn = getShortcutName(id, 'en')
        const nameZh = getShortcutName(id, 'zh')
        const noteEn = getShortcutNote(id, 'en') || ''
        const noteZh = getShortcutNote(id, 'zh') || ''
        const hay = `${nameEn} ${nameZh} ${keyStr} ${item.mac} ${item.win} ${noteEn} ${noteZh}`.toLowerCase()
        return hay.includes(q)
      })
      return { scope, title: getScopeTitle(scope, lang), items }
    }).filter((s) => s.items.length > 0)
  }, [query, lang, isMac])

  if (!shortcutsModalOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={() => setShortcutsModalOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-[#101826] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 bg-[#0d1420] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-400 flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">{t(lang, 'shortcuts.title')}</h2>
              <div className="text-[11px] text-slate-400">
                {t(lang, isMac ? 'shortcuts.subtitleMac' : 'shortcuts.subtitleWin')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-48 sm:w-56">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(lang, 'shortcuts.filterPlaceholder')}
                className="w-full h-7 pl-8 pr-2.5 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
            <button
              type="button"
              onClick={() => setShortcutsModalOpen(false)}
              className="w-7 h-7 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300 flex items-center justify-center"
              title="Esc"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto custom-scroll grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
          {sections.length === 0 ? (
            <div className="md:col-span-2 py-10 text-center text-slate-400">
              {t(lang, 'shortcuts.emptyFilter')}
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.scope} className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-sky-400 border-b border-slate-800 pb-1">
                  {section.title}
                </h3>
                <div className="space-y-1.5">
                  {section.items.map((item) => {
                    const id = item.id as ShortcutId
                    const keyCombo = formatKeyCombo(isMac ? item.mac : item.win, lang)
                    const label = getShortcutName(id, lang)
                    const note = getShortcutNote(id, lang)
                    return (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-3 py-1 px-1.5 rounded-md hover:bg-slate-800/40"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-200">{label}</div>
                          {note && <div className="text-[10px] text-slate-500">{note}</div>}
                        </div>
                        <kbd className="shrink-0 px-2 py-0.5 rounded-md bg-slate-950 border border-slate-700/90 text-[11px] font-mono text-slate-200 shadow-sm">
                          {keyCombo}
                        </kbd>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
