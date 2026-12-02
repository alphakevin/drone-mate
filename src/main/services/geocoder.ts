import type { CatalogService } from './catalog'
import type { SettingsService } from './settings'

/**
 * Haversine distance in kilometers between two WGS-84 coordinates.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function sanitizeFolderName(raw: string): string {
  return raw
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

export interface PlaceSuggestion {
  name: string
  subtitle?: string
  kind?: 'scenic' | 'poi' | 'area'
}

function isInChinaMainland(lat: number, lng: number): boolean {
  return lat >= 18 && lat <= 54 && lng >= 73 && lng <= 136
}

export class GeocoderService {
  constructor(
    private catalog: CatalogService,
    private settings: SettingsService
  ) {}

  public async reverseGeocode(lat: number, lng: number, lang: 'en' | 'zh' = 'zh'): Promise<string> {
    // Prefer Chinese place names inside mainland China to match user's existing library style
    const effectiveLang: 'en' | 'zh' = lang === 'zh' || isInChinaMainland(lat, lng) ? 'zh' : 'en'
    const gridKey = `${effectiveLang}:${lat.toFixed(2)},${lng.toFixed(2)}`
    const cached = this.catalog.getCachedGeocode(gridKey)
    if (cached) return cached

    const apiKey = this.settings.getGoogleMapsApiKey()
    let resolved = ''

    // 1. Try Google Maps Geocoding API from main process if API key is configured
    if (apiKey) {
      try {
        const gLang = effectiveLang === 'zh' ? 'zh-CN' : 'en'
        const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=${gLang}&key=${encodeURIComponent(apiKey)}`
        const res = await fetch(url, { signal: AbortSignal.timeout(6000) })
        if (res.ok) {
          const data = (await res.json()) as {
            status: string
            results?: Array<{
              formatted_address?: string
              address_components?: Array<{ long_name: string; types: string[] }>
            }>
          }
          if (data.status === 'OK' && data.results && data.results.length > 0) {
            // Search across top results for the most specific landmark/scene + county/city
            const allComps = data.results.slice(0, 3).flatMap((r) => r.address_components || [])
            const findType = (...types: string[]): string | undefined =>
              allComps.find((c) => types.some((t) => c.types.includes(t)))?.long_name

            const poi = findType('point_of_interest', 'natural_feature', 'park', 'tourist_attraction')
            const town = findType('sublocality_level_2', 'sublocality_level_1', 'sublocality', 'neighborhood')
            const district = findType('administrative_area_level_3', 'locality')
            const city = findType('administrative_area_level_2')

            const parts = [city, district, town, poi].filter(Boolean) as string[]
            const deduped = parts.filter((v, idx, arr) => arr.indexOf(v) === idx)
            if (deduped.length > 0) {
              // Keep the 2 most informative levels (e.g. "大理市-银桥镇" or "吉县-黄河壶口瀑布")
              resolved = sanitizeFolderName(deduped.slice(-2).join('-'))
            } else if (data.results[0].formatted_address) {
              resolved = sanitizeFolderName(data.results[0].formatted_address)
            }
          }
        }
      } catch {
        // Fall through to Nominatim
      }
    }

    // 2. Free OpenStreetMap Nominatim fallback if Google Geocoding is unavailable/unconfigured
    if (!resolved) {
      try {
        const nLang = effectiveLang === 'zh' ? 'zh-CN,zh,en' : 'en'
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=13`
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'DroneMate/0.1 (Desktop Aerial Organizer)',
            'Accept-Language': nLang
          },
          signal: AbortSignal.timeout(6000)
        })
        if (res.ok) {
          const data = (await res.json()) as {
            name?: string
            address?: {
              tourism?: string
              natural?: string
              village?: string
              town?: string
              suburb?: string
              county?: string
              city?: string
            }
          }
          const a = data.address || {}
          const parts = [a.city || a.county, a.town || a.suburb || a.village, data.name || a.tourism || a.natural].filter(
            Boolean
          ) as string[]
          const deduped = parts.filter((v, idx, arr) => arr.indexOf(v) === idx)
          if (deduped.length > 0) {
            resolved = sanitizeFolderName(deduped.slice(-2).join('-'))
          }
        }
      } catch {
        // Offline fallback
      }
    }

    if (!resolved) {
      return ''
    }

    this.catalog.setCachedGeocode(gridKey, resolved)
    return resolved
  }

  /**
   * Returns a curated list of nearby scenic areas, landmarks, parks, towns, and districts
   * from Google Geocoding + OpenStreetMap Overpass/Nominatim for the Edit Virtual Tag dialog.
   */
  public async suggestNearbyPlaces(
    lat: number,
    lng: number,
    lang: 'en' | 'zh' = 'zh'
  ): Promise<PlaceSuggestion[]> {
    const effectiveLang: 'en' | 'zh' = lang === 'zh' || isInChinaMainland(lat, lng) ? 'zh' : 'en'
    const suggestions: PlaceSuggestion[] = []
    const seen = new Set<string>()

    const add = (rawName: string | undefined, subtitle: string | undefined, kind: PlaceSuggestion['kind']): void => {
      if (!rawName) return
      const name = sanitizeFolderName(rawName)
      if (!name || name.length < 2) return
      const key = name.toLowerCase()
      if (seen.has(key)) return
      seen.add(key)
      suggestions.push({ name, subtitle, kind })
    }

    const apiKey = this.settings.getGoogleMapsApiKey()

    // Run Google Geocoding + Google Places Nearby (if enabled) + OSM Overpass scenic spots in parallel
    const tasks: Array<Promise<void>> = []

    // 1. Google Geocoding API (all distinct POI / park / town / district levels)
    if (apiKey) {
      tasks.push(
        (async () => {
          try {
            const gLang = effectiveLang === 'zh' ? 'zh-CN' : 'en'
            const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=${gLang}&key=${encodeURIComponent(apiKey)}`
            const res = await fetch(url, { signal: AbortSignal.timeout(6000) })
            if (!res.ok) return
            const data = (await res.json()) as {
              status: string
              results?: Array<{
                formatted_address?: string
                types?: string[]
                address_components?: Array<{ long_name: string; types: string[] }>
              }>
            }
            if (data.status !== 'OK' || !data.results) return

            for (const r of data.results.slice(0, 6)) {
              const comps = r.address_components || []
              for (const c of comps) {
                if (c.types.some((t) => ['point_of_interest', 'natural_feature', 'park', 'tourist_attraction'].includes(t))) {
                  add(c.long_name, effectiveLang === 'zh' ? '景点 / 地标' : 'Landmark', 'scenic')
                } else if (c.types.some((t) => ['sublocality_level_2', 'sublocality_level_1', 'sublocality', 'neighborhood'].includes(t))) {
                  add(c.long_name, effectiveLang === 'zh' ? '乡镇 / 片区' : 'Town / Area', 'area')
                } else if (c.types.some((t) => ['administrative_area_level_3', 'locality'].includes(t))) {
                  add(c.long_name, effectiveLang === 'zh' ? '区 / 县 / 市' : 'District / City', 'area')
                } else if (c.types.includes('administrative_area_level_2')) {
                  add(c.long_name, effectiveLang === 'zh' ? '地级市' : 'City', 'area')
                }
              }
            }
          } catch {
            // ignore
          }
        })()
      )

      // 2. Google Places Legacy Nearby Search for scenic attractions (if Places API is enabled on key)
      tasks.push(
        (async () => {
          try {
            const gLang = effectiveLang === 'zh' ? 'zh-CN' : 'en'
            const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lng}&radius=3500&type=tourist_attraction&language=${gLang}&key=${encodeURIComponent(apiKey)}`
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
            if (!res.ok) return
            const data = (await res.json()) as {
              status: string
              results?: Array<{ name?: string; vicinity?: string }>
            }
            if (data.status === 'OK' && data.results) {
              for (const p of data.results.slice(0, 6)) {
                add(p.name, p.vicinity || (effectiveLang === 'zh' ? '附近景区' : 'Nearby attraction'), 'scenic')
              }
            }
          } catch {
            // ignore if Places API isn't enabled
          }
        })()
      )
    }

    // 3. OpenStreetMap Overpass API for nearby scenic spots, peaks, lakes, attractions, historic sites (free, no extra key needed!)
    tasks.push(
      (async () => {
        try {
          const query = `[out:json][timeout:5];(node(around:3500,${lat},${lng})["tourism"~"attraction|viewpoint|museum|artwork"]["name"];way(around:3500,${lat},${lng})["tourism"~"attraction|viewpoint|theme_park"]["name"];node(around:3500,${lat},${lng})["natural"~"peak|waterfall|spring|volcano|bay|beach|glacier"]["name"];way(around:3500,${lat},${lng})["natural"~"water|peak|beach"]["name"];node(around:3500,${lat},${lng})["historic"]["name"];);out center 10;`
          const res = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'DroneMate/0.1 (Desktop Aerial Organizer)'
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: AbortSignal.timeout(5500)
          })
          if (!res.ok) return
          const data = (await res.json()) as {
            elements?: Array<{
              tags?: Record<string, string>
            }>
          }
          if (!data.elements) return
          for (const el of data.elements) {
            const tags = el.tags || {}
            const name =
              effectiveLang === 'zh'
                ? tags['name:zh'] || tags['name:zh-Hans'] || tags.name
                : tags['name:en'] || tags.name
            const cat = tags.tourism || tags.natural || tags.historic
            add(name, cat ? `${cat}` : effectiveLang === 'zh' ? '附近景观点' : 'Scenic spot', 'scenic')
          }
        } catch {
          // ignore timeout
        }
      })()
    )

    // 4. Nominatim reverse fallback
    tasks.push(
      (async () => {
        try {
          const nLang = effectiveLang === 'zh' ? 'zh-CN,zh,en' : 'en'
          const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=14`
          const res = await fetch(url, {
            headers: {
              'User-Agent': 'DroneMate/0.1 (Desktop Aerial Organizer)',
              'Accept-Language': nLang
            },
            signal: AbortSignal.timeout(5000)
          })
          if (!res.ok) return
          const data = (await res.json()) as {
            name?: string
            address?: Record<string, string | undefined>
          }
          if (data.name) add(data.name, effectiveLang === 'zh' ? '地点' : 'Place', 'poi')
          const a = data.address || {}
          add(a.tourism || a.natural || a.leisure, effectiveLang === 'zh' ? '景区' : 'Scenic', 'scenic')
          add(a.town || a.village || a.suburb, effectiveLang === 'zh' ? '乡镇' : 'Town', 'area')
          add(a.county || a.city, effectiveLang === 'zh' ? '市 / 县' : 'City / County', 'area')
        } catch {
          // ignore
        }
      })()
    )

    await Promise.allSettled(tasks)

    // Sort scenic spots & landmarks first, then towns/cities
    const order = { scenic: 0, poi: 1, area: 2 }
    return suggestions
      .sort((a, b) => (order[a.kind || 'area'] ?? 2) - (order[b.kind || 'area'] ?? 2))
      .slice(0, 12)
  }
}
