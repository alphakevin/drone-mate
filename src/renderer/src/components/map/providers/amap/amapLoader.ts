export interface AMapLngLat {
  getLng: () => number
  getLat: () => number
}

export interface AMapPixel {
  getX: () => number
  getY: () => number
}

export interface AMapBounds {
  extend: (point: [number, number] | AMapLngLat) => AMapBounds
  getNorthEast: () => AMapLngLat
  getSouthWest: () => AMapLngLat
  getCenter: () => AMapLngLat
}

export interface AMapOverlay {
  setMap: (map: AMapMapInstance | null) => void
  on: (event: string, handler: (ev: AMapEvent) => void) => void
  off?: (event: string, handler: (ev: AMapEvent) => void) => void
}

export interface AMapEvent {
  lnglat?: AMapLngLat
}

export interface AMapMarker extends AMapOverlay {
  setPosition: (pos: [number, number]) => void
  setAngle: (angle: number) => void
  setContent: (content: string | HTMLElement) => void
  setTitle?: (title: string) => void
  setzIndex?: (z: number) => void
}

export interface AMapPolyline extends AMapOverlay {
  setPath: (path: Array<[number, number]>) => void
}

export interface AMapPolygon extends AMapOverlay {
  setPath: (path: Array<[number, number]>) => void
}

export interface AMapLayer {
  show: () => void
  hide: () => void
  setMap?: (map: AMapMapInstance | null) => void
}

export interface AMapControl {
  show?: () => void
  hide?: () => void
}

export interface AMapMapInstance {
  destroy: () => void
  resize: () => void
  getZoom: () => number
  getCenter: () => AMapLngLat
  getPitch: () => number
  getRotation: () => number
  setZoom: (zoom: number, immediately?: boolean) => void
  setCenter: (center: [number, number], immediately?: boolean) => void
  setZoomAndCenter: (zoom: number, center: [number, number], immediately?: boolean) => void
  setPitch: (pitch: number, immediately?: boolean) => void
  setRotation: (rotation: number, immediately?: boolean) => void
  setBounds: (
    bounds: AMapBounds,
    immediately?: boolean,
    avoid?: [number, number, number, number]
  ) => void
  setLayers: (layers: AMapLayer[]) => void
  add: (overlays: AMapOverlay | AMapOverlay[] | AMapLayer | AMapLayer[]) => void
  remove: (overlays: AMapOverlay | AMapOverlay[] | AMapLayer | AMapLayer[]) => void
  addControl: (control: AMapControl) => void
  lngLatToContainer: (lnglat: [number, number] | AMapLngLat) => AMapPixel
  on: (event: string, handler: (ev: AMapEvent) => void) => void
  off: (event: string, handler: (ev: AMapEvent) => void) => void
}

export interface AMapNamespace {
  Map: new (container: HTMLElement | string, opts: Record<string, unknown>) => AMapMapInstance
  Marker: new (opts: Record<string, unknown>) => AMapMarker
  Polyline: new (opts: Record<string, unknown>) => AMapPolyline
  Polygon: new (opts: Record<string, unknown>) => AMapPolygon
  Bounds: new (sw: [number, number], ne: [number, number]) => AMapBounds
  createDefaultLayer: () => AMapLayer
  TileLayer: {
    Satellite: new () => AMapLayer
    RoadNet: new () => AMapLayer
  }
  ControlBar?: new (opts?: Record<string, unknown>) => AMapControl
  Scale?: new (opts?: Record<string, unknown>) => AMapControl
}

interface AMapWindow extends Window {
  AMap?: AMapNamespace
  _AMapSecurityConfig?: {
    securityJsCode?: string
    serviceHost?: string
  }
  [key: string]: unknown
}

const SCRIPT_ID = 'drone-mate-amap-jsapi-script'
let loadedCredSignature = ''
let inflightPromise: Promise<AMapNamespace> | null = null

/**
 * Loads the official AMap JS API v2 script with `window._AMapSecurityConfig`
 * configured beforehand. Safely reloads if the user updates credentials in Settings.
 */
export function loadAmapJsApi(key: string, securityJsCode: string): Promise<AMapNamespace> {
  const cleanKey = key.trim()
  const cleanSec = securityJsCode.trim()
  const sig = `${cleanKey}::${cleanSec}`
  const win = window as unknown as AMapWindow

  if (!cleanKey || !cleanSec) {
    return Promise.reject(new Error('AMap API Key and Security JS Code are required.'))
  }

  if (win.AMap && loadedCredSignature === sig) {
    return Promise.resolve(win.AMap)
  }

  if (inflightPromise && loadedCredSignature === sig) {
    return inflightPromise
  }

  // Clean up any previous script if credentials changed
  const existing = document.getElementById(SCRIPT_ID)
  if (existing) {
    existing.remove()
  }
  if (loadedCredSignature && loadedCredSignature !== sig) {
    delete win.AMap
  }

  loadedCredSignature = sig
  win._AMapSecurityConfig = {
    securityJsCode: cleanSec
  }

  const cbName = `__dmAmapInit_${Date.now()}`

  inflightPromise = new Promise<AMapNamespace>((resolve, reject) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      delete win[cbName]
      inflightPromise = null
      reject(new Error('Timed out while loading AMap JS API v2.'))
    }, 12000)

    win[cbName] = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      delete win[cbName]
      if (win.AMap) {
        resolve(win.AMap)
      } else {
        inflightPromise = null
        reject(new Error('AMap global namespace unavailable after script load.'))
      }
    }

    const script = document.createElement('script')
    script.id = SCRIPT_ID
    script.type = 'text/javascript'
    script.async = true
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(cleanKey)}&plugin=AMap.ControlBar,AMap.Scale&callback=${cbName}`
    script.onerror = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      delete win[cbName]
      inflightPromise = null
      reject(new Error('Failed to load AMap JS API v2 script.'))
    }
    document.head.appendChild(script)
  })

  return inflightPromise
}
