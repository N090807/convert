# SKY COMPOSER — ULTRA-OPTIMAL ARCHITECTURE & REFACTOR SPECIFICATION

## 0. MISSION & NON-NEGOTIABLE STANDARDS
You are refactoring `sky-nightly-visualizer` (**Sky Composer**) from a monolithic Vanilla JS + Canvas 2D + loose-MP3 architecture into a **zero-jank, ultra-light, high-security, near-native Web Application** while preserving **100% feature parity**:
- Multi-layer Player (including high-layer Stage Toolbar: All / Paged / Unmuted + column density + quick jump), Merged/Grid views
- Precision MIDI Import v3.0 (`bespokeCore.js` 14-invariant engine + Split/Original + 1pitch/free/solo + `midiWavAudit.js` Dual-Window Radix-2 FFT audio audit)
- Unlimited IndexedDB v2 Song Library (lightweight metadata index in RAM, lazy payload loading, search, 8 sort modes, 6 category tabs, shuffle, folder batch import, progressive scroll rendering)
- Practice Studio (Wait/Rhythm), Composer Studio (Sky Pad/Grid + Undo/Redo), Phone Studio, Video Recorder (480p–2K), Free Play + WebMIDI
- 5 locales (`vi`, `en`, `ja`, `ko`, `zh`) loaded on demand
- `.json` / `.skysheet` / `.zip` / `.mid` / `.mp3` / `.wav` / `.flac` / `.webm` export

### Engineering Choices for This Repository
- **Language & CI Compatibility (Phases 1–3)**: Retain clean **ES Modules (`.js`) + JSDoc** so GitHub Actions Node 20 (`npm ci` + `npm run verify`) stays zero-dependency-bloat and avoids risky mass-renaming of 71 modules. (Strict TypeScript migration remains optional before Phase 4+.)
- **Dual Hosting Compatibility (GitHub Pages + Cloudflare Pages)**:
  - GitHub Pages (`/convert/`, `base: './'`): enforce strict `<meta http-equiv="Content-Security-Policy">` (without `<meta>`-unsupported directives like `frame-ancestors`), serve self-hosted `.woff2` fonts via Vite asset hashing (`src/assets/fonts/`), and ensure every Worker/render path gracefully falls back to `postMessage` when `crossOriginIsolated` is `false`.
  - Cloudflare Pages (`/`): enforce full HTTP headers in `public/_headers` (`Content-Security-Policy` including `frame-ancestors 'none'`, `COOP: same-origin`, `COEP: credentialless`, `CORP: same-origin`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, plus immutable cache rules on `/assets/*` and `/icons/*`).

### Performance, Footprint & Security Budgets (Hard Targets)
- **Initial `index.html`**: `< 8 KB` uncompressed after Phase 2 (app shell only; ZERO pre-rendered hidden studios/modals; ZERO inline `<svg>` path duplication).
- **Initial Critical JS Bundle**: `< 50 KB` brotli/gzip after Phase 2 (active locale + core player shell only).
- **Initial Critical CSS**: `< 18 KB` gzip after Phase 2; eliminate redundant `backdrop-filter` stacking (max 1 active glass layer in viewport; disable blur automatically on low-tier/mobile GPU profile).
- **Runtime Frame Pacing**: Locked `60 / 120 FPS` with `< 4 ms` Main Thread work per frame during heavy playback.
- **Audio Memory Ceiling**: Hard LRU cap `<= 96 MB` decoded PCM RAM (`AudioBuffer`, `<= 48 MB` on mobile lite), `1` network request per instrument via packed Opus sprite.
- **Security Posture**: Zero `.innerHTML` / `.outerHTML` / `insertAdjacentHTML` / `document.write` / `eval` / `new Function` sinks across `src/`; zero `<style>` tags or inline `style="..."` attributes in HTML; Strict CSP (no `'unsafe-inline'`, no external font/CDN domains, no `ws:/wss:` in production); strict anti-DoS limits on all user-uploaded files.

---

## 1. TARGET ARCHITECTURE BLUEPRINT

### 1.1 Directory Structure
```text
sky-nightly-visualizer/
├── index.html                        # Minimal semantic app shell (< 8 KB after Phase 2) + SVG sprite preload
├── public/
│   ├── _headers                      # Cloudflare Pages strict Security + COOP/COEP + Cache headers
│   ├── icons/sprite.svg              # Single SVG <symbol> sprite replacing all inline SVGs
│   ├── site.webmanifest              # Single canonical PWA manifest (duplicate manifest.json removed)
│   ├── 404.html / 404.css / 404.js   # CSP-clean standalone 404 page (zero inline style/script)
│   └── sw.js                         # Versioned Service Worker (Phase 3: App Shell + Asset Cache)
├── wasm-core/                        # Phase 4: Rust crate compiled to wasm32-unknown-unknown (+ simd128)
│   ├── Cargo.toml                    # opt-level = "z", lto = true, codegen-units = 1, panic = "abort"
│   └── src/
│       ├── lib.rs                    # wasm-bindgen / minimal flat-memory FFI exports
│       ├── midi_parser.rs            # Binary SMF parser + v3.0 bespokeCore + Split/Original arranger
│       ├── skysheet.rs               # Skysheet v5 parser, validator, serializer, schema guard
│       ├── song_soa.rs               # SoA binary layout builder (Float32/Uint16/Uint8 flat buffers)
│       ├── audio_dsp.rs              # Fast resampling, soft-clip limiter, WAV/FLAC/MP3 encoding
│       └── security_guard.rs         # Max bytes, max JSON depth, max notes, zip-bomb ratio checks
├── scripts/
│   ├── build-assets.mjs              # Phase 3: MP3 -> Opus Sprite + meta, BG -> AVIF/WebP (requires ffmpeg)
│   ├── build-wasm.mjs                # Phase 4: cargo build --release + wasm-opt -Oz --enable-simd
│   └── verify-production.mjs         # Upgraded static + security + sprite + font + i18n quality gate
├── src/
│   ├── main.js                       # Lean bootstrapper (mounts Player Shell + lazy router in Phase 2)
│   ├── assets/fonts/                 # Self-hosted subsetted Nunito & JetBrains Mono (.woff2, Vite hashed)
│   ├── core/                         # Phase 4: Zero-GC SoA TypedArray SongBuffer + typed slices
│   ├── i18n/
│   │   ├── index.js                  # Dynamic locale loader (only loads active locale chunk)
│   │   └── locales/{vi,en,ja,ko,zh}.js
│   ├── audio/                        # Phase 3: timing.worker.js + mixer.worklet.js + sampleVault.js LRU
│   ├── renderer/                     # Phase 5: OffscreenCanvas WebGL2 Instanced SDF + Dual-Kawase blur + 2D fallback
│   ├── workers/                      # compute.worker.js + videoExport.worker.js (Phase 6 WebCodecs)
│   ├── features/                     # Phase 2: Lazy-loaded studios (composer, practice, midiStudio, appearance, phoneStudio)
│   ├── ui/
│   │   ├── dom.js                    # Safe DOM factory (h(), svgUse(), setIcon(), clearChildren(), ZERO innerHTML)
│   │   └── ...                       # Lean player-only UI controllers
│   └── styles/
│       ├── tokens.css                # Self-hosted @font-face + CSS custom properties
│       └── ...                       # Split into critical.css + lazy feature CSS in Phase 2
└── tests/
    └── core.test.mjs                 # Preserve & expand regression tests (v3.0 MIDI, Playlist, Grid, i18n, DOM, SoA, LRU)
```

---

## 2. DEEP TECHNICAL SPECIFICATIONS BY LAYER

### 2.1 Zero-GC Data Model (Structure of Arrays - SoA, Phase 4)
Replace nested JS object arrays (`[{ time, key, layer, hold, ... }]`) with contiguous flat binary buffers transferable across Workers with **zero copy** (`Transferable` / `SharedArrayBuffer` with `postMessage` fallback when not cross-origin isolated):
- `noteTimeMs: Float32Array` (sorted ascending by timestamp for $O(\log N)$ binary search seek & sliding-window render).
- `noteHoldMs: Float32Array`
- `noteKey: Uint8Array` (0..14)
- `noteLayer: Uint8Array` (0..31)
- `noteFlags: Uint8Array` (bitmask: sustain, muted, chord-head, lyric-anchor)
- **Rule**: Render and audio loops MUST maintain a monotonic cursor index and allocate **0 objects / 0 arrays** per frame.

### 2.2 Compute & Media Core (Rust + WebAssembly SIMD, Phase 4)
Move CPU-heavy JS modules into `wasm-core` executed inside `compute.worker`:
1. **MIDI Parser & Arranger**: must preserve 100% parity with `bespokeCore.js` v3.0 precision invariants, `midiParser.js`, `midiStyleClassic.js`, and `midiWavAudit.js` Dual-Window FFT audit.
2. **Skysheet v5 Parser/Exporter**: validate schema strictly before returning SoA typed buffers.
3. **Audio Encoders**: replace pure-JS FLAC and `@breezystack/lamejs` with compiled Wasm encoders streaming chunks to avoid peak RAM spikes.
4. **Input Security Guard (Anti-DoS / Zip-Bomb)**:
   - Hard reject uploads exceeding configurable caps: `.mid` > 10 MB, `.json/.skysheet` > 15 MB, `.zip` uncompressed > 50 MB or compression ratio > 100:1, max JSON nesting depth = 32, max notes = 250,000.

### 2.3 Offscreen GPU Render Pipeline (WebGL2 + SDF Shaders, Phase 5)
1. Transfer stage `<canvas>` via `canvas.transferControlToOffscreen()` to `render.worker`.
2. Sync playback clock via `SharedArrayBuffer` when `crossOriginIsolated === true`, falling back cleanly to lightweight `postMessage` time-anchor `{ audioTime, songMs, rate, playing }` on GitHub Pages.
3. **Instanced SDF Rendering**: pack active board keys and waterfall notes into pre-allocated `Float32Array` instance VBOs (`gl.bufferSubData`) — 1–3 draw calls per frame.
4. **Fix `starfieldRenderer.js` Blur Bottleneck**: replace `ctx.filter = blur(...)` with one-time GPU Dual-Kawase blur into an offscreen FBO texture.
5. **Graceful Fallback**: fall back cleanly to Canvas2D when WebGL2 or OffscreenCanvas is unavailable.

### 2.4 Studio-Grade Audio Engine & Asset Pipeline (Phase 3)
1. **Timing Isolation**: move `setInterval` out of `audioEngine.js` into `timing.worker.js` posting ticks every `20 ms`; schedule strictly against `AudioContext.currentTime` (`80–160 ms` adaptive lookahead).
2. **AudioWorklet DSP (`mixer.worklet.js`)**: master soft-clipper/limiter, DC blocker, and real-time FFT/RMS metering on the audio thread.
3. **Asset Optimization Pipeline (`scripts/build-assets.mjs`, requires `ffmpeg`)**:
   - Pack per-instrument `.mp3` samples into Opus sprites (`.webm`/`.opus`, 48–64 kbps, 48 kHz) + `sprite.json`, with MP3 fallback when sprites are absent.
   - Convert 15 wallpapers (`public/bg/`) into AVIF + WebP (`1280w`/`1920w` + `320w` thumbs) with optional `VITE_ASSET_BASE_URL` CDN support.
4. **Sample Vault LRU Memory Manager (`sampleVault.js`)**:
   - Store compressed audio in Cache API / IndexedDB; enforce exact decoded PCM byte accounting (`channels * length * 4`) with LRU eviction above `96 MB` (`48 MB` mobile lite). Never eagerly decode all cached instruments at boot.

### 2.5 Faster-than-Realtime Video Export (WebCodecs, Phase 6)
- Primary path: `videoExport.worker` stepping deterministic frame timestamps via `VideoEncoder` + `AudioEncoder` + `webm-muxer`.
- Fallback path: retain `MediaRecorder` for browsers lacking `VideoEncoder`.

### 2.6 Ultra-Light UI Shell, Lazy Features & Security Hardening (Phases 1–2)
1. **SVG `<symbol>` Sprite & Zero-`innerHTML` (Phase 1)**:
   - Consolidate all inline `<svg>` icons into `public/icons/sprite.svg` and reference via `<svg><use href="./icons/sprite.svg#icon-name"></use></svg>`.
   - Ban `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, `.cssText`, `setAttribute('style', ...)` across `src/`; enforce via `scripts/verify-production.mjs`.
2. **On-Demand Localization (Phase 1)**:
   - Split monolithic `src/i18n/locales.js` into 5 dynamic ES module chunks (`src/i18n/locales/{vi,en,ja,ko,zh}.js`) so initial load fetches only 1 locale (~6 KB gzip).
3. **Self-Hosted Fonts & Strict Headers (Phase 1)**:
   - Self-host subsetted Latin + Latin-Ext + Vietnamese `.woff2` (`Nunito` + `JetBrains Mono`) in `src/assets/fonts/`; remove Google Fonts external calls completely.
   - Zero `<style>` tags and zero inline `style="..."` attributes in `index.html` and `public/404.html`.
   - Enforce strict production CSP in `<meta http-equiv="Content-Security-Policy">` (for GitHub Pages) AND full HTTP headers in `public/_headers` (for Cloudflare Pages):
     ```http
     /*
       Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob: mediastream:; font-src 'self'; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
       Cross-Origin-Opener-Policy: same-origin
       Cross-Origin-Embedder-Policy: credentialless
       Cross-Origin-Resource-Policy: same-origin
       X-Content-Type-Options: nosniff
       Referrer-Policy: no-referrer
       Permissions-Policy: camera=(), microphone=(), geolocation=(), midi=(self)
     ```
4. **Lazy Feature Mounting (Phase 2)**:
   - Strip Composer, Practice, MIDI Studio, Appearance, and Phone Studio HTML out of `index.html` into lazy feature modules (`mount()` / `unmount()`).
   - Move feature CSS into lazy feature chunks so `index.html < 8 KB` and initial JS `< 50 KB` gzip.

---

## 3. PHASED EXECUTION PLAN (EXECUTE SEQUENTIALLY & VERIFY EACH PHASE)

Execute phase by phase; after **every phase**, run `npm run verify` (`check` + `test` + `build`) and report before/after metrics (bundle KB, `index.html` KB, check & test pass counts).

- **Phase 1 — Security, Hygiene, SVG Sprite, Lazy i18n & Zero-Bloat Shell**
  1. Replace all `.innerHTML` usages across `src/` with safe DOM helpers (`src/ui/dom.js`) + consolidated SVG `<symbol>` sprite (`public/icons/sprite.svg`).
  2. Self-host subsetted `.woff2` fonts (`src/assets/fonts/`), remove Google Fonts, remove duplicate `public/manifest.json`, extract `404.html` inline assets, remove all inline `style="..."` attributes, add `public/_headers`, tighten CSP (strip `'unsafe-inline'` and prod `ws:/wss:`).
  3. Split `src/i18n/locales.js` into 5 lazy-loaded locale chunks (`src/i18n/locales/{vi,en,ja,ko,zh}.js`).
  4. Upgrade `scripts/verify-production.mjs` to enforce 0 `.innerHTML`/unsafe sinks, 0 inline styles/`<style>`, 0 external font URLs, SVG sprite parity, self-hosted font parity, `_headers` validity, and all existing checks.

- **Phase 2 — Lazy Feature Splitting & DOM Extraction**
  1. Extract HTML templates of `Composer`, `Practice`, `MidiStudio`, `Appearance`, and `PhoneStudio` out of `index.html` into lazy feature modules with clean `mount()` / `unmount()` lifecycles.
  2. Refactor `src/main.js` so initial load only imports Player Shell + Core Store + Audio Controller + Multi/Merged Grid.
  3. Reduce `backdrop-filter` layers and move feature CSS into lazy chunks.
  4. Verify `index.html < 8 KB` and initial JS `< 50 KB` gzip.

- **Phase 3 — Asset Pipeline, Sample Vault LRU & Service Worker**
  1. Implement `scripts/build-assets.mjs` (FFmpeg/Opus audio sprite packer + AVIF/WebP image converter) with `VITE_ASSET_BASE_URL` CDN support and MP3 fallback.
  2. Replace `sampleLoader.js` with `sampleVault.js` implementing lazy decoding + strict LRU PCM byte-budget eviction (96 MB desktop / 48 MB mobile lite).
  3. Move audio scheduling timer into `timing.worker.js` and add `mixer.worklet.js` soft-limiter/meter.
  4. Implement versioned `public/sw.js` for offline App Shell + immutable media caching.

- **Phase 4 — SoA Data Model & Rust/Wasm Core (`wasm-core`)**
  1. Introduce `SongBuffer` (SoA TypedArrays) as the canonical internal song representation.
  2. Build `wasm-core` in Rust (`wasm32-unknown-unknown`, SIMD128) implementing `security_guard`, `skysheet`, v3.0 `midi_parser` + DSP audit, and audio encoders.
  3. Wire `compute.worker.js` to `wasm-core` with zero-copy `Transferable` buffers and deterministic regression parity tests in `tests/core.test.mjs`.

- **Phase 5 — GPU OffscreenCanvas WebGL2 Renderer**
  1. Implement `render.worker.js` + WebGL2 Instanced SDF shaders for Sky Board, Waterfall notes, Approach Rings, Sustain Arcs, and Particle Starfield.
  2. Replace `starfieldRenderer.js` `ctx.filter` blur with one-time GPU Dual-Kawase blur FBO.
  3. Keep clean Canvas2D fallback when WebGL2/OffscreenCanvas is unavailable.

- **Phase 6 — WebCodecs Offline Video Export & Final Audit**
  1. Implement `videoExport.worker.js` using `VideoEncoder` + `AudioEncoder` + `webm-muxer` (with `MediaRecorder` fallback).
  2. Run full verification: `npm run verify`, Lighthouse audit, 20-instrument PCM memory soak test (`<= 96 MB`), and 120 FPS stress test.

---

## 4. STRICT ENGINEERING GUARDRAILS FOR AGENT EXECUTION
1. **No Feature Regressions**: Every shortcut, Skysheet v5 format quirk (`Specy/genshin-music` compatibility), v3.0 MIDI 14-invariant & DSP audit, unlimited song library, multi-layer toolbar/pagination, A–B loop, practice wait/rhythm scoring, and undo/redo behavior must pass automated regression tests in `tests/core.test.mjs`.
2. **No Heavy Frameworks**: Do NOT introduce React, Vue, Tailwind runtime, Three.js, PixiJS, or Tone.js. Keep the UI shell pure ES Modules + native Web APIs + lightweight custom WebGL2 shaders.
3. **Zero Silent Failures**: Every Worker, Wasm call, AudioWorklet, and WebGL context must have explicit error boundaries, context-loss handlers, and automatic graceful fallback.
4. **Output Protocol per Turn**: Before editing code, state the exact Phase and files to touch. After editing, run `npm run verify` and report: (a) checks passed/failed, (b) updated bundle & `index.html` sizes, and (c) any remaining risks before proceeding to the next phase.
