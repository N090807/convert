/**
 * Skysheet JSON Parser:
 * Supports hybrid v5 (songNotes + tracks[] sustain durations), tracks[] fallback, and columns bitmask.
 * Preserves 100% of Sky Music Nightly (Specy/genshin-music) conventions.
 */

import { PITCH_OFFSETS, KEY_SEMITONES, TEMPO_DIVISORS, MIN_HELD_DURATION_MS } from '../config/skyConstants.js';
import {
  INSTRUMENT_BASE_MIDI,
  computeAutoStagePan,
  getInstrumentDisplayName,
  isInstrumentSustainable,
  resolveBuiltinInstrument
} from '../config/instruments.js';
import { getLayerColorEntry } from '../config/palette.js';

export function buildColumnTimeline(song, bpm, startOffsetMs) {
  const baseBeatMs = 60000 / bpm;
  const colTempos = Array.isArray(song.columnTempos) ? song.columnTempos : null;
  const cols = Array.isArray(song.columns) ? song.columns : null;
  let maxCol = Math.max(cols ? cols.length : 0, colTempos ? colTempos.length : 0);

  // Extend maxCol to cover the furthest note + duration in tracks[]
  if (Array.isArray(song.tracks)) {
    for (let t = 0; t < song.tracks.length; t++) {
      const trNotes = song.tracks[t] && Array.isArray(song.tracks[t].notes) ? song.tracks[t].notes : null;
      if (!trNotes) continue;
      for (let i = 0; i < trNotes.length; i++) {
        const entry = trNotes[i];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const c = Number(entry[0]) || 0;
        const d = entry.length >= 3 ? Math.max(1, Number(entry[2]) || 1) : 1;
        if (c + d + 2 > maxCol) maxCol = c + d + 2;
      }
    }
  }

  const colTimes = new Float64Array(maxCol + 1);
  let cursorMs = startOffsetMs;
  for (let c = 0; c <= maxCol; c++) {
    colTimes[c] = cursorMs;
    let tempoId = 0;
    if (cols && c < cols.length && Array.isArray(cols[c]) && typeof cols[c][0] === 'number') {
      tempoId = cols[c][0];
    } else if (colTempos && c < colTempos.length && typeof colTempos[c] === 'number') {
      tempoId = colTempos[c];
    }
    const divisor = TEMPO_DIVISORS[tempoId] || 1;
    cursorMs += baseBeatMs / divisor;
  }
  return { colTimes, baseBeatMs };
}

export function midiToSkyKey(midi, baseMidi, semitoneOffset, keySemitones = KEY_SEMITONES) {
  const scale = Array.isArray(keySemitones) && keySemitones.length > 0 ? keySemitones : KEY_SEMITONES;
  const target = Math.round(midi - baseMidi - semitoneOffset);
  let bestKey = 0;
  let bestDist = Infinity;
  for (let k = 0; k < scale.length; k++) {
    const dist = Math.abs(scale[k] - target);
    if (dist < bestDist) {
      bestDist = dist;
      bestKey = k;
    }
  }
  return bestKey;
}

function resolveInstrumentWithSettings(inst) {
  const rawName = (inst && inst.name) ? String(inst.name) : 'GrandPiano';
  const variant = inst && inst.settings && typeof inst.settings.variant === 'string'
    ? inst.settings.variant.trim().toLowerCase()
    : '';
  if (rawName.trim().toLowerCase() === 'aurora') {
    if (variant === 'eh') return 'Aurora_Eh';
    if (variant === 'oo') return 'Aurora_Oo';
    if (variant === 'dyn' || variant === 'dynamic') return 'Aurora_Dyn';
  }
  return rawName;
}

export function parseSkysheet(raw) {
  const song = Array.isArray(raw) ? raw[0] : raw;
  if (!song || typeof song !== 'object') {
    throw new Error('Cấu trúc tệp JSON không hợp lệ.');
  }

  const rootPitch = (typeof song.pitch === 'string' && PITCH_OFFSETS[song.pitch] !== undefined)
    ? song.pitch
    : Object.keys(PITCH_OFFSETS).find(key => PITCH_OFFSETS[key] === song.pitchLevel) ?? 'C';
  const bpm = Number(song.bpm) > 0 ? Number(song.bpm) : 220;
  const reverb = Boolean(song.reverb);
  const name = song.name || 'Untitled Skysheet';

  // Build layers from instruments[], tracks[].instrument, or fallback single instrument
  let rawInstruments = [];
  if (Array.isArray(song.instruments) && song.instruments.length > 0) {
    rawInstruments = song.instruments;
  } else if (Array.isArray(song.tracks) && song.tracks.length > 0) {
    rawInstruments = song.tracks.map((t) => (t && t.instrument) ? t.instrument : { name: 'GrandPiano', volume: 100 });
  } else {
    rawInstruments = [{
      name: song.instrument || 'GrandPiano',
      volume: 100,
      pitch: rootPitch,
      visible: true,
      icon: 'border',
      alias: song.instrument || 'Main Layer',
      muted: false
    }];
  }

  const layers = rawInstruments.map((inst, idx) => {
    const effectivePitch = (inst.pitch && PITCH_OFFSETS[inst.pitch] !== undefined)
      ? inst.pitch
      : rootPitch;
    const semitone = PITCH_OFFSETS[effectivePitch] ?? 0;
    const icon = ['border', 'line', 'circle'].includes(inst.icon) ? inst.icon : 'border';
    const instName = resolveInstrumentWithSettings(inst);
    const displayName = getInstrumentDisplayName(instName);
    const sourceAlias = (inst.alias && inst.alias.trim()) ? inst.alias.trim() : '';
    const midiSource = (inst.midiSource && typeof inst.midiSource === 'object') ? { ...inst.midiSource } : null;
    const canSustain = isInstrumentSustainable(instName);
    const colorEntry = getLayerColorEntry(idx);
    const vol = typeof inst.volume === 'number' ? inst.volume : 100;
    const builtin = resolveBuiltinInstrument(instName);

    return {
      index: idx,
      name: instName,
      defaultName: instName,
      displayName,
      alias: displayName,
      defaultAlias: displayName,
      sourceAlias,
      midiSource,
      declaredPitch: inst.pitch ?? '',
      pitch: effectivePitch,
      defaultPitch: effectivePitch,
      semitone,
      defaultSemitone: semitone,
      pitched: builtin ? Boolean(builtin.pitched) : true,
      volume: vol,
      defaultVolume: vol,
      pan: typeof inst.pan === 'number' ? Math.max(-100, Math.min(100, inst.pan)) : null,
      defaultPan: 0,
      maxKeyUsed: 0,
      noteCount: 0,
      heldCount: 0,
      firstNoteMs: null,
      lastNoteMs: null,
      boardShape: builtin ? builtin.shape : '3x5',
      icon,
      visible: inst.visible !== false,
      muted: Boolean(inst.muted),
      solo: false,
      sustainEnabled: canSustain,
      defaultSustainEnabled: canSustain,
      color: colorEntry.css,
      rgb: colorEntry.rgb
    };
  });

  const ensureLayer = (layerIdx) => {
    while (layers.length <= layerIdx) {
      const idx = layers.length;
      const defaultInst = 'GrandPiano';
      const colorEntry = getLayerColorEntry(idx);
      const canSustain = isInstrumentSustainable(defaultInst);
      const defaultDisp = getInstrumentDisplayName(defaultInst);
      layers.push({
        index: idx,
        name: defaultInst,
        defaultName: defaultInst,
        displayName: defaultDisp,
        alias: defaultDisp,
        defaultAlias: defaultDisp,
        sourceAlias: '',
        midiSource: null,
        pitch: rootPitch,
        defaultPitch: rootPitch,
        semitone: PITCH_OFFSETS[rootPitch] ?? 0,
        defaultSemitone: PITCH_OFFSETS[rootPitch] ?? 0,
        pitched: true,
        volume: 100,
        defaultVolume: 100,
        pan: null,
        defaultPan: 0,
        maxKeyUsed: 0,
        noteCount: 0,
        heldCount: 0,
        firstNoteMs: null,
        lastNoteMs: null,
        boardShape: '3x5',
        icon: ['border', 'line', 'circle'][idx % 3],
        visible: true,
        muted: false,
        solo: false,
        sustainEnabled: canSustain,
        defaultSustainEnabled: canSustain,
        color: colorEntry.css,
        rgb: colorEntry.rgb
      });
    }
  };

  const notes = [];
  let parseSource = 'songNotes';
  const baseBeatMs = 60000 / bpm;
  let minNoteTime = Infinity;

  // PRIORITY 1: songNotes (exact millisecond timing + optional direct duration fields)
  // Guard against Sky Music Nightly v5 exports where legacy songNotes collapses layers >= 2 into 1Key/2Key.
  const snCandidates = [];
  const snCountByLayer = [];
  if (Array.isArray(song.songNotes) && song.songNotes.length > 0) {
    for (let i = 0; i < song.songNotes.length; i++) {
      const sn = song.songNotes[i];
      if (!sn || typeof sn.key !== 'string') continue;
      const match = /^(\d*)Key(\d+)$/i.exec(sn.key.trim());
      if (!match) continue;
      const layerIdx = match[1] ? Math.max(0, parseInt(match[1], 10) - 1) : 0;
      const keyIdx = parseInt(match[2], 10);
      const time = Number(sn.time);
      if (keyIdx < 0 || keyIdx > 14 || !Number.isFinite(time)) continue;

      if (time < minNoteTime) minNoteTime = time;
      snCountByLayer[layerIdx] = (snCountByLayer[layerIdx] || 0) + 1;

      const directDurRaw = sn.duration ?? sn.dur ?? sn.hold ?? sn.length;
      const directDur = Number(directDurRaw);
      const hasDirectDur = Number.isFinite(directDur) && directDur > 0;

      snCandidates.push({
        time,
        layer: layerIdx,
        key: keyIdx,
        durationMs: hasDirectDur ? directDur : 0,
        durationCols: hasDirectDur ? Math.max(1, Math.round(directDur / baseBeatMs)) : 1,
        isHeld: hasDirectDur && directDur >= MIN_HELD_DURATION_MS
      });
    }
  }

  const hasMultiTrackCollapse = Array.isArray(song.tracks) && song.tracks.some(
    (tr, idx) => idx >= 2 && tr && Array.isArray(tr.notes) && tr.notes.length > 0 && (snCountByLayer[idx] || 0) === 0
  );

  if (!hasMultiTrackCollapse && snCandidates.length > 0) {
    for (let i = 0; i < snCandidates.length; i++) {
      ensureLayer(snCandidates[i].layer);
      notes.push(snCandidates[i]);
    }
  }

  // Compute aligned column timeline using earliest note time (fixes unsorted songNotes bug)
  const grid = bpm === 60000 && song.data?.recordedGrid;
  const startOffsetMs = Number.isFinite(minNoteTime) ? minNoteTime
    : Number.isFinite(grid?.origin) ? grid.origin : 100;
  const { colTimes } = buildColumnTimeline(song, bpm, startOffsetMs);

  // Attach exact durations from hybrid v5 tracks[tIdx].notes ([col, midi] or [col, midi, durCols])
  if (notes.length > 0 && Array.isArray(song.tracks) && song.tracks.length > 0) {
    const notesByLayer = Array.from({ length: Math.max(layers.length, song.tracks.length) }, () => []);
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (!notesByLayer[n.layer]) notesByLayer[n.layer] = [];
      notesByLayer[n.layer].push(n);
    }

    for (let tIdx = 0; tIdx < song.tracks.length; tIdx++) {
      const track = song.tracks[tIdx];
      if (!track || !Array.isArray(track.notes) || track.notes.length === 0) continue;
      const layerNotes = notesByLayer[tIdx];
      if (!layerNotes || layerNotes.length === 0) continue;
      const layer = layers[tIdx];
      const builtin = layer ? resolveBuiltinInstrument(layer.name) : null;
      const baseMidi = builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[(layer?.name || '').toLowerCase()] ?? 60);
      const effSemitone = (builtin && !builtin.pitched) ? 0 : (layer ? layer.semitone : 0);
      const isSpecialShortScale = Boolean(
        builtin && builtin.keyCount < 15
      );

      const trackChords = new Map();
      for (let i = 0; i < track.notes.length; i++) {
        const entry = track.notes[i];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const col = Math.max(0, Math.round(Number(entry[0]) || 0));
        const midi = Number(entry[1]) || 0;
        const durCols = entry.length >= 3 ? Math.max(1, Number(entry[2]) || 1) : 1;
        const startT = col < colTimes.length ? colTimes[col] : (startOffsetMs + col * baseBeatMs);
        const endCol = col + durCols;
        const endT = endCol < colTimes.length ? colTimes[endCol] : (startT + durCols * baseBeatMs);
        const durMs = Math.max(baseBeatMs * 0.5, endT - startT);

        if (!trackChords.has(col)) trackChords.set(col, { time: startT, items: [] });
        trackChords.get(col).items.push({ midi, durCols, durMs });
      }

      layerNotes.sort((a, b) => (a.time - b.time) || (a.key - b.key));
      let scanPtr = 0;

      const sortedChords = [...trackChords.values()].sort((a, b) => a.time - b.time);
      for (let cIdx = 0; cIdx < sortedChords.length; cIdx++) {
        const chord = sortedChords[cIdx];
        chord.items.sort((a, b) => a.midi - b.midi);

        while (scanPtr < layerNotes.length && layerNotes[scanPtr].time < chord.time - 25) {
          scanPtr++;
        }

        const matched = [];
        let p = scanPtr;
        while (p < layerNotes.length && layerNotes[p].time <= chord.time + 25) {
          matched.push(layerNotes[p]);
          p++;
        }

        if (matched.length === 0) continue;
        matched.sort((a, b) => a.key - b.key);

        const pairCount = Math.min(matched.length, chord.items.length);
        for (let k = 0; k < pairCount; k++) {
          const targetNote = matched[k];
          const srcItem = chord.items[k];
          targetNote.durationCols = srcItem.durCols;
          targetNote.durationMs = srcItem.durMs;
          targetNote.isHeld = srcItem.durCols >= 2 || srcItem.durMs >= MIN_HELD_DURATION_MS;
          if (isSpecialShortScale && builtin) {
            targetNote.key = midiToSkyKey(srcItem.midi, baseMidi, effSemitone, builtin.keySemitones);
          }
        }
      }
    }
  }

  // PRIORITY 2: Parse directly from tracks[] when songNotes is absent or collapsed from v5 multi-track export
  if (notes.length === 0 && Array.isArray(song.tracks) && song.tracks.length > 0) {
    parseSource = 'tracks';
    for (let tIdx = 0; tIdx < song.tracks.length; tIdx++) {
      const track = song.tracks[tIdx];
      if (!track || !Array.isArray(track.notes)) continue;
      ensureLayer(tIdx);
      const layer = layers[tIdx];
      const builtin = resolveBuiltinInstrument(layer.name);
      const baseMidi = builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[layer.name.toLowerCase()] ?? 60);
      const effSemitone = (builtin && !builtin.pitched) ? 0 : layer.semitone;
      const keySemitones = builtin ? builtin.keySemitones : KEY_SEMITONES;

      for (let i = 0; i < track.notes.length; i++) {
        const entry = track.notes[i];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const col = Math.max(0, Math.round(Number(entry[0]) || 0));
        const midi = Number(entry[1]) || 60;
        const durCols = entry.length >= 3 ? Math.max(1, Number(entry[2]) || 1) : 1;
        const startT = col < colTimes.length ? colTimes[col] : (startOffsetMs + col * baseBeatMs);
        const endCol = col + durCols;
        const endT = endCol < colTimes.length ? colTimes[endCol] : (startT + durCols * baseBeatMs);
        const durMs = Math.max(baseBeatMs * 0.5, endT - startT);
        const keyIdx = midiToSkyKey(midi, baseMidi, effSemitone, keySemitones);

        const residual = grid?.residuals?.[tIdx]?.[i];
        const durationMs = grid ? (residual?.[1] ?? (entry.length < 3 ? 0 : durMs)) : durMs;
        notes.push({
          time: grid ? startT + (residual?.[0] ?? 0) : Math.round(startT),
          layer: tIdx,
          key: keyIdx,
          durationCols: durCols,
          durationMs,
          isHeld: (!grid && durCols >= 2) || durationMs >= MIN_HELD_DURATION_MS
        });
      }
    }
  }

  // PRIORITY 3: Fallback columns & columnTempos with little-endian hex nibble bitmask
  if (notes.length === 0 && Array.isArray(song.columns) && song.columns.length > 0) {
    parseSource = 'columns';
    let cursorMs = 100;
    const colTempos = Array.isArray(song.columnTempos) ? song.columnTempos : null;

    for (let c = 0; c < song.columns.length; c++) {
      const col = song.columns[c];
      if (!Array.isArray(col)) continue;
      const tempoId = typeof col[0] === 'number'
        ? col[0]
        : (colTempos && typeof colTempos[c] === 'number' ? colTempos[c] : 0);
      const divisor = TEMPO_DIVISORS[tempoId] || 1;
      const colNotes = Array.isArray(col[1]) ? col[1] : [];

      for (let j = 0; j < colNotes.length; j++) {
        const entry = colNotes[j];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const keyIdx = Number(entry[0]);
        const mask = entry[1];
        if (keyIdx < 0 || keyIdx > 14) continue;

        if (typeof mask === 'string') {
          for (let nibbleIdx = 0; nibbleIdx < mask.length; nibbleIdx++) {
            const nibbleVal = parseInt(mask[nibbleIdx], 16);
            if (Number.isNaN(nibbleVal)) continue;
            for (let bit = 0; bit < 4; bit++) {
              if (nibbleVal & (1 << bit)) {
                const layerIdx = nibbleIdx * 4 + bit;
                ensureLayer(layerIdx);
                notes.push({
                  time: Math.round(cursorMs),
                  layer: layerIdx,
                  key: keyIdx,
                  durationCols: 1,
                  durationMs: 0,
                  isHeld: false
                });
              }
            }
          }
        } else if (typeof mask === 'number') {
          for (let bit = 0; bit < 32; bit++) {
            if (mask & (1 << bit)) {
              ensureLayer(bit);
              notes.push({
                time: Math.round(cursorMs),
                layer: bit,
                key: keyIdx,
                durationCols: 1,
                durationMs: 0,
                isHeld: false
              });
            }
          }
        }
      }
      cursorMs += baseBeatMs / divisor;
    }
  }

  notes.sort((a, b) => (a.time - b.time) || (a.layer - b.layer) || (a.key - b.key));

  let maxNoteDurationMs = 0;
  let maxNoteEndMs = 0;
  let heldNoteCount = 0;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const ly = layers[n.layer];
    if (ly) {
      if (n.key > ly.maxKeyUsed) ly.maxKeyUsed = n.key;
      ly.noteCount++;
      if (n.isHeld) ly.heldCount++;
      if (ly.firstNoteMs === null || n.time < ly.firstNoteMs) ly.firstNoteMs = n.time;
      const nEnd = n.time + (n.durationMs || 0);
      if (ly.lastNoteMs === null || nEnd > ly.lastNoteMs) ly.lastNoteMs = nEnd;
    }
    if (n.durationMs > maxNoteDurationMs) maxNoteDurationMs = n.durationMs;
    const endMs = n.time + (n.durationMs || 0);
    if (endMs > maxNoteEndMs) maxNoteEndMs = endMs;
    if (n.isHeld) heldNoteCount++;
  }

  for (let i = 0; i < layers.length; i++) {
    const autoPan = computeAutoStagePan(i, layers.length);
    layers[i].defaultPan = autoPan;
    if (layers[i].pan === null) layers[i].pan = autoPan;
  }

  const lastTime = notes.length > 0 ? notes[notes.length - 1].time : 0;
  const durationMs = Math.max(lastTime + 2000, maxNoteEndMs + 1800);

  return {
    name,
    bpm,
    pitch: rootPitch,
    reverb,
    isFreePlay: Boolean(song.isFreePlay),
    layers,
    notes,
    durationMs,
    maxNoteDurationMs,
    heldNoteCount,
    parseSource
  };
}
