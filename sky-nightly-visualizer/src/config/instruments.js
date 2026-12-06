/**
 * Built-in Sky Music Nightly Instrument Catalog (44 sampled folders + Aurora variants + Dynamic Aurora),
 * board shapes (3x5, 2x4, 2x3, 2x2), alias resolution, auto-stage stereo panning, & synth presets.
 */

export const CELLO_NOTE_LOOPS = [
  { start: 1.316893, end: 6.945374 },
  { start: 2.047982, end: 5.823878 },
  { start: 1.586145, end: 4.730658 },
  { start: 2.07932, end: 6.3861 },
  { start: 1.20161, end: 4.66068 },
  { start: 2.081111, end: 6.59288 },
  { start: 2.174354, end: 5.465873 },
  { start: 0.959569, end: 7.879841 },
  { start: 2.019206, end: 5.836417 },
  { start: 0.93839, end: 5.159524 },
  { start: 1.846032, end: 4.830068 },
  { start: 1.530317, end: 6.591746 },
  { start: 2.061814, end: 4.58839 },
  { start: 1.867506, end: 5.170454 },
  { start: 2.462744, end: 5.902925 }
];

export const AURORA_FILES_AH = [
  'C4-C.mp3', 'D4-B.mp3', 'E4-C.mp3', 'F4-A.mp3', 'G4-A.mp3',
  'A4-A.mp3', 'B4-C.mp3', 'C5-A.mp3', 'D5-C.mp3', 'E5-B.mp3',
  'F5-A.mp3', 'G5-A.mp3', 'A5-B.mp3', 'B5-A.mp3', 'C6-A.mp3'
];

export const AURORA_FILES_EH = [
  'C4-B.mp3', 'D4-A.mp3', 'E4-B.mp3', 'F4-B.mp3', 'G4-B.mp3',
  'A4-D.mp3', 'B4-A.mp3', 'C5-C.mp3', 'D5-D.mp3', 'E5-E.mp3',
  'F5-B.mp3', 'G5-B.mp3', 'A5-A.mp3', 'B5-A.mp3', 'C6-A.mp3'
];

export const AURORA_FILES_OO = [
  'C4-C.mp3', 'D4-C.mp3', 'E4-A.mp3', 'F4-B.mp3', 'G4-A.mp3',
  'A4-B.mp3', 'B4-B.mp3', 'C5-A.mp3', 'D5-A.mp3', 'E5-B.mp3',
  'F5-B.mp3', 'G5-B.mp3', 'A5-A.mp3', 'B5-A.mp3', 'C6-A.mp3'
];

function numericFiles(count) {
  return Array.from({ length: count }, (_, i) => `${i}.mp3`);
}

function inferShapeFromKeyCount(keyCount) {
  if (keyCount === 4) return '2x2';
  if (keyCount === 6) return '2x3';
  if (keyCount === 8) return '2x4';
  return '3x5';
}

const RAW_BUILTIN_INSTRUMENTS = [
  { id: 'GrandPiano', folder: 'GrandPiano', displayName: 'Grand Piano', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: null },
  { id: 'Piano', folder: 'Piano', displayName: 'Piano', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: null },
  { id: 'WinterPiano', folder: 'WinterPiano', displayName: 'Winter Piano', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 72, sustain: null },
  { id: 'Harp', folder: 'Harp', displayName: 'Harp', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'Guitar', folder: 'Guitar', displayName: 'Guitar', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'LightGuitar', folder: 'LightGuitar', displayName: 'Light Guitar', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: { release: 0.35, minLength: 0.1 } },
  { id: 'ToyUkulele', folder: 'ToyUkulele', displayName: 'Toy Ukulele', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'Contrabass', folder: 'Contrabass', displayName: 'Contrabass', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 24, sustain: null },
  { id: 'Violin', folder: 'Violin', displayName: 'Violin', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.32, minLength: 0.2 } },
  {
    id: 'Cello',
    folder: 'Cello',
    displayName: 'Cello',
    keyCount: 15,
    files: numericFiles(15),
    pitched: true,
    baseMidi: 36,
    sustain: {
      release: 0.3,
      minLength: 0.25,
      loopMode: 'loop-continuous',
      loopCrossfade: 0.08,
      noteLoops: CELLO_NOTE_LOOPS
    }
  },
  { id: 'Flute', folder: 'Flute', displayName: 'Flute', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.24, minLength: 0.18 } },
  { id: 'TransverseFlute', folder: 'TransverseFlute', displayName: 'Transverse Flute', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.28, minLength: 0.15 } },
  { id: 'Panflute', folder: 'Panflute', displayName: 'Panflute', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.24, minLength: 0.18 } },
  { id: 'Ocarina', folder: 'Ocarina', displayName: 'Ocarina', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.24, minLength: 0.18 } },
  { id: 'MantaOcarina', folder: 'MantaOcarina', displayName: 'Manta Ocarina', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.24, minLength: 0.18 } },
  { id: 'Horn', folder: 'Horn', displayName: 'Horn', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 36, sustain: { release: 0.24, minLength: 0.18 } },
  { id: 'Trumpet', folder: 'Trumpet', displayName: 'Trumpet', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.24, minLength: 0.18 } },
  { id: 'KrillHorn', folder: 'KrillHorn', displayName: 'Tuned Krill Horn', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 53, sustain: { release: 0.3, minLength: 0.2 } },
  { id: 'Saxophone', folder: 'Saxophone', displayName: 'Saxophone', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: { release: 0.28, minLength: 0.15 } },
  { id: 'Harmonica', folder: 'Harmonica', displayName: 'Harmonica', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: { release: 0.28, minLength: 0.15 } },
  {
    id: 'Aurora_Dyn',
    folder: 'Aurora',
    displayName: 'Aurora (Dynamic)',
    keyCount: 15,
    files: AURORA_FILES_AH,
    pitched: true,
    baseMidi: 60,
    isDynamicAurora: true,
    sustain: { release: 0.4, minLength: 0.15, loopMode: 'none' }
  },
  { id: 'Aurora', folder: 'Aurora', displayName: 'Aurora (Ah)', keyCount: 15, files: AURORA_FILES_AH, pitched: true, baseMidi: 60, sustain: { release: 0.4, minLength: 0.15, loopMode: 'none' } },
  { id: 'Aurora_Eh', folder: 'Aurora', displayName: 'Aurora (Eh)', keyCount: 15, files: AURORA_FILES_EH, pitched: true, baseMidi: 60, sustain: { release: 0.4, minLength: 0.15, loopMode: 'none' } },
  { id: 'Aurora_Oo', folder: 'Aurora', displayName: 'Aurora (Oo)', keyCount: 15, files: AURORA_FILES_OO, pitched: true, baseMidi: 60, sustain: { release: 0.4, minLength: 0.15, loopMode: 'none' } },
  { id: 'Kalimba', folder: 'Kalimba', displayName: 'Kalimba', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: null },
  { id: 'Pipa', folder: 'Pipa', displayName: 'Pipa', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'Xylophone', folder: 'Xylophone', displayName: 'Xylophone', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 72, sustain: null },
  { id: 'HandPan', folder: 'HandPan', displayName: 'HandPan', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 50, sustain: null },
  { id: 'TriumphHandPan', folder: 'TriumphHandPan', displayName: 'Triumph HandPan', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 50, sustain: null },
  { id: 'Bells', folder: 'Bells', displayName: 'Bells', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 60, sustain: null },
  { id: 'SmallBell', folder: 'SmallBell', displayName: 'Small Bell', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 60, sustain: null },
  { id: 'Drum', folder: 'Drum', displayName: 'Drum', keyCount: 8, files: numericFiles(8), pitched: false, baseMidi: 60, sustain: null },
  { id: 'DunDun', folder: 'DunDun', displayName: 'DunDun', keyCount: 8, files: numericFiles(8), pitched: false, baseMidi: 60, sustain: null },
  { id: 'Cymbals', folder: 'Cymbals', displayName: 'Cymbals', keyCount: 4, files: numericFiles(4), pitched: false, baseMidi: 60, sustain: null },
  { id: 'FortuneDrum', folder: 'FortuneDrum', displayName: 'Fortune Drum', keyCount: 4, files: numericFiles(4), pitched: false, baseMidi: 60, sustain: null },
  { id: 'SFX_BassSynth', folder: 'SFX_BassSynth', displayName: 'Bass Synth', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 36, sustain: null },
  { id: 'SFX_ChimeSynth', folder: 'SFX_ChimeSynth', displayName: 'Chime Synth', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 84, sustain: null },
  { id: 'SFX_SineSynth', folder: 'SFX_SineSynth', displayName: 'Sine Synth', keyCount: 8, files: numericFiles(8), pitched: true, baseMidi: 72, sustain: null },
  { id: 'SFX_Dance', folder: 'SFX_Dance', displayName: 'SFX Dance', keyCount: 6, files: numericFiles(6), pitched: false, baseMidi: 60, sustain: null },
  { id: 'SFX_TR-909', folder: 'SFX_TR-909', displayName: 'TR-909', keyCount: 8, files: numericFiles(8), pitched: false, baseMidi: 60, sustain: null },
  { id: 'SFX_BirdCall', folder: 'SFX_BirdCall', displayName: 'Bird Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: null },
  { id: 'SFX_CrabCall', folder: 'SFX_CrabCall', displayName: 'Crab Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 60, sustain: null },
  { id: 'SFX_FishCall', folder: 'SFX_FishCall', displayName: 'Fish Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'SFX_JellyCall', folder: 'SFX_JellyCall', displayName: 'Jelly Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'SFX_MantaCall', folder: 'SFX_MantaCall', displayName: 'Manta Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'SFX_MothCall', folder: 'SFX_MothCall', displayName: 'Moth Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null },
  { id: 'SFX_SpiritMantaCall', folder: 'SFX_SpiritMantaCall', displayName: 'Spirit Manta Call', keyCount: 15, files: numericFiles(15), pitched: true, baseMidi: 48, sustain: null }
];

export const KEY_SEMITONES_15 = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
export const KEY_SEMITONES_8 = [0, 2, 4, 5, 7, 9, 11, 12];
export const KEY_SEMITONES_BELLS = [0, 2, 7, 9, 12, 14, 19, 21];
export const KEY_SEMITONES_HANDPAN = [0, 7, 10, 12, 15, 17, 19, 22];
export const KEY_SEMITONES_KRILL = [0, 2, 4, 6, 7, 9, 11, 12];
export const KEY_SEMITONES_6 = [0, 2, 4, 5, 7, 9];
export const KEY_SEMITONES_4 = [0, 2, 4, 5];

function inferKeySemitones(item) {
  if (Array.isArray(item.keySemitones)) return item.keySemitones;
  if (item.id === 'Bells' || item.id === 'SmallBell') return KEY_SEMITONES_BELLS;
  if (item.id === 'HandPan' || item.id === 'TriumphHandPan') return KEY_SEMITONES_HANDPAN;
  if (item.id === 'KrillHorn') return KEY_SEMITONES_KRILL;
  if (item.keyCount === 4) return KEY_SEMITONES_4;
  if (item.keyCount === 6) return KEY_SEMITONES_6;
  if (item.keyCount === 8) return KEY_SEMITONES_8;
  return KEY_SEMITONES_15;
}

export const BUILTIN_INSTRUMENTS = RAW_BUILTIN_INSTRUMENTS.map((item) => ({
  ...item,
  shape: item.shape || inferShapeFromKeyCount(item.keyCount),
  keySemitones: inferKeySemitones(item)
}));

export const LEGACY_SYNTH_INSTRUMENTS = [
  'Lyre',
  'Zither',
  'Old-Zither',
  'MusicBox'
];

export const SKY_INSTRUMENTS = [
  ...BUILTIN_INSTRUMENTS.map((b) => b.id),
  ...LEGACY_SYNTH_INSTRUMENTS
];

export const BUILTIN_FOLDER_COUNT = 44;

export function normalizeInstrumentKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

const BUILTIN_BY_ID_LOWER = new Map();
const BUILTIN_BY_NORM = new Map();

for (const item of BUILTIN_INSTRUMENTS) {
  BUILTIN_BY_ID_LOWER.set(item.id.toLowerCase(), item);
  BUILTIN_BY_NORM.set(normalizeInstrumentKey(item.id), item);
  BUILTIN_BY_NORM.set(normalizeInstrumentKey(item.displayName), item);
}

export const INSTRUMENT_ALIASES = {
  electricguitar: 'LightGuitar',
  triumphviolin: 'Violin',
  voice: 'Aurora',
  auroraah: 'Aurora',
  auroraeh: 'Aurora_Eh',
  auroraoo: 'Aurora_Oo',
  auroradyn: 'Aurora_Dyn',
  auroradynamic: 'Aurora_Dyn',
  ukulele: 'ToyUkulele',
  bugle: 'Horn',
  handpan: 'HandPan',
  triumphhandpan: 'TriumphHandPan',
  krillhorn: 'KrillHorn',
  sfxkrillhorn: 'KrillHorn',
  tunedkrillhorn: 'KrillHorn',
  smallbell: 'SmallBell',
  fortunedrum: 'FortuneDrum',
  transverseflute: 'TransverseFlute',
  tr909: 'SFX_TR-909',
  sfxtr909: 'SFX_TR-909',
  basssynth: 'SFX_BassSynth',
  chimesynth: 'SFX_ChimeSynth',
  sinesynth: 'SFX_SineSynth',
  birdcall: 'SFX_BirdCall',
  crabcall: 'SFX_CrabCall',
  dance: 'SFX_Dance',
  fishcall: 'SFX_FishCall',
  jellycall: 'SFX_JellyCall',
  mantacall: 'SFX_MantaCall',
  mothcall: 'SFX_MothCall',
  spiritmantacall: 'SFX_SpiritMantaCall'
};

export function resolveBuiltinInstrument(name) {
  if (!name) return null;
  const lower = String(name).trim().toLowerCase();
  if (BUILTIN_BY_ID_LOWER.has(lower)) {
    return BUILTIN_BY_ID_LOWER.get(lower);
  }
  const norm = normalizeInstrumentKey(name);
  if (BUILTIN_BY_NORM.has(norm)) {
    return BUILTIN_BY_NORM.get(norm);
  }
  const aliasTarget = INSTRUMENT_ALIASES[norm];
  if (aliasTarget) {
    return BUILTIN_BY_ID_LOWER.get(aliasTarget.toLowerCase()) || null;
  }
  return null;
}

/**
 * Return the canonical untranslated English Sky display name for an instrument ID/alias.
 */
export function getInstrumentDisplayName(name) {
  const builtin = resolveBuiltinInstrument(name);
  if (builtin) return builtin.displayName;
  const clean = String(name || 'Grand Piano').trim();
  return clean || 'Grand Piano';
}

const RANGE_NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const RANGE_PITCH_OFFSETS = {
  C: 0, Db: 1, 'C#': 1, D: 2, Eb: 3, 'D#': 3, E: 4, F: 5,
  Gb: 6, 'F#': 6, G: 7, Ab: 8, 'G#': 8, A: 9, Bb: 10, 'A#': 10, B: 11
};

function formatMidiNote(midi) {
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  const oct = Math.floor(m / 12) - 1;
  return `${RANGE_NOTE_NAMES[m % 12]}${oct}`;
}

/**
 * Compute playable note range label (e.g. "C4 – C6") for a Sky instrument at a given pitch.
 */
export function getLayerPitchRangeLabel(instName, pitchName = 'C') {
  const builtin = resolveBuiltinInstrument(instName);
  if (builtin && !builtin.pitched) return 'Percussion / Unpitched';
  const baseMidi = builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[String(instName || '').toLowerCase()] ?? 60);
  const scale = builtin?.keySemitones || KEY_SEMITONES_15;
  const semi = RANGE_PITCH_OFFSETS[pitchName] ?? 0;
  const low = baseMidi + semi + (scale[0] || 0);
  const high = baseMidi + semi + (scale[scale.length - 1] || 24);
  return `${formatMidiNote(low)} – ${formatMidiNote(high)}`;
}

/**
 * Compute gentle symmetrical stereo pan (-65..+65) for orchestral ensemble separation.
 */
export function computeAutoStagePan(layerIndex, totalLayers) {
  if (totalLayers <= 1) return 0;
  if (totalLayers === 2) return layerIndex === 0 ? -24 : 24;
  // Layer 0 stays near center/lead, alternating L/R outwards up to ±60
  if (layerIndex === 0) return 0;
  const side = layerIndex % 2 === 1 ? -1 : 1;
  const ring = Math.ceil(layerIndex / 2);
  const maxRing = Math.ceil((totalLayers - 1) / 2);
  const spread = Math.round((ring / Math.max(1, maxRing)) * 56);
  return Math.max(-65, Math.min(65, side * spread));
}

export const SUSTAINABLE_INSTRUMENTS = new Set([
  'violin', 'triumphviolin', 'cello',
  'flute', 'transverseflute', 'panflute', 'ocarina', 'mantaocarina',
  'horn', 'bugle', 'trumpet', 'krillhorn',
  'lightguitar', 'electricguitar',
  'aurora', 'aurora_eh', 'aurora_oo', 'aurora_dyn', 'voice',
  'organ', 'saxophone', 'clarinet', 'harmonica', 'accordion'
]);

export function isInstrumentSustainable(name) {
  if (!name) return false;
  const lower = String(name).trim().toLowerCase();
  if (SUSTAINABLE_INSTRUMENTS.has(lower)) return true;
  const norm = normalizeInstrumentKey(name);
  if (SUSTAINABLE_INSTRUMENTS.has(norm)) return true;
  const builtin = resolveBuiltinInstrument(name);
  return Boolean(builtin && builtin.sustain);
}

export const INSTRUMENT_BASE_MIDI = {
  grandpiano: 60,
  piano: 60,
  winterpiano: 72,
  harp: 48,
  lyre: 60,
  zither: 60,
  'old-zither': 60,
  kalimba: 60,
  pipa: 48,
  musicbox: 72,
  xylophone: 72,
  bells: 60,
  smallbell: 60,
  handpan: 50,
  triumphhandpan: 50,
  guitar: 48,
  acousticguitar: 48,
  classicguitar: 48,
  lightguitar: 48,
  ukulele: 48,
  toyukulele: 48,
  electricguitar: 48,
  contrabass: 24,
  cello: 36,
  horn: 36,
  bugle: 36,
  trumpet: 60,
  krillhorn: 53,
  drum: 60,
  dundun: 60,
  cymbals: 60,
  fortunedrum: 60,
  flute: 60,
  transverseflute: 60,
  panflute: 60,
  ocarina: 60,
  mantaocarina: 60,
  violin: 60,
  triumphviolin: 60,
  aurora: 60,
  aurora_eh: 60,
  aurora_oo: 60,
  aurora_dyn: 60,
  voice: 60,
  organ: 60,
  saxophone: 48,
  clarinet: 60,
  harmonica: 60,
  accordion: 60,
  sfx_basssynth: 36,
  sfx_chimesynth: 84,
  sfx_sinesynth: 72,
  sfx_birdcall: 60,
  sfx_crabcall: 60,
  sfx_dance: 60,
  'sfx_tr-909': 60,
  sfx_fishcall: 48,
  sfx_jellycall: 48,
  sfx_mantacall: 48,
  sfx_mothcall: 48,
  sfx_spiritmantacall: 48
};

// Empirically measured RMS dBFS from assets/Raw sounds.wav (44.1 kHz, 0ms aligned)
export const INSTRUMENT_RMS_DB = {
  aurora: -12.74,
  aurora_eh: -12.71,
  aurora_oo: -12.61,
  aurora_dyn: -12.69,
  bells: -27.45,
  cello: -11.16,
  contrabass: -16.51,
  drum: -29.93,
  dundun: -25.18,
  flute: -23.08,
  fortunedrum: -12.16,
  grandpiano: -19.02,
  guitar: -20.22,
  handpan: -22.34,
  harmonica: -12.27,
  harp: -19.72,
  horn: -23.74,
  kalimba: -12.21,
  krillhorn: -14.08,
  lightguitar: -13.31,
  mantaocarina: -13.50,
  ocarina: -15.74,
  panflute: -17.86,
  piano: -19.29,
  pipa: -25.57,
  saxophone: -11.83,
  smallbell: -15.05,
  toyukulele: -21.60,
  transverseflute: -12.72,
  triumphhandpan: -13.13,
  trumpet: -23.58,
  violin: -17.42,
  winterpiano: -24.51,
  xylophone: -28.81,
  sfx_basssynth: -16.36,
  sfx_birdcall: -22.62,
  sfx_chimesynth: -24.89,
  sfx_crabcall: -12.65,
  sfx_dance: -14.82,
  sfx_fishcall: -24.45,
  sfx_jellycall: -19.06,
  sfx_mantacall: -20.76,
  sfx_mothcall: -19.82,
  sfx_sinesynth: -14.14,
  sfx_spiritmantacall: -23.01,
  'sfx_tr-909': -16.66
};

export function recommendInstrumentVolume(instName, targetRmsDb = -18.0, baseVol = 90) {
  const builtin = resolveBuiltinInstrument(instName);
  const key = builtin ? builtin.id.toLowerCase() : String(instName || '').trim().toLowerCase();
  const rmsDb = INSTRUMENT_RMS_DB[key];
  if (!Number.isFinite(rmsDb)) return Math.max(35, Math.min(100, Math.round(baseVol)));
  const gainDb = targetRmsDb - rmsDb;
  const scaled = baseVol * Math.pow(10, (gainDb * 0.6) / 20);
  return Math.max(35, Math.min(100, Math.round(scaled)));
}

const SUSTAINED_TIMBRES = {
  violin: { family: 'violin', attack: 0.065, release: 0.14, level: 0.34, cutoff: 2800, vibRate: 5.2, vibDepthCents: 11, vibDelay: 0.18 },
  cello: { family: 'cello', attack: 0.085, release: 0.16, level: 0.42, cutoff: 1350, vibRate: 4.6, vibDepthCents: 9, vibDelay: 0.20 },
  woodwind: { family: 'woodwind', attack: 0.055, release: 0.11, level: 0.38, cutoff: 3200, vibRate: 5.0, vibDepthCents: 8, vibDelay: 0.18 },
  brass: { family: 'brass', attack: 0.045, release: 0.10, level: 0.36, cutoff: 2600, vibRate: 4.8, vibDepthCents: 6, vibDelay: 0.22 },
  vocal: { family: 'vocal', attack: 0.12, release: 0.22, level: 0.38, cutoff: 2200, vibRate: 4.4, vibDepthCents: 7, vibDelay: 0.22 }
};

export function getSustainedTimbreConfig(instKey) {
  if (instKey.includes('violin')) return SUSTAINED_TIMBRES.violin;
  if (instKey.includes('cello')) return SUSTAINED_TIMBRES.cello;
  if (instKey.includes('flute') || instKey.includes('ocarina') || instKey.includes('clarinet')) {
    return SUSTAINED_TIMBRES.woodwind;
  }
  if (instKey.includes('horn') || instKey.includes('bugle') || instKey.includes('trumpet') || instKey.includes('saxophone')) {
    return SUSTAINED_TIMBRES.brass;
  }
  return SUSTAINED_TIMBRES.vocal;
}

export function getPluckedTimbreFamily(instKey) {
  if (instKey.includes('bass') || instKey.includes('cello') || instKey.includes('horn') || instKey.includes('bugle')) {
    return 'bass';
  }
  if (instKey.includes('musicbox') || instKey.includes('kalimba') || instKey.includes('bell') || instKey.includes('xylophone') || instKey.includes('handpan')) {
    return 'bell';
  }
  if (instKey.includes('guitar') || instKey.includes('ukulele') || instKey.includes('harp') || instKey.includes('lyre') || instKey.includes('pipa') || instKey.includes('zither')) {
    return 'guitar';
  }
  return 'piano';
}
