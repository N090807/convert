/**
 * Studio Video Recorder Pro:
 * Composites Theme/Chroma Key + Wallpaper + Starfield + Title + Audio Spectrum + Sky Board(s)
 * + Multi-pitch badges + Merged legend pills + Lyrics + Progress at 480p / 720p / 1080p / 2K
 * and 30 / 60 fps (zero ctx.shadowBlur, cached gradients, VP8 fast-path for weak devices).
 */

import { SKY_THEMES, VIDEO_RESOLUTIONS, formatTime, getKeyboardLayout } from '../config/skyConstants.js';
import { DEFAULT_ACCENT_RGB } from '../config/palette.js';
import { isSongMultiPitch } from '../audio/instrumentRecommender.js';
import { sanitizeExportBaseName, triggerBlobDownload } from '../parser/skysheetExporter.js';
import { renderSkyBoardToContext } from '../renderer/skyBoardRenderer.js';
import { drawSpectrumBar, getBloomSprite } from '../renderer/effectsRenderer.js';
import { store, getEffectiveViewMode } from '../state/store.js';
import {
  clearCustomIntroImage,
  loadCustomIntroImage,
  saveCustomIntroImage
} from '../state/persistence.js';
import { showToast } from '../ui/toast.js';
import { setButtonIconText } from '../ui/icons.js';
import { taskProgress } from '../ui/taskProgress.js';
import { t } from '../i18n/index.js';
import {
  exportOfflineMp4Master,
  isOfflineMp4Supported,
  probeAudioEncoderConfig,
  probeVideoEncoderConfig
} from './offlineMp4Exporter.js';
import { fixMp4Duration, fixWebmDuration } from './videoContainerFixer.js';

const CANVAS_FONT_SANS = '"Nunito", "SF Pro Rounded", "Segoe UI", system-ui, sans-serif';
const CANVAS_FONT_MONO = '"JetBrains Mono", ui-monospace, monospace';

function toEven(n) {
  return Math.max(2, Math.round(n) & ~1);
}

function getDimensionsForSettings(ratio, resolutionId, isUltra = false) {
  const res = VIDEO_RESOLUTIONS[resolutionId] || VIDEO_RESOLUTIONS['1080p'];
  const shortSide = res.shortSide;
  const bitrate = (isUltra && res.ultraBitrate) ? res.ultraBitrate : res.bitrate;
  if (ratio === '9-16') {
    return { width: toEven(shortSide), height: toEven((shortSide * 16) / 9), bitrate };
  }
  if (ratio === '4-5') {
    return { width: toEven(shortSide), height: toEven((shortSide * 5) / 4), bitrate };
  }
  if (ratio === '1-1') {
    return { width: toEven(shortSide), height: toEven(shortSide), bitrate };
  }
  return { width: toEven((shortSide * 16) / 9), height: toEven(shortSide), bitrate };
}

function pickSupportedMimeType(format = 'mp4', preferFastCodec = false) {
  if (typeof MediaRecorder === 'undefined') return '';
  const mp4Candidates = [
    'video/mp4;codecs=avc1.640034,mp4a.40.2',
    'video/mp4;codecs=avc1.64002a,mp4a.40.2',
    'video/mp4;codecs=av01.0.12M.08,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4'
  ];
  const webmCandidates = preferFastCodec
    ? [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp8',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp9',
      'video/webm'
    ]
    : [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
  const candidates = format === 'mp4'
    ? [...mp4Candidates, ...webmCandidates]
    : [...webmCandidates, ...mp4Candidates];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function fitTextWithEllipsis(ctx, rawText, maxWidth) {
  const text = String(rawText || '');
  if (!text || maxWidth <= 12) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ell = '…';
  const ellW = ctx.measureText(ell).width;
  if (ellW >= maxWidth) return ell;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid)).width + ellW <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, lo).trimEnd()}${ell}`;
}

export class VideoRecorder {
  constructor(el, engine, starfield, phoneStudio, countdown, youtubeHud, actions = null) {
    this.el = el;
    this.engine = engine;
    this.starfield = starfield;
    this.phoneStudio = phoneStudio;
    this.countdown = countdown;
    this.youtubeHud = youtubeHud;
    this.actions = actions;

    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.mediaRecorder = null;
    this.chunks = [];
    this.recStartPerf = 0;
    this.lastCompositePerf = 0;
    this.activeFps = 30;
    this.activeRatio = '9-16';
    this.videoStream = null;
    this.freqBuf = new Uint8Array(256);
    this._bgGradCache = { key: '', grad: null };
    this._progGradCache = { key: '', grad: null };
    this._offlineExporting = false;
    this._liveMode = 'none'; // 'none' | 'webcodecs' | 'mediarecorder'
    this._liveMuxer = null;
    this._liveMuxerTarget = null;
    this._liveVideoEncoder = null;
    this._liveAudioEncoder = null;
    this._liveAudioFrameCursor = 0;
    this._liveVideoFrameCount = 0;
    this._liveLastVideoTsUs = -1;
    this._liveEncoderErr = null;
    this._liveOutExt = 'mp4';
    this._stoppingLive = false;
    this._recStopPerf = 0;
    this._introPlayTimer = 0;
    this._outroStopTimer = 0;
    this._liveIntroSec = 0;
    this._liveIntroStyle = 'slide';
    this._liveOutroStartPerf = 0;
    this._liveOutroDurMs = 2000;
    this._savedMasterVolBeforeOutro = null;

    this.introImg = null;
    this._introObjectUrl = '';

    this.bindEvents();
    store.on('settings:changed', () => this.syncRecordingUI());
    this.syncRecordingUI();
    this.syncIntroImageUI();
  }

  bindEvents() {
    if (this.el.phoneRecordWebmBtn) {
      this.el.phoneRecordWebmBtn.addEventListener('click', () => this.toggleRecording());
    }
    if (this.el.phoneOfflineMp4Btn) {
      this.el.phoneOfflineMp4Btn.addEventListener('click', () => this.exportOfflineMp4());
    }
    if (this.el.phoneThumbnailBtn) {
      this.el.phoneThumbnailBtn.addEventListener('click', () => this.export4kThumbnail());
    }
    if (this.el.phoneIntroImgInput) {
      this.el.phoneIntroImgInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) this.loadIntroImageFile(file);
        e.target.value = '';
      });
    }
    if (this.el.phoneIntroImgClearBtn) {
      this.el.phoneIntroImgClearBtn.addEventListener('click', () => this.clearIntroImage());
    }
    if (this.el.freePlayRecBtn) {
      this.el.freePlayRecBtn.addEventListener('click', () => this.toggleRecording());
    }
    if (this.el.recStopBtn) {
      this.el.recStopBtn.addEventListener('click', () => this.stop());
    }
  }

  syncIntroImageUI() {
    const hasImg = Boolean(this.introImg || store.getState().hasCustomIntroImage);
    if (this.el.phoneIntroImgClearBtn) {
      this.el.phoneIntroImgClearBtn.classList.toggle('hidden', !hasImg);
    }
  }

  _decodeIntroImageFromData(data) {
    return new Promise((resolve) => {
      if (!data) {
        resolve(null);
        return;
      }
      const img = new Image();
      let objectUrl = '';
      img.onload = () => resolve({ img, objectUrl });
      img.onerror = () => {
        if (objectUrl) {
          try { URL.revokeObjectURL(objectUrl); } catch (_) {}
        }
        resolve(null);
      };
      if (data instanceof Blob) {
        objectUrl = URL.createObjectURL(data);
        img.src = objectUrl;
      } else if (typeof data === 'string') {
        img.src = data;
      } else {
        resolve(null);
      }
    });
  }

  async initIntroImage() {
    try {
      const saved = await loadCustomIntroImage();
      if (!saved) {
        store.setState({ hasCustomIntroImage: false }, null);
        this.syncIntroImageUI();
        return;
      }
      const decoded = await this._decodeIntroImageFromData(saved);
      if (decoded && decoded.img) {
        if (this._introObjectUrl) {
          try { URL.revokeObjectURL(this._introObjectUrl); } catch (_) {}
        }
        this.introImg = decoded.img;
        this._introObjectUrl = decoded.objectUrl || '';
        store.setState({ hasCustomIntroImage: true }, null);
      } else {
        store.setState({ hasCustomIntroImage: false }, null);
      }
      this.syncIntroImageUI();
    } catch (_) {
      this.syncIntroImageUI();
    }
  }

  async loadIntroImageFile(file) {
    if (!file || !(file instanceof Blob)) return;
    const decoded = await this._decodeIntroImageFromData(file);
    if (!decoded || !decoded.img) {
      showToast('Không thể đọc tệp ảnh mở đầu này', { type: 'error' });
      return;
    }
    if (this._introObjectUrl) {
      try { URL.revokeObjectURL(this._introObjectUrl); } catch (_) {}
    }
    this.introImg = decoded.img;
    this._introObjectUrl = decoded.objectUrl || '';
    await saveCustomIntroImage(file);
    store.setState({ hasCustomIntroImage: true }, null);
    this.syncIntroImageUI();
    showToast(t('toast.introImgApplied'), { type: 'success', duration: 2800 });
  }

  async clearIntroImage() {
    if (this._introObjectUrl) {
      try { URL.revokeObjectURL(this._introObjectUrl); } catch (_) {}
      this._introObjectUrl = '';
    }
    this.introImg = null;
    await clearCustomIntroImage();
    store.setState({ hasCustomIntroImage: false }, null);
    this.syncIntroImageUI();
    showToast(t('toast.introImgCleared'), { duration: 2200 });
  }

  clearLiveTimers() {
    if (this._introPlayTimer) {
      clearTimeout(this._introPlayTimer);
      this._introPlayTimer = 0;
    }
    if (this._outroStopTimer) {
      clearTimeout(this._outroStopTimer);
      this._outroStopTimer = 0;
    }
  }

  restoreMasterVolumeIfFaded() {
    if (this._savedMasterVolBeforeOutro !== null) {
      const vol = this._savedMasterVolBeforeOutro;
      this._savedMasterVolBeforeOutro = null;
      this.engine.setMasterVolume(vol);
    }
  }

  async _tryStartWebCodecsLiveMp4(dims, targetFps, effectiveBitrate, isUltra) {
    if (!isOfflineMp4Supported()) return false;
    this.engine.initContext();
    if (!this.engine.ctx || typeof this.engine.ctx.createScriptProcessor !== 'function') {
      return false;
    }
    const sampleRate = this.engine.ctx.sampleRate || 48000;
    const [videoSpec, audioSpec] = await Promise.all([
      probeVideoEncoderConfig(dims.width, dims.height, targetFps, effectiveBitrate, true),
      probeAudioEncoderConfig(sampleRate, 2, isUltra)
    ]);
    if (!videoSpec || !audioSpec) return false;

    try {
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
          numberOfChannels: 2,
          sampleRate
        },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset'
      });

      this._liveEncoderErr = null;
      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          try { muxer.addVideoChunk(chunk, meta); } catch (e) { this._liveEncoderErr = e; }
        },
        error: (err) => { this._liveEncoderErr = err; }
      });
      videoEncoder.configure(videoSpec.config);

      const audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try { muxer.addAudioChunk(chunk, meta); } catch (e) { this._liveEncoderErr = e; }
        },
        error: (err) => { this._liveEncoderErr = err; }
      });
      audioEncoder.configure(audioSpec.config);

      this._liveAudioFrameCursor = 0;
      this._liveVideoFrameCount = 0;
      this._liveLastVideoTsUs = -1;
      this._liveMuxer = muxer;
      this._liveMuxerTarget = target;
      this._liveVideoEncoder = videoEncoder;
      this._liveAudioEncoder = audioEncoder;
      this._liveOutExt = 'mp4';

      const tapInfo = this.engine.startLivePcmCapture((left, right, sr) => {
        if (this._liveMode !== 'webcodecs' || !this._liveAudioEncoder || this._liveAudioEncoder.state !== 'configured') {
          return;
        }
        const frames = left.length;
        if (frames <= 0) return;

        // Smooth audio cosine fade-out during Live Outro hold
        if (this._liveOutroStartPerf > 0) {
          const elapsedOutroMs = performance.now() - this._liveOutroStartPerf;
          const durMs = Math.max(200, this._liveOutroDurMs);
          for (let i = 0; i < frames; i++) {
            const sampleT = Math.max(0, Math.min(1, (elapsedOutroMs + (i * 1000) / sr) / durMs));
            const gain = 0.5 * (1 + Math.cos(Math.PI * sampleT));
            left[i] *= gain;
            right[i] *= gain;
          }
        }

        const planar = new Float32Array(frames * 2);
        planar.set(left, 0);
        planar.set(right, frames);
        const tsUs = Math.round((this._liveAudioFrameCursor / sr) * 1_000_000);
        this._liveAudioFrameCursor += frames;

        try {
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate: sr,
            numberOfFrames: frames,
            numberOfChannels: 2,
            timestamp: tsUs,
            data: planar
          });
          this._liveAudioEncoder.encode(audioData);
          audioData.close();
        } catch (err) {
          this._liveEncoderErr = err;
        }
      });

      if (!tapInfo) {
        try { videoEncoder.close(); } catch (_) {}
        try { audioEncoder.close(); } catch (_) {}
        this._liveMuxer = null;
        this._liveMuxerTarget = null;
        this._liveVideoEncoder = null;
        this._liveAudioEncoder = null;
        return false;
      }

      this._liveMode = 'webcodecs';
      return true;
    } catch (_) {
      this.engine.stopLivePcmCapture();
      try { this._liveVideoEncoder?.close(); } catch (_) {}
      try { this._liveAudioEncoder?.close(); } catch (_) {}
      this._liveMuxer = null;
      this._liveMuxerTarget = null;
      this._liveVideoEncoder = null;
      this._liveAudioEncoder = null;
      this._liveMode = 'none';
      return false;
    }
  }

  async _finalizeWebCodecsLiveMp4() {
    this.engine.stopLivePcmCapture();
    const vEnc = this._liveVideoEncoder;
    const aEnc = this._liveAudioEncoder;
    const muxer = this._liveMuxer;
    const target = this._liveMuxerTarget;

    this._liveMode = 'none';
    this._liveVideoEncoder = null;
    this._liveAudioEncoder = null;
    this._liveMuxer = null;
    this._liveMuxerTarget = null;

    try {
      if (vEnc && vEnc.state === 'configured') await vEnc.flush();
    } catch (_) {}
    try {
      if (aEnc && aEnc.state === 'configured') await aEnc.flush();
    } catch (_) {}
    try {
      if (vEnc && vEnc.state !== 'closed') vEnc.close();
    } catch (_) {}
    try {
      if (aEnc && aEnc.state !== 'closed') aEnc.close();
    } catch (_) {}

    try {
      if (muxer && target && this._liveVideoFrameCount > 0) {
        muxer.finalize();
        const blob = new Blob([target.buffer], { type: 'video/mp4' });
        const curState = store.getState();
        const base = sanitizeExportBaseName(curState.song?.name, curState.sourceFileName);
        const outName = `${base}_${this.activeRatio || curState.phoneRatio}_${curState.videoResolution}_${this.activeFps}fps.mp4`;
        triggerBlobDownload(blob, outName);
        const mb = (blob.size / (1024 * 1024)).toFixed(1);
        showToast(`Đã lưu video MP4: ${outName} (${mb} MB)`, { duration: 4200, type: 'success' });
      } else {
        showToast('Video quay quá ngắn, chưa có khung hình để lưu', { type: 'warn' });
      }
    } catch (err) {
      showToast(`Không thể lưu tệp MP4: ${err?.message || err}`, { type: 'error' });
    } finally {
      this._liveOutroStartPerf = 0;
      this._liveIntroSec = 0;
      this._stoppingLive = false;
      this.restoreMasterVolumeIfFaded();
      store.setState({ isRecording: false, recordingElapsedSec: 0 }, null);
      this.syncRecordingUI();
      this.phoneStudio.syncDisplayToggles();
    }
  }

  toggleRecording() {
    if (store.getState().isRecording) {
      this.stop();
    } else {
      this.start();
    }
  }

  async start() {
    let s = store.getState();
    if (!s.song) {
      showToast('Hãy mở tệp Skysheet .json/.mid trước khi quay video', { type: 'warn' });
      return;
    }
    const fmt = s.videoFormat === 'webm' ? 'webm' : 'mp4';
    if (!s.phoneStudio && !s.song.isFreePlay && typeof this.actions?.ensureStyleSelectedForAction === 'function') {
      const picked = await this.actions.ensureStyleSelectedForAction(`Quay video (.${fmt})`);
      if (!picked) return;
      s = store.getState();
    }

    const isUltra = Boolean(s.experimentalMode);
    const targetFps = s.videoFps === 120 ? 120 : (s.videoFps === 60 ? 60 : 30);
    const effectiveRatio = s.phoneStudio ? s.phoneRatio : '16-9';
    const dims = getDimensionsForSettings(effectiveRatio, s.videoResolution, isUltra);
    const fpsMult = targetFps >= 120 ? 1.3 : (targetFps <= 30 ? 0.72 : 1.0);
    const effectiveBitrate = Math.min(90_000_000, Math.round(dims.bitrate * fpsMult));

    const preferFastCodec = !isUltra && (targetFps <= 30 || Boolean(s.speakerSafeMode));
    const canTryWebCodecsLive = fmt === 'mp4' && isOfflineMp4Supported();
    const mimeType = pickSupportedMimeType(fmt, preferFastCodec);
    if (!canTryWebCodecsLive && (typeof MediaRecorder === 'undefined' || typeof this.canvas.captureStream !== 'function' || !mimeType)) {
      showToast('Trình duyệt hiện tại không hỗ trợ quay video trực tiếp', { type: 'error' });
      return;
    }

    this.canvas.width = dims.width;
    this.canvas.height = dims.height;
    this.activeRatio = effectiveRatio;
    this.activeFps = targetFps;
    this.lastCompositePerf = 0;
    this._bgGradCache.key = '';
    this._progGradCache.key = '';
    this._liveIntroSec = (!s.song.isFreePlay && Number(s.videoIntroSec) > 0)
      ? Math.min(5, Math.max(0, Number(s.videoIntroSec)))
      : 0;
    this._liveIntroStyle = s.videoIntroStyle || 'slide';
    this._liveOutroStartPerf = 0;
    this._stoppingLive = false;
    this.clearLiveTimers();

    if (s.phoneStudio) {
      this.youtubeHud.forceHideCursorAndHud();
    }

    const countdownPrompt = s.song.isFreePlay ? 'Chuẩn bị quay Đánh tự do...' : 'Chuẩn bị quay video...';
    const proceeded = await this.countdown.run(s.countdownSec, countdownPrompt);
    if (!proceeded) {
      if (s.phoneStudio) {
        this.phoneStudio.syncDisplayToggles();
        this.youtubeHud.revealHud(true);
      }
      return;
    }

    // Ensure AudioContext exists before tapping recording stream (essential for Free Play before 1st note!)
    this.engine.initContext();

    // Primary path: genuine non-fragmented fast-start MP4 via WebCodecs + mp4-muxer (100% valid duration & uploadable)
    let startedWebCodecs = false;
    if (canTryWebCodecsLive) {
      startedWebCodecs = await this._tryStartWebCodecsLiveMp4(dims, targetFps, effectiveBitrate, isUltra);
    }

    if (!startedWebCodecs) {
      if (typeof MediaRecorder === 'undefined' || typeof this.canvas.captureStream !== 'function' || !mimeType) {
        showToast('Trình duyệt không hỗ trợ định dạng quay video này', { type: 'error' });
        return;
      }
      const isMp4 = mimeType.toLowerCase().includes('mp4');
      const outExt = isMp4 ? 'mp4' : 'webm';
      this._liveOutExt = outExt;
      const audioBitrate = isUltra
        ? 320_000
        : (isMp4 ? 256_000 : (targetFps <= 30 ? 160_000 : 192_000));

      const audioStream = this.engine.getRecordingAudioStream();
      this.videoStream = this.canvas.captureStream(targetFps);

      const tracks = [...this.videoStream.getVideoTracks()];
      if (audioStream) {
        tracks.push(...audioStream.getAudioTracks());
      }
      const combinedStream = new MediaStream(tracks);

      this.chunks = [];
      try {
        this.mediaRecorder = new MediaRecorder(combinedStream, {
          mimeType,
          videoBitsPerSecond: effectiveBitrate,
          audioBitsPerSecond: audioBitrate
        });
      } catch (_) {
        this.mediaRecorder = new MediaRecorder(combinedStream);
      }

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };

      this.mediaRecorder.onstop = async () => {
        const rawType = mimeType || (isMp4 ? 'video/mp4' : 'video/webm');
        const rawBlob = new Blob(this.chunks, { type: rawType });
        this.chunks = [];
        const durationMs = Math.max(200, Math.round((this._recStopPerf || performance.now()) - this.recStartPerf));
        let finalBlob = rawBlob;
        try {
          const rawAb = await rawBlob.arrayBuffer();
          const fixedAb = isMp4
            ? fixMp4Duration(rawAb, durationMs)
            : fixWebmDuration(rawAb, durationMs);
          finalBlob = new Blob([fixedAb], { type: rawType });
        } catch (_) {
          finalBlob = rawBlob;
        }

        const curState = store.getState();
        const base = sanitizeExportBaseName(curState.song?.name, curState.sourceFileName);
        const outName = `${base}_${this.activeRatio || curState.phoneRatio}_${curState.videoResolution}_${this.activeFps}fps.${outExt}`;
        triggerBlobDownload(finalBlob, outName);
        const mb = (finalBlob.size / (1024 * 1024)).toFixed(1);
        showToast(`Đã lưu video: ${outName} (${mb} MB)`, { duration: 4000, type: 'success' });

        this.cleanupStream();
        this._liveMode = 'none';
        this._liveOutroStartPerf = 0;
        this._liveIntroSec = 0;
        this._stoppingLive = false;
        this.restoreMasterVolumeIfFaded();
        store.setState({ isRecording: false, recordingElapsedSec: 0 }, null);
        this.syncRecordingUI();
        this.phoneStudio.syncDisplayToggles();
      };

      this._liveMode = 'mediarecorder';
      this.mediaRecorder.start(targetFps <= 30 ? 400 : 250);
    }

    this.recStartPerf = performance.now();
    this._recStopPerf = 0;
    store.setState({ isRecording: true, recordingElapsedSec: 0 }, null);
    this.syncRecordingUI();

    const resLabel = s.videoResolution === '2160p' ? '4K' : s.videoResolution;
    if (s.song.isFreePlay) {
      showToast(`Đang quay Đánh tự do (${resLabel} · ${targetFps}fps) — Bấm Dừng khi xong`, 3200);
    } else {
      this.engine.pause();
      this.engine.seek(0);
      if (this._liveIntroSec > 0) {
        this._introPlayTimer = setTimeout(() => {
          this._introPlayTimer = 0;
          if (!store.getState().isRecording) return;
          this.engine.seek(0);
          this.engine.play();
          store.emit('playback:state', { isPlaying: true });
        }, Math.round(this._liveIntroSec * 1000));
      } else {
        this.engine.play();
        store.emit('playback:state', { isPlaying: true });
      }
      showToast(`Đang quay video ${resLabel} · ${targetFps}fps...`, 2400);
    }
  }

  async exportOfflineMp4() {
    if (this._offlineExporting) return;
    let s = store.getState();
    if (!s.song) {
      showToast('Hãy mở một bài nhạc trước khi xuất video MP4', { type: 'warn' });
      return;
    }
    if (s.song.isFreePlay) {
      showToast('Đánh tự do chỉ dùng Quay trực tiếp. Muốn xuất video MP4 mượt, hãy mở một bài nhạc có sẵn.', { type: 'warn' });
      return;
    }
    if (!isOfflineMp4Supported()) {
      showToast('Trình duyệt này chưa hỗ trợ xuất MP4 tự động — hãy dùng nút Quay trực tiếp hoặc mở bằng Chrome/Edge mới.', { type: 'error', duration: 4500 });
      return;
    }
    if (!s.phoneStudio && typeof this.actions?.ensureStyleSelectedForAction === 'function') {
      const picked = await this.actions.ensureStyleSelectedForAction('Xuất video MP4 mượt');
      if (!picked) return;
      s = store.getState();
    }
    if (s.isRecording) {
      this.stop();
    }
    if (this.engine.isPlaying) {
      this.engine.pause();
      store.emit('playback:state', { isPlaying: false });
    }

    this._offlineExporting = true;
    if (this.el.phoneOfflineMp4Btn) this.el.phoneOfflineMp4Btn.disabled = true;

    try {
      const resLabel = s.videoResolution === '2160p' ? '4K' : s.videoResolution;
      const fpsLabel = s.videoFps === 120 ? 120 : (s.videoFps === 60 ? 60 : 30);
      const result = await taskProgress.run(
        `Xuất video MP4 mượt (${resLabel} · ${fpsLabel}fps)`,
        (update) => exportOfflineMp4Master({
          engine: this.engine,
          videoRecorder: this,
          song: s.song,
          state: s,
          onProgress: (pct, detail) => update(pct, detail)
        }),
        { detail: 'Đang chuẩn bị video...', initialPct: 3 }
      );

      const base = sanitizeExportBaseName(s.song.name, s.sourceFileName);
      const outName = `${base}_${result.ratio}_${s.videoResolution}_${result.fps}fps.mp4`;
      triggerBlobDownload(result.blob, outName);
      const mb = (result.blob.size / (1024 * 1024)).toFixed(1);
      showToast(
        `Đã lưu video MP4: ${outName} (${mb} MB · ${result.width}x${result.height})`,
        { type: 'success', duration: 5000 }
      );
    } catch (err) {
      showToast(`Không thể xuất video MP4: ${err?.message || err}`, { type: 'error', duration: 4500 });
    } finally {
      this._offlineExporting = false;
      if (this.el.phoneOfflineMp4Btn) this.el.phoneOfflineMp4Btn.disabled = false;
    }
  }

  handleSongEndedWhileRecording() {
    const s = store.getState();
    if (!s.isRecording || this._stoppingLive || this._liveOutroStartPerf > 0) return false;
    this.clearLiveTimers();
    if (s.videoOutroEnabled !== false) {
      this._liveOutroStartPerf = performance.now();
      this._liveOutroDurMs = 2000;
      if (this._liveMode === 'mediarecorder' && this.engine.ctx && this.engine.masterGain) {
        this._savedMasterVolBeforeOutro = this.engine.masterVolume;
        try {
          const now = this.engine.ctx.currentTime;
          this.engine.masterGain.gain.cancelScheduledValues(now);
          this.engine.masterGain.gain.setValueAtTime(this.engine.masterVolume, now);
          this.engine.masterGain.gain.linearRampToValueAtTime(0.0001, now + 1.95);
        } catch (_) {}
      }
      this._outroStopTimer = setTimeout(() => {
        this._outroStopTimer = 0;
        this.stop();
      }, 2050);
    } else {
      this._outroStopTimer = setTimeout(() => {
        this._outroStopTimer = 0;
        this.stop();
      }, 900);
    }
    return true;
  }

  stop() {
    if (!store.getState().isRecording || this._stoppingLive) return;
    this._stoppingLive = true;
    this._recStopPerf = performance.now();
    this.clearLiveTimers();

    if (this.engine.isPlaying) {
      this.engine.pause();
      store.emit('playback:state', { isPlaying: false });
    }

    if (this._liveMode === 'webcodecs') {
      this._finalizeWebCodecsLiveMp4();
      return;
    }

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    } else {
      this._stoppingLive = false;
      this.restoreMasterVolumeIfFaded();
      store.setState({ isRecording: false, recordingElapsedSec: 0 }, null);
      this.syncRecordingUI();
    }
  }

  async export4kThumbnail() {
    const s = store.getState();
    if (!s.song) {
      showToast('Hãy mở một bài nhạc trước khi chụp ảnh bìa', { type: 'warn' });
      return;
    }
    const effectiveRatio = s.phoneStudio ? s.phoneRatio : '16-9';
    const dims = getDimensionsForSettings(effectiveRatio, '2160p', true);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = dims.width;
    thumbCanvas.height = dims.height;
    const tCtx = thumbCanvas.getContext('2d', { alpha: false });
    if (!tCtx) {
      showToast('Không thể tạo ảnh bìa 4K trên thiết bị này', { type: 'error' });
      return;
    }

    const tSec = performance.now() * 0.001;
    this.drawIntroPoster(tCtx, dims.width, dims.height, s, tSec, { zoomScale: 1.02, alpha: 1 });

    const blob = await new Promise((resolve) => {
      thumbCanvas.toBlob((b) => resolve(b), 'image/png');
    });
    if (!blob) {
      showToast('Không thể lưu ảnh bìa 4K', { type: 'error' });
      return;
    }
    const base = sanitizeExportBaseName(s.song.name, s.sourceFileName);
    const outName = `${base}_thumbnail_4K.png`;
    triggerBlobDownload(blob, outName);
    showToast(`${t('toast.thumbnailSaved')}: ${outName}`, { type: 'success', duration: 3600 });
  }

  cleanupStream() {
    if (this.videoStream) {
      for (const t of this.videoStream.getTracks()) {
        try { t.stop(); } catch (_) {}
      }
      this.videoStream = null;
    }
  }

  syncRecordingUI() {
    const { isRecording, videoFormat } = store.getState();
    const fmtLabel = videoFormat === 'webm' ? '.webm' : '.mp4';
    if (this.el.recBadge) {
      this.el.recBadge.classList.toggle('hidden', !isRecording);
    }
    if (this.el.phoneRecordWebmBtn) {
      setButtonIconText(
        this.el.phoneRecordWebmBtn,
        isRecording ? 'stop' : 'record',
        isRecording ? 'Dừng & Lưu video' : `Quay trực tiếp (${fmtLabel})`
      );
      this.el.phoneRecordWebmBtn.classList.toggle('recording-active', isRecording);
    }
    if (this.el.freePlayRecBtn) {
      setButtonIconText(
        this.el.freePlayRecBtn,
        isRecording ? 'stop' : 'record',
        isRecording ? 'Dừng & Lưu video' : 'Quay video'
      );
      this.el.freePlayRecBtn.classList.toggle('recording-active', isRecording);
    }
  }

  getCachedBgGradient(ctx, w, h, bgTop, bgMid, bgDeep) {
    const key = `${w}|${h}|${bgTop}|${bgMid}|${bgDeep}`;
    if (this._bgGradCache.key !== key || !this._bgGradCache.grad) {
      const grad = ctx.createRadialGradient(w * 0.5, 0, 10, w * 0.5, h * 0.25, Math.max(w, h) * 0.9);
      grad.addColorStop(0, bgTop);
      grad.addColorStop(0.48, bgMid);
      grad.addColorStop(1, bgDeep);
      this._bgGradCache.key = key;
      this._bgGradCache.grad = grad;
    }
    return this._bgGradCache.grad;
  }

  getCachedProgressGradient(ctx, padX, barW) {
    const key = `${padX}|${barW}`;
    if (this._progGradCache.key !== key || !this._progGradCache.grad) {
      const grad = ctx.createLinearGradient(padX, 0, padX + barW, 0);
      grad.addColorStop(0, '#38bdf8');
      grad.addColorStop(0.5, '#c084fc');
      grad.addColorStop(1, '#fde047');
      this._progGradCache.key = key;
      this._progGradCache.grad = grad;
    }
    return this._progGradCache.grad;
  }

  renderCompositeFrame(perfNow, nowMs, frameData) {
    const s = store.getState();
    if (!s.isRecording || !s.song) return;

    const elapsedSec = Math.floor((perfNow - this.recStartPerf) / 1000);
    if (elapsedSec !== s.recordingElapsedSec) {
      store.setState({ recordingElapsedSec: elapsedSec }, null);
      if (this.el.recBadgeText) {
        this.el.recBadgeText.textContent = `REC ${formatTime(elapsedSec * 1000)}`;
      }
    }

    // Cadence throttle for 30fps or 60fps live recording
    const minFrameGapMs = this.activeFps <= 30 ? 30 : (this.activeFps <= 60 ? 14 : 6);
    if (this.lastCompositePerf > 0 && (perfNow - this.lastCompositePerf) < minFrameGapMs) {
      return;
    }
    this.lastCompositePerf = perfNow;

    const recElapsedMs = Math.max(0, perfNow - this.recStartPerf);
    const introProgress = this._liveIntroSec > 0
      ? Math.max(0, Math.min(1, recElapsedMs / (this._liveIntroSec * 1000)))
      : 1;
    const outroProgress = this._liveOutroStartPerf > 0
      ? Math.max(0, Math.min(1, (perfNow - this._liveOutroStartPerf) / Math.max(200, this._liveOutroDurMs)))
      : 0;

    this.drawCompositeScene(this.ctx, this.canvas.width, this.canvas.height, perfNow, nowMs, frameData, {
      elapsedSec,
      introProgress,
      introStyle: this._liveIntroStyle,
      outroProgress
    });

    if (
      this._liveMode === 'webcodecs' &&
      this._liveVideoEncoder &&
      this._liveVideoEncoder.state === 'configured' &&
      !this._stoppingLive &&
      this._liveVideoEncoder.encodeQueueSize < 6
    ) {
      const tsUs = Math.max(this._liveLastVideoTsUs + 1, Math.round(recElapsedMs * 1000));
      const frameDurUs = Math.round(1_000_000 / Math.max(1, this.activeFps));
      const keyInterval = Math.max(15, this.activeFps * 2);
      try {
        const vFrame = new VideoFrame(this.canvas, {
          timestamp: tsUs,
          duration: frameDurUs
        });
        this._liveVideoEncoder.encode(vFrame, {
          keyFrame: this._liveVideoFrameCount === 0 || (this._liveVideoFrameCount % keyInterval) === 0
        });
        vFrame.close();
        this._liveLastVideoTsUs = tsUs;
        this._liveVideoFrameCount++;
      } catch (err) {
        this._liveEncoderErr = err;
      }
    }
  }

  drawIntroPoster(ctx, w, h, s, tSec, { zoomScale = 1.0, alpha = 1.0 } = {}) {
    if (alpha <= 0.005) return;
    const theme = SKY_THEMES[s.themeId] || SKY_THEMES.night;
    const minDim = Math.min(w, h);
    const fontScale = Math.max(0.75, Math.min(1.4, (Number(s.phoneFontScale) || 100) / 100));

    ctx.save();
    ctx.globalAlpha = ctx.globalAlpha * Math.max(0, Math.min(1, alpha));

    // 1. Intro Backdrop: custom Intro image (cover-cropped with subtle Ken Burns zoom) or current wallpaper + starfield
    if (this.introImg && this.introImg.naturalWidth > 0 && this.introImg.naturalHeight > 0) {
      const iw = this.introImg.naturalWidth;
      const ih = this.introImg.naturalHeight;
      const baseScale = Math.max(w / iw, h / ih) * zoomScale;
      const dw = iw * baseScale;
      const dh = ih * baseScale;
      ctx.drawImage(this.introImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
    } else {
      const bgTop = s.themeId === 'custom' ? (s.bgCustomTop || theme.bgTop) : theme.bgTop;
      const bgDeep = s.themeId === 'custom' ? (s.bgCustomBottom || theme.bgDeep) : theme.bgDeep;
      const bgMid = s.themeId === 'custom' ? bgTop : theme.bgMid;
      ctx.fillStyle = this.getCachedBgGradient(ctx, w, h, bgTop, bgMid, bgDeep);
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(zoomScale, zoomScale);
      ctx.translate(-w * 0.5, -h * 0.5);
      this.starfield.drawWallpaperToContext?.(ctx, w, h, tSec);
      ctx.restore();
      if (theme.showStars) {
        this.starfield.drawToContext(ctx, w, h, tSec);
      }
    }

    // 2. Soft dark vignette for crisp title readability on any image
    const vig = ctx.createRadialGradient(w * 0.5, h * 0.48, minDim * 0.08, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    vig.addColorStop(0, 'rgba(5, 10, 26, 0.34)');
    vig.addColorStop(0.65, 'rgba(5, 10, 26, 0.58)');
    vig.addColorStop(1, 'rgba(3, 7, 18, 0.82)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    // 3. Decorative Sky Diamond-Circle Star Emblem
    const emblemY = h * 0.41;
    const emblemR = Math.max(16, Math.round(minDim * 0.042));
    const glowSprite = getBloomSprite(DEFAULT_ACCENT_RGB);
    if (glowSprite) {
      const gR = emblemR * 2.8;
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = prevA * 0.45;
      ctx.drawImage(glowSprite, w * 0.5 - gR, emblemY - gR, gR * 2, gR * 2);
      ctx.globalAlpha = prevA;
    }
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.92)';
    ctx.lineWidth = Math.max(2, Math.round(emblemR * 0.08));
    ctx.beginPath();
    ctx.moveTo(w * 0.5, emblemY - emblemR);
    ctx.lineTo(w * 0.5 + emblemR, emblemY);
    ctx.lineTo(w * 0.5, emblemY + emblemR);
    ctx.lineTo(w * 0.5 - emblemR, emblemY);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w * 0.5, emblemY, emblemR / Math.SQRT2, 0, Math.PI * 2);
    ctx.stroke();

    // 4. Song Title + Luminous Divider + Metadata Subtitle
    const maxTextW = w * 0.84;
    const titleSize = Math.max(24, Math.round(Math.min(w * 0.072, h * 0.056) * fontScale));
    const subSize = Math.max(13, Math.round(titleSize * 0.42));
    const titleY = emblemY + emblemR + Math.round(minDim * 0.045);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `800 ${titleSize}px ${CANVAS_FONT_SANS}`;
    const titleText = fitTextWithEllipsis(ctx, s.song?.name || 'Sky Music', maxTextW);
    ctx.fillStyle = 'rgba(2, 6, 20, 0.72)';
    ctx.fillText(titleText, w * 0.5, titleY + Math.max(3, Math.round(titleSize * 0.07)));
    ctx.fillStyle = '#ffffff';
    ctx.fillText(titleText, w * 0.5, titleY);

    const divY = titleY + titleSize + Math.round(titleSize * 0.42);
    const divW = Math.min(maxTextW * 0.42, Math.max(90, Math.round(minDim * 0.24)));
    const divGrad = ctx.createLinearGradient(w * 0.5 - divW * 0.5, divY, w * 0.5 + divW * 0.5, divY);
    divGrad.addColorStop(0, 'rgba(125, 211, 252, 0)');
    divGrad.addColorStop(0.5, 'rgba(186, 230, 253, 0.92)');
    divGrad.addColorStop(1, 'rgba(125, 211, 252, 0)');
    ctx.fillStyle = divGrad;
    ctx.fillRect(w * 0.5 - divW * 0.5, divY, divW, Math.max(2, Math.round(minDim * 0.003)));

    const customSub = (s.phoneCustomSubtitle || '').trim();
    const baseSub = s.song?.isFreePlay
      ? `${s.song.layers?.[0]?.name || 'Piano'} · ${s.song.pitch || 'C'}`
      : `${s.song?.bpm || 120} BPM · ${s.song?.pitch || 'C'} · ${s.song?.layers?.length || 1} layers`;
    const subStr = customSub ? `${baseSub} · ${customSub}` : baseSub;
    ctx.font = `600 ${subSize}px ${CANVAS_FONT_MONO}`;
    const subText = fitTextWithEllipsis(ctx, subStr, maxTextW);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
    ctx.fillText(subText, w * 0.5, divY + Math.round(subSize * 0.85));

    ctx.restore();
  }

  drawStarlightTransitionSweep(ctx, w, h, tr) {
    if (tr <= 0 || tr >= 1) return;
    const minDim = Math.min(w, h);
    const sweepAlpha = Math.sin(tr * Math.PI);
    const starSprite = getBloomSprite(DEFAULT_ACCENT_RGB);
    ctx.save();
    for (let i = 0; i < 28; i++) {
      const seed = (i * 0.6180339887) % 1;
      const lane = (i + 0.5) / 28;
      const x = w * (tr * 1.35 - 0.18 + (seed - 0.5) * 0.28);
      const y = h * (lane * 0.92 + 0.04 + Math.sin(i * 2.1 + tr * 5) * 0.03);
      const r = Math.max(2.2, minDim * (0.0035 + (i % 4) * 0.0018));
      const a = sweepAlpha * (0.45 + 0.55 * ((i % 3) / 2));
      if (starSprite) {
        const gR = r * 4.5;
        ctx.globalAlpha = a * 0.65;
        ctx.drawImage(starSprite, x - gR, y - gR, gR * 2, gR * 2);
      }
      ctx.globalAlpha = a;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawCompositeScene(ctx, w, h, perfNow, nowMs, frameData, extraOpts = {}) {
    const s = store.getState();
    if (!s.song) return;

    const introProgress = extraOpts.introProgress !== undefined ? extraOpts.introProgress : 1;
    const introStyle = extraOpts.introStyle || s.videoIntroStyle || 'slide';
    const outroProgress = extraOpts.outroProgress !== undefined ? extraOpts.outroProgress : 0;
    const tSec = perfNow * 0.001;

    // Pure hold phase of Intro (0 .. 0.52): only render Intro Poster (saves GPU/CPU!)
    if (introProgress >= 0 && introProgress <= 0.52) {
      const zoomScale = 1.0 + (introProgress / 0.52) * 0.05;
      this.drawIntroPoster(ctx, w, h, s, tSec, { zoomScale, alpha: 1 });
      return;
    }

    const inIntroReveal = introProgress > 0.52 && introProgress < 1;
    const introTr = inIntroReveal ? (introProgress - 0.52) / 0.48 : 1;
    const introEase = introTr < 0.5
      ? 4 * introTr * introTr * introTr
      : 1 - Math.pow(-2 * introTr + 2, 3) / 2;

    const minDim = Math.min(w, h);
    const ultraFx = Boolean(s.experimentalMode && s.expHdrBloom);
    const constellationEnabled = Boolean(s.experimentalMode && s.expConstellation);
    const ambientGlowEnabled = Boolean(s.experimentalMode && s.expAmbientGlow);
    const theme = SKY_THEMES[s.themeId] || SKY_THEMES.night;
    const fontScale = Math.max(0.75, Math.min(1.4, (Number(s.phoneFontScale) || 100) / 100));
    const boardScale = Math.max(0.8, Math.min(1.15, (Number(s.phoneBoardScale) || 100) / 100));
    const customSub = (s.phoneCustomSubtitle || '').trim();
    const multiPitch = isSongMultiPitch(s.song);
    const lyricText = extraOpts.lyricTextOverride !== undefined ? extraOpts.lyricTextOverride : s.currentLyricText;
    const elapsedSec = extraOpts.elapsedSec ?? Math.floor(tSec);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    if (inIntroReveal && introStyle === 'focus') {
      const sceneScale = 1.06 - 0.06 * introEase;
      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(sceneScale, sceneScale);
      ctx.translate(-w * 0.5, -h * 0.5);
    } else if (inIntroReveal && introStyle === 'slide') {
      ctx.translate(0, Math.round((1 - introEase) * h * 0.055));
    }

    // 1. Theme / Custom Background + Wallpaper + Ambient Dynamic Effects
    const bgTop = s.themeId === 'custom' ? (s.bgCustomTop || theme.bgTop) : theme.bgTop;
    const bgDeep = s.themeId === 'custom' ? (s.bgCustomBottom || theme.bgDeep) : theme.bgDeep;
    const bgMid = s.themeId === 'custom' ? bgTop : theme.bgMid;

    if (!theme.showStars) {
      ctx.fillStyle = theme.bgDeep;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = this.getCachedBgGradient(ctx, w, h, bgTop, bgMid, bgDeep);
      ctx.fillRect(0, 0, w, h);
      this.starfield.drawWallpaperToContext?.(ctx, w, h, tSec);
      if (extraOpts.stepDtSec > 0 && typeof this.starfield.drawEffect === 'function') {
        this.starfield.drawEffect(ctx, w, h, tSec, extraOpts.stepDtSec);
      } else {
        this.starfield.drawToContext(ctx, w, h, tSec);
      }
    }

    // Stage-wide dynamic ambient glow reacting to dominant active instrument
    if (ambientGlowEnabled && theme.showStars) {
      let glowRgb = null;
      if (frameData.mergedNotes && frameData.mergedNotes.length > 0) {
        for (let i = 0; i < frameData.mergedNotes.length; i++) {
          if (frameData.mergedNotes[i].dtMs <= 0) {
            glowRgb = frameData.mergedNotes[i].layer?.rgb || DEFAULT_ACCENT_RGB;
            break;
          }
        }
      }
      if (!glowRgb && frameData.layerIsActive) {
        for (let i = 0; i < s.song.layers.length; i++) {
          if (frameData.layerIsActive[i]) {
            glowRgb = s.song.layers[i]?.rgb || DEFAULT_ACCENT_RGB;
            break;
          }
        }
      }
      if (glowRgb) {
        const stageSprite = getBloomSprite(glowRgb);
        if (stageSprite) {
          const glowR = Math.max(w, h) * 0.52;
          const prevA = ctx.globalAlpha;
          ctx.globalAlpha = prevA * 0.16;
          ctx.drawImage(stageSprite, w * 0.5 - glowR, h * 0.54 - glowR, glowR * 2, glowR * 2);
          ctx.globalAlpha = prevA;
        }
      }
    }

    const basePadX = Math.max(14, Math.round(w * 0.04));
    const stageW = Math.min(w - 16, Math.round((w - basePadX * 2) * boardScale));
    const stageX = Math.round((w - stageW) / 2);
    let topY = Math.round(h * 0.026);
    const lyricReserve = lyricText ? Math.round(h * 0.048 * Math.min(1.2, fontScale)) : 0;
    const bottomReserve = (s.phoneShowProgress ? Math.round(h * 0.056) : Math.round(h * 0.026)) + lyricReserve;
    const keyLabels = getKeyboardLayout(s.keyboardLayout).labels;

    // 2. Top Title Banner + Audio Spectrum (zero shadowBlur)
    if (s.phoneShowTitle) {
      const titleSize = Math.max(16, Math.round(Math.min(w * 0.044, h * 0.027) * fontScale));
      const subSize = Math.max(11, Math.round(titleSize * 0.54));
      const maxTextW = w - basePadX * 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = `800 ${titleSize}px ${CANVAS_FONT_SANS}`;
      const titleText = fitTextWithEllipsis(ctx, s.song.name, maxTextW);
      // Fast 2-pass subtle drop shadow instead of slow ctx.shadowBlur
      ctx.fillStyle = 'rgba(4, 10, 26, 0.65)';
      ctx.fillText(titleText, w / 2, topY + Math.max(2, Math.round(titleSize * 0.06)));
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(titleText, w / 2, topY);

      ctx.font = `500 ${subSize}px ${CANVAS_FONT_MONO}`;
      ctx.fillStyle = 'rgba(203, 213, 225, 0.88)';
      const baseSub = s.song.isFreePlay
        ? `Đánh tự do · Tông ${s.song.pitch} · ${s.song.layers[0]?.name || ''}`
        : `BPM: ${s.song.bpm} · Pitch: ${s.song.pitch} · ${s.song.layers.length} layers`;
      const rawSub = customSub ? `${baseSub} · ${customSub}` : baseSub;
      const subText = fitTextWithEllipsis(ctx, rawSub, maxTextW);
      ctx.fillText(subText, w / 2, topY + titleSize + Math.max(6, Math.round(titleSize * 0.22)));
      ctx.restore();
      topY += titleSize + subSize + Math.round(titleSize * 0.56);

      const activeFreq = extraOpts.freqBuf || (s.spectrumEnabled && this.engine.getFrequencyData(this.freqBuf) ? this.freqBuf : null);
      if (s.spectrumEnabled && activeFreq) {
        const specW = Math.min(w * 0.58, ultraFx ? 680 : 480);
        const specH = Math.max(14, Math.round(h * (ultraFx ? 0.022 : 0.017)));
        drawSpectrumBar(ctx, activeFreq, (w - specW) / 2, topY, specW, specH, DEFAULT_ACCENT_RGB, ultraFx);
        topY += specH + 12;
      }
    }

    // 3. Main Board Area
    const stageH = Math.max(160, h - topY - bottomReserve);

    if (getEffectiveViewMode(s) === 'merged') {
      const audibleIndices = [];
      for (let i = 0; i < s.song.layers.length; i++) {
        if (!s.phoneHideMuted || this.engine.isLayerAudible(i)) {
          audibleIndices.push(i);
        }
      }
      const chipSize = Math.max(11, Math.round(minDim * 0.019 * fontScale));
      const legendH = audibleIndices.length > 0 ? Math.min(Math.round(stageH * 0.22), chipSize * 3.8 + 20) : 0;
      const boardAvailH = Math.max(120, stageH - legendH);
      const boxH = Math.min(boardAvailH, stageW * 0.7);
      const boxW = Math.min(stageW, Math.round(boxH / 0.56));
      const boxX = Math.round((w - boxW) / 2);
      const totalBlockH = boxH + (legendH > 0 ? legendH : 0);
      const boxY = topY + Math.max(0, Math.round((stageH - totalBlockH) / 2));
      const innerPad = Math.max(10, Math.round(minDim * 0.018));

      this.drawCardContainer(ctx, boxX, boxY, boxW, boxH, 'rgba(125, 211, 252, 0.45)', true, minDim);
      ctx.save();
      ctx.translate(boxX + innerPad, boxY + innerPad);
      renderSkyBoardToContext(ctx, boxW - innerPad * 2, boxH - innerPad * 2, {
        notesWindow: frameData.mergedNotes,
        showApproach: s.showApproach,
        approachWindowMs: frameData.approachScaled,
        hitFadeMs: frameData.hitScaled,
        mergedMode: true,
        singleLayerColor: '#7dd3fc',
        manualFlashes: frameData.interaction.mergedManualFlashes,
        liveHolds: frameData.interaction.mergedLiveHolds,
        globalSustain: s.globalSustainEnabled,
        showKeyLabels: s.showKeyLabels,
        keyLabels,
        particlesEnabled: s.particlesEnabled,
        ultraFx,
        liteMode: false,
        constellationEnabled,
        ambientGlowEnabled,
        nowPerf: perfNow
      });
      ctx.restore();

      if (audibleIndices.length > 0) {
        this.drawMergedLegendPills(
          ctx,
          s.song,
          audibleIndices,
          frameData.layerIsActive,
          stageX,
          boxY + boxH + 14,
          stageW,
          chipSize,
          multiPitch
        );
      }
    } else {
      const allVisibleIndices = [];
      for (let i = 0; i < s.song.layers.length; i++) {
        if (!s.phoneHideMuted || this.engine.isLayerAudible(i)) {
          allVisibleIndices.push(i);
        }
      }
      const cols = allVisibleIndices.length <= 1 ? 1 : Math.max(1, this.phoneStudio.getEffectiveColumnCount());
      const maxRows = (s.phoneRatio === '9-16' || s.phoneRatio === '4-5') ? 4 : 3;
      const maxCards = Math.max(1, cols * maxRows);

      let visibleIndices = allVisibleIndices;
      let hiddenOverflowCount = 0;
      if (allVisibleIndices.length > maxCards) {
        // Stable readable cap: prioritize currently active layers + layers with highest note counts, then preserve ascending order
        const ranked = allVisibleIndices.map((lIdx) => {
          const maps = frameData.interaction.getLayerMaps(lIdx);
          const isAct = Boolean(frameData.layerIsActive[lIdx]) || maps.liveHolds.size > 0 || maps.manualFlashes.size > 0;
          const noteScore = s.song.layers[lIdx]?.noteCount || 0;
          return { lIdx, score: (isAct ? 1e7 : 0) + noteScore };
        });
        ranked.sort((a, b) => b.score - a.score || a.lIdx - b.lIdx);
        visibleIndices = ranked.slice(0, maxCards).map((r) => r.lIdx).sort((a, b) => a - b);
        hiddenOverflowCount = allVisibleIndices.length - visibleIndices.length;
      }

      const rows = Math.max(1, Math.ceil(visibleIndices.length / cols));
      const gap = Math.max(6, Math.round(minDim * (rows >= 4 ? 0.011 : 0.016) / boardScale));
      const cardW = (stageW - gap * (cols - 1)) / cols;
      const cardH = Math.min((stageH - gap * (rows - 1)) / rows, cardW * 0.84);
      const totalGridH = cardH * rows + gap * (rows - 1);
      const startGridY = topY + Math.max(0, (stageH - totalGridH) / 2);

      for (let vi = 0; vi < visibleIndices.length; vi++) {
        const lIdx = visibleIndices[vi];
        const layer = s.song.layers[lIdx];
        const r = Math.floor(vi / cols);
        const c = vi % cols;
        const cx = stageX + c * (cardW + gap);
        const cy = startGridY + r * (cardH + gap);

        const audible = this.engine.isLayerAudible(lIdx);
        const maps = frameData.interaction.getLayerMaps(lIdx);
        const isSingleOrFree = Boolean(s.song.isFreePlay || visibleIndices.length === 1);
        const hasLiveTouch = maps.liveHolds.size > 0 || maps.manualFlashes.size > 0;
        const active = (Boolean(frameData.layerIsActive[lIdx]) || hasLiveTouch || isSingleOrFree) && audible;

        ctx.save();
        if (!audible) ctx.globalAlpha = 0.28;
        else if (!active) ctx.globalAlpha = 0.58;

        this.drawCardContainer(ctx, cx, cy, cardW, cardH, active ? layer.color : 'rgba(148, 163, 184, 0.24)', active, cardW);

        const compactCard = cardH < 130;
        const labelPad = Math.max(compactCard ? 5 : 8, Math.round(Math.min(cardW, cardH) * 0.045));
        const labelSize = Math.max(
          compactCard ? 9 : 11,
          Math.min(Math.round(cardH * 0.14), Math.round(cardW * 0.044 * fontScale))
        );
        const showPitchBadge = Boolean(layer.pitched !== false && (multiPitch || s.song.isFreePlay));
        let badgeReserve = 0;

        if (showPitchBadge) {
          const pFont = Math.max(8, Math.round(labelSize * 0.72));
          ctx.font = `600 ${pFont}px ${CANVAS_FONT_MONO}`;
          const pText = layer.pitch || s.song.pitch || 'C';
          const pW = Math.ceil(ctx.measureText(pText).width) + Math.round(pFont * 1.15);
          const pH = Math.round(pFont * 1.45);
          const pX = cx + cardW - labelPad - pW;
          const pY = cy + Math.round(labelPad * 0.72) + Math.round((labelSize - pH) * 0.5);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
          this.fillRoundRect(ctx, pX, pY, pW, pH, pH / 2);
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
          ctx.lineWidth = 1;
          this.strokeRoundRect(ctx, pX, pY, pW, pH, pH / 2);
          ctx.fillStyle = '#bae6fd';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(pText, pX + pW / 2, pY + pH / 2 + 0.5);
          badgeReserve = pW + 8;
        }

        ctx.font = `700 ${labelSize}px ${CANVAS_FONT_SANS}`;
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const dotR = Math.max(2.5, Math.round(labelSize * 0.24));
        const titleY = cy + Math.round(labelPad * 0.72);
        ctx.beginPath();
        ctx.arc(cx + labelPad + dotR, titleY + labelSize * 0.54, dotR, 0, Math.PI * 2);
        ctx.fillStyle = layer.color;
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        const textStartX = cx + labelPad + dotR * 2 + Math.max(4, Math.round(dotR * 1.35));
        const maxLabelW = cardW - (textStartX - cx) - labelPad - badgeReserve;
        const cardTitle = fitTextWithEllipsis(ctx, layer.alias || layer.name, maxLabelW);
        ctx.fillText(cardTitle, textStartX, titleY);

        const headH = Math.round(labelPad * 0.9) + labelSize + Math.max(4, Math.round(labelSize * 0.22));
        const sideInset = Math.max(4, Math.round(cardW * 0.018));
        const boardH = Math.max(18, cardH - headH - sideInset);
        ctx.translate(cx + sideInset, cy + headH);
        renderSkyBoardToContext(ctx, cardW - sideInset * 2, boardH, {
          notesWindow: frameData.perLayerNotes[lIdx],
          showApproach: s.showApproach,
          approachWindowMs: frameData.approachScaled,
          hitFadeMs: frameData.hitScaled,
          mergedMode: false,
          singleLayerColor: layer.color,
          singleLayerRgb: layer.rgb,
          manualFlashes: maps.manualFlashes,
          liveHolds: maps.liveHolds,
          globalSustain: s.globalSustainEnabled,
          showKeyLabels: s.showKeyLabels,
          keyLabels,
          boardShape: layer.boardShape,
          adaptBoardShape: s.adaptBoardShape,
          maxKeyUsed: layer.maxKeyUsed,
          particlesEnabled: s.particlesEnabled,
          ultraFx,
          liteMode: false,
          constellationEnabled,
          ambientGlowEnabled,
          nowPerf: perfNow
        });
        ctx.restore();
      }

      if (hiddenOverflowCount > 0) {
        const pillText = `+${hiddenOverflowCount} layers`;
        const pillFont = Math.max(11, Math.round(minDim * 0.014 * fontScale));
        ctx.save();
        ctx.font = `600 ${pillFont}px ${CANVAS_FONT_MONO}`;
        const tw = ctx.measureText(pillText).width;
        const pw = tw + pillFont * 1.3;
        const ph = pillFont * 1.7;
        const px = stageX + stageW - pw;
        const py = Math.min(topY + stageH - ph, startGridY + totalGridH + 6);
        ctx.fillStyle = 'rgba(10, 17, 36, 0.78)';
        this.fillRoundRect(ctx, px, py, pw, ph, ph / 2);
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
        ctx.lineWidth = 1;
        this.strokeRoundRect(ctx, px, py, pw, ph, ph / 2);
        ctx.fillStyle = '#bae6fd';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pillText, px + pw / 2, py + ph / 2 + 0.5);
        ctx.restore();
      }
    }

    // 4. Synchronized .lrc Lyric Line (soft pill backdrop, zero shadowBlur)
    if (lyricText) {
      const lyricSize = Math.max(12, Math.round(Math.min(w * 0.031, h * 0.02) * fontScale));
      const lyricY = h - bottomReserve + Math.round(lyricReserve * 0.48);
      ctx.save();
      ctx.font = `700 ${lyricSize}px ${CANVAS_FONT_SANS}`;
      const maxLyricW = w - basePadX * 2 - 24;
      const lineText = fitTextWithEllipsis(ctx, lyricText, maxLyricW);
      const tw = ctx.measureText(lineText).width;
      const pillPadX = Math.round(lyricSize * 0.85);
      const pillH = Math.round(lyricSize * 1.65);
      ctx.fillStyle = 'rgba(5, 10, 24, 0.64)';
      this.fillRoundRect(ctx, w / 2 - tw / 2 - pillPadX, lyricY - pillH / 2, tw + pillPadX * 2, pillH, pillH / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(lineText, w / 2, lyricY + 0.5);
      ctx.restore();
    }

    // 5. Optional Mini Progress Bar (or Live Recording Elapsed Badge for Free Play)
    if (s.phoneShowProgress) {
      const barY = h - Math.round(h * 0.032);
      const timeFontSize = Math.max(11, Math.round(minDim * 0.021 * Math.min(1.2, fontScale)));
      ctx.save();
      ctx.font = `600 ${timeFontSize}px ${CANVAS_FONT_MONO}`;
      if (s.song.isFreePlay) {
        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`● LIVE · ${formatTime(elapsedSec * 1000)}`, w / 2, barY + 3);
      } else {
        const timeText = `${formatTime(nowMs)} / ${formatTime(s.song.durationMs)}`;
        const timeReserve = Math.ceil(ctx.measureText('00:00 / 00:00').width) + 16;
        const barW = Math.max(80, w - basePadX * 2 - timeReserve);
        const barH = Math.max(5, Math.round(minDim * 0.0075));
        const pct = s.song.durationMs > 0 ? Math.max(0, Math.min(1, nowMs / s.song.durationMs)) : 0;

        ctx.fillStyle = 'rgba(148, 163, 184, 0.24)';
        this.fillRoundRect(ctx, basePadX, barY, barW, barH, barH / 2);
        if (pct > 0) {
          ctx.fillStyle = this.getCachedProgressGradient(ctx, basePadX, barW);
          this.fillRoundRect(ctx, basePadX, barY, Math.max(barH, barW * pct), barH, barH / 2);
        }

        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(timeText, w - basePadX, barY + barH / 2 + 0.5);
      }
      ctx.restore();
    }

    ctx.restore();

    // 6. Intro Reveal Transition Overlay (slide / starlight / focus)
    if (inIntroReveal) {
      if (introStyle === 'slide') {
        const slideOffsetY = -Math.round(introEase * h);
        ctx.save();
        ctx.translate(0, slideOffsetY);
        this.drawIntroPoster(ctx, w, h, s, tSec, { zoomScale: 1.05 + introEase * 0.03, alpha: 1 });
        // Luminous horizon edge on bottom of sliding curtain
        const edgeY = h - 3;
        const edgeGrad = ctx.createLinearGradient(0, edgeY, w, edgeY);
        edgeGrad.addColorStop(0, 'rgba(125, 211, 252, 0)');
        edgeGrad.addColorStop(0.5, 'rgba(186, 230, 253, 0.85)');
        edgeGrad.addColorStop(1, 'rgba(125, 211, 252, 0)');
        ctx.fillStyle = edgeGrad;
        ctx.fillRect(0, edgeY, w, 3);
        ctx.restore();
      } else if (introStyle === 'starlight') {
        this.drawIntroPoster(ctx, w, h, s, tSec, { zoomScale: 1.05 + introEase * 0.04, alpha: 1 - introEase });
        this.drawStarlightTransitionSweep(ctx, w, h, introTr);
      } else {
        // 'focus' rack-focus smooth zoom & soft glow handoff
        this.drawIntroPoster(ctx, w, h, s, tSec, { zoomScale: 1.05 + introEase * 0.1, alpha: 1 - introEase });
        const flashAlpha = Math.sin(introTr * Math.PI) * 0.14;
        if (flashAlpha > 0.005) {
          ctx.fillStyle = `rgba(224, 242, 254, ${flashAlpha.toFixed(3)})`;
          ctx.fillRect(0, 0, w, h);
        }
      }
    }

    // 7. Smooth Cinematic Outro Fade-Out Curtain
    if (outroProgress > 0) {
      const fade = Math.max(0, Math.min(1, outroProgress * outroProgress * (3 - 2 * outroProgress)));
      ctx.fillStyle = `rgba(4, 8, 20, ${fade.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  drawMergedLegendPills(ctx, song, indices, layerIsActive, areaX, startY, areaW, fontSize, multiPitch) {
    const shown = indices.slice(0, 8);
    ctx.save();
    ctx.font = `700 ${fontSize}px ${CANVAS_FONT_SANS}`;
    const pillH = Math.round(fontSize * 1.85);
    const padX = Math.round(fontSize * 0.72);
    const dotR = Math.max(3, Math.round(fontSize * 0.28));
    const gap = Math.max(6, Math.round(fontSize * 0.5));

    // Measure pills & pack into max 2 centered rows
    const pills = shown.map((lIdx) => {
      const l = song.layers[lIdx];
      const suffix = multiPitch && l.pitched !== false ? ` [${l.pitch}]` : '';
      const label = fitTextWithEllipsis(ctx, `${l.alias || l.name}${suffix}`, Math.min(260, areaW * 0.44));
      const width = padX * 2 + dotR * 2 + 7 + Math.ceil(ctx.measureText(label).width);
      return { lIdx, layer: l, label, width };
    });

    const rows = [[]];
    let curRowW = 0;
    for (const p of pills) {
      const nextW = curRowW === 0 ? p.width : curRowW + gap + p.width;
      if (nextW > areaW && rows[rows.length - 1].length > 0 && rows.length < 2) {
        rows.push([p]);
        curRowW = p.width;
      } else {
        rows[rows.length - 1].push(p);
        curRowW = nextW;
      }
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    rows.forEach((row, rIdx) => {
      const rowTotalW = row.reduce((acc, p) => acc + p.width, 0) + gap * Math.max(0, row.length - 1);
      let x = areaX + Math.round((areaW - rowTotalW) / 2);
      const y = startY + rIdx * (pillH + gap);
      for (const p of row) {
        const isActive = Boolean(layerIsActive[p.lIdx]);
        ctx.fillStyle = isActive ? 'rgba(24, 38, 72, 0.92)' : 'rgba(12, 20, 42, 0.72)';
        this.fillRoundRect(ctx, x, y, p.width, pillH, pillH / 2);
        ctx.strokeStyle = isActive ? p.layer.color : 'rgba(148, 163, 184, 0.26)';
        ctx.lineWidth = isActive ? 1.8 : 1;
        this.strokeRoundRect(ctx, x, y, p.width, pillH, pillH / 2);

        ctx.beginPath();
        ctx.arc(x + padX + dotR, y + pillH / 2, dotR, 0, Math.PI * 2);
        ctx.fillStyle = p.layer.color;
        ctx.fill();

        ctx.fillStyle = isActive ? '#f8fafc' : 'rgba(203, 213, 225, 0.84)';
        ctx.fillText(p.label, x + padX + dotR * 2 + 7, y + pillH / 2 + 0.5);
        x += p.width + gap;
      }
    });
    ctx.restore();
  }

  drawCardContainer(ctx, x, y, w, h, borderColor, glowing, refDim = 600) {
    const radius = Math.max(12, Math.min(24, Math.round(refDim * 0.032)));
    ctx.save();
    ctx.fillStyle = glowing ? 'rgba(18, 29, 56, 0.88)' : 'rgba(11, 19, 40, 0.76)';
    this.fillRoundRect(ctx, x, y, w, h, radius);

    // Subtle bottom inner depth shading
    const depthH = Math.max(8, Math.round(h * 0.14));
    ctx.fillStyle = 'rgba(2, 6, 18, 0.24)';
    this.fillRoundRect(ctx, x + 2, y + h - depthH - 1, Math.max(4, w - 4), depthH, Math.max(4, radius - 2));

    // Top crystal specular inner rim highlight matching web glass cards
    ctx.beginPath();
    ctx.moveTo(x + radius * 0.85, y + 1.5);
    ctx.lineTo(x + w - radius * 0.85, y + 1.5);
    ctx.strokeStyle = glowing ? 'rgba(255, 255, 255, 0.28)' : 'rgba(226, 232, 240, 0.14)';
    ctx.lineWidth = glowing ? 1.5 : 1;
    ctx.lineCap = 'round';
    ctx.stroke();

    if (glowing) {
      // Fast alpha outer halo (zero ctx.shadowBlur CPU stall)
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = prevAlpha * 0.22;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 6.5;
      this.strokeRoundRect(ctx, x, y, w, h, radius);
      ctx.globalAlpha = prevAlpha;
    }
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = glowing ? 2.2 : 1.4;
    this.strokeRoundRect(ctx, x, y, w, h, radius);
    ctx.restore();
  }

  fillRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }

  strokeRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
  }
}
