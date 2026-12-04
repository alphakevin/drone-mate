/// <reference types="vite/client" />
/// <reference types="google.maps" />
import type { DroneMateApi } from '../../preload/index'

declare global {
  interface Window {
    droneMate: DroneMateApi
  }
}

export {}
