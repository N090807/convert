/**
 * Skysheet Exporters:
 * - Modified Hybrid JSON (.json) preserving tracks, columns, Aurora variants & mix settings
 * - Pure v5 Skysheet (.skysheet)
 * - 0ms-synchronized Per-Layer Bundle (.zip) using zero-dependency PKZIP STORE + CRC32
 */

import { zipSync, strToU8 } from 'fflate';
import { KEY_SEMITONES, PITCH_OFFSETS, TEMPO_DIVISORS } from '../config/skyConstants.js';
import { INSTRUMENT_BASE_MIDI, resolveBuiltinInstrument } from '../config/instruments.js';
import { midiToSkyKey, parseSkysheet } from './skysheetParser.js';

const GENERIC_SONG_TITLE_RE = /^(?:(?:acoustic|bright|electric|grand|upright|honky[- ]?tonk|nylon|steel|clean|synth)\s+)?(?:piano|keyboard|keys?|harp|guitar|violin|cello|flute|horn|drum|drums|percussion|bass|strings?|synth|pad|lead|voice|vocal|choir|organ|bell|bells|kalimba|ukulele|pipa|guzheng|ocarina|panflute|saxophone|sax|trumpet|clarinet|oboe|music\s*box|right\s*hand|left\s*hand|melody|chords?|accompaniment|tempo|conductor|master|untitled(?:\s+skysheet)?|skysheet|midi(?:\s*song)?|track\s*\d+|ch(?:annel)?\s*\d+|part\s*\d+|inst(?:rument)?\s*\d+)(?:\s*\d+)?$/i;

export function isGenericSongTitle(name) {
  const s = String(name || '').trim();
  if (!s) return true;
  if (GENERIC_SONG_TITLE_RE.test(s)) return true;
  if (resolveBuiltinInstrument(s)) return true;
  return false;
}

export function cleanFileBaseTitle(sourceFileName) {
  const raw = String(sourceFileName || '')
    .replace(/\.(json|txt|skysheet|mid|midi)$/i, '')
    .replace(/(?:_hybrid|_layers_0ms|_1Pitch|_FreePitch|_Solo15)+$/i, '')
    .trim();
  return raw;
}

export function stripTrailingInstrumentSuffix(title) {
  const str = String(title || '').trim();
  const sepIdx = str.lastIndexOf(' - ');
  if (sepIdx <= 0) return str;
  const suffix = str.slice(sepIdx + 3).trim();
  if (!suffix) return str;
  const parts = suffix.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return str;
  const allInstruments = parts.every((p) => /^\+\d+$/.test(p) || Boolean(resolveBuiltinInstrument(p)) || GENERIC_SONG_TITLE_RE.test(p));
  return allInstruments ? str.slice(0, sepIdx).trim() : str;
}

/**
 * Format exported song name as "{SongTitle} - {Instrument(s)}".
 * Rescues generic internal names like "Piano" or "Untitled" using the source file name when available.
 */
export function composeSongTitleWithInstruments(baseName, instrumentNames = [], fallbackFileName = '') {
  const cleanFallback = cleanFileBaseTitle(fallbackFileName);
  const rawBase = String(baseName || '').trim();

  let title = rawBase;
  if (!title || isGenericSongTitle(title)) {
    if (cleanFallback && !isGenericSongTitle(cleanFallback)) {
      title = cleanFallback;
    } else if (!title) {
      title = cleanFallback || 'Skysheet';
    }
  }
  title = stripTrailingInstrumentSuffix(title) || title;

  const uniqueInsts = [];
  const seen = new Set();
  for (const rawInst of instrumentNames) {
    const clean = String(rawInst || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueInsts.push(clean);
  }

  if (uniqueInsts.length === 0) return title;
  const instSummary = uniqueInsts.length <= 3
    ? uniqueInsts.join(', ')
    : `${uniqueInsts.slice(0, 3).join(', ')}, +${uniqueInsts.length - 3}`;
  return `${title} - ${instSummary}`;
}

export function sanitizeExportBaseName(sourceFileName, songName, maxLen = 100) {
  let rawName = String(sourceFileName || songName || 'skysheet')
    .replace(/\.(json|txt|skysheet|mid|midi|wav|mp3|flac|webm)$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isFinite(Number(maxLen)) && Number(maxLen) >= 16 ? Math.floor(Number(maxLen)) : 100;
  if (rawName.length > limit) {
    rawName = rawName.slice(0, limit).replace(/[\s._-]+$/g, '').trim();
  }
  return rawName || 'skysheet';
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function applyExportInstrumentName(targetObj, layerName) {
  if (layerName === 'Aurora_Eh' || layerName === 'Aurora_Oo') {
    targetObj.name = 'Aurora';
    targetObj.settings = {
      ...(targetObj.settings && typeof targetObj.settings === 'object' ? targetObj.settings : {}),
      variant: layerName === 'Aurora_Eh' ? 'eh' : 'oo'
    };
  } else if (layerName === 'Aurora') {
    targetObj.name = 'Aurora';
    if (targetObj.settings && typeof targetObj.settings === 'object' && 'variant' in targetObj.settings) {
      targetObj.settings = { ...targetObj.settings, variant: 'ah' };
    }
  } else {
    targetObj.name = layerName;
  }
}

export function buildModifiedSkysheetJson(rawJson, song, reverbEnabled, sourceFileName = '') {
  const cloned = rawJson
    ? JSON.parse(JSON.stringify(rawJson))
    : [{
        name: song?.name || 'Skysheet',
        bpm: song?.bpm || 220,
        pitch: song?.pitch || 'C',
        reverb: Boolean(reverbEnabled),
        instruments: [],
        songNotes: []
      }];

  const targetSong = Array.isArray(cloned) ? cloned[0] : cloned;
  targetSong.reverb = Boolean(reverbEnabled);

  if (!Array.isArray(targetSong.instruments)) {
    targetSong.instruments = [];
  }

  const instNames = [];
  if (song && Array.isArray(song.layers)) {
    song.layers.forEach((layer, idx) => {
      if (layer.name) instNames.push(layer.name);
      const existing = targetSong.instruments[idx] || {
        name: layer.name,
        volume: layer.volume,
        pitch: layer.pitch,
        visible: layer.visible,
        icon: layer.icon,
        alias: layer.alias,
        muted: layer.muted,
        reverbOverride: false
      };
      applyExportInstrumentName(existing, layer.name);
      const spec = resolveBuiltinInstrument(layer.name);
      const inherits = layer.declaredPitch === '' && layer.pitch === layer.defaultPitch;
      existing.pitch = inherits || spec?.pitched === false ? '' : layer.pitch;
      if (spec && layer.maxKeyUsed >= spec.keyCount) throw new Error('Key outside instrument range');
      existing.volume = Math.round(layer.volume);
      existing.pan = Math.round(layer.pan ?? 0);
      existing.alias = layer.alias;
      existing.muted = Boolean(layer.muted);
      existing.visible = layer.visible !== false;
      targetSong.instruments[idx] = existing;

      if (Array.isArray(targetSong.tracks) && targetSong.tracks[idx] && targetSong.tracks[idx].instrument) {
        const trInst = targetSong.tracks[idx].instrument;
        applyExportInstrumentName(trInst, layer.name);
        trInst.pitch = existing.pitch;
        trInst.volume = Math.round(layer.volume);
        trInst.alias = layer.alias;
        trInst.muted = Boolean(layer.muted);
        trInst.solo = Boolean(layer.solo);

        const original = resolveBuiltinInstrument(layer.defaultName);
        const fromSemi = original?.pitched === false ? 0 : layer.defaultSemitone;
        const toSemi = spec?.pitched === false ? 0 : PITCH_OFFSETS[existing.pitch || song.pitch];
        const track = targetSong.tracks[idx];
        if (Array.isArray(track.notes) && (original !== spec || fromSemi !== toSemi)) {
          // The key is the stable identity shared by v3 and songNotes.
          const fromBase = original?.baseMidi ?? 60;
          const toBase = spec?.baseMidi ?? 60;
          track.notes = track.notes.map(([col, midi, ...span]) => {
            const key = midiToSkyKey(midi, fromBase, fromSemi, original?.keySemitones);
            const offset = (spec?.keySemitones ?? KEY_SEMITONES)[key];
            if (offset == null) throw new Error('Key outside instrument range');
            return [col, toBase + toSemi + offset, ...span];
          });
        }
      }
    });
    targetSong.pitch = (song.layers.length === 1 && targetSong.instruments[0].pitch)
      || song.pitch || targetSong.pitch || 'C';
    targetSong.pitchLevel = PITCH_OFFSETS[targetSong.pitch];
  } else {
    const srcInsts = targetSong.instruments.length > 0
      ? targetSong.instruments
      : (Array.isArray(targetSong.tracks) ? targetSong.tracks.map((tr) => tr?.instrument).filter(Boolean) : []);
    for (const item of srcInsts) {
      if (item && item.name) instNames.push(item.name);
    }
  }

  targetSong.name = composeSongTitleWithInstruments(
    song?.name || targetSong.name,
    instNames,
    sourceFileName
  );

  return cloned;
}

function recordedTracks(target, song) {
  // Native v5 uses positive column spans and normally starts at 100 ms.
  // A 1 ms grid avoids merging adjacent strikes. Preserve sub-ms residuals
  // and the distinction between a tap and a one-column hold in data.
  const origin = Math.min(100, song.notes[0]?.time ?? 100);
  const tracks = song.layers.map((layer, i) => ({
    instrument: target.instruments[i], notes: []
  }));
  const residuals = tracks.map(() => ({}));
  let length = 1;
  for (const n of song.notes) {
    const layer = song.layers[n.layer];
    const spec = resolveBuiltinInstrument(layer.name);
    const offset = (spec?.keySemitones ?? KEY_SEMITONES)[n.key];
    if (offset == null) throw new Error('Key outside instrument range');
    const midi = (spec?.baseMidi ?? 60) + (spec?.pitched === false ? 0 : layer.semitone) + offset;
    const col = Math.round(n.time - origin);
    const span = Math.max(1, Math.round(n.durationMs));
    const notes = tracks[n.layer].notes;
    if (n.time !== col + origin || (n.durationMs && (span !== n.durationMs || span === 1))) {
      residuals[n.layer][notes.length] = [n.time - col - origin, n.durationMs];
    }
    notes.push(span === 1 ? [col, midi] : [col, midi, span]);
    length = Math.max(length, col + span);
  }
  if (!song.notes.length || length > 3600000) throw new Error('Invalid or oversized recording');
  target.bpm = 60000;
  target.columnTempos = Array(length).fill(0);
  target.data = { ...target.data, isComposed: true, isComposedVersion: true, appName: 'Sky',
    recordedGrid: { origin, residuals } };
  target.tracks = tracks;
}

export function buildPureV5SkysheetJson(rawJson, song, reverbEnabled, sourceFileName = '') {
  song ??= parseSkysheet(rawJson);
  const modified = buildModifiedSkysheetJson(rawJson, song, reverbEnabled, sourceFileName);
  const target = Array.isArray(modified) ? modified[0] : modified;
  if (!target.tracks?.some(track => track.notes?.length) && (song.notes.length || target.songNotes?.length)) {
    recordedTracks(target, song);
  }
  const rootPitch = target.pitch || (song ? song.pitch : 'C');
  const rootSemi = PITCH_OFFSETS[rootPitch] ?? 0;

  const clean = {
    name: target.name || (song ? song.name : 'Untitled Skysheet'),
    type: 'composed',
    bpm: target.bpm || (song ? song.bpm : 220),
    pitch: rootPitch,
    version: 5,
    folderId: target.folderId ?? null,
    data: target.data || { isComposed: true, isComposedVersion: true, appName: 'Sky' },
    reverb: Boolean(target.reverb),
    breakpoints: Array.isArray(target.breakpoints) ? target.breakpoints : [0],
    columnTempos: Array.isArray(target.columnTempos) ? target.columnTempos : [0],
    tracks: Array.isArray(target.tracks) ? target.tracks : [],
    id: target.id || `v5-${Date.now().toString(16)}`,
    pitchLevel: rootSemi,
    isComposed: true,
    bitsPerPage: target.bitsPerPage || 16,
    isEncrypted: false
  };
  return [clean];
}

function buildSingleLayerHybrid(baseSong, trackObj, layerIdx) {
  const bpm = Number(baseSong.bpm) > 0 ? Number(baseSong.bpm) : 220;
  const rootPitch = baseSong.pitch || 'C';
  const rootSemi = PITCH_OFFSETS[rootPitch] ?? 0;
  const inst = JSON.parse(JSON.stringify(trackObj.instrument || { name: 'GrandPiano' }));
  const colTempos = Array.isArray(baseSong.columnTempos) && baseSong.columnTempos.length > 0
    ? [...baseSong.columnTempos]
    : [0];
  const notes = Array.isArray(trackObj.notes) ? trackObj.notes : [];

  let maxCol = colTempos.length - 1;
  for (let i = 0; i < notes.length; i++) {
    if (notes[i][0] > maxCol) maxCol = notes[i][0];
  }
  while (colTempos.length <= maxCol) colTempos.push(0);

  const numCols = colTempos.length;
  const baseBeatMs = 60000 / bpm;
  const colTimes = new Float64Array(numCols + 1);
  let cursor = 100;
  for (let c = 0; c < numCols; c++) {
    colTimes[c] = cursor;
    const div = TEMPO_DIVISORS[colTempos[c]] || 1;
    cursor += baseBeatMs / div;
  }
  colTimes[numCols] = cursor;

  const builtin = resolveBuiltinInstrument(inst.name);
  const baseMidi = builtin ? builtin.baseMidi : (INSTRUMENT_BASE_MIDI[(inst.name || '').toLowerCase()] ?? 60);
  const effPitch = (inst.pitch && PITCH_OFFSETS[inst.pitch] !== undefined) ? PITCH_OFFSETS[inst.pitch] : rootSemi;
  const effSemi = (builtin && !builtin.pitched) ? 0 : effPitch;
  const keySemitones = builtin ? builtin.keySemitones : KEY_SEMITONES;

  const colKeySets = Array.from({ length: numCols }, () => new Set());
  const songNotes = [];

  for (let i = 0; i < notes.length; i++) {
    const col = Math.max(0, Math.round(notes[i][0]));
    const midi = Number(notes[i][1]) || 60;
    const keyIdx = midiToSkyKey(midi, baseMidi, effSemi, keySemitones);
    if (colKeySets[col].has(keyIdx)) continue;
    colKeySets[col].add(keyIdx);
    songNotes.push({
      key: `1Key${keyIdx}`,
      time: Math.round(colTimes[col])
    });
  }

  songNotes.sort((a, b) => a.time - b.time);
  const columns = [];
  for (let c = 0; c < numCols; c++) {
    const keys = [...colKeySets[c]].sort((a, b) => a - b);
    columns.push([colTempos[c], keys.map((k) => [k, '1'])]);
  }

  const cleanBaseTitle = stripTrailingInstrumentSuffix(baseSong.name || 'Skysheet') || 'Skysheet';
  const layerLabel = inst.name || inst.alias || `Layer ${layerIdx + 1}`;
  return [{
    name: `${cleanBaseTitle} - ${layerLabel}`,
    type: 'composed',
    bpm,
    pitch: rootPitch,
    version: 5,
    folderId: null,
    data: baseSong.data || { isComposed: true, isComposedVersion: true, appName: 'Sky' },
    reverb: Boolean(baseSong.reverb),
    breakpoints: Array.isArray(baseSong.breakpoints) ? baseSong.breakpoints : [0],
    instruments: [inst],
    columnTempos: colTempos,
    tracks: [{ instrument: inst, notes: JSON.parse(JSON.stringify(notes)) }],
    id: `layer-${layerIdx + 1}-${Date.now().toString(16)}`,
    pitchLevel: rootSemi,
    isComposed: true,
    bitsPerPage: baseSong.bitsPerPage || 16,
    isEncrypted: false,
    songNotes,
    columns
  }];
}

export function buildSplitLayersEntries(rawJson, song, reverbEnabled, sourceFileName = '') {
  const modified = buildModifiedSkysheetJson(rawJson, song, reverbEnabled, sourceFileName);
  const baseSong = Array.isArray(modified) ? modified[0] : modified;
  const tracks = Array.isArray(baseSong.tracks) ? baseSong.tracks : [];
  const entries = [];

  for (let idx = 0; idx < tracks.length; idx++) {
    const tr = tracks[idx];
    if (!tr || !Array.isArray(tr.notes) || tr.notes.length === 0) continue;
    const inst = tr.instrument || {};
    const rawLabel = (inst.alias || inst.name || `Layer_${idx + 1}`)
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    const fname = `${String(idx + 1).padStart(2, '0')}_${rawLabel || `Layer_${idx + 1}`}.json`;
    const single = buildSingleLayerHybrid(baseSong, tr, idx);
    entries.push({ name: fname, content: JSON.stringify(single, null, 2) });
  }
  return entries;
}

export function buildZipUint8Array(entries) {
  const archive = {};
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    const dataBytes = typeof item.content === 'string'
      ? strToU8(item.content)
      : (item.content instanceof Uint8Array ? item.content : new Uint8Array(item.content));
    archive[item.name] = [dataBytes, { level: 6 }];
  }
  return zipSync(archive);
}

export function buildZipBlob(entries) {
  return new Blob([buildZipUint8Array(entries)], { type: 'application/zip' });
}

export function exportModifiedSkysheet(rawJson, song, reverbEnabled, sourceFileName) {
  const modified = buildModifiedSkysheetJson(rawJson, song, reverbEnabled, sourceFileName);
  const target = Array.isArray(modified) ? modified[0] : modified;
  const jsonStr = JSON.stringify(modified, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const outName = `${sanitizeExportBaseName(target?.name, sourceFileName)}.json`;
  triggerBlobDownload(blob, outName);
  return outName;
}

export function exportPureV5Skysheet(rawJson, song, reverbEnabled, sourceFileName) {
  const v5 = buildPureV5SkysheetJson(rawJson, song, reverbEnabled, sourceFileName);
  const target = Array.isArray(v5) ? v5[0] : v5;
  const jsonStr = JSON.stringify(v5, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const outName = `${sanitizeExportBaseName(target?.name, sourceFileName)}.skysheet`;
  triggerBlobDownload(blob, outName);
  return outName;
}

export function exportSplitLayersZip(rawJson, song, reverbEnabled, sourceFileName) {
  const entries = buildSplitLayersEntries(rawJson, song, reverbEnabled, sourceFileName);
  if (entries.length === 0) {
    throw new Error('Bài nhạc hiện tại chưa có dữ liệu tracks[] v5 để tách tầng.');
  }
  const blob = buildZipBlob(entries);
  const cleanTitle = stripTrailingInstrumentSuffix(song?.name || cleanFileBaseTitle(sourceFileName) || 'skysheet');
  const outName = `${sanitizeExportBaseName(cleanTitle, sourceFileName)}_layers_0ms.zip`;
  triggerBlobDownload(blob, outName);
  return { outName, count: entries.length };
}
