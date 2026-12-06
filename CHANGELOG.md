# Changelog

All notable changes to **Drone Mate** will be documented in this file.

## [0.1.0] - 2026-12-06

### Added
- **Non-Destructive Ingest:** Automatic removable drone drive detection, device fingerprinting, live scanning/copy progress, and `preserve-original` folder mode with editable SQLite Virtual Tags.
- **Browse View:** Virtual Tags tree (`Date + Place` via async reverse-geocoding), read-only physical device roots, switchable Thumbnails & Details views, and combinable Lens / Orientation / Media Type / Grouped Bundles filters.
- **2D & 3D Flight Map:** Pluggable map provider registry supporting **OpenStreetMap (MapLibre, zero API key)**, **Google Maps (2D/3D)**, **AMap / 高德地图 (2D/3D)**, and **ArcGIS (2D)** with POI clustering, gimbal FOV cones, 3D flight ribbons, and 60 fps **POV Sync / 3D Chase / Free Orbit** camera modes.
- **Media Player & Telemetry:** Synchronized altitude/speed profile scrubber, full-screen HUD player with `LRF Proxy | Master MP4` toggle, starring, and `.gpx` track export.
- **Cross-Platform & Bilingual:** macOS, Windows, and Linux packaging via Electron Builder + GitHub Actions, platform-native menus & keyboard shortcuts cheat sheet, and English / 简体中文 localization.
