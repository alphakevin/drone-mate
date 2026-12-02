/// <reference types="vite/client" />
import type { DroneMateApi } from '../../preload/index'

declare global {
  interface Window {
    droneMate: DroneMateApi
  }
}

export {}
