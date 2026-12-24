/**
 * Sky Music Nightly (Specy/genshin-music) conventions, timing & QWERTY keymap constants.
 */

export const PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const PITCH_OFFSETS = {
  C: 0,
  Db: 1,
  'C#': 1,
  D: 2,
  Eb: 3,
  'D#': 3,
  E: 4,
  F: 5,
  Gb: 6,
  'F#': 6,
  G: 7,
  Ab: 8,
  'G#': 8,
  A: 9,
  Bb: 10,
  'A#': 10,
  B: 11
};

// C-major 15-key Sky scale semitone offsets from key 0 (C)
export const KEY_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];

// Authentic Sky: Children of the Light 15-key geometric symbols
// Columns 0, 2, 4 = circle; columns 1, 3 = diamond; octave roots (0, 7, 14) = root (diamond + inscribed circle)
export const KEY_SHAPES = [
  'root', 'diamond', 'circle', 'diamond', 'circle',
  'circle', 'diamond', 'root', 'diamond', 'circle',
  'circle', 'diamond', 'circle', 'diamond', 'root'
];

// Tempo changer divisors from Sky Music Nightly
export const TEMPO_DIVISORS = [1, 2, 4, 8];

// Physical 3x5 computer keyboard mappings (row-major: keys 0..14)
export const KEYBOARD_LAYOUTS = {
  yuiop: {
    id: 'yuiop',
    label: 'Y U I O P / H J K L ; / N M , . / (Mặc định)',
    shortHint: 'Y–P · H–; · N–/',
    codes: [
      'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP',
      'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon',
      'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'
    ],
    labels: [
      'Y', 'U', 'I', 'O', 'P',
      'H', 'J', 'K', 'L', ';',
      'N', 'M', ',', '.', '/'
    ]
  },
  qwert: {
    id: 'qwert',
    label: 'Q W E R T / A S D F G / Z X C V B',
    shortHint: 'Q–T · A–G · Z–B',
    codes: [
      'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT',
      'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG',
      'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB'
    ],
    labels: [
      'Q', 'W', 'E', 'R', 'T',
      'A', 'S', 'D', 'F', 'G',
      'Z', 'X', 'C', 'V', 'B'
    ]
  }
};

for (const layout of Object.values(KEYBOARD_LAYOUTS)) {
  layout.codeToKey = new Map(layout.codes.map((code, idx) => [code, idx]));
}

export function getKeyboardLayout(layoutId = 'yuiop') {
  return KEYBOARD_LAYOUTS[layoutId] || KEYBOARD_LAYOUTS.yuiop;
}

export const QWERTY_CODES = KEYBOARD_LAYOUTS.yuiop.codes;
export const QWERTY_LABELS = KEYBOARD_LAYOUTS.yuiop.labels;
export const QWERTY_CODE_TO_KEY = KEYBOARD_LAYOUTS.yuiop.codeToKey;

// Visualizer & Audio timing constants
export const APPROACH_MS = 650;
export const HIT_FADE_MS = 420;
export const ACTIVITY_LOOKBACK_MS = 650;
export const ACTIVITY_LOOKAHEAD_MS = 900;
export const MIN_HELD_DURATION_MS = 150;
export const DEFAULT_LIVE_HOLD_MS = 1200;
export const LAYER_VOL_MAX = 400;
export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5];

export const CONCERT_TUNINGS = [432, 440, 444];

export const REVERB_PRESETS = {
  off: { id: 'off', label: 'Tắt tiếng vang', duration: 1.0, decay: 3.0, damp: 0.5, defaultWet: 0 },
  prairie: { id: 'prairie', label: 'Thảo nguyên (Sáng)', duration: 1.5, decay: 3.1, damp: 0.35, defaultWet: 24 },
  forest: { id: 'forest', label: 'Rừng ẩn (Ấm)', duration: 2.2, decay: 2.6, damp: 0.62, defaultWet: 30 },
  valley: { id: 'valley', label: 'Đền thung lũng (Vang vừa)', duration: 3.8, decay: 1.85, damp: 0.50, defaultWet: 44 },
  vault: { id: 'vault', label: 'Tháp cổ (Vang sâu)', duration: 4.8, decay: 1.45, damp: 0.45, defaultWet: 52 },
  sanctuary: { id: 'sanctuary', label: 'Thánh đường lớn (Vang rộng)', duration: 6.8, decay: 1.28, damp: 0.38, shimmer: true, defaultWet: 56 }
};

export const SKY_THEMES = {
  night: {
    id: 'night',
    label: 'Starlight Night (Mặc định)',
    bgTop: '#132044',
    bgMid: '#0c1429',
    bgDeep: '#050814',
    showStars: true,
    fireflyRgb: '253, 224, 71',
    starRgb: '186, 230, 253'
  },
  sunset: {
    id: 'sunset',
    label: 'Valley Sunset (Hoàng hôn)',
    bgTop: '#4c1d4b',
    bgMid: '#2a1333',
    bgDeep: '#12081c',
    showStars: true,
    fireflyRgb: '251, 146, 60',
    starRgb: '253, 186, 116'
  },
  forest: {
    id: 'forest',
    label: 'Hidden Forest (Rừng đêm)',
    bgTop: '#0f3338',
    bgMid: '#091f26',
    bgDeep: '#040e14',
    showStars: true,
    fireflyRgb: '110, 231, 183',
    starRgb: '167, 243, 208'
  },
  eden: {
    id: 'eden',
    label: 'Eden Dusk (Đỏ thẫm)',
    bgTop: '#3f1525',
    bgMid: '#1f0b18',
    bgDeep: '#09040a',
    showStars: true,
    fireflyRgb: '251, 113, 133',
    starRgb: '254, 205, 211'
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Borealis (Cực quang)',
    bgTop: '#0b3b49',
    bgMid: '#0b1d3a',
    bgDeep: '#030816',
    showStars: true,
    fireflyRgb: '52, 211, 153',
    starRgb: '165, 243, 252'
  },
  sakura: {
    id: 'sakura',
    label: 'Sakura Night (Hoa anh đào)',
    bgTop: '#4a1d42',
    bgMid: '#24112e',
    bgDeep: '#0c0615',
    showStars: true,
    fireflyRgb: '249, 168, 212',
    starRgb: '252, 231, 243'
  },
  cyber: {
    id: 'cyber',
    label: 'Cyber Neon (Đêm Neon)',
    bgTop: '#24104f',
    bgMid: '#120a2c',
    bgDeep: '#050312',
    showStars: true,
    fireflyRgb: '56, 189, 248',
    starRgb: '192, 132, 252'
  },
  custom: {
    id: 'custom',
    label: 'Tự chọn màu',
    bgTop: '#132044',
    bgMid: '#0c1429',
    bgDeep: '#050814',
    showStars: true,
    fireflyRgb: '253, 224, 71',
    starRgb: '186, 230, 253'
  },
  'chroma-green': {
    id: 'chroma-green',
    label: 'Phông xanh tách nền',
    bgTop: '#00b140',
    bgMid: '#00b140',
    bgDeep: '#00b140',
    showStars: false,
    fireflyRgb: '253, 224, 71',
    starRgb: '186, 230, 253'
  },
  'oled-black': {
    id: 'oled-black',
    label: 'Đen tuyền',
    bgTop: '#000000',
    bgMid: '#000000',
    bgDeep: '#000000',
    showStars: false,
    fireflyRgb: '253, 224, 71',
    starRgb: '186, 230, 253'
  }
};

export const BG_EFFECT_MODES = {
  stars: { id: 'stars', label: 'Sao đêm & Đom đóm' },
  aurora: { id: 'aurora', label: 'Cực quang' },
  sakura: { id: 'sakura', label: 'Hoa anh đào' },
  meteor: { id: 'meteor', label: 'Sao băng' },
  rain: { id: 'rain', label: 'Mưa ánh sáng' },
  snow: { id: 'snow', label: 'Tuyết rơi' },
  orbs: { id: 'orbs', label: 'Vòng sáng nhịp nhạc' },
  sunbeams: { id: 'sunbeams', label: 'Tia nắng & Sương mây' },
  cosmos: { id: 'cosmos', label: 'Bầu trời cực quang & sao băng' },
  none: { id: 'none', label: 'Tắt hiệu ứng động' }
};

export const VIDEO_RESOLUTIONS = {
  '480p': { id: '480p', label: '480p SD', shortSide: 480, bitrate: 3_500_000, ultraBitrate: 6_000_000 },
  '720p': { id: '720p', label: '720p HD', shortSide: 720, bitrate: 6_500_000, ultraBitrate: 12_000_000 },
  '1080p': { id: '1080p', label: '1080p FHD', shortSide: 1080, bitrate: 10_000_000, ultraBitrate: 24_000_000 },
  '1440p': { id: '1440p', label: '1440p 2K', shortSide: 1440, bitrate: 18_000_000, ultraBitrate: 45_000_000 },
  '2160p': { id: '2160p', label: '2160p 4K', shortSide: 2160, bitrate: 40_000_000, ultraBitrate: 80_000_000 }
};

/**
 * Format milliseconds as m:ss.
 * @param {number} ms
 * @returns {string}
 */
export function formatTime(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

/**
 * Create a built-in hybrid v5 demo skysheet showcasing multi-layer sustain notes.
 * @returns {object[]}
 */
export function createDemoSkysheet() {
  const bpm = 120;
  const beatMs = 60000 / bpm; // 500ms per column
  const startOffset = 200;

  // Helper: map Sky key 0..14 to MIDI in C4 (60)
  const toMidi = (base, k) => base + KEY_SEMITONES[k];

  const violinCols = [
    [0, 7, 4], [4, 9, 2], [6, 11, 2], [8, 12, 4],
    [12, 11, 2], [14, 9, 2], [16, 7, 6], [22, 6, 2], [24, 4, 6]
  ];
  const celloCols = [
    [0, 0, 8], [8, 3, 8], [16, 4, 8], [24, 0, 8]
  ];
  const fluteCols = [
    [8, 14, 4], [12, 12, 4], [16, 11, 4], [20, 12, 4], [24, 7, 6]
  ];
  const harpCols = [
    [0, 0, 1], [1, 2, 1], [2, 4, 1], [3, 7, 1],
    [4, 4, 1], [5, 7, 1], [6, 9, 1], [7, 7, 1],
    [8, 3, 1], [9, 5, 1], [10, 7, 1], [11, 10, 1],
    [12, 7, 1], [13, 10, 1], [14, 12, 1], [15, 10, 1],
    [16, 4, 1], [17, 6, 1], [18, 8, 1], [19, 11, 1],
    [20, 8, 1], [21, 11, 1], [22, 13, 1], [23, 11, 1],
    [24, 0, 1], [25, 2, 1], [26, 4, 1], [27, 7, 1], [28, 14, 2]
  ];

  const songNotes = [];
  const appendNotes = (layerNum, entries) => {
    const prefix = layerNum === 1 ? '1' : String(layerNum);
    for (const [col, key] of entries) {
      songNotes.push({
        time: Math.round(startOffset + col * beatMs),
        key: `${prefix}Key${key}`
      });
    }
  };
  appendNotes(1, violinCols);
  appendNotes(2, celloCols);
  appendNotes(3, fluteCols);
  appendNotes(4, harpCols);
  songNotes.sort((a, b) => a.time - b.time);

  return [{
    name: 'Nocturne of Sustain (Demo v5)',
    bpm,
    pitch: 'C',
    reverb: true,
    instruments: [
      { name: 'Violin', volume: 100, pitch: 'C', visible: true, icon: 'border', alias: 'Violin', muted: false },
      { name: 'Cello', volume: 95, pitch: 'C', visible: true, icon: 'line', alias: 'Cello', muted: false },
      { name: 'Flute', volume: 85, pitch: 'C', visible: true, icon: 'circle', alias: 'Flute', muted: false },
      { name: 'Harp', volume: 80, pitch: 'C', visible: true, icon: 'border', alias: 'Harp', muted: false }
    ],
    tracks: [
      { instrument: { name: 'Violin' }, notes: violinCols.map(([c, k, d]) => [c, toMidi(60, k), d]) },
      { instrument: { name: 'Cello' }, notes: celloCols.map(([c, k, d]) => [c, toMidi(36, k), d]) },
      { instrument: { name: 'Flute' }, notes: fluteCols.map(([c, k, d]) => [c, toMidi(60, k), d]) },
      { instrument: { name: 'Harp' }, notes: harpCols.map(([c, k, d]) => [c, toMidi(48, k), d]) }
    ],
    songNotes
  }];
}

/**
 * Create a 1-layer interactive Free Play skysheet so beginners can play immediately without loading a file.
 * @param {string} instrumentName
 * @returns {object[]}
 */
export function createFreePlaySkysheet(instrumentName = 'GrandPiano') {
  return [{
    name: 'Đánh đàn tự do',
    bpm: 120,
    pitch: 'C',
    reverb: true,
    isFreePlay: true,
    instruments: [
      {
        name: instrumentName,
        volume: 100,
        pitch: 'C',
        visible: true,
        icon: 'border',
        alias: instrumentName,
        muted: false
      }
    ],
    songNotes: []
  }];
}
