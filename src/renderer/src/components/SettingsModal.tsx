import React, { useEffect, useRef, useState } from 'react'
import { Film, FolderOpen, FolderPlus, Globe2, KeyRound, Monitor, ShieldCheck, Trash2, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { t, type TranslationKey } from '../i18n'
import { formatVirtualTagDisplay, getVirtualTagGroupMeta } from '../utils/format'
import { MAP_PROVIDER_LIST } from './map/registry'
import type {
  DateFormatStyle,
  ImportPolicy,
  MapProviderId,
  OrganizationMode,
  VirtualTagGroupBy
} from '@shared/types'

type SettingsSectionId = 'map' | 'library' | 'video' | 'display'

const SETTINGS_SECTIONS: Array<{
  id: SettingsSectionId
  labelKey: TranslationKey
  Icon: React.ComponentType<{ className?: string }>
}> = [
  { id: 'map', labelKey: 'settings.sections.map', Icon: Globe2 },
  { id: 'library', labelKey: 'settings.sections.library', Icon: FolderOpen },
  { id: 'video', labelKey: 'settings.sections.video', Icon: Film },
  { id: 'display', labelKey: 'settings.sections.display', Icon: Monitor }
]

export const SettingsModal: React.FC = () => {
  const {
    settings,
    settingsOpen,
    setSettingsOpen,
    updateSettings,
    saveGoogleMapsKey,
    saveArcGisKey,
    saveAmapCredentials,
    rescanAll,
    showToast
  } = useAppStore()

  const [apiKeyInput, setApiKeyInput] = useState('')
  const [arcGisKeyInput, setArcGisKeyInput] = useState('')
  const [amapKeyInput, setAmapKeyInput] = useState('')
  const [amapSecInput, setAmapSecInput] = useState('')
  const [addingRoot, setAddingRoot] = useState(false)
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('map')

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useRef<Record<SettingsSectionId, HTMLElement | null>>({
    map: null,
    library: null,
    video: null,
    display: null
  })
  const ignoreScrollUntilRef = useRef(0)

  useEffect(() => {
    if (!settingsOpen) return
    setActiveSection('map')
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settingsOpen, setSettingsOpen])

  const scrollToSection = (sectionId: SettingsSectionId): void => {
    setActiveSection(sectionId)
    ignoreScrollUntilRef.current = Date.now() + 450
    const container = scrollContainerRef.current
    const target = sectionRefs.current[sectionId]
    if (container && target) {
      container.scrollTo({
        top: Math.max(0, target.offsetTop - 20),
        behavior: 'smooth'
      })
    } else if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const handleContentScroll = (): void => {
    if (Date.now() < ignoreScrollUntilRef.current) return
    const container = scrollContainerRef.current
    if (!container) return

    const nearBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 16
    if (nearBottom) {
      setActiveSection('display')
      return
    }

    const scrollThreshold = container.scrollTop + 48
    let current: SettingsSectionId = 'map'
    for (const { id } of SETTINGS_SECTIONS) {
      const el = sectionRefs.current[id]
      if (el && el.offsetTop <= scrollThreshold) {
        current = id
      }
    }
    setActiveSection(current)
  }

  if (!settingsOpen || !settings) return null

  const handleAddRoot = async (readOnly: boolean): Promise<void> => {
    const picked = await window.droneMate.pickFolder()
    if (!picked) return
    setAddingRoot(true)
    try {
      const res = await window.droneMate.addRoot(picked, readOnly)
      await updateSettings({ libraryRoots: res.settings.libraryRoots })
      await rescanAll()
      showToast(`Added library folder (${res.indexedCount} bundles)`)
    } finally {
      setAddingRoot(false)
    }
  }

  const handleRemoveRoot = async (rootId: string): Promise<void> => {
    const updated = await window.droneMate.removeRoot(rootId)
    await updateSettings({ libraryRoots: updated.libraryRoots })
    await rescanAll()
  }

  const handleSaveKey = async (): Promise<void> => {
    if (!apiKeyInput.trim()) return
    await saveGoogleMapsKey(apiKeyInput)
    setApiKeyInput('')
  }

  const handleSaveArcGisKey = async (): Promise<void> => {
    if (!arcGisKeyInput.trim()) return
    await saveArcGisKey(arcGisKeyInput)
    setArcGisKeyInput('')
  }

  const handleSaveAmapCredentials = async (): Promise<void> => {
    if (!amapKeyInput.trim() && !amapSecInput.trim()) return
    await saveAmapCredentials(amapKeyInput, amapSecInput)
    setAmapKeyInput('')
    setAmapSecInput('')
  }

  const handlePickImportDest = async (): Promise<void> => {
    const picked = await window.droneMate.pickFolder()
    if (picked) {
      await updateSettings({ importDestinationRoot: picked })
    }
  }

  const getProviderStatus = (
    providerId: MapProviderId
  ): {
    badgeLabel: string
    badgeTone: 'emerald' | 'amber' | 'slate'
    sourceLabel: string | null
  } => {
    const lang = settings.language
    if (providerId === 'osm') {
      return {
        badgeLabel: t(lang, 'mapProviders.statusReady'),
        badgeTone: 'emerald',
        sourceLabel: null
      }
    }
    if (providerId === 'google') {
      const configured = settings.hasGoogleMapsKey
      const sourceLabel =
        settings.googleMapsKeySource === 'settings'
          ? t(lang, 'mapProviders.sourceEncrypted')
          : settings.googleMapsKeySource === 'env'
            ? t(lang, 'mapProviders.sourceEnv')
            : t(lang, 'mapProviders.sourceNone')
      return {
        badgeLabel: t(lang, configured ? 'mapProviders.statusConfigured' : 'mapProviders.statusKeyRequired'),
        badgeTone: configured ? 'emerald' : 'amber',
        sourceLabel
      }
    }
    if (providerId === 'arcgis') {
      const configured = settings.hasArcGisKey
      const sourceLabel =
        settings.arcGisKeySource === 'settings'
          ? t(lang, 'mapProviders.sourceEncrypted')
          : settings.arcGisKeySource === 'env'
            ? t(lang, 'mapProviders.sourceEnv')
            : t(lang, 'mapProviders.sourceNone')
      return {
        badgeLabel: t(lang, configured ? 'mapProviders.statusConfigured' : 'mapProviders.statusKeyRequired'),
        badgeTone: configured ? 'emerald' : 'amber',
        sourceLabel
      }
    }
    // amap
    const bothSet = settings.hasAmapKey && settings.hasAmapSecurityCode
    const partialSet = settings.hasAmapKey || settings.hasAmapSecurityCode
    const sourceLabel = bothSet
      ? settings.amapKeySource === 'settings' || settings.amapSecurityCodeSource === 'settings'
        ? t(lang, 'mapProviders.sourceEncrypted')
        : t(lang, 'mapProviders.sourceEnv')
      : partialSet
        ? t(lang, 'mapProviders.statusIncomplete')
        : t(lang, 'mapProviders.sourceNone')
    return {
      badgeLabel: bothSet
        ? t(lang, 'mapProviders.statusConfigured')
        : partialSet
          ? t(lang, 'mapProviders.statusIncomplete')
          : t(lang, 'mapProviders.statusKeyRequired'),
      badgeTone: bothSet ? 'emerald' : 'amber',
      sourceLabel
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-[#101826] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-4 border-b border-slate-800 bg-[#0d1420] flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-white">{t(settings.language, 'settings.title')}</h2>
          <button
            onClick={() => setSettingsOpen(false)}
            className="w-7 h-7 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Vertical Section Tabs */}
          <nav
            role="tablist"
            aria-orientation="vertical"
            aria-label="Settings Sections"
            className="w-48 shrink-0 border-r border-slate-800 bg-[#0d1420]/70 p-2.5 space-y-1 overflow-y-auto"
          >
            {SETTINGS_SECTIONS.map(({ id, labelKey, Icon }) => {
              const isActive = activeSection === id
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => scrollToSection(id)}
                  className={`w-full px-3 py-2 rounded-lg border text-left text-xs flex items-center gap-2 transition ${
                    isActive
                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300 font-semibold'
                      : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-sky-400' : 'text-slate-500'}`} />
                  <span className="truncate">{t(settings.language, labelKey)}</span>
                </button>
              )
            })}
          </nav>

          {/* Scrollable Settings Content */}
          <div
            ref={scrollContainerRef}
            onScroll={handleContentScroll}
            className="relative flex-1 min-w-0 p-5 pb-[55vh] space-y-7 overflow-y-auto custom-scroll text-xs"
          >
          {/* Section 1: Map Providers */}
          <section
            ref={(el) => {
              sectionRefs.current.map = el
            }}
            className="space-y-3"
          >
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 pb-2 border-b border-slate-800 flex items-center gap-1.5">
              <Globe2 className="w-3.5 h-3.5 text-sky-400" />
              <span>{t(settings.language, 'settings.sections.map')}</span>
            </h3>
            <div
              role="radiogroup"
              aria-label={t(settings.language, 'mapProviders.sectionTitle')}
              className="space-y-2"
            >
              {MAP_PROVIDER_LIST.map((provider) => {
                const active = settings.mapProvider === provider.id
                const status = getProviderStatus(provider.id)
                const badgeClass =
                  status.badgeTone === 'emerald'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : status.badgeTone === 'amber'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-slate-800 text-slate-400'

                return (
                  <div
                    key={provider.id}
                    className={`rounded-xl border transition overflow-hidden ${
                      active
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => void updateSettings({ mapProvider: provider.id })}
                      className="w-full p-3 text-left flex items-start gap-2.5"
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition ${
                          active ? 'border-sky-400 bg-sky-500/15' : 'border-slate-600 bg-slate-950'
                        }`}
                      >
                        {active && <span className="w-2 h-2 rounded-full bg-sky-400" />}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">
                            {t(settings.language, provider.labelKey)}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 ${badgeClass}`}>
                            {status.badgeLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-400 leading-snug">
                          {t(settings.language, provider.descriptionKey)}
                        </p>
                      </div>
                    </button>

                    {active && provider.id === 'google' && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleSaveKey()
                        }}
                        className="px-3.5 pb-3.5 pt-2.5 border-t border-sky-500/20 bg-slate-950/40 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="google-maps-api-key"
                            className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-sky-400" />
                            <span>{t(settings.language, 'mapProviders.google.keyLabel')}</span>
                          </label>
                          {status.sourceLabel && (
                            <span className="text-[10px] font-mono text-slate-400">{status.sourceLabel}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            id="google-maps-api-key"
                            type="password"
                            value={apiKeyInput}
                            onChange={(e) => setApiKeyInput(e.target.value)}
                            placeholder={t(
                              settings.language,
                              settings.hasGoogleMapsKey
                                ? 'mapProviders.google.keyConfiguredPlaceholder'
                                : 'mapProviders.google.keyPlaceholder'
                            )}
                            className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="submit"
                            disabled={!apiKeyInput.trim()}
                            className="h-8 px-3 rounded-lg bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 disabled:opacity-40 disabled:hover:bg-sky-500 shrink-0 transition"
                          >
                            {t(settings.language, 'common.save')}
                          </button>
                        </div>
                      </form>
                    )}

                    {active && provider.id === 'arcgis' && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleSaveArcGisKey()
                        }}
                        className="px-3.5 pb-3.5 pt-2.5 border-t border-sky-500/20 bg-slate-950/40 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="arcgis-api-key"
                            className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                            <span>{t(settings.language, 'mapProviders.arcgis.keyLabel')}</span>
                          </label>
                          {status.sourceLabel && (
                            <span className="text-[10px] font-mono text-slate-400">{status.sourceLabel}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            id="arcgis-api-key"
                            type="password"
                            value={arcGisKeyInput}
                            onChange={(e) => setArcGisKeyInput(e.target.value)}
                            placeholder={t(
                              settings.language,
                              settings.hasArcGisKey
                                ? 'mapProviders.arcgis.keyConfiguredPlaceholder'
                                : 'mapProviders.arcgis.keyPlaceholder'
                            )}
                            className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="submit"
                            disabled={!arcGisKeyInput.trim()}
                            className="h-8 px-3 rounded-lg bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 disabled:opacity-40 disabled:hover:bg-sky-500 shrink-0 transition"
                          >
                            {t(settings.language, 'common.save')}
                          </button>
                        </div>
                      </form>
                    )}

                    {active && provider.id === 'amap' && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleSaveAmapCredentials()
                        }}
                        className="px-3.5 pb-3.5 pt-2.5 border-t border-sky-500/20 bg-slate-950/40 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                            <KeyRound className="w-3.5 h-3.5 text-cyan-400" />
                            <span>
                              {t(settings.language, 'mapProviders.amap.keyLabel')} &amp;{' '}
                              {t(settings.language, 'mapProviders.amap.securityCodeLabel')}
                            </span>
                          </span>
                          {status.sourceLabel && (
                            <span className="text-[10px] font-mono text-slate-400">{status.sourceLabel}</span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label htmlFor="amap-api-key" className="block text-[10px] text-slate-400">
                              {t(settings.language, 'mapProviders.amap.keyLabel')}
                            </label>
                            <input
                              id="amap-api-key"
                              type="password"
                              value={amapKeyInput}
                              onChange={(e) => setAmapKeyInput(e.target.value)}
                              placeholder={t(
                                settings.language,
                                settings.hasAmapKey
                                  ? 'mapProviders.amap.keyConfiguredPlaceholder'
                                  : 'mapProviders.amap.keyPlaceholder'
                              )}
                              className="w-full h-8 px-3 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="amap-security-code" className="block text-[10px] text-slate-400">
                              {t(settings.language, 'mapProviders.amap.securityCodeLabel')}
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                id="amap-security-code"
                                type="password"
                                value={amapSecInput}
                                onChange={(e) => setAmapSecInput(e.target.value)}
                                placeholder={t(
                                  settings.language,
                                  settings.hasAmapSecurityCode
                                    ? 'mapProviders.amap.securityCodeConfiguredPlaceholder'
                                    : 'mapProviders.amap.securityCodePlaceholder'
                                )}
                                className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
                              />
                              <button
                                type="submit"
                                disabled={!amapKeyInput.trim() && !amapSecInput.trim()}
                                className="h-8 px-3 rounded-lg bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 disabled:opacity-40 disabled:hover:bg-sky-500 shrink-0 transition"
                              >
                                {t(settings.language, 'common.save')}
                              </button>
                            </div>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>
                )
              })}
            </div>
            <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>{t(settings.language, 'mapProviders.safeStorageNote')}</span>
            </p>
          </section>

          {/* Section 2: Import & Media Library */}
          <section
            ref={(el) => {
              sectionRefs.current.library = el
            }}
            className="space-y-4"
          >
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 pb-2 border-b border-slate-800 flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
              <span>{t(settings.language, 'settings.sections.library')}</span>
            </h3>

          {/* Library Roots */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">Indexed Media Folders</span>
              <button
                disabled={addingRoot}
                onClick={() => void handleAddRoot(true)}
                className="px-2.5 py-1 rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-200 flex items-center gap-1"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Add Read-Only Folder</span>
              </button>
            </div>
            <div className="space-y-1.5">
              {settings.libraryRoots.map((root) => (
                <div
                  key={root.id}
                  className="p-2.5 rounded-lg border border-slate-800 bg-slate-900/60 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 flex items-center gap-2">
                      <span>{root.label}</span>
                      {root.readOnly && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-mono">
                          Read-Only
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">{root.path}</div>
                  </div>
                  <button
                    onClick={() => void handleRemoveRoot(root.id)}
                    className="p-1.5 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-400"
                    title="Remove from index (never deletes disk files)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Default Target Media Storage Directory & Strategy */}
          <div className="space-y-2">
            <span className="font-semibold text-slate-200">
              {settings.language === 'zh'
                ? '默认目标媒体存储目录与导入策略'
                : 'Default Target Media Storage Directory & Strategy'}
            </span>
            <p className="text-[11px] text-slate-400">
              {settings.language === 'zh'
                ? '使用复制或移动导入时，默认将媒体归档到此目录；可在导入窗口中随时切换目标目录。'
                : 'Default target folder when copying or moving media on import (can be overridden per import).'}
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={settings.importDestinationRoot}
                className="flex-1 h-8 px-3 rounded-lg bg-slate-950 border border-slate-800 font-mono text-slate-300"
              />
              <button
                onClick={() => void handlePickImportDest()}
                className="h-8 px-3 rounded-lg border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-200"
              >
                {settings.language === 'zh' ? '选择目录' : 'Browse'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={settings.importPolicy}
                onChange={(e) => void updateSettings({ importPolicy: e.target.value as ImportPolicy })}
                className="h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200"
              >
                <option value="copy">
                  {settings.language === 'zh' ? '默认方式：安全复制并校验' : 'Default Mode: Copy & Verify'}
                </option>
                <option value="move">
                  {settings.language === 'zh' ? '默认方式：移动文件' : 'Default Mode: Move Files'}
                </option>
                <option value="instance">
                  {settings.language === 'zh' ? '默认方式：原地实例模式（不复制）' : 'Default Mode: Instance (In-Place)'}
                </option>
              </select>
              <select
                value={settings.organizationMode}
                onChange={(e) => void updateSettings({ organizationMode: e.target.value as OrganizationMode })}
                className="h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200"
              >
                <option value="preserve-original">Preserve Original Card Structure + Virtual Tags (Recommended)</option>
                <option value="separate">Separate per Device (Device\Organized\YYYY-MM-DD Location)</option>
                <option value="universal">Universal by Trip (Organized\YYYY-MM-DD Location)</option>
                <option value="hybrid">Trip + Device Subfolder (Organized\YYYY-MM-DD Location\Device)</option>
              </select>
            </div>
          </div>
          </section>

          {/* Section 3: Video */}
          <section
            ref={(el) => {
              sectionRefs.current.video = el
            }}
            className="space-y-3"
          >
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 pb-2 border-b border-slate-800 flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-sky-400" />
              <span>{t(settings.language, 'settings.sections.video')}</span>
            </h3>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-slate-200">Default Full-Screen Video Source</div>
                <div className="text-[11px] text-slate-400">
                  Applies to Full-Screen playback only (Thumbnails &amp; Map preview always use .LRF proxy)
                </div>
              </div>
              <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 shrink-0">
                <button
                  onClick={() => void updateSettings({ fullscreenVideoSource: 'lrf' })}
                  className={`px-3 py-1 rounded-md transition ${
                    (settings.fullscreenVideoSource || 'lrf') === 'lrf'
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  LRF Proxy
                </button>
                <button
                  onClick={() => void updateSettings({ fullscreenVideoSource: 'master' })}
                  className={`px-3 py-1 rounded-md transition ${
                    settings.fullscreenVideoSource === 'master'
                      ? 'bg-amber-400 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Master MP4
                </button>
              </div>
            </div>
          </section>

          {/* Section 4: Display */}
          <section
            ref={(el) => {
              sectionRefs.current.display = el
            }}
            className="space-y-4"
          >
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 pb-2 border-b border-slate-800 flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5 text-sky-400" />
              <span>{t(settings.language, 'settings.sections.display')}</span>
            </h3>

            {/* Virtual Tags Display */}
            <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-slate-200">
                  {settings.language === 'zh' ? '虚拟标签显示内容' : 'Virtual Tags Display'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {settings.language === 'zh'
                    ? '控制虚拟标签中是否显示拍摄日期或拍摄地点'
                    : 'Show or hide the date and place portions of Virtual Tags'}
                </div>
              </div>
              <div className="inline-flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const nextDate = !(settings.showTagDate ?? true)
                    void updateSettings({
                      showTagDate: nextDate,
                      showTagPlace: nextDate ? (settings.showTagPlace ?? true) : true
                    })
                  }}
                  className={`px-3 py-1 rounded-lg border transition ${
                    (settings.showTagDate ?? true)
                      ? 'bg-sky-500/20 border-sky-500 text-sky-200 font-semibold'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  {settings.language === 'zh' ? '日期' : 'Date'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextPlace = !(settings.showTagPlace ?? true)
                    void updateSettings({
                      showTagPlace: nextPlace,
                      showTagDate: nextPlace ? (settings.showTagDate ?? true) : true
                    })
                  }}
                  className={`px-3 py-1 rounded-lg border transition ${
                    (settings.showTagPlace ?? true)
                      ? 'bg-emerald-500/20 border-emerald-500 text-emerald-200 font-semibold'
                      : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  {settings.language === 'zh' ? '地点' : 'Place'}
                </button>
              </div>
            </div>

            {/* Group Virtual Tags By: None | Year | Month */}
            <div className="flex items-center justify-between gap-3 pt-2">
              <div>
                <div className="font-semibold text-slate-200">
                  {settings.language === 'zh' ? '虚拟标签分组方式' : 'Group Virtual Tags By'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {settings.language === 'zh'
                    ? '在浏览与导入视图中按年份、月份或不分组展示虚拟标签'
                    : 'Group virtual tags by year, month, or flat list in Browse & Import'}
                </div>
              </div>
              <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 shrink-0">
                {(
                  [
                    ['none', settings.language === 'zh' ? '不分组' : 'None'],
                    ['year', settings.language === 'zh' ? '按年' : 'Year'],
                    ['month', settings.language === 'zh' ? '按月' : 'Month']
                  ] as Array<[VirtualTagGroupBy, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => void updateSettings({ virtualTagGroupBy: val })}
                    className={`px-2.5 py-1 rounded-md transition ${
                      (settings.virtualTagGroupBy || 'none') === val
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Date Format: ISO | Short | Long */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <div>
                <div className="font-semibold text-slate-200">
                  {settings.language === 'zh' ? '日期显示格式' : 'Date Format'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {settings.language === 'zh'
                    ? 'ISO (2026-01-20)、简短 (2026/1/20, 1/20) 或本地化长格式'
                    : 'ISO (2026-01-20), Short (2026/1/20, 1/20), or Long (Jan 20, 2026)'}
                </div>
              </div>
              <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 shrink-0">
                {(
                  [
                    ['iso', 'ISO'],
                    ['short', settings.language === 'zh' ? '简短' : 'Short'],
                    ['long', settings.language === 'zh' ? '长格式' : 'Long']
                  ] as Array<[DateFormatStyle, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => void updateSettings({ dateFormat: val })}
                    className={`px-2.5 py-1 rounded-md transition ${
                      (settings.dateFormat || 'iso') === val
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Preview */}
            {(() => {
              const sampleRaw = settings.language === 'zh' ? '2026-01-20 天山天池' : '2026-01-20 Mountain Musk'
              const groupBy = settings.virtualTagGroupBy || 'none'
              const fmt = settings.dateFormat || 'iso'
              const tagText = formatVirtualTagDisplay(
                sampleRaw,
                settings.showTagDate ?? true,
                settings.showTagPlace ?? true,
                fmt,
                groupBy,
                settings.language
              )
              const groupLabel =
                groupBy === 'none'
                  ? null
                  : getVirtualTagGroupMeta(sampleRaw, groupBy, fmt, settings.language).label
              return (
                <div className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 font-mono flex items-center gap-2">
                  <span className="text-slate-500">{settings.language === 'zh' ? '预览:' : 'Preview:'}</span>
                  {groupLabel && (
                    <>
                      <span className="text-amber-300">{groupLabel}</span>
                      <span className="text-slate-600">›</span>
                    </>
                  )}
                  <span className="text-sky-300">{tagText}</span>
                </div>
              )
            })()}
          </div>

          {/* Language */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-800">
            <span className="font-semibold text-slate-200">Interface Language</span>
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
              <button
                onClick={() => void updateSettings({ language: 'en' })}
                className={`px-3 py-1 rounded-md ${settings.language === 'en' ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400'}`}
              >
                English
              </button>
              <button
                onClick={() => void updateSettings({ language: 'zh' })}
                className={`px-3 py-1 rounded-md ${settings.language === 'zh' ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400'}`}
              >
                简体中文
              </button>
            </div>
          </div>
          </section>
          </div>
        </div>
      </div>
    </div>
  )
}
