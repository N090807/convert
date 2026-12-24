/**
 * Pure Skysheet v5 Composer Model, History Stack (Undo/Redo), Adaptive 1/2/4/8 Live Quantizer,
 * and Strict Hybrid (v3 + v5) Compiler compliant with Sky Music Nightly v5 (Specy/genshin-music)
 * and all 8 structural Skysheet invariants (INV-1..INV-8).
 *
 * 100% DOM-free and Node-testable.
 */

import { KEY_SEMITONES, PITCH_NAMES, PITCH_OFFSETS, TEMPO_DIVISORS } from '../config/skyConstants.js';
import {
  INSTRUMENT_BASE_MIDI,
  getInstrumentDisplayName,
  isInstrumentSustainable,
  recommendInstrumentVolume,
  resolveBuiltinInstrument
} from '../config/instruments.js';
import { midiToSkyKey } from '../parser/skysheetParser.js';

export const COMPOSER_PITCH_NAMES = PITCH_NAMES;
const LAYER_ICONS = ['border', 'line', 'circle'];
const MAX_HISTORY = 60;
export const COMPOSER_MIN_BPM = 20;
export const COMPOSER_MAX_BPM = 2000;
const RECORDED_GRID_BPM = 60000;

export function normalizeComposerBpm(value, fallback = 120) {
  const bpm = Number(value);
  if (!Number.isFinite(bpm) || value == null || String(value).trim() === '') return fallback;
  return Math.max(COMPOSER_MIN_BPM, Math.min(COMPOSER_MAX_BPM, bpm));
}

/**
 * Encode layer indices into Sky v3 hex bitmask (`encodeV3Layers`).
 * Little-endian hex nibble bitmask (4 layers per hex char).
 */
export function encodeV3Layers(layerIndices) {
  const unique = [...new Set(layerIndices)].filter((i) => Number.isInteger(i) && i >= 0).sort((a, b) => a - b);
  if (unique.length === 0) return '0';
  const chunks = new Array(Math.floor(unique[unique.length - 1] / 4) + 1).fill(0);
  for (let i = 0; i < unique.length; i++) {
    const idx = unique[i];
    chunks[idx >> 2] |= (1 << (idx & 3));
  }
  return chunks.map((v) => v.toString(16)).join('');
}

/**
 * Decode Sky v3 little-endian hex nibble bitmask into layer indices.
 */
export function decodeV3Mask(maskHex) {
  if (typeof maskHex !== 'string' || !maskHex) return [];
  const out = [];
  for (let ci = 0; ci < maskHex.length; ci++) {
    const val = parseInt(maskHex[ci], 16);
    if (!Number.isFinite(val)) continue;
    for (let b = 0; b < 4; b++) {
      if (val & (1 << b)) out.push(ci * 4 + b);
    }
  }
  return out;
}

export function normalizePitchName(raw, fallback = 'C') {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  const semi = PITCH_OFFSETS[s];
  if (semi === undefined) return fallback;
  return COMPOSER_PITCH_NAMES[((semi % 12) + 12) % 12];
}

export function getComposerInstSpec(instName) {
  const raw = String(instName || 'GrandPiano').trim();
  const builtin = resolveBuiltinInstrument(raw);
  const id = builtin ? builtin.id : raw;
  let exportName = id;
  let variant = null;
  if (id === 'Aurora_Eh') {
    exportName = 'Aurora';
    variant = 'eh';
  } else if (id === 'Aurora_Oo') {
    exportName = 'Aurora';
    variant = 'oo';
  } else if (id === 'Aurora_Dyn') {
    exportName = 'Aurora';
    variant = 'dyn';
  }
  const keySemitones = builtin?.keySemitones || KEY_SEMITONES;
  const keyCount = builtin?.keyCount || keySemitones.length || 15;
  const baseMidi = builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[id.toLowerCase()] ?? 60);
  const pitched = builtin ? Boolean(builtin.pitched) : true;
  const sustain = isInstrumentSustainable(id);
  const shape = builtin?.shape || '3x5';
  return { id, exportName, variant, keyCount, shape, baseMidi, pitched, sustain, keySemitones };
}

export function skyKeyToExactMidi(keyIdx, spec, effectiveSemitone) {
  const safeKey = Math.max(0, Math.min(spec.keySemitones.length - 1, Math.round(keyIdx)));
  const pitchShift = spec.pitched ? (effectiveSemitone || 0) : 0;
  return Math.round(spec.baseMidi + pitchShift + spec.keySemitones[safeKey]);
}

export function computeColumnTimesMs(bpm, columnTempos, startOffsetMs = 100) {
  const safeBpm = Number(bpm) > 0 ? Number(bpm) : 120;
  const baseBeatMs = 60000 / safeBpm;
  const n = Math.max(1, columnTempos.length);
  const times = new Float64Array(n + 1);
  let cursor = startOffsetMs;
  for (let c = 0; c < n; c++) {
    times[c] = cursor;
    const tc = columnTempos[c] ?? 0;
    const div = TEMPO_DIVISORS[tc] || 1;
    cursor += baseBeatMs / div;
  }
  times[n] = cursor;
  return times;
}

export function findColumnAtTimeMs(colTimesMs, timeMs) {
  const n = colTimesMs.length - 1;
  if (n <= 0) return 0;
  if (timeMs <= colTimesMs[0]) return 0;
  if (timeMs >= colTimesMs[n]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (colTimesMs[mid] <= timeMs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Normalize layer notes: sort by (col, key), deduplicate (col, key),
 * clamp key to instrument range, and trim holdCols so same-key spans never overlap.
 */
export function normalizeLayerNotes(notes, keyCount = 15, allowHold = true) {
  const map = new Map();
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const col = Math.max(0, Math.round(Number(n.col) || 0));
    const key = Math.round(Number(n.key));
    if (!Number.isInteger(key) || key < 0 || key >= keyCount) continue;
    const holdCols = allowHold ? Math.max(1, Math.round(Number(n.holdCols) || 1)) : 1;
    const id = `${col}:${key}`;
    const prev = map.get(id);
    if (!prev || holdCols > prev.holdCols) {
      const note = { col, key, holdCols };
      if (n.residual) note.residual = n.residual;
      map.set(id, note);
    }
  }
  const sorted = [...map.values()].sort((a, b) => (a.col - b.col) || (a.key - b.key));
  if (allowHold) {
    const lastByKey = new Map();
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i];
      const prev = lastByKey.get(cur.key);
      if (prev && prev.col + prev.holdCols > cur.col) {
        prev.holdCols = Math.max(1, cur.col - prev.col);
      }
      lastByKey.set(cur.key, cur);
    }
  }
  return sorted;
}

export function createBlankComposerDoc({
  name = 'Bản nhạc mới',
  bpm = 120,
  pitch = 'C',
  reverb = true,
  instrument = 'GrandPiano',
  columns = 32
} = {}) {
  const spec = getComposerInstSpec(instrument);
  const safeCols = Math.max(8, Math.round(columns));
  const safePitch = normalizePitchName(pitch, 'C');
  const safeBpm = normalizeComposerBpm(bpm);
  return {
    name: String(name || 'Bản nhạc mới').trim() || 'Bản nhạc mới',
    bpm: safeBpm,
    pitch: safePitch,
    reverb: Boolean(reverb),
    columnTempos: new Array(safeCols).fill(0),
    breakpoints: [0],
    layers: [
      {
        name: spec.id,
        alias: getInstrumentDisplayName(spec.id),
        sourceAlias: '',
        midiSource: null,
        pitch: '',
        volume: recommendInstrumentVolume(spec.id),
        muted: false,
        solo: false,
        visible: true,
        icon: 'border',
        notes: []
      }
    ]
  };
}

function resolveRawInstrumentId(inst) {
  const rawName = (inst && inst.name) ? String(inst.name) : 'GrandPiano';
  const variant = inst?.settings?.variant ? String(inst.settings.variant).trim().toLowerCase() : '';
  if (rawName.trim().toLowerCase() === 'aurora') {
    if (variant === 'eh') return 'Aurora_Eh';
    if (variant === 'oo') return 'Aurora_Oo';
    if (variant === 'dyn' || variant === 'dynamic') return 'Aurora_Dyn';
  }
  const builtin = resolveBuiltinInstrument(rawName);
  return builtin ? builtin.id : rawName;
}

/**
 * Losslessly import a Hybrid v3+v5, pure v5, v3 columns, or millisecond songNotes JSON into a ComposerDoc.
 */
export function importSkysheetToComposerDoc(rawJson, parsedSong = null) {
  const song = Array.isArray(rawJson) ? rawJson[0] : rawJson;
  if (!song || typeof song !== 'object') {
    return createBlankComposerDoc({
      name: parsedSong?.name || 'Bản nhạc mới',
      bpm: parsedSong?.bpm || 120,
      pitch: parsedSong?.pitch || 'C'
    });
  }

  const rootPitch = normalizePitchName(song.pitch || parsedSong?.pitch || 'C', 'C');
  const rootSemi = PITCH_OFFSETS[rootPitch] ?? 0;
  // Recorded v5 tracks use a millisecond clock, not a musical tempo.
  const grid = Number(song.bpm) === RECORDED_GRID_BPM && song.data?.recordedGrid;
  const bpm = grid ? RECORDED_GRID_BPM : normalizeComposerBpm(song.bpm ?? parsedSong?.bpm);
  const reverb = Boolean(song.reverb);
  const name = String(parsedSong?.name || song.name || 'Bản nhạc').trim() || 'Bản nhạc';

  const hasTracks = Array.isArray(song.tracks) && song.tracks.length > 0;
  const hasColumns = Array.isArray(song.columns) && song.columns.length > 0;

  let rawInsts = [];
  if (hasTracks) {
    rawInsts = song.tracks.map((tr, i) => {
      const base = tr?.instrument || song.instruments?.[i] || { name: 'GrandPiano' };
      const override = parsedSong?.layers?.[i];
      return {
        ...base,
        name: override ? override.name : resolveRawInstrumentId(base),
        volume: override ? Math.round(override.volume) : (typeof base.volume === 'number' ? Math.round(base.volume) : 90),
        pitch: override
          ? (override.pitch === rootPitch ? '' : override.pitch)
          : (base.pitch || ''),
        alias: override?.alias || base.alias || '',
        muted: override ? Boolean(override.muted) : Boolean(base.muted),
        visible: override ? override.visible !== false : base.visible !== false,
        icon: LAYER_ICONS.includes(base.icon) ? base.icon : LAYER_ICONS[i % 3]
      };
    });
  } else if (Array.isArray(song.instruments) && song.instruments.length > 0) {
    rawInsts = song.instruments.map((base, i) => {
      const override = parsedSong?.layers?.[i];
      return {
        ...base,
        name: override ? override.name : resolveRawInstrumentId(base),
        volume: override ? Math.round(override.volume) : (typeof base.volume === 'number' ? Math.round(base.volume) : 90),
        pitch: override
          ? (override.pitch === rootPitch ? '' : override.pitch)
          : (base.pitch || ''),
        alias: override?.alias || base.alias || '',
        muted: override ? Boolean(override.muted) : Boolean(base.muted),
        visible: override ? override.visible !== false : base.visible !== false,
        icon: LAYER_ICONS.includes(base.icon) ? base.icon : LAYER_ICONS[i % 3]
      };
    });
  } else {
    rawInsts = [{
      name: parsedSong?.layers?.[0]?.name || song.instrument || 'GrandPiano',
      volume: 95,
      pitch: '',
      alias: parsedSong?.layers?.[0]?.alias || song.instrument || 'GrandPiano',
      muted: false,
      visible: true,
      icon: 'border'
    }];
  }

  let columnTempos = [];
  if (Array.isArray(song.columnTempos) && song.columnTempos.length > 0) {
    columnTempos = song.columnTempos.map((tc) => ([0, 1, 2, 3].includes(tc) ? tc : 0));
  } else if (hasColumns) {
    columnTempos = song.columns.map((c) => (Array.isArray(c) && [0, 1, 2, 3].includes(c[0]) ? c[0] : 0));
  }

  const layers = rawInsts.map((inst, i) => {
    const spec = getComposerInstSpec(inst.name);
    const layerPitch = inst.pitch && PITCH_OFFSETS[inst.pitch] !== undefined
      ? normalizePitchName(inst.pitch, '')
      : '';
    return {
      name: spec.id,
      alias: getInstrumentDisplayName(spec.id),
      sourceAlias: String(inst.sourceAlias || inst.alias || '').trim(),
      midiSource: inst.midiSource ? { ...inst.midiSource } : null,
      pitch: layerPitch === rootPitch ? '' : layerPitch,
      volume: Math.max(0, Math.min(200, Math.round(Number(inst.volume ?? 90)))),
      muted: Boolean(inst.muted),
      solo: false,
      visible: inst.visible !== false,
      icon: LAYER_ICONS.includes(inst.icon) ? inst.icon : LAYER_ICONS[i % 3],
      notes: []
    };
  });

  let maxCol = Math.max(grid ? 0 : 15, columnTempos.length - 1);

  if (hasTracks && song.tracks.some((tr) => Array.isArray(tr?.notes) && tr.notes.length > 0)) {
    for (let li = 0; li < song.tracks.length; li++) {
      const tr = song.tracks[li];
      const layer = layers[li];
      if (!layer || !Array.isArray(tr?.notes)) continue;
      const origInst = tr.instrument || song.instruments?.[li] || { name: layer.name };
      const origSpec = getComposerInstSpec(resolveRawInstrumentId(origInst));
      const origPitchSemi = (origInst.pitch && PITCH_OFFSETS[origInst.pitch] !== undefined)
        ? PITCH_OFFSETS[origInst.pitch]
        : rootSemi;
      const effSemi = origSpec.pitched ? origPitchSemi : 0;
      const curSpec = getComposerInstSpec(layer.name);
      const parsedNotes = [];
      for (let ni = 0; ni < tr.notes.length; ni++) {
        const entry = tr.notes[ni];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const col = Math.max(0, Math.round(Number(entry[0]) || 0));
        const midi = Number(entry[1]) || 60;
        const holdCols = entry.length >= 3 ? Math.max(1, Math.round(Number(entry[2]) || 1)) : 1;
        const key = midiToSkyKey(midi, origSpec.baseMidi, effSemi, origSpec.keySemitones);
        if (col + holdCols - 1 > maxCol) maxCol = col + holdCols - 1;
        const note = { col, key: Math.min(curSpec.keyCount - 1, key), holdCols };
        const residual = grid?.residuals?.[li]?.[ni];
        if (Array.isArray(residual)) note.residual = residual.slice(0, 2);
        parsedNotes.push(note);
      }
      layer.notes = normalizeLayerNotes(parsedNotes, curSpec.keyCount, true);
    }
  } else if (hasColumns) {
    const times = computeColumnTimesMs(bpm, columnTempos);
    const holds = new Map();
    for (const n of parsedSong?.notes ?? []) {
      if (!(n.durationMs > 0)) continue;
      const start = findColumnAtTimeMs(times, n.time + 0.5);
      const end = findColumnAtTimeMs(times, n.time + n.durationMs - 0.5);
      holds.set(`${n.layer}:${n.key}:${start}`, end - start + 1);
    }
    for (let c = 0; c < song.columns.length; c++) {
      const colEntry = song.columns[c];
      if (!Array.isArray(colEntry) || !Array.isArray(colEntry[1])) continue;
      for (const item of colEntry[1]) {
        if (!Array.isArray(item) || item.length < 2) continue;
        const key = Number(item[0]);
        const mask = typeof item[1] === 'string' ? item[1] : Number(item[1]).toString(16);
        const lIdxs = decodeV3Mask(mask);
        for (const li of lIdxs) {
          if (layers[li]) {
            layers[li].notes.push({ col: c, key, holdCols: holds.get(`${li}:${key}:${c}`) ?? 1 });
            if (c > maxCol) maxCol = c;
          }
        }
      }
    }
    layers.forEach((l) => {
      const spec = getComposerInstSpec(l.name);
      l.notes = normalizeLayerNotes(l.notes, spec.keyCount, true);
    });
  } else if (parsedSong && Array.isArray(parsedSong.notes) && parsedSong.notes.length > 0) {
    const events = parsedSong.notes.map((n) => ({
      layerIdx: n.layer,
      keyIdx: n.key,
      startMs: n.time,
      endMs: n.time + (n.durationMs > 0 ? n.durationMs : 120)
    }));
    const quantized = quantizeLiveRecordingToHybrid({
      events,
      layers: layers.map((l) => ({
        name: l.name,
        alias: l.alias,
        pitch: l.pitch,
        volume: l.volume,
        icon: l.icon
      })),
      bpm,
      rootPitch,
      reverb,
      name
    });
    return quantized.doc;
  }

  while (columnTempos.length <= maxCol) columnTempos.push(0);
  const rawBp = Array.isArray(song.breakpoints) ? song.breakpoints : [0];
  const breakpoints = [...new Set(rawBp.map((b) => Math.max(0, Math.min(columnTempos.length - 1, Math.round(Number(b) || 0)))))].sort((a, b) => a - b);
  if (breakpoints.length === 0) breakpoints.push(0);

  return {
    name,
    bpm,
    ...(grid ? { gridOrigin: Number.isFinite(grid.origin) ? grid.origin : 100 } : {}),
    pitch: rootPitch,
    reverb,
    columnTempos,
    breakpoints,
    layers
  };
}

/**
 * Compile ComposerDoc to strict Hybrid (v3 + v5) JSON satisfying INV-1..INV-8.
 */
export function compileComposerDocToHybrid(doc, startOffsetMs = 100, { preserveSolo = false } = {}) {
  const recorded = doc.bpm === RECORDED_GRID_BPM && Number.isFinite(doc.gridOrigin);
  const cleanBpm = recorded ? RECORDED_GRID_BPM : normalizeComposerBpm(doc.bpm);
  const residuals = [];
  const rootPitch = normalizePitchName(doc.pitch || 'C', 'C');
  const rootSemi = PITCH_OFFSETS[rootPitch] ?? 0;

  let maxCol = Math.max(0, (doc.columnTempos?.length || 1) - 1);
  const srcLayers = Array.isArray(doc.layers) && doc.layers.length > 0
    ? doc.layers
    : createBlankComposerDoc().layers;

  for (let li = 0; li < srcLayers.length; li++) {
    const notes = srcLayers[li]?.notes || [];
    for (let ni = 0; ni < notes.length; ni++) {
      const c = Math.max(0, Math.round(Number(notes[ni].col) || 0));
      maxCol = Math.max(maxCol, c + Math.max(1, Math.round(notes[ni].holdCols || 1)) - 1);
    }
  }

  const numCols = Math.max(1, maxCol + 1);
  const columnTempos = new Array(numCols);
  for (let c = 0; c < numCols; c++) {
    const tc = doc.columnTempos?.[c];
    columnTempos[c] = [0, 1, 2, 3].includes(tc) ? tc : 0;
  }

  // Preserve v5 track timing directly. Dense v3 maps would cost one Map per millisecond.
  const colTimesMs = recorded ? null : computeColumnTimesMs(cleanBpm, columnTempos, startOffsetMs);
  const colKeyLayers = recorded ? null : Array.from({ length: numCols }, () => new Map());
  const songNoteRows = [];
  const instrumentsOut = [];
  const tracksOut = [];

  for (let li = 0; li < srcLayers.length; li++) {
    const layer = srcLayers[li];
    const spec = getComposerInstSpec(layer.name);
    const layerPitch = layer.pitch && PITCH_OFFSETS[layer.pitch] !== undefined
      ? normalizePitchName(layer.pitch, '')
      : '';
    const pitchField = layerPitch === rootPitch ? '' : layerPitch;
    const effSemi = pitchField ? (PITCH_OFFSETS[pitchField] ?? rootSemi) : rootSemi;

    const instObj = {
      name: spec.exportName,
      volume: Math.max(0, Math.min(200, Math.round(Number(layer.volume ?? 90)))),
      pitch: spec.pitched ? pitchField : '',
      visible: layer.visible !== false,
      icon: LAYER_ICONS.includes(layer.icon) ? layer.icon : LAYER_ICONS[li % 3],
      alias: String(layer.alias || spec.id).trim() || spec.id,
      muted: Boolean(layer.muted),
      reverbOverride: false,
      solo: preserveSolo ? Boolean(layer.solo) : false
    };
    if (spec.variant) {
      instObj.settings = { variant: spec.variant };
    }
    instrumentsOut.push(instObj);

    const normalized = normalizeLayerNotes(layer.notes || [], spec.keyCount, true);
    const trackNotes = [];
    if (recorded) residuals.push({});
    for (let ni = 0; ni < normalized.length; ni++) {
      const n = normalized[ni];
      const midi = skyKeyToExactMidi(n.key, spec, effSemi);
      if (n.holdCols >= 2) {
        trackNotes.push([n.col, midi, n.holdCols]);
      } else {
        trackNotes.push([n.col, midi]);
      }
      if (recorded) {
        if (n.residual) {
          const [offset, duration] = n.residual;
          const unchanged = Math.max(1, Math.round(duration)) === n.holdCols;
          residuals[li][ni] = [offset, unchanged ? duration : (n.holdCols > 1 ? n.holdCols : 0)];
        }
        continue;
      }
      const keyMap = colKeyLayers[n.col];
      if (!keyMap.has(n.key)) keyMap.set(n.key, []);
      keyMap.get(n.key).push(li);
      const duration = n.holdCols > 1 ? colTimesMs[n.col + n.holdCols] - colTimesMs[n.col] : 0;
      songNoteRows.push([Math.round(colTimesMs[n.col]), li, n.key, duration]);
    }

    tracksOut.push({
      instrument: JSON.parse(JSON.stringify(instObj)),
      notes: trackNotes
    });
  }

  const columnsOut = new Array(recorded ? 0 : numCols);
  for (let c = 0; c < columnsOut.length; c++) {
    const keyMap = colKeyLayers[c];
    const sortedKeys = [...keyMap.keys()].sort((a, b) => a - b);
    const entries = sortedKeys.map((k) => [k, encodeV3Layers(keyMap.get(k))]);
    columnsOut[c] = [columnTempos[c], entries];
  }

  songNoteRows.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]));
  const songNotesOut = songNoteRows.map(([tMs, li, k, duration]) => ({
    ...(duration ? { duration } : {}),
    key: `${li + 1}Key${k}`,
    time: tMs
  }));

  const rawBp = Array.isArray(doc.breakpoints) ? doc.breakpoints : [0];
  const breakpoints = [...new Set(
    rawBp.map((b) => Math.max(0, Math.min(numCols - 1, Math.round(Number(b) || 0))))
  )].sort((a, b) => a - b);
  if (breakpoints.length === 0) breakpoints.push(0);

  return [{
    name: String(doc.name || 'Bản nhạc').trim() || 'Bản nhạc',
    type: 'composed',
    bpm: cleanBpm,
    pitch: rootPitch,
    version: 5,
    folderId: null,
    data: {
      isComposed: true, isComposedVersion: true, appName: 'Sky',
      ...(recorded ? { recordedGrid: { origin: doc.gridOrigin, residuals } } : {})
    },
    reverb: Boolean(doc.reverb),
    breakpoints,
    instruments: instrumentsOut,
    columnTempos,
    tracks: tracksOut,
    id: `sky-${Date.now().toString(16)}`,
    pitchLevel: rootSemi,
    isComposed: true,
    bitsPerPage: 16,
    isEncrypted: false,
    ...(recorded ? {} : { songNotes: songNotesOut, columns: columnsOut })
  }];
}

function bisectLeft(arr, target, lo = 0, hi = arr.length) {
  let l = lo;
  let h = hi;
  while (l < h) {
    const m = (l + h) >>> 1;
    if (arr[m] < target) l = m + 1;
    else h = m;
  }
  return l;
}

/**
 * Adaptive 1/2/4/8 column grid quantizer.
 * Converts live Free Play recorded note events into a strict Hybrid v3+v5 Skysheet.
 */
export function quantizeLiveRecordingToHybrid({
  events = [],
  layers = [{ name: 'GrandPiano', alias: 'GrandPiano', pitch: '', volume: 95, icon: 'border' }],
  bpm = 120,
  rootPitch = 'C',
  reverb = true,
  name = 'Bản thu tự do',
  tolMs = 18,
  minSubstepMs = 45
} = {}) {
  const safeBpm = normalizeComposerBpm(bpm);
  const beatMs = 60000 / safeBpm;
  const safePitch = normalizePitchName(rootPitch, 'C');

  const cleanEvents = events
    .filter((e) => e && Number.isFinite(e.startMs) && Number.isInteger(e.keyIdx) && e.keyIdx >= 0)
    .map((e) => ({
      layerIdx: Math.max(0, Math.min(layers.length - 1, Math.round(e.layerIdx || 0))),
      keyIdx: e.keyIdx,
      startMs: Number(e.startMs),
      endMs: Number.isFinite(e.endMs) ? Math.max(Number(e.startMs) + 40, Number(e.endMs)) : (Number(e.startMs) + 90)
    }));

  if (cleanEvents.length === 0) {
    const doc = createBlankComposerDoc({
      name,
      bpm: safeBpm,
      pitch: safePitch,
      reverb,
      instrument: layers[0]?.name || 'GrandPiano',
      columns: 16
    });
    return {
      hybridJson: compileComposerDocToHybrid(doc),
      doc,
      stats: { noteCount: 0, heldCount: 0, columnCount: doc.columnTempos.length, bpm: safeBpm, medianErrorMs: 0 }
    };
  }

  let minStart = Infinity;
  for (let i = 0; i < cleanEvents.length; i++) {
    if (cleanEvents[i].startMs < minStart) minStart = cleanEvents[i].startMs;
  }

  let maxEnd = 0;
  let maxStart = 0;
  for (let i = 0; i < cleanEvents.length; i++) {
    const s = cleanEvents[i].startMs - minStart;
    const e = cleanEvents[i].endMs - minStart;
    if (s > maxStart) maxStart = s;
    if (e > maxEnd) maxEnd = e;
  }

  const totalBeats = Math.max(2, Math.ceil((Math.max(maxStart, maxEnd * 0.95) + beatMs * 0.5) / beatMs) + 1);
  const onsetsByBeat = Array.from({ length: totalBeats }, () => []);
  for (let i = 0; i < cleanEvents.length; i++) {
    const t = Math.max(0, cleanEvents[i].startMs - minStart);
    const bIdx = Math.min(totalBeats - 1, Math.floor(t / beatMs));
    onsetsByBeat[bIdx].push(t - bIdx * beatMs);
  }

  const columnTempos = [];
  const colTimesMs = [];
  let cursorMs = 0;

  for (let b = 0; b < totalBeats; b++) {
    const localOnsets = onsetsByBeat[b];
    let chosenTc = 0;
    if (localOnsets.length > 0) {
      let bestTc = 0;
      let bestMaxErr = Infinity;
      let hitTol = false;
      for (let tc = 0; tc < TEMPO_DIVISORS.length; tc++) {
        const div = TEMPO_DIVISORS[tc];
        const step = beatMs / div;
        if (tc > 0 && step < minSubstepMs) break;
        let maxErr = 0;
        for (let k = 0; k < localOnsets.length; k++) {
          const rel = localOnsets[k];
          const nearest = Math.round(rel / step) * step;
          const err = Math.abs(rel - nearest);
          if (err > maxErr) maxErr = err;
        }
        if (maxErr < bestMaxErr) {
          bestMaxErr = maxErr;
          bestTc = tc;
        }
        if (maxErr <= tolMs) {
          chosenTc = tc;
          hitTol = true;
          break;
        }
      }
      if (!hitTol) chosenTc = bestTc;
    }

    const div = TEMPO_DIVISORS[chosenTc];
    const step = beatMs / div;
    for (let s = 0; s < div; s++) {
      colTimesMs.push(cursorMs);
      columnTempos.push(chosenTc);
      cursorMs += step;
    }
  }
  colTimesMs.push(cursorMs);
  const numCols = columnTempos.length;

  const docLayers = layers.map((l, i) => {
    const spec = getComposerInstSpec(l.name);
    return {
      name: spec.id,
      alias: String(l.alias || spec.id).trim() || spec.id,
      pitch: l.pitch || '',
      volume: Math.max(0, Math.min(200, Math.round(Number(l.volume ?? recommendInstrumentVolume(spec.id))))),
      muted: false,
      solo: false,
      visible: true,
      icon: LAYER_ICONS.includes(l.icon) ? l.icon : LAYER_ICONS[i % 3],
      notes: []
    };
  });

  const errors = [];
  for (let i = 0; i < cleanEvents.length; i++) {
    const ev = cleanEvents[i];
    const tStart = Math.max(0, ev.startMs - minStart);
    const tEnd = Math.max(tStart + 40, ev.endMs - minStart);
    const pos = bisectLeft(colTimesMs, tStart, 0, numCols);
    let col;
    if (pos <= 0) col = 0;
    else if (pos >= numCols) col = numCols - 1;
    else col = Math.abs(tStart - colTimesMs[pos - 1]) <= Math.abs(colTimesMs[pos] - tStart) ? pos - 1 : pos;

    errors.push(Math.abs(tStart - colTimesMs[col]));

    const spec = getComposerInstSpec(docLayers[ev.layerIdx].name);
    let holdCols = 1;
    if (spec.sustain) {
      const durMs = tEnd - tStart;
      const stepMs = colTimesMs[col + 1] - colTimesMs[col];
      if (durMs >= Math.max(160, stepMs * 1.45)) {
        const endPos = bisectLeft(colTimesMs, tEnd, col + 1, numCols + 1);
        let endCol;
        if (
          endPos > col + 1 &&
          Math.abs(tEnd - colTimesMs[endPos - 1]) < Math.abs(colTimesMs[Math.min(endPos, numCols)] - tEnd)
        ) {
          endCol = endPos - 1;
        } else {
          endCol = Math.min(numCols, endPos);
        }
        holdCols = Math.max(1, endCol - col);
      }
    }

    docLayers[ev.layerIdx].notes.push({ col, key: ev.keyIdx, holdCols });
  }

  let noteCount = 0;
  let heldCount = 0;
  let lastUsedCol = 0;
  for (let li = 0; li < docLayers.length; li++) {
    const spec = getComposerInstSpec(docLayers[li].name);
    docLayers[li].notes = normalizeLayerNotes(docLayers[li].notes, spec.keyCount, spec.sustain);
    for (const n of docLayers[li].notes) {
      noteCount++;
      if (n.holdCols >= 2) heldCount++;
      const endC = n.col + n.holdCols - 1;
      if (endC > lastUsedCol) lastUsedCol = endC;
    }
  }

  // Trim excessive empty trailing columns while leaving a clean 2-column tail
  const trimmedCols = Math.max(4, Math.min(columnTempos.length, lastUsedCol + 3));
  const finalTempos = columnTempos.slice(0, trimmedCols);

  const doc = {
    name: String(name || 'Bản thu tự do').trim() || 'Bản thu tự do',
    bpm: safeBpm,
    pitch: safePitch,
    reverb: Boolean(reverb),
    columnTempos: finalTempos,
    breakpoints: [0],
    layers: docLayers
  };

  errors.sort((a, b) => a - b);
  const medianErrorMs = errors.length > 0 ? Math.round(errors[errors.length >> 1] * 10) / 10 : 0;

  return {
    hybridJson: compileComposerDocToHybrid(doc),
    doc,
    stats: { noteCount, heldCount, columnCount: finalTempos.length, bpm: safeBpm, medianErrorMs }
  };
}

// Only snapshots share storage. The active editor always receives a private
// copy because drag/hold gestures can mutate individual notes in place.
function copyValues(values, previous) {
  return previous?.length === values.length && values.every((v, i) => previous[i] === v)
    ? previous : [...values];
}

function copyNotes(notes, previous = []) {
  let cursor = 0;
  let same = notes.length === previous.length;
  const next = notes.map(({ col, key, holdCols, residual }, index) => {
    // Both lists are sorted by (column, key). An insertion should not
    // invalidate every note after the insertion point.
    while (cursor < previous.length && (previous[cursor].col < col ||
           (previous[cursor].col === col && previous[cursor].key < key))) cursor++;
    const old = previous[cursor];
    if (cursor !== index) same = false;
    if (old && old.col === col && old.key === key && old.holdCols === holdCols && old.residual === residual) return old;
    same = false;
    return residual ? { col, key, holdCols, residual } : { col, key, holdCols };
  });
  return same ? previous : next;
}

function cloneDoc(doc, previous) {
  return {
    name: doc.name,
    bpm: doc.bpm,
    ...(Number.isFinite(doc.gridOrigin) ? { gridOrigin: doc.gridOrigin } : {}),
    pitch: doc.pitch,
    reverb: doc.reverb,
    columnTempos: copyValues(doc.columnTempos, previous?.columnTempos),
    breakpoints: copyValues(doc.breakpoints, previous?.breakpoints),
    layers: doc.layers.map((l, i) => ({
      ...l,
      midiSource: l.midiSource ? { ...l.midiSource } : null,
      notes: copyNotes(l.notes, previous?.layers[i]?.notes)
    }))
  };
}

/**
 * Stateful Composer Document manager with Undo / Redo history (up to 60 steps).
 */
export class ComposerHistory {
  constructor(initialDoc = null) {
    this.doc = initialDoc ? cloneDoc(initialDoc) : createBlankComposerDoc();
    this.undoStack = [];
    this.redoStack = [];
  }

  reset(doc) {
    this.doc = cloneDoc(doc);
    this.undoStack = [];
    this.redoStack = [];
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  pushSnapshot() {
    this.undoStack.push(cloneDoc(this.doc, this.undoStack.at(-1)));
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(cloneDoc(this.doc, this.redoStack.at(-1)));
    this.doc = cloneDoc(this.undoStack.pop());
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(cloneDoc(this.doc, this.undoStack.at(-1)));
    this.doc = cloneDoc(this.redoStack.pop());
    return true;
  }

  getNote(layerIdx, col, key) {
    const layer = this.doc.layers[layerIdx];
    if (!layer) return null;
    return layer.notes.find((n) => n.col === col && n.key === key) || null;
  }

  findNoteSpanning(layerIdx, col, key) {
    const layer = this.doc.layers[layerIdx];
    if (!layer) return null;
    return layer.notes.find((n) => n.key === key && col >= n.col && col < n.col + n.holdCols) || null;
  }

  toggleNote(layerIdx, col, key, holdCols = 1, { recordHistory = true } = {}) {
    const layer = this.doc.layers[layerIdx];
    if (!layer || col < 0 || col >= this.doc.columnTempos.length) return { added: false };
    const spec = getComposerInstSpec(layer.name);
    if (key < 0 || key >= spec.keyCount) return { added: false };

    if (recordHistory) this.pushSnapshot();
    const idx = layer.notes.findIndex((n) => n.col === col && n.key === key);
    if (idx >= 0) {
      layer.notes.splice(idx, 1);
      return { added: false };
    }
    layer.notes.push({ col, key, holdCols: Math.max(1, Math.round(holdCols)) });
    layer.notes = normalizeLayerNotes(layer.notes, spec.keyCount, true);
    return { added: true };
  }

  setNoteHold(layerIdx, col, key, holdCols, { recordHistory = true } = {}) {
    const layer = this.doc.layers[layerIdx];
    if (!layer || col < 0 || col >= this.doc.columnTempos.length) return false;
    const spec = getComposerInstSpec(layer.name);
    if (key < 0 || key >= spec.keyCount) return false;

    const maxAllowed = Math.max(1, this.doc.columnTempos.length - col);
    const nextHold = Math.max(1, Math.min(maxAllowed, Math.round(holdCols)));
    const existing = layer.notes.find((n) => n.col === col && n.key === key);
    if (existing && existing.holdCols === nextHold) return false;

    if (recordHistory) this.pushSnapshot();
    if (existing) {
      existing.holdCols = nextHold;
    } else {
      layer.notes.push({ col, key, holdCols: nextHold });
    }
    layer.notes = normalizeLayerNotes(layer.notes, spec.keyCount, true);
    return true;
  }

  eraseNote(layerIdx, col, key, { recordHistory = true } = {}) {
    const layer = this.doc.layers[layerIdx];
    if (!layer) return false;
    const idx = layer.notes.findIndex((n) => n.key === key && col >= n.col && col < n.col + n.holdCols);
    if (idx < 0) return false;
    if (recordHistory) this.pushSnapshot();
    layer.notes.splice(idx, 1);
    return true;
  }

  insertColumns(atCol, count = 1, tempoCode = 0) {
    const safeAt = Math.max(0, Math.min(this.doc.columnTempos.length, Math.round(atCol)));
    const safeCount = Math.max(1, Math.min(128, Math.round(count)));
    const tc = [0, 1, 2, 3].includes(tempoCode) ? tempoCode : 0;
    this.pushSnapshot();
    this.doc.columnTempos.splice(safeAt, 0, ...new Array(safeCount).fill(tc));
    for (const layer of this.doc.layers) {
      for (const n of layer.notes) {
        if (n.col >= safeAt) n.col += safeCount;
      }
    }
    this.doc.breakpoints = this.doc.breakpoints.map((b) => (b >= safeAt && b > 0 ? b + safeCount : b));
  }

  appendColumns(count = 16, tempoCode = 0) {
    this.insertColumns(this.doc.columnTempos.length, count, tempoCode);
  }

  deleteColumns(colStart, colEnd) {
    const n = this.doc.columnTempos.length;
    if (n <= 1) return false;
    const a = Math.max(0, Math.min(n - 1, Math.min(colStart, colEnd)));
    const b = Math.max(0, Math.min(n - 1, Math.max(colStart, colEnd)));
    let delCount = b - a + 1;
    if (delCount >= n) delCount = n - 1;
    const endExcl = a + delCount;

    this.pushSnapshot();
    this.doc.columnTempos.splice(a, delCount);
    for (const layer of this.doc.layers) {
      const kept = [];
      for (const note of layer.notes) {
        if (note.col >= a && note.col < endExcl) continue;
        if (note.col >= endExcl) {
          kept.push({ ...note, col: note.col - delCount });
        } else {
          const maxHold = Math.max(1, a - note.col);
          kept.push({
            ...note,
            holdCols: note.col + note.holdCols > a ? Math.min(note.holdCols, maxHold) : note.holdCols
          });
        }
      }
      layer.notes = kept;
    }
    const maxC = this.doc.columnTempos.length - 1;
    const nextBp = new Set([0]);
    for (const bp of this.doc.breakpoints) {
      if (bp < a) nextBp.add(bp);
      else if (bp >= endExcl) nextBp.add(Math.min(maxC, bp - delCount));
    }
    this.doc.breakpoints = [...nextBp].sort((x, y) => x - y);
    return true;
  }

  setColumnTempo(colStart, colEnd, tempoCode) {
    if (![0, 1, 2, 3].includes(tempoCode)) return false;
    const n = this.doc.columnTempos.length;
    const a = Math.max(0, Math.min(n - 1, Math.min(colStart, colEnd)));
    const b = Math.max(0, Math.min(n - 1, Math.max(colStart, colEnd)));
    this.pushSnapshot();
    for (let c = a; c <= b; c++) this.doc.columnTempos[c] = tempoCode;
    return true;
  }

  toggleBreakpoint(col) {
    const safe = Math.max(0, Math.min(this.doc.columnTempos.length - 1, Math.round(col)));
    this.pushSnapshot();
    const idx = this.doc.breakpoints.indexOf(safe);
    if (idx >= 0) {
      if (this.doc.breakpoints.length > 1) this.doc.breakpoints.splice(idx, 1);
    } else {
      this.doc.breakpoints.push(safe);
      this.doc.breakpoints.sort((a, b) => a - b);
    }
  }

  copyRange(layerIdx, colStart, colEnd) {
    const layer = this.doc.layers[layerIdx];
    if (!layer) return null;
    const a = Math.min(colStart, colEnd);
    const b = Math.max(colStart, colEnd);
    const width = b - a + 1;
    const notes = layer.notes
      .filter((n) => n.col >= a && n.col <= b)
      .map((n) => ({ relCol: n.col - a, key: n.key, holdCols: n.holdCols }));
    const tempos = this.doc.columnTempos.slice(a, b + 1);
    return { width, notes, tempos };
  }

  pasteAt(layerIdx, targetCol, clipboard) {
    const layer = this.doc.layers[layerIdx];
    if (!layer || !clipboard || !Array.isArray(clipboard.notes)) return false;
    const spec = getComposerInstSpec(layer.name);
    const base = Math.max(0, Math.round(targetCol));
    this.pushSnapshot();
    const neededCols = base + Math.max(1, clipboard.width || 1);
    while (this.doc.columnTempos.length < neededCols) this.doc.columnTempos.push(0);
    if (Array.isArray(clipboard.tempos)) {
      for (let i = 0; i < clipboard.tempos.length; i++) {
        if ([0, 1, 2, 3].includes(clipboard.tempos[i])) {
          this.doc.columnTempos[base + i] = clipboard.tempos[i];
        }
      }
    }
    for (const item of clipboard.notes) {
      if (item.key < spec.keyCount) {
        layer.notes.push({
          col: base + item.relCol,
          key: item.key,
          holdCols: Math.max(1, item.holdCols || 1)
        });
      }
    }
    layer.notes = normalizeLayerNotes(layer.notes, spec.keyCount, true);
    return true;
  }

  clearRange(layerIdx, colStart, colEnd) {
    const layer = this.doc.layers[layerIdx];
    if (!layer) return false;
    const a = Math.min(colStart, colEnd);
    const b = Math.max(colStart, colEnd);
    const before = layer.notes.length;
    const filtered = layer.notes.filter((n) => n.col < a || n.col > b);
    if (filtered.length === before) return false;
    this.pushSnapshot();
    layer.notes = filtered;
    return true;
  }

  /**
   * Duplicate columns [colStart..colEnd] across all layers and insert immediately after colEnd (Sky Nightly style).
   */
  duplicateRange(colStart, colEnd) {
    const n = this.doc.columnTempos.length;
    if (n <= 0) return null;
    const a = Math.max(0, Math.min(n - 1, Math.min(colStart, colEnd)));
    const b = Math.max(0, Math.min(n - 1, Math.max(colStart, colEnd)));
    const width = b - a + 1;
    const insertAt = b + 1;

    this.pushSnapshot();
    const clonedTempos = this.doc.columnTempos.slice(a, b + 1);
    this.doc.columnTempos.splice(insertAt, 0, ...clonedTempos);

    for (const layer of this.doc.layers) {
      const spec = getComposerInstSpec(layer.name);
      const nextNotes = [];
      for (const note of layer.notes) {
        if (note.col >= insertAt) {
          nextNotes.push({ col: note.col + width, key: note.key, holdCols: note.holdCols });
        } else {
          nextNotes.push({ ...note });
          if (note.col >= a && note.col <= b) {
            const clampedHold = Math.min(note.holdCols, b - note.col + 1);
            nextNotes.push({ col: note.col + width, key: note.key, holdCols: Math.max(1, clampedHold) });
          }
        }
      }
      layer.notes = normalizeLayerNotes(nextNotes, spec.keyCount, true);
    }

    this.doc.breakpoints = this.doc.breakpoints.map((bp) => (bp >= insertAt && bp > 0 ? bp + width : bp));
    return { startCol: insertAt, endCol: insertAt + width - 1, width };
  }

  /**
   * Shift keys of all notes in [colStart..colEnd] on layerIdx by deltaKey (e.g. +1/-1 or +7/-7).
   */
  transposeRangeKeys(layerIdx, colStart, colEnd, deltaKey) {
    const layer = this.doc.layers[layerIdx];
    const delta = Math.round(Number(deltaKey) || 0);
    if (!layer || delta === 0) return false;
    const spec = getComposerInstSpec(layer.name);
    const a = Math.min(colStart, colEnd);
    const b = Math.max(colStart, colEnd);
    const inRange = layer.notes.some((n) => n.col >= a && n.col <= b);
    if (!inRange) return false;

    this.pushSnapshot();
    const shifted = layer.notes.map((n) => {
      if (n.col < a || n.col > b) return { ...n };
      const nextKey = Math.max(0, Math.min(spec.keyCount - 1, n.key + delta));
      return { col: n.col, key: nextKey, holdCols: n.holdCols };
    });
    layer.notes = normalizeLayerNotes(shifted, spec.keyCount, true);
    return true;
  }

  addLayer(instName = 'GrandPiano') {
    const spec = getComposerInstSpec(instName);
    this.pushSnapshot();
    const idx = this.doc.layers.length;
    this.doc.layers.push({
      name: spec.id,
      alias: getInstrumentDisplayName(spec.id),
      sourceAlias: '',
      midiSource: null,
      pitch: '',
      volume: recommendInstrumentVolume(spec.id),
      muted: false,
      solo: false,
      visible: true,
      icon: LAYER_ICONS[idx % 3],
      notes: []
    });
    return idx;
  }

  removeLayer(layerIdx) {
    if (this.doc.layers.length <= 1) return false;
    if (layerIdx < 0 || layerIdx >= this.doc.layers.length) return false;
    this.pushSnapshot();
    this.doc.layers.splice(layerIdx, 1);
    return true;
  }

  updateLayer(layerIdx, patch) {
    const layer = this.doc.layers[layerIdx];
    if (!layer || !patch) return false;
    this.pushSnapshot();
    if (patch.name !== undefined) {
      const spec = getComposerInstSpec(patch.name);
      layer.name = spec.id;
      layer.alias = getInstrumentDisplayName(spec.id);
      layer.notes = normalizeLayerNotes(layer.notes, spec.keyCount, true);
    }
    if (patch.pitch !== undefined) {
      layer.pitch = patch.pitch ? normalizePitchName(patch.pitch, '') : '';
      if (layer.pitch === this.doc.pitch) layer.pitch = '';
    }
    if (patch.volume !== undefined) {
      layer.volume = Math.max(0, Math.min(200, Math.round(Number(patch.volume) || 0)));
    }
    if (patch.alias !== undefined) layer.alias = String(patch.alias).trim() || layer.name;
    if (patch.muted !== undefined) {
      layer.muted = Boolean(patch.muted);
      if (layer.muted) layer.solo = false;
    }
    if (patch.solo !== undefined) {
      layer.solo = Boolean(patch.solo);
      if (layer.solo) layer.muted = false;
    }
    if (patch.visible !== undefined) layer.visible = Boolean(patch.visible);
    return true;
  }

  setMeta(patch) {
    this.pushSnapshot();
    if (patch.name !== undefined) this.doc.name = String(patch.name).trim() || 'Bản nhạc';
    if (patch.bpm !== undefined && !Number.isFinite(this.doc.gridOrigin)) {
      this.doc.bpm = normalizeComposerBpm(patch.bpm, this.doc.bpm);
    }
    if (patch.pitch !== undefined) {
      this.doc.pitch = normalizePitchName(patch.pitch, this.doc.pitch);
    }
    if (patch.reverb !== undefined) this.doc.reverb = Boolean(patch.reverb);
  }

  totalNoteCount() {
    let total = 0;
    for (const l of this.doc.layers) total += l.notes.length;
    return total;
  }
}
