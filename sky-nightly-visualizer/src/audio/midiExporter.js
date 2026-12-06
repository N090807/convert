/**
 * Standard MIDI File (SMF Format 1, Multi-Track) Binary Exporter.
 * Pure JS, zero DOM dependencies (100% Web Worker & Node testable).
 *
 * Preserves:
 * - Accurate Sky Key -> MIDI Pitch mapping across all 44 Sky instruments (including non-standard scales:
 *   Bells, SmallBell, HandPan, TriumphHandPan, KrillHorn, SFX_Dance, FortuneDrum, Cymbals)
 * - General MIDI Program Change (0..127) per pitched instrument & GM Channel 10 percussion kit
 * - Tempo (BPM * playbackRate), Transpose, Per-Layer Pitch, Volume (CC7), Stereo Pan (CC10), Sustain
 * - Anti-overlap same-pitch clamping & deterministic Note-Off-before-Note-On ordering
 */

import { KEY_SEMITONES } from '../config/skyConstants.js';
import { INSTRUMENT_BASE_MIDI, resolveBuiltinInstrument } from '../config/instruments.js';

const TPQ = 480;
const PITCHED_MIDI_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];

const SKY_TO_GM_PROGRAM = {
  grandpiano: 0,
  piano: 1,
  winterpiano: 2,
  harp: 46,
  guitar: 24,
  lightguitar: 27,
  toyukulele: 24,
  pipa: 105,
  contrabass: 43,
  violin: 40,
  cello: 42,
  flute: 73,
  transverseflute: 73,
  panflute: 75,
  ocarina: 79,
  mantaocarina: 79,
  horn: 60,
  trumpet: 56,
  krillhorn: 60,
  saxophone: 65,
  harmonica: 22,
  aurora: 52,
  aurora_eh: 52,
  aurora_dyn: 52,
  aurora_oo: 53,
  kalimba: 108,
  xylophone: 13,
  handpan: 114,
  triumphhandpan: 114,
  bells: 14,
  smallbell: 112,
  musicbox: 10,
  lyre: 46,
  zither: 107,
  'old-zither': 107,
  sfx_basssynth: 38,
  sfx_chimesynth: 98,
  sfx_sinesynth: 80,
  sfx_birdcall: 123,
  sfx_crabcall: 79,
  sfx_fishcall: 79,
  sfx_jellycall: 79,
  sfx_mantacall: 79,
  sfx_mothcall: 79,
  sfx_spiritmantacall: 79
};

const PERCUSSION_GM_MAPS = {
  cymbals: [49, 57, 51, 55],
  fortunedrum: [36, 38, 45, 50],
  sfx_dance: [36, 39, 38, 42, 46, 49],
  drum: [36, 38, 42, 46, 45, 47, 50, 49],
  dundun: [36, 38, 42, 46, 45, 47, 50, 49],
  'sfx_tr-909': [36, 38, 42, 46, 45, 47, 50, 49]
};

export function mapSkyInstrumentToGmProgram(instName) {
  const builtin = resolveBuiltinInstrument(instName);
  const key = (builtin ? builtin.id : String(instName || 'GrandPiano')).trim().toLowerCase();
  return SKY_TO_GM_PROGRAM[key] ?? 0;
}

export function mapSkyPercussionKeyToGmDrum(instName, keyIdx) {
  const builtin = resolveBuiltinInstrument(instName);
  const key = (builtin ? builtin.id : String(instName || 'Drum')).trim().toLowerCase();
  const table = PERCUSSION_GM_MAPS[key] || PERCUSSION_GM_MAPS.drum;
  const idx = Math.max(0, Math.min(table.length - 1, Math.round(Number(keyIdx) || 0)));
  return table[idx];
}

function writeVlq(out, value) {
  let v = Math.max(0, Math.round(value)) >>> 0;
  const bytes = [v & 0x7f];
  v >>>= 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  for (let i = bytes.length - 1; i >= 0; i--) {
    out.push(bytes[i]);
  }
}

function writeU16BE(out, value) {
  const v = value & 0xffff;
  out.push((v >>> 8) & 0xff, v & 0xff);
}

function writeU32BE(out, value) {
  const v = value >>> 0;
  out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}

function wrapMTrk(trackBytes) {
  const chunk = [];
  chunk.push(0x4d, 0x54, 0x72, 0x6b); // "MTrk"
  writeU32BE(chunk, trackBytes.length);
  for (let i = 0; i < trackBytes.length; i++) chunk.push(trackBytes[i]);
  return chunk;
}

function resolveLayerSpec(instName) {
  const builtin = resolveBuiltinInstrument(instName);
  if (builtin) {
    return {
      id: builtin.id,
      baseMidi: builtin.baseMidi,
      pitched: Boolean(builtin.pitched),
      keySemitones: Array.isArray(builtin.keySemitones) ? builtin.keySemitones : KEY_SEMITONES
    };
  }
  const lower = String(instName || 'GrandPiano').trim().toLowerCase();
  return {
    id: instName || 'GrandPiano',
    baseMidi: INSTRUMENT_BASE_MIDI[lower] ?? 60,
    pitched: true,
    keySemitones: KEY_SEMITONES
  };
}

/**
 * Encode a parsed SkyVisualizer song object into Standard MIDI File (SMF Format 1) bytes.
 * @param {object} song Parsed song ({ name, bpm, layers, notes, ... })
 * @param {object} opts
 * @returns {Uint8Array}
 */
export function encodeSongToMidiBytes(song, opts = {}) {
  if (!song || !Array.isArray(song.layers)) {
    throw new Error('Không có dữ liệu bản nhạc hợp lệ để xuất MIDI.');
  }

  const rate = Number(opts.playbackRate) > 0 ? Number(opts.playbackRate) : 1.0;
  const transpose = Number.isFinite(Number(opts.transposeSemitones)) ? Math.round(Number(opts.transposeSemitones)) : 0;
  const globalSustain = opts.globalSustainEnabled !== false;
  const stereoStage = opts.stereoAutoStage !== false;
  const includeAllLayers = Boolean(opts.includeAllLayers);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

  if (onProgress) onProgress(5, 'Đang chuẩn bị track MIDI');

  const rawBpm = Number(song.bpm) > 0 ? Number(song.bpm) : 120;
  const effectiveBpm = Math.max(20, Math.min(480, rawBpm * rate));
  const usPerBeat = Math.max(20000, Math.min(0xffffff, Math.round(60_000_000 / effectiveBpm)));
  const msToTicks = (ms) => Math.max(0, Math.round((Math.max(0, ms) / 60000) * effectiveBpm * TPQ));

  const layers = song.layers;
  const anySolo = layers.some((l) => l && l.solo);
  const isAudible = (idx) => {
    const l = layers[idx];
    if (!l) return false;
    if (includeAllLayers) return true;
    return anySolo ? Boolean(l.solo) : !l.muted;
  };

  let activeIndices = [];
  for (let i = 0; i < layers.length; i++) {
    if (isAudible(i)) activeIndices.push(i);
  }
  if (activeIndices.length === 0) {
    activeIndices = layers.map((_, i) => i);
  }
  const activeSet = new Set(activeIndices);

  const notesByLayer = new Map();
  for (const idx of activeIndices) notesByLayer.set(idx, []);

  const allNotes = Array.isArray(song.notes) ? song.notes : [];
  let minTimeMs = Infinity;
  for (let i = 0; i < allNotes.length; i++) {
    const n = allNotes[i];
    if (!n || !activeSet.has(n.layer)) continue;
    notesByLayer.get(n.layer).push(n);
    if (n.time < minTimeMs) minTimeMs = n.time;
  }

  // Strip Skysheet's canonical 100ms column-0 start offset when present
  const leadOffsetMs = (minTimeMs >= 95 && minTimeMs <= 105) ? 100 : 0;

  const encoder = new TextEncoder();

  // Track 0: Conductor track (Song name, 4/4 Time Signature, Tempo)
  const conductor = [];
  const songTitleBytes = encoder.encode(String(song.name || 'Skysheet').slice(0, 120));
  writeVlq(conductor, 0);
  conductor.push(0xff, 0x03);
  writeVlq(conductor, songTitleBytes.length);
  for (let i = 0; i < songTitleBytes.length; i++) conductor.push(songTitleBytes[i]);

  // 4/4 time signature
  writeVlq(conductor, 0);
  conductor.push(0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08);

  // Set Tempo
  writeVlq(conductor, 0);
  conductor.push(
    0xff,
    0x51,
    0x03,
    (usPerBeat >>> 16) & 0xff,
    (usPerBeat >>> 8) & 0xff,
    usPerBeat & 0xff
  );

  // End of conductor track
  writeVlq(conductor, 0);
  conductor.push(0xff, 0x2f, 0x00);

  const trackChunks = [wrapMTrk(conductor)];
  let pitchedChannelCursor = 0;

  const nonEmptyLayerIndices = activeIndices.filter((idx) => (notesByLayer.get(idx)?.length || 0) > 0);
  const layersToWrite = nonEmptyLayerIndices.length > 0 ? nonEmptyLayerIndices : activeIndices.slice(0, 1);

  for (let li = 0; li < layersToWrite.length; li++) {
    const layerIdx = layersToWrite[li];
    const layer = layers[layerIdx];
    const layerNotes = notesByLayer.get(layerIdx) || [];
    const spec = resolveLayerSpec(layer.name);
    const isPercussion = !spec.pitched;
    const channel = isPercussion
      ? 9
      : PITCHED_MIDI_CHANNELS[pitchedChannelCursor++ % PITCHED_MIDI_CHANNELS.length];

    const trBytes = [];
    const trackName = String(layer.alias || layer.displayName || layer.name || `Layer ${layerIdx + 1}`).slice(0, 80);
    const nameBytes = encoder.encode(trackName);

    // Track Name Meta Event
    writeVlq(trBytes, 0);
    trBytes.push(0xff, 0x03);
    writeVlq(trBytes, nameBytes.length);
    for (let i = 0; i < nameBytes.length; i++) trBytes.push(nameBytes[i]);

    // Program Change for pitched tracks
    if (!isPercussion) {
      const gmProgram = mapSkyInstrumentToGmProgram(layer.name);
      writeVlq(trBytes, 0);
      trBytes.push(0xc0 | channel, gmProgram & 0x7f);
    }

    // Channel Volume (CC7) & Pan (CC10)
    const rawVol = Number.isFinite(Number(layer.volume)) ? Number(layer.volume) : 100;
    const cc7 = Math.max(1, Math.min(127, Math.round((rawVol / 100) * 100)));
    const rawPan = stereoStage && Number.isFinite(Number(layer.pan)) ? Number(layer.pan) : 0;
    const cc10 = Math.max(0, Math.min(127, Math.round(64 + (rawPan / 100) * 63)));

    writeVlq(trBytes, 0);
    trBytes.push(0xb0 | channel, 0x07, cc7);
    writeVlq(trBytes, 0);
    trBytes.push(0xb0 | channel, 0x0a, cc10);

    // Convert notes to tick intervals grouped by MIDI pitch to prevent overlapping stuck notes
    const byPitch = new Map();
    const layerSustain = globalSustain && Boolean(layer.sustainEnabled);
    const layerSemi = Number.isFinite(Number(layer.semitone)) ? Number(layer.semitone) : 0;
    const scale = spec.keySemitones;

    for (let i = 0; i < layerNotes.length; i++) {
      const n = layerNotes[i];
      let midiPitch;
      if (isPercussion) {
        midiPitch = mapSkyPercussionKeyToGmDrum(spec.id, n.key);
      } else {
        const keyIdx = Math.max(0, Math.min(scale.length - 1, Math.round(Number(n.key) || 0)));
        midiPitch = Math.max(0, Math.min(127, Math.round(spec.baseMidi + layerSemi + scale[keyIdx] + transpose)));
      }

      const startMs = Math.max(0, (n.time - leadOffsetMs) / rate);
      const startTick = msToTicks(startMs);
      const hasSustainDur = layerSustain && Number(n.durationMs) > 0;
      const durMs = hasSustainDur ? (Number(n.durationMs) / rate) : (isPercussion ? 150 : 260);
      const durTicks = Math.max(24, msToTicks(durMs));
      const endTick = startTick + durTicks;
      const velocity = hasSustainDur ? 96 : 92;

      if (!byPitch.has(midiPitch)) byPitch.set(midiPitch, []);
      byPitch.get(midiPitch).push({ startTick, endTick, pitch: midiPitch, velocity });
    }

    const events = [];
    for (const list of byPitch.values()) {
      list.sort((a, b) => (a.startTick - b.startTick) || (b.endTick - a.endTick));
      const deduped = [];
      for (let i = 0; i < list.length; i++) {
        const cur = list[i];
        if (deduped.length > 0 && deduped[deduped.length - 1].startTick === cur.startTick) {
          if (cur.endTick > deduped[deduped.length - 1].endTick) {
            deduped[deduped.length - 1].endTick = cur.endTick;
          }
          continue;
        }
        deduped.push(cur);
      }
      for (let i = 0; i < deduped.length; i++) {
        const cur = deduped[i];
        const next = deduped[i + 1];
        if (next && cur.endTick >= next.startTick) {
          cur.endTick = Math.max(cur.startTick + 1, next.startTick - 1);
        }
        events.push({ tick: cur.startTick, order: 1, status: 0x90 | channel, d1: cur.pitch, d2: cur.velocity });
        events.push({ tick: cur.endTick, order: 0, status: 0x80 | channel, d1: cur.pitch, d2: 0 });
      }
    }

    events.sort((a, b) => (a.tick - b.tick) || (a.order - b.order) || (a.d1 - b.d1));

    let prevTick = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const delta = Math.max(0, ev.tick - prevTick);
      prevTick = ev.tick;
      writeVlq(trBytes, delta);
      trBytes.push(ev.status, ev.d1 & 0x7f, ev.d2 & 0x7f);
    }

    // End of Track
    writeVlq(trBytes, 0);
    trBytes.push(0xff, 0x2f, 0x00);
    trackChunks.push(wrapMTrk(trBytes));

    if (onProgress) {
      const pct = 15 + Math.round(((li + 1) / Math.max(1, layersToWrite.length)) * 80);
      onProgress(pct, `Đang mã hóa track MIDI (${li + 1}/${layersToWrite.length})`);
    }
  }

  // Assemble SMF Header + all MTrk chunks
  const header = [];
  header.push(0x4d, 0x54, 0x68, 0x64); // "MThd"
  writeU32BE(header, 6);
  writeU16BE(header, 1); // Format 1 (multi-track)
  writeU16BE(header, trackChunks.length);
  writeU16BE(header, TPQ);

  let totalBytes = header.length;
  for (let i = 0; i < trackChunks.length; i++) totalBytes += trackChunks[i].length;

  const out = new Uint8Array(totalBytes);
  let pos = 0;
  out.set(header, pos);
  pos += header.length;
  for (let i = 0; i < trackChunks.length; i++) {
    out.set(trackChunks[i], pos);
    pos += trackChunks[i].length;
  }

  if (onProgress) onProgress(100, 'Hoàn tất tạo tệp MIDI');
  return out;
}
