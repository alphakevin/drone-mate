# Drone Mate

A Windows desktop app (Electron + React + TypeScript) for organizing, browsing, playing, and mapping aerial drone video and photo libraries (built and tested with DJI Mavic 4 Pro `.MP4` + `.LRF` + `.SRT` + `djmd` protobuf telemetry, `.JPG`, `.DNG`, `PANORAMA`, and `HYPERLAPSE`).

## Features

- **TF Card / USB Drive Ingest**
  - Automatic detection of removable drone storage drives on plug-in with device fingerprinting.
  - Live `processed / total` file scanning & copying progress.
  - Preserves original card folder structure by default (`preserve-original`) while generating editable **Virtual Tags** in SQLite (also supports per-device, universal trip, and hybrid physical folder modes).
- **Browse View**
  - Windows Explorer-style expandable folder tree featuring **Virtual Tags** (ISO date `YYYY-MM-DD` + async reverse-geocoded place names, customizable Date/Place visibility, editable via context menu with nearby map & scenic area suggestions) alongside read-only physical device roots.
  - Switchable 1:1 square `cover` auto-cropped **Thumbnails** and **Details Table** with combinable **Lens**, **Orientation** (`Horizontal` / `Vertical`), **Media Type**, and **Grouped Bundles / All Raw Files** filters.
  - Real-time active folder watching and file existence checks on selection/playback with auto-rescan and toast alerts when source files are deleted externally.
- **2D & 3D Map View (Google Maps)**
  - **2D Mode:** Zoom-aware POI bubble clustering, clickable flight routes (colored by clip or altitude), WGS-84 ↔ GCJ-02 datum selector, True-North calibrated camera gimbal FOV cones, and a synchronized POI media drawer.
  - **3D Mode (`Map3DElement`):** 3D flight ribbons, interactive photo markers, and 60fps smooth camera interpolation reconstructing real drone perspective (**POV Sync**, **3D Chase**, and **Free Orbit**) from GPS, altitude, calibrated gimbal yaw/pitch, and focal length.
- **Full-Screen Media Player**
  - Half-transparent HUD and navigation controls, segmented `LRF Proxy | Master MP4` source switcher, and configurable default full-screen video source in Settings.

## Setup & Development

1. Install dependencies:
   ```bash
   npm install
   ```

2. Configure your Google Maps Platform API key (either option works):
   - Copy `.env.example` to `.env.local` and set `VITE_GOOGLE_MAPS_API_KEY=...` (`.env.local` is gitignored), **or**
   - Paste it in the in-app **Settings** dialog (stored locally encrypted via Electron `safeStorage` / Windows DPAPI).

3. Run in development mode:
   ```bash
   npm run dev
   ```

4. Typecheck & build:
   ```bash
   npm run typecheck
   npm run build
   ```
