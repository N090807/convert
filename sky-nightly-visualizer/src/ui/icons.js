// ============================================================================
// UI ICONS — Unified minimalist SVG icon registry (20×20 viewBox, stroke 1.65)
// Backed by external sprite (public/icons/sprite.svg) — zero innerHTML, zero emojis
// ============================================================================

import { svgUse, setIcon } from './dom.js';

export { setIcon };

export const ICONS = {
  midi: `<path d="M4 5v10M10 5v10M16 5v10"/><circle cx="4" cy="8.5" r="1.75" fill="currentColor" stroke="none"/><circle cx="10" cy="12.5" r="1.75" fill="currentColor" stroke="none"/><circle cx="16" cy="7.5" r="1.75" fill="currentColor" stroke="none"/>`,
  piano: `<rect x="2.5" y="4.5" width="15" height="11" rx="2"/><path d="M6.25 4.5v6.5M10 4.5v6.5M13.75 4.5v6.5"/><path d="M6.25 11v4.5M10 11v4.5M13.75 11v4.5" opacity="0.45"/>`,
  target: `<circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="3.5"/><circle cx="10" cy="10" r="1" fill="currentColor" stroke="none"/>`,
  folder: `<path d="M2.75 6.25A1.75 1.75 0 0 1 4.5 4.5h3.3l1.6 1.75h6.1A1.75 1.75 0 0 1 17.25 8v6.25A1.75 1.75 0 0 1 15.5 16h-11a1.75 1.75 0 0 1-1.75-1.75z"/>`,
  file: `<path d="M5.5 2.75h6l3 3v11.5a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1z"/><path d="M11.5 2.75v3h3"/>`,
  music: `<path d="M8.5 14.5V5.2l7-1.45v9.25"/><circle cx="6.5" cy="14.75" r="2"/><circle cx="13.5" cy="13.25" r="2"/>`,
  lyrics: `<path d="M4 5.5h12M4 10h9M4 14.5h11"/>`,
  play: `<path d="M6.5 4.75l9.5 5.25-9.5 5.25z" fill="currentColor" stroke-linejoin="round"/>`,
  pause: `<rect x="5.5" y="4.5" width="3" height="11" rx="0.9" fill="currentColor" stroke="none"/><rect x="11.5" y="4.5" width="3" height="11" rx="0.9" fill="currentColor" stroke="none"/>`,
  stop: `<rect x="5" y="5" width="10" height="10" rx="1.75" fill="currentColor" stroke="none"/>`,
  record: `<circle cx="10" cy="10" r="6.75"/><circle cx="10" cy="10" r="3.25" fill="currentColor" stroke="none"/>`,
  restart: `<path d="M4.75 5.25v9.5"/><path d="M14.75 5.25L7.5 10l7.25 4.75z" fill="currentColor" stroke-linejoin="round"/>`,
  back: `<path d="M11 6l-5 4 5 4M15.5 6l-5 4 5 4"/>`,
  forward: `<path d="M4.5 6l5 4-5 4M9 6l5 4-5 4"/>`,
  loop: `<path d="M14.5 4.25l2.25 2.25-2.25 2.25"/><path d="M4 10.5V8.5a2 2 0 0 1 2-2h10.5"/><path d="M5.5 15.75L3.25 13.5 5.5 11.25"/><path d="M16 9.5v2a2 2 0 0 1-2 2H3.5"/>`,
  list: `<path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9"/><circle cx="4" cy="5.5" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="14.5" r="1" fill="currentColor" stroke="none"/>`,
  grid: `<rect x="3" y="3" width="5.75" height="5.75" rx="1.25"/><rect x="11.25" y="3" width="5.75" height="5.75" rx="1.25"/><rect x="3" y="11.25" width="5.75" height="5.75" rx="1.25"/><rect x="11.25" y="11.25" width="5.75" height="5.75" rx="1.25"/>`,
  merged: `<path d="M10 3.25L17 7l-7 3.75L3 7z"/><path d="M3 10.75L10 14.5l7-3.75"/><path d="M3 14.25L10 18l7-3.75" opacity="0.65"/>`,
  present: `<rect x="2.75" y="3.75" width="14.5" height="10" rx="1.75"/><path d="M7.5 16.5h5M10 13.75v2.75"/>`,
  phone: `<rect x="5.5" y="2.5" width="9" height="15" rx="2"/><path d="M9 14.75h2"/>`,
  clean: `<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M6.5 8h7M6.5 12h4" opacity="0.5"/>`,
  fullscreen: `<path d="M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4"/>`,
  exitFullscreen: `<path d="M7.5 3.5v4h-4M12.5 3.5v4h4M7.5 16.5v-4h-4M12.5 16.5v-4h4"/>`,
  settings: `<circle cx="10" cy="10" r="2.45"/><path d="M8.9 2.63h2.2l.34 1.8 1.48.62 1.51-1.04 1.56 1.56-1.04 1.51.62 1.48 1.8.34v2.2l-1.8.34-.62 1.48 1.04 1.51-1.56 1.56-1.51-1.04-1.48.62-.34 1.8H8.9l-.34-1.8-1.48-.62-1.51 1.04-1.56-1.56 1.04-1.51-.62-1.48-1.8-.34V8.9l1.8-.34.62-1.48-1.04-1.51 1.56-1.56 1.51 1.04 1.48-.62z"/>`,
  palette: `<circle cx="10" cy="10" r="7"/><circle cx="7.2" cy="8.2" r="1" fill="currentColor" stroke="none"/><circle cx="10.2" cy="6.6" r="1" fill="currentColor" stroke="none"/><circle cx="13" cy="8.4" r="1" fill="currentColor" stroke="none"/><circle cx="12.6" cy="12" r="1.3" fill="currentColor" stroke="none"/>`,
  help: `<circle cx="10" cy="10" r="7.25"/><path d="M8.1 7.9a2.1 2.1 0 0 1 3.9 1c0 1.4-2 1.65-2 2.85"/><circle cx="10" cy="14.2" r="0.85" fill="currentColor" stroke="none"/>`,
  volumeOn: `<path d="M3.5 8h3l3.75-3.25v10.5L6.5 12h-3z"/><path d="M13 7.5a3.5 3.5 0 0 1 0 5M15.25 5.5a6.25 6.25 0 0 1 0 9"/>`,
  volumeOff: `<path d="M3.5 8h3l3.75-3.25v10.5L6.5 12h-3z"/><path d="M13 8l4 4M17 8l-4 4"/>`,
  headphones: `<path d="M3.75 12v-1.5a6.25 6.25 0 0 1 12.5 0V12"/><rect x="3" y="11.5" width="3" height="5" rx="1.25"/><rect x="14" y="11.5" width="3" height="5" rx="1.25"/>`,
  sliders: `<path d="M3.5 6h13M3.5 10h13M3.5 14h13"/><circle cx="7" cy="6" r="1.5" fill="currentColor" stroke="none"/><circle cx="13" cy="10" r="1.5" fill="currentColor" stroke="none"/><circle cx="8.5" cy="14" r="1.5" fill="currentColor" stroke="none"/>`,
  expand: `<path d="M12.5 3.5h4v4M16.5 3.5l-5 5M7.5 16.5h-4v-4M3.5 16.5l5-5"/>`,
  collapse: `<path d="M11.5 8.5h4v-4M11.5 8.5l5-5M8.5 11.5h-4v4M8.5 11.5l-5 5"/>`,
  sustain: `<path d="M2.5 10c2-4.5 4.25-4.5 6.25 0s4.25 4.5 6.25 0c.75-1.65 1.5-2.5 2.5-2.5"/>`,
  reset: `<path d="M4.5 7.5A6 6 0 1 1 5.6 14"/><path d="M4.5 3.75v3.75h3.75"/>`,
  trash: `<path d="M4 6h12M7.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6M5.75 6l.75 10a1.25 1.25 0 0 0 1.25 1.25h4.5A1.25 1.25 0 0 0 13.5 16l.75-10"/>`,
  download: `<path d="M10 3.5v9M6.5 9.25L10 12.75l3.5-3.5"/><path d="M4 15.5h12"/>`,
  image: `<rect x="3" y="4" width="14" height="12" rx="2"/><circle cx="7.25" cy="8" r="1.25" fill="currentColor" stroke="none"/><path d="M3.75 14l3.75-3.5 2.75 2.5 2.5-2.25 3.5 3.25"/>`,
  chevronLeft: `<path d="M12.5 5l-5 5 5 5"/>`,
  chevronRight: `<path d="M7.5 5l5 5-5 5"/>`,
  chevronDown: `<path d="M5.5 7.5l4.5 4.5 4.5-4.5"/>`,
  close: `<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>`,
  keyboard: `<rect x="2.5" y="5" width="15" height="10" rx="1.75"/><path d="M5.5 8.25h1M8.5 8.25h1M11.5 8.25h1M14 8.25h.75M6.5 11.75h7"/>`,
  exportZip: `<rect x="3.5" y="4" width="13" height="12" rx="1.75"/><path d="M10 4v12M8.25 7h3.5M8.25 10h3.5"/>`,
  audioWave: `<path d="M3.5 10v0M6.75 6.5v7M10 4v12M13.25 7v6M16.5 9v2"/>`,
  compare: `<path d="M7 4L3 8l4 4"/><path d="M3 8h11"/><path d="M13 16l4-4-4-4"/><path d="M17 12H6"/>`,
  edit: `<path d="M13.5 3.5l3 3L7 16H4v-3z"/><path d="M11.5 5.5l3 3"/>`,
  eraser: `<path d="M7 16h9"/><path d="M3.5 11.5l6.8-6.8a1.5 1.5 0 0 1 2.1 0l3.9 3.9a1.5 1.5 0 0 1 0 2.1L11 16H6.5z"/>`,
  selectBox: `<path d="M4 6V4h2M14 4h2v2M16 14v2h-2M6 16H4v-2M4 9v2M16 9v2M9 4h2M9 16h2"/>`,
  plus: `<path d="M10 4.5v11M4.5 10h11"/>`,
  undo: `<path d="M7 5.5L3.5 9 7 12.5"/><path d="M4 9h8a4.25 4.25 0 1 1 0 8.5H9.5"/>`,
  redo: `<path d="M13 5.5L16.5 9 13 12.5"/><path d="M16 9H8a4.25 4.25 0 1 0 0 8.5h2.5"/>`,
  copy: `<rect x="7" y="7" width="9.5" height="9.5" rx="1.5"/><path d="M4.5 13H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h7.5A1.5 1.5 0 0 1 13 4v.5"/>`,
  paste: `<path d="M7 3.5h6v2H7z"/><path d="M6 4.5H4.5A1.5 1.5 0 0 0 3 6v10a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 17 16V6a1.5 1.5 0 0 0-1.5-1.5H14"/>`,
  flag: `<path d="M5 3.5v13"/><path d="M5 4h9.5l-2.2 3.25L14.5 10.5H5"/>`,
  metronome: `<path d="M6 16.5L8.8 4h2.4L14 16.5z"/><path d="M10 13l4.5-6.5"/>`,
  eye: `<path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z"/><circle cx="10" cy="10" r="2.2"/>`,
  eyeOff: `<path d="M3 3l14 14"/><path d="M6.2 6.2C4.1 7.6 2.5 10 2.5 10s2.8 5 7.5 5c1.5 0 2.8-.4 3.9-1.1M9.1 5.1c.3-.1.6-.1.9-.1 4.7 0 7.5 5 7.5 5s-1 1.8-2.6 3.2"/>`,
  skyRoot: `<polygon points="10,2.5 17.5,10 10,17.5 2.5,10"/><circle cx="10" cy="10" r="5.3"/>`,
  skyDiamond: `<polygon points="10,2.75 17.25,10 10,17.25 2.75,10"/>`,
  skyCircle: `<circle cx="10" cy="10" r="6.75"/>`,
  sparkles: `<path d="M10 3l1.45 4.2L15.75 8.7l-4.3 1.45L10 14.45l-1.45-4.3L4.25 8.7l4.3-1.5z"/><path d="M15.75 13.75l.65 1.85 1.85.65-1.85.65-.65 1.85-.65-1.85-1.85-.65 1.85-.65z" stroke-width="1.35"/>`,
  moon: `<path d="M15.75 12.6A6.5 6.5 0 0 1 7.4 4.25a6.5 6.5 0 1 0 8.35 8.35z"/>`,
  droplet: `<path d="M10 3.25s5 5.35 5 8.6a5 5 0 1 1-10 0c0-3.25 5-8.6 5-8.6z"/>`,
  waves: `<path d="M3 7.5c1.75-1.5 3.5-1.5 5.25 0s3.5 1.5 5.25 0 2.5-1.2 3.5-.4"/><path d="M3 12.5c1.75-1.5 3.5-1.5 5.25 0s3.5 1.5 5.25 0 2.5-1.2 3.5-.4"/>`,
  stereo: `<circle cx="6.25" cy="10" r="3.25"/><circle cx="13.75" cy="10" r="3.25"/>`,
  transpose: `<path d="M6.5 4.5v11M3.75 7.25L6.5 4.5l2.75 2.75M13.5 15.5v-11M10.75 12.75l2.75 2.75 2.75-2.75"/>`,
  bulb: `<path d="M7.5 14.5h5M8.25 16.75h3.5"/><path d="M6.75 12.2A4.75 4.75 0 1 1 13.25 12.2c-.6.55-1 1.25-1.15 2.3H7.9c-.15-1.05-.55-1.75-1.15-2.3z"/>`,
  bulbOff: `<path d="M3.25 3.25l13.5 13.5"/><path d="M8.25 16.75h3.5M7.5 14.5h4.2"/><path d="M6.75 12.2A4.75 4.75 0 0 1 6.3 6.35M9.1 4.1a4.75 4.75 0 0 1 4.15 8.1"/>`,
  layers: `<path d="M10 3.5L17 7.25 10 11 3 7.25z"/><path d="M3 10.75L10 14.5l7-3.75"/><path d="M3 14.25L10 18l7-3.75"/>`,
  timer: `<circle cx="10" cy="11" r="6"/><path d="M10 8v3l2.25 1.5M8 2.75h4M10 2.75V5"/>`,
  usb: `<path d="M10 16.5V4M7.75 6.25L10 4l2.25 2.25"/><path d="M10 13l-3.5-2.25V9M10 11.25l3.5-2V8"/><circle cx="6.5" cy="8" r="1.15" fill="currentColor" stroke="none"/><rect x="12.5" y="6.25" width="2.2" height="2.2" rx="0.4" fill="currentColor" stroke="none"/><circle cx="10" cy="16.5" r="1.35" fill="currentColor" stroke="none"/>`,
  corner: `<path d="M4.5 15.5V9.5a5 5 0 0 1 5-5h6"/>`,
  shield: `<path d="M10 3l6 2.5v4.6c0 3.5-2.55 6.25-6 7.15-3.45-.9-6-3.65-6-7.15V5.5z"/>`,
  waterfall: `<path d="M4 4.5h12M4 9.5h12M4 14.5h12" opacity="0.35"/><path d="M7 3v14" stroke-width="2"/><rect x="10" y="5.5" width="5" height="2.5" rx="1" fill="currentColor" stroke="none"/><rect x="8.5" y="10.5" width="6.5" height="2.5" rx="1" fill="currentColor" stroke="none"/>`,
  skyPad: `<rect x="3" y="4.5" width="14" height="11" rx="2"/><circle cx="6.75" cy="8.25" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="8.25" r="1" fill="currentColor" stroke="none"/><circle cx="13.25" cy="8.25" r="1" fill="currentColor" stroke="none"/><circle cx="6.75" cy="11.75" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="11.75" r="1" fill="currentColor" stroke="none"/><circle cx="13.25" cy="11.75" r="1" fill="currentColor" stroke="none"/>`,
  swipe: `<path d="M6.5 7l-3 3 3 3M13.5 7l3 3-3 3M4 10h12"/>`,
  info: `<circle cx="10" cy="10" r="7.25"/><path d="M10 9v4.5"/><circle cx="10" cy="6.4" r="0.9" fill="currentColor" stroke="none"/>`,
  sidebar: `<rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M7.75 3.5v13"/>`,
  sidebarClose: `<rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M7.75 3.5v13M13 8l-2 2 2 2"/>`,
  home: `<path d="M3.5 9.25L10 3.75l6.5 5.5"/><path d="M5.5 8.5v7.25a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V8.5"/>`,
  duplicate: `<rect x="6.5" y="6.5" width="10" height="10" rx="1.75"/><path d="M13.5 6.5V5A1.5 1.5 0 0 0 12 3.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5"/><path d="M11.5 9.25v4.5M9.25 11.5h4.5"/>`,
  plusCol: `<rect x="3.5" y="4" width="6" height="12" rx="1.25"/><path d="M13.5 7v6M10.5 10h6"/>`,
  shiftUp: `<path d="M10 15.5V4.5M5.5 9L10 4.5 14.5 9"/>`,
  shiftDown: `<path d="M10 4.5v11M5.5 11L10 15.5 14.5 11"/>`,
  recordDot: `<circle cx="10" cy="10" r="5" fill="currentColor" stroke="none"/>`,
  rotatePhone: `<rect x="4.25" y="6.25" width="7" height="11" rx="1.6"/><path d="M7.25 15h1"/><path d="M13 4a4.75 4.75 0 0 1 4.25 4.75"/><path d="M15.25 7.25L17.25 9l1.5-2"/>`,
  star: `<polygon points="10,2.8 12.25,7.4 17.3,8.15 13.65,11.7 14.5,16.75 10,14.35 5.5,16.75 6.35,11.7 2.7,8.15 7.75,7.4"/>`,
  starFilled: `<polygon points="10,2.8 12.25,7.4 17.3,8.15 13.65,11.7 14.5,16.75 10,14.35 5.5,16.75 6.35,11.7 2.7,8.15 7.75,7.4" fill="currentColor"/>`,
  search: `<circle cx="9" cy="9" r="5.25"/><path d="M13 13l3.75 3.75"/>`,
  shuffle: `<path d="M14.5 4.5h2.5v2.5"/><path d="M3 5.5h3.2c1.4 0 2.5.7 3.5 2.2l2.6 4.1c1 1.5 2.1 2.2 3.5 2.2H17"/><path d="M14.5 15.5H17V13"/><path d="M17 5.5h-1.2c-1.4 0-2.5.7-3.5 2.2l-.6.9M7.3 11.4l-.6.9c-1 1.5-2.1 2.2-3.5 2.2H3"/>`,
  folderPlus: `<path d="M2.75 6.25A1.75 1.75 0 0 1 4.5 4.5h3.3l1.6 1.75h6.1A1.75 1.75 0 0 1 17.25 8v6.25A1.75 1.75 0 0 1 15.5 16h-11a1.75 1.75 0 0 1-1.75-1.75z"/><path d="M10 9v4M8 11h4"/>`,
  upload: `<path d="M10 13.5v-9M6.5 8L10 4.5 13.5 8"/><path d="M3.5 13v2a1.75 1.75 0 0 0 1.75 1.75h9.5A1.75 1.75 0 0 0 16.5 15v-2"/>`,
  uploadLine: `<path d="M10 13.5V4.5M6.5 8L10 4.5 13.5 8"/><path d="M4 15.5h12"/>`,
  spinner: `<circle cx="10" cy="10" r="7.25" stroke="currentColor" stroke-opacity="0.22" stroke-width="2"/><path d="M10 2.75a7.25 7.25 0 0 1 7.25 7.25" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  check: `<path d="M4.5 10.5l3.75 3.75L15.5 6.5"/>`,
  globe: `<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3a11 11 0 0 1 0 14M10 3a11 11 0 0 0 0 14"/>`,
  bolt: `<path d="M11 2.75L4.75 11h4.75l-.5 6.25L15.25 9H10.5z"/>`,
  shieldCheck: `<path d="M10 2.75l6 2.5v4.5c0 3.75-2.55 6.45-6 7.5-3.45-1.05-6-3.75-6-7.5v-4.5z"/><path d="M7.5 10.25l1.75 1.75 3.5-3.75"/>`,
  tuneToggle: `<path d="M3.5 6h13M3.5 14h13"/><circle cx="7.5" cy="6" r="1.9" fill="currentColor" stroke="none"/><circle cx="12.5" cy="14" r="1.9" fill="currentColor" stroke="none"/>`,
  sliderSingle: `<path d="M3.5 10h13"/><circle cx="11" cy="10" r="2" fill="currentColor" stroke="none"/>`,
  frame: `<rect x="3" y="4" width="14" height="12" rx="2"/>`,
  contrast: `<circle cx="10" cy="10" r="6.5"/><path d="M10 3.5v13" opacity="0.5"/>`,
  dotsFx: `<circle cx="6" cy="7" r="1.4" fill="currentColor" stroke="none"/><circle cx="13.5" cy="6.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="9.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="14.5" cy="14" r="1.2" fill="currentColor" stroke="none"/>`,
  circleDots: `<circle cx="10" cy="10" r="7"/><circle cx="10" cy="7" r="1.1" fill="currentColor" stroke="none"/><circle cx="10" cy="13" r="1.1" fill="currentColor" stroke="none"/>`,
  skyEmblem: `<polygon points="10,2 18,10 10,18 2,10"/><circle cx="10" cy="10" r="5.65"/>`,
  sparkleSingle: `<path d="M10 3l1.45 4.2L15.75 8.7l-4.3 1.45L10 14.45l-1.45-4.3L4.25 8.7l4.3-1.5z"/>`,
  shuffleAlt: `<path d="M14.5 4.5h3v3"/><path d="M3 15.5l14.5-11"/><path d="M17.5 12.5v3h-3"/><path d="M12.5 12.5l5 3"/><path d="M3 4.5l4.5 3.5"/>`
};

export const LAYER_BADGE_ICONS = {
  layerLine: `<line x1="2.5" y1="5.5" x2="13.5" y2="5.5"/><line x1="2.5" y1="10.5" x2="13.5" y2="10.5"/>`,
  layerCircle: `<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/>`,
  layerSquare: `<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/>`
};

/**
 * Create a sprite-backed <svg><use href="./icons/sprite.svg#icon-..." /></svg> element.
 */
export function createIconElement(name, size = 15, extraClass = '') {
  return svgUse(name, size, extraClass);
}

/**
 * Safely update a button's icon + plain text label using DOM nodes (zero innerHTML).
 */
export function setButtonIconText(btn, iconName, label = '', trailingIcon = null, size = 15) {
  if (!btn) return;
  if (typeof document === 'undefined' || typeof btn.replaceChildren !== 'function') {
    btn.textContent = label ? String(label) : '';
    return;
  }
  const nodes = [];
  if (iconName) nodes.push(createIconElement(iconName, size));
  if (label) {
    const span = document.createElement('span');
    span.className = 'btn-text';
    span.textContent = String(label);
    nodes.push(span);
  }
  if (trailingIcon) {
    nodes.push(createIconElement(trailingIcon, Math.max(12, size - 2), 'ui-icon-trailing'));
  }
  btn.replaceChildren(...nodes);
}
