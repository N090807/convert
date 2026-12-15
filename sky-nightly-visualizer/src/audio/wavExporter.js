/**
 * OfflineAudioContext renderer & 16-bit PCM WAV encoder.
 * Preserves Stereo Panning, Sky Realm Reverb Preset/Wet%, Transpose & Sustain.
 */

import { REVERB_PRESETS } from '../config/skyConstants.js';
import { createFrameBudgetYielder } from '../utils/asyncYield.js';
import { createImpulseResponse, createSoftClipCurve, computeEnsembleGainScale } from './audioEngine.js';
import { encodeFlacChannels16Bit, encodeMp3Channels } from './audioFormatEncoders.js';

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

/**
 * Pure 32-bit IEEE Float PCM WAV encoder (format tag = 3, studio DAW master, zero quantization noise).
 * Worker & Node safe.
 * @param {Float32Array[]} channelsData 1 or 2 mono Float32Array channel buffers.
 * @param {number} sampleRate
 * @param {(pct: number) => void | null} onProgress
 * @returns {ArrayBuffer}
 */
export function encodeWavChannels32BitFloat(channelsData, sampleRate, onProgress = null) {
  const numChannels = Math.max(1, Math.min(2, channelsData.length));
  const numFrames = channelsData[0]?.length || 0;
  const bytesPerSample = 4;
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
  view.setUint16(20, 3, true); // WAVE_FORMAT_IEEE_FLOAT
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 32, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const reportEvery = 131072;
  let lastPct = 0;
  if (typeof onProgress === 'function') onProgress(0);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channelsData[ch][i] || 0));
      view.setFloat32(offset, sample, true);
      offset += 4;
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

export async function renderSongToStereoPcm(engine, opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const targetSong = opts.song || engine.song;

  if (!targetSong) throw new Error('Chưa có bài nhạc để xuất.');
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineCtx) throw new Error('Trình duyệt không hỗ trợ OfflineAudioContext.');

  if (onProgress) onProgress(3, 'Đang kiểm tra âm thanh nhạc cụ');
  if (typeof location !== 'undefined' && location.protocol !== 'file:' && typeof engine.autoFetchSamples === 'function') {
    const instNames = [...new Set(targetSong.layers.map((l) => l.name).filter(Boolean))];
    const missing = instNames.filter((n) => !engine.hasSampleForInstrument(n));
    if (missing.length > 0) {
      try {
        await engine.autoFetchSamples(missing);
      } catch (_) {}
    }
  }

  if (onProgress) onProgress(6, 'Đang chuẩn bị ghép âm thanh');

  const ultraMaster = Boolean(opts.ultraMaster);
  const bodyResonance = Boolean(opts.bodyResonance);
  const introSilenceSec = Math.max(0, Number(opts.introSilenceSec) || 0);
  const outroFadeSec = Math.max(0, Number(opts.outroFadeSec) || 0);
  const requestedRate = Number(opts.sampleRate);
  const sampleRate = (Number.isFinite(requestedRate) && requestedRate >= 22050 && requestedRate <= 192000)
    ? Math.round(requestedRate)
    : (engine.ctx ? engine.ctx.sampleRate : 44100);
  const rate = engine.playbackRate || 1.0;
  const songDurSec = (targetSong.durationMs / 1000) / rate;
  const preset = REVERB_PRESETS[engine.reverbPreset] || REVERB_PRESETS.forest;
  const reverbGain = engine.getEffectiveReverbSendGain();
  const baseTailSec = reverbGain > 0 ? Math.max(2.6, preset.duration + 0.8) : 2.2;
  const tailSec = outroFadeSec > 0 ? Math.max(baseTailSec, outroFadeSec + 0.25) : baseTailSec;
  const totalDurSec = introSilenceSec + songDurSec + tailSec;
  const totalSamples = Math.max(sampleRate, Math.ceil(totalDurSec * sampleRate));

  let offCtx;
  try {
    offCtx = new OfflineCtx(2, totalSamples, sampleRate);
  } catch (_) {
    const fallbackRate = engine.ctx ? engine.ctx.sampleRate : 48000;
    const fbSamples = Math.max(fallbackRate, Math.ceil(totalDurSec * fallbackRate));
    offCtx = new OfflineCtx(2, fbSamples, fallbackRate);
  }

  const reverbHpFilter = offCtx.createBiquadFilter();
  reverbHpFilter.type = 'highpass';
  reverbHpFilter.frequency.setValueAtTime(170, 0);
  reverbHpFilter.Q.setValueAtTime(0.707, 0);

  const subHpFilter = offCtx.createBiquadFilter();
  subHpFilter.type = 'highpass';
  subHpFilter.frequency.setValueAtTime(ultraMaster ? 18 : 36, 0);
  subHpFilter.Q.setValueAtTime(0.707, 0);

  const airExciter = offCtx.createBiquadFilter();
  airExciter.type = 'highshelf';
  airExciter.frequency.setValueAtTime(9500, 0);
  airExciter.gain.setValueAtTime(ultraMaster ? 2.2 : 0, 0);

  const compressor = offCtx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-11, 0);
  compressor.knee.setValueAtTime(18, 0);
  compressor.ratio.setValueAtTime(4.2, 0);
  compressor.attack.setValueAtTime(0.003, 0);
  compressor.release.setValueAtTime(0.18, 0);

  const masterGain = offCtx.createGain();
  masterGain.gain.setValueAtTime(engine.masterVolume, 0);

  const softClipPreGain = offCtx.createGain();
  softClipPreGain.gain.setValueAtTime(0.5, 0);

  const softClipper = offCtx.createWaveShaper();
  softClipper.curve = createSoftClipCurve(2049, 2.0);
  softClipper.oversample = ultraMaster ? '4x' : 'none';

  const dryBus = offCtx.createGain();
  dryBus.gain.setValueAtTime(0.92, 0);

  const reverbSend = offCtx.createGain();
  reverbSend.gain.setValueAtTime(reverbGain, 0);

  const convolver = offCtx.createConvolver();
  convolver.buffer = createImpulseResponse(preset.duration, preset.decay, offCtx, preset.damp, ultraMaster);

  dryBus.connect(subHpFilter);
  reverbSend.connect(reverbHpFilter);
  reverbHpFilter.connect(convolver);
  convolver.connect(subHpFilter);
  if (bodyResonance && typeof offCtx.createDelay === 'function' && typeof offCtx.createChannelMerger === 'function') {
    const bodySend = offCtx.createGain();
    bodySend.gain.setValueAtTime(0.26, 0);
    const bodyLow = offCtx.createBiquadFilter();
    bodyLow.type = 'peaking';
    bodyLow.frequency.setValueAtTime(215, 0);
    bodyLow.Q.setValueAtTime(1.3, 0);
    bodyLow.gain.setValueAtTime(3.5, 0);
    const bodyMid = offCtx.createBiquadFilter();
    bodyMid.type = 'peaking';
    bodyMid.frequency.setValueAtTime(620, 0);
    bodyMid.Q.setValueAtTime(1.5, 0);
    bodyMid.gain.setValueAtTime(2.2, 0);
    const delayL = offCtx.createDelay(0.1);
    delayL.delayTime.setValueAtTime(0.016, 0);
    const delayR = offCtx.createDelay(0.1);
    delayR.delayTime.setValueAtTime(0.023, 0);
    const merger = offCtx.createChannelMerger(2);
    const bodyLp = offCtx.createBiquadFilter();
    bodyLp.type = 'lowpass';
    bodyLp.frequency.setValueAtTime(2200, 0);
    bodyLp.Q.setValueAtTime(0.707, 0);
    dryBus.connect(bodySend);
    bodySend.connect(bodyLow);
    bodyLow.connect(bodyMid);
    bodyMid.connect(delayL);
    bodyMid.connect(delayR);
    delayL.connect(merger, 0, 0);
    delayR.connect(merger, 0, 1);
    merger.connect(bodyLp);
    bodyLp.connect(subHpFilter);
  }
  subHpFilter.connect(airExciter);
  airExciter.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(softClipPreGain);
  softClipPreGain.connect(softClipper);
  softClipper.connect(offCtx.destination);

  const anySolo = targetSong.layers.some((l) => l && l.solo);
  const isAudible = (idx) => {
    const l = targetSong.layers[idx];
    if (!l) return false;
    return anySolo ? Boolean(l.solo) : !l.muted;
  };
  const isSustained = (idx) => {
    if (!engine.globalSustainEnabled) return false;
    const l = targetSong.layers[idx];
    return Boolean(l && l.sustainEnabled);
  };

  let audibleCount = 0;
  for (let i = 0; i < targetSong.layers.length; i++) {
    if (isAudible(i)) audibleCount++;
  }
  const polyScale = computeEnsembleGainScale(audibleCount);

  const supportsPanner = typeof offCtx.createStereoPanner === 'function';
  const layerGains = targetSong.layers.map((layer, idx) => {
    const g = offCtx.createGain();
    const audible = isAudible(idx);
    const target = audible ? Math.max(0, (layer.volume / 100) * 0.42 * polyScale) : 0;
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

  const notes = targetSong.notes;
  const startPadSec = 0.06 + introSilenceSec;
  const transpose = engine.transposeSemitones || 0;
  const maybeYield = createFrameBudgetYielder(10);
  const totalNotes = notes.length;

  for (let i = 0; i < totalNotes; i++) {
    if (i > 0 && (i & 63) === 0) {
      const yielded = await maybeYield();
      if (yielded && onProgress) {
        const pct = 7 + Math.round((i / Math.max(1, totalNotes)) * 31);
        onProgress(pct, `Đang dựng nốt âm thanh (${i.toLocaleString()} / ${totalNotes.toLocaleString()})`);
      }
    }
    const note = notes[i];
    if (!isAudible(note.layer)) continue;
    const layer = targetSong.layers[note.layer];
    const dest = layerGains[note.layer];
    if (!layer || !dest) continue;

    const tSec = startPadSec + (note.time / 1000) / rate;
    const holdSec = note.durationMs > 0 ? (note.durationMs / 1000) / rate : 0;
    const sustain = isSustained(note.layer);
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

  if (onProgress) onProgress(40, 'Đang ghép âm thanh');
  let renderPct = 40;
  const estRenderMs = Math.max(800, Math.min(12000, songDurSec * 28));
  const stepMs = 140;
  const pulseTimer = onProgress
    ? setInterval(() => {
        const step = (74 - renderPct) * Math.min(0.18, stepMs / estRenderMs + 0.04);
        renderPct = Math.min(74, renderPct + Math.max(0.4, step));
        onProgress(Math.round(renderPct), 'Đang ghép âm thanh');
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

  if (outroFadeSec > 0 && channels.length > 0 && channels[0].length > 1) {
    const fadeSamples = Math.min(channels[0].length, Math.round(outroFadeSec * renderedBuffer.sampleRate));
    if (fadeSamples > 1) {
      const fadeStart = channels[0].length - fadeSamples;
      for (let ch = 0; ch < channels.length; ch++) {
        const data = channels[ch];
        for (let i = 0; i < fadeSamples; i++) {
          const t = i / (fadeSamples - 1);
          const gain = 0.5 * (1 + Math.cos(Math.PI * t));
          data[fadeStart + i] *= gain;
        }
      }
    }
  }

  return { channels, sampleRate: renderedBuffer.sampleRate };
}

export async function renderSongToAudioBlob(engine, format = 'wav', opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const encodeOffThread = typeof opts.encodeOffThread === 'function' ? opts.encodeOffThread : null;
  const fmt = String(format || 'wav').toLowerCase();

  const ultraMaster = Boolean(opts.ultraMaster);
  const wav32Float = Boolean(opts.wav32Float);
  const targetRate = opts.sampleRate || (ultraMaster ? (fmt === 'wav' && wav32Float ? 96000 : 48000) : undefined);

  const { channels, sampleRate } = await renderSongToStereoPcm(engine, {
    song: opts.song,
    sampleRate: targetRate,
    ultraMaster,
    bodyResonance: Boolean(opts.bodyResonance),
    introSilenceSec: opts.introSilenceSec || 0,
    outroFadeSec: opts.outroFadeSec || 0,
    onProgress
  });

  if (fmt === 'mp3') {
    const kbps = opts.kbps || (ultraMaster ? 320 : 192);
    if (onProgress) onProgress(76, 'Đang lưu tệp MP3');
    const mapPct = onProgress ? (p) => onProgress(76 + Math.round(p * 0.24), 'Đang lưu tệp MP3') : null;
    const buf = encodeOffThread
      ? await encodeOffThread(channels, sampleRate, mapPct)
      : await encodeMp3Channels(channels, sampleRate, { kbps, onProgress: mapPct });
    if (onProgress) onProgress(100, 'Hoàn tất xuất MP3');
    return { blob: new Blob([buf], { type: 'audio/mpeg' }), ext: 'mp3', mime: 'audio/mpeg' };
  }

  if (fmt === 'flac') {
    if (onProgress) onProgress(76, 'Đang lưu tệp FLAC');
    const mapPct = onProgress ? (p) => onProgress(76 + Math.round(p * 0.24), 'Đang lưu tệp FLAC') : null;
    const buf = encodeOffThread
      ? await encodeOffThread(channels, sampleRate, mapPct)
      : encodeFlacChannels16Bit(channels, sampleRate, mapPct);
    if (onProgress) onProgress(100, 'Hoàn tất xuất FLAC');
    return { blob: new Blob([buf], { type: 'audio/flac' }), ext: 'flac', mime: 'audio/flac' };
  }

  const wavLabel = wav32Float
    ? 'Đang lưu tệp WAV chất lượng cao'
    : 'Đang lưu tệp WAV';
  if (onProgress) onProgress(76, wavLabel);
  const mapPct = onProgress ? (p) => onProgress(76 + Math.round(p * 0.24), wavLabel) : null;
  const wavBuffer = encodeOffThread
    ? await encodeOffThread(channels, sampleRate, mapPct)
    : (wav32Float
        ? encodeWavChannels32BitFloat(channels, sampleRate, mapPct)
        : encodeWavChannels16Bit(channels, sampleRate, mapPct));
  if (onProgress) onProgress(100, 'Hoàn tất xuất WAV');
  return { blob: new Blob([wavBuffer], { type: 'audio/wav' }), ext: 'wav', mime: 'audio/wav' };
}

export async function renderSongToWavBlob(engine, opts = {}) {
  const { blob } = await renderSongToAudioBlob(engine, 'wav', opts);
  return blob;
}
