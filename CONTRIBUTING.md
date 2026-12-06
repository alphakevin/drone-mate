# Contributing to Drone Mate

Thank you for your interest in contributing to **Drone Mate — Aerial Media & Flight Telemetry Studio**!

## Development Setup

1. Ensure you have **Node.js 20+** and **npm** installed.
2. Fork and clone the repository:
   ```bash
   git clone https://github.com/<your-username>/drone-mate.git
   cd drone-mate
   npm install
   ```
3. Start the Electron app in development mode:
   ```bash
   npm run dev
   ```
4. Before opening a Pull Request, run both verification checks:
   ```bash
   npm run typecheck
   npm run build
   ```

## Architecture Overview

Drone Mate strictly respects Electron process boundaries:

- `src/main/` — Filesystem IO, SQLite catalog, drive watcher, thumbnail generation, telemetry parsers (`djmd`, `srt`, `exif`), and encrypted settings (`safeStorage`).
- `src/preload/` — Minimal, typed, context-isolated IPC bridge.
- `src/renderer/` — React + Tailwind UI, Zustand store, and pluggable 2D/3D map providers.
- `src/shared/` — Cross-process TypeScript contracts and i18n locale files (`src/shared/i18n/locales/`).

Please read [AGENTS.md](AGENTS.md) for our engineering principles (non-destructive file handling, strict typing, and cross-platform awareness).

## Common Ways to Contribute

### 1. Add a New Map Provider
1. Add your provider ID to `MapProviderId` in `src/shared/types.ts`.
2. Implement a React component conforming to `FlightMapProps` under `src/renderer/src/components/map/providers/<provider>/`.
3. Register it in `MAP_PROVIDERS` inside `src/renderer/src/components/map/registry.ts`.
4. Add corresponding labels/descriptions to `src/shared/i18n/locales/en.json` and `zh.json`.

### 2. Add or Improve a Translation
Locale JSON files live in `src/shared/i18n/locales/` (`en.json`, `zh.json`). Keep keys aligned across all locales.

### 3. Support Additional Drone Models / Telemetry Formats
Telemetry parsers live in `src/main/services/djmdParser.ts`, `srtParser.ts`, and `exifParser.ts`. If you open an issue for a new drone model, sharing a short 3–5 second `.SRT` snippet (with GPS coordinates anonymized if desired) helps tremendously.

## Pull Request Guidelines

- Keep PRs focused and scoped to a single feature or fix.
- Never commit secrets, `.env.local`, sample personal footage, or build outputs.
- Confirm `npm run typecheck` and `npm run build` pass cleanly.
