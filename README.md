<div align="center">

<img src="build/icon.png" alt="Drone Mate Logo" width="88" height="88" />

# Drone Mate — Aerial Media & Flight Telemetry Studio

**Organize, play, and map your drone footage in 2D & 3D — 100% local, non-destructive, and zero-API-key ready.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)](#download--install)
[![Release](https://img.shields.io/github/v/release/alphakevin/drone-mate?include_prereleases&label=Release)](https://github.com/alphakevin/drone-mate/releases)

[English](README.md) · [简体中文](README.zh-CN.md) · [Website & 15s Demo](https://alphakevin.github.io/drone-mate/) · [Download](https://github.com/alphakevin/drone-mate/releases)

<br />

<a href="docs/assets/intro-highlight.mp4">
  <img src="docs/assets/hero.png" alt="Drone Mate 3D POV Sync & Telemetry Studio" width="100%" />
</a>

<sub>
  <strong>3D Exact Drone POV Sync</strong> — Synchronized flight ribbons, photo markers, altitude/speed telemetry, and drone video playback.
  <a href="docs/assets/intro-highlight.mp4">Watch the 15s highlight video</a>.
</sub>

</div>

---

## Why Drone Mate?

Drone SD cards quickly pile up with cryptic `DJI_YYYYMMDD...` folders, companion `.LRF` / `.SRT` files, and terabytes of footage that ordinary file managers can't make sense of. **Drone Mate** turns raw aerial media into an interactive, local-first studio without ever touching your original files.

- **Non-Destructive SD / TF Card Ingest** — Auto-detects removable drone drives on plug-in, preserves your original folder structure by default (`preserve-original`), and indexes editable **Virtual Tags** in local SQLite.
- **Smart Browse & Filtering** — Explorer-style **Virtual Tags** (`Date + Place` via async reverse-geocoding) alongside read-only device roots. Filter instantaneously by **Lens**, **Orientation** (`Horizontal` / `Vertical`), **Media Type**, and **Grouped Bundles vs. All Raw Files**.
- **2D & 3D Flight Map + POV Sync** — Replay flights with clickable routes, zoom-aware POI clusters, True-North camera gimbal FOV cones, 3D flight ribbons, and **60 fps 3D POV Sync / Chase / Free Orbit** camera reconstruction driven by GPS, altitude, gimbal yaw/pitch, and focal length.
- **Zero-API-Key Ready (Pluggable Map Providers)** — Works out of the box with **OpenStreetMap (MapLibre)** with no API key required. Optionally plug in **Google Maps**, **AMap (高德地图)**, or **ArcGIS** for satellite & 3D terrain.
- **Fast HUD Player & GPX Export** — Switch seamlessly between instant **`LRF Proxy`** and **`Master MP4`**, scrub the altitude/speed chart to sync video and map, star favorites, and export flight tracks as **`.gpx`**.
- **100% Local & Bilingual** — Your footage never leaves your machine. API keys are encrypted locally with OS keychains (`safeStorage`), and the UI supports **English** and **简体中文** with platform-native keyboard shortcuts.

---

## Download & Install

Download the latest installer for your OS from [**GitHub Releases**](https://github.com/alphakevin/drone-mate/releases):

| Platform | Package |
| :--- | :--- |
| **macOS** | `.dmg` / `.zip` |
| **Windows** | `.exe` (NSIS installer) |
| **Linux** | `.AppImage` / `.deb` |

> **Note on unsigned open-source builds:** Early community releases may not be notarized with Apple/Microsoft paid certificates yet.
> - **macOS:** If Gatekeeper warns that the app is from an unidentified developer, right-click **Drone Mate.app → Open** (or run `xattr -cr "/Applications/Drone Mate.app"`).
> - **Windows:** If SmartScreen appears, click **More info → Run anyway**.

---

## Map Providers

Drone Mate ships with a pluggable map registry ([`src/renderer/src/components/map/registry.ts`](src/renderer/src/components/map/registry.ts)). Choose what fits your workflow in **Preferences**:

| Provider | API Key Required | 2D / 3D | Layers | Best For |
| :--- | :---: | :---: | :--- | :--- |
| **OpenStreetMap (MapLibre)** | No (Free) | 2D + 3D | Roadmap | Zero-config out-of-the-box use |
| **Google Maps** | Optional Key | 2D + 3D | Satellite, Terrain, Hybrid | Photorealistic 3D terrain & global satellite |
| **AMap (高德地图)** | Optional Key | 2D + 3D | Satellite, Hybrid, Roadmap | China satellite & 3D map coverage |
| **ArcGIS** | Optional Key | 2D | Satellite, Terrain, Hybrid, Roadmap | High-res global satellite imagery |

---

## Supported Media & Telemetry

Built and tested primarily with **DJI Mavic 4 Pro**, and compatible with standard DJI media/telemetry layouts:

- **Video & Telemetry:** `.MP4` + `.LRF` proxy + `.SRT` subtitles + embedded `djmd` protobuf telemetry
- **Photos & Modes:** `.JPG`, `.DNG` (RAW), `PANORAMA`, and `HYPERLAPSE`
- **Map Alignment:** Built-in coordinate alignment options for accurate global and regional map overlays

> Have footage from another DJI drone (Mini, Air, Avata, Matrice) or action camera? Open a [Feature / Device Support Request](https://github.com/alphakevin/drone-mate/issues/new/choose)!

---

## Build from Source

Requires **Node.js 20+**.

```bash
# 1. Clone and install dependencies
git clone https://github.com/alphakevin/drone-mate.git
cd drone-mate
npm install

# 2. Run in development mode
npm run dev

# 3. Typecheck & production build
npm run typecheck
npm run build
```

To package installers locally:

```bash
npm run package:mac    # macOS (.dmg, .zip)
npm run package:win    # Windows (.exe)
npm run package:linux  # Linux (.AppImage, .deb)
```

Optional API keys can be configured inside the app's **Preferences** dialog (stored encrypted via OS keychain) or copied from `.env.example` into a gitignored `.env.local`.

---

## Contributing

Contributions are welcome — whether it's adding support for new drone models, implementing a new map provider, translating locales, or fixing bugs. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

[MIT](LICENSE) © 2026 Yi Ma
