/**
 * Classic (Original) MIDI -> Hybrid v3+v5 Skysheet Conversion Style (`style: 'classic'`).
 * Preserves 100% of the original direct conversion logic:
 * - Uniform single-BPM adaptive divisor grid (`TEMPO_DIVISORS = [1, 2, 4, 8]`)
 * - Direct per-column top/bottom melody/bass assignment
 * - Pure diatonic Major scale root-pitch scoring
 * - Single-pass per-track Viterbi octave shifting & accidental resolution (no bimanual splitting, no micro-layer pruning)
 * - Modulo drum mapping (`n.midi % spec.keyCount`) & register fallback ladder (`1.25x` timbre weight)
 * - Supports `maxLayers = 0` ('Không giới hạn') cleanly.
 *
 * Pure module — zero DOM dependencies (100% Worker & Node-safe).
 */

import { KEY_SEMITONES, PITCH_OFFSETS, TEMPO_DIVISORS } from '../config/skyConstants.js';
import {
  INSTRUMENT_BASE_MIDI,
  getInstrumentDisplayName,
  recommendInstrumentVolume,
  resolveBuiltinInstrument
} from '../config/instruments.js';
import { midiToSkyKey } from './skysheetParser.js';
import { encodeV3Layers, parseMidiBinary } from './midiParser.js';
import { enforceV5SustainLaws, normalizeSoloPolyphony, validate14Invariants } from './bespokeCore.js';

const PITCH_NAMES_BY_SEMITONE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SKY_MAJOR_INTERVALS = new Set([0, 2, 4, 5, 7, 9, 11]);
const VITERBI_SHIFTS = [-36, -24, -12, 0, 12, 24, 36];
const ICONS = ['border', 'line', 'circle'];

const REGISTER_FALLBACK_LADDER = [
  'Contrabass',
  'Cello',
  'Harp',
  'GrandPiano',
  'WinterPiano',
  'SFX_ChimeSynth'
];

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

function normalizeBaseBpm(rawBpm) {
  let bpm = Number(rawBpm) > 0 ? Number(rawBpm) : 120;
  while (bpm < 80) bpm *= 2;
  while (bpm > 300) bpm *= 0.5;
  return Math.max(60, Math.min(320, Math.round(bpm)));
}

function buildAdaptiveGridClassic(notes, dominantBpm, tolMs = 18.0, minSubstepMs = 45.0) {
  const baseBpm = normalizeBaseBpm(dominantBpm);
  const beatMs = 60000 / baseBpm;
  if (!notes || notes.length === 0) {
    return {
      bpm: baseBpm,
      columnTempos: [0],
      colTimesMs: [0, beatMs],
      quantizedNotes: [],
      medianErrorMs: 0,
      maxErrorMs: 0,
      p95ErrorMs: 0
    };
  }

  let minStart = Infinity;
  for (let i = 0; i < notes.length; i++) {
    if (notes[i].startMs < minStart) minStart = notes[i].startMs;
  }
  const shiftMs = minStart > 500 ? minStart : 0;
  let maxStart = 0;
  for (let i = 0; i < notes.length; i++) {
    const t = Math.max(0, notes[i].startMs - shiftMs);
    if (t > maxStart) maxStart = t;
  }

  const totalBeats = Math.max(1, Math.ceil((maxStart + beatMs * 0.5) / beatMs) + 1);
  const onsetsByBeat = Array.from({ length: totalBeats }, () => []);
  for (let i = 0; i < notes.length; i++) {
    const t = Math.max(0, notes[i].startMs - shiftMs);
    const bIdx = Math.min(totalBeats - 1, Math.floor(t / beatMs));
    onsetsByBeat[bIdx].push(t - bIdx * beatMs);
  }

  const columnTempos = [];
  const colTimesMs = [];
  let cursorMs = 0;

  for (let b = 0; b < totalBeats; b++) {
    const local = onsetsByBeat[b];
    let chosenTc = 0;
    if (local.length > 0) {
      let bestTc = 0;
      let bestMaxErr = Infinity;
      let satisfied = false;
      for (let tc = 0; tc < TEMPO_DIVISORS.length; tc++) {
        const div = TEMPO_DIVISORS[tc];
        const step = beatMs / div;
        if (tc > 0 && step < minSubstepMs) break;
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
        if (maxErr <= tolMs) {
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

  const quantizedNotes = [];
  const errors = [];

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const tStart = Math.max(0, n.startMs - shiftMs);
    const tEnd = Math.max(tStart + 40, n.endMs - shiftMs);
    const col = findNearestCol(tStart);
    const err = Math.abs(tStart - colTimesMs[col]);
    errors.push(err);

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

  errors.sort((a, b) => a - b);
  const medianErrorMs = errors.length > 0 ? Math.round(errors[Math.floor(errors.length / 2)] * 10) / 10 : 0;
  const p95ErrorMs = errors.length > 0 ? Math.round(errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.95))] * 10) / 10 : 0;

  return {
    bpm: baseBpm,
    columnTempos,
    colTimesMs,
    quantizedNotes,
    medianErrorMs,
    maxErrorMs: Math.round((errors.at(-1) ?? 0) * 10) / 10,
    p95ErrorMs
  };
}

function assignVoiceRolesClassic(qNotes) {
  const pitchedMidis = [];
  for (let i = 0; i < qNotes.length; i++) {
    if (qNotes[i].channel !== 9) pitchedMidis.push(qNotes[i].midi);
  }
  pitchedMidis.sort((a, b) => a - b);
  const medianMidi = pitchedMidis.length > 0 ? pitchedMidis[Math.floor(pitchedMidis.length / 2)] : 60;

  const byCol = new Map();
  for (let i = 0; i < qNotes.length; i++) {
    const n = qNotes[i];
    if (!byCol.has(n.col)) byCol.set(n.col, []);
    byCol.get(n.col).push(n);
  }

  const chordPcsByCol = new Map();
  const refMidisByCol = new Map();

  for (const [col, bucket] of byCol.entries()) {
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
    for (let i = 1; i < pNotes.length; i++) {
      const cur = pNotes[i];
      if (cur.midi > top.midi || (cur.midi === top.midi && cur.velocity > top.velocity)) top = cur;
      if (cur.midi < low.midi || (cur.midi === low.midi && cur.velocity > low.velocity)) low = cur;
    }
    top.role = 'melody';
    if (low !== top && low.midi <= medianMidi + 2) {
      low.role = 'bass';
    }

    const pcs = new Set();
    for (let i = 0; i < pNotes.length; i++) pcs.add(((pNotes[i].midi % 12) + 12) % 12);
    const refs = [top.midi];
    if (low !== top) refs.push(low.midi);
    chordPcsByCol.set(col, pcs);
    refMidisByCol.set(col, refs);
  }

  return { chordPcsByCol, refMidisByCol };
}

function selectWeightedRootPitchClassic(qNotes) {
  const roleW = { melody: 3.2, bass: 2.2, inner: 1.0 };
  let totalW = 0;
  const pitched = [];
  for (let i = 0; i < qNotes.length; i++) {
    if (qNotes[i].channel !== 9) {
      pitched.push(qNotes[i]);
      totalW += roleW[qNotes[i].role] || 1.0;
    }
  }
  if (pitched.length === 0) return { pitch: 'C', semi: 0, pct: 100 };

  let bestSemi = 0;
  let bestScore = -1;
  for (let p = 0; p < 12; p++) {
    let score = 0;
    for (let i = 0; i < pitched.length; i++) {
      const deg = ((pitched[i].midi - p) % 12 + 12) % 12;
      if (SKY_MAJOR_INTERVALS.has(deg)) {
        score += roleW[pitched[i].role] || 1.0;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestSemi = p;
    }
  }
  const pct = Math.round((bestScore / Math.max(1e-9, totalW)) * 1000) / 10;
  return { pitch: PITCH_NAMES_BY_SEMITONE[bestSemi] || 'C', semi: bestSemi, pct };
}

function viterbiPhraseOctaveShiftsClassic(trackNotes, instLow, instHigh, phraseGapMs = 250) {
  if (!trackNotes || trackNotes.length === 0) return { shiftByIdx: new Map(), shiftedPhrases: 0 };

  const ordered = trackNotes.map((n, origIdx) => ({ origIdx, n }))
    .sort((a, b) => (a.n.quantMs - b.n.quantMs) || (a.n.midi - b.n.midi));

  const phrases = [];
  let cur = [];
  let prevEndMs = -1e9;

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    if (cur.length > 0 && item.n.quantMs - prevEndMs >= phraseGapMs) {
      phrases.push(cur);
      cur = [];
    }
    cur.push(item);
    const endMs = item.n.quantMs + (item.n.durMs || 120);
    if (endMs > prevEndMs) prevEndMs = endMs;
  }
  if (cur.length > 0) phrases.push(cur);

  const center = 0.5 * (instLow + instHigh);
  const nStates = VITERBI_SHIFTS.length;
  const nPhrases = phrases.length;
  const dp = Array.from({ length: nPhrases }, () => new Float64Array(nStates));
  const back = Array.from({ length: nPhrases }, () => new Int8Array(nStates));

  const phraseCost = (phrase, shift) => {
    let cost = 2.5 * Math.abs(shift) / 12;
    for (let i = 0; i < phrase.length; i++) {
      const n = phrase[i].n;
      const m = n.midi + shift;
      const w = n.role === 'melody' ? 3.0 : (n.role === 'bass' ? 2.0 : 1.0);
      if (m < instLow) cost += w * (40 + 4 * (instLow - m));
      else if (m > instHigh) cost += w * (40 + 4 * (m - instHigh));
      cost += 0.12 * Math.abs(m - center);
    }
    return cost;
  };

  for (let si = 0; si < nStates; si++) {
    dp[0][si] = phraseCost(phrases[0], VITERBI_SHIFTS[si]);
  }

  for (let pi = 1; pi < nPhrases; pi++) {
    for (let si = 0; si < nStates; si++) {
      const sh = VITERBI_SHIFTS[si];
      const em = phraseCost(phrases[pi], sh);
      let bestPrevCost = Infinity;
      let bestPrevIdx = 0;
      for (let psi = 0; psi < nStates; psi++) {
        const cand = dp[pi - 1][psi] + 25 * Math.abs(sh - VITERBI_SHIFTS[psi]) / 12;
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

function resolveAccidentalClassic(shiftedMidi, spec, pitchSemi, role, durMs, refMidis, chordPcs, prevMelOrig, prevMelMapped) {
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

  let bestChoice = bestK;
  let bestCost = Infinity;
  for (let k = 0; k < scale.length; k++) {
    const actual = base + scale[k];
    if (Math.abs(actual - shiftedMidi) > 4 && k !== bestK) continue;
    let cost = 18 * Math.abs(actual - shiftedMidi);
    if (hasClash(actual)) cost += 1000;
    if (role === 'inner') {
      for (let i = 0; i < refMidis.length; i++) {
        if (Math.abs(actual - refMidis[i]) === 11) {
          cost += 80;
          break;
        }
      }
    }
    if (role === 'melody' && prevMelOrig !== null && prevMelMapped !== null) {
      const origDir = signNum(shiftedMidi - prevMelOrig);
      const mapDir = signNum(actual - prevMelMapped);
      if (origDir !== 0 && mapDir !== origDir) cost += 180;
    }
    if (chordPcs && chordPcs.has(((actual % 12) + 12) % 12)) {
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

function makeInstrumentEntryClassic(instId, pitchStr, alias, icon, volume, midiSource = null) {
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

function summarizeTrackRoleClassic(notes, channel) {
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

function dedupAndTrimOverlapsClassic(rawEntries, sustainable) {
  const byColMidi = new Map();
  for (let i = 0; i < rawEntries.length; i++) {
    const [col, midi, hold] = rawEntries[i];
    const k = `${col}:${midi}`;
    const prev = byColMidi.get(k);
    if (prev === undefined || hold > prev) byColMidi.set(k, hold);
  }

  const byMidi = new Map();
  for (const [k, hold] of byColMidi.entries()) {
    const sep = k.indexOf(':');
    const col = Number(k.slice(0, sep));
    const midi = Number(k.slice(sep + 1));
    if (!byMidi.has(midi)) byMidi.set(midi, []);
    byMidi.get(midi).push([col, hold]);
  }

  const out = [];
  for (const [midi, items] of byMidi.entries()) {
    items.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < items.length; i++) {
      const [col, hold] = items[i];
      let effHold = sustainable ? hold : 1;
      if (sustainable && i + 1 < items.length) {
        effHold = Math.max(1, Math.min(effHold, items[i + 1][0] - col));
      }
      out.push(effHold > 1 ? [col, midi, effHold] : [col, midi]);
    }
  }
  out.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  return out;
}

function solveFreePitchForGroupClassic(groupNotes, preferredInstId, midiSourceBase, volScale, autoBalance, budget) {
  const prefSpec = getInstrumentSpec(preferredInstId);
  const candInsts = [prefSpec.id];
  for (const id of REGISTER_FALLBACK_LADDER) {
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
      const score = cov * (cand.isPref ? 1.25 : 1.0) + (cand.p === 0 ? 0.05 : 0);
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

  const builtTracks = [];
  for (let li = 0; li < chosenLayers.length; li++) {
    const { spec, p, assigned } = chosenLayers[li];
    const pitchName = PITCH_NAMES_BY_SEMITONE[p] || 'C';
    const baseVol = autoBalance ? recommendInstrumentVolume(spec.id) : 90;
    const hasMel = assigned.some((a) => a.n.role === 'melody');
    const vol = Math.round((baseVol + (hasMel ? 6 : 0)) * volScale);
    const rawEntries = assigned.map((a) => [a.n.col, a.m, a.n.holdCols]);
    const cleanNotes = dedupAndTrimOverlapsClassic(rawEntries, spec.sustain);
    if (cleanNotes.length === 0) continue;
    const instAlias = getInstrumentDisplayName(spec.id);
    builtTracks.push({
      instrument: makeInstrumentEntryClassic(spec.id, pitchName, instAlias, ICONS[li % 3], vol, midiSourceBase),
      spec,
      pitchSemi: p,
      notes: cleanNotes
    });
  }
  return builtTracks;
}

function finalizeHybridSkysheetClassic(songName, bpm, rootPitch, rootSemi, columnTempos, colTimesMs, builtTracks) {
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
    id: `midi-classic-${Date.now().toString(16)}`,
    pitchLevel: rootSemi,
    isComposed: true,
    bitsPerPage: 16,
    isEncrypted: false,
    songNotes,
    columns: columnsOut
  }];
}

/**
 * Run the exact Classic (`282769e`) MIDI -> Hybrid v3+v5 Skysheet conversion.
 */
export function convertMidiClassicWithReport(arrayBuffer, fileName = 'MIDI Song', options = {}) {
  const mode = ['1pitch', 'free', 'solo'].includes(options.mode) ? options.mode : '1pitch';
  const usePedal = options.usePedal !== false;
  const autoBalance = options.autoBalanceVolume !== false;
  const softForte = Boolean(options.softForteSplit);
  const velocitySplit = Number.isFinite(options.velocitySplit) ? options.velocitySplit : 72;
  const rawSoloInst = options.soloInstrument || 'GrandPiano';
  const soloInstName = String(rawSoloInst).toUpperCase() === 'AUTO' ? 'GrandPiano' : rawSoloInst;
  const { maxPolyphony, isUnlimitedPoly } = normalizeSoloPolyphony(options.maxPolyphony, 3);
  const isRichSolo = maxPolyphony >= 5;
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

  const grid = buildAdaptiveGridClassic(filteredNotes, parsed.dominantBpm, options.quantTolMs || 18.0);
  const qNotes = grid.quantizedNotes;
  const { chordPcsByCol, refMidisByCol } = assignVoiceRolesClassic(qNotes);
  const { pitch: autoRootPitch, semi: autoRootSemi, pct: inScalePct } = selectWeightedRootPitchClassic(qNotes);

  let rootPitch = autoRootPitch;
  let rootSemi = autoRootSemi;
  if (options.rootPitch && options.rootPitch !== 'AUTO' && PITCH_OFFSETS[options.rootPitch] !== undefined) {
    rootPitch = options.rootPitch;
    rootSemi = PITCH_OFFSETS[rootPitch];
  }

  const trackMeta = new Map(parsed.tracks.map((tr) => [tr.id, tr]));
  const builtTracks = [];
  let phraseOctaveShifts = 0;
  let accidentalsResolved = 0;
  let clashesAvoided = 0;
  let droppedClashingInner = 0;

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
    const { shiftByIdx, shiftedPhrases } = viterbiPhraseOctaveShiftsClassic(melNotes, instLow, instHigh);
    phraseOctaveShifts = shiftedPhrases;

    const melShiftByCol = new Map();
    for (let i = 0; i < melNotes.length; i++) {
      melShiftByCol.set(melNotes[i].col, shiftByIdx.get(i) || 0);
    }

    const byCol = new Map();
    for (let i = 0; i < pitched.length; i++) {
      const n = pitched[i];
      if (!byCol.has(n.col)) byCol.set(n.col, []);
      byCol.get(n.col).push(n);
    }

    const colsSorted = [...byCol.keys()].sort((a, b) => a - b);
    const rawEntries = [];
    const lastKeyTimeMs = new Map();
    let lastBassMs = -1e9;
    let prevMelOrig = null;
    let prevMelMapped = null;

    for (let ci = 0; ci < colsSorted.length; ci++) {
      const col = colsSorted[ci];
      const bucket = byCol.get(col);
      const colMs = grid.colTimesMs[col];
      const tc = grid.columnTempos[col] || 0;
      const cap = isUnlimitedPoly
        ? spec.keyCount
        : (isRichSolo ? maxPolyphony : Math.max(1, Math.min(maxPolyphony, tc >= 2 ? 2 : maxPolyphony)));
      const keyRepeatMs = isUnlimitedPoly ? 22 : (isRichSolo ? 42 : 55);
      const bassCooldownMs = isUnlimitedPoly ? 0 : (isRichSolo ? 60 : 280);

      const melList = bucket.filter((n) => n.role === 'melody').sort((a, b) => (b.midi - a.midi) || (b.velocity - a.velocity));
      const bassList = bucket.filter((n) => n.role === 'bass').sort((a, b) => (a.midi - b.midi) || (b.velocity - a.velocity));
      const rhExtra = isRichSolo && melList.length > 1 ? melList.slice(1) : [];
      const innerList = [
        ...rhExtra,
        ...bucket.filter((n) => n.role === 'inner')
      ].sort((a, b) => b.velocity - a.velocity);

      const chosenMidis = [];
      const chosenKeys = new Set();
      const chordPcs = chordPcsByCol.get(col);

      if (melList.length > 0) {
        const mn = melList[0];
        let shifted = mn.midi + (melShiftByCol.get(col) || 0);
        while (shifted < instLow) shifted += 12;
        while (shifted > instHigh) shifted -= 12;
        const res = resolveAccidentalClassic(shifted, spec, rootSemi, 'melody', mn.durMs, [], chordPcs, prevMelOrig, prevMelMapped);
        if (res) {
          if (colMs - (lastKeyTimeMs.get(res.keyIdx) ?? -1e9) >= keyRepeatMs) {
            rawEntries.push([col, res.actualMidi, mn.holdCols]);
            chosenMidis.push(res.actualMidi);
            chosenKeys.add(res.keyIdx);
            lastKeyTimeMs.set(res.keyIdx, colMs);
            prevMelOrig = shifted;
            prevMelMapped = res.actualMidi;
          }
          if (res.wasAccidental) accidentalsResolved++;
          if (res.clashAvoided) clashesAvoided++;
        }
      }

      const bassLimit = isRichSolo ? bassList.length : Math.min(1, bassList.length);
      for (let bi = 0; bi < bassLimit && chosenKeys.size < cap; bi++) {
        if (bi === 0 && !(colMs - lastBassMs >= bassCooldownMs || chosenKeys.size === 0)) break;
        const bn = bassList[bi];
        let bm = bn.midi;
        const ceiling = isRichSolo
          ? (chosenMidis.length > 0 ? Math.max(instLow, Math.max(...chosenMidis) - 2) : instHigh)
          : (chosenMidis.length > 0 ? Math.min(...chosenMidis) - 3 : instLow + 12);
        while (bm < instLow) bm += 12;
        while (bm > Math.min(instHigh, ceiling) && bm - 12 >= instLow) bm -= 12;
        if (bm <= instHigh && (isRichSolo || chosenMidis.length === 0 || bm <= Math.min(...chosenMidis) - 3)) {
          const res = resolveAccidentalClassic(bm, spec, rootSemi, 'bass', bn.durMs, chosenMidis, chordPcs, null, null);
          if (res) {
            if (!chosenKeys.has(res.keyIdx) && colMs - (lastKeyTimeMs.get(res.keyIdx) ?? -1e9) >= keyRepeatMs) {
              rawEntries.push([col, res.actualMidi, bn.holdCols]);
              chosenMidis.push(res.actualMidi);
              chosenKeys.add(res.keyIdx);
              lastKeyTimeMs.set(res.keyIdx, colMs);
              lastBassMs = colMs;
            }
            if (res.wasAccidental) accidentalsResolved++;
            if (res.clashAvoided) clashesAvoided++;
          }
        }
      }

      for (let ii = 0; ii < innerList.length && chosenKeys.size < cap; ii++) {
        const inn = innerList[ii];
        let im = inn.midi + (isRichSolo ? (melShiftByCol.get(col) || 0) : 0);
        while (im < instLow) im += 12;
        while (im > instHigh) im -= 12;
        const res = resolveAccidentalClassic(im, spec, rootSemi, 'inner', inn.durMs, chosenMidis, chordPcs, null, null);
        if (!res) {
          droppedClashingInner++;
          continue;
        }
        if (!isUnlimitedPoly) {
          const clashes = chosenMidis.some((cm) => Math.abs(res.actualMidi - cm) === 1 || Math.abs(res.actualMidi - cm) === 13);
          if (clashes) {
            droppedClashingInner++;
            continue;
          }
        }
        let targetKey = res.keyIdx;
        let targetMidi = res.actualMidi;
        if (chosenKeys.has(targetKey) && isRichSolo) {
          for (const altK of [targetKey - 7, targetKey + 7]) {
            if (altK >= 0 && altK < spec.keyCount && !chosenKeys.has(altK)) {
              const altM = spec.baseMidi + rootSemi + spec.keySemitones[altK];
              const altClash = !isUnlimitedPoly && chosenMidis.some((cm) => Math.abs(altM - cm) === 1 || Math.abs(altM - cm) === 13);
              if (!altClash) {
                targetKey = altK;
                targetMidi = altM;
                break;
              }
            }
          }
        }
        if (!chosenKeys.has(targetKey) && colMs - (lastKeyTimeMs.get(targetKey) ?? -1e9) >= keyRepeatMs) {
          rawEntries.push([col, targetMidi, inn.holdCols]);
          chosenMidis.push(targetMidi);
          chosenKeys.add(targetKey);
          lastKeyTimeMs.set(targetKey, colMs);
        }
        if (res.wasAccidental) accidentalsResolved++;
        if (res.clashAvoided) clashesAvoided++;
      }
    }

    const cleanNotes = dedupAndTrimOverlapsClassic(rawEntries, spec.sustain);
    const vol = autoBalance ? recommendInstrumentVolume(spec.id) : 95;
    builtTracks.push({
      instrument: makeInstrumentEntryClassic(spec.id, '', getInstrumentDisplayName(spec.id), 'border', vol, {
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
      for (let ti = 0; ti < orderedTids.length && budget > 0; ti++) {
        const tid = orderedTids[ti];
        const tnotes = grouped.get(tid);
        const meta = trackMeta.get(tid) || {};
        const instId = overrides[tid] || meta.suggestedInstrument || 'GrandPiano';
        const spec = getInstrumentSpec(instId);
        const instAlias = getInstrumentDisplayName(spec.id);
        const baseSource = {
          trackName: meta.name || '',
          program: meta.program ?? 0,
          channel: (meta.channel ?? 0) + 1,
          role: summarizeTrackRoleClassic(tnotes, meta.channel),
          split: ''
        };

        if (!spec.pitched || meta.channel === 9) {
          const rawEntries = tnotes.map((n) => [n.col, skyKeyToMidi(n.midi % spec.keyCount, spec, 0), 1]);
          const cleanNotes = dedupAndTrimOverlapsClassic(rawEntries, false);
          if (cleanNotes.length > 0) {
            const vol = autoBalance ? recommendInstrumentVolume(spec.id) : 85;
            builtTracks.push({
              instrument: makeInstrumentEntryClassic(spec.id, '', instAlias, ICONS[builtTracks.length % 3], vol, baseSource),
              spec,
              pitchSemi: 0,
              notes: cleanNotes
            });
            budget--;
          }
          continue;
        }

        const buckets = softForte
          ? [
              { source: { ...baseSource, split: 'Forte' }, notes: tnotes.filter((n) => n.velocity >= velocitySplit), scale: 1.0 },
              { source: { ...baseSource, split: 'Soft' }, notes: tnotes.filter((n) => n.velocity < velocitySplit), scale: 0.72 }
            ].filter((b) => b.notes.length > 0)
          : [{ source: baseSource, notes: tnotes, scale: 1.0 }];

        for (let bi = 0; bi < buckets.length && budget > 0; bi++) {
          const b = buckets[bi];
          const built = solveFreePitchForGroupClassic(b.notes, spec.id, b.source, b.scale, autoBalance, budget);
          builtTracks.push(...built);
          budget -= built.length;
        }
      }

      const firstPitched = builtTracks.find((t) => t.instrument.pitch);
      if (firstPitched) {
        rootPitch = firstPitched.instrument.pitch;
        rootSemi = PITCH_OFFSETS[rootPitch] ?? 0;
      }
    } else {
      // mode === '1pitch' (Original single-pass per-track conversion)
      const selectedTids = isUnlimitedLayers ? orderedTids : orderedTids.slice(0, maxLayers);
      for (let ti = 0; ti < selectedTids.length; ti++) {
        const tid = selectedTids[ti];
        const tnotes = grouped.get(tid);
        const meta = trackMeta.get(tid) || {};
        const instId = overrides[tid] || meta.suggestedInstrument || 'GrandPiano';
        const spec = getInstrumentSpec(instId);
        const instAlias = getInstrumentDisplayName(spec.id);
        const baseSource = {
          trackName: meta.name || '',
          program: meta.program ?? 0,
          channel: (meta.channel ?? 0) + 1,
          role: summarizeTrackRoleClassic(tnotes, meta.channel),
          split: ''
        };

        if (!spec.pitched || meta.channel === 9) {
          const rawEntries = tnotes.map((n) => [n.col, skyKeyToMidi(n.midi % spec.keyCount, spec, 0), 1]);
          const cleanNotes = dedupAndTrimOverlapsClassic(rawEntries, false);
          if (cleanNotes.length > 0) {
            const vol = autoBalance ? recommendInstrumentVolume(spec.id) : 85;
            builtTracks.push({
              instrument: makeInstrumentEntryClassic(spec.id, '', instAlias, ICONS[builtTracks.length % 3], vol, baseSource),
              spec,
              pitchSemi: 0,
              notes: cleanNotes
            });
          }
          continue;
        }

        const instLow = spec.baseMidi + rootSemi + spec.keySemitones[0];
        const instHigh = spec.baseMidi + rootSemi + spec.keySemitones[spec.keySemitones.length - 1];
        const { shiftByIdx, shiftedPhrases } = viterbiPhraseOctaveShiftsClassic(tnotes, instLow, instHigh);
        phraseOctaveShifts += shiftedPhrases;

        const indexedAll = tnotes.map((n, i) => ({ i, n }));
        const subBuckets = (softForte && (isUnlimitedLayers || selectedTids.length * 2 <= maxLayers))
          ? [
              { source: { ...baseSource, split: 'Forte' }, items: indexedAll.filter((x) => x.n.velocity >= velocitySplit), scale: 1.0 },
              { source: { ...baseSource, split: 'Soft' }, items: indexedAll.filter((x) => x.n.velocity < velocitySplit), scale: 0.72 }
            ].filter((b) => b.items.length > 0)
          : [{ source: baseSource, items: indexedAll, scale: 1.0 }];

        for (let bi = 0; bi < subBuckets.length; bi++) {
          const sb = subBuckets[bi];
          const rawEntries = [];
          let prevMelOrig = null;
          let prevMelMapped = null;
          let hasMel = false;

          for (let j = 0; j < sb.items.length; j++) {
            const { i: origI, n } = sb.items[j];
            let shifted = n.midi + (shiftByIdx.get(origI) || 0);
            while (shifted < instLow) shifted += 12;
            while (shifted > instHigh) shifted -= 12;
            if (n.role === 'melody') hasMel = true;

            const res = resolveAccidentalClassic(
              shifted,
              spec,
              rootSemi,
              n.role || 'inner',
              n.durMs,
              refMidisByCol.get(n.col) || [],
              chordPcsByCol.get(n.col),
              n.role === 'melody' ? prevMelOrig : null,
              n.role === 'melody' ? prevMelMapped : null
            );
            if (!res) {
              droppedClashingInner++;
              continue;
            }
            rawEntries.push([n.col, res.actualMidi, n.holdCols]);
            if (n.role === 'melody') {
              prevMelOrig = shifted;
              prevMelMapped = res.actualMidi;
            }
            if (res.wasAccidental) accidentalsResolved++;
            if (res.clashAvoided) clashesAvoided++;
          }

          const cleanNotes = dedupAndTrimOverlapsClassic(rawEntries, spec.sustain);
          if (cleanNotes.length === 0) continue;
          const baseVol = autoBalance ? recommendInstrumentVolume(spec.id) : 90;
          const vol = Math.round((baseVol + (hasMel ? 6 : 0)) * sb.scale);
          builtTracks.push({
            instrument: makeInstrumentEntryClassic(spec.id, '', instAlias, ICONS[builtTracks.length % 3], vol, sb.source),
            spec,
            pitchSemi: rootSemi,
            notes: cleanNotes
          });
        }
      }
    }
  }

  enforceV5SustainLaws(builtTracks, grid.columnTempos, rootSemi);

  const skysheetJson = finalizeHybridSkysheetClassic(
    parsed.songName,
    grid.bpm,
    rootPitch,
    rootSemi,
    grid.columnTempos,
    grid.colTimesMs,
    builtTracks
  );

  const invReport = validate14Invariants(skysheetJson, {
    isSolo: mode === 'solo',
    soloPolyphony: maxPolyphony,
    strictHybrid: true
  });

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
    style: 'classic',
    mode,
    unlimitedLayers: isUnlimitedLayers,
    maxPolyphony: isUnlimitedPoly ? 0 : maxPolyphony,
    unlimitedPolyphony: isUnlimitedPoly,
    maxSimultaneousKeys: invReport.metrics.maxSimultaneousKeys || 0,
    rootPitch,
    autoRootPitch,
    bpm: grid.bpm,
    layerCount: song.tracks.length,
    noteCount,
    heldNoteCount,
    columnCount: song.columnTempos.length,
    inScalePct,
    maxErrorMs: grid.maxErrorMs,
    medianErrorMs: grid.medianErrorMs,
    p95ErrorMs: grid.p95ErrorMs,
    phraseOctaveShifts,
    octaveFolds: 0,
    accidentalsResolved,
    clashesAvoided,
    droppedClashingInner,
    graceNotesResolved: 0,
    ornamentsPreserved: 0,
    ornamentsTotal: 0,
    bimanualSplits: 0,
    isTripletGrid: false,
    ghostNotesRemoved: options.auditStats?.ghostNotesRemoved || 0,
    pedalTailsTrimmed: options.auditStats?.pedalTailsTrimmed || 0,
    echoNotesRemoved: options.auditStats?.echoNotesRemoved || 0,
    sustainRetriggersMerged: options.auditStats?.sustainRetriggersMerged || 0,
    missedMelodyRecovered: options.auditStats?.missedMelodyRecovered || 0,
    invariantsPassed: invReport.invariantsPassed,
    invariantsTotal: invReport.invariantsTotal,
    invariantErrors: invReport.errors,
    invariantOk: invReport.ok && invReport.invariantsPassed === invReport.invariantsTotal
  };

  return { skysheetJson, report };
}
