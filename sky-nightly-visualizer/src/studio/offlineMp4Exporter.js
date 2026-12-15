/**
 * Deterministic Offline Frame-by-Frame MP4 Master Exporter (WebCodecs + mp4-muxer):
 * - Zero dropped frames guaranteed at up to 4K UHD (2160p) @ 60 / 120 fps (up to 80 Mbps H.264/AV1)
 * - OfflineAudioContext 48 kHz master stereo render -> AAC / Opus track
 * - Frame-accurate PCM-derived 256-pt Radix-2 FFT spectrum & audio-reactive background pulse
 * - Lazy-loads `mp4-muxer` on demand so initial page bundle stays lightweight
 */

import {
  APPROACH_MS,
  HIT_FADE_MS,
  ACTIVITY_LOOKBACK_MS,
  ACTIVITY_LOOKAHEAD_MS,
  VIDEO_RESOLUTIONS
} from '../config/skyConstants.js';
import { renderSongToStereoPcm } from '../audio/wavExporter.js';
import { findActiveLyric } from '../parser/midiStyleMeta.js';

const AUDIO_START_PAD_SEC = 0.06;
const FFT_SIZE = 256;
const FFT_HALF = FFT_SIZE >> 1;

// Precomputed Hann window & bit-reversal table for zero-GC 256-pt FFT
const HANN_WIN = new Float32Array(FFT_SIZE);
const BIT_REV = new Uint16Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANN_WIN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  let x = i;
  let r = 0;
  for (let b = 0; b < 8; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  BIT_REV[i] = r;
}

const fftRe = new Float32Array(FFT_SIZE);
const fftIm = new Float32Array(FFT_SIZE);

/**
 * Compute smoothed 128-bin Uint8 magnitude spectrum + normalized bass/mid level from stereo PCM.
 */
function computePcmSpectrum(chL, chR, startSample, outFreqBuf) {
  const len = chL.length;
  for (let i = 0; i < FFT_SIZE; i++) {
    const idx = startSample + i;
    const mono = (idx >= 0 && idx < len)
      ? (chR ? (chL[idx] + chR[idx]) * 0.5 : chL[idx])
      : 0;
    const rev = BIT_REV[i];
    fftRe[rev] = mono * HANN_WIN[i];
    fftIm[rev] = 0;
  }

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const angStep = (-2 * Math.PI) / size;
    for (let start = 0; start < FFT_SIZE; start += size) {
      for (let k = 0; k < half; k++) {
        const ang = angStep * k;
        const wr = Math.cos(ang);
        const wi = Math.sin(ang);
        const i1 = start + k;
        const i2 = i1 + half;
        const tr = wr * fftRe[i2] - wi * fftIm[i2];
        const ti = wr * fftIm[i2] + wi * fftRe[i2];
        fftRe[i2] = fftRe[i1] - tr;
        fftIm[i2] = fftIm[i1] - ti;
        fftRe[i1] += tr;
        fftIm[i1] += ti;
      }
    }
  }

  let lowSum = 0;
  const invN = 1 / (FFT_SIZE * 0.5);
  for (let b = 0; b < FFT_HALF; b++) {
    const mag = Math.hypot(fftRe[b], fftIm[b]) * invN;
    const db = 20 * Math.log10(Math.max(1e-6, mag));
    const norm = Math.max(0, Math.min(1, (db + 84) / 66));
    const targetByte = Math.round(norm * 255);
    const smoothed = Math.round(outFreqBuf[b] * 0.58 + targetByte * 0.42);
    outFreqBuf[b] = smoothed;
    if (b < 24) lowSum += smoothed;
  }
  return Math.max(0, Math.min(1, lowSum / (24 * 210)));
}

function toEven(n) {
  return Math.max(2, Math.round(n) & ~1);
}

function computeOfflineDimensions(ratio, resolutionId, isUltra) {
  const res = VIDEO_RESOLUTIONS[resolutionId] || VIDEO_RESOLUTIONS['1080p'];
  const shortSide = res.shortSide;
  const baseBitrate = (isUltra && res.ultraBitrate) ? res.ultraBitrate : res.bitrate;
  if (ratio === '9-16') {
    return { width: toEven(shortSide), height: toEven((shortSide * 16) / 9), bitrate: baseBitrate };
  }
  if (ratio === '4-5') {
    return { width: toEven(shortSide), height: toEven((shortSide * 5) / 4), bitrate: baseBitrate };
  }
  if (ratio === '1-1') {
    return { width: toEven(shortSide), height: toEven(shortSide), bitrate: baseBitrate };
  }
  return { width: toEven((shortSide * 16) / 9), height: toEven(shortSide), bitrate: baseBitrate };
}

export function isOfflineMp4Supported() {
  return (
    typeof VideoEncoder === 'function' &&
    typeof AudioEncoder === 'function' &&
    typeof VideoFrame === 'function' &&
    typeof AudioData === 'function'
  );
}

export async function probeVideoEncoderConfig(width, height, fps, targetBitrate, preferRealtime = false) {
  const isHighLoad = (width * height) >= (2560 * 1440) || fps >= 120;
  // Prioritize universally uploadable H.264 (AVC) ahead of AV1/VP9 so YouTube/TikTok/Facebook/CapCut accept all files
  const codecs = isHighLoad
    ? [
      { codec: 'avc1.640034', muxerCodec: 'avc', label: 'H.264 High L5.2' },
      { codec: 'avc1.640033', muxerCodec: 'avc', label: 'H.264 High L5.1' },
      { codec: 'avc1.640032', muxerCodec: 'avc', label: 'H.264 High L5.0' },
      { codec: 'avc1.4d0034', muxerCodec: 'avc', label: 'H.264 Main L5.2' },
      { codec: 'avc1.4d002a', muxerCodec: 'avc', label: 'H.264 Main L4.2' },
      { codec: 'avc1.42e02a', muxerCodec: 'avc', label: 'H.264 Baseline L4.2' },
      { codec: 'av01.0.12M.08', muxerCodec: 'av1', label: 'AV1 Main' },
      { codec: 'vp09.00.50.08', muxerCodec: 'vp9', label: 'VP9' }
    ]
    : [
      { codec: 'avc1.640033', muxerCodec: 'avc', label: 'H.264 High L5.1' },
      { codec: 'avc1.64002a', muxerCodec: 'avc', label: 'H.264 High L4.2' },
      { codec: 'avc1.640034', muxerCodec: 'avc', label: 'H.264 High L5.2' },
      { codec: 'avc1.4d002a', muxerCodec: 'avc', label: 'H.264 Main L4.2' },
      { codec: 'avc1.42e02a', muxerCodec: 'avc', label: 'H.264 Baseline L4.2' },
      { codec: 'av01.0.08M.08', muxerCodec: 'av1', label: 'AV1 Main' },
      { codec: 'vp09.00.41.08', muxerCodec: 'vp9', label: 'VP9' }
    ];

  const bitrateTiers = [
    targetBitrate,
    Math.min(targetBitrate, 36_000_000),
    Math.min(targetBitrate, 18_000_000)
  ].filter((v, idx, arr) => arr.indexOf(v) === idx);

  const hwModes = ['prefer-hardware', 'no-preference'];

  for (const entry of codecs) {
    for (const hw of hwModes) {
      for (const bitrate of bitrateTiers) {
        const cfg = {
          codec: entry.codec,
          width,
          height,
          bitrate,
          framerate: fps,
          hardwareAcceleration: hw,
          latencyMode: preferRealtime ? 'realtime' : 'quality'
        };
        if (entry.muxerCodec === 'avc') {
          cfg.avc = { format: 'avc' };
        }
        try {
          const check = await VideoEncoder.isConfigSupported(cfg);
          if (check && check.supported) {
            const finalConfig = { ...cfg, ...(check.config || {}) };
            if (entry.muxerCodec === 'avc') {
              // Ensure Chromium never strips avcC extradata format
              finalConfig.avc = { format: 'avc' };
            }
            return { config: finalConfig, muxerCodec: entry.muxerCodec, label: entry.label };
          }
        } catch (_) {}
      }
    }
  }
  return null;
}

export async function probeAudioEncoderConfig(sampleRate, numberOfChannels, ultraAudio) {
  const candidates = [
    { codec: 'mp4a.40.2', muxerCodec: 'aac', bitrate: ultraAudio ? 320_000 : 256_000, label: 'AAC' },
    { codec: 'mp4a.40.2', muxerCodec: 'aac', bitrate: 192_000, label: 'AAC' },
    { codec: 'mp4a.40.2', muxerCodec: 'aac', bitrate: 128_000, label: 'AAC' },
    { codec: 'opus', muxerCodec: 'opus', bitrate: 256_000, label: 'Opus' },
    { codec: 'opus', muxerCodec: 'opus', bitrate: 160_000, label: 'Opus' }
  ];
  for (const entry of candidates) {
    const cfg = {
      codec: entry.codec,
      sampleRate,
      numberOfChannels,
      bitrate: entry.bitrate
    };
    try {
      const check = await AudioEncoder.isConfigSupported(cfg);
      if (check && check.supported) {
        return { config: { ...cfg, ...(check.config || {}) }, muxerCodec: entry.muxerCodec, label: entry.label };
      }
    } catch (_) {}
  }
  return null;
}

function createEmptyInteractionStub() {
  const emptyMaps = { manualFlashes: new Map(), liveHolds: new Map() };
  return {
    mergedManualFlashes: emptyMaps.manualFlashes,
    mergedLiveHolds: emptyMaps.liveHolds,
    getLayerMaps: () => emptyMaps
  };
}

/**
 * Render an entire Skysheet song deterministically frame-by-frame into a crisp .MP4 file.
 */
export async function exportOfflineMp4Master({
  engine,
  videoRecorder,
  song,
  state,
  onProgress = null,
  shouldCancel = null
}) {
  if (!isOfflineMp4Supported()) {
    throw new Error('Trình duyệt hiện tại chưa hỗ trợ xuất video MP4 tự động. Hãy dùng Chrome hoặc Edge bản mới.');
  }
  if (!song || song.isFreePlay) {
    throw new Error('Xuất video MP4 mượt chỉ dùng cho bài nhạc đã tải.');
  }

  const isUltra = Boolean(state.experimentalMode);
  const ultraAudio = Boolean(state.experimentalMode && state.expAudioMaster);
  const bodyResonance = Boolean(state.experimentalMode && state.expBodyResonance);
  const introSec = (!song.isFreePlay && Number(state.videoIntroSec) > 0)
    ? Math.min(5, Math.max(0, Number(state.videoIntroSec)))
    : 0;
  const introStyle = state.videoIntroStyle || 'slide';
  const outroFadeSec = state.videoOutroEnabled !== false ? 2.0 : 0;
  const targetFps = state.videoFps === 120 ? 120 : (state.videoFps === 60 ? 60 : 30);
  const effectiveRatio = state.phoneStudio ? state.phoneRatio : '16-9';
  const dims = computeOfflineDimensions(effectiveRatio, state.videoResolution, isUltra);
  const fpsBitrateMult = targetFps >= 120 ? 1.3 : (targetFps <= 30 ? 0.72 : 1.0);
  const targetBitrate = Math.min(90_000_000, Math.round(dims.bitrate * fpsBitrateMult));

  if (onProgress) onProgress(2, `Đang chuẩn bị video ${dims.width}x${dims.height} (${targetFps}fps)`);

  const videoSpec = await probeVideoEncoderConfig(dims.width, dims.height, targetFps, targetBitrate, false);
  if (!videoSpec) {
    throw new Error(`Máy hiện tại chưa hỗ trợ xuất video cỡ ${dims.width}x${dims.height} ở mức ${targetFps}fps. Hãy thử chọn độ phân giải hoặc FPS thấp hơn.`);
  }

  // 1. Render master 48 kHz stereo PCM audio offline (0% -> 24%)
  const pcmRes = await renderSongToStereoPcm(engine, {
    song,
    sampleRate: 48000,
    ultraMaster: ultraAudio,
    bodyResonance,
    introSilenceSec: introSec,
    outroFadeSec,
    onProgress: (pct, detail) => {
      if (onProgress) {
        onProgress(Math.min(24, Math.round(3 + (pct / 100) * 21)), detail || 'Đang tạo âm thanh cho video');
      }
    }
  });

  if (shouldCancel?.()) throw new Error('Đã hủy xuất video MP4.');

  const chL = pcmRes.channels[0];
  const chR = pcmRes.channels[1] || pcmRes.channels[0];
  const sampleRate = pcmRes.sampleRate || 48000;
  const numChannels = pcmRes.channels.length >= 2 ? 2 : 1;
  const totalAudioFrames = chL.length;
  const totalDurationSec = Math.max(0.5, totalAudioFrames / sampleRate);

  const audioSpec = await probeAudioEncoderConfig(sampleRate, numChannels, ultraAudio);
  if (!audioSpec) {
    throw new Error('Trình duyệt không hỗ trợ tạo phần tiếng cho tệp MP4.');
  }

  if (onProgress) onProgress(26, 'Đang chuẩn bị tạo tệp MP4...');
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: videoSpec.muxerCodec,
      width: dims.width,
      height: dims.height,
      frameRate: targetFps
    },
    audio: {
      codec: audioSpec.muxerCodec,
      numberOfChannels: numChannels,
      sampleRate
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset'
  });

  let encoderErr = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => { encoderErr = err; }
  });
  videoEncoder.configure(videoSpec.config);

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => { encoderErr = err; }
  });
  audioEncoder.configure(audioSpec.config);

  // 2. Encode audio track completely (26% -> 34%)
  if (onProgress) onProgress(27, 'Đang xử lý phần tiếng...');
  const chunkFrames = 1024;
  const planarBuf = new Float32Array(chunkFrames * numChannels);
  let lastYield = performance.now();

  for (let offset = 0; offset < totalAudioFrames; offset += chunkFrames) {
    if (encoderErr) throw encoderErr;
    if (shouldCancel?.()) {
      videoEncoder.close();
      audioEncoder.close();
      throw new Error('Đã hủy xuất video MP4.');
    }
    const count = Math.min(chunkFrames, totalAudioFrames - offset);
    const dataBuf = count === chunkFrames ? planarBuf : new Float32Array(count * numChannels);
    dataBuf.set(chL.subarray(offset, offset + count), 0);
    if (numChannels === 2) {
      dataBuf.set(chR.subarray(offset, offset + count), count);
    }
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: count,
      numberOfChannels: numChannels,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: dataBuf
    });
    audioEncoder.encode(audioData);
    audioData.close();

    if (audioEncoder.encodeQueueSize > 24) {
      await new Promise((r) => setTimeout(r, 2));
    }
    if ((performance.now() - lastYield) > 16) {
      lastYield = performance.now();
      if (onProgress) {
        const aPct = 27 + Math.round((offset / totalAudioFrames) * 7);
        onProgress(aPct, 'Đang xử lý phần tiếng...');
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await audioEncoder.flush();
  audioEncoder.close();

  // 3. Render video deterministically frame-by-frame (34% -> 96%)
  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = dims.width;
  renderCanvas.height = dims.height;
  const renderCtx = renderCanvas.getContext('2d', { alpha: false });
  if (!renderCtx) {
    videoEncoder.close();
    throw new Error('Không thể tạo khung vẽ video trên thiết bị này.');
  }

  const totalVideoFrames = Math.max(1, Math.ceil(totalDurationSec * targetFps));
  const rate = engine.playbackRate || 1.0;
  const approachScaled = APPROACH_MS * rate;
  const hitScaled = HIT_FADE_MS * rate;
  const notes = song.notes;
  const layerCount = song.layers.length;
  const perLayerNotes = Array.from({ length: layerCount }, () => []);
  const mergedNotes = [];
  const layerIsActive = new Uint8Array(layerCount);
  const noteEntryPool = [];
  const interactionStub = createEmptyInteractionStub();
  const pcmFreqBuf = new Uint8Array(FFT_HALF);
  const frameDurationUs = Math.round(1_000_000 / targetFps);
  const stepDtSec = 1 / targetFps;
  const keyFrameInterval = targetFps * 2;
  const constellationLookback = (state.experimentalMode && state.expConstellation)
    ? Math.max(hitScaled, 620 * rate)
    : hitScaled;
  const sustainLookback = Math.max(
    constellationLookback,
    ACTIVITY_LOOKBACK_MS * rate,
    (song.maxNoteDurationMs || 0) + 120
  );

  let noteScanStart = 0;
  let lastProgressUpdate = performance.now();

  try {
    for (let f = 0; f < totalVideoFrames; f++) {
      if (encoderErr) throw encoderErr;
      if (shouldCancel?.()) {
        throw new Error('Đã hủy xuất video MP4.');
      }

      const tSec = f / targetFps;
      const nowSongMs = (tSec - AUDIO_START_PAD_SEC - introSec) * 1000 * rate;
      const simPerfMs = tSec * 1000;
      const introProgress = introSec > 0 ? Math.max(0, Math.min(1, tSec / introSec)) : 1;
      const outroProgress = (outroFadeSec > 0 && tSec > totalDurationSec - outroFadeSec)
        ? Math.max(0, Math.min(1, (tSec - (totalDurationSec - outroFadeSec)) / outroFadeSec))
        : 0;

      // Audio-reactive spectrum & background beat directly from offline master PCM
      const samplePos = Math.max(0, Math.floor(tSec * sampleRate) - (FFT_SIZE >> 1));
      const audioLevel = computePcmSpectrum(chL, numChannels === 2 ? chR : null, samplePos, pcmFreqBuf);
      videoRecorder.starfield?.setAudioLevel?.(audioLevel);

      // Build note window for this exact deterministic timestamp
      const minT = nowSongMs - sustainLookback;
      const maxT = nowSongMs + Math.max(approachScaled, ACTIVITY_LOOKAHEAD_MS * rate);
      while (noteScanStart < notes.length && notes[noteScanStart].time < minT) {
        noteScanStart++;
      }

      for (let l = 0; l < layerCount; l++) perLayerNotes[l].length = 0;
      mergedNotes.length = 0;
      layerIsActive.fill(0);
      let entryIdx = 0;

      for (let i = noteScanStart; i < notes.length && notes[i].time <= maxT; i++) {
        const n = notes[i];
        const layer = song.layers[n.layer];
        if (!layer || !layer.visible) continue;
        const dtMs = n.time - nowSongMs;
        const isCurrentlyHeld =
          engine.globalSustainEnabled &&
          layer.sustainEnabled &&
          n.isHeld &&
          dtMs <= 0 &&
          (-dtMs) <= n.durationMs;

        if (
          isCurrentlyHeld ||
          (dtMs >= -ACTIVITY_LOOKBACK_MS * rate && dtMs <= ACTIVITY_LOOKAHEAD_MS * rate)
        ) {
          layerIsActive[n.layer] = 1;
        }
        if (isCurrentlyHeld || (dtMs >= -constellationLookback && dtMs <= approachScaled)) {
          let entry = noteEntryPool[entryIdx];
          if (!entry) {
            entry = { note: null, dtMs: 0, layer: null };
            noteEntryPool[entryIdx] = entry;
          }
          entryIdx++;
          entry.note = n;
          entry.dtMs = dtMs;
          entry.layer = layer;
          perLayerNotes[n.layer].push(entry);
          if (engine.isLayerAudible(n.layer)) {
            mergedNotes.push(entry);
          }
        }
      }

      const lyricLine = (state.lyrics && state.lyrics.length > 0 && nowSongMs >= 0)
        ? findActiveLyric(state.lyrics, nowSongMs)
        : '';

      videoRecorder.drawCompositeScene(
        renderCtx,
        dims.width,
        dims.height,
        simPerfMs,
        Math.max(0, nowSongMs),
        {
          perLayerNotes,
          mergedNotes,
          layerIsActive,
          approachScaled,
          hitScaled,
          interaction: interactionStub
        },
        {
          freqBuf: pcmFreqBuf,
          stepDtSec,
          lyricTextOverride: lyricLine,
          introProgress,
          introStyle,
          outroProgress
        }
      );

      const vFrame = new VideoFrame(renderCanvas, {
        timestamp: Math.round((f / targetFps) * 1_000_000),
        duration: frameDurationUs
      });
      videoEncoder.encode(vFrame, { keyFrame: f === 0 || (f % keyFrameInterval) === 0 });
      vFrame.close();

      while (videoEncoder.encodeQueueSize > 10) {
        if (encoderErr) throw encoderErr;
        await new Promise((r) => setTimeout(r, 4));
      }

      const nowP = performance.now();
      if ((nowP - lastProgressUpdate) > 45 || f === totalVideoFrames - 1) {
        lastProgressUpdate = nowP;
        if (onProgress) {
          const pct = 34 + Math.round(((f + 1) / totalVideoFrames) * 62);
          onProgress(pct, `Đang vẽ khung hình ${(f + 1).toLocaleString()} / ${totalVideoFrames.toLocaleString()}`);
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (onProgress) onProgress(97, 'Đang lưu tệp MP4...');
    await videoEncoder.flush();
    if (encoderErr) throw encoderErr;
    muxer.finalize();
  } finally {
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch (_) {}
    videoRecorder.starfield?.setAudioLevel?.(0);
  }

  if (onProgress) onProgress(100, 'Hoàn tất');
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  return {
    blob,
    ext: 'mp4',
    width: dims.width,
    height: dims.height,
    fps: targetFps,
    ratio: effectiveRatio,
    codecLabel: `${videoSpec.label} + ${audioSpec.label}`
  };
}
