/**
 * Skysheet Exporters:
 * - Modified Hybrid JSON (.json) preserving tracks, columns, Aurora variants & mix settings
 * - Pure v5 Skysheet (.skysheet)
 * - 0ms-synchronized Per-Layer Bundle (.zip) using zero-dependency PKZIP STORE + CRC32
 */

import { KEY_SEMITONES, PITCH_OFFSETS, TEMPO_DIVISORS } from '../config/skyConstants.js';
import { INSTRUMENT_BASE_MIDI, resolveBuiltinInstrument } from '../config/instruments.js';
import { midiToSkyKey } from './skysheetParser.js';

export function sanitizeExportBaseName(sourceFileName, songName) {
  const rawName = (sourceFileName || songName || 'skysheet')
    .replace(/\.(json|txt|skysheet|mid|midi)$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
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

export function buildModifiedSkysheetJson(rawJson, song, reverbEnabled) {
  const cloned = rawJson
    ? JSON.parse(JSON.stringify(rawJson))
    : [{
        name: song.name,
        bpm: song.bpm,
        pitch: song.pitch,
        reverb: Boolean(reverbEnabled),
        instruments: [],
        songNotes: []
      }];

  const targetSong = Array.isArray(cloned) ? cloned[0] : cloned;
  targetSong.reverb = Boolean(reverbEnabled);

  if (!Array.isArray(targetSong.instruments)) {
    targetSong.instruments = [];
  }

  if (song && Array.isArray(song.layers)) {
    song.layers.forEach((layer, idx) => {
      const existing = targetSong.instruments[idx] || {
        name: layer.name,
        volume: layer.volume,
        pitch: layer.pitch === song.pitch ? '' : layer.pitch,
        visible: layer.visible,
        icon: layer.icon,
        alias: layer.alias,
        muted: layer.muted,
        reverbOverride: false
      };
      applyExportInstrumentName(existing, layer.name);
      existing.volume = Math.round(layer.volume);
      existing.pan = Math.round(layer.pan ?? 0);
      existing.alias = layer.alias;
      existing.muted = Boolean(layer.muted);
      existing.visible = layer.visible !== false;
      targetSong.instruments[idx] = existing;

      if (Array.isArray(targetSong.tracks) && targetSong.tracks[idx] && targetSong.tracks[idx].instrument) {
        const trInst = targetSong.tracks[idx].instrument;
        applyExportInstrumentName(trInst, layer.name);
        trInst.volume = Math.round(layer.volume);
        trInst.alias = layer.alias;
        trInst.muted = Boolean(layer.muted);
        trInst.solo = Boolean(layer.solo);
      }
    });
  }

  return cloned;
}

export function buildPureV5SkysheetJson(rawJson, song, reverbEnabled) {
  const modified = buildModifiedSkysheetJson(rawJson, song, reverbEnabled);
  const target = Array.isArray(modified) ? modified[0] : modified;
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

  return [{
    name: `${baseSong.name || 'Skysheet'} - L${String(layerIdx + 1).padStart(2, '0')} ${inst.alias || inst.name}`,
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

export function buildSplitLayersEntries(rawJson, song, reverbEnabled) {
  const modified = buildModifiedSkysheetJson(rawJson, song, reverbEnabled);
  const baseSong = Array.isArray(modified) ? modified[0] : modified;
  const tracks = Array.isArray(baseSong.tracks) ? baseSong.tracks : [];
  const entries = [];

  for (let idx = 0; idx < tracks.length; idx++) {
    const tr = tracks[idx];
    if (!tr || !Array.isArray(tr.notes) || tr.notes.length === 0) continue;
    const inst = tr.instrument || {};
    const rawLabel = (inst.alias || inst.name || `Layer_${idx + 1}`).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    const fname = `${String(idx + 1).padStart(2, '0')}_${rawLabel || `Layer_${idx + 1}`}.json`;
    const single = buildSingleLayerHybrid(baseSong, tr, idx);
    entries.push({ name: fname, content: JSON.stringify(single, null, 2) });
  }
  return entries;
}

// Pure JS IEEE 802.3 CRC-32 + PKZIP STORE encoder (zero external deps)
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) {
    c = CRC32_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipUint8Array(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (let i = 0; i < entries.length; i++) {
    const nameBytes = encoder.encode(entries[i].name);
    const dataBytes = typeof entries[i].content === 'string'
      ? encoder.encode(entries[i].content)
      : entries[i].content;
    const crc = crc32Bytes(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, dataBytes);
    centralParts.push(central);
    offset += local.length + dataBytes.length;
  }

  let centralSize = 0;
  for (let i = 0; i < centralParts.length; i++) centralSize += centralParts[i].length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (let i = 0; i < localParts.length; i++) {
    out.set(localParts[i], pos);
    pos += localParts[i].length;
  }
  for (let i = 0; i < centralParts.length; i++) {
    out.set(centralParts[i], pos);
    pos += centralParts[i].length;
  }
  out.set(eocd, pos);
  return out;
}

export function buildZipBlob(entries) {
  return new Blob([buildZipUint8Array(entries)], { type: 'application/zip' });
}

export function exportModifiedSkysheet(rawJson, song, reverbEnabled, sourceFileName) {
  const modified = buildModifiedSkysheetJson(rawJson, song, reverbEnabled);
  const jsonStr = JSON.stringify(modified, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const outName = `${sanitizeExportBaseName(sourceFileName, song?.name)}_hybrid.json`;
  triggerBlobDownload(blob, outName);
  return outName;
}

export function exportPureV5Skysheet(rawJson, song, reverbEnabled, sourceFileName) {
  const v5 = buildPureV5SkysheetJson(rawJson, song, reverbEnabled);
  const jsonStr = JSON.stringify(v5, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const outName = `${sanitizeExportBaseName(sourceFileName, song?.name)}.skysheet`;
  triggerBlobDownload(blob, outName);
  return outName;
}

export function exportSplitLayersZip(rawJson, song, reverbEnabled, sourceFileName) {
  const entries = buildSplitLayersEntries(rawJson, song, reverbEnabled);
  if (entries.length === 0) {
    throw new Error('Bài nhạc hiện tại chưa có dữ liệu tracks[] v5 để tách tầng.');
  }
  const blob = buildZipBlob(entries);
  const outName = `${sanitizeExportBaseName(sourceFileName, song?.name)}_layers_0ms.zip`;
  triggerBlobDownload(blob, outName);
  return { outName, count: entries.length };
}
