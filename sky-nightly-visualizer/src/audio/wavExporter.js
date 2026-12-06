/**
 * OfflineAudioContext renderer & 16-bit PCM WAV encoder.
 * Preserves Stereo Panning, Sky Realm Reverb Preset/Wet%, Transpose & Sustain.
 */

import { REVERB_PRESETS } from '../config/skyConstants.js';
import { createFrameBudgetYielder } from '../utils/asyncYield.js';
import { createImpulseResponse } from './audioEngine.js';

/**
 * Pure 16-bit PCM WAV encoder (Worker & Node safe).
 * @param {Float32Array[]} channelsData 1 or 2 mono Float32Array channel buffers.
 * @param {number} sampleRate
 * @param {(pct: number) => void | null} onProgress
 * @returns {ArrayBuffer}
 */
export function encodeWavChannels16Bit(channelsData, sampleRate, onProgress = null) {
  const numChannels = Math.max(1, Math.min(2, channelsData.length));
  const numFrames = channelsData[0]?.length || 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const reportEvery = 131072;
  let lastPct = 0;
  if (typeof onProgress === 'function') onProgress(0);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channelsData[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
    if (typeof onProgress === 'function' && i > 0 && (i & (reportEvery - 1)) === 0) {
      const pct = Math.min(99, Math.round((i / Math.max(1, numFrames)) * 100));
      if (pct > lastPct) {
        lastPct = pct;
        onProgress(pct);
      }
    }
  }
  if (typeof onProgress === 'function') onProgress(100);
  return buffer;
}

export function encodeAudioBufferToWav(audioBuffer) {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) channels.push(audioBuffer.getChannelData(ch));
  const buffer = encodeWavChannels16Bit(channels, audioBuffer.sampleRate);
  return new Blob([buffer], { type: 'audio/wav' });
}

export async function renderSongToWavBlob(engine, opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const encodeOffThread = typeof opts.encodeOffThread === 'function' ? opts.encodeOffThread : null;

  if (!engine.song) throw new Error('Chưa có bài nhạc để xuất.');
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineCtx) throw new Error('Trình duyệt không hỗ trợ OfflineAudioContext.');

  if (onProgress) onProgress(4, 'Đang khởi tạo bộ trộn offline');

  const sampleRate = engine.ctx ? engine.ctx.sampleRate : 44100;
  const rate = engine.playbackRate || 1.0;
  const songDurSec = (engine.song.durationMs / 1000) / rate;
  const preset = REVERB_PRESETS[engine.reverbPreset] || REVERB_PRESETS.forest;
  const reverbGain = engine.getEffectiveReverbSendGain();
  const tailSec = reverbGain > 0 ? Math.max(2.6, preset.duration + 0.8) : 2.2;
  const totalSamples = Math.max(sampleRate, Math.ceil((songDurSec + tailSec) * sampleRate));

  const offCtx = new OfflineCtx(2, totalSamples, sampleRate);

  const compressor = offCtx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-12, 0);
  compressor.knee.setValueAtTime(16, 0);
  compressor.ratio.setValueAtTime(8, 0);
  compressor.attack.setValueAtTime(0.002, 0);
  compressor.release.setValueAtTime(0.16, 0);

  const masterGain = offCtx.createGain();
  masterGain.gain.setValueAtTime(engine.masterVolume, 0);

  const dryBus = offCtx.createGain();
  dryBus.gain.setValueAtTime(0.92, 0);

  const reverbSend = offCtx.createGain();
  reverbSend.gain.setValueAtTime(reverbGain, 0);

  const convolver = offCtx.createConvolver();
  convolver.buffer = createImpulseResponse(preset.duration, preset.decay, offCtx, preset.damp);

  dryBus.connect(compressor);
  reverbSend.connect(convolver);
  convolver.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(offCtx.destination);

  const supportsPanner = typeof offCtx.createStereoPanner === 'function';
  const layerGains = engine.song.layers.map((layer, idx) => {
    const g = offCtx.createGain();
    const audible = engine.isLayerAudible(idx);
    const target = audible ? Math.max(0, (layer.volume / 100) * 0.44) : 0;
    g.gain.setValueAtTime(target, 0);

    if (supportsPanner) {
      const p = offCtx.createStereoPanner();
      const panVal = engine.stereoAutoStage
        ? Math.max(-1, Math.min(1, (layer.pan ?? 0) / 100))
        : 0;
      p.pan.setValueAtTime(panVal, 0);
      g.connect(p);
      p.connect(dryBus);
      p.connect(reverbSend);
    } else {
      g.connect(dryBus);
      g.connect(reverbSend);
    }
    return g;
  });

  const notes = engine.song.notes;
  const startPadSec = 0.06;
  const transpose = engine.transposeSemitones || 0;
  const maybeYield = createFrameBudgetYielder(10);
  const totalNotes = notes.length;

  for (let i = 0; i < totalNotes; i++) {
    if (i > 0 && (i & 63) === 0) {
      const yielded = await maybeYield();
      if (yielded && onProgress) {
        const pct = 5 + Math.round((i / Math.max(1, totalNotes)) * 32);
        onProgress(pct, `Đang dựng nốt âm thanh (${i.toLocaleString()} / ${totalNotes.toLocaleString()})`);
      }
    }
    const note = notes[i];
    if (!engine.isLayerAudible(note.layer)) continue;
    const layer = engine.song.layers[note.layer];
    const dest = layerGains[note.layer];
    if (!layer || !dest) continue;

    const tSec = startPadSec + (note.time / 1000) / rate;
    const holdSec = note.durationMs > 0 ? (note.durationMs / 1000) / rate : 0;
    const sustain = engine.isLayerSustained(note.layer);
    const instKey = layer.name.toLowerCase();
    const resolved = engine.sampleLoader.resolveSampleForPlayback(layer.name, note.key);

    if (resolved.buffer) {
      const pitchSemitone = resolved.pitched
        ? (layer.semitone + resolved.extraSemitone + transpose)
        : 0;
      engine.scheduleSampleNote(
        resolved.buffer,
        pitchSemitone,
        tSec,
        dest,
        sustain,
        holdSec,
        false,
        offCtx,
        false,
        resolved.builtin,
        resolved.mappedKey
      );
    } else {
      const synthSemi = resolved.pitched ? (layer.semitone + transpose) : layer.semitone;
      engine.scheduleFallbackSynth(instKey, note.key, synthSemi, tSec, dest, sustain, holdSec, false, offCtx, false);
    }
  }

  if (onProgress) onProgress(40, 'Đang kết xuất âm thanh');
  let renderPct = 40;
  const estRenderMs = Math.max(800, Math.min(12000, songDurSec * 28));
  const stepMs = 140;
  const pulseTimer = onProgress
    ? setInterval(() => {
        const step = (74 - renderPct) * Math.min(0.18, stepMs / estRenderMs + 0.04);
        renderPct = Math.min(74, renderPct + Math.max(0.4, step));
        onProgress(Math.round(renderPct), 'Đang kết xuất âm thanh');
      }, stepMs)
    : null;

  let renderedBuffer;
  try {
    renderedBuffer = await offCtx.startRendering();
  } finally {
    if (pulseTimer) clearInterval(pulseTimer);
  }

  const numChannels = Math.min(2, renderedBuffer.numberOfChannels);
  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(renderedBuffer.getChannelData(ch).slice(0));
  }

  if (onProgress) onProgress(76, 'Đang đóng gói WAV 16-bit');
  const mapEncodePct = onProgress
    ? (p) => onProgress(76 + Math.round(p * 0.24), 'Đang đóng gói WAV 16-bit')
    : null;

  const wavBuffer = encodeOffThread
    ? await encodeOffThread(channels, renderedBuffer.sampleRate, mapEncodePct)
    : encodeWavChannels16Bit(channels, renderedBuffer.sampleRate, mapEncodePct);

  if (onProgress) onProgress(100, 'Hoàn tất xuất WAV');
  return new Blob([wavBuffer], { type: 'audio/wav' });
}
