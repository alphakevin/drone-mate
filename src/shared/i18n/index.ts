import en from './locales/en.json'
import zh from './locales/zh.json'
import type { Language } from '../types'

type LocaleSchema = typeof en

type DotPaths<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends Record<string, unknown>
    ? DotPaths<T[K], Prefix extends '' ? K : `${Prefix}.${K}`>
    : Prefix extends ''
      ? K
      : `${Prefix}.${K}`
}[keyof T & string]

export type TranslationKey = DotPaths<LocaleSchema>

// Compile-time guarantee that every locale JSON contains the exact same keys as en.json
const locales: Record<Language, LocaleSchema> = {
  en,
  zh
}

function resolvePath(obj: unknown, key: string): string | undefined {
  let current: unknown = obj
  for (const part of key.split('.')) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part]
    } else {
      return undefined
    }
  }
  return typeof current === 'string' ? current : undefined
}

export function t(
  lang: Language,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const raw = resolvePath(locales[lang], key) ?? resolvePath(locales.en, key) ?? key
  if (!vars) return raw
  return raw.replace(/\{(\w+)\}/g, (_match, name: string) =>
    vars[name] !== undefined ? String(vars[name]) : `{${name}}`
  )
}

export function revealInOsLabel(lang: Language, platform: string): string {
  if (platform === 'darwin') return t(lang, 'common.revealFinder')
  if (platform === 'win32') return t(lang, 'common.revealExplorer')
  return t(lang, 'common.revealFileManager')
}
