# Sky Composer

Web app for **Sky: Children of the Light** built with ES Modules and Vite 6: multi-layer Skysheet player, MIDI converter, practice mode, sheet editor, free play, and video frame recorder.

## Features

- **Player**: Multi-layer grid and merged keyboard views, approach rings, sustain progress arcs, A–B loop, variable speed (`0.25x–2.5x`), stereo panning, reverb presets, and configurable render FPS (`30 / 60 / 120`).
- **MIDI Import**: Dual arrangement styles (*Split* / *Original*) and pitch modes (`1pitch`, `free`, `solo`), running inside a Web Worker with optional reference WAV comparison.
- **Practice Mode**: *Wait* and *Rhythm* modes, chord-frame strip navigation, A–B phrase loop, and accuracy/streak counters.
- **Sheet Editor**: *Sky Pad* and *Grid* views, hold/sustain editing, column tempo divisors (`1x`, `1/2`, `1/4`, `1/8`), layer mute/solo, and undo/redo history.
- **Export & Recording**: Export `.json`, `.skysheet` (v5), per-layer `.zip`, `.mid`, `.mp3`, `.wav`, `.flac`, and `.webm` video (`480p–2K`, `30 / 60 fps`).
- **Localization**: Auto-detects browser language (`vi`, `en`, `ja`, `ko`, `zh`) with manual override in Settings.

## Project Structure

```text
SkyVisualizer/
├── .github/workflows/deploy-pages.yml
├── package.json
├── sky-nightly-visualizer/
│   ├── index.html
│   ├── vite.config.js
│   ├── public/          # Instrument samples, wallpapers, PWA assets
│   ├── scripts/         # Static quality gate (verify-production.mjs)
│   ├── tests/           # Unit & regression tests (node:test)
│   └── src/
│       ├── audio/       # Web Audio engine, sample loader, encoders
│       ├── composer/    # Sheet editor model, history, renderers, controller
│       ├── config/      # Sky constants, instrument catalog, backgrounds, palette
│       ├── i18n/        # Locale dictionaries & browser-language detection
│       ├── parser/      # Skysheet parser/exporter & MIDI converter
│       ├── practice/    # Practice session & controller
│       ├── renderer/    # SkyBoard, Starfield, WaterfallFx, Timeline canvases
│       ├── state/       # Reactive store & localStorage / IndexedDB persistence
│       ├── studio/      # Phone frame studio, video/sheet recorders, HUD
│       ├── styles/      # Modular CSS
│       ├── ui/          # View controllers & popovers
│       ├── utils/       # Frame pacer, error boundary, async helpers
│       └── workers/     # Background Web Worker & client
```

## Development

Requires **Node.js >= 20.0.0**. Run commands from the repository root (`SkyVisualizer/`) or inside `sky-nightly-visualizer/`:

```bash
npm --prefix sky-nightly-visualizer ci
npm run dev       # Local dev server
npm run check     # Static quality gate
npm test          # Unit tests (node:test)
npm run build     # Production build -> sky-nightly-visualizer/dist/
npm run verify    # check + test + build
npm run preview   # Preview production build
```

## License & Attribution

Sky: Children of the Light belongs to **thatgamecompany**. Built independently for non-commercial use, compatible with Skysheet conventions from `Specy/genshin-music`.
