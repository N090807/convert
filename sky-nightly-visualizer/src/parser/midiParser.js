/**
 * Professional Standard MIDI File (.mid / .midi, Format 0 & 1) -> Hybrid v3+v5 Skysheet Engine
 * + Synchronized Lyrics (.lrc) Parser.
 *
 * Core capabilities:
 * - Multi-point Tempo Map (0xFF 0x51), Time Signature (0xFF 0x58), Velocity, CC64 Sustain Pedal + re-strike cutoff
 * - Adaptive Multi-Divisor Column Grid (TEMPO_DIVISORS = [1, 2, 4, 8]) keeping median quantization error <= 10ms
 * - 3 Modes:
 *   1. `1pitch` (In-Game Sky): weighted root pitch, Viterbi phrase-octave shifting, harmonic-cost anti-clash solver
 *   2. `free`   (Full Chromatic): exact Set-Cover chromatic decomposition (0 pitch error, optional Soft/Forte split)
 *   3. `solo`   (Solo 15-Key): Skyline melody + strong-beat bass, polyphony cap & <60ms repeat filter
 * - Full Hybrid v3+v5 output (tracks + columnTempos + columns hex bitmask + instruments + songNotes)
 */

import { KEY_SEMITONES, PITCH_OFFSETS, TEMPO_DIVISORS } from '../config/skyConstants.js';
import {
  INSTRUMENT_BASE_MIDI,
  getInstrumentDisplayName,
  recommendInstrumentVolume,
  resolveBuiltinInstrument
} from '../config/instruments.js';
import { midiToSkyKey } from './skysheetParser.js';
import { convertMidiClassicWithReport } from './midiStyleClassic.js';
import { MIDI_CONVERSION_STYLES, parseLrc, findActiveLyric } from './midiStyleMeta.js';

export { MIDI_CONVERSION_STYLES, parseLrc, findActiveLyric };

const PITCH_NAMES_BY_SEMITONE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SKY_MAJOR_INTERVALS = new Set([0, 2, 4, 5, 7, 9, 11]);
const VITERBI_SHIFTS = [-36, -24, -12, 0, 12, 24, 36];
const ICONS = ['border', 'line', 'circle'];

const BOWED_FALLBACK_LADDER = [
  'Contrabass',
  'Cello',
  'Violin',
  'WinterPiano',
  'SFX_ChimeSynth',
  'SFX_BassSynth'
];

const WIND_VOCAL_FALLBACK_LADDER = [
  'Contrabass',
  'Horn',
  'Saxophone',
  'Flute',
  'WinterPiano',
  'SFX_ChimeSynth',
  'SFX_BassSynth'
];

const PLUCKED_KEY_FALLBACK_LADDER = [
  'Contrabass',
  'Harp',
  'GrandPiano',
  'WinterPiano',
  'SFX_ChimeSynth',
  'SFX_BassSynth'
];

const BOWED_INST_SET = new Set(['Violin', 'Cello']);
const WIND_VOCAL_INST_SET = new Set([
  'Flute', 'TransverseFlute', 'Panflute', 'Ocarina', 'MantaOcarina',
  'Aurora', 'Aurora_Eh', 'Aurora_Oo', 'Aurora_Dyn',
  'Trumpet', 'Horn', 'Saxophone', 'Harmonica', 'KrillHorn', 'LightGuitar'
]);

function getTimbreFamily(instId) {
  if (BOWED_INST_SET.has(instId)) return 'bowed';
  if (WIND_VOCAL_INST_SET.has(instId)) return 'wind';
  return 'plucked';
}

function getFallbackLadder(instId) {
  const fam = getTimbreFamily(instId);
  if (fam === 'bowed') return BOWED_FALLBACK_LADDER;
  if (fam === 'wind') return WIND_VOCAL_FALLBACK_LADDER;
  return PLUCKED_KEY_FALLBACK_LADDER;
}

function chooseLowerHandInstrument(upperInstId, lowMedianMidi, rootSemi = 0) {
  const rel = lowMedianMidi - rootSemi;
  const fam = getTimbreFamily(upperInstId);
  if (fam === 'bowed') {
    return rel < 42 ? 'Contrabass' : 'Cello';
  }
  if (fam === 'wind') {
    if (rel < 42) return 'Contrabass';
    return rel < 54 ? 'Horn' : 'Saxophone';
  }
  if (rel < 44) return 'Contrabass';
  if (upperInstId === 'WinterPiano') return 'GrandPiano';
  if (upperInstId === 'Harp' && rel < 50) return 'Contrabass';
  return 'Harp';
}

const CORE_PIANO_REGISTER_IDS = new Set(['GrandPiano', 'Piano', 'WinterPiano', 'Harp']);
const CORE_BOWED_REGISTER_IDS = new Set(['Violin', 'Cello', 'Contrabass']);
const CORE_WIND_REGISTER_IDS = new Set([
  'Flute', 'TransverseFlute', 'Panflute', 'Ocarina', 'MantaOcarina', 'Trumpet', 'Horn', 'Saxophone'
]);

/**
 * Pitch-aware Sky instrument register matching for 1-Pitch mode.
 * When rootPitch shifts an instrument's actual sounding range up (e.g. pitch A = +9 semitones),
 * picks a same-timbre-family 15-key Sky sibling if doing so substantially reduces out-of-range notes.
 */
function adaptInstrumentToRootPitch(spec, notes, rootSemi, hasUserOverride) {
  if (hasUserOverride || !spec || !spec.pitched || spec.keyCount < 15 || !notes || notes.length < 8) {
    return { spec, adapted: false };
  }

  let siblings = null;
  let minTriggerOutRatio = 0.32;
  if (CORE_PIANO_REGISTER_IDS.has(spec.id)) {
    siblings = ['Contrabass', 'Harp', 'GrandPiano', 'WinterPiano'];
  } else if (CORE_BOWED_REGISTER_IDS.has(spec.id)) {
    siblings = ['Contrabass', 'Cello', 'Violin'];
  } else if (CORE_WIND_REGISTER_IDS.has(spec.id)) {
    siblings = ['Horn', 'Saxophone', 'Flute'];
  } else if (getTimbreFamily(spec.id) === 'plucked') {
    siblings = ['Contrabass', 'Harp', 'GrandPiano', 'WinterPiano'];
    minTriggerOutRatio = 0.48;
  }
  if (!siblings) return { spec, adapted: false };

  const measureOverflow = (candSpec) => {
    const lo = candSpec.baseMidi + rootSemi + candSpec.keySemitones[0];
    const hi = candSpec.baseMidi + rootSemi + candSpec.keySemitones[candSpec.keySemitones.length - 1];
    let outCount = 0;
    let totalDist = 0;
    for (let i = 0; i < notes.length; i++) {
      const m = notes[i].midi;
      if (m < lo) {
        outCount++;
        totalDist += lo - m;
      } else if (m > hi) {
        outCount++;
        totalDist += m - hi;
      }
    }
    return { outRatio: outCount / notes.length, totalDist };
  };

  const orig = measureOverflow(spec);
  if (orig.outRatio <= minTriggerOutRatio) {
    return { spec, adapted: false };
  }

  let bestSpec = spec;
  let bestOutRatio = orig.outRatio;
  let bestDist = orig.totalDist;

  for (let i = 0; i < siblings.length; i++) {
    const sibId = siblings[i];
    if (sibId === spec.id) continue;
    const cand = getInstrumentSpec(sibId);
    if (!cand.pitched || cand.keyCount < 15) continue;
    const m = measureOverflow(cand);
    if (m.outRatio < bestOutRatio - 0.01 || (Math.abs(m.outRatio - bestOutRatio) <= 0.01 && m.totalDist < bestDist)) {
      bestSpec = cand;
      bestOutRatio = m.outRatio;
      bestDist = m.totalDist;
    }
  }

  if (bestSpec.id !== spec.id && bestOutRatio <= orig.outRatio - 0.22) {
    return { spec: bestSpec, adapted: true };
  }
  return { spec, adapted: false };
}

/**
 * Semantic GM Channel 10 percussion mapper -> Sky drum key index + priority.
 * Priority: Kick (4) > Snare/Crash/Ride (3) > Tom/Clap/Bongo (2) > Hi-Hat/Shaker (1).
 */
export function mapGmDrumToSkyKey(midi, keyCount = 8) {
  const m = Math.round(midi);
  let k8 = 1;
  let priority = 1;
  if (m === 35 || m === 36) {
    k8 = 0; priority = 4; // Bass Drum / Kick
  } else if (m === 41 || m === 43 || m === 45) {
    k8 = 1; priority = 2; // Low Toms
  } else if (m === 38 || m === 40) {
    k8 = 2; priority = 3; // Snare
  } else if (m === 37 || m === 39) {
    k8 = 3; priority = 2; // Side Stick / Clap
  } else if (m === 47 || m === 48) {
    k8 = 4; priority = 2; // Mid Toms
  } else if (m === 42 || m === 44 || m === 69 || m === 70 || m === 82) {
    k8 = 5; priority = 1; // Closed Hi-Hat / Pedal Hat / Shaker
  } else if (m === 50 || (m >= 60 && m <= 66)) {
    k8 = 6; priority = 2; // High Tom / Bongos / Congas / Timbales
  } else if (m === 46 || m === 49 || (m >= 51 && m <= 59)) {
    k8 = 7; priority = 3; // Open Hi-Hat / Crash / Ride / Cymbal
  } else {
    const fallbackKeys = [1, 3, 4, 6];
    k8 = fallbackKeys[((m % 4) + 4) % 4];
    priority = 1;
  }

  let keyIdx = k8;
  if (keyCount <= 4) {
    keyIdx = Math.min(keyCount - 1, Math.floor(k8 / 2));
  } else if (keyCount === 6) {
    const map6 = [0, 1, 2, 3, 4, 5, 4, 5];
    keyIdx = map6[k8];
  } else if (keyCount < 8) {
    keyIdx = Math.min(keyCount - 1, Math.floor((k8 * keyCount) / 8));
  } else {
    keyIdx = Math.min(keyCount - 1, k8);
  }
  return { keyIdx, priority };
}

function buildPercussionEntries(tnotes, spec) {
  const byCol = new Map();
  for (let i = 0; i < tnotes.length; i++) {
    const n = tnotes[i];
    const { keyIdx, priority } = mapGmDrumToSkyKey(n.midi, spec.keyCount);
    if (!byCol.has(n.col)) byCol.set(n.col, new Map());
    const colMap = byCol.get(n.col);
    const prev = colMap.get(keyIdx);
    const vel = n.velocity ?? 80;
    if (!prev || priority > prev.priority || (priority === prev.priority && vel > prev.velocity)) {
      colMap.set(keyIdx, { keyIdx, priority, velocity: vel });
    }
  }
  const rawEntries = [];
  for (const [col, colMap] of byCol.entries()) {
    const picked = [...colMap.values()]
      .sort((a, b) => (b.priority - a.priority) || (b.velocity - a.velocity) || (a.keyIdx - b.keyIdx))
      .slice(0, 2);
    for (let i = 0; i < picked.length; i++) {
      rawEntries.push([col, skyKeyToMidi(picked[i].keyIdx, spec, 0), 1, false]);
    }
  }
  return dedupAndTrimOverlaps(rawEntries, false);
}

export function encodeV3Layers(layerIndices) {
  const unique = [...new Set(layerIndices)].filter((i) => Number.isInteger(i) && i >= 0).sort((a, b) => a - b);
  if (unique.length === 0) return '0';
  const chunks = new Array(Math.floor(unique[unique.length - 1] / 4) + 1).fill(0);
  for (let i = 0; i < unique.length; i++) {
    const idx = unique[i];
    chunks[Math.floor(idx / 4)] |= 1 << (idx % 4);
  }
  return chunks.map((v) => v.toString(16)).join('');
}

export function mapGmProgramToSkyInstrument(program, channel) {
  if (channel === 9) return 'Drum';
  if (program <= 3) return 'GrandPiano';
  if (program <= 5) return 'WinterPiano';
  if (program <= 7) return 'Piano';
  if (program >= 8 && program <= 11) return 'Kalimba';
  if (program >= 12 && program <= 13) return 'Xylophone';
  if (program === 14 || program === 112) return 'SmallBell';
  if (program === 15 || program === 107) return 'Pipa';
  if (program >= 16 && program <= 20) return 'Aurora';
  if (program >= 21 && program <= 23) return 'Harmonica';
  if (program === 24) return 'ToyUkulele';
  if (program === 25) return 'Guitar';
  if (program >= 26 && program <= 31) return 'LightGuitar';
  if (program >= 32 && program <= 39) return 'Contrabass';
  if (program === 40 || program === 41 || program === 110) return 'Violin';
  if (program >= 42 && program <= 43) return 'Cello';
  if (program >= 44 && program <= 46) return 'Harp';
  if (program === 47 || program >= 115) return 'Drum';
  if (program >= 48 && program <= 51) return 'Violin';
  if (program >= 52 && program <= 54) return 'Aurora';
  if (program === 56 || program === 59) return 'Trumpet';
  if (program === 57 || program === 58 || program === 60 || program === 61) return 'Horn';
  if (program >= 64 && program <= 67) return 'Saxophone';
  if (program >= 68 && program <= 71) return 'Ocarina';
  if (program === 72 || program === 73) return 'TransverseFlute';
  if (program === 74) return 'Flute';
  if (program === 75 || program === 76) return 'Panflute';
  if (program >= 77 && program <= 79) return 'MantaOcarina';
  if (program >= 80 && program <= 87) return 'Flute';
  if (program >= 88 && program <= 95) return 'Aurora';
  if (program >= 104 && program <= 106) return 'Pipa';
  if (program >= 108 && program <= 111) return 'HandPan';
  if (program === 113 || program === 114) return 'HandPan';
  return 'GrandPiano';
}

function readAscii(view, offset, len) {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function readVlq(view, state) {
  let val = 0;
  for (let i = 0; i < 4; i++) {
    if (state.pos >= state.end) break;
    const b = view.getUint8(state.pos++);
    val = (val << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return val;
}

function getInstrumentSpec(instName) {
  const builtin = resolveBuiltinInstrument(instName) || resolveBuiltinInstrument('GrandPiano');
  return {
    id: builtin ? builtin.id : 'GrandPiano',
    baseMidi: builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[(instName || '').toLowerCase()] ?? 60),
    keyCount: builtin ? builtin.keyCount : 15,
    pitched: builtin ? builtin.pitched : true,
    sustain: Boolean(builtin && builtin.sustain),
    keySemitones: (builtin && builtin.keySemitones) ? builtin.keySemitones : KEY_SEMITONES
  };
}

function skyKeyToMidi(keyIdx, spec, pitchSemi) {
  const effPitch = spec.pitched ? pitchSemi : 0;
  const clamped = Math.max(0, Math.min(spec.keySemitones.length - 1, keyIdx));
  return spec.baseMidi + effPitch + spec.keySemitones[clamped];
}

function midiToSkyKeyWithError(midi, spec, pitchSemi) {
  const effPitch = spec.pitched ? pitchSemi : 0;
  const k = midiToSkyKey(midi, spec.baseMidi, effPitch, spec.keySemitones);
  const actual = spec.baseMidi + effPitch + spec.keySemitones[k];
  return { keyIdx: k, actualMidi: actual, err: midi - actual };
}

function signNum(v) {
  return v > 0 ? 1 : (v < 0 ? -1 : 0);
}

// Generic track/instrument names that must NEVER override a real MIDI filename as song title
const GENERIC_TRACK_NAME_RE = /^(?:(?:acoustic|bright|electric|grand|upright|honky[- ]?tonk|nylon|steel|clean|overdriven|distortion|synth|bowed|warm|halo|sweep)\s+)?(?:piano|keyboard|keys?|harp|guitar|violin|cello|flute|horn|drum|drums|percussion|bass|strings?|synth|pad|lead|voice|vocal|choir|organ|bell|bells|kalimba|ukulele|pipa|guzheng|ocarina|panflute|saxophone|sax|trumpet|clarinet|oboe|music\s*box|right\s*hand|left\s*hand|rh|lh|melody|chords?|accompaniment|tempo|conductor|master|untitled|midi(?:\s*song)?|track\s*\d+|ch(?:annel)?\s*\d+|part\s*\d+|inst(?:rument)?\s*\d+)(?:\s*\d+)?$/i;

function isGenericMidiTrackTitle(txt) {
  const s = String(txt || '').trim();
  if (!s || s.length <= 1) return true;
  if (GENERIC_TRACK_NAME_RE.test(s)) return true;
  if (resolveBuiltinInstrument(s)) return true;
  return false;
}

/**
 * Low-level binary SMF parser with CC64 Sustain Pedal simulation and multi-point tempo map.
 */
export function parseMidiBinary(arrayBuffer, fileName = 'MIDI Song', opts = {}) {
  const usePedal = opts.usePedal !== false;
  const maxPedalMs = Number.isFinite(opts.maxPedalMs) ? opts.maxPedalMs : 2500;

  const view = new DataView(arrayBuffer);
  if (view.byteLength < 14 || readAscii(view, 0, 4) !== 'MThd') {
    throw new Error('Không phải tệp Standard MIDI (.mid) hợp lệ.');
  }

  const headerLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  const isSmpte = (division & 0x8000) !== 0;
  let ticksPerBeat = 480;
  if (isSmpte) {
    const fpsRaw = (division >> 8) & 0xff;
    const fps = fpsRaw >= 128 ? -(fpsRaw - 256) : fpsRaw;
    const sub = division & 0xff;
    ticksPerBeat = Math.max(1, Math.round((fps === 29 ? 29.97 : fps) * sub * 0.5));
  } else {
    ticksPerBeat = Math.max(1, division);
  }

  let offset = 8 + headerLen;
  const tempoEvents = [{ tick: 0, usPerBeat: 500000 }];
  const timeSignatures = [];
  const keySignatures = [];
  const rawBuckets = new Map();
  let songName = String(fileName || 'MIDI Song').replace(/\.(mid|midi)$/i, '').trim() || 'MIDI Song';
  let hasPedalEvents = false;
  let maxTickSeen = 0;

  const decoder = new TextDecoder('utf-8', { fatal: false });

  for (let t = 0; t < numTracks && offset + 8 <= view.byteLength; t++) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLen = view.getUint32(offset + 4, false);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(view.byteLength, chunkStart + chunkLen);
    offset = chunkEnd;
    if (chunkId !== 'MTrk') continue;

    const reader = { pos: chunkStart, end: chunkEnd };
    let tick = 0;
    let runningStatus = 0;
    let trackTitle = '';
    let track0CandidateName = '';
    let trackNoteCount = 0;
    const channelPrograms = new Int16Array(16).fill(0);
    const pedalDown = new Uint8Array(16);
    const activeNotes = new Map();
    const pedalHeld = Array.from({ length: 16 }, () => []);

    const emitNote = (ch, midi, startTick, endTick, velocity, program, pedalExtended, releaseTick = null) => {
      trackNoteCount++;
      const bucketId = `${t}:${ch}`;
      let bucket = rawBuckets.get(bucketId);
      if (!bucket) {
        bucket = {
          id: bucketId,
          trackIdx: t,
          channel: ch,
          program,
          name: trackTitle,
          notes: []
        };
        rawBuckets.set(bucketId, bucket);
      } else if (trackTitle && !bucket.name) {
        bucket.name = trackTitle;
      }
      bucket.notes.push({
        startTick,
        endTick: Math.max(startTick + 1, endTick),
        releaseTick: releaseTick !== null ? Math.max(startTick + 1, releaseTick) : Math.max(startTick + 1, endTick),
        midi,
        velocity,
        channel: ch,
        trackId: bucketId,
        pedalExtended
      });
    };

    const closePedalForKey = (ch, midi, closeTick) => {
      const held = pedalHeld[ch];
      if (held.length === 0) return;
      const keep = [];
      for (let i = 0; i < held.length; i++) {
        const h = held[i];
        if (h.midi === midi) {
          emitNote(ch, midi, h.startTick, closeTick, h.velocity, h.program, true, h.releaseTick);
        } else {
          keep.push(h);
        }
      }
      pedalHeld[ch] = keep;
    };

    const releaseAllPedal = (ch, closeTick) => {
      const held = pedalHeld[ch];
      for (let i = 0; i < held.length; i++) {
        const h = held[i];
        emitNote(ch, h.midi, h.startTick, closeTick, h.velocity, h.program, true, h.releaseTick);
      }
      pedalHeld[ch] = [];
    };

    while (reader.pos < reader.end) {
      const delta = readVlq(view, reader);
      tick += delta;
      if (tick > maxTickSeen) maxTickSeen = tick;
      if (reader.pos >= reader.end) break;

      let status = view.getUint8(reader.pos);
      if (status < 0x80) {
        status = runningStatus;
      } else {
        reader.pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        if (reader.pos >= reader.end) break;
        const metaType = view.getUint8(reader.pos++);
        const metaLen = readVlq(view, reader);
        const dataEnd = Math.min(reader.end, reader.pos + metaLen);
        if (metaType === 0x51 && metaLen === 3 && reader.pos + 3 <= reader.end) {
          const usPerBeat =
            (view.getUint8(reader.pos) << 16) |
            (view.getUint8(reader.pos + 1) << 8) |
            view.getUint8(reader.pos + 2);
          if (usPerBeat > 0) tempoEvents.push({ tick, usPerBeat });
        } else if (metaType === 0x58 && metaLen >= 2 && reader.pos + 2 <= reader.end) {
          const num = view.getUint8(reader.pos);
          const denPow = view.getUint8(reader.pos + 1);
          if (num > 0 && denPow <= 6) {
            timeSignatures.push({ tick, num, den: 1 << denPow });
          }
        } else if (metaType === 0x59 && metaLen >= 2 && reader.pos + 2 <= reader.end) {
          const sfRaw = view.getUint8(reader.pos);
          const sf = sfRaw >= 128 ? sfRaw - 256 : sfRaw;
          const isMinor = view.getUint8(reader.pos + 1) === 1;
          if (sf >= -7 && sf <= 7) {
            const majorSemi = ((sf * 7) % 12 + 12) % 12;
            keySignatures.push({ tick, sf, isMinor, majorSemi });
          }
        } else if (metaType === 0x03 && metaLen > 0) {
          const bytes = new Uint8Array(arrayBuffer, reader.pos, dataEnd - reader.pos);
          const txt = decoder.decode(bytes).replace(/\0/g, '').trim();
          if (txt) {
            if (!trackTitle) trackTitle = txt;
            if (t === 0 && !track0CandidateName && txt.length > 1) {
              track0CandidateName = txt;
            }
          }
        }
        reader.pos = dataEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const syxLen = readVlq(view, reader);
        reader.pos = Math.min(reader.end, reader.pos + syxLen);
        continue;
      }

      const type = status & 0xf0;
      const ch = status & 0x0f;

      if (type === 0xc0 || type === 0xd0) {
        if (reader.pos >= reader.end) break;
        const p1 = view.getUint8(reader.pos++);
        if (type === 0xc0) channelPrograms[ch] = p1;
      } else if (type === 0x80 || type === 0x90 || type === 0xa0 || type === 0xb0 || type === 0xe0) {
        if (reader.pos + 1 >= reader.end) break;
        const d1 = view.getUint8(reader.pos++);
        const d2 = view.getUint8(reader.pos++);

        if (type === 0xb0 && d1 === 64) {
          hasPedalEvents = true;
          if (usePedal) {
            const down = d2 >= 64 ? 1 : 0;
            if (pedalDown[ch] && !down) releaseAllPedal(ch, tick);
            pedalDown[ch] = down;
          }
        } else if (type === 0x90 && d2 > 0) {
          const key = `${ch}:${d1}`;
          if (usePedal) closePedalForKey(ch, d1, tick);
          const prevStack = activeNotes.get(key);
          if (prevStack && prevStack.length > 0) {
            const prev = prevStack.shift();
            emitNote(ch, d1, prev.startTick, tick, prev.velocity, prev.program, false);
          }
          if (!activeNotes.has(key)) activeNotes.set(key, []);
          activeNotes.get(key).push({ startTick: tick, velocity: d2, program: channelPrograms[ch] });
        } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
          const key = `${ch}:${d1}`;
          const stack = activeNotes.get(key);
          if (stack && stack.length > 0) {
            const started = stack.shift();
            if (usePedal && pedalDown[ch]) {
              pedalHeld[ch].push({
                midi: d1,
                startTick: started.startTick,
                releaseTick: tick,
                velocity: started.velocity,
                program: started.program
              });
            } else {
              emitNote(ch, d1, started.startTick, tick, started.velocity, started.program, false);
            }
          }
        }
      } else {
        break;
      }
    }

    for (const [key, stack] of activeNotes.entries()) {
      const [chStr, midiStr] = key.split(':');
      const ch = Number(chStr);
      const midi = Number(midiStr);
      for (const started of stack) {
        emitNote(ch, midi, started.startTick, Math.max(started.startTick + ticksPerBeat, tick), started.velocity, started.program, false);
      }
    }
    for (let ch = 0; ch < 16; ch++) releaseAllPedal(ch, tick);

    // Only adopt Track 0 FF 03 meta text as song title if Track 0 is a pure conductor track (0 notes)
    // and its text is not a generic instrument/track label (e.g. "Piano", "Track 1").
    if (t === 0 && trackNoteCount === 0 && track0CandidateName && !isGenericMidiTrackTitle(track0CandidateName)) {
      songName = track0CandidateName;
    }
  }

  // Build deduplicated tempo timeline
  tempoEvents.sort((a, b) => a.tick - b.tick);
  const dedupTempos = [];
  for (let i = 0; i < tempoEvents.length; i++) {
    const ev = tempoEvents[i];
    if (dedupTempos.length > 0 && dedupTempos[dedupTempos.length - 1].tick === ev.tick) {
      dedupTempos[dedupTempos.length - 1] = ev;
    } else {
      dedupTempos.push(ev);
    }
  }

  const tempoTimeline = [];
  let accumMs = 0;
  let prevTick = 0;
  let prevUs = dedupTempos[0].usPerBeat;
  for (let i = 0; i < dedupTempos.length; i++) {
    const ev = dedupTempos[i];
    if (ev.tick > prevTick) {
      accumMs += ((ev.tick - prevTick) / ticksPerBeat) * (prevUs / 1000);
      prevTick = ev.tick;
    }
    prevUs = ev.usPerBeat;
    tempoTimeline.push({ tick: ev.tick, ms: accumMs, usPerBeat: prevUs });
  }

  const tickToMs = (tk) => {
    let lo = 0;
    let hi = tempoTimeline.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (tempoTimeline[mid].tick <= tk) lo = mid;
      else hi = mid - 1;
    }
    const seg = tempoTimeline[lo];
    return seg.ms + ((tk - seg.tick) / ticksPerBeat) * (seg.usPerBeat / 1000);
  };

  // Weighted dominant BPM
  const bpmWeights = new Map();
  for (let i = 0; i < tempoTimeline.length; i++) {
    const seg = tempoTimeline[i];
    const nextMs = i + 1 < tempoTimeline.length
      ? tempoTimeline[i + 1].ms
      : tickToMs(Math.max(maxTickSeen, seg.tick + ticksPerBeat));
    const dur = Math.max(1, nextMs - seg.ms);
    const bpmInt = Math.max(30, Math.min(480, Math.round(60000000 / seg.usPerBeat)));
    bpmWeights.set(bpmInt, (bpmWeights.get(bpmInt) || 0) + dur);
  }
  let dominantBpm = 120;
  let bestW = -1;
  for (const [b, w] of bpmWeights.entries()) {
    if (w > bestW) {
      bestW = w;
      dominantBpm = b;
    }
  }

  const tracks = [];
  const allNotes = [];
  let maxEndMs = 0;

  for (const bucket of rawBuckets.values()) {
    if (bucket.notes.length === 0) continue;
    const suggestedInstrument = mapGmProgramToSkyInstrument(bucket.program, bucket.channel);
    const notes = [];
    let minMidi = 127;
    let maxMidi = 0;

    for (let i = 0; i < bucket.notes.length; i++) {
      const n = bucket.notes[i];
      const startMs = tickToMs(n.startTick);
      let endMs = tickToMs(n.endTick);
      const releaseMs = tickToMs(n.releaseTick ?? n.endTick);
      const rawDurMs = endMs - startMs;
      const keyDurMs = Math.max(1, releaseMs - startMs);
      // Drop DAW micro-glitches (<20ms with near-zero velocity)
      if (rawDurMs < 20 && n.velocity <= 6) continue;
      if (n.pedalExtended && rawDurMs > maxPedalMs) {
        endMs = startMs + maxPedalMs;
      }
      if (endMs <= startMs + 25) endMs = startMs + 60;
      if (endMs > maxEndMs) maxEndMs = endMs;
      if (n.midi < minMidi) minMidi = n.midi;
      if (n.midi > maxMidi) maxMidi = n.midi;

      const item = {
        startMs,
        endMs,
        durMs: endMs - startMs,
        keyDurMs,
        midi: n.midi,
        velocity: n.velocity,
        channel: n.channel,
        trackId: bucket.id,
        pedalExtended: n.pedalExtended
      };
      notes.push(item);
      allNotes.push(item);
    }

    if (notes.length === 0) continue;
    notes.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));
    tracks.push({
      id: bucket.id,
      trackIdx: bucket.trackIdx,
      channel: bucket.channel,
      program: bucket.program,
      name: bucket.name || `Track ${bucket.trackIdx + 1} (Ch ${bucket.channel + 1})`,
      suggestedInstrument,
      noteCount: notes.length,
      minMidi,
      maxMidi,
      notes
    });
  }

  if (tracks.length === 0) {
    throw new Error('Tệp MIDI không chứa nốt nhạc nào.');
  }

  tracks.sort((a, b) => (b.noteCount - a.noteCount) || (a.trackIdx - b.trackIdx));
  allNotes.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));

  timeSignatures.sort((a, b) => a.tick - b.tick);
  keySignatures.sort((a, b) => a.tick - b.tick);

  return {
    songName,
    ticksPerBeat,
    dominantBpm,
    tempoChangeCount: dedupTempos.length,
    tempoTimeline,
    timeSignatures,
    keySignatures,
    hasPedalEvents,
    durationMs: Math.round(maxEndMs),
    tracks,
    notes: allNotes
  };
}

function normalizeBaseBpm(rawBpm) {
  let bpm = Number(rawBpm) > 0 ? Number(rawBpm) : 120;
  while (bpm < 80) bpm *= 2;
  while (bpm > 300) bpm *= 0.5;
  return Math.max(60, Math.min(320, Math.round(bpm)));
}

function lookupLocalBpm(tempoTimeline, absMs, fallbackBpm) {
  if (!tempoTimeline || tempoTimeline.length === 0) return fallbackBpm;
  let lo = 0;
  let hi = tempoTimeline.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (tempoTimeline[mid].ms <= absMs) lo = mid;
    else hi = mid - 1;
  }
  const us = tempoTimeline[lo]?.usPerBeat || 500000;
  return Math.max(30, Math.min(480, 60000000 / us));
}

function buildAdaptiveGrid(notes, dominantBpm, tolMs = 18.0, minSubstepMs = 45.0, gridMeta = {}) {
  const rawBaseBpm = normalizeBaseBpm(dominantBpm);
  const tempoTimeline = Array.isArray(gridMeta?.tempoTimeline) ? gridMeta.tempoTimeline : [];
  const timeSignatures = Array.isArray(gridMeta?.timeSignatures) ? gridMeta.timeSignatures : [];

  if (!notes || notes.length === 0) {
    const beatMs = 60000 / rawBaseBpm;
    return {
      bpm: rawBaseBpm,
      columnTempos: [0],
      colTimesMs: [0, beatMs],
      quantizedNotes: [],
      medianErrorMs: 0,
      p95ErrorMs: 0,
      isTripletGrid: false
    };
  }

  let minStart = Infinity;
  for (let i = 0; i < notes.length; i++) {
    if (notes[i].startMs < minStart) minStart = notes[i].startMs;
  }
  const shiftMs = minStart > 500 ? minStart : 0;
  let maxStart = 0;
  const shiftedStarts = new Float64Array(notes.length);
  for (let i = 0; i < notes.length; i++) {
    const t = Math.max(0, notes[i].startMs - shiftMs);
    shiftedStarts[i] = t;
    if (t > maxStart) maxStart = t;
  }

  // Detect compound meter (6/8, 9/8, 12/8) or rhythmic triplet predominance
  const isCompoundTimeSig = timeSignatures.some((ts) => ts.num >= 6 && ts.num % 3 === 0 && ts.den === 8);
  const rawBeatMs = 60000 / rawBaseBpm;
  let tripletHits = 0;
  let sixteenthHits = 0;
  const uniqueOnsets = [];
  for (let i = 0; i < shiftedStarts.length; i++) {
    const t = shiftedStarts[i];
    if (uniqueOnsets.length === 0 || t - uniqueOnsets[uniqueOnsets.length - 1] >= 10) {
      uniqueOnsets.push(t);
    }
  }
  for (let i = 0; i < uniqueOnsets.length; i++) {
    const frac = (uniqueOnsets[i] / rawBeatMs) % 1;
    if (Math.abs(frac - 1 / 3) < 0.055 || Math.abs(frac - 2 / 3) < 0.055) {
      tripletHits++;
    } else if (Math.abs(frac - 0.25) < 0.055 || Math.abs(frac - 0.75) < 0.055) {
      sixteenthHits++;
    }
  }
  const hasTripletFeel = tripletHits >= 6 && tripletHits > sixteenthHits * 1.35;

  const candidateSet = new Set([rawBaseBpm]);
  const addTripletVariant = (b) => {
    const scaled = b * 1.5 <= 330 ? Math.round(b * 1.5) : Math.round(b * 0.75);
    const clamped = Math.max(84, Math.min(330, scaled));
    if (clamped !== b) candidateSet.add(clamped);
  };
  if (isCompoundTimeSig || hasTripletFeel) {
    addTripletVariant(rawBaseBpm);
  }
  if (tempoTimeline.length > 1) {
    // Include top distinct tempo segments so multi-tempo pieces find a shared rhythmic clock
    const segWeights = new Map();
    for (let i = 0; i < tempoTimeline.length; i++) {
      const seg = tempoTimeline[i];
      const nextMs = i + 1 < tempoTimeline.length ? tempoTimeline[i + 1].ms : (maxStart + shiftMs + 500);
      const dur = Math.max(1, nextMs - seg.ms);
      const nb = normalizeBaseBpm(60000000 / seg.usPerBeat);
      segWeights.set(nb, (segWeights.get(nb) || 0) + dur);
    }
    const topSegs = [...segWeights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    for (let i = 0; i < topSegs.length; i++) {
      const nb = topSegs[i][0];
      candidateSet.add(nb);
      addTripletVariant(nb);
    }
  }

  const buildCandidate = (candBpm) => {
    const beatMs = 60000 / candBpm;
    const totalBeats = Math.max(1, Math.ceil((maxStart + beatMs * 0.5) / beatMs) + 1);
    const onsetsByBeat = Array.from({ length: totalBeats }, () => []);
    for (let i = 0; i < shiftedStarts.length; i++) {
      const t = shiftedStarts[i];
      const bIdx = Math.min(totalBeats - 1, Math.floor(t / beatMs));
      onsetsByBeat[bIdx].push(t - bIdx * beatMs);
    }

    const columnTempos = [];
    const colTimesMs = [];
    let cursorMs = 0;
    const isMultiTempo = tempoTimeline.length > 1;

    for (let b = 0; b < totalBeats; b++) {
      const local = onsetsByBeat[b];
      let chosenTc = 0;
      if (local.length > 0) {
        let localTol = tolMs;
        let localMinSub = minSubstepMs;
        if (isMultiTempo) {
          const localBpm = lookupLocalBpm(tempoTimeline, cursorMs + shiftMs, candBpm);
          const localBeatMs = 60000 / localBpm;
          if (Math.abs(localBpm - candBpm) / candBpm > 0.05) {
            localTol = Math.min(tolMs, Math.max(8, localBeatMs * 0.045));
            localMinSub = Math.min(minSubstepMs, 30.0);
          }
        }
        let bestTc = 0;
        let bestMaxErr = Infinity;
        let satisfied = false;
        for (let tc = 0; tc < TEMPO_DIVISORS.length; tc++) {
          const div = TEMPO_DIVISORS[tc];
          const step = beatMs / div;
          if (tc > 0 && step < localMinSub) break;
          let maxErr = 0;
          for (let j = 0; j < local.length; j++) {
            const rel = local[j];
            const err = Math.abs(rel - Math.round(rel / step) * step);
            if (err > maxErr) maxErr = err;
          }
          if (maxErr < bestMaxErr) {
            bestMaxErr = maxErr;
            bestTc = tc;
          }
          if (maxErr <= localTol) {
            chosenTc = tc;
            satisfied = true;
            break;
          }
        }
        if (!satisfied) chosenTc = bestTc;
      }

      const div = TEMPO_DIVISORS[chosenTc];
      const step = beatMs / div;
      for (let k = 0; k < div; k++) {
        colTimesMs.push(cursorMs);
        columnTempos.push(chosenTc);
        cursorMs += step;
      }
    }
    colTimesMs.push(cursorMs);
    const numCols = columnTempos.length;

    const findNearestCol = (tMs) => {
      let lo = 0;
      let hi = numCols - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (colTimesMs[mid] < tMs) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0 && Math.abs(tMs - colTimesMs[lo - 1]) <= Math.abs(colTimesMs[lo] - tMs)) {
        return lo - 1;
      }
      return lo;
    };

    const errors = new Float64Array(shiftedStarts.length);
    let errSum = 0;
    for (let i = 0; i < shiftedStarts.length; i++) {
      const tStart = shiftedStarts[i];
      const col = findNearestCol(tStart);
      const err = Math.abs(tStart - colTimesMs[col]);
      errors[i] = err;
      errSum += err;
    }
    const sortedErr = Array.from(errors).sort((a, b) => a - b);
    const meanErr = errSum / Math.max(1, shiftedStarts.length);
    const medianErrorMs = sortedErr.length > 0 ? Math.round(sortedErr[Math.floor(sortedErr.length / 2)] * 10) / 10 : 0;
    const p95ErrorMs = sortedErr.length > 0 ? Math.round(sortedErr[Math.min(sortedErr.length - 1, Math.floor(sortedErr.length * 0.95))] * 10) / 10 : 0;
    const score = meanErr + 0.35 * p95ErrorMs + 0.0004 * numCols;
    return {
      bpm: candBpm,
      columnTempos,
      colTimesMs,
      numCols,
      findNearestCol,
      meanErr,
      medianErrorMs,
      p95ErrorMs,
      score
    };
  };

  let bestGrid = buildCandidate(rawBaseBpm);
  if (candidateSet.size > 1) {
    for (const candBpm of candidateSet) {
      if (candBpm === rawBaseBpm) continue;
      const cand = buildCandidate(candBpm);
      const improvementMargin = hasTripletFeel ? 0.3 : 1.0;
      if (cand.score + improvementMargin < bestGrid.score) {
        bestGrid = cand;
      }
    }
  }

  const { bpm: baseBpm, columnTempos, colTimesMs, numCols, findNearestCol, medianErrorMs, p95ErrorMs } = bestGrid;
  const quantizedNotes = [];

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const tStart = shiftedStarts[i];
    const tEnd = Math.max(tStart + 40, n.endMs - shiftMs);
    const col = findNearestCol(tStart);
    const err = Math.abs(tStart - colTimesMs[col]);

    // End col search
    let lo = col + 1;
    let hi = numCols;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (colTimesMs[mid] < tEnd) lo = mid + 1;
      else hi = mid;
    }
    let endCol = lo;
    if (endCol > col + 1 && Math.abs(tEnd - colTimesMs[endCol - 1]) < Math.abs(colTimesMs[Math.min(endCol, numCols)] - tEnd)) {
      endCol -= 1;
    }
    const holdCols = Math.max(1, endCol - col);

    quantizedNotes.push({
      ...n,
      col,
      holdCols,
      quantMs: colTimesMs[col],
      quantErrorMs: err
    });
  }

  return {
    bpm: baseBpm,
    columnTempos,
    colTimesMs,
    quantizedNotes,
    medianErrorMs,
    p95ErrorMs,
    isTripletGrid: baseBpm !== rawBaseBpm && (isCompoundTimeSig || hasTripletFeel)
  };
}

/**
 * Pillar 4a: Grace-note / appoggiatura de-collision.
 * Prevents short ornamental grace notes (<85ms, 12-65ms before a principal note 1-2 semitones away)
 * from collapsing into simultaneous minor-2nd clashes on the same quantized column.
 */
function resolveGraceNoteCollisions(qNotes, colTimesMs) {
  if (!qNotes || qNotes.length < 2) return { notes: qNotes || [], graceNotesResolved: 0 };
  const byTrack = new Map();
  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    if (!byTrack.has(n.trackId)) byTrack.set(n.trackId, []);
    byTrack.get(n.trackId).push(n);
  }

  const dropped = new Set();
  let graceNotesResolved = 0;

  for (const tnotes of byTrack.values()) {
    if (tnotes.length < 2 || tnotes[0].channel === 9) continue;
    tnotes.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));
    const occupied = new Set();
    for (let i = 0; i < tnotes.length; i++) {
      occupied.add(`${tnotes[i].col}:${tnotes[i].midi}`);
    }

    for (let i = 0; i < tnotes.length; i++) {
      const g = tnotes[i];
      const physicalDur = Number.isFinite(g.keyDurMs) ? g.keyDurMs : g.durMs;
      if (physicalDur >= 85) continue;
      let collidedPrincipal = null;
      for (let j = i + 1; j < tnotes.length; j++) {
        const p = tnotes[j];
        const dt = p.startMs - g.startMs;
        if (dt > 65) break;
        if (dt >= 12 && p.col === g.col) {
          const interval = Math.abs(p.midi - g.midi);
          if (interval === 1 || interval === 2) {
            collidedPrincipal = p;
            break;
          }
        }
      }
      if (!collidedPrincipal) continue;

      const prevCol = g.col - 1;
      const canNudge = prevCol >= 0
        && (colTimesMs[g.col] - colTimesMs[prevCol]) <= 95
        && !occupied.has(`${prevCol}:${g.midi}`);
      if (canNudge) {
        occupied.delete(`${g.col}:${g.midi}`);
        g.col = prevCol;
        g.holdCols = 1;
        g.quantMs = colTimesMs[prevCol];
        occupied.add(`${prevCol}:${g.midi}`);
      } else {
        dropped.add(g);
      }
      graceNotesResolved++;
    }
  }

  if (dropped.size === 0) return { notes: qNotes, graceNotesResolved };
  return {
    notes: qNotes.filter((n) => !dropped.has(n)),
    graceNotesResolved
  };
}

/**
 * Align tight micro-rolled / strummed chords (12-36ms onset spread across adjacent <=55ms columns
 * with >=90ms overlapping sustain) onto a single principal column so chord rolls don't split
 * awkwardly into fast double-taps without disturbing scalar runs.
 */
function alignMicroRolledChords(qNotes, colTimesMs, columnTempos) {
  if (!qNotes || qNotes.length < 2) return { notes: qNotes || [], rollsAligned: 0 };

  const pitched = [];
  const occupied = new Set();
  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    if (n.channel === 9) continue;
    pitched.push(n);
    occupied.add(`${n.trackId}:${n.col}:${n.midi}`);
  }
  if (pitched.length < 2) return { notes: qNotes, rollsAligned: 0 };

  pitched.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));
  const maxCol = Math.max(0, colTimesMs.length - 2);
  let rollsAligned = 0;
  let i = 0;

  while (i < pitched.length) {
    const anchor = pitched[i];
    const cluster = [anchor];
    const seenMidi = new Set([anchor.midi]);
    let minCol = anchor.col;
    let maxColSeen = anchor.col;
    let j = i + 1;

    while (j < pitched.length) {
      const cand = pitched[j];
      const spread = cand.startMs - anchor.startMs;
      if (spread > 36) break;
      const nextMin = Math.min(minCol, cand.col);
      const nextMax = Math.max(maxColSeen, cand.col);
      const overlapMs = Math.min(anchor.endMs, cand.endMs) - Math.max(anchor.startMs, cand.startMs);
      if (nextMax - nextMin <= 1 && overlapMs >= 90 && !seenMidi.has(cand.midi)) {
        cluster.push(cand);
        seenMidi.add(cand.midi);
        minCol = nextMin;
        maxColSeen = nextMax;
        j++;
      } else {
        break;
      }
    }

    if (cluster.length >= 2 && maxColSeen === minCol + 1 && maxColSeen <= maxCol) {
      const colGapMs = colTimesMs[maxColSeen] - colTimesMs[minCol];
      if (colGapMs <= 55) {
        let countLow = 0;
        let countHigh = 0;
        let topNote = cluster[0];
        for (let k = 0; k < cluster.length; k++) {
          const cn = cluster[k];
          if (cn.col === minCol) countLow++;
          else countHigh++;
          if (cn.midi > topNote.midi) topNote = cn;
        }
        const lowDiv = TEMPO_DIVISORS[columnTempos[minCol] || 0] || 1;
        const highDiv = TEMPO_DIVISORS[columnTempos[maxColSeen] || 0] || 1;
        const lowOnBeat = minCol === 0 || (lowDiv === 1) || (minCol % lowDiv === 0);
        const highOnBeat = (highDiv === 1) || (maxColSeen % highDiv === 0);

        let targetCol = minCol;
        if (!lowOnBeat && highOnBeat) {
          targetCol = maxColSeen;
        } else if (lowOnBeat === highOnBeat && topNote.col === maxColSeen && countHigh >= countLow) {
          targetCol = maxColSeen;
        }

        let alignedAny = false;
        for (let k = 0; k < cluster.length; k++) {
          const cn = cluster[k];
          if (cn.col === targetCol) continue;
          const nextKey = `${cn.trackId}:${targetCol}:${cn.midi}`;
          if (occupied.has(nextKey)) continue;
          occupied.delete(`${cn.trackId}:${cn.col}:${cn.midi}`);
          const oldCol = cn.col;
          cn.col = targetCol;
          cn.holdCols = Math.max(1, (cn.holdCols || 1) + (oldCol - targetCol));
          cn.quantMs = colTimesMs[targetCol];
          occupied.add(nextKey);
          alignedAny = true;
        }
        if (alignedAny) rollsAligned++;
      }
    }

    i = Math.max(i + 1, j);
  }

  return { notes: qNotes, rollsAligned };
}

const LEAD_NAME_RE = /melody|lead|vocal|voice|main|solo|right\s*hand|\brh\b|soprano|flute|violin/i;
const ACCOMP_NAME_RE = /bass|left\s*hand|\blh\b|chord|accomp|pad|drum|perc/i;

function assignVoiceRoles(qNotes, trackMeta = null) {
  const pitchedMidis = [];
  const byTrack = new Map();
  let minMs = Infinity;
  let maxMs = 0;
  const allCols = new Set();

  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    allCols.add(n.col);
    if (n.quantMs < minMs) minMs = n.quantMs;
    if (n.quantMs > maxMs) maxMs = n.quantMs;
    if (n.channel !== 9) {
      pitchedMidis.push(n.midi);
      if (!byTrack.has(n.trackId)) byTrack.set(n.trackId, []);
      byTrack.get(n.trackId).push(n);
    }
  }
  pitchedMidis.sort((a, b) => a - b);
  const medianMidi = pitchedMidis.length > 0 ? pitchedMidis[Math.floor(pitchedMidis.length / 2)] : 60;
  const songSpanMs = Math.max(1, maxMs - minMs);
  const totalSongCols = Math.max(1, allCols.size);

  // Pillar 3a: Score candidate lead tracks so melody follows the true vocal/lead contour
  // rather than jumping onto sporadic high chimes or ornaments.
  let primaryLeadTrackId = null;
  if (byTrack.size >= 2) {
    const scores = [];
    for (const [tid, tnotes] of byTrack.entries()) {
      const colCounts = new Map();
      const midis = [];
      let tMin = Infinity;
      let tMax = 0;
      for (let i = 0; i < tnotes.length; i++) {
        const n = tnotes[i];
        colCounts.set(n.col, (colCounts.get(n.col) || 0) + 1);
        midis.push(n.midi);
        if (n.quantMs < tMin) tMin = n.quantMs;
        if (n.quantMs > tMax) tMax = n.quantMs;
      }
      midis.sort((a, b) => a - b);
      const tMed = midis[Math.floor(midis.length / 2)];
      let monoCols = 0;
      for (const cnt of colCounts.values()) {
        if (cnt === 1) monoCols++;
      }
      const monoRatio = monoCols / Math.max(1, colCounts.size);
      const spanRatio = Math.min(1, (tMax - tMin) / songSpanMs);
      const densityBonus = Math.min(1, colCounts.size / totalSongCols);
      let regScore = 0;
      if (tMed >= 55 && tMed <= 86) regScore = 1.2;
      else if (tMed > 88) regScore = -0.8;
      else if (tMed < 50) regScore = -1.0;

      const meta = trackMeta instanceof Map ? trackMeta.get(tid) : null;
      let nameBonus = 0;
      let gmBonus = 0;
      if (meta) {
        if (LEAD_NAME_RE.test(meta.name || '')) nameBonus = 1.4;
        else if (ACCOMP_NAME_RE.test(meta.name || '')) nameBonus = -1.0;
        const p = meta.program ?? 0;
        if ((p >= 40 && p <= 41) || (p >= 52 && p <= 54) || p === 56 || (p >= 64 && p <= 81)) {
          gmBonus = 0.6;
        } else if (p >= 32 && p <= 39) {
          gmBonus = -1.2;
        }
      }
      const score = monoRatio * 1.4 + spanRatio * 0.8 + densityBonus * 0.6 + regScore + nameBonus + gmBonus;
      scores.push({ tid, score, count: tnotes.length });
    }
    scores.sort((a, b) => b.score - a.score);
    if (scores.length >= 2 && scores[0].score >= 1.5 && (scores[0].score - scores[1].score) >= 0.35 && scores[0].count >= 8) {
      primaryLeadTrackId = scores[0].tid;
    }
  }

  const byCol = new Map();
  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    if (!byCol.has(n.col)) byCol.set(n.col, []);
    byCol.get(n.col).push(n);
  }

  const chordPcsByCol = new Map();
  const refMidisByCol = new Map();
  const colsSorted = [...byCol.keys()].sort((a, b) => a - b);
  let activeMelEndCol = -1;
  let activeMelMidi = -1;

  for (let ci = 0; ci < colsSorted.length; ci++) {
    const col = colsSorted[ci];
    const bucket = byCol.get(col);
    const pNotes = [];
    for (let i = 0; i < bucket.length; i++) {
      const n = bucket[i];
      if (n.channel === 9) {
        n.role = 'percussion';
      } else {
        n.role = 'inner';
        pNotes.push(n);
      }
    }
    if (pNotes.length === 0) continue;

    let top = pNotes[0];
    let low = pNotes[0];
    let leadTop = null;
    for (let i = 0; i < pNotes.length; i++) {
      const cur = pNotes[i];
      if (cur.midi > top.midi || (cur.midi === top.midi && cur.velocity > top.velocity)) top = cur;
      if (cur.midi < low.midi || (cur.midi === low.midi && cur.velocity > low.velocity)) low = cur;
      if (primaryLeadTrackId && cur.trackId === primaryLeadTrackId) {
        if (!leadTop || cur.midi > leadTop.midi || (cur.midi === leadTop.midi && cur.velocity > leadTop.velocity)) {
          leadTop = cur;
        }
      }
    }

    const melSustaining = col < activeMelEndCol && activeMelMidi >= 0;
    let mel = null;
    if (!melSustaining || (primaryLeadTrackId && leadTop) || top.midi >= activeMelMidi - 2) {
      mel = (leadTop && (top.midi - leadTop.midi <= 19 || top.midi > 88)) ? leadTop : top;
      mel.role = 'melody';
      const physRatio = mel.pedalExtended
        ? Math.min(1, (mel.keyDurMs || mel.durMs) / Math.max(1, mel.durMs))
        : 1;
      const physHoldCols = Math.max(1, Math.round((mel.holdCols || 1) * physRatio));
      activeMelMidi = mel.midi;
      activeMelEndCol = Math.max(col + physHoldCols, melSustaining && top === mel ? activeMelEndCol : 0);
    }

    if (low !== mel && low.midi <= medianMidi + 2) {
      low.role = 'bass';
    }

    const pcs = new Set();
    for (let i = 0; i < pNotes.length; i++) pcs.add(((pNotes[i].midi % 12) + 12) % 12);
    const refs = [];
    if (mel) refs.push(mel.midi);
    else if (activeMelMidi >= 0 && melSustaining) refs.push(activeMelMidi);
    if (low !== mel) refs.push(low.midi);
    chordPcsByCol.set(col, pcs);
    refMidisByCol.set(col, refs);
  }

  return { chordPcsByCol, refMidisByCol, primaryLeadTrackId };
}

/**
 * Pillar 3b: Krumhansl–Cadence Key Finder.
 * Combines duration/velocity/role weighting, final-12% tonic & relative-minor cadence anchor,
 * harmonic minor leading-tone awareness (e.g. E7 -> Am picks C major), and 0xFF 0x59 tie-breaker.
 */
function selectWeightedRootPitch(qNotes, keySignatures = []) {
  const roleW = { melody: 3.2, bass: 2.2, inner: 1.0 };
  const pitched = [];
  let maxEndMs = 0;

  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    if (n.channel !== 9) {
      pitched.push(n);
      const endMs = (n.quantMs || 0) + (n.durMs || 120);
      if (endMs > maxEndMs) maxEndMs = endMs;
    }
  }
  if (pitched.length === 0) {
    const emptyMap = {};
    for (let p = 0; p < 12; p++) emptyMap[PITCH_NAMES_BY_SEMITONE[p]] = 100;
    return { pitch: 'C', semi: 0, pct: 100, pitchFitMap: emptyMap };
  }

  const cadenceStartMs = maxEndMs * 0.88;
  const noteWeights = new Float64Array(pitched.length);
  let totalW = 0;
  for (let i = 0; i < pitched.length; i++) {
    const n = pitched[i];
    const durFactor = Math.sqrt(Math.max(60, Math.min(1600, n.durMs || 250)) / 250);
    const velFactor = 0.5 + 0.5 * ((n.velocity ?? 80) / 127);
    const w = (roleW[n.role] || 1.0) * durFactor * velFactor;
    noteWeights[i] = w;
    totalW += w;
  }

  const ksSemi = (Array.isArray(keySignatures) && keySignatures.length > 0)
    ? keySignatures[0].majorSemi
    : null;

  // Pre-check which major roots have a strong relative-minor tonic (deg === 9) in the final cadence
  const relMinorCadencePresent = new Uint8Array(12);
  for (let i = 0; i < pitched.length; i++) {
    const n = pitched[i];
    if ((n.quantMs || 0) < cadenceStartMs) continue;
    if (n.role !== 'bass' && n.role !== 'melody') continue;
    const pc = ((n.midi % 12) + 12) % 12;
    const relMajorRoot = (pc + 3) % 12; // A(9) -> C(0)
    relMinorCadencePresent[relMajorRoot] = 1;
  }

  let bestSemi = 0;
  let bestMusicScore = -1;
  let bestInScaleW = 0;
  const pitchFitMap = {};

  for (let p = 0; p < 12; p++) {
    let inScaleW = 0;
    let musicScore = 0;
    const hasRelMinorCad = relMinorCadencePresent[p] === 1;

    for (let i = 0; i < pitched.length; i++) {
      const n = pitched[i];
      const w = noteWeights[i];
      const deg = ((n.midi - p) % 12 + 12) % 12;
      if (SKY_MAJOR_INTERVALS.has(deg)) {
        inScaleW += w;
        musicScore += w;
        if (deg === 0 || deg === 9) {
          musicScore += 0.16 * w;
        } else if (deg === 7 || deg === 4) {
          musicScore += 0.07 * w;
        }
        if ((n.quantMs || 0) >= cadenceStartMs && (n.role === 'bass' || n.role === 'melody')) {
          if (deg === 0 || deg === 9) {
            musicScore += 0.85 * w;
          }
        }
      } else if (deg === 8 && hasRelMinorCad) {
        // Raised 7th of relative harmonic minor (e.g. G# in E7 -> Am resolves cleanly to C)
        musicScore += 0.35 * w;
      }
    }

    if (ksSemi !== null && p === ksSemi) {
      musicScore *= 1.025;
    }

    const pName = PITCH_NAMES_BY_SEMITONE[p] || 'C';
    pitchFitMap[pName] = Math.round((inScaleW / Math.max(1e-9, totalW)) * 1000) / 10;

    if (musicScore > bestMusicScore) {
      bestMusicScore = musicScore;
      bestSemi = p;
      bestInScaleW = inScaleW;
    }
  }

  const pct = Math.round((bestInScaleW / Math.max(1e-9, totalW)) * 1000) / 10;
  return { pitch: PITCH_NAMES_BY_SEMITONE[bestSemi] || 'C', semi: bestSemi, pct, pitchFitMap };
}

/**
 * Sectional Key Modulation Normalization for fixed-pitch modes (`1pitch` & `solo`).
 * Runs a 12-state Viterbi over 4-beat blocks to detect sustained key changes (e.g. +1/+2 final chorus)
 * and transposes only the clearly modulated section(s) back into `rootSemi` via minimal signed delta.
 */
function normalizeModulatedSections(qNotes, rootSemi, bpm, chordPcsByCol, enabled = true) {
  if (!enabled || !qNotes || qNotes.length < 28) {
    return { modulatedSections: 0, inScalePctAfter: null };
  }

  const roleW = { melody: 3.2, bass: 2.2, inner: 1.0 };
  const pitched = [];
  let maxMs = 0;
  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    if (n.channel === 9) continue;
    pitched.push(n);
    const t = n.quantMs || 0;
    if (t > maxMs) maxMs = t;
  }
  if (pitched.length < 28) {
    return { modulatedSections: 0, inScalePctAfter: null };
  }

  const beatMs = 60000 / Math.max(60, Number(bpm) || 120);
  const blockMs = beatMs * 4;
  const numBlocks = Math.floor(maxMs / blockMs) + 1;
  if (numBlocks < 6) {
    return { modulatedSections: 0, inScalePctAfter: null };
  }

  const blockInScale = Array.from({ length: numBlocks }, () => new Float64Array(12));
  const blockW = new Float64Array(numBlocks);
  const blockNotes = Array.from({ length: numBlocks }, () => []);

  for (let i = 0; i < pitched.length; i++) {
    const n = pitched[i];
    const bIdx = Math.min(numBlocks - 1, Math.max(0, Math.floor((n.quantMs || 0) / blockMs)));
    const durFactor = Math.sqrt(Math.max(60, Math.min(1600, n.durMs || 250)) / 250);
    const velFactor = 0.5 + 0.5 * ((n.velocity ?? 80) / 127);
    const w = (roleW[n.role] || 1.0) * durFactor * velFactor;
    blockW[bIdx] += w;
    blockNotes[bIdx].push({ n, w });
    const pc = ((n.midi % 12) + 12) % 12;
    const arr = blockInScale[bIdx];
    for (let p = 0; p < 12; p++) {
      if (SKY_MAJOR_INTERVALS.has((pc - p + 12) % 12)) {
        arr[p] += w;
      }
    }
  }

  let nonEmptyCount = 0;
  let totalSongW = 0;
  for (let b = 0; b < numBlocks; b++) {
    if (blockW[b] > 0) {
      nonEmptyCount++;
      totalSongW += blockW[b];
    }
  }
  if (nonEmptyCount < 6 || totalSongW <= 0) {
    return { modulatedSections: 0, inScalePctAfter: null };
  }

  const avgBlockW = totalSongW / nonEmptyCount;
  const switchPenalty = 1.45 * avgBlockW;
  const dp = Array.from({ length: numBlocks }, () => new Float64Array(12));
  const back = Array.from({ length: numBlocks }, () => new Int8Array(12));

  for (let p = 0; p < 12; p++) {
    dp[0][p] = blockInScale[0][p] + (p === rootSemi ? 0.06 * blockW[0] : 0);
  }
  for (let b = 1; b < numBlocks; b++) {
    const bw = blockW[b];
    const emArr = blockInScale[b];
    for (let p = 0; p < 12; p++) {
      const em = emArr[p] + (p === rootSemi ? 0.06 * bw : 0);
      let bestPrev = -Infinity;
      let bestIdx = rootSemi;
      for (let prevP = 0; prevP < 12; prevP++) {
        const cand = dp[b - 1][prevP] - (prevP === p ? 0 : switchPenalty);
        if (cand > bestPrev) {
          bestPrev = cand;
          bestIdx = prevP;
        }
      }
      dp[b][p] = em + bestPrev;
      back[b][p] = bestIdx;
    }
  }

  let bestLast = rootSemi;
  for (let p = 0; p < 12; p++) {
    if (dp[numBlocks - 1][p] > dp[numBlocks - 1][bestLast]) bestLast = p;
  }
  const states = new Int8Array(numBlocks);
  states[numBlocks - 1] = bestLast;
  for (let b = numBlocks - 1; b > 0; b--) {
    states[b - 1] = back[b][states[b]];
  }

  // Require at least 2 non-empty blocks anchored in rootSemi so we only normalize true mid-song modulations
  // (never silently undo a whole-song manual key choice).
  let rootBlocks = 0;
  for (let b = 0; b < numBlocks; b++) {
    if (blockW[b] > 0 && states[b] === rootSemi) rootBlocks++;
  }
  if (rootBlocks < 2) {
    return { modulatedSections: 0, inScalePctAfter: null };
  }

  let modulatedSections = 0;
  const touchedCols = new Set();
  const minSegMs = Math.max(4500, blockMs * 3);

  let b = 0;
  while (b < numBlocks) {
    const st = states[b];
    let endB = b + 1;
    while (endB < numBlocks && states[endB] === st) endB++;

    if (st !== rootSemi) {
      let segW = 0;
      let origInW = 0;
      let newInW = 0;
      let segCount = 0;
      let segMinMs = Infinity;
      let segMaxMs = -Infinity;
      for (let k = b; k < endB; k++) {
        segW += blockW[k];
        origInW += blockInScale[k][rootSemi];
        newInW += blockInScale[k][st];
        const items = blockNotes[k];
        segCount += items.length;
        for (let ni = 0; ni < items.length; ni++) {
          const t = items[ni].n.quantMs || 0;
          if (t < segMinMs) segMinMs = t;
          if (t > segMaxMs) segMaxMs = t;
        }
      }

      const spanMs = Math.max((endB - b) * blockMs, segMaxMs - segMinMs);
      const origPct = (origInW / Math.max(1e-9, segW)) * 100;
      const newPct = (newInW / Math.max(1e-9, segW)) * 100;

      if (
        (endB - b) >= 3 &&
        spanMs >= minSegMs &&
        segCount >= 10 &&
        origPct < 76 &&
        newPct >= 86 &&
        (newPct - origPct) >= 14
      ) {
        const diff = ((rootSemi - st) % 12 + 12) % 12;
        const delta = diff > 6 ? diff - 12 : diff;
        if (delta !== 0) {
          for (let k = b; k < endB; k++) {
            const items = blockNotes[k];
            for (let ni = 0; ni < items.length; ni++) {
              const note = items[ni].n;
              note.midi = Math.max(12, Math.min(115, note.midi + delta));
              touchedCols.add(note.col);
            }
          }
          modulatedSections++;
        }
      }
    }
    b = endB;
  }

  if (modulatedSections === 0) {
    return { modulatedSections: 0, inScalePctAfter: null };
  }

  if (chordPcsByCol instanceof Map && touchedCols.size > 0) {
    for (const c of touchedCols) chordPcsByCol.set(c, new Set());
    for (let i = 0; i < pitched.length; i++) {
      const n = pitched[i];
      if (touchedCols.has(n.col)) {
        chordPcsByCol.get(n.col).add(((n.midi % 12) + 12) % 12);
      }
    }
  }

  let afterInW = 0;
  let afterTotW = 0;
  for (let i = 0; i < pitched.length; i++) {
    const n = pitched[i];
    const durFactor = Math.sqrt(Math.max(60, Math.min(1600, n.durMs || 250)) / 250);
    const velFactor = 0.5 + 0.5 * ((n.velocity ?? 80) / 127);
    const w = (roleW[n.role] || 1.0) * durFactor * velFactor;
    afterTotW += w;
    if (SKY_MAJOR_INTERVALS.has(((n.midi - rootSemi) % 12 + 12) % 12)) {
      afterInW += w;
    }
  }
  const inScalePctAfter = Math.round((afterInW / Math.max(1e-9, afterTotW)) * 1000) / 10;
  return { modulatedSections, inScalePctAfter };
}

function foldMidiIntoOctaveRange(midi, instLow, instHigh) {
  let m = midi;
  while (m < instLow) m += 12;
  while (m > instHigh) m -= 12;
  return m;
}

function viterbiPhraseOctaveShifts(trackNotes, instLow, instHigh, phraseGapMs = 220) {
  if (!trackNotes || trackNotes.length === 0) return { shiftByIdx: new Map(), shiftedPhrases: 0 };

  const ordered = trackNotes.map((n, origIdx) => ({ origIdx, n }))
    .sort((a, b) => (a.n.quantMs - b.n.quantMs) || (a.n.midi - b.n.midi));

  const phrases = [];
  let cur = [];
  let phraseStartMs = 0;
  let prevEndMs = -1e9;
  let prevOnsetMs = -1e9;
  let prevMidi = 60;

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    const tMs = item.n.quantMs || 0;
    const silenceGap = tMs - prevEndMs;
    const onsetGap = tMs - prevOnsetMs;
    const curSpanMs = cur.length > 0 ? (tMs - phraseStartMs) : 0;
    const shouldSplit = cur.length > 0 && (
      silenceGap >= phraseGapMs ||
      onsetGap >= 850 ||
      (curSpanMs >= 2800 && onsetGap > 0 && (onsetGap >= 280 || Math.abs(item.n.midi - prevMidi) >= 7))
    );
    if (shouldSplit) {
      phrases.push(cur);
      cur = [];
    }
    if (cur.length === 0) phraseStartMs = tMs;
    cur.push(item);
    const endMs = tMs + (item.n.durMs || 120);
    if (endMs > prevEndMs) prevEndMs = endMs;
    if (tMs > prevOnsetMs) {
      prevOnsetMs = tMs;
      prevMidi = item.n.midi;
    } else if (item.n.midi > prevMidi) {
      prevMidi = item.n.midi;
    }
  }
  if (cur.length > 0) phrases.push(cur);

  // Extract boundary anchor melody notes (first & last) per phrase for smooth contour transitions
  const phraseAnchors = phrases.map((ph) => {
    let firstMel = null;
    let lastMel = null;
    for (let i = 0; i < ph.length; i++) {
      const n = ph[i].n;
      if (n.role === 'melody') {
        if (!firstMel) firstMel = n.midi;
        lastMel = n.midi;
      }
    }
    return {
      first: firstMel !== null ? firstMel : ph[0].n.midi,
      last: lastMel !== null ? lastMel : ph[ph.length - 1].n.midi,
      hasMel: firstMel !== null
    };
  });

  const center = 0.5 * (instLow + instHigh);
  const nStates = VITERBI_SHIFTS.length;
  const nPhrases = phrases.length;
  const dp = Array.from({ length: nPhrases }, () => new Float64Array(nStates));
  const back = Array.from({ length: nPhrases }, () => new Int8Array(nStates));

  const phraseCost = (phrase, shift) => {
    let cost = 2.5 * Math.abs(shift) / 12;
    let prevMelOrig = null;
    let prevMelClamped = null;
    for (let i = 0; i < phrase.length; i++) {
      const n = phrase[i].n;
      const m = n.midi + shift;
      const w = n.role === 'melody' ? 3.0 : (n.role === 'bass' ? 2.0 : 1.0);
      const outOfRange = m < instLow || m > instHigh;
      if (m < instLow) cost += w * (40 + 4 * (instLow - m));
      else if (m > instHigh) cost += w * (40 + 4 * (m - instHigh));
      cost += 0.12 * Math.abs(m - center);

      if (n.role === 'melody') {
        const clamped = outOfRange ? foldMidiIntoOctaveRange(m, instLow, instHigh) : m;
        if (prevMelOrig !== null && n.midi !== prevMelOrig) {
          const origDir = signNum(n.midi - prevMelOrig);
          const clampDir = signNum(clamped - prevMelClamped);
          if (origDir * clampDir < 0) {
            cost += w * 36;
          }
        }
        prevMelOrig = n.midi;
        prevMelClamped = clamped;
      }
    }
    return cost;
  };

  for (let si = 0; si < nStates; si++) {
    dp[0][si] = phraseCost(phrases[0], VITERBI_SHIFTS[si]);
  }

  for (let pi = 1; pi < nPhrases; pi++) {
    const prevAnc = phraseAnchors[pi - 1];
    const curAnc = phraseAnchors[pi];
    const origBoundaryDir = signNum(curAnc.first - prevAnc.last);
    const checkBoundaryContour = origBoundaryDir !== 0 && (prevAnc.hasMel || curAnc.hasMel);

    for (let si = 0; si < nStates; si++) {
      const sh = VITERBI_SHIFTS[si];
      const em = phraseCost(phrases[pi], sh);
      const curMapped = checkBoundaryContour ? foldMidiIntoOctaveRange(curAnc.first + sh, instLow, instHigh) : 0;
      let bestPrevCost = Infinity;
      let bestPrevIdx = 0;
      for (let psi = 0; psi < nStates; psi++) {
        const prevSh = VITERBI_SHIFTS[psi];
        let trans = 25 * Math.abs(sh - prevSh) / 12;
        if (checkBoundaryContour) {
          const prevMapped = foldMidiIntoOctaveRange(prevAnc.last + prevSh, instLow, instHigh);
          const mapDir = signNum(curMapped - prevMapped);
          if (origBoundaryDir * mapDir < 0) {
            trans += 55;
          }
        }
        const cand = dp[pi - 1][psi] + trans;
        if (cand < bestPrevCost) {
          bestPrevCost = cand;
          bestPrevIdx = psi;
        }
      }
      dp[pi][si] = em + bestPrevCost;
      back[pi][si] = bestPrevIdx;
    }
  }

  let bestLast = 0;
  for (let si = 1; si < nStates; si++) {
    if (dp[nPhrases - 1][si] < dp[nPhrases - 1][bestLast]) bestLast = si;
  }

  const chosen = new Int8Array(nPhrases);
  chosen[nPhrases - 1] = bestLast;
  for (let pi = nPhrases - 1; pi > 0; pi--) {
    chosen[pi - 1] = back[pi][chosen[pi]];
  }

  const shiftByIdx = new Map();
  let shiftedPhrases = 0;
  for (let pi = 0; pi < nPhrases; pi++) {
    const sh = VITERBI_SHIFTS[chosen[pi]];
    if (sh !== 0) shiftedPhrases++;
    const ph = phrases[pi];
    for (let j = 0; j < ph.length; j++) {
      shiftByIdx.set(ph[j].origIdx, sh);
    }
  }
  return { shiftByIdx, shiftedPhrases };
}

function resolveAccidental(
  shiftedMidi,
  spec,
  pitchSemi,
  role,
  durMs,
  refMidis,
  chordPcs,
  prevMelOrig,
  prevMelMapped,
  melodyCeiling = null,
  nextMelOrig = null
) {
  const { keyIdx: bestK, actualMidi: naiveMidi, err } = midiToSkyKeyWithError(shiftedMidi, spec, pitchSemi);
  if (err === 0 || !spec.pitched) {
    return { keyIdx: bestK, actualMidi: naiveMidi, wasAccidental: false, clashAvoided: false };
  }

  const hasClash = (m) => {
    for (let i = 0; i < refMidis.length; i++) {
      const r = refMidis[i];
      if (r === shiftedMidi) continue;
      const d = Math.abs(m - r);
      if (d === 1 || d === 13) return true;
    }
    return false;
  };

  const naiveClashes = hasClash(naiveMidi);
  const effPitch = spec.pitched ? pitchSemi : 0;
  const base = spec.baseMidi + effPitch;
  const scale = spec.keySemitones;
  const deg = ((shiftedMidi - effPitch) % 12 + 12) % 12;
  const nextExpected = (role === 'melody' && nextMelOrig !== null && nextMelOrig !== shiftedMidi)
    ? midiToSkyKeyWithError(nextMelOrig, spec, pitchSemi).actualMidi
    : null;
  const nextDeg = nextMelOrig !== null ? (((nextMelOrig - effPitch) % 12 + 12) % 12) : -1;
  const refPcSet = (role === 'inner' && refMidis && refMidis.length > 0)
    ? new Set(refMidis.map((r) => ((r % 12) + 12) % 12))
    : null;
  const dominantDInChord = Boolean(chordPcs && chordPcs.has((effPitch + 2) % 12));

  let bestChoice = bestK;
  let bestCost = Infinity;
  for (let k = 0; k < scale.length; k++) {
    const actual = base + scale[k];
    if (Math.abs(actual - shiftedMidi) > 4 && k !== bestK) continue;
    const stepDelta = actual - shiftedMidi;
    const actualPc = ((actual % 12) + 12) % 12;
    let cost = 18 * Math.abs(stepDelta);
    if (hasClash(actual)) cost += 1000;
    if (role === 'inner') {
      for (let i = 0; i < refMidis.length; i++) {
        if (Math.abs(actual - refMidis[i]) === 11) {
          cost += 80;
          break;
        }
      }
      if (melodyCeiling !== null && actual > melodyCeiling) {
        cost += 260;
      }
      if (refPcSet && refPcSet.has(actualPc)) {
        cost += 28;
      }
    }
    if (role === 'melody') {
      if (prevMelOrig !== null && prevMelMapped !== null) {
        const origDir = signNum(shiftedMidi - prevMelOrig);
        const mapDir = signNum(actual - prevMelMapped);
        if (origDir * mapDir < 0) cost += 210;
        else if (origDir !== 0 && mapDir === 0) cost += 42;
      }
      if (nextExpected !== null) {
        const nextOrigDir = signNum(nextMelOrig - shiftedMidi);
        const nextMapDir = signNum(nextExpected - actual);
        if (nextOrigDir * nextMapDir < 0) cost += 210;
        else if (actual === nextExpected) cost += 48;
      }
    }
    // Scale-degree tendency bias for #4/b5 and harmonic-minor leading tone #5
    if (deg === 6) {
      const ascending = (prevMelOrig !== null && shiftedMidi > prevMelOrig) || (nextMelOrig !== null && nextMelOrig > shiftedMidi);
      const descending = (prevMelOrig !== null && shiftedMidi < prevMelOrig) || (nextMelOrig !== null && nextMelOrig < shiftedMidi);
      if (stepDelta === 1 && (ascending || dominantDInChord)) cost -= 8;
      else if (stepDelta === -1 && descending && !dominantDInChord) cost -= 8;
    } else if (deg === 8 && nextDeg === 9 && stepDelta === -1 && actual !== prevMelMapped) {
      cost -= 10;
    }
    if (chordPcs && chordPcs.has(actualPc)) {
      cost -= 60;
    }
    if (cost < bestCost) {
      bestCost = cost;
      bestChoice = k;
    }
  }

  if (role === 'inner' && durMs < 120 && bestCost >= 500) {
    return null;
  }

  const chosenMidi = base + scale[bestChoice];
  const clashAvoided = naiveClashes && !hasClash(chosenMidi);
  return { keyIdx: bestChoice, actualMidi: chosenMidi, wasAccidental: true, clashAvoided };
}

function makeInstrumentEntry(instId, pitchStr, alias, icon, volume, midiSource = null) {
  const displayAlias = alias || getInstrumentDisplayName(instId);
  const entry = {
    name: instId,
    volume: Math.max(25, Math.min(100, Math.round(volume))),
    pitch: pitchStr,
    visible: true,
    icon,
    alias: displayAlias,
    muted: false,
    reverbOverride: false,
    solo: false
  };
  if (midiSource && (midiSource.trackName || midiSource.channel > 0 || midiSource.role)) {
    entry.midiSource = { ...midiSource };
  }
  if (instId === 'Aurora_Eh') {
    entry.name = 'Aurora';
    entry.settings = { variant: 'eh' };
  } else if (instId === 'Aurora_Oo') {
    entry.name = 'Aurora';
    entry.settings = { variant: 'oo' };
  } else if (instId === 'Aurora') {
    entry.settings = { variant: 'ah' };
  }
  return entry;
}

function summarizeTrackRole(notes, channel) {
  if (channel === 9) return 'percussion';
  let mel = 0;
  let bass = 0;
  for (let i = 0; i < notes.length; i++) {
    if (notes[i].role === 'melody') mel++;
    else if (notes[i].role === 'bass') bass++;
  }
  if (mel >= bass && mel >= notes.length * 0.25) return 'melody';
  if (bass > mel && bass >= notes.length * 0.25) return 'bass';
  return 'inner';
}

function dedupAndTrimOverlaps(rawEntries, sustainable) {
  const byColMidi = new Map();
  for (let i = 0; i < rawEntries.length; i++) {
    const [col, midi, hold, pedalExtended = false] = rawEntries[i];
    const k = `${col}:${midi}`;
    const prev = byColMidi.get(k);
    if (!prev || hold > prev.hold) {
      byColMidi.set(k, { col, midi, hold, pedalExtended: Boolean(pedalExtended) });
    } else if (hold === prev.hold && !pedalExtended) {
      prev.pedalExtended = false;
    }
  }

  const byMidi = new Map();
  for (const item of byColMidi.values()) {
    if (!byMidi.has(item.midi)) byMidi.set(item.midi, []);
    byMidi.get(item.midi).push(item);
  }

  const trimmed = [];
  for (const [midi, items] of byMidi.entries()) {
    items.sort((a, b) => a.col - b.col);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let effHold = sustainable ? it.hold : 1;
      if (sustainable && i + 1 < items.length) {
        effHold = Math.max(1, Math.min(effHold, items[i + 1].col - it.col));
      }
      trimmed.push({ col: it.col, midi, hold: effHold, pedalExtended: it.pedalExtended });
    }
  }

  // Pillar 5c: Legato pedal guard on sustained instruments — cap concurrent pedalExtended holds to <= 2
  if (sustainable && trimmed.length > 2) {
    trimmed.sort((a, b) => (a.col - b.col) || (a.midi - b.midi));
    let activePedal = [];
    let idx = 0;
    while (idx < trimmed.length) {
      const col = trimmed[idx].col;
      const colStart = idx;
      while (idx < trimmed.length && trimmed[idx].col === col) idx++;
      // Expire holds that ended at or before col
      activePedal = activePedal.filter((ev) => ev.col + ev.hold > col);
      const newPedal = [];
      for (let j = colStart; j < idx; j++) {
        if (trimmed[j].pedalExtended && trimmed[j].hold > 1) newPedal.push(trimmed[j]);
      }
      if (newPedal.length > 0 || activePedal.length > 2) {
        const overflow = (activePedal.length + newPedal.length) - 2;
        if (overflow > 0 && activePedal.length > 0) {
          activePedal.sort((a, b) => a.col - b.col);
          const toCut = Math.min(overflow, activePedal.length);
          for (let c = 0; c < toCut; c++) {
            const oldEv = activePedal[c];
            oldEv.hold = Math.max(1, col - oldEv.col);
          }
          activePedal = activePedal.slice(toCut);
        }
        // Keep only up to 2 longest/highest new pedal notes in active tracking
        for (let j = 0; j < newPedal.length; j++) activePedal.push(newPedal[j]);
        if (activePedal.length > 2) {
          activePedal.sort((a, b) => (b.hold - a.hold) || (b.midi - a.midi));
          for (let c = 2; c < activePedal.length; c++) {
            activePedal[c].hold = 1;
          }
          activePedal = activePedal.slice(0, 2);
        }
      }
    }
  }

  const out = trimmed.map((ev) => (ev.hold > 1 ? [ev.col, ev.midi, ev.hold] : [ev.col, ev.midi]));
  out.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  return out;
}

/**
 * Pillar 2: Auto bimanual split for wide single-track Piano / keyboard MIDIs.
 * Uses inertia-smoothed dynamic pivot so LH accompaniment and RH melody don't collide onto 15 keys.
 */
function splitBimanualTrackIfNeeded(
  tid,
  tnotes,
  spec,
  meta,
  hasOverride,
  slack,
  allowArpeggioSplit = false,
  rootSemi = 0
) {
  const baseSource = {
    trackName: meta.name || '',
    program: meta.program ?? 0,
    channel: (meta.channel ?? 0) + 1,
    role: summarizeTrackRole(tnotes, meta.channel),
    split: ''
  };
  const single = [{ tid, instId: spec.id, spec, notes: tnotes, source: baseSource, isBimanualSplit: false }];

  if (hasOverride || slack <= 0 || !spec.pitched || meta.channel === 9 || tnotes.length < 24) {
    return single;
  }

  const sortedMidis = tnotes.map((n) => n.midi).sort((a, b) => a - b);
  const p05 = sortedMidis[Math.floor(sortedMidis.length * 0.05)];
  const p95 = sortedMidis[Math.min(sortedMidis.length - 1, Math.floor(sortedMidis.length * 0.95))];
  if (p95 - p05 < (allowArpeggioSplit ? 25 : 26)) return single;

  const byCol = new Map();
  const byBeatWin = new Map();
  for (let i = 0; i < tnotes.length; i++) {
    const n = tnotes[i];
    if (!byCol.has(n.col)) byCol.set(n.col, []);
    byCol.get(n.col).push(n);
    const wIdx = Math.floor((n.quantMs || 0) / 450);
    let win = byBeatWin.get(wIdx);
    if (!win) {
      win = { min: n.midi, max: n.midi, count: 1 };
      byBeatWin.set(wIdx, win);
    } else {
      if (n.midi < win.min) win.min = n.midi;
      if (n.midi > win.max) win.max = n.midi;
      win.count++;
    }
  }
  const colsSorted = [...byCol.keys()].sort((a, b) => a - b);
  let wideClusters = 0;
  for (let i = 0; i < colsSorted.length; i++) {
    const cl = byCol.get(colsSorted[i]);
    if (cl.length < 2) continue;
    let mn = 127;
    let mx = 0;
    for (let j = 0; j < cl.length; j++) {
      if (cl[j].midi < mn) mn = cl[j].midi;
      if (cl[j].midi > mx) mx = cl[j].midi;
    }
    if (mx - mn >= 12) wideClusters++;
  }
  let windowWideBeats = 0;
  for (const win of byBeatWin.values()) {
    if (win.count >= 3 && (win.max - win.min) >= 16) {
      windowWideBeats++;
    }
  }
  const hasSimulSplit = wideClusters >= Math.max(3, Math.ceil(colsSorted.length * 0.12));
  const hasBrokenArpSplit = windowWideBeats >= Math.max(4, Math.ceil(byBeatWin.size * 0.25));
  if (!allowArpeggioSplit && !hasSimulSplit && !hasBrokenArpSplit) {
    return single;
  }

  const medianMidi = sortedMidis[Math.floor(sortedMidis.length / 2)];
  let pivot = Math.max(54, Math.min(61, medianMidi));
  let lastLhMidi = pivot - 9;
  let lastRhMidi = pivot + 9;
  const upperNotes = [];
  const lowerNotes = [];

  for (let i = 0; i < colsSorted.length; i++) {
    const cl = byCol.get(colsSorted[i]).slice().sort((a, b) => a.midi - b.midi);
    const span = cl[cl.length - 1].midi - cl[0].midi;
    if (cl.length >= 2 && span >= 12) {
      let bestGapIdx = 0;
      let bestScore = -1e9;
      let bestMid = pivot;
      for (let j = 0; j < cl.length - 1; j++) {
        const gap = cl[j + 1].midi - cl[j].midi;
        const mid = 0.5 * (cl[j].midi + cl[j + 1].midi);
        const sc = gap - 0.35 * Math.abs(mid - pivot);
        if (sc > bestScore) {
          bestScore = sc;
          bestGapIdx = j;
          bestMid = mid;
        }
      }
      for (let j = 0; j < cl.length; j++) {
        if (j <= bestGapIdx) lowerNotes.push(cl[j]);
        else upperNotes.push(cl[j]);
      }
      lastLhMidi = 0.55 * lastLhMidi + 0.45 * cl[bestGapIdx].midi;
      lastRhMidi = 0.55 * lastRhMidi + 0.45 * cl[bestGapIdx + 1].midi;
      pivot = Math.max(52, Math.min(64, 0.82 * pivot + 0.18 * bestMid));
    } else {
      const clMid = 0.5 * (cl[0].midi + cl[cl.length - 1].midi);
      // Gentle decay toward nominal hand centers so distant notes don't lock a hand permanently
      const lhRef = 0.72 * lastLhMidi + 0.28 * (pivot - 9);
      const rhRef = 0.72 * lastRhMidi + 0.28 * (pivot + 9);
      const distLh = Math.abs(clMid - lhRef) + (clMid > pivot + 4 ? (clMid - pivot) * 0.65 : 0);
      const distRh = Math.abs(clMid - rhRef) + (clMid < pivot - 4 ? (pivot - clMid) * 0.65 : 0);
      const isLower = (cl[0].role === 'bass') || (cl[cl.length - 1].role !== 'melody' && distLh <= distRh);
      if (isLower) {
        for (let j = 0; j < cl.length; j++) lowerNotes.push(cl[j]);
        lastLhMidi = 0.6 * lastLhMidi + 0.4 * clMid;
      } else {
        for (let j = 0; j < cl.length; j++) upperNotes.push(cl[j]);
        lastRhMidi = 0.6 * lastRhMidi + 0.4 * clMid;
      }
    }
  }

  if (upperNotes.length < 6 || lowerNotes.length < 6) return single;

  const lowSorted = lowerNotes.map((n) => n.midi).sort((a, b) => a - b);
  const lowMedian = lowSorted[Math.floor(lowSorted.length / 2)];
  const lowerInstId = chooseLowerHandInstrument(spec.id, lowMedian, rootSemi);
  const lowerSpec = getInstrumentSpec(lowerInstId);

  return [
    {
      tid: `${tid}:RH`,
      instId: spec.id,
      spec,
      notes: upperNotes,
      source: { ...baseSource, role: summarizeTrackRole(upperNotes, meta.channel), split: 'Tay phải (RH)' },
      isBimanualSplit: true
    },
    {
      tid: `${tid}:LH`,
      instId: lowerSpec.id,
      spec: lowerSpec,
      notes: lowerNotes,
      source: { ...baseSource, role: summarizeTrackRole(lowerNotes, meta.channel), split: 'Tay trái (LH)' },
      isBimanualSplit: true
    }
  ];
}

function solveFreePitchForGroup(groupNotes, preferredInstId, midiSourceBase, volScale, autoBalance, budget, unlimited = false) {
  const prefSpec = getInstrumentSpec(preferredInstId);
  const familyLadder = getFallbackLadder(prefSpec.id);
  const candInsts = [prefSpec.id];
  for (const id of familyLadder) {
    if (!candInsts.includes(id)) candInsts.push(id);
  }

  const normalized = groupNotes.map((n) => {
    let m = n.midi;
    while (m < 24) m += 12;
    while (m > 107) m -= 12;
    return { m, n };
  });

  const candidates = [];
  for (let i = 0; i < candInsts.length; i++) {
    const sp = getInstrumentSpec(candInsts[i]);
    if (!sp.pitched) continue;
    const isPref = sp.id === prefSpec.id;
    for (let p = 0; p < 12; p++) {
      const mset = new Set();
      for (let k = 0; k < sp.keySemitones.length; k++) {
        mset.add(sp.baseMidi + p + sp.keySemitones[k]);
      }
      candidates.push({ spec: sp, p, mset, isPref });
    }
  }

  let uncovered = normalized.map((_, idx) => idx);
  const chosenLayers = [];

  while (uncovered.length > 0 && chosenLayers.length < Math.max(1, budget)) {
    const counts = new Map();
    for (let i = 0; i < uncovered.length; i++) {
      const m = normalized[uncovered[i]].m;
      counts.set(m, (counts.get(m) || 0) + 1);
    }

    let best = null;
    let bestScore = -1;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      let cov = 0;
      for (const [m, cnt] of counts.entries()) {
        if (cand.mset.has(m)) cov += cnt;
      }
      if (cov === 0) continue;
      // Pillar 5a: Strong 2.6x preferred timbre preference keeps timbre cohesive across chromatic splits
      const score = cov * (cand.isPref ? 2.6 : 1.0) + (cand.p === 0 ? 0.05 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    if (!best) break;

    const assigned = [];
    const nextUncovered = [];
    for (let i = 0; i < uncovered.length; i++) {
      const idx = uncovered[i];
      if (best.mset.has(normalized[idx].m)) assigned.push(normalized[idx]);
      else nextUncovered.push(idx);
    }
    chosenLayers.push({ spec: best.spec, p: best.p, assigned });
    uncovered = nextUncovered;
  }

  // Prune 1-2 stray non-melody micro-layers on sizable tracks (skipped in Unlimited mode for 100% note preservation)
  const minMicroCount = Math.max(2, Math.floor(normalized.length * 0.005));
  const filteredLayers = (!unlimited && chosenLayers.length > 1 && normalized.length >= 40)
    ? chosenLayers.filter((layer, idx) => (
        idx === 0
        || layer.assigned.length > minMicroCount
        || layer.assigned.some((a) => a.n.role === 'melody')
      ))
    : chosenLayers;
  const finalLayers = filteredLayers.length > 0 ? filteredLayers : chosenLayers;

  const builtTracks = [];
  for (let li = 0; li < finalLayers.length; li++) {
    const { spec, p, assigned } = finalLayers[li];
    const pitchName = PITCH_NAMES_BY_SEMITONE[p] || 'C';
    const baseVol = autoBalance ? recommendInstrumentVolume(spec.id) : 90;
    const hasMel = assigned.some((a) => a.n.role === 'melody');
    const vol = Math.round((baseVol + (hasMel ? 6 : 0)) * volScale);
    const rawEntries = assigned.map((a) => [a.n.col, a.m, a.n.holdCols, Boolean(a.n.pedalExtended)]);
    const cleanNotes = dedupAndTrimOverlaps(rawEntries, spec.sustain);
    if (cleanNotes.length === 0) continue;
    const instAlias = getInstrumentDisplayName(spec.id);
    builtTracks.push({
      instrument: makeInstrumentEntry(spec.id, pitchName, instAlias, ICONS[li % 3], vol, midiSourceBase),
      spec,
      pitchSemi: p,
      notes: cleanNotes
    });
  }
  return builtTracks;
}

function finalizeHybridSkysheet(songName, bpm, rootPitch, rootSemi, columnTempos, colTimesMs, builtTracks) {
  const numCols = columnTempos.length;
  const colKeyLayers = Array.from({ length: numCols }, () => new Map());
  const songNoteRows = [];
  const instrumentsOut = [];
  const tracksOut = [];

  for (let lIdx = 0; lIdx < builtTracks.length; lIdx++) {
    const bt = builtTracks[lIdx];
    const instObj = bt.instrument;
    const spec = bt.spec;
    const effSemi = instObj.pitch ? (PITCH_OFFSETS[instObj.pitch] ?? rootSemi) : rootSemi;

    instrumentsOut.push({ ...instObj });
    tracksOut.push({ instrument: { ...instObj }, notes: bt.notes });

    for (let i = 0; i < bt.notes.length; i++) {
      const entry = bt.notes[i];
      const col = entry[0];
      const midi = entry[1];
      const { keyIdx } = midiToSkyKeyWithError(midi, spec, effSemi);
      if (!colKeyLayers[col].has(keyIdx)) colKeyLayers[col].set(keyIdx, new Set());
      colKeyLayers[col].get(keyIdx).add(lIdx);
      const tMs = Math.round(100 + (col < colTimesMs.length ? colTimesMs[col] : col * (60000 / bpm)));
      songNoteRows.push([tMs, lIdx, keyIdx]);
    }
  }

  const columnsOut = [];
  for (let c = 0; c < numCols; c++) {
    const keys = [...colKeyLayers[c].keys()].sort((a, b) => a - b);
    const keyEntries = keys.map((k) => [k, encodeV3Layers([...colKeyLayers[c].get(k)])]);
    columnsOut.push([columnTempos[c], keyEntries]);
  }

  songNoteRows.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]));
  const songNotes = songNoteRows.map(([tMs, lIdx, kIdx]) => ({
    key: `${lIdx + 1}Key${kIdx}`,
    time: tMs
  }));

  return [{
    name: songName,
    type: 'composed',
    bpm,
    pitch: rootPitch,
    version: 5,
    folderId: null,
    data: { isComposed: true, isComposedVersion: true, appName: 'Sky' },
    reverb: true,
    breakpoints: [0],
    instruments: instrumentsOut,
    columnTempos,
    tracks: tracksOut,
    id: `midi-${Date.now().toString(16)}`,
    pitchLevel: rootSemi,
    isComposed: true,
    bitsPerPage: 16,
    isEncrypted: false,
    songNotes,
    columns: columnsOut
  }];
}

/**
 * Inspect binary MIDI metadata & track roles quickly for the Studio UI.
 */
export function inspectMidiSummary(arrayBuffer, fileName = 'MIDI Song', opts = {}) {
  const parsed = parseMidiBinary(arrayBuffer, fileName, opts);
  const grid = buildAdaptiveGrid(parsed.notes, parsed.dominantBpm, 18.0, 45.0, {
    tempoTimeline: parsed.tempoTimeline,
    timeSignatures: parsed.timeSignatures
  });
  const trackMeta = new Map(parsed.tracks.map((tr) => [tr.id, tr]));
  assignVoiceRoles(grid.quantizedNotes, trackMeta);
  const { pitch: autoRootPitch, pct: inScaleRatioPct, pitchFitMap } = selectWeightedRootPitch(
    grid.quantizedNotes,
    parsed.keySignatures
  );

  // Dominant role per source track
  const roleCounts = new Map();
  for (let i = 0; i < grid.quantizedNotes.length; i++) {
    const n = grid.quantizedNotes[i];
    if (!roleCounts.has(n.trackId)) roleCounts.set(n.trackId, { melody: 0, bass: 0, inner: 0, percussion: 0 });
    roleCounts.get(n.trackId)[n.role || 'inner']++;
  }

  const sourceTracks = parsed.tracks.map((tr) => {
    const rc = roleCounts.get(tr.id) || { melody: 0, bass: 0, inner: 0, percussion: 0 };
    let dominantRole = 'inner';
    if (tr.channel === 9 || rc.percussion > 0) dominantRole = 'percussion';
    else if (rc.melody >= rc.bass && rc.melody >= tr.noteCount * 0.25) dominantRole = 'melody';
    else if (rc.bass > rc.melody && rc.bass >= tr.noteCount * 0.25) dominantRole = 'bass';

    return {
      id: tr.id,
      name: tr.name,
      channel: tr.channel,
      program: tr.program,
      noteCount: tr.noteCount,
      minMidi: tr.minMidi,
      maxMidi: tr.maxMidi,
      dominantRole,
      suggestedInstrument: tr.suggestedInstrument
    };
  });

  return {
    songName: parsed.songName,
    durationMs: parsed.durationMs,
    primaryBpm: grid.bpm,
    dominantBpm: parsed.dominantBpm,
    tempoChangeCount: parsed.tempoChangeCount,
    hasPedalEvents: parsed.hasPedalEvents,
    totalNotes: parsed.notes.length,
    autoRootPitch,
    inScaleRatioPct,
    pitchFitMap,
    sourceTracks,
    _parsed: parsed
  };
}

const CONSONANT_SOLO_INTERVALS = new Set([3, 4, 7, 8, 9, 12, 15, 16, 19]);

/**
 * Rank tracks for 1-Pitch mode by musical salience (lead melody, bass, span coverage, user overrides)
 * rather than raw note count, and defer redundant >=85% unison doubles when maxLayers is constrained.
 */
function rankAndFilterTracksFor1Pitch(grouped, trackMeta, overrides, primaryLeadTrackId, maxLayers, isUnlimitedLayers) {
  const tids = [...grouped.keys()];
  let songMinMs = Infinity;
  let songMaxMs = 0;
  for (let i = 0; i < tids.length; i++) {
    const arr = grouped.get(tids[i]);
    for (let j = 0; j < arr.length; j++) {
      const t = arr[j].quantMs || 0;
      if (t < songMinMs) songMinMs = t;
      if (t > songMaxMs) songMaxMs = t;
    }
  }
  const songSpanMs = Math.max(1, songMaxMs - songMinMs);
  const roleBonusMap = { melody: 2500, bass: 1600, inner: 600, percussion: 400 };

  const infoByTid = new Map();
  const scored = tids.map((tid) => {
    const tnotes = grouped.get(tid);
    const meta = trackMeta.get(tid) || {};
    const role = summarizeTrackRole(tnotes, meta.channel);
    let tMin = Infinity;
    let tMax = 0;
    for (let j = 0; j < tnotes.length; j++) {
      const t = tnotes[j].quantMs || 0;
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
    }
    const spanRatio = Math.min(1, Math.max(0, tMax - tMin) / songSpanMs);
    const hasOverride = Boolean(overrides[tid]);
    const isPrimaryLead = Boolean(primaryLeadTrackId && tid === primaryLeadTrackId);
    const score =
      (isPrimaryLead ? 10000 : 0) +
      (hasOverride ? 5000 : 0) +
      (roleBonusMap[role] || 600) +
      spanRatio * 500 +
      Math.min(600, tnotes.length);
    const entry = { tid, role, hasOverride, score, len: tnotes.length };
    infoByTid.set(tid, entry);
    return entry;
  });

  scored.sort((a, b) => (b.score - a.score) || (b.len - a.len));
  if (isUnlimitedLayers || scored.length <= maxLayers) {
    return scored.map((s) => s.tid);
  }

  const kept = [];
  const keptSigSets = [];
  const unisonDeferred = [];

  for (let i = 0; i < scored.length; i++) {
    const item = scored[i];
    const tnotes = grouped.get(item.tid);
    let isRedundantUnison = false;

    if (!item.hasOverride && item.role !== 'percussion' && tnotes.length >= 4) {
      for (let k = 0; k < kept.length; k++) {
        const refInfo = infoByTid.get(kept[k]);
        if (!refInfo || refInfo.role !== item.role) continue;
        const refSet = keptSigSets[k];
        if (!refSet) continue;
        let overlap = 0;
        for (let j = 0; j < tnotes.length; j++) {
          const n = tnotes[j];
          if (refSet.has(`${n.col}:${((n.midi % 12) + 12) % 12}`)) overlap++;
        }
        if (overlap / tnotes.length >= 0.85) {
          isRedundantUnison = true;
          break;
        }
      }
    }

    if (isRedundantUnison) {
      unisonDeferred.push(item.tid);
    } else {
      kept.push(item.tid);
      if (item.role !== 'percussion') {
        const sigSet = new Set();
        for (let j = 0; j < tnotes.length; j++) {
          const n = tnotes[j];
          sigSet.add(`${n.col}:${((n.midi % 12) + 12) % 12}`);
        }
        keptSigSets.push(sigSet);
      } else {
        keptSigSets.push(null);
      }
    }
  }

  return [...kept, ...unisonDeferred].slice(0, maxLayers);
}

/**
 * Full professional MIDI -> Hybrid v3+v5 Skysheet conversion with quantitative audit report.
 */
export function convertMidiBufferWithReport(arrayBuffer, fileName = 'MIDI Song', options = {}) {
  if (options.style === 'classic') {
    return convertMidiClassicWithReport(arrayBuffer, fileName, options);
  }
  const mode = ['1pitch', 'free', 'solo'].includes(options.mode) ? options.mode : '1pitch';
  const usePedal = options.usePedal !== false;
  const autoBalance = options.autoBalanceVolume !== false;
  const softForte = Boolean(options.softForteSplit);
  const velocitySplit = Number.isFinite(options.velocitySplit) ? options.velocitySplit : 72;
  const soloInstName = options.soloInstrument || 'GrandPiano';
  const maxPolyphony = Math.max(1, Math.min(4, Number(options.maxPolyphony) || 3));
  const rawMaxLayers = options.maxLayers;
  const isUnlimitedLayers =
    rawMaxLayers === 0 ||
    rawMaxLayers === '0' ||
    rawMaxLayers === 'unlimited' ||
    rawMaxLayers === Infinity ||
    (rawMaxLayers !== undefined && rawMaxLayers !== null && rawMaxLayers !== '' && Number(rawMaxLayers) <= 0);
  const maxLayers = isUnlimitedLayers
    ? Infinity
    : Math.max(1, Math.min(64, Number(rawMaxLayers) || (mode === 'free' ? 16 : 12)));
  const enabledTrackIds = options.enabledTrackIds instanceof Set ? options.enabledTrackIds : null;
  const overrides = options.trackInstrumentOverrides || {};

  const parsed = options._preParsed || parseMidiBinary(arrayBuffer, fileName, { usePedal });
  const baseNotes = Array.isArray(options.auditedNotesOverride) ? options.auditedNotesOverride : parsed.notes;
  const filteredNotes = enabledTrackIds
    ? baseNotes.filter((n) => enabledTrackIds.has(n.trackId))
    : baseNotes;

  if (filteredNotes.length === 0) {
    throw new Error('Không còn nốt nhạc nào sau khi lọc track.');
  }

  const grid = buildAdaptiveGrid(filteredNotes, parsed.dominantBpm, options.quantTolMs || 18.0, 45.0, {
    tempoTimeline: parsed.tempoTimeline,
    timeSignatures: parsed.timeSignatures
  });
  const { notes: graceCleanNotes, graceNotesResolved } = resolveGraceNoteCollisions(grid.quantizedNotes, grid.colTimesMs);
  const { notes: qNotes, rollsAligned } = alignMicroRolledChords(graceCleanNotes, grid.colTimesMs, grid.columnTempos);
  const trackMeta = new Map(parsed.tracks.map((tr) => [tr.id, tr]));
  const { chordPcsByCol, primaryLeadTrackId } = assignVoiceRoles(qNotes, trackMeta);
  const { pitch: autoRootPitch, semi: autoRootSemi, pct: rawInScalePct, pitchFitMap } = selectWeightedRootPitch(
    qNotes,
    parsed.keySignatures
  );

  let rootPitch = autoRootPitch;
  let rootSemi = autoRootSemi;
  if (options.rootPitch && options.rootPitch !== 'AUTO' && PITCH_OFFSETS[options.rootPitch] !== undefined) {
    rootPitch = options.rootPitch;
    rootSemi = PITCH_OFFSETS[rootPitch];
  }

  const normalizeModulation = options.normalizeModulation !== false;
  let modulatedSections = 0;
  let inScalePct = pitchFitMap?.[rootPitch] ?? rawInScalePct;
  if ((mode === '1pitch' || mode === 'solo') && normalizeModulation) {
    const modRes = normalizeModulatedSections(qNotes, rootSemi, grid.bpm, chordPcsByCol, true);
    modulatedSections = modRes.modulatedSections;
    if (Number.isFinite(modRes.inScalePctAfter)) {
      inScalePct = modRes.inScalePctAfter;
    }
  }

  const builtTracks = [];
  let phraseOctaveShifts = 0;
  let accidentalsResolved = 0;
  let clashesAvoided = 0;
  let droppedClashingInner = 0;
  let bimanualSplits = 0;
  let registerAdaptations = 0;

  if (mode === 'solo') {
    let spec = getInstrumentSpec(soloInstName);
    if (spec.keyCount < 15) spec = getInstrumentSpec('GrandPiano');
    const instLow = spec.baseMidi + rootSemi + spec.keySemitones[0];
    const instHigh = spec.baseMidi + rootSemi + spec.keySemitones[spec.keySemitones.length - 1];

    const pitched = qNotes.filter((n) => n.channel !== 9);
    if (pitched.length === 0) {
      throw new Error('Chế độ Solo 15 phím cần ít nhất 1 track giai điệu (không phải bộ gõ).');
    }
    const melNotes = pitched.filter((n) => n.role === 'melody');
    const { shiftByIdx, shiftedPhrases } = viterbiPhraseOctaveShifts(melNotes, instLow, instHigh);
    phraseOctaveShifts = shiftedPhrases;

    const melShiftAnchors = [];
    for (let i = 0; i < melNotes.length; i++) {
      melShiftAnchors.push({ col: melNotes[i].col, shift: shiftByIdx.get(i) || 0 });
    }
    melShiftAnchors.sort((a, b) => a.col - b.col);

    const getNearestMelShift = (col) => {
      if (melShiftAnchors.length === 0) return 0;
      let lo = 0;
      let hi = melShiftAnchors.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (melShiftAnchors[mid].col < col) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0 && Math.abs(col - melShiftAnchors[lo - 1].col) <= Math.abs(melShiftAnchors[lo].col - col)) {
        return melShiftAnchors[lo - 1].shift;
      }
      return melShiftAnchors[lo].shift;
    };

    const byCol = new Map();
    for (let i = 0; i < pitched.length; i++) {
      const n = pitched[i];
      if (!byCol.has(n.col)) byCol.set(n.col, []);
      byCol.get(n.col).push(n);
    }

    const colsSorted = [...byCol.keys()].sort((a, b) => a - b);

    // Precompute next melody shifted MIDI for 1-note lookahead in resolveAccidental
    const nextMelShiftedByCol = new Map();
    let upcomingMelShifted = null;
    for (let ci = colsSorted.length - 1; ci >= 0; ci--) {
      const col = colsSorted[ci];
      nextMelShiftedByCol.set(col, upcomingMelShifted);
      const bucket = byCol.get(col);
      let topMel = null;
      for (let j = 0; j < bucket.length; j++) {
        if (bucket[j].role === 'melody' && (!topMel || bucket[j].midi > topMel.midi)) {
          topMel = bucket[j];
        }
      }
      if (topMel) {
        upcomingMelShifted = foldMidiIntoOctaveRange(topMel.midi + getNearestMelShift(col), instLow, instHigh);
      }
    }

    const rawEntries = [];
    const lastKeyTimeMs = new Map();
    const beatMs = 60000 / Math.max(60, grid.bpm);
    let lastBassMs = -1e9;
    let prevBassPc = null;
    let prevMelOrig = null;
    let prevMelMapped = null;
    let activeSoloMelEndCol = -1;

    for (let ci = 0; ci < colsSorted.length; ci++) {
      const col = colsSorted[ci];
      const bucket = byCol.get(col);
      const colMs = grid.colTimesMs[col];
      const tc = grid.columnTempos[col] || 0;

      const stepToNextMs = (ci + 1 < colsSorted.length) ? (grid.colTimesMs[colsSorted[ci + 1]] - colMs) : 300;
      const stepFromPrevMs = (ci > 0) ? (colMs - grid.colTimesMs[colsSorted[ci - 1]]) : 300;
      const localFastStep = Math.min(stepToNextMs, stepFromPrevMs);
      const effCap = maxPolyphony === 1
        ? 1
        : (localFastStep < 105
            ? 1
            : ((localFastStep < 175 || tc >= 2) ? Math.min(maxPolyphony, 2) : maxPolyphony));

      const melList = bucket.filter((n) => n.role === 'melody').sort((a, b) => (b.midi - a.midi) || (b.velocity - a.velocity));
      const bassList = bucket.filter((n) => n.role === 'bass').sort((a, b) => (a.midi - b.midi) || (b.velocity - a.velocity));
      const innerList = bucket.filter((n) => n.role === 'inner');

      const chosenMidis = [];
      const chosenKeys = new Set();
      const chosenPcs = new Set();
      const chordPcs = chordPcsByCol.get(col);
      const colShift = getNearestMelShift(col);
      let leadNote = melList.length > 0 ? melList[0] : null;

      // Interlude fill: when no melody starts and previous melody is no longer sustaining,
      // promote the highest inner note using interpolated octave shift so bridges keep singing.
      if (!leadNote && col >= activeSoloMelEndCol && innerList.length > 0) {
        let bestIdx = 0;
        for (let ii = 1; ii < innerList.length; ii++) {
          if (
            innerList[ii].midi > innerList[bestIdx].midi ||
            (innerList[ii].midi === innerList[bestIdx].midi && innerList[ii].velocity > innerList[bestIdx].velocity)
          ) {
            bestIdx = ii;
          }
        }
        leadNote = innerList.splice(bestIdx, 1)[0];
      }

      if (leadNote) {
        const shifted = foldMidiIntoOctaveRange(leadNote.midi + colShift, instLow, instHigh);
        const nextMelOrig = nextMelShiftedByCol.get(col) ?? null;
        const res = resolveAccidental(
          shifted,
          spec,
          rootSemi,
          'melody',
          leadNote.durMs,
          [],
          chordPcs,
          prevMelOrig,
          prevMelMapped,
          null,
          nextMelOrig
        );
        if (res) {
          if (colMs - (lastKeyTimeMs.get(res.keyIdx) ?? -1e9) >= 55) {
            rawEntries.push([col, res.actualMidi, leadNote.holdCols, Boolean(leadNote.pedalExtended)]);
            chosenMidis.push(res.actualMidi);
            chosenKeys.add(res.keyIdx);
            chosenPcs.add(((res.actualMidi % 12) + 12) % 12);
            lastKeyTimeMs.set(res.keyIdx, colMs);
            prevMelOrig = shifted;
            prevMelMapped = res.actualMidi;
            const physRatio = leadNote.pedalExtended
              ? Math.min(1, (leadNote.keyDurMs || leadNote.durMs) / Math.max(1, leadNote.durMs))
              : 1;
            const physSpan = Math.max(1, Math.round((leadNote.holdCols || 1) * physRatio));
            activeSoloMelEndCol = Math.max(activeSoloMelEndCol, col + physSpan);
          }
          if (res.wasAccidental) accidentalsResolved++;
          if (res.clashAvoided) clashesAvoided++;
        }
      }

      if (bassList.length > 0 && chosenKeys.size < effCap) {
        const bn = bassList[0];
        const bassPc = ((bn.midi % 12) + 12) % 12;
        const beatRem = colMs % beatMs;
        const isBeatAligned = tc === 0 || beatRem <= 22 || (beatMs - beatRem) <= 22;
        const bassRootChanged = prevBassPc !== null && bassPc !== prevBassPc;
        const allowBass =
          chosenKeys.size === 0 ||
          (bassRootChanged && colMs - lastBassMs >= 140) ||
          (isBeatAligned && colMs - lastBassMs >= 210) ||
          (colMs - lastBassMs >= 320);

        if (allowBass) {
          let bm = bn.midi;
          const minChosen = chosenMidis.length > 0 ? Math.min(...chosenMidis) : instLow + 15;
          const openCeiling = chosenMidis.length > 0 ? minChosen - 5 : instLow + 12;
          const strictCeiling = chosenMidis.length > 0 ? minChosen - 3 : instHigh;
          while (bm < instLow) bm += 12;
          while (bm > Math.min(instHigh, openCeiling) && bm - 12 >= instLow) bm -= 12;
          if (bm > strictCeiling && bm - 12 >= instLow) bm -= 12;
          if (bm <= instHigh && (chosenMidis.length === 0 || bm <= strictCeiling)) {
            const res = resolveAccidental(bm, spec, rootSemi, 'bass', bn.durMs, chosenMidis, chordPcs, null, null);
            if (res) {
              if (!chosenKeys.has(res.keyIdx) && colMs - (lastKeyTimeMs.get(res.keyIdx) ?? -1e9) >= 55) {
                rawEntries.push([col, res.actualMidi, bn.holdCols, Boolean(bn.pedalExtended)]);
                chosenMidis.push(res.actualMidi);
                chosenKeys.add(res.keyIdx);
                chosenPcs.add(((res.actualMidi % 12) + 12) % 12);
                lastKeyTimeMs.set(res.keyIdx, colMs);
                lastBassMs = colMs;
                prevBassPc = bassPc;
              }
              if (res.wasAccidental) accidentalsResolved++;
              if (res.clashAvoided) clashesAvoided++;
            }
          }
        }
      }

      if (innerList.length > 0 && chosenKeys.size < effCap) {
        const melActual = chosenMidis.length > 0 ? chosenMidis[0] : null;
        const scoredInner = [];
        for (let ii = 0; ii < innerList.length; ii++) {
          const inn = innerList[ii];
          const im = foldMidiIntoOctaveRange(inn.midi + colShift, instLow, instHigh);
          const res = resolveAccidental(
            im,
            spec,
            rootSemi,
            'inner',
            inn.durMs,
            chosenMidis,
            chordPcs,
            null,
            null,
            melActual
          );
          if (!res) {
            droppedClashingInner++;
            continue;
          }
          const clashes = chosenMidis.some((cm) => Math.abs(res.actualMidi - cm) === 1 || Math.abs(res.actualMidi - cm) === 13);
          if (clashes) {
            droppedClashingInner++;
            continue;
          }
          const intervalBelow = melActual !== null ? (melActual - res.actualMidi) : 0;
          const consonanceBonus = (melActual !== null && CONSONANT_SOLO_INTERVALS.has(intervalBelow)) ? 25 : 0;
          const pc = ((res.actualMidi % 12) + 12) % 12;
          const diversityBonus = !chosenPcs.has(pc) ? 20 : 0;
          const abovePenalty = (melActual !== null && res.actualMidi > melActual) ? -40 : 0;
          const score = (inn.velocity ?? 80) * 0.4 + consonanceBonus + diversityBonus + abovePenalty;
          scoredInner.push({ inn, res, pc, score });
        }
        scoredInner.sort((a, b) => b.score - a.score);

        for (let si = 0; si < scoredInner.length && chosenKeys.size < effCap; si++) {
          const { inn, res, pc } = scoredInner[si];
          const tooCloseMuddy = chosenMidis.some((cm) => {
            const d = Math.abs(res.actualMidi - cm);
            if (d <= 2 || d === 13) return true;
            if (res.actualMidi < instLow + 7 && d < 4) return true;
            return false;
          });
          if (tooCloseMuddy) {
            droppedClashingInner++;
            continue;
          }
          if (!chosenKeys.has(res.keyIdx) && colMs - (lastKeyTimeMs.get(res.keyIdx) ?? -1e9) >= 55) {
            rawEntries.push([col, res.actualMidi, inn.holdCols, Boolean(inn.pedalExtended)]);
            chosenMidis.push(res.actualMidi);
            chosenKeys.add(res.keyIdx);
            chosenPcs.add(pc);
            lastKeyTimeMs.set(res.keyIdx, colMs);
          }
          if (res.wasAccidental) accidentalsResolved++;
          if (res.clashAvoided) clashesAvoided++;
        }
      }
    }

    const cleanNotes = dedupAndTrimOverlaps(rawEntries, spec.sustain);
    const vol = autoBalance ? recommendInstrumentVolume(spec.id) : 95;
    builtTracks.push({
      instrument: makeInstrumentEntry(spec.id, '', getInstrumentDisplayName(spec.id), 'border', vol, {
        trackName: 'Solo 15-Key',
        program: 0,
        channel: 0,
        role: 'solo',
        split: ''
      }),
      spec,
      pitchSemi: rootSemi,
      notes: cleanNotes
    });
  } else {
    const grouped = new Map();
    for (let i = 0; i < qNotes.length; i++) {
      const n = qNotes[i];
      if (!grouped.has(n.trackId)) grouped.set(n.trackId, []);
      grouped.get(n.trackId).push(n);
    }
    const orderedTids = [...grouped.keys()].sort((a, b) => grouped.get(b).length - grouped.get(a).length);

    if (mode === 'free') {
      let budget = isUnlimitedLayers ? Infinity : Math.max(2, maxLayers);
      let bimanualSlack = isUnlimitedLayers ? Infinity : Math.max(0, maxLayers - orderedTids.length);
      for (let ti = 0; ti < orderedTids.length && budget > 0; ti++) {
        const tid = orderedTids[ti];
        const tnotes = grouped.get(tid);
        const meta = trackMeta.get(tid) || {};
        const instId = overrides[tid] || meta.suggestedInstrument || 'GrandPiano';
        const spec = getInstrumentSpec(instId);

        if (!spec.pitched || meta.channel === 9) {
          const instAlias = getInstrumentDisplayName(spec.id);
          const baseSource = {
            trackName: meta.name || '',
            program: meta.program ?? 0,
            channel: (meta.channel ?? 0) + 1,
            role: 'percussion',
            split: ''
          };
          const cleanNotes = buildPercussionEntries(tnotes, spec);
          if (cleanNotes.length > 0) {
            const vol = autoBalance ? recommendInstrumentVolume(spec.id) : 85;
            builtTracks.push({
              instrument: makeInstrumentEntry(spec.id, '', instAlias, ICONS[builtTracks.length % 3], vol, baseSource),
              spec,
              pitchSemi: 0,
              notes: cleanNotes
            });
            budget--;
          }
          continue;
        }

        const hands = splitBimanualTrackIfNeeded(
          tid,
          tnotes,
          spec,
          meta,
          Boolean(overrides[tid]),
          bimanualSlack,
          isUnlimitedLayers
        );
        if (hands.length > 1) {
          bimanualSplits++;
          bimanualSlack = Math.max(0, bimanualSlack - 1);
        }

        for (let hi = 0; hi < hands.length && budget > 0; hi++) {
          const hand = hands[hi];
          const buckets = softForte
            ? [
                {
                  source: { ...hand.source, split: hand.source.split ? `${hand.source.split} · Forte` : 'Forte' },
                  notes: hand.notes.filter((n) => n.velocity >= velocitySplit),
                  scale: 1.0
                },
                {
                  source: { ...hand.source, split: hand.source.split ? `${hand.source.split} · Soft` : 'Soft' },
                  notes: hand.notes.filter((n) => n.velocity < velocitySplit),
                  scale: 0.72
                }
              ].filter((b) => b.notes.length > 0)
            : [{ source: hand.source, notes: hand.notes, scale: 1.0 }];

          for (let bi = 0; bi < buckets.length && budget > 0; bi++) {
            const b = buckets[bi];
            const built = solveFreePitchForGroup(
              b.notes,
              hand.spec.id,
              b.source,
              b.scale,
              autoBalance,
              budget,
              isUnlimitedLayers
            );
            builtTracks.push(...built);
            budget -= built.length;
          }
        }
      }

      const firstPitched = builtTracks.find((t) => t.instrument.pitch);
      if (firstPitched) {
        rootPitch = firstPitched.instrument.pitch;
        rootSemi = PITCH_OFFSETS[rootPitch] ?? 0;
      }
    } else {
      // mode === '1pitch' (salience ranking, broken-arpeggio bimanual split, pitch-aware register match, two-pass anti-clash)
      const selectedTids = rankAndFilterTracksFor1Pitch(
        grouped,
        trackMeta,
        overrides,
        primaryLeadTrackId,
        maxLayers,
        isUnlimitedLayers
      );
      let bimanualSlack = isUnlimitedLayers ? Infinity : Math.max(0, maxLayers - selectedTids.length);
      const pitchedJobs = [];
      const percussionBuilt = [];

      for (let ti = 0; ti < selectedTids.length; ti++) {
        const tid = selectedTids[ti];
        const tnotes = grouped.get(tid);
        const meta = trackMeta.get(tid) || {};
        const hasOverride = Boolean(overrides[tid]);
        const instId = overrides[tid] || meta.suggestedInstrument || 'GrandPiano';
        const spec = getInstrumentSpec(instId);

        if (!spec.pitched || meta.channel === 9) {
          const instAlias = getInstrumentDisplayName(spec.id);
          const baseSource = {
            trackName: meta.name || '',
            program: meta.program ?? 0,
            channel: (meta.channel ?? 0) + 1,
            role: 'percussion',
            split: ''
          };
          const cleanNotes = buildPercussionEntries(tnotes, spec);
          if (cleanNotes.length > 0) {
            const vol = autoBalance ? recommendInstrumentVolume(spec.id) : 85;
            percussionBuilt.push({
              orderIdx: ti,
              track: {
                instrument: makeInstrumentEntry(spec.id, '', instAlias, ICONS[0], vol, baseSource),
                spec,
                pitchSemi: 0,
                notes: cleanNotes
              }
            });
          }
          continue;
        }

        const hands = splitBimanualTrackIfNeeded(
          tid,
          tnotes,
          spec,
          meta,
          hasOverride,
          bimanualSlack,
          isUnlimitedLayers,
          rootSemi
        );
        if (hands.length > 1) {
          bimanualSplits++;
          bimanualSlack = Math.max(0, bimanualSlack - 1);
        }

        for (let hi = 0; hi < hands.length; hi++) {
          const hand = hands[hi];
          const adaptedRes = adaptInstrumentToRootPitch(hand.spec, hand.notes, rootSemi, hasOverride);
          const hSpec = adaptedRes.spec;
          if (adaptedRes.adapted) registerAdaptations++;
          const instLow = hSpec.baseMidi + rootSemi + hSpec.keySemitones[0];
          const instHigh = hSpec.baseMidi + rootSemi + hSpec.keySemitones[hSpec.keySemitones.length - 1];
          const { shiftByIdx, shiftedPhrases } = viterbiPhraseOctaveShifts(hand.notes, instLow, instHigh);
          phraseOctaveShifts += shiftedPhrases;

          const indexedAll = hand.notes.map((n, i) => ({
            i,
            n,
            shifted: foldMidiIntoOctaveRange(n.midi + (shiftByIdx.get(i) || 0), instLow, instHigh)
          }));

          const canSoftForte = softForte && (
            isUnlimitedLayers ||
            (pitchedJobs.length + percussionBuilt.length + (selectedTids.length - ti) + 1 <= maxLayers)
          );
          const subBuckets = canSoftForte
            ? [
                {
                  source: { ...hand.source, split: hand.source.split ? `${hand.source.split} · Forte` : 'Forte' },
                  items: indexedAll.filter((x) => x.n.velocity >= velocitySplit),
                  scale: 1.0
                },
                {
                  source: { ...hand.source, split: hand.source.split ? `${hand.source.split} · Soft` : 'Soft' },
                  items: indexedAll.filter((x) => x.n.velocity < velocitySplit),
                  scale: 0.72
                }
              ].filter((b) => b.items.length > 0)
            : [{ source: hand.source, items: indexedAll, scale: 1.0 }];

          for (let bi = 0; bi < subBuckets.length; bi++) {
            const sb = subBuckets[bi];
            pitchedJobs.push({
              orderIdx: ti,
              spec: hSpec,
              instAlias: getInstrumentDisplayName(hSpec.id),
              source: sb.source,
              scale: sb.scale,
              items: sb.items,
              rawEntries: [],
              hasMel: sb.items.some((x) => x.n.role === 'melody')
            });
          }
        }
      }

      // Pass 1a: Resolve all MELODY notes first -> build actual post-shift anchor & ceiling map
      // Pass 1b: Resolve all BASS notes against mapped melody anchors
      // Pass 2:  Resolve all INNER notes against actual mapped anchors & melody ceiling
      const numCols = grid.columnTempos.length;
      const mappedAnchorsByCol = new Map();
      const mappedMelodyByCol = new Map();

      const recordAnchor = (col, actualMidi, holdCols, isSustain, isMelody) => {
        const span = Math.min(isSustain ? 6 : 2, Math.max(1, holdCols));
        const endC = Math.min(numCols - 1, col + span - 1);
        for (let c = col; c <= endC; c++) {
          if (!mappedAnchorsByCol.has(c)) mappedAnchorsByCol.set(c, []);
          mappedAnchorsByCol.get(c).push(actualMidi);
          if (isMelody) {
            const prev = mappedMelodyByCol.get(c);
            if (prev === undefined || actualMidi > prev) mappedMelodyByCol.set(c, actualMidi);
          }
        }
      };

      // Pass 1a: Melody (with 1-note lookahead)
      for (let ji = 0; ji < pitchedJobs.length; ji++) {
        const job = pitchedJobs[ji];
        const melItems = [];
        for (let j = 0; j < job.items.length; j++) {
          if (job.items[j].n.role === 'melody') melItems.push(job.items[j]);
        }
        let prevMelOrig = null;
        let prevMelMapped = null;
        for (let mi = 0; mi < melItems.length; mi++) {
          const { n, shifted } = melItems[mi];
          const nextMelOrig = mi + 1 < melItems.length ? melItems[mi + 1].shifted : null;
          const res = resolveAccidental(
            shifted,
            job.spec,
            rootSemi,
            'melody',
            n.durMs,
            mappedAnchorsByCol.get(n.col) || [],
            chordPcsByCol.get(n.col),
            prevMelOrig,
            prevMelMapped,
            null,
            nextMelOrig
          );
          if (!res) continue;
          job.rawEntries.push([n.col, res.actualMidi, n.holdCols, Boolean(n.pedalExtended)]);
          recordAnchor(n.col, res.actualMidi, n.holdCols, job.spec.sustain, true);
          prevMelOrig = shifted;
          prevMelMapped = res.actualMidi;
          if (res.wasAccidental) accidentalsResolved++;
          if (res.clashAvoided) clashesAvoided++;
        }
      }

      // Pass 1b: Bass
      for (let ji = 0; ji < pitchedJobs.length; ji++) {
        const job = pitchedJobs[ji];
        for (let j = 0; j < job.items.length; j++) {
          const { n, shifted } = job.items[j];
          if (n.role !== 'bass') continue;
          const res = resolveAccidental(
            shifted,
            job.spec,
            rootSemi,
            'bass',
            n.durMs,
            mappedAnchorsByCol.get(n.col) || [],
            chordPcsByCol.get(n.col),
            null,
            null,
            null
          );
          if (!res) continue;
          job.rawEntries.push([n.col, res.actualMidi, n.holdCols, Boolean(n.pedalExtended)]);
          recordAnchor(n.col, res.actualMidi, n.holdCols, job.spec.sustain, false);
          if (res.wasAccidental) accidentalsResolved++;
          if (res.clashAvoided) clashesAvoided++;
        }
      }

      // Pass 2: Inner voices scored strictly against actual mapped anchors & melody ceiling
      for (let ji = 0; ji < pitchedJobs.length; ji++) {
        const job = pitchedJobs[ji];
        for (let j = 0; j < job.items.length; j++) {
          const { n, shifted } = job.items[j];
          if (n.role === 'melody' || n.role === 'bass') continue;
          const melCeil = mappedMelodyByCol.has(n.col) ? mappedMelodyByCol.get(n.col) : null;
          const res = resolveAccidental(
            shifted,
            job.spec,
            rootSemi,
            'inner',
            n.durMs,
            mappedAnchorsByCol.get(n.col) || [],
            chordPcsByCol.get(n.col),
            null,
            null,
            melCeil
          );
          if (!res) {
            droppedClashingInner++;
            continue;
          }
          job.rawEntries.push([n.col, res.actualMidi, n.holdCols, Boolean(n.pedalExtended)]);
          recordAnchor(n.col, res.actualMidi, Math.min(2, n.holdCols), job.spec.sustain, false);
          if (res.wasAccidental) accidentalsResolved++;
          if (res.clashAvoided) clashesAvoided++;
        }
      }

      // Merge pitched and percussion in original track importance order
      const mergedOrdered = [];
      for (let ji = 0; ji < pitchedJobs.length; ji++) {
        const job = pitchedJobs[ji];
        const cleanNotes = dedupAndTrimOverlaps(job.rawEntries, job.spec.sustain);
        if (cleanNotes.length === 0) continue;
        const baseVol = autoBalance ? recommendInstrumentVolume(job.spec.id) : 90;
        const vol = Math.round((baseVol + (job.hasMel ? 6 : 0)) * job.scale);
        mergedOrdered.push({
          orderIdx: job.orderIdx,
          track: {
            instrument: makeInstrumentEntry(job.spec.id, '', job.instAlias, ICONS[0], vol, job.source),
            spec: job.spec,
            pitchSemi: rootSemi,
            notes: cleanNotes
          }
        });
      }
      for (let pi = 0; pi < percussionBuilt.length; pi++) {
        mergedOrdered.push(percussionBuilt[pi]);
      }
      mergedOrdered.sort((a, b) => a.orderIdx - b.orderIdx);
      for (let i = 0; i < mergedOrdered.length; i++) {
        const tr = mergedOrdered[i].track;
        tr.instrument.icon = ICONS[builtTracks.length % 3];
        builtTracks.push(tr);
      }
    }
  }

  const skysheetJson = finalizeHybridSkysheet(
    parsed.songName,
    grid.bpm,
    rootPitch,
    rootSemi,
    grid.columnTempos,
    grid.colTimesMs,
    builtTracks
  );

  const song = skysheetJson[0];
  let noteCount = 0;
  let heldNoteCount = 0;
  for (let i = 0; i < song.tracks.length; i++) {
    const trNotes = song.tracks[i].notes;
    noteCount += trNotes.length;
    for (let j = 0; j < trNotes.length; j++) {
      if (trNotes[j].length >= 3 && trNotes[j][2] >= 2) heldNoteCount++;
    }
  }

  const report = {
    style: 'enhanced',
    mode,
    unlimitedLayers: isUnlimitedLayers,
    rootPitch,
    autoRootPitch,
    bpm: grid.bpm,
    layerCount: song.tracks.length,
    noteCount,
    heldNoteCount,
    columnCount: song.columnTempos.length,
    inScalePct,
    pitchFitMap,
    medianErrorMs: grid.medianErrorMs,
    p95ErrorMs: grid.p95ErrorMs,
    phraseOctaveShifts,
    accidentalsResolved,
    clashesAvoided,
    droppedClashingInner,
    graceNotesResolved,
    rollsAligned,
    modulatedSections,
    registerAdaptations,
    bimanualSplits,
    isTripletGrid: Boolean(grid.isTripletGrid),
    ghostNotesRemoved: options.auditStats?.ghostNotesRemoved || 0,
    pedalTailsTrimmed: options.auditStats?.pedalTailsTrimmed || 0,
    invariantOk: song.songNotes.length === noteCount && song.columns.length === song.columnTempos.length
  };

  return { skysheetJson, report };
}

/**
 * Convert a MIDI binary once into BOTH styles ('enhanced' & 'classic') sharing a single SMF binary parse.
 */
export function convertMidiDualStyles(arrayBuffer, fileName = 'MIDI Song', options = {}) {
  const usePedal = options.usePedal !== false;
  const parsed = options._preParsed || parseMidiBinary(arrayBuffer, fileName, { usePedal });
  const sharedOpts = { ...options, _preParsed: parsed };
  const enhanced = convertMidiBufferWithReport(arrayBuffer, fileName, { ...sharedOpts, style: 'enhanced' });
  const classic = convertMidiClassicWithReport(arrayBuffer, fileName, { ...sharedOpts, style: 'classic' });
  return { enhanced, classic };
}

/**
 * Backward-compatible entrypoint: Parse binary Standard MIDI File (.mid/.midi) into Hybrid v3+v5 Skysheet.
 */
export function parseMidiToSkysheet(arrayBuffer, fileName = 'MIDI Song', options = {}) {
  return convertMidiBufferWithReport(arrayBuffer, fileName, options).skysheetJson;
}
