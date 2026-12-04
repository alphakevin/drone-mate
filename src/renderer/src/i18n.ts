import {
  revealInOsLabel as sharedRevealInOsLabel,
  t,
  type TranslationKey
} from '@shared/i18n'
import type { Language } from '@shared/types'

export { t, type TranslationKey }

export function revealInOsLabel(lang: Language): string {
  const plat = typeof window !== 'undefined' ? window.droneMate?.platform || 'win32' : 'win32'
  return sharedRevealInOsLabel(lang, plat)
}
