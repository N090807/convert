/**
 * High-Precision Bespoke MIDI/Skysheet Core Solvers & 14-Invariant Validator (`sky_bespoke` v3.0 Web Port).
 *
 * 100% pure ES module — zero DOM dependencies (Web Worker & Node.js safe).
 * Provides:
 * - Bidirectional OMR / Notation Ornament Linker (SmartScore 0ms Crush + MuseScore 5..90ms pre-pedal `keyDurMs`)
 * - Zero-Drift Harmonic Dyadic Cell Timing Grid (`M in [1, 1.5, 2, 3, 4, 6]`) + Event-DP Fallback
 * - Chord-Aware & Motif-Locked Global 1-Pitch Harmony Viterbi (`A->Ab->G => A->Bb->G`, `+-5` semi cadence subs)
 * - Phrase-Coherent Multi-Tier 0-Fold Register Router (eliminates octave folding on wide tracks)
 * - Concert-Pitch Solo Instrument Matcher (`AUTO` mode)
 * - 4 Native v5 Anti-Sticky Sustain Laws (`span_nz_tc`, `zero_gap`, `mono_hold`, `cross_stagger`)
 * - 14-Invariant Hard Validator (`INV-1..INV-14`) & Bar-Aligned Sky A1..C5 Markdown TAB Exporter
 */

import { KEY_SEMITONES, PITCH_OFFSETS, TEMPO_DIVISORS } from '../config/skyConstants.js';
import { resolveBuiltinInstrument } from '../config/instruments.js';
import { midiToSkyKey } from './skysheetParser.js';

const PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const DIATONIC_SET = new Set([0, 2, 4, 5, 7, 9, 11]);
const HARSH_SOLO_SEMITONES = new Set([1, 2, 11, 13]);
const SKY_KEY_LABELS = [
  'A1', 'A2', 'A3', 'A4', 'A5',
  'B1', 'B2', 'B3', 'B4', 'B5',
  'C1', 'C2', 'C3', 'C4', 'C5'
];

// Exact dyadic decomposition of 1..8 quantum units (W/8) into Sky `columnTempos` codes (tc=0..3)
const DYADIC_TC = {
  8: [0],
  7: [1, 2, 3],
  6: [1, 2],
  5: [1, 3],
  4: [1],
  3: [2, 3],
  2: [2],
  1: [3]
};
const TC_UNITS = [8, 4, 2, 1];

const CHORD_TEMPLATES = [
  ['maj', new Set([0, 4, 7])],
  ['min', new Set([0, 3, 7])],
  ['7', new Set([0, 4, 7, 10])],
  ['maj7', new Set([0, 4, 7, 11])],
  ['m7', new Set([0, 3, 7, 10])],
  ['dim', new Set([0, 3, 6])],
  ['sus2', new Set([0, 2, 7])],
  ['sus4', new Set([0, 5, 7])],
  ['5', new Set([0, 7])]
];

const BOWED_SET = new Set(['Violin', 'Cello']);
const WIND_VOCAL_SET = new Set([
  'Flute', 'TransverseFlute', 'Panflute', 'Ocarina', 'MantaOcarina',
  'Aurora', 'Aurora_Eh', 'Aurora_Oo', 'Aurora_Dyn',
  'Trumpet', 'Horn', 'Saxophone', 'Harmonica', 'KrillHorn', 'LightGuitar'
]);

const SONG_NOTE_KEY_RE = /^(\d*)Key(\d+)$/i;

function mod12(n) {
  return ((n % 12) + 12) % 12;
}

export function isDiatonicMidi(midi, rootSemi) {
  return DIATONIC_SET.has(mod12(Math.round(midi) - rootSemi));
}

export function stepInDiatonic(midi, rootSemi, stepDir) {
  const d = stepDir >= 0 ? 1 : -1;
  let cur = Math.round(midi) + d;
  while (!isDiatonicMidi(cur, rootSemi)) {
    cur += d;
  }
  return cur;
}

function diatonicCandidatesWithin(midi, rootSemi, radius = 4) {
  const m0 = Math.round(midi);
  const out = [];
  for (let m = m0 - radius; m <= m0 + radius; m++) {
    if (isDiatonicMidi(m, rootSemi)) out.push(m);
  }
  if (out.length === 0) {
    out.push(stepInDiatonic(m0, rootSemi, -1), stepInDiatonic(m0, rootSemi, 1));
  }
  return out;
}

function resolveSpecInternal(name, variant = null) {
  const raw = String(name || 'GrandPiano');
  let target = raw;
  if (raw.toLowerCase() === 'aurora' && variant) {
    const v = String(variant).toLowerCase();
    if (v === 'eh') target = 'Aurora_Eh';
    else if (v === 'oo') target = 'Aurora_Oo';
    else if (v === 'dyn' || v === 'dynamic') target = 'Aurora_Dyn';
  }
  const b = resolveBuiltinInstrument(target) || resolveBuiltinInstrument('GrandPiano');
  return {
    id: b ? b.id : 'GrandPiano',
    baseMidi: b ? b.baseMidi : 60,
    keyCount: b ? b.keyCount : 15,
    pitched: b ? Boolean(b.pitched) : true,
    sustain: Boolean(b && b.sustain),
    keySemitones: (b && b.keySemitones) ? b.keySemitones : KEY_SEMITONES
  };
}

function exactMidiMapForSpec(spec, rootSemi) {
  const eff = spec.pitched ? rootSemi : 0;
  const base = spec.baseMidi + eff;
  const map = new Map();
  for (let k = 0; k < spec.keySemitones.length; k++) {
    map.set(base + spec.keySemitones[k], k);
  }
  return map;
}

function inferLocalDiatonicPcs(notes, keySignatures = []) {
  if (Array.isArray(keySignatures) && keySignatures.length > 0 && Number.isFinite(keySignatures[0].majorSemi)) {
    const root = mod12(keySignatures[0].majorSemi);
    const s = new Set();
    for (const o of DIATONIC_SET) s.add(mod12(root + o));
    return s;
  }
  const weights = new Float64Array(12);
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.channel === 9) continue;
    weights[mod12(n.midi)] += Math.max(1, n.keyDurMs ?? n.durMs ?? 100);
  }
  let bestR = 0;
  let bestSc = -1;
  for (let r = 0; r < 12; r++) {
    let sc = 0;
    for (const o of DIATONIC_SET) sc += weights[mod12(r + o)];
    if (sc > bestSc) {
      bestSc = sc;
      bestR = r;
    }
  }
  const s = new Set();
  for (const o of DIATONIC_SET) s.add(mod12(bestR + o));
  return s;
}

/**
 * Bidirectional OMR / Notation Grace-Note Detector (`SmartScore 0ms Crush` + `MuseScore 5..90ms`).
 * Uses pre-pedal `keyDurMs` so short grace notes played under CC64 sustain pedal are caught accurately.
 */
export function detectAndLinkOrnaments(notes, keySignatures = [], minOrnamentGapMs = 38.0) {
  if (!Array.isArray(notes) || notes.length === 0) {
    return { adjustedNotes: [], ornamentLinks: [] };
  }

  const adjusted = notes.map((n, idx) => ({
    ...n,
    noteId: Number.isInteger(n.noteId) ? n.noteId : idx,
    origStartMs: Number.isFinite(n.origStartMs) ? n.origStartMs : Number(n.startMs) || 0,
    keyDurMs: Number.isFinite(n.keyDurMs) ? n.keyDurMs : Math.max(1, Number(n.durMs) || 100),
    isGrace: false,
    hasGrace: false,
    graceTargetId: null,
    ornamentDir: 0
  }));

  const diatonicPcs = inferLocalDiatonicPcs(adjusted, keySignatures);
  const byTrack = new Map();
  for (let i = 0; i < adjusted.length; i++) {
    const n = adjusted[i];
    if (n.channel === 9) continue;
    const tid = String(n.trackId ?? '0:0');
    if (!byTrack.has(tid)) byTrack.set(tid, []);
    byTrack.get(tid).push(n);
  }

  const ornamentLinks = [];
  const linkedGraceIds = new Set();
  let linkId = 0;

  for (const [trackId, tNotes] of byTrack.entries()) {
    tNotes.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));

    // Pass 1: SmartScore 0 ms OMR Crush (`|dt| < 6 ms`, `1 <= |dm| <= 2`)
    for (let i = 0; i < tNotes.length; i++) {
      const a = tNotes[i];
      if (linkedGraceIds.has(a.noteId)) continue;
      for (let j = i + 1; j < tNotes.length; j++) {
        const b = tNotes[j];
        if (b.startMs - a.startMs >= 6.0) break;
        if (linkedGraceIds.has(b.noteId)) continue;
        const dm = Math.abs(b.midi - a.midi);
        if (dm < 1 || dm > 2) continue;

        const aIn = diatonicPcs.has(mod12(a.midi));
        const bIn = diatonicPcs.has(mod12(b.midi));
        const aRd = a.keyDurMs;
        const bRd = b.keyDurMs;

        let grace = null;
        let principal = null;
        if (aIn !== bIn) {
          grace = aIn ? b : a;
          principal = aIn ? a : b;
        } else if (Math.min(aRd, bRd) <= 135 && Math.max(aRd, bRd) >= 2.2 * Math.max(1, Math.min(aRd, bRd))) {
          grace = aRd < bRd ? a : b;
          principal = aRd < bRd ? b : a;
        } else {
          continue;
        }

        let prevMs = -1e9;
        for (let k = i - 1; k >= 0; k--) {
          if (tNotes[k].startMs < principal.startMs - 6.0) {
            prevMs = tNotes[k].startMs;
            break;
          }
        }

        const pT = principal.startMs;
        if (pT - minOrnamentGapMs >= 0 && (pT - minOrnamentGapMs - prevMs) >= 22.0) {
          grace.startMs = pT - minOrnamentGapMs;
          grace.endMs = Math.max(grace.startMs + 25, pT - 4);
          grace.durMs = grace.endMs - grace.startMs;
        } else {
          grace.startMs = pT;
          principal.startMs = pT + 36.0;
          principal.endMs = Math.max(principal.endMs, principal.startMs + 60);
          principal.durMs = principal.endMs - principal.startMs;
          grace.endMs = principal.startMs - 4;
          grace.durMs = Math.max(25, grace.endMs - grace.startMs);
        }

        const rawDelta = principal.midi - grace.midi;
        const dirSign = rawDelta > 0 ? 1 : -1;
        grace.isGrace = true;
        grace.graceTargetId = principal.noteId;
        grace.ornamentDir = dirSign;
        principal.hasGrace = true;
        linkedGraceIds.add(grace.noteId);

        ornamentLinks.push({
          linkId: linkId++,
          graceId: grace.noteId,
          principalId: principal.noteId,
          trackId,
          graceMidiOrig: grace.midi,
          principalMidiOrig: principal.midi,
          rawDelta,
          directionSign: dirSign,
          kind: 'smartscore_0ms_crush',
          active: true
        });
        break;
      }
    }

    tNotes.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));

    // Pass 2: MuseScore / Notation Short Pre-Principal Grace Notes (`5..90 ms`, `keyDurMs <= 130 ms`)
    for (let i = 0; i < tNotes.length; i++) {
      const g = tNotes[i];
      if (linkedGraceIds.has(g.noteId) || g.hasGrace) continue;
      const gRd = g.keyDurMs;
      if (gRd > 130) continue;

      let bestP = null;
      let bestDt = 1e9;
      for (let j = i + 1; j < tNotes.length; j++) {
        const cand = tNotes[j];
        const dt = cand.startMs - g.startMs;
        if (dt < 5.0) continue;
        if (dt > 90.0) break;
        const dm = Math.abs(cand.midi - g.midi);
        if (dm < 1 || dm > 4) continue;
        const isLonger = cand.keyDurMs >= 1.35 * gRd || (gRd <= 75 && (cand.durMs || cand.keyDurMs) >= 135);
        if (!isLonger) continue;
        if (dt < bestDt) {
          bestDt = dt;
          bestP = cand;
        }
      }
      if (!bestP) continue;

      // Guard against even 32nd-note scale/arpeggio runs when gRd > 70 ms
      if (gRd > 70 && i > 0) {
        const prevN = tNotes[i - 1];
        const prevDt = g.startMs - prevN.startMs;
        if (Math.abs(prevDt - bestDt) < 12 && Math.abs(prevN.keyDurMs - gRd) < 15) {
          continue;
        }
      }

      const pT = bestP.startMs;
      const gT = g.startMs;
      if (pT - gT < 36.0) {
        let prevMs = -1e9;
        for (let k = i - 1; k >= 0; k--) {
          if (tNotes[k].startMs < gT - 4.0) {
            prevMs = tNotes[k].startMs;
            break;
          }
        }
        const targetGT = pT - minOrnamentGapMs;
        if (targetGT >= 0 && (targetGT - prevMs) >= 20.0) {
          g.startMs = targetGT;
          g.endMs = Math.max(g.startMs + 25, pT - 4);
          g.durMs = g.endMs - g.startMs;
        } else if (gT >= 0) {
          bestP.startMs = gT + 36.0;
          bestP.endMs = Math.max(bestP.endMs, bestP.startMs + 60);
          bestP.durMs = bestP.endMs - bestP.startMs;
        }
      }

      const rawDelta = bestP.midi - g.midi;
      const dirSign = rawDelta > 0 ? 1 : -1;
      g.isGrace = true;
      g.graceTargetId = bestP.noteId;
      g.ornamentDir = dirSign;
      bestP.hasGrace = true;
      linkedGraceIds.add(g.noteId);

      ornamentLinks.push({
        linkId: linkId++,
        graceId: g.noteId,
        principalId: bestP.noteId,
        trackId,
        graceMidiOrig: g.midi,
        principalMidiOrig: bestP.midi,
        rawDelta,
        directionSign: dirSign,
        kind: 'musescore_short',
        active: true
      });
    }
  }

  // Pass 3: Keep 2-note grace chains (`g1 -> g2 -> p`) cleanly separated
  const byId = new Map(adjusted.map((n) => [n.noteId, n]));
  for (let i = 0; i < ornamentLinks.length; i++) {
    const lk = ornamentLinks[i];
    const gn = byId.get(lk.graceId);
    const pn = byId.get(lk.principalId);
    if (gn && pn && pn.isGrace && pn.graceTargetId !== null) {
      if (pn.startMs - gn.startMs < 30.0) {
        gn.startMs = Math.max(0, pn.startMs - 34.0);
      }
    }
  }

  adjusted.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));
  return { adjustedNotes: adjusted, ornamentLinks };
}

function buildColumnTimesMsInternal(bpm, columnTempos) {
  const baseBeatMs = 60000.0 / bpm;
  const n = columnTempos.length;
  const times = new Array(n + 1);
  let cursor = 0;
  for (let c = 0; c < n; c++) {
    times[c] = cursor;
    const tc = columnTempos[c] || 0;
    const div = TEMPO_DIVISORS[tc] || 1;
    cursor += baseBeatMs / div;
  }
  times[n] = cursor;
  return times;
}

function enforceOrnamentDistinctQuanta(noteQuanta, ornamentLinks, qMs) {
  if (!ornamentLinks || ornamentLinks.length === 0) return;
  const minQGap = Math.max(1, Math.round(36.0 / Math.max(1.0, qMs)));
  for (let i = ornamentLinks.length - 1; i >= 0; i--) {
    const lk = ornamentLinks[i];
    if (!noteQuanta.has(lk.graceId) || !noteQuanta.has(lk.principalId)) continue;
    const ug = noteQuanta.get(lk.graceId);
    const up = noteQuanta.get(lk.principalId);
    if (ug >= up) {
      if (up >= minQGap) noteQuanta.set(lk.graceId, up - minQGap);
      else if (up >= 1) noteQuanta.set(lk.graceId, up - 1);
      else {
        noteQuanta.set(lk.graceId, 0);
        noteQuanta.set(lk.principalId, minQGap);
      }
    }
  }
}

function summarizeErrorStats(errors) {
  if (!errors || errors.length === 0) {
    return { maxErrorMs: 0, medianErrorMs: 0, p95ErrorMs: 0 };
  }
  const s = Array.from(errors).map((e) => Math.abs(e)).sort((a, b) => a - b);
  const n = s.length;
  const med = (n & 1) === 1 ? s[n >>> 1] : 0.5 * (s[(n >>> 1) - 1] + s[n >>> 1]);
  const p95 = s[Math.min(n - 1, Math.floor(0.95 * (n - 1)))];
  return {
    maxErrorMs: Math.round(s[n - 1] * 1000) / 1000,
    medianErrorMs: Math.round(med * 1000) / 1000,
    p95ErrorMs: Math.round(p95 * 1000) / 1000
  };
}

function computeHoldColsForNotes(notes, noteCols, colTimesMs, shiftMs) {
  const nCols = colTimesMs.length - 1;
  const quantizedNotes = new Array(notes.length);
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const col = noteCols.get(n.noteId);
    const tStart = Math.max(0, n.startMs - shiftMs);
    const tEnd = Math.max(tStart + 40, (n.endMs || (n.startMs + 120)) - shiftMs);
    let c = col + 1;
    while (c < nCols && colTimesMs[c] < tEnd - 8.0) c++;
    const holdCols = Math.max(1, c - col);
    const quantMs = colTimesMs[col] || 0;
    quantizedNotes[i] = {
      ...n,
      col,
      holdCols,
      quantMs,
      quantErrorMs: Math.abs(quantMs - tStart)
    };
  }
  return quantizedNotes;
}

function buildHarmonicLocalCandidate(notes, shiftedStarts, candBpm, multiplier, ornamentLinks, shiftMs) {
  const wMs = 60000.0 / candBpm;
  const qMs = wMs / 8.0;
  const noteQuanta = new Map();

  for (let i = 0; i < notes.length; i++) {
    const u = Math.max(0, Math.round(shiftedStarts[i] / qMs));
    noteQuanta.set(notes[i].noteId, u);
  }
  enforceOrnamentDistinctQuanta(noteQuanta, ornamentLinks, qMs);

  const cellOffsets = new Map();
  let maxU = 0;
  for (const u of noteQuanta.values()) {
    if (u > maxU) maxU = u;
    const cell = Math.floor(u / 8);
    if (!cellOffsets.has(cell)) cellOffsets.set(cell, new Set());
    cellOffsets.get(cell).add(u % 8);
  }

  const maxCell = Math.floor(maxU / 8);
  const columnTempos = [];
  const quantumToCol = new Map();

  for (let cell = 0; cell <= maxCell; cell++) {
    const offs = cellOffsets.get(cell);
    const baseU = cell * 8;
    if (!offs || (offs.size === 1 && offs.has(0))) {
      quantumToCol.set(baseU, columnTempos.length);
      columnTempos.push(0);
      continue;
    }
    const pts = [...new Set([0, ...offs])].sort((a, b) => a - b);
    pts.push(8);
    for (let idx = 0; idx < pts.length - 1; idx++) {
      const rStart = pts[idx];
      const gap = pts[idx + 1] - rStart;
      const tcs = DYADIC_TC[gap];
      let curR = rStart;
      for (let ti = 0; ti < tcs.length; ti++) {
        const tc = tcs[ti];
        quantumToCol.set(baseU + curR, columnTempos.length);
        columnTempos.push(tc);
        curR += TC_UNITS[tc];
      }
    }
  }
  // Trailing tail column for final note boundary
  columnTempos.push(0);

  const cleanBpm = Math.abs(candBpm - Math.round(candBpm)) < 1e-6
    ? Math.round(candBpm)
    : Math.round(candBpm * 1000) / 1000;
  const colTimesMs = buildColumnTimesMsInternal(cleanBpm, columnTempos);

  const noteCols = new Map();
  const errors = new Float64Array(notes.length);
  for (let i = 0; i < notes.length; i++) {
    const nid = notes[i].noteId;
    const col = quantumToCol.get(noteQuanta.get(nid));
    noteCols.set(nid, col);
    errors[i] = Math.abs(colTimesMs[col] - shiftedStarts[i]);
  }

  let zeroCnt = 0;
  for (let c = 0; c < columnTempos.length; c++) {
    if (columnTempos[c] === 0) zeroCnt++;
  }
  const tcZeroRatio = zeroCnt / Math.max(1, columnTempos.length);
  const { maxErrorMs, medianErrorMs, p95ErrorMs } = summarizeErrorStats(errors);

  return {
    bpm: cleanBpm,
    columnTempos,
    colTimesMs,
    noteCols,
    maxErrorMs,
    medianErrorMs,
    p95ErrorMs,
    tcZeroRatio,
    gridMode: 'harmonic_local',
    multiplierUsed: multiplier,
    buildQuantized: () => computeHoldColsForNotes(notes, noteCols, colTimesMs, shiftMs)
  };
}

function buildEventDpCandidate(notes, shiftedStarts, candBpm, ornamentLinks, shiftMs) {
  const qMs = 60000.0 / (8.0 * candBpm);
  const noteQuanta = new Map();
  for (let i = 0; i < notes.length; i++) {
    noteQuanta.set(notes[i].noteId, Math.max(0, Math.round(shiftedStarts[i] / qMs)));
  }
  enforceOrnamentDistinctQuanta(noteQuanta, ornamentLinks, qMs);

  const activeSet = new Set([0]);
  for (const u of noteQuanta.values()) activeSet.add(u);
  const activeQuanta = [...activeSet].sort((a, b) => a - b);

  const columnTempos = [];
  const quantumToCol = new Map();

  for (let idx = 0; idx < activeQuanta.length - 1; idx++) {
    let cur = activeQuanta[idx];
    const gap = activeQuanta[idx + 1] - cur;
    const nFull = Math.floor(gap / 8);
    for (let k = 0; k < nFull; k++) {
      quantumToCol.set(cur, columnTempos.length);
      columnTempos.push(0);
      cur += 8;
    }
    const rem = gap % 8;
    if (rem > 0) {
      const tcs = DYADIC_TC[rem];
      for (let ti = 0; ti < tcs.length; ti++) {
        const tc = tcs[ti];
        quantumToCol.set(cur, columnTempos.length);
        columnTempos.push(tc);
        cur += TC_UNITS[tc];
      }
    }
  }
  const lastQ = activeQuanta[activeQuanta.length - 1];
  quantumToCol.set(lastQ, columnTempos.length);
  columnTempos.push(0);

  const cleanBpm = Math.abs(candBpm - Math.round(candBpm)) < 1e-6
    ? Math.round(candBpm)
    : Math.round(candBpm * 1000) / 1000;
  const colTimesMs = buildColumnTimesMsInternal(cleanBpm, columnTempos);

  const noteCols = new Map();
  const errors = new Float64Array(notes.length);
  for (let i = 0; i < notes.length; i++) {
    const nid = notes[i].noteId;
    const col = quantumToCol.get(noteQuanta.get(nid));
    noteCols.set(nid, col);
    errors[i] = Math.abs(colTimesMs[col] - shiftedStarts[i]);
  }

  let zeroCnt = 0;
  for (let c = 0; c < columnTempos.length; c++) {
    if (columnTempos[c] === 0) zeroCnt++;
  }
  const tcZeroRatio = zeroCnt / Math.max(1, columnTempos.length);
  const { maxErrorMs, medianErrorMs, p95ErrorMs } = summarizeErrorStats(errors);

  return {
    bpm: cleanBpm,
    columnTempos,
    colTimesMs,
    noteCols,
    maxErrorMs,
    medianErrorMs,
    p95ErrorMs,
    tcZeroRatio,
    gridMode: 'event_dp',
    multiplierUsed: null,
    buildQuantized: () => computeHoldColsForNotes(notes, noteCols, colTimesMs, shiftMs)
  };
}

/**
 * Tri-Mode Zero-Drift Timing Grid Solver.
 * Evaluates Harmonic Dyadic Cell Multipliers `M in [1, 1.5, 2, 3, 4, 6]` first (preserving
 * native `1x` BPM whenever `M = 1` already satisfies `<= maxTolMs`), then falls back to
 * High-Res Event-DP (`600..900 BPM`) for multi-tempo / rubato MIDIs.
 */
export function buildPrecisionGrid(notes, dominantBpm, ornamentLinks = [], opts = {}) {
  const domBpm = Number(dominantBpm) > 0 ? Number(dominantBpm) : 120;
  const maxTolMs = Number.isFinite(opts.maxTolMs) ? opts.maxTolMs : 5.0;
  const tempoTimeline = Array.isArray(opts.tempoTimeline) ? opts.tempoTimeline : [];
  const timeSignatures = Array.isArray(opts.timeSignatures) ? opts.timeSignatures : [];

  if (!notes || notes.length === 0) {
    const beatMs = 60000 / domBpm;
    return {
      bpm: Math.round(domBpm),
      columnTempos: [0],
      colTimesMs: [0, beatMs],
      quantizedNotes: [],
      maxErrorMs: 0,
      medianErrorMs: 0,
      p95ErrorMs: 0,
      tcZeroRatio: 1,
      tcZeroPct: 100,
      gridMode: 'harmonic_local',
      multiplierUsed: 1,
      isTripletGrid: false
    };
  }

  let minStart = Infinity;
  for (let i = 0; i < notes.length; i++) {
    if (notes[i].startMs < minStart) minStart = notes[i].startMs;
  }
  const shiftMs = minStart > 500 ? minStart : 0;
  const shiftedStarts = new Float64Array(notes.length);
  for (let i = 0; i < notes.length; i++) {
    shiftedStarts[i] = Math.max(0, notes[i].startMs - shiftMs);
  }

  const isCompoundSig = timeSignatures.some((ts) => ts.num >= 6 && ts.num % 3 === 0 && ts.den === 8);
  const mults = [1, 1.5, 2, 3, 4, 6];
  const isConstantTempo = tempoTimeline.length <= 1;

  let chosen = null;
  for (let i = 0; i < mults.length; i++) {
    const m = mults[i];
    const candBpm = domBpm * m;
    if (candBpm < 55 || candBpm > 780) continue;
    const cand = buildHarmonicLocalCandidate(notes, shiftedStarts, candBpm, m, ornamentLinks, shiftMs);
    if (cand.maxErrorMs <= maxTolMs && cand.p95ErrorMs <= Math.min(3.2, maxTolMs)) {
      if (isConstantTempo) {
        chosen = cand;
        break;
      }
      if (!chosen || cand.maxErrorMs + 0.5 < chosen.maxErrorMs) {
        chosen = cand;
      }
    }
  }

  if (!chosen) {
    // Fallback: High-Res Event-DP Grid (`600..900 BPM`, guarantees <= 4.5 ms even on rubato/multi-tempo)
    const dpBpms = new Set([600, 660, 720, 750, 800, 840, 900]);
    for (const m of [4, 6, 8, 9]) {
      const b = Math.round(domBpm * m);
      if (b >= 540 && b <= 920) dpBpms.add(b);
    }
    let bestScore = Infinity;
    for (const b of dpBpms) {
      const cand = buildEventDpCandidate(notes, shiftedStarts, b, ornamentLinks, shiftMs);
      const over = Math.max(0, cand.maxErrorMs - maxTolMs) * 20.0;
      const sc = over + cand.maxErrorMs + 3.5 * (1.0 - cand.tcZeroRatio) + 0.00015 * cand.columnTempos.length;
      if (sc < bestScore) {
        bestScore = sc;
        chosen = cand;
      }
    }
  }

  const quantizedNotes = chosen.buildQuantized();
  const isTripletGrid =
    chosen.gridMode === 'harmonic_local' &&
    (chosen.multiplierUsed === 1.5 || chosen.multiplierUsed === 3 || chosen.multiplierUsed === 6) &&
    (isCompoundSig || chosen.multiplierUsed !== 1);

  return {
    bpm: chosen.bpm,
    columnTempos: chosen.columnTempos,
    colTimesMs: chosen.colTimesMs,
    quantizedNotes,
    maxErrorMs: chosen.maxErrorMs,
    medianErrorMs: chosen.medianErrorMs,
    p95ErrorMs: chosen.p95ErrorMs,
    tcZeroRatio: chosen.tcZeroRatio,
    tcZeroPct: Math.round(chosen.tcZeroRatio * 1000) / 10,
    gridMode: chosen.gridMode,
    multiplierUsed: chosen.multiplierUsed,
    isTripletGrid
  };
}

/**
 * Infer half-bar chord symbols `(rootPc, quality, bassPc, chordPcs)` for harmony-aware accidental resolution.
 */
export function inferHalfBarChords(notes, dominantBpm = 120, timeSignatures = []) {
  const ts0 = (Array.isArray(timeSignatures) && timeSignatures.length > 0) ? timeSignatures[0] : { num: 4, den: 4 };
  const beatMs = 60000 / Math.max(30, Number(dominantBpm) || 120);
  const halfBarMs = Math.max(400, beatMs * (ts0.num * (4 / ts0.den)) * 0.5);

  const buckets = new Map();
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.channel === 9) continue;
    const t = Number.isFinite(n.quantMs) ? n.quantMs : (Number(n.startMs) || 0);
    const hbIdx = Math.max(0, Math.floor(t / halfBarMs));
    if (!buckets.has(hbIdx)) buckets.set(hbIdx, []);
    buckets.get(hbIdx).push(n);
  }

  const chordMap = new Map();
  for (const [hbIdx, win] of buckets.entries()) {
    const pcW = new Float64Array(12);
    let lowestBass = null;
    for (let i = 0; i < win.length; i++) {
      const n = win[i];
      const pc = mod12(n.midi);
      const dw = Math.min(1500, Math.max(50, n.durMs || 120)) / 250;
      pcW[pc] += dw;
      if (n.midi <= 58 && (!lowestBass || n.midi < lowestBass.midi)) {
        lowestBass = n;
      }
    }
    if (!lowestBass) {
      lowestBass = win.reduce((a, b) => (b.midi < a.midi ? b : a), win[0]);
    }
    const bassPc = mod12(lowestBass.midi);
    let totalW = 0;
    for (let p = 0; p < 12; p++) totalW += pcW[p];
    totalW = Math.max(1e-6, totalW);

    let bestRoot = bassPc;
    let bestQual = 'maj';
    let bestPcs = new Set([bassPc, mod12(bassPc + 4), mod12(bassPc + 7)]);
    let bestScore = -1e18;

    for (let root = 0; root < 12; root++) {
      for (let ti = 0; ti < CHORD_TEMPLATES.length; ti++) {
        const [qual, rel] = CHORD_TEMPLATES[ti];
        const absPcs = new Set();
        let inW = 0;
        for (const o of rel) {
          const ap = mod12(root + o);
          absPcs.add(ap);
          inW += pcW[ap];
        }
        const outW = totalW - inW;
        const bassBonus = root === bassPc ? 0.35 * totalW : (absPcs.has(bassPc) ? 0.12 * totalW : -0.2 * totalW);
        const simp = (qual === 'maj' || qual === 'min') ? 0.08 * totalW : 0;
        const sc = inW - 0.65 * outW + bassBonus + simp;
        if (sc > bestScore) {
          bestScore = sc;
          bestRoot = root;
          bestQual = qual;
          bestPcs = absPcs;
        }
      }
    }

    chordMap.set(hbIdx, { rootPc: bestRoot, quality: bestQual, bassPc, chordPcs: bestPcs });
  }
  return { chordMap, halfBarMs };
}

/**
 * Cluster recurring 3-note chromatic melody motifs for consensus accidental resolution across repetitions.
 */
export function clusterChromaticMotifs(notes, rootSemi) {
  const melSeq = notes
    .filter((n) => n.channel !== 9 && n.role === 'melody' && !n.isGrace)
    .sort((a, b) => ((a.quantMs ?? a.startMs) - (b.quantMs ?? b.startMs)) || (b.midi - a.midi));
  if (melSeq.length < 3) return [];

  const hits = new Map();
  for (let i = 0; i < melSeq.length - 2; i++) {
    const n0 = melSeq[i];
    const n1 = melSeq[i + 1];
    const n2 = melSeq[i + 2];
    const t0 = n0.quantMs ?? n0.startMs;
    const t1 = n1.quantMs ?? n1.startMs;
    const t2 = n2.quantMs ?? n2.startMs;
    if ((t1 - t0) > 900 || (t2 - t1) > 900) continue;
    const d0 = isDiatonicMidi(n0.midi, rootSemi);
    const d1 = isDiatonicMidi(n1.midi, rootSemi);
    const d2 = isDiatonicMidi(n2.midi, rootSemi);
    if (d0 && d1 && d2) continue;
    if (!d0 && !d1 && !d2) continue;
    const sig = `${mod12(n0.midi)}:${n1.midi - n0.midi}:${n2.midi - n1.midi}`;
    if (!hits.has(sig)) hits.set(sig, []);
    hits.get(sig).push([n0.noteId, n1.noteId, n2.noteId]);
  }

  const clusters = [];
  let idx = 1;
  for (const [sig, occs] of hits.entries()) {
    if (occs.length < 2) continue;
    clusters.push({ motifId: `M${idx++}`, sig, occurrences: occs });
  }
  return clusters;
}

function viterbiSolveSequence(seq, candLists, unaryFn, transFn) {
  const n = seq.length;
  if (n === 0) return [];
  const dp = new Array(n);
  const back = new Array(n);

  dp[0] = candLists[0].map((c) => unaryFn(0, c));
  back[0] = new Int32Array(candLists[0].length);

  for (let i = 1; i < n; i++) {
    const curCands = candLists[i];
    const prevCands = candLists[i - 1];
    const rowC = new Float64Array(curCands.length);
    const rowB = new Int32Array(curCands.length);
    for (let ci = 0; ci < curCands.length; ci++) {
      const cCur = curCands[ci];
      const u = unaryFn(i, cCur);
      let bestV = Infinity;
      let bestP = 0;
      for (let pi = 0; pi < prevCands.length; pi++) {
        const v = dp[i - 1][pi] + transFn(i, prevCands[pi], cCur) + u;
        if (v < bestV) {
          bestV = v;
          bestP = pi;
        }
      }
      rowC[ci] = bestV;
      rowB[ci] = bestP;
    }
    dp[i] = rowC;
    back[i] = rowB;
  }

  let bestLast = 0;
  for (let k = 1; k < candLists[n - 1].length; k++) {
    if (dp[n - 1][k] < dp[n - 1][bestLast]) bestLast = k;
  }
  const chosen = new Array(n);
  let curK = bestLast;
  for (let i = n - 1; i >= 0; i--) {
    chosen[i] = candLists[i][curK];
    curK = back[i][curK];
  }
  return chosen;
}

/**
 * Global Chord-Aware & Motif-Locked Viterbi 1-Pitch Harmony Solver.
 */
export function solve1PitchHarmonyViterbi(notes, rootSemi, ornamentLinks = [], timeSignatures = [], opts = {}) {
  const dominantBpm = Number(opts.dominantBpm) || 120;
  const allowInnerDrop = opts.allowInnerDrop !== false;
  const { chordMap, halfBarMs } = inferHalfBarChords(notes, dominantBpm, timeSignatures);
  const motifClusters = clusterChromaticMotifs(notes, rootSemi);

  const resolvedMap = new Map();
  const byId = new Map();
  const graceIds = new Set();
  for (let i = 0; i < ornamentLinks.length; i++) {
    if (ornamentLinks[i].active !== false) graceIds.add(ornamentLinks[i].graceId);
  }

  let accidentalsResolved = 0;
  let motifLocks = 0;
  let wideSubstitutions = 0;
  let shellDrops = 0;
  let ornamentsLocked = 0;

  const pitchedNonGrace = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    byId.set(n.noteId, n);
    if (n.channel === 9) {
      resolvedMap.set(n.noteId, n.midi);
      continue;
    }
    if (graceIds.has(n.noteId)) continue;
    pitchedNonGrace.push(n);
    if (isDiatonicMidi(n.midi, rootSemi)) {
      resolvedMap.set(n.noteId, n.midi);
    }
  }

  // Group non-grace notes by quantized column (plus +-35ms neighbor index) for fast vertical lookup
  const byCol = new Map();
  for (let i = 0; i < pitchedNonGrace.length; i++) {
    const n = pitchedNonGrace[i];
    const c = Number.isInteger(n.col) ? n.col : Math.round((n.startMs || 0) / 35);
    if (!byCol.has(c)) byCol.set(c, []);
    byCol.get(c).push(n);
  }

  const getChordFor = (n) => {
    const t = Number.isFinite(n.quantMs) ? n.quantMs : (n.startMs || 0);
    return chordMap.get(Math.max(0, Math.floor(t / halfBarMs))) || null;
  };

  const getSimultaneous = (n) => {
    const c = Number.isInteger(n.col) ? n.col : Math.round((n.startMs || 0) / 35);
    const list = byCol.get(c) || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].noteId !== n.noteId) out.push(list[i]);
    }
    return out;
  };

  // Step 1: Bass line & Chromatic Walking Bass Viterbi
  const bassNotes = pitchedNonGrace
    .filter((n) => (n.role === 'bass' || n.midi <= 55) && n.role !== 'melody')
    .sort((a, b) => ((a.quantMs ?? a.startMs) - (b.quantMs ?? b.startMs)) || (a.midi - b.midi));
  const bassContour = [];
  for (let i = 0; i < bassNotes.length;) {
    const t0 = bassNotes[i].quantMs ?? bassNotes[i].startMs;
    let lowest = bassNotes[i];
    let j = i + 1;
    while (j < bassNotes.length && ((bassNotes[j].quantMs ?? bassNotes[j].startMs) - t0) <= 35) {
      if (bassNotes[j].midi < lowest.midi) lowest = bassNotes[j];
      j++;
    }
    bassContour.push(lowest);
    i = j;
  }

  if (bassContour.length > 0) {
    const bassCands = bassContour.map((n) =>
      resolvedMap.has(n.noteId) ? [resolvedMap.get(n.noteId)] : diatonicCandidatesWithin(n.midi, rootSemi, 4)
    );
    const chosenBass = viterbiSolveSequence(
      bassContour,
      bassCands,
      (idx, candM) => {
        const n = bassContour[idx];
        const ch = getChordFor(n);
        let cost = 1.4 * Math.abs(candM - n.midi);
        if (ch && ch.chordPcs.has(mod12(candM))) cost -= 2.2;
        if (ch && mod12(candM) === ch.rootPc) cost -= 1.5;
        const sims = getSimultaneous(n);
        for (let i = 0; i < sims.length; i++) {
          const rm = resolvedMap.get(sims[i].noteId);
          if (rm !== undefined && rm !== null) {
            const iv = mod12(Math.abs(candM - rm));
            if (iv === 1 || iv === 11) cost += 50;
            else if (iv === 6) cost += 35;
          }
        }
        return cost;
      },
      (idx, prevM, curM) => {
        const nPrev = bassContour[idx - 1];
        const nCur = bassContour[idx];
        const dt = (nCur.quantMs ?? nCur.startMs) - (nPrev.quantMs ?? nPrev.startMs);
        if (dt > 1200) return 0;
        const origD = nCur.midi - nPrev.midi;
        const candD = curM - prevM;
        let cost = 0;
        if (origD !== 0 && candD === 0) cost += 38;
        if (Math.abs(origD) === 1 && (Math.abs(candD) === 5 || Math.abs(candD) === 7)) cost -= 2.5;
        if (origD !== 0 && candD !== 0 && (origD > 0) !== (candD > 0) && Math.abs(candD) !== 5 && Math.abs(candD) !== 7) {
          cost += 8;
        }
        return cost;
      }
    );
    for (let i = 0; i < bassContour.length; i++) {
      const nid = bassContour[i].noteId;
      if (!resolvedMap.has(nid)) {
        resolvedMap.set(nid, chosenBass[i]);
        accidentalsResolved++;
      }
    }
  }

  // Step 2: Melody Sequence Viterbi + Blue-Note Escape Exemption + Motif Consensus Locking
  const melSeq = pitchedNonGrace
    .filter((n) => n.role === 'melody')
    .sort((a, b) => ((a.quantMs ?? a.startMs) - (b.quantMs ?? b.startMs)) || (b.midi - a.midi));

  if (melSeq.length > 0) {
    const melCands = melSeq.map((n) =>
      resolvedMap.has(n.noteId) ? [resolvedMap.get(n.noteId)] : diatonicCandidatesWithin(n.midi, rootSemi, 4)
    );
    const chosenMel = viterbiSolveSequence(
      melSeq,
      melCands,
      (idx, candM) => {
        const n = melSeq[idx];
        const orig = n.midi;
        const delta = Math.abs(candM - orig);
        const ch = getChordFor(n);
        let cost = 0;
        if (delta === 1) cost = 1.0;
        else if (delta === 2) cost = (ch && ch.chordPcs.has(mod12(candM))) ? 1.8 : 3.2;
        else if (delta > 2) cost = (ch && ch.chordPcs.has(mod12(candM))) ? 5.5 : 12.0;

        if (ch) {
          if (ch.chordPcs.has(mod12(candM))) cost -= 2.5;
          const origIv = Math.min(mod12(orig - ch.bassPc), 12 - mod12(orig - ch.bassPc));
          const candIv = Math.min(mod12(candM - ch.bassPc), 12 - mod12(candM - ch.bassPc));
          if (candIv === 6 && origIv !== 6) cost += 65;
        }
        const sims = getSimultaneous(n);
        for (let i = 0; i < sims.length; i++) {
          const rm = resolvedMap.get(sims[i].noteId);
          if (rm !== undefined && rm !== null) {
            const dm = Math.abs(candM - rm);
            if (dm === 1 || dm === 2) cost += 75;
            else if (dm === 11 || dm === 13) cost += 35;
          }
        }
        return cost;
      },
      (idx, prevM, curM) => {
        const nPrev = melSeq[idx - 1];
        const nCur = melSeq[idx];
        const dt = (nCur.quantMs ?? nCur.startMs) - (nPrev.quantMs ?? nPrev.startMs);
        if (dt > 850) return 0;
        const origPrev = nPrev.midi;
        const origCur = nCur.midi;
        const origD = origCur - origPrev;
        const candD = curM - prevM;
        let cost = 0;

        // Anti-Stutter Unison Ban
        if (origD !== 0 && candD === 0) cost += 45;

        // Contour-flip penalty with Blue-Note Escape Exemption (`A -> Ab -> G => A -> Bb -> G`)
        if (origD !== 0 && candD !== 0 && (origD > 0) !== (candD > 0)) {
          let isBlueEscape = false;
          if (idx + 1 < melSeq.length) {
            const nNext = melSeq[idx + 1];
            const dtNext = (nNext.quantMs ?? nNext.startMs) - (nCur.quantMs ?? nCur.startMs);
            if (dtNext <= 850) {
              const origNext = nNext.midi;
              if (origPrev - origCur === 1 && origCur - origNext === 1 && curM === origCur + 2) {
                isBlueEscape = true;
              } else if (origCur - origPrev === 1 && origNext - origCur === 1 && curM === origCur - 2) {
                isBlueEscape = true;
              }
            }
          }
          if (!isBlueEscape) cost += 14;
        }
        return cost;
      }
    );

    const melChosenById = new Map();
    for (let i = 0; i < melSeq.length; i++) melChosenById.set(melSeq[i].noteId, chosenMel[i]);

    // Motif Equivalence Consensus Locking
    for (let ci = 0; ci < motifClusters.length; ci++) {
      const cl = motifClusters[ci];
      for (let pos = 0; pos < 3; pos++) {
        const votes = new Map();
        const occIds = [];
        for (let oi = 0; oi < cl.occurrences.length; oi++) {
          const nid = cl.occurrences[oi][pos];
          const nObj = byId.get(nid);
          if (!nObj || isDiatonicMidi(nObj.midi, rootSemi)) continue;
          const mOut = melChosenById.get(nid);
          if (mOut === undefined) continue;
          const d = mOut - nObj.midi;
          votes.set(d, (votes.get(d) || 0) + 1);
          occIds.push(nid);
        }
        if (votes.size > 1 && occIds.length > 0) {
          const bestD = [...votes.entries()].sort((a, b) => (b[1] - a[1]) || (Math.abs(a[0]) - Math.abs(b[0])))[0][0];
          for (let k = 0; k < occIds.length; k++) {
            const nid = occIds[k];
            const candM = byId.get(nid).midi + bestD;
            if (isDiatonicMidi(candM, rootSemi)) {
              melChosenById.set(nid, candM);
              motifLocks++;
            }
          }
        }
      }
    }

    for (let i = 0; i < melSeq.length; i++) {
      const nid = melSeq[i].noteId;
      if (!resolvedMap.has(nid)) {
        resolvedMap.set(nid, melChosenById.get(nid));
        accidentalsResolved++;
      }
    }
  }

  // Step 3: Wide-Interval (+-5 semi) Inner-Voice & Cadence Chord Substitution + Shell Voicing Drop
  const remaining = pitchedNonGrace
    .filter((n) => !resolvedMap.has(n.noteId))
    .sort((a, b) => ((a.quantMs ?? a.startMs) - (b.quantMs ?? b.startMs)) || (b.midi - a.midi));

  for (let i = 0; i < remaining.length; i++) {
    const n = remaining[i];
    const orig = n.midi;
    const ch = getChordFor(n);
    const sims = getSimultaneous(n);
    const simResolved = [];
    for (let j = 0; j < sims.length; j++) {
      const rm = resolvedMap.get(sims[j].noteId);
      if (rm !== undefined && rm !== null) simResolved.push({ n: sims[j], m: rm });
    }

    let bassMidi = null;
    const melPcs = new Set();
    for (let j = 0; j < simResolved.length; j++) {
      const { n: sn, m: sm } = simResolved[j];
      if (sm <= 58 && (bassMidi === null || sm < bassMidi)) bassMidi = sm;
      if (sn.role === 'melody') melPcs.add(mod12(sm));
    }
    const activeBassPc = bassMidi !== null ? mod12(bassMidi) : (ch ? ch.bassPc : null);

    const cands = diatonicCandidatesWithin(orig, rootSemi, 5);
    let bestChoice = cands[0];
    let bestScore = -1e18;

    for (let ci = 0; ci < cands.length; ci++) {
      const candM = cands[ci];
      const delta = Math.abs(candM - orig);
      const pc = mod12(candM);
      let score = -0.75 * delta;

      if (activeBassPc !== null) {
        const ivB = mod12(pc - activeBassPc);
        if (ivB === 7) score += 13.5; // Mode-neutral open fifth (e.g. E4 over A2+A5)
        else if (ivB === 3 || ivB === 4) score += 9.5;
        else if (ivB === 8 || ivB === 9) score += 6.5;
        else if (ivB === 0) score += melPcs.has(activeBassPc) ? -9.5 : 2.0;
        else if (ivB === 1 || ivB === 11) score -= 55.0;
        else if (ivB === 2) score -= 16.0;
        else if (ivB === 10) score += melPcs.has(activeBassPc) ? -14.0 : 1.0;
        else if (ivB === 6) score -= 50.0;
      }

      for (let j = 0; j < simResolved.length; j++) {
        const rm = simResolved[j].m;
        const dm = Math.abs(candM - rm);
        const modD = dm % 12;
        if (dm === 0) score -= 18.0;
        else if (dm === 1) score -= 70.0;
        else if (dm === 2) score -= 22.0;
        else if (dm === 11 || dm === 13) score -= 32.0;
        else if (modD === 6) score -= 35.0;
        else if (modD === 5 || modD === 7) score += 3.5;
        else if (modD === 3 || modD === 4 || modD === 8 || modD === 9) score += 3.0;
      }

      if (score > bestScore) {
        bestScore = score;
        bestChoice = candM;
      }
    }

    if (allowInnerDrop && simResolved.length >= 2 && bestScore < -6.0) {
      resolvedMap.set(n.noteId, null);
      shellDrops++;
    } else {
      resolvedMap.set(n.noteId, bestChoice);
      accidentalsResolved++;
      if (Math.abs(bestChoice - orig) >= 3) wideSubstitutions++;
    }
  }

  // Step 4: Direction-Preserving Grace-Note Locking (`Ab5 -> A5` => `G5 -> A5`)
  for (let i = ornamentLinks.length - 1; i >= 0; i--) {
    const lk = ornamentLinks[i];
    if (lk.active === false) continue;
    const pMidi = resolvedMap.get(lk.principalId);
    if (pMidi === undefined || pMidi === null) {
      const gNote = byId.get(lk.graceId);
      if (gNote) {
        const cands = diatonicCandidatesWithin(gNote.midi, rootSemi, 2);
        resolvedMap.set(lk.graceId, cands.sort((a, b) => Math.abs(a - gNote.midi) - Math.abs(b - gNote.midi))[0]);
      }
    } else {
      const stepDir = lk.directionSign > 0 ? -1 : 1;
      resolvedMap.set(lk.graceId, stepInDiatonic(pMidi, rootSemi, stepDir));
      ornamentsLocked++;
    }
  }

  // Fallback safety for any unmapped note
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (!resolvedMap.has(n.noteId)) {
      resolvedMap.set(
        n.noteId,
        isDiatonicMidi(n.midi, rootSemi)
          ? n.midi
          : diatonicCandidatesWithin(n.midi, rootSemi, 2).sort((a, b) => Math.abs(a - n.midi) - Math.abs(b - n.midi))[0]
      );
    }
  }

  return { resolvedMap, accidentalsResolved, motifLocks, wideSubstitutions, shellDrops, ornamentsLocked };
}

function getRegisterLadderForSpec(spec, getSpecFn) {
  let ids;
  if (BOWED_SET.has(spec.id)) {
    ids = ['Contrabass', 'Cello', 'Violin', 'WinterPiano'];
  } else if (WIND_VOCAL_SET.has(spec.id)) {
    ids = ['Contrabass', 'Horn', 'Saxophone', 'Flute', 'WinterPiano'];
  } else {
    ids = ['Contrabass', 'Harp', 'GrandPiano', 'WinterPiano'];
    // If preferred instrument sits at base 48 (e.g. Guitar, Pipa, ToyUkulele), keep its exact timbre at tier 48
    if (spec.baseMidi === 48 && !ids.includes(spec.id)) {
      ids = ['Contrabass', spec.id, 'GrandPiano', 'WinterPiano'];
    } else if (spec.baseMidi === 60 && !ids.includes(spec.id)) {
      ids = ['Contrabass', 'Harp', spec.id, 'WinterPiano'];
    } else if (spec.baseMidi === 72 && !ids.includes(spec.id)) {
      ids = ['Contrabass', 'Harp', 'GrandPiano', spec.id];
    }
  }
  return ids.map((id) => getSpecFn(id)).filter((sp) => sp && sp.pitched && sp.keyCount >= 15);
}

/**
 * Phrase-Coherent Multi-Tier 0-Fold Register Router for 1-Pitch mode.
 * Routes wide tracks cleanly across overlapping same-family Sky tiers via Phrase Viterbi DP,
 * eliminating octave folds while keeping phrases cohesive and respecting user overrides & `maxLayers`.
 */
export function routeTrackAcrossRegisterTiers(
  trackNotes,
  resolvedMap,
  preferredSpec,
  rootSemi,
  ornamentLinks,
  getSpecFn,
  opts = {}
) {
  const hasOverride = Boolean(opts.hasOverride);
  const tierBudget = Number.isFinite(opts.tierBudget) ? opts.tierBudget : 4;
  const phraseSwitchPenalty = Number.isFinite(opts.phraseSwitchPenalty) ? opts.phraseSwitchPenalty : 12.0;
  const breathGapMs = Number.isFinite(opts.breathGapMs) ? opts.breathGapMs : 850.0;

  const activeNotes = trackNotes.filter((n) => {
    const rm = resolvedMap.get(n.noteId);
    return rm !== undefined && rm !== null;
  });
  if (activeNotes.length === 0) {
    return { tierBuckets: [], octaveFolds: 0, multiTierUsed: false };
  }

  const prefExact = exactMidiMapForSpec(preferredSpec, rootSemi);
  let outCount = 0;
  for (let i = 0; i < activeNotes.length; i++) {
    if (!prefExact.has(resolvedMap.get(activeNotes[i].noteId))) outCount++;
  }

  // If preferred instrument already covers >= 98% with 0 fold, OR user explicitly locked instrument, OR budget <= 1:
  if (hasOverride || tierBudget <= 1 || preferredSpec.keyCount < 15 || (outCount / activeNotes.length) < 0.02) {
    return { tierBuckets: null, octaveFolds: outCount, multiTierUsed: false };
  }

  const ladder = getRegisterLadderForSpec(preferredSpec, getSpecFn);
  const tiers = ladder.map((spec, idx) => {
    const exactMap = exactMidiMapForSpec(spec, rootSemi);
    const keys = [...exactMap.keys()];
    return {
      tierIdx: idx,
      spec,
      exactMap,
      lo: Math.min(...keys),
      hi: Math.max(...keys)
    };
  });

  const graceToPrincipal = new Map();
  for (let i = 0; i < (ornamentLinks || []).length; i++) {
    const lk = ornamentLinks[i];
    if (lk.active !== false) graceToPrincipal.set(lk.graceId, lk.principalId);
  }

  const coreNotes = activeNotes
    .filter((n) => !graceToPrincipal.has(n.noteId))
    .sort((a, b) => ((a.quantMs ?? a.startMs) - (b.quantMs ?? b.startMs)) || (resolvedMap.get(b.noteId) - resolvedMap.get(a.noteId)));
  const seq = coreNotes.length > 0 ? coreNotes : activeNotes.slice().sort((a, b) => (a.quantMs ?? a.startMs) - (b.quantMs ?? b.startMs));

  const foldIntoTier = (midi, exactMap) => {
    if (exactMap.has(midi)) return { midi, folds: 0 };
    const samePc = [...exactMap.keys()].filter((m) => mod12(m) === mod12(midi));
    const pool = samePc.length > 0 ? samePc : [...exactMap.keys()];
    const bestM = pool.reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a), pool[0]);
    return { midi: bestM, folds: Math.max(1, Math.round(Math.abs(bestM - midi) / 12)) };
  };

  const candStates = seq.map((n) => {
    const rm = resolvedMap.get(n.noteId);
    const hits = [];
    for (let ti = 0; ti < tiers.length; ti++) {
      if (tiers[ti].exactMap.has(rm)) hits.push({ tierIdx: ti, midi: rm, folds: 0 });
    }
    if (hits.length > 0) return hits;
    const bestT = tiers.reduce((a, b) => (
      Math.min(Math.abs(rm - b.lo), Math.abs(rm - b.hi)) < Math.min(Math.abs(rm - a.lo), Math.abs(rm - a.hi)) ? b : a
    ), tiers[0]);
    const folded = foldIntoTier(rm, bestT.exactMap);
    return [{ tierIdx: bestT.tierIdx, midi: folded.midi, folds: folded.folds }];
  });

  const homeBias = (ti, midiVal) => {
    const t = tiers[ti];
    if (t.spec.id === preferredSpec.id) return -1.5;
    const center = 0.5 * (t.lo + t.hi);
    return 0.03 * Math.abs(midiVal - center);
  };

  const nSeq = seq.length;
  const dp = new Array(nSeq);
  const back = new Array(nSeq);
  dp[0] = candStates[0].map((st) => homeBias(st.tierIdx, st.midi) + 50 * st.folds);
  back[0] = new Int32Array(candStates[0].length);

  for (let i = 1; i < nSeq; i++) {
    const dt = (seq[i].quantMs ?? seq[i].startMs) - (seq[i - 1].quantMs ?? seq[i - 1].startMs);
    const curSt = candStates[i];
    const prevSt = candStates[i - 1];
    const rowC = new Float64Array(curSt.length);
    const rowB = new Int32Array(curSt.length);
    for (let ci = 0; ci < curSt.length; ci++) {
      const u = homeBias(curSt[ci].tierIdx, curSt[ci].midi) + 50 * curSt[ci].folds;
      let bestV = Infinity;
      let bestP = 0;
      for (let pi = 0; pi < prevSt.length; pi++) {
        let tr = 0;
        if (curSt[ci].tierIdx !== prevSt[pi].tierIdx) {
          tr = dt < 35 ? 1.2 : (dt < breathGapMs ? phraseSwitchPenalty : 1.5);
        }
        const v = dp[i - 1][pi] + tr + u;
        if (v < bestV) {
          bestV = v;
          bestP = pi;
        }
      }
      rowC[ci] = bestV;
      rowB[ci] = bestP;
    }
    dp[i] = rowC;
    back[i] = rowB;
  }

  let bestEnd = 0;
  for (let k = 1; k < candStates[nSeq - 1].length; k++) {
    if (dp[nSeq - 1][k] < dp[nSeq - 1][bestEnd]) bestEnd = k;
  }

  const assigned = new Map(); // noteId -> { tierIdx, midi }
  let totalFolds = 0;
  let curK = bestEnd;
  for (let i = nSeq - 1; i >= 0; i--) {
    const st = candStates[i][curK];
    assigned.set(seq[i].noteId, { tierIdx: st.tierIdx, midi: st.midi });
    totalFolds += st.folds;
    curK = back[i][curK];
  }

  // Couple linked grace notes onto exact same tier as their principal whenever 0-fold playable
  for (let i = 0; i < activeNotes.length; i++) {
    const n = activeNotes[i];
    if (assigned.has(n.noteId)) continue;
    const rm = resolvedMap.get(n.noteId);
    const pId = graceToPrincipal.get(n.noteId);
    if (pId !== undefined && assigned.has(pId)) {
      const pTi = assigned.get(pId).tierIdx;
      if (tiers[pTi].exactMap.has(rm)) {
        assigned.set(n.noteId, { tierIdx: pTi, midi: rm });
        continue;
      }
    }
    const exactHit = tiers.find((t) => t.exactMap.has(rm));
    if (exactHit) {
      assigned.set(n.noteId, { tierIdx: exactHit.tierIdx, midi: rm });
    } else {
      const bestT = tiers.reduce((a, b) => (
        Math.min(Math.abs(rm - b.lo), Math.abs(rm - b.hi)) < Math.min(Math.abs(rm - a.lo), Math.abs(rm - a.hi)) ? b : a
      ), tiers[0]);
      const folded = foldIntoTier(rm, bestT.exactMap);
      assigned.set(n.noteId, { tierIdx: bestT.tierIdx, midi: folded.midi });
      totalFolds += folded.folds;
    }
  }

  // Group into non-empty tier buckets (respecting tierBudget)
  const bucketMap = new Map();
  for (let i = 0; i < activeNotes.length; i++) {
    const n = activeNotes[i];
    const asgn = assigned.get(n.noteId);
    if (!asgn) continue;
    if (!bucketMap.has(asgn.tierIdx)) bucketMap.set(asgn.tierIdx, []);
    bucketMap.get(asgn.tierIdx).push({ n, midi: asgn.midi });
  }

  const tierBuckets = [...bucketMap.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, Math.max(1, tierBudget))
    .map(([ti, items]) => ({
      spec: tiers[ti].spec,
      items
    }));

  return { tierBuckets, octaveFolds: totalFolds, multiTierUsed: tierBuckets.length > 1 || tierBuckets[0]?.spec.id !== preferredSpec.id };
}

/**
 * Score 15-key solo instruments by how naturally RH melody lands in upper zone `Key 7..14` at 0 octave shift.
 */
export function scoreSoloConcertPitchInstruments(notes, rootSemi, getSpecFn) {
  const melMidis = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.channel !== 9 && n.role === 'melody' && !n.isGrace) melMidis.push(n.midi);
  }
  const pool = melMidis.length > 0 ? melMidis : notes.filter((n) => n.channel !== 9).map((n) => n.midi);
  const denom = Math.max(1, pool.length);

  const candidates = ['GrandPiano', 'Harp', 'Guitar', 'Pipa', 'WinterPiano'];
  const rankings = candidates.map((instId) => {
    const spec = getSpecFn(instId);
    const base = spec.baseMidi + rootSemi;
    const upperLo = base + 12;
    const upperHi = base + 24;
    let inUpper = 0;
    let inFull = 0;
    for (let i = 0; i < pool.length; i++) {
      const m = pool[i];
      if (m >= upperLo && m <= upperHi) inUpper++;
      if (m >= base && m <= upperHi) inFull++;
    }
    return {
      instrument: spec.id,
      baseMidi: spec.baseMidi,
      melodyInUpperPct: Math.round((1000 * inUpper) / denom) / 10,
      melodyInFullPct: Math.round((1000 * inFull) / denom) / 10,
      octaveShiftPct: Math.round((1000 * (denom - inUpper)) / denom) / 10
    };
  });
  rankings.sort((a, b) => (b.melodyInUpperPct - a.melodyInUpperPct) || (b.melodyInFullPct - a.melodyInFullPct));
  return rankings;
}

/**
 * Enforce all 4 Native v5 Anti-Sticky-Note Sustain Laws across `builtTracks` before hybrid export:
 *   - Non-sustain instruments have holdCols stripped to 1 (`[col, midi]`).
 *   - Law 3 (`mono_hold == 0`): At most 1 held note (`hold >= 2`, highest MIDI) per column per layer.
 *   - Law 2 (`zero_gap == 0`): `col + hold <= nextOnsetCol - minGapCols`.
 *   - Law 1 (`span_nz_tc == 0`): No held note spans any column with `columnTempos[c] !== 0`.
 *   - Law 4 (`cross_stagger == 0`): No staggered overlapping holds of identical `(instId, midi)` across layers.
 */
export function enforceV5SustainLaws(builtTracks, columnTempos, rootSemi = 0, minGapCols = 1) {
  const numCols = Array.isArray(columnTempos) ? columnTempos.length : 0;
  const stats = {
    duplicatesRemoved: 0,
    nonSustainStripped: 0,
    monoHoldDemoted: 0,
    zeroGapClamped: 0,
    spanNzTcClamped: 0,
    crossStaggerClamped: 0
  };

  const working = [];
  for (let li = 0; li < builtTracks.length; li++) {
    const bt = builtTracks[li];
    const spec = bt.spec || resolveSpecInternal(bt.instrument?.name, bt.instrument?.settings?.variant);
    const effSemi = bt.instrument?.pitch
      ? (PITCH_OFFSETS[bt.instrument.pitch] ?? rootSemi)
      : (Number.isInteger(bt.pitchSemi) ? bt.pitchSemi : rootSemi);
    const isSustain = Boolean(spec.sustain);

    // Deduplicate (col, keyIdx) keeping max hold
    const byColKey = new Map();
    const raw = Array.isArray(bt.notes) ? bt.notes : [];
    for (let i = 0; i < raw.length; i++) {
      const e = raw[i];
      if (!Array.isArray(e) || e.length < 2) continue;
      const c = Math.max(0, Math.round(e[0]));
      const m = Math.round(e[1]);
      let h = (e.length >= 3 && Number.isFinite(e[2])) ? Math.max(1, Math.round(e[2])) : 1;
      if (!isSustain && h > 1) {
        h = 1;
        stats.nonSustainStripped++;
      }
      const kIdx = midiToSkyKey(m, spec.baseMidi, spec.pitched ? effSemi : 0, spec.keySemitones);
      const ck = `${c}:${kIdx}`;
      const prev = byColKey.get(ck);
      if (prev) {
        stats.duplicatesRemoved++;
        if (h > prev[2]) prev[2] = h;
      } else {
        byColKey.set(ck, [c, m, h]);
      }
    }

    const byCol = new Map();
    for (const item of byColKey.values()) {
      if (!byCol.has(item[0])) byCol.set(item[0], []);
      byCol.get(item[0]).push(item);
    }

    const sortedCols = [...byCol.keys()].sort((a, b) => a - b);
    const trackNotes = [];

    for (let ci = 0; ci < sortedCols.length; ci++) {
      const c = sortedCols[ci];
      const entries = byCol.get(c).sort((a, b) => a[1] - b[1]);
      if (isSustain) {
        const heldIdxs = [];
        for (let i = 0; i < entries.length; i++) {
          if (entries[i][2] >= 2) heldIdxs.push(i);
        }
        // Law 3: mono hold per column (keep highest MIDI)
        if (heldIdxs.length > 1) {
          for (let i = 0; i < heldIdxs.length - 1; i++) {
            entries[heldIdxs[i]][2] = 1;
            stats.monoHoldDemoted++;
          }
        }
        const winner = heldIdxs.length > 0 ? entries[heldIdxs[heldIdxs.length - 1]] : null;
        if (winner) {
          let h = winner[2];
          // Law 2: zero_gap == 0 against next onset column on this track
          if (ci + 1 < sortedCols.length) {
            const maxAllowed = Math.max(1, sortedCols[ci + 1] - minGapCols - c);
            if (h > maxAllowed) {
              h = maxAllowed;
              stats.zeroGapClamped++;
            }
          }
          if (numCols > 0 && c + h > numCols) {
            h = Math.max(1, numCols - c);
          }
          // Law 1: span_nz_tc == 0
          if (h >= 2 && c < numCols) {
            if ((columnTempos[c] || 0) !== 0) {
              h = 1;
              stats.spanNzTcClamped++;
            } else {
              for (let probe = c; probe < Math.min(numCols, c + h); probe++) {
                if ((columnTempos[probe] || 0) !== 0) {
                  h = Math.max(1, probe - c);
                  stats.spanNzTcClamped++;
                  break;
                }
              }
            }
          }
          winner[2] = h;
        }
      }
      for (let i = 0; i < entries.length; i++) trackNotes.push(entries[i]);
    }
    working.push({ bt, spec, trackNotes });
  }

  // Law 4: cross_stagger == 0 across layers sharing identical spec.id
  const byInstMidi = new Map();
  for (let li = 0; li < working.length; li++) {
    const { spec, trackNotes } = working[li];
    if (!spec.sustain) continue;
    for (let i = 0; i < trackNotes.length; i++) {
      const ref = trackNotes[i];
      const key = `${spec.id}:${ref[1]}`;
      if (!byInstMidi.has(key)) byInstMidi.set(key, []);
      byInstMidi.get(key).push({ col: ref[0], layerIdx: li, ref });
    }
  }

  for (const items of byInstMidi.values()) {
    items.sort((a, b) => (a.col - b.col) || (a.layerIdx - b.layerIdx));
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      if (a.ref[2] < 2) continue;
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];
        if (b.layerIdx === a.layerIdx) continue;
        if (b.col === a.col) {
          if (b.ref[2] >= 2) {
            b.ref[2] = 1;
            stats.crossStaggerClamped++;
          }
          continue;
        }
        if (b.col <= a.col + a.ref[2]) {
          const newH = Math.max(1, b.col - minGapCols - a.col);
          if (newH < a.ref[2]) {
            a.ref[2] = newH;
            stats.crossStaggerClamped++;
          }
          break;
        }
      }
    }
  }

  for (let li = 0; li < working.length; li++) {
    const { bt, trackNotes } = working[li];
    bt.notes = trackNotes.map(([c, m, h]) => (h >= 2 ? [c, m, h] : [c, m]));
  }
  return stats;
}

function decodeV3MaskIndices(maskHex) {
  const out = [];
  if (typeof maskHex !== 'string') return out;
  for (let ci = 0; ci < maskHex.length; ci++) {
    const val = parseInt(maskHex[ci], 16);
    if (Number.isNaN(val)) continue;
    for (let b = 0; b < 4; b++) {
      if (val & (1 << b)) out.push(ci * 4 + b);
    }
  }
  return out;
}

/**
 * Normalize Solo polyphony setting (`1..8` or `0`/`'unlimited'` -> up to 15 keys).
 * Explicitly handles falsy `0` / `'0'` so Unlimited never falls back to `3`.
 */
export function normalizeSoloPolyphony(raw, fallback = 3) {
  if (
    raw === 0 ||
    raw === '0' ||
    raw === Infinity ||
    (typeof raw === 'string' && raw.trim().toLowerCase() === 'unlimited')
  ) {
    return { maxPolyphony: 15, isUnlimitedPoly: true, optionValue: 0 };
  }
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    const fb = Math.max(1, Math.min(15, Math.round(Number(fallback) || 3)));
    return { maxPolyphony: fb, isUnlimitedPoly: fb >= 15, optionValue: fb >= 15 ? 0 : fb };
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    const fb = Math.max(1, Math.min(15, Math.round(Number(fallback) || 3)));
    return { maxPolyphony: fb, isUnlimitedPoly: fb >= 15, optionValue: fb >= 15 ? 0 : fb };
  }
  const rounded = Math.round(n);
  if (rounded <= 0 || rounded >= 15) {
    return { maxPolyphony: 15, isUnlimitedPoly: true, optionValue: 0 };
  }
  return { maxPolyphony: Math.max(1, Math.min(14, rounded)), isUnlimitedPoly: false, optionValue: Math.max(1, Math.min(14, rounded)) };
}

/**
 * Hard 14-Invariant Validator (`INV-1..INV-14`) for Hybrid (v3 + v5) Skysheet JSON.
 */
export function validate14Invariants(songData, opts = {}) {
  const isSolo = Boolean(opts.isSolo);
  const { maxPolyphony: soloPoly, isUnlimitedPoly: isUnlimitedSolo } = normalizeSoloPolyphony(opts.soloPolyphony, 3);
  const strictHybrid = opts.strictHybrid !== false;
  const maxTolMs = Number.isFinite(opts.maxTolMs) ? opts.maxTolMs : 6.0;
  const ornamentLinks = Array.isArray(opts.ornamentLinks) ? opts.ornamentLinks : null;

  const invStatus = {};
  for (let i = 1; i <= 14; i++) invStatus[`INV-${i}`] = true;
  const errors = [];
  const fail = (key, msg) => {
    invStatus[key] = false;
    errors.push(`${key}: ${msg}`);
  };

  const metrics = {
    layerCount: 0,
    v5NoteCount: 0,
    v3BitCount: 0,
    songNotesCount: 0,
    badNotes: 0,
    duplicateColKeys: 0,
    spanNzTcViolations: 0,
    zeroGapViolations: 0,
    monoHoldViolations: 0,
    crossStaggerViolations: 0,
    brokenOrnaments: 0,
    maxErrorMs: Number.isFinite(opts.maxErrorMs) ? opts.maxErrorMs : 0,
    soloHarshClashes: 0,
    layerSemitoneClashes: 0,
    maxSimultaneousKeys: 0
  };

  const song = Array.isArray(songData) ? songData[0] : songData;
  if (!song || typeof song !== 'object') {
    fail('INV-1', 'Missing song object');
    return { ok: false, invariantsPassed: 13, invariantsTotal: 14, invStatus, errors, metrics };
  }

  // INV-1: Root metadata
  if (!Number.isFinite(song.bpm) || song.bpm <= 0) fail('INV-1', `Invalid bpm ${song.bpm}`);
  const rootPitch = String(song.pitch || '');
  const rootSemi = PITCH_OFFSETS[rootPitch];
  if (rootSemi === undefined) fail('INV-1', `Invalid pitch ${rootPitch}`);
  if (song.pitchLevel !== undefined && rootSemi !== undefined && song.pitchLevel !== rootSemi) {
    fail('INV-1', `pitchLevel ${song.pitchLevel} != pitch ${rootPitch}`);
  }

  // INV-2: Layer table alignment
  const tracks = Array.isArray(song.tracks) ? song.tracks : [];
  const instruments = Array.isArray(song.instruments) ? song.instruments : [];
  if (tracks.length > 0 && instruments.length > 0 && tracks.length !== instruments.length) {
    fail('INV-2', `tracks (${tracks.length}) != instruments (${instruments.length})`);
  }
  metrics.layerCount = tracks.length || instruments.length;
  const colTempos = Array.isArray(song.columnTempos) ? song.columnTempos : [];

  const layerSpecs = tracks.map((tr) => {
    const inst = tr?.instrument || {};
    const spec = resolveSpecInternal(inst.name, inst.settings?.variant);
    const semi = inst.pitch ? (PITCH_OFFSETS[inst.pitch] ?? (rootSemi || 0)) : (rootSemi || 0);
    return { spec, semi };
  });

  const events = [];
  const timed = [];
  const remaining = new Set();
  // INV-3, INV-4, INV-9..12, INV-14
  const crossLayerNotes = new Map();
  let maxTrackCol = -1;

  for (let li = 0; li < tracks.length; li++) {
    const { spec, semi } = layerSpecs[li];
    const notes = Array.isArray(tracks[li]?.notes) ? tracks[li].notes : [];
    const seenCk = new Set();
    const byCol = new Map();

    for (let ni = 0; ni < notes.length; ni++) {
      const e = notes[ni];
      if (!Array.isArray(e) || e.length < 2) {
        fail('INV-3', `Track ${li} note ${ni} malformed`);
        continue;
      }
      const col = e[0];
      const midi = e[1];
      if (!Number.isInteger(midi)) fail('INV-3', 'Invalid MIDI');
      const hold = e.length >= 3 ? e[2] : 1;
      if (!Number.isInteger(col) || col < 0) {
        fail('INV-3', `Invalid col ${col}`);
        continue;
      }
      if (!Number.isInteger(hold) || hold < 1) {
        fail('INV-3', `Invalid hold ${hold}`);
      }
      if (col > maxTrackCol) maxTrackCol = col;
      metrics.v5NoteCount++;

      const effPitch = spec.pitched ? semi : 0;
      const kIdx = midiToSkyKey(midi, spec.baseMidi, effPitch, spec.keySemitones);
      const actual = spec.baseMidi + effPitch + spec.keySemitones[kIdx];
      if (midi !== actual) metrics.badNotes++;
      const ck = `${col}:${kIdx}`;
      if (seenCk.has(ck)) metrics.duplicateColKeys++;
      seenCk.add(ck);
      events.push([li, kIdx, col, hold]);
      remaining.add(`${li}:${kIdx}:${col}`);

      if (!byCol.has(col)) byCol.set(col, []);
      byCol.get(col).push({ keyIdx: kIdx, midi, hold });
      if (spec.sustain) {
        const key = `${spec.id}:${midi}`;
        if (!crossLayerNotes.has(key)) crossLayerNotes.set(key, []);
        crossLayerNotes.get(key).push({ col, hold, layerIdx: li });
      }
    }

    const sortedCols = [...byCol.keys()].sort((a, b) => a - b);
    let activeHoldEnd = -1;
    for (let ci = 0; ci < sortedCols.length; ci++) {
      const c = sortedCols[ci];
      const entries = byCol.get(c);
      const heldHere = entries.filter((x) => x.hold >= 2);
      if (heldHere.length > 1) metrics.monoHoldViolations += heldHere.length - 1;
      if (heldHere.length > 0 && c < activeHoldEnd) metrics.monoHoldViolations++;

      for (let hi = 0; hi < heldHere.length; hi++) {
        const h = heldHere[hi].hold;
        for (let probe = c; probe < Math.min(colTempos.length, c + h); probe++) {
          if ((colTempos[probe] || 0) !== 0) {
            metrics.spanNzTcViolations++;
            break;
          }
        }
        if (ci + 1 < sortedCols.length && c + h > sortedCols[ci + 1] - 1) {
          metrics.zeroGapViolations++;
        }
        if (c + h > activeHoldEnd) activeHoldEnd = c + h;
      }

      if (entries.length > metrics.maxSimultaneousKeys) {
        metrics.maxSimultaneousKeys = entries.length;
      }

      if (spec.pitched && entries.length >= 2) {
        const sorted = entries.slice().sort((a, b) => a.keyIdx - b.keyIdx);
        for (let i = 0; i < sorted.length; i++) {
          for (let j = i + 1; j < sorted.length; j++) {
            const dk = Math.abs(sorted[j].keyIdx - sorted[i].keyIdx);
            const dm = Math.abs(sorted[j].midi - sorted[i].midi);
            if (isSolo) {
              if (soloPoly <= 4) {
                if (dk === 1 || HARSH_SOLO_SEMITONES.has(dm)) metrics.soloHarshClashes++;
              } else if (!isUnlimitedSolo) {
                if (dm === 1 || dm === 13) metrics.soloHarshClashes++;
              }
            } else if (dm === 1) {
              metrics.layerSemitoneClashes++;
            }
          }
        }
      }
    }
  }

  for (const items of crossLayerNotes.values()) {
    items.sort((a, b) => (a.col - b.col) || (a.layerIdx - b.layerIdx));
    for (let i = 0; i < items.length; i++) {
      if (items[i].hold < 2) continue;
      for (let j = i + 1; j < items.length; j++) {
        if (items[j].layerIdx === items[i].layerIdx) continue;
        if (items[i].col < items[j].col && items[j].col <= items[i].col + items[i].hold) {
          metrics.crossStaggerViolations++;
          break;
        }
      }
    }
  }

  if (metrics.badNotes > 0) fail('INV-3', `badNotes=${metrics.badNotes}`);
  if (metrics.duplicateColKeys > 0) fail('INV-4', `duplicateColKeys=${metrics.duplicateColKeys}`);
  if (colTempos.length > 0 && maxTrackCol >= colTempos.length) fail('INV-5', 'maxTrackCol >= columnTempos.length');
  if (metrics.spanNzTcViolations > 0) fail('INV-9', `spanNzTc=${metrics.spanNzTcViolations}`);
  if (metrics.zeroGapViolations > 0) fail('INV-10', `zeroGap=${metrics.zeroGapViolations}`);
  if (metrics.monoHoldViolations > 0) fail('INV-11', `monoHold=${metrics.monoHoldViolations}`);
  if (metrics.crossStaggerViolations > 0) fail('INV-12', `crossStagger=${metrics.crossStaggerViolations}`);
  if (isSolo && metrics.soloHarshClashes > 0) fail('INV-14', `soloHarshClashes=${metrics.soloHarshClashes}`);
  if (!isSolo && metrics.layerSemitoneClashes > 0) fail('INV-14', `layerSemitoneClashes=${metrics.layerSemitoneClashes}`);

  // INV-5 & INV-6: v3 columns parity
  const columns = Array.isArray(song.columns) ? song.columns : null;
  if (columns) {
    if (colTempos.length > 0 && columns.length !== colTempos.length) {
      fail('INV-5', `columns (${columns.length}) != columnTempos (${colTempos.length})`);
    }
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      if (!Array.isArray(col) || col.length < 2 || !Array.isArray(col[1])) {
        fail('INV-6', `Malformed column ${c}`);
        continue;
      }
      if (col[0] !== (colTempos[c] ?? col[0])) fail('INV-6', `tc mismatch at col ${c}`);
      for (let ei = 0; ei < col[1].length; ei++) {
        const [kIdx, mask] = col[1][ei];
        const layers = decodeV3MaskIndices(mask);
        for (let li = 0; li < layers.length; li++) {
          metrics.v3BitCount++;
          const idx = layers[li];
          if (!remaining.delete(`${idx}:${kIdx}:${c}`)) fail('INV-8', 'Column event differs from track');
          if (idx >= layerSpecs.length || kIdx < 0 || kIdx >= layerSpecs[idx].spec.keyCount) {
            fail('INV-6', `Out-of-bounds bit at col ${c}`);
          }
        }
      }
    }
  } else if (strictHybrid) {
    fail('INV-5', 'Missing v3 columns');
  }

  // INV-7 & INV-8: songNotes parity
  const songNotes = Array.isArray(song.songNotes) ? song.songNotes : null;
  if (songNotes) {
    metrics.songNotesCount = songNotes.length;
    for (let i = 0; i < songNotes.length; i++) {
      const sn = songNotes[i];
      if (!sn || typeof sn.key !== 'string' || !SONG_NOTE_KEY_RE.test(sn.key)) {
        fail('INV-7', `Malformed songNotes[${i}]`);
        break;
      }
      const [, layer, key] = SONG_NOTE_KEY_RE.exec(sn.key);
      timed.push([layer ? Number(layer) - 1 : 0, Number(key), sn.time,
        sn.duration ?? sn.dur ?? sn.hold ?? sn.length]);
    }
  } else if (strictHybrid) {
    fail('INV-7', 'Missing songNotes');
  }

  if (tracks.length > 0 && columns && metrics.v5NoteCount !== metrics.v3BitCount) {
    fail('INV-8', `v5 (${metrics.v5NoteCount}) != v3 (${metrics.v3BitCount})`);
  }
  if (tracks.length > 0 && songNotes && metrics.v5NoteCount !== metrics.songNotesCount) {
    fail('INV-8', `v5 (${metrics.v5NoteCount}) != songNotes (${metrics.songNotesCount})`);
  }

  if (tracks.length && songNotes && events.length === timed.length) {
    const times = buildColumnTimesMsInternal(song.bpm, colTempos);
    const order = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    timed.sort(order);
    events.sort(order);
    for (let i = 0; i < events.length; i++) {
      const [layer, key, col, hold] = events[i];
      const [li, k, onset, duration] = timed[i];
      if (li !== layer || k !== key || !Number.isFinite(onset) || !Number.isFinite(times[col]) ||
          Math.abs(100 + times[col] - onset) > 1 ||
          (duration != null && (!Number.isFinite(duration) || !Number.isFinite(times[col + hold]) ||
           Math.abs(times[col + hold] - times[col] - duration) > 1))) {
        fail('INV-8', `Timed event mismatch at layer ${layer}, key ${key}, column ${col}`);
        break;
      }
    }
  }

  // INV-13: Ornament survival & onset timing budget
  if (ornamentLinks) {
    for (let i = 0; i < ornamentLinks.length; i++) {
      const lk = ornamentLinks[i];
      if (lk.active === false) continue;
      if (
        !Number.isInteger(lk.colGrace) ||
        !Number.isInteger(lk.colPrincipal) ||
        !Number.isFinite(lk.midiGraceOut) ||
        !Number.isFinite(lk.midiPrincipalOut) ||
        !(lk.colGrace < lk.colPrincipal)
      ) {
        metrics.brokenOrnaments++;
        continue;
      }
      const outDir = lk.midiPrincipalOut > lk.midiGraceOut ? 1 : (lk.midiPrincipalOut < lk.midiGraceOut ? -1 : 0);
      if (outDir === 0 || (lk.directionSign && outDir !== lk.directionSign)) {
        metrics.brokenOrnaments++;
      }
    }
    if (metrics.brokenOrnaments > 0) fail('INV-13', `brokenOrnaments=${metrics.brokenOrnaments}`);
  }
  if (Number.isFinite(opts.maxErrorMs) && opts.maxErrorMs > maxTolMs) {
    fail('INV-13', `maxErrorMs=${opts.maxErrorMs} > ${maxTolMs}`);
  }

  const passed = Object.values(invStatus).filter(Boolean).length;
  return {
    ok: errors.length === 0,
    invariantsPassed: passed,
    invariantsTotal: 14,
    invStatus,
    errors,
    metrics
  };
}

/**
 * Format bar-aligned Sky A1..C5 Markdown TAB sheet (`~` marks grace ornament columns).
 */
export function formatHumanTabsMarkdown(songData, dominantBpm = 120, timeSignatures = [], graceCols = []) {
  const song = Array.isArray(songData) ? songData[0] : songData;
  if (!song || !Array.isArray(song.tracks) || song.tracks.length === 0) return '';

  const bpm = Number(song.bpm) || 120;
  const rootPitch = String(song.pitch || 'C');
  const colTempos = Array.isArray(song.columnTempos) ? song.columnTempos : [0];
  const colTimesMs = buildColumnTimesMsInternal(bpm, colTempos);
  const graceSet = new Set(Array.isArray(graceCols) ? graceCols : []);

  const ts0 = (Array.isArray(timeSignatures) && timeSignatures.length > 0) ? timeSignatures[0] : { num: 4, den: 4 };
  const barMs = (60000 / Math.max(30, Number(dominantBpm) || bpm)) * ts0.num * (4 / ts0.den);

  const lines = [
    `# ${song.name || 'Skysheet'} — Sky 15-Key TAB (Pitch ${rootPitch})`,
    '',
    `- **Pitch**: \`${rootPitch}\` | **Grid BPM**: \`${bpm}\` | **Layers**: \`${song.tracks.length}\``,
    '- **Legend**: `A1..A5` (Low 0..4) · `B1..B5` (Mid 5..9) · `C1..C5` (High 10..14) · `~` = Grace ornament',
    ''
  ];

  const fmtKey = (k) => (k >= 0 && k < SKY_KEY_LABELS.length ? SKY_KEY_LABELS[k] : `K${k}`);

  for (let li = 0; li < song.tracks.length; li++) {
    const tr = song.tracks[li];
    const inst = tr.instrument || {};
    const spec = resolveSpecInternal(inst.name, inst.settings?.variant);
    const semi = inst.pitch ? (PITCH_OFFSETS[inst.pitch] ?? (PITCH_OFFSETS[rootPitch] || 0)) : (PITCH_OFFSETS[rootPitch] || 0);
    if (song.tracks.length > 1) {
      lines.push(`## Layer ${li + 1}: ${inst.alias || spec.id} (${inst.pitch || rootPitch})`, '');
    }

    const colKeys = new Map();
    for (let i = 0; i < (tr.notes || []).length; i++) {
      const [c, m] = tr.notes[i];
      const kIdx = midiToSkyKey(Math.round(m), spec.baseMidi, spec.pitched ? semi : 0, spec.keySemitones);
      if (!colKeys.has(c)) colKeys.set(c, new Set());
      colKeys.get(c).add(kIdx);
    }

    const byBar = new Map();
    for (const c of [...colKeys.keys()].sort((a, b) => a - b)) {
      const tMs = colTimesMs[c] || 0;
      const barIdx = barMs > 0 ? Math.floor(tMs / barMs) + 1 : 1;
      if (!byBar.has(barIdx)) byBar.set(barIdx, []);
      byBar.get(barIdx).push({ col: c, keys: [...colKeys.get(c)].sort((a, b) => a - b) });
    }

    for (const barIdx of [...byBar.keys()].sort((a, b) => a - b)) {
      const tokens = byBar.get(barIdx).map(({ col, keys }) => {
        const pre = graceSet.has(col) ? '~' : '';
        return keys.length === 1
          ? `${pre}${fmtKey(keys[0])}`
          : `${pre}[${keys.map(fmtKey).join(' ')}]`;
      });
      lines.push(`**Bar ${String(barIdx).padStart(2, '0')}**: \`${tokens.join('  ')}\``);
    }
    lines.push('');
  }

  return lines.join('\n');
}
