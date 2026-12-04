import { revealInOsLabel, t, type TranslationKey } from '../i18n'
import type { Language } from '@shared/types'

export type ShortcutScope = 'global' | 'browse' | 'map' | 'fullscreen' | 'modals'

export interface ShortcutDefinition {
  id: string
  scope: ShortcutScope
  mac: string
  win: string
  labelKey: TranslationKey
  noteKey?: TranslationKey
}

export const SHORTCUT_DEFINITIONS = [
  // Global & Navigation
  { id: 'view-browse', scope: 'global', mac: '⌘1', win: 'Ctrl+1', labelKey: 'shortcuts.items.view-browse' },
  { id: 'view-map', scope: 'global', mac: '⌘2', win: 'Ctrl+2', labelKey: 'shortcuts.items.view-map' },
  { id: 'focus-search', scope: 'global', mac: '⌘F / /', win: 'Ctrl+F / /', labelKey: 'shortcuts.items.focus-search' },
  { id: 'open-import', scope: 'global', mac: '⌘I', win: 'Ctrl+I', labelKey: 'shortcuts.items.open-import' },
  { id: 'open-settings', scope: 'global', mac: '⌘,', win: 'Ctrl+,', labelKey: 'shortcuts.items.open-settings' },
  { id: 'rescan-all', scope: 'global', mac: '⇧⌘R', win: 'Ctrl+Shift+R / F5', labelKey: 'shortcuts.items.rescan-all' },
  { id: 'toggle-language', scope: 'global', mac: '⌥⌘L', win: 'Ctrl+Alt+L', labelKey: 'shortcuts.items.toggle-language' },
  { id: 'open-shortcuts', scope: 'global', mac: '? / ⌘/', win: '? / Ctrl+/', labelKey: 'shortcuts.items.open-shortcuts' },

  // Browse View
  { id: 'browse-nav', scope: 'browse', mac: '↑ ↓ ← →', win: '↑ ↓ ← →', labelKey: 'shortcuts.items.browse-nav' },
  { id: 'browse-home-end', scope: 'browse', mac: 'Home / End', win: 'Home / End', labelKey: 'shortcuts.items.browse-home-end' },
  { id: 'browse-open', scope: 'browse', mac: 'Space / ↵', win: 'Space / Enter', labelKey: 'shortcuts.items.browse-open' },
  { id: 'browse-grid', scope: 'browse', mac: 'G', win: 'G', labelKey: 'shortcuts.items.browse-grid' },
  { id: 'browse-list', scope: 'browse', mac: 'L', win: 'L', labelKey: 'shortcuts.items.browse-list' },
  { id: 'browse-bundle-mode', scope: 'browse', mac: 'B', win: 'B', labelKey: 'shortcuts.items.browse-bundle-mode' },
  { id: 'browse-star', scope: 'browse', mac: 'P', win: 'P', labelKey: 'shortcuts.items.browse-star' },
  { id: 'browse-map', scope: 'browse', mac: 'M', win: 'M', labelKey: 'shortcuts.items.browse-map' },
  { id: 'browse-edit-tag', scope: 'browse', mac: 'T', win: 'T / F2', labelKey: 'shortcuts.items.browse-edit-tag' },
  { id: 'reveal-in-os', scope: 'browse', mac: '⌥⌘R', win: 'Shift+Alt+R', labelKey: 'shortcuts.items.reveal-in-os' },
  { id: 'copy-path', scope: 'browse', mac: '⌥⌘C', win: 'Ctrl+Shift+C', labelKey: 'shortcuts.items.copy-path' },
  { id: 'browse-filter-type', scope: 'browse', mac: '1 / 2 / 3', win: '1 / 2 / 3', labelKey: 'shortcuts.items.browse-filter-type' },
  { id: 'browse-filter-orient', scope: 'browse', mac: 'O', win: 'O', labelKey: 'shortcuts.items.browse-filter-orient' },
  { id: 'browse-reset-filters', scope: 'browse', mac: '⇧X', win: 'Shift+X', labelKey: 'shortcuts.items.browse-reset-filters' },

  // Map View & Embedded HUD Player
  { id: 'map-scope', scope: 'map', mac: 'R', win: 'R', labelKey: 'shortcuts.items.map-scope' },
  { id: 'map-dimension', scope: 'map', mac: '3', win: '3', labelKey: 'shortcuts.items.map-dimension' },
  { id: 'map-camera', scope: 'map', mac: 'C', win: 'C', labelKey: 'shortcuts.items.map-camera' },
  { id: 'map-layer', scope: 'map', mac: 'Y', win: 'Y', labelKey: 'shortcuts.items.map-layer' },
  { id: 'map-route-color', scope: 'map', mac: 'A', win: 'A', labelKey: 'shortcuts.items.map-route-color' },
  { id: 'map-play-pause', scope: 'map', mac: 'Space / K', win: 'Space / K', labelKey: 'shortcuts.items.map-play-pause' },
  { id: 'map-seek', scope: 'map', mac: 'J / L', win: 'J / L', labelKey: 'shortcuts.items.map-seek' },
  { id: 'map-prev-next', scope: 'map', mac: '[ / ]', win: '[ / ]', labelKey: 'shortcuts.items.map-prev-next' },
  { id: 'map-fullscreen', scope: 'map', mac: 'F / ↵', win: 'F / Enter', labelKey: 'shortcuts.items.map-fullscreen' },
  { id: 'map-star', scope: 'map', mac: 'P', win: 'P', labelKey: 'shortcuts.items.map-star' },
  { id: 'map-edit-tag', scope: 'map', mac: 'T', win: 'T / F2', labelKey: 'shortcuts.items.map-edit-tag' },
  { id: 'map-export-gpx', scope: 'map', mac: '⇧⌘E', win: 'Ctrl+Shift+E', labelKey: 'shortcuts.items.map-export-gpx' },

  // Fullscreen Player
  { id: 'fs-close', scope: 'fullscreen', mac: 'Esc / F', win: 'Esc / F', labelKey: 'shortcuts.items.fs-close' },
  { id: 'fs-play-pause', scope: 'fullscreen', mac: 'Space / K', win: 'Space / K', labelKey: 'shortcuts.items.fs-play-pause' },
  { id: 'fs-seek', scope: 'fullscreen', mac: '← / → / J / L', win: '← / → / J / L', labelKey: 'shortcuts.items.fs-seek' },
  {
    id: 'fs-prev-next',
    scope: 'fullscreen',
    mac: '⇧← / ⇧→',
    win: 'Shift+← / Shift+→',
    labelKey: 'shortcuts.items.fs-prev-next',
    noteKey: 'shortcuts.notes.fs-prev-next'
  },
  { id: 'fs-frame-step', scope: 'fullscreen', mac: ', / .', win: ', / .', labelKey: 'shortcuts.items.fs-frame-step' },
  { id: 'fs-percent-seek', scope: 'fullscreen', mac: '0–9', win: '0–9', labelKey: 'shortcuts.items.fs-percent-seek' },
  { id: 'fs-speed', scope: 'fullscreen', mac: '[ / ] / \\', win: '[ / ] / \\', labelKey: 'shortcuts.items.fs-speed' },
  { id: 'fs-mute', scope: 'fullscreen', mac: 'M', win: 'M', labelKey: 'shortcuts.items.fs-mute' },
  { id: 'fs-volume', scope: 'fullscreen', mac: '↑ / ↓', win: '↑ / ↓', labelKey: 'shortcuts.items.fs-volume' },
  { id: 'fs-source', scope: 'fullscreen', mac: 'Q', win: 'Q', labelKey: 'shortcuts.items.fs-source' },
  { id: 'fs-zoom', scope: 'fullscreen', mac: '+ / - / 0', win: '+ / - / 0', labelKey: 'shortcuts.items.fs-zoom' },
  { id: 'fs-hud', scope: 'fullscreen', mac: 'H', win: 'H', labelKey: 'shortcuts.items.fs-hud' },
  { id: 'fs-star', scope: 'fullscreen', mac: 'P', win: 'P', labelKey: 'shortcuts.items.fs-star' },
  { id: 'fs-locate-map', scope: 'fullscreen', mac: 'G', win: 'G', labelKey: 'shortcuts.items.fs-locate-map' },

  // Modals
  { id: 'modal-close', scope: 'modals', mac: 'Esc', win: 'Esc', labelKey: 'shortcuts.items.modal-close' },
  { id: 'modal-submit', scope: 'modals', mac: '⌘↵', win: 'Ctrl+Enter', labelKey: 'shortcuts.items.modal-submit' }
] as const satisfies readonly ShortcutDefinition[]

export type ShortcutId = (typeof SHORTCUT_DEFINITIONS)[number]['id']

const SHORTCUT_MAP = new Map<string, ShortcutDefinition>(
  SHORTCUT_DEFINITIONS.map((def) => [def.id, def])
)

const SCOPE_TITLE_KEYS: Record<ShortcutScope, TranslationKey> = {
  global: 'shortcuts.scopes.global',
  browse: 'shortcuts.scopes.browse',
  map: 'shortcuts.scopes.map',
  fullscreen: 'shortcuts.scopes.fullscreen',
  modals: 'shortcuts.scopes.modals'
}

export function isMacPlatform(): boolean {
  if (typeof window !== 'undefined' && window.droneMate?.platform) {
    return window.droneMate.platform === 'darwin'
  }
  if (typeof navigator !== 'undefined') {
    return /mac/i.test(navigator.platform || navigator.userAgent)
  }
  return false
}

export function formatKeyCombo(raw: string, lang: Language = 'en'): string {
  const spaceLabel = t(lang, 'common.keySpace')
  return raw.replace(/\bSpace\b/g, spaceLabel)
}

export function getShortcutName(id: ShortcutId, lang: Language): string {
  if (id === 'reveal-in-os') {
    return revealInOsLabel(lang)
  }
  const def = SHORTCUT_MAP.get(id)
  if (!def) return ''
  return t(lang, def.labelKey)
}

export function getShortcutNote(id: ShortcutId, lang: Language): string | undefined {
  const def = SHORTCUT_MAP.get(id)
  return def?.noteKey ? t(lang, def.noteKey) : undefined
}

export function getShortcutLabel(id: ShortcutId, lang: Language = 'en'): string {
  const def = SHORTCUT_MAP.get(id)
  if (!def) return ''
  return formatKeyCombo(isMacPlatform() ? def.mac : def.win, lang)
}

export function withShortcutHint(label: string, id: ShortcutId, lang: Language = 'en'): string {
  const key = getShortcutLabel(id, lang)
  return key ? `${label} (${key})` : label
}

export function getShortcutsByScope(scope: ShortcutScope): ShortcutDefinition[] {
  return SHORTCUT_DEFINITIONS.filter((d) => d.scope === scope)
}

export function getScopeTitle(scope: ShortcutScope, lang: Language): string {
  return t(lang, SCOPE_TITLE_KEYS[scope])
}

/**
 * Returns true when the event target is a text-entry control where single-key shortcuts
 * should be suppressed. Range sliders, checkboxes, and buttons do NOT block playback/view shortcuts.
 */
export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase()
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type)
  }
  return Boolean(target.closest('[contenteditable="true"]'))
}

/**
 * Returns true if the active DOM focus is inside a map canvas container so arrow keys
 * continue to pan the map when intentionally focused.
 */
export function isMapCanvasFocused(): boolean {
  const el = document.activeElement
  if (!(el instanceof HTMLElement)) return false
  return Boolean(el.closest('.maplibregl-canvas, .maplibregl-map, .gm-style, [data-map-canvas="true"]'))
}

/** Primary OS modifier: Cmd on macOS, Ctrl on Windows/Linux (mutually exclusive). */
export function hasPrimaryModifier(e: KeyboardEvent): boolean {
  return isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

/** True if any modifier other than Shift is held. */
export function hasNonShiftModifier(e: KeyboardEvent): boolean {
  return e.metaKey || e.ctrlKey || e.altKey
}

/** Reveal in Finder (⌥⌘R on macOS) / Reveal in Explorer (Shift+Alt+R on Windows). */
export function isRevealShortcut(e: KeyboardEvent): boolean {
  if (e.code !== 'KeyR') return false
  if (isMacPlatform()) {
    return e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey
  }
  return e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey
}

/** Copy File Path (⌥⌘C on macOS) / (Ctrl+Shift+C on Windows). */
export function isCopyPathShortcut(e: KeyboardEvent): boolean {
  if (e.code !== 'KeyC') return false
  if (isMacPlatform()) {
    return e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey
  }
  return e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey
}

/** Switch Language (⌥⌘L on macOS) / (Ctrl+Alt+L on Windows). */
export function isToggleLanguageShortcut(e: KeyboardEvent): boolean {
  if (e.code !== 'KeyL') return false
  if (isMacPlatform()) {
    return e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey
  }
  return e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey
}

/** Rescan All (⇧⌘R on macOS) / (Ctrl+Shift+R or F5 on Windows). */
export function isRescanShortcut(e: KeyboardEvent): boolean {
  if (!isMacPlatform() && e.key === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    return true
  }
  return e.code === 'KeyR' && hasPrimaryModifier(e) && e.shiftKey && !e.altKey
}

/** Export GPX (⇧⌘E on macOS) / (Ctrl+Shift+E on Windows). */
export function isExportGpxShortcut(e: KeyboardEvent): boolean {
  return e.code === 'KeyE' && hasPrimaryModifier(e) && e.shiftKey && !e.altKey
}

/** Edit Tag (T on both, plus F2 on Windows). */
export function isEditTagShortcut(e: KeyboardEvent): boolean {
  if (!isMacPlatform() && e.key === 'F2' && !hasNonShiftModifier(e) && !e.shiftKey) {
    return true
  }
  return !hasNonShiftModifier(e) && !e.shiftKey && e.key.toLowerCase() === 't'
}

/** Modal Submit (⌘↵ on macOS) / (Ctrl+Enter on Windows). */
export function isModalSubmitShortcut(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && hasPrimaryModifier(e) && !e.altKey && !e.shiftKey
}
