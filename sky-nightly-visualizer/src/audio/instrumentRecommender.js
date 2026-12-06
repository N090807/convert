/**
 * Smart Sky Instrument (+ Multi-Pitch) Recommender.
 * Analyzes each layer's actually played Sky keys, sustain ratio, register, and timbre family
 * to recommend alternate instruments that remain 100% playable (no key folding) and 100% in tune.
 * On multi-pitch sheets, also searches all 12 pitches (C..B) to find exact concert-pitch matches
 * across non-standard baseMidi instruments (e.g. KrillHorn F3=53, HandPan D3=50, 15-key C=24..84).
 *
 * Pure module — zero DOM dependencies (100% Node-testable).
 */

import { PITCH_OFFSETS } from '../config/skyConstants.js';
import {
  BUILTIN_INSTRUMENTS,
  getInstrumentDisplayName,
  resolveBuiltinInstrument
} from '../config/instruments.js';

export const PITCH_NAMES_ORDER = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const CALL_SFX_RE = /^SFX_.*Call$/i;

const FAMILY_MAP = {
  GrandPiano: 'keys',
  Piano: 'keys',
  WinterPiano: 'keys',
  Harp: 'plucked',
  Guitar: 'plucked',
  LightGuitar: 'plucked',
  ToyUkulele: 'plucked',
  Pipa: 'plucked',
  Kalimba: 'plucked',
  Xylophone: 'bell',
  Bells: 'bell',
  SmallBell: 'bell',
  HandPan: 'bell',
  TriumphHandPan: 'bell',
  Contrabass: 'bowed',
  Cello: 'bowed',
  Violin: 'bowed',
  Flute: 'wind',
  TransverseFlute: 'wind',
  Panflute: 'wind',
  Ocarina: 'wind',
  MantaOcarina: 'wind',
  Horn: 'wind',
  Trumpet: 'wind',
  KrillHorn: 'wind',
  Saxophone: 'wind',
  Harmonica: 'wind',
  Aurora_Dyn: 'vocal',
  Aurora: 'vocal',
  Aurora_Eh: 'vocal',
  Aurora_Oo: 'vocal',
  SFX_BassSynth: 'synth',
  SFX_ChimeSynth: 'synth',
  SFX_SineSynth: 'synth'
};

const COMPLEMENTARY_PAIRS = new Set([
  'keys:plucked', 'plucked:keys',
  'keys:bowed', 'bowed:keys',
  'keys:bell', 'bell:keys',
  'plucked:bell', 'bell:plucked',
  'bowed:wind', 'wind:bowed',
  'bowed:vocal', 'vocal:bowed',
  'wind:vocal', 'vocal:wind',
  'keys:wind', 'wind:keys',
  'synth:keys', 'keys:synth',
  'synth:bell', 'bell:synth'
]);

function getInstrumentFamily(id) {
  return FAMILY_MAP[id] || 'plucked';
}

function getCanonicalPitchName(pitchName, fallback = 'C') {
  const semi = PITCH_OFFSETS[pitchName];
  if (semi !== undefined) return PITCH_NAMES_ORDER[((semi % 12) + 12) % 12];
  const fb = PITCH_OFFSETS[fallback] ?? 0;
  return PITCH_NAMES_ORDER[((fb % 12) + 12) % 12];
}

/**
 * Determine whether a song uses independent per-layer pitches (multi-pitch / Free Pitch sheet).
 * @param {object} song
 * @returns {boolean}
 */
export function isSongMultiPitch(song) {
  if (!song || !Array.isArray(song.layers) || song.layers.length === 0) return false;
  const rootCanon = getCanonicalPitchName(song.pitch || 'C');
  const pitchSet = new Set();
  for (let i = 0; i < song.layers.length; i++) {
    const l = song.layers[i];
    if (!l || l.pitched === false) continue;
    const p = getCanonicalPitchName(l.pitch || rootCanon, rootCanon);
    pitchSet.add(p);
    if (p !== rootCanon) return true;
  }
  return pitchSet.size > 1;
}

/**
 * Summarize the actual note keys and sustain profile used by `layerIndex`.
 * @param {object} song
 * @param {number} layerIndex
 */
export function analyzeLayerNoteProfile(song, layerIndex) {
  const layer = song?.layers?.[layerIndex];
  if (!layer) return null;
  const usedKeys = new Set();
  let noteCount = 0;
  let heldCount = 0;
  let maxKeyUsed = 0;

  if (Array.isArray(song.notes) && song.notes.length > 0) {
    for (let i = 0; i < song.notes.length; i++) {
      const n = song.notes[i];
      if (n.layer !== layerIndex) continue;
      noteCount++;
      const k = Number(n.key) || 0;
      usedKeys.add(k);
      if (k > maxKeyUsed) maxKeyUsed = k;
      if (n.isHeld || (n.durationMs || 0) >= 150) heldCount++;
    }
  } else if (Array.isArray(layer.notes)) {
    for (let i = 0; i < layer.notes.length; i++) {
      const n = layer.notes[i];
      noteCount++;
      const k = Number(n.key) || 0;
      usedKeys.add(k);
      if (k > maxKeyUsed) maxKeyUsed = k;
      if ((n.holdCols || 1) >= 2) heldCount++;
    }
  } else {
    noteCount = Number(layer.noteCount) || 0;
    heldCount = Number(layer.heldCount) || 0;
    maxKeyUsed = Number(layer.maxKeyUsed) || 0;
  }

  const heldRatio = noteCount > 0
    ? heldCount / noteCount
    : (layer.sustainEnabled ? 0.45 : 0);

  return {
    usedKeys,
    noteCount,
    heldCount,
    heldRatio,
    maxKeyUsed,
    isMultiPitch: isSongMultiPitch(song),
    role: layer.midiSource?.role || ''
  };
}

function checkConstantPitchDelta(curSpec, curSemi, candSpec, candSemi, usedKeys) {
  const curScale = curSpec.keySemitones;
  const candScale = candSpec.keySemitones;
  if (!usedKeys || usedKeys.size === 0) {
    // Empty / Free Play layer: require identical interval layout for the available keys
    const len = Math.min(curScale.length, candScale.length);
    if (candSpec.keyCount < curSpec.keyCount) return null;
    const delta = (candSpec.baseMidi + candSemi) - (curSpec.baseMidi + curSemi);
    if (delta !== 0 && delta !== 12 && delta !== -12) return null;
    for (let k = 0; k < len; k++) {
      if (candScale[k] !== curScale[k]) return null;
    }
    return delta;
  }

  let commonDelta = null;
  for (const k of usedKeys) {
    if (k < 0 || k >= candScale.length) return null;
    const curOff = k < curScale.length ? curScale[k] : curScale[k % curScale.length];
    const origMidi = curSpec.baseMidi + curSemi + curOff;
    const candMidi = candSpec.baseMidi + candSemi + candScale[k];
    const d = candMidi - origMidi;
    if (commonDelta === null) {
      if (d !== 0 && d !== 12 && d !== -12) return null;
      commonDelta = d;
    } else if (d !== commonDelta) {
      return null;
    }
  }
  return commonDelta;
}

/**
 * Recommend alternate Sky instruments (and exact matching pitch on multi-pitch sheets)
 * for a given layer based on its actual played keys, sustain articulation, register, and timbre family.
 *
 * @param {object} song
 * @param {number} layerIndex
 * @param {number} limit
 * @returns {Array<{
 *   id: string,
 *   displayName: string,
 *   suggestedPitch: string,
 *   pitchChanged: boolean,
 *   octaveShift: number,
 *   sustain: boolean,
 *   reasonLabel: string,
 *   score: number
 * }>}
 */
export function recommendInstrumentsForLayer(song, layerIndex, limit = 6) {
  const layer = song?.layers?.[layerIndex];
  if (!layer) return [];

  const curSpec = resolveBuiltinInstrument(layer.name) || resolveBuiltinInstrument('GrandPiano');
  if (!curSpec) return [];

  const profile = analyzeLayerNoteProfile(song, layerIndex);
  const { usedKeys, maxKeyUsed, heldRatio, isMultiPitch, role } = profile;
  const curPitch = getCanonicalPitchName(layer.pitch || song.pitch || 'C', song.pitch || 'C');
  const curSemi = PITCH_OFFSETS[curPitch] ?? 0;

  // Unpitched percussion recommendations
  if (!curSpec.pitched) {
    const percOut = [];
    for (const cand of BUILTIN_INSTRUMENTS) {
      if (cand.pitched || cand.id === curSpec.id) continue;
      const fitsAllKeys = usedKeys.size === 0 ? cand.keyCount >= curSpec.keyCount : maxKeyUsed < cand.keyCount;
      const dist = Math.abs(cand.keyCount - curSpec.keyCount);
      const score = (fitsAllKeys ? 60 : 20) - dist * 5;
      percOut.push({
        id: cand.id,
        displayName: getInstrumentDisplayName(cand.id),
        suggestedPitch: curPitch,
        pitchChanged: false,
        octaveShift: 0,
        sustain: false,
        reasonLabel: fitsAllKeys ? `Đủ ${cand.keyCount} phím gõ` : `Gọn ${cand.keyCount} phím`,
        score
      });
    }
    percOut.sort((a, b) => (b.score - a.score) || a.displayName.localeCompare(b.displayName));
    return percOut.slice(0, limit);
  }

  const curIsCallSfx = CALL_SFX_RE.test(curSpec.id);
  const curFamily = getInstrumentFamily(curSpec.id);
  const scored = [];
  const pitchesToTry = isMultiPitch
    ? [curSemi, ...Array.from({ length: 12 }, (_, i) => i).filter((p) => p !== curSemi)]
    : [curSemi];

  for (const cand of BUILTIN_INSTRUMENTS) {
    if (!cand.pitched || cand.id === curSpec.id) continue;
    if (!curIsCallSfx && CALL_SFX_RE.test(cand.id)) continue;
    // Skip redundant static Aurora variants in recommendations when Aurora_Dyn is available
    if ((cand.id === 'Aurora_Eh' || cand.id === 'Aurora_Oo') && !curSpec.id.startsWith('Aurora')) {
      continue;
    }
    if (usedKeys.size > 0 && cand.keyCount <= maxKeyUsed) continue;

    let bestPitchSemi = null;
    let bestDelta = null;
    let bestPitchBonus = -Infinity;

    for (let pi = 0; pi < pitchesToTry.length; pi++) {
      const p = pitchesToTry[pi];
      const delta = checkConstantPitchDelta(curSpec, curSemi, cand, p, usedKeys);
      if (delta === null) continue;
      // Prefer exact unison (delta === 0) over ±1 octave, and prefer keeping same pitch when tied
      const pBonus = (delta === 0 ? 40 : 22) + (p === curSemi ? 3 : 0);
      if (pBonus > bestPitchBonus) {
        bestPitchBonus = pBonus;
        bestPitchSemi = p;
        bestDelta = delta;
      }
    }

    if (bestPitchSemi === null) continue;

    const candFamily = getInstrumentFamily(cand.id);
    const candSustain = Boolean(cand.sustain);
    let score = bestPitchBonus;

    // Articulation / sustain compatibility
    if (heldRatio >= 0.22) {
      score += candSustain ? 28 : -8;
    } else if (heldRatio >= 0.08) {
      score += candSustain ? 13 : 10;
    } else {
      score += candSustain ? -4 : 22;
    }

    // Timbre family affinity
    if (candFamily === curFamily) {
      score += 18;
    } else if (COMPLEMENTARY_PAIRS.has(`${curFamily}:${candFamily}`)) {
      score += 10;
    }

    // Slight role-specific boosts
    if (role === 'bass' && cand.baseMidi <= 48) score += 12;
    if (role === 'melody' && cand.baseMidi >= 48 && cand.baseMidi <= 72) score += 8;
    if (cand.id === 'Aurora_Dyn' && heldRatio >= 0.22) score += 5;
    if (cand.id === 'SFX_SineSynth' || cand.id === 'SFX_ChimeSynth' || cand.id === 'SFX_BassSynth') {
      score -= 6;
    }

    const suggestedPitch = PITCH_NAMES_ORDER[bestPitchSemi] || curPitch;
    const pitchChanged = suggestedPitch !== curPitch;
    const octaveShift = Math.round(bestDelta / 12);

    const tags = [];
    if (pitchChanged) {
      tags.push(`Tông ${suggestedPitch}`);
    }
    if (octaveShift === 0) tags.push('Cùng tầm âm');
    else if (octaveShift === -1) tags.push('Ấm hơn 1 quãng');
    else if (octaveShift === 1) tags.push('Sáng hơn 1 quãng');

    if (heldRatio >= 0.22 && candSustain) tags.push('Ngân mượt');
    else if (candFamily === curFamily) tags.push('Cùng họ âm');
    else if (candSustain && !curSpec.sustain) tags.push('Có kéo ngân');
    else if (!candSustain && curSpec.sustain) tags.push('Sắc nét');

    scored.push({
      id: cand.id,
      displayName: getInstrumentDisplayName(cand.id),
      suggestedPitch,
      pitchChanged,
      octaveShift,
      sustain: candSustain,
      reasonLabel: tags.slice(0, 2).join(' · '),
      score
    });
  }

  scored.sort((a, b) => (b.score - a.score) || a.displayName.localeCompare(b.displayName));
  return scored.slice(0, limit);
}
