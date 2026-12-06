/**
 * Studio Video Recorder Pro:
 * Composites Theme/Chroma Key + Starfield + Title + Audio Spectrum + Sky Board(s) + Lyrics + Progress
 * at 720p / 1080p / 1440p (2K) 60fps and records Canvas + WebAudio to .webm.
 */

import { SKY_THEMES, VIDEO_RESOLUTIONS, formatTime, getKeyboardLayout } from '../config/skyConstants.js';
import { DEFAULT_ACCENT_RGB } from '../config/palette.js';
import { sanitizeExportBaseName, triggerBlobDownload } from '../parser/skysheetExporter.js';
import { renderSkyBoardToContext } from '../renderer/skyBoardRenderer.js';
import { drawSpectrumBar } from '../renderer/effectsRenderer.js';
import { store } from '../state/store.js';
import { showToast } from '../ui/toast.js';
import { setButtonIconText } from '../ui/icons.js';

function getDimensionsForSettings(ratio, resolutionId) {
  const res = VIDEO_RESOLUTIONS[resolutionId] || VIDEO_RESOLUTIONS['1080p'];
  const shortSide = res.shortSide;
  if (ratio === '9-16') {
    return { width: shortSide, height: Math.round((shortSide * 16) / 9), bitrate: res.bitrate };
  }
  if (ratio === '4-5') {
    return { width: shortSide, height: Math.round((shortSide * 5) / 4), bitrate: res.bitrate };
  }
  return { width: Math.round((shortSide * 16) / 9), height: shortSide, bitrate: res.bitrate };
}

function pickSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm'
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export class VideoRecorder {
  constructor(el, engine, starfield, phoneStudio, countdown, youtubeHud) {
    this.el = el;
    this.engine = engine;
    this.starfield = starfield;
    this.phoneStudio = phoneStudio;
    this.countdown = countdown;
    this.youtubeHud = youtubeHud;

    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.mediaRecorder = null;
    this.chunks = [];
    this.recStartPerf = 0;
    this.videoStream = null;
    this.freqBuf = new Uint8Array(64);

    this.bindEvents();
  }

  bindEvents() {
    if (this.el.phoneRecordWebmBtn) {
      this.el.phoneRecordWebmBtn.addEventListener('click', () => this.toggleRecording());
    }
    if (this.el.freePlayRecBtn) {
      this.el.freePlayRecBtn.addEventListener('click', () => this.toggleRecording());
    }
    if (this.el.recStopBtn) {
      this.el.recStopBtn.addEventListener('click', () => this.stop());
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
    const s = store.getState();
    if (!s.song) {
      showToast('Hãy mở tệp Skysheet .json/.mid trước khi quay video', { type: 'warn' });
      return;
    }
    if (typeof MediaRecorder === 'undefined' || typeof this.canvas.captureStream !== 'function') {
      showToast('Trình duyệt không hỗ trợ ghi hình MediaRecorder', { type: 'error' });
      return;
    }

    const mimeType = pickSupportedMimeType();
    if (!mimeType) {
      showToast('Trình duyệt không hỗ trợ định dạng video/webm', { type: 'error' });
      return;
    }

    const effectiveRatio = s.phoneStudio ? s.phoneRatio : '16-9';
    const dims = getDimensionsForSettings(effectiveRatio, s.videoResolution);
    this.canvas.width = dims.width;
    this.canvas.height = dims.height;
    this.activeRatio = effectiveRatio;

    if (s.phoneStudio) {
      this.youtubeHud.forceHideCursorAndHud();
      document.body.classList.remove('phone-safe-zone-on');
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
    const audioStream = this.engine.getRecordingAudioStream();
    this.videoStream = this.canvas.captureStream(60);

    const tracks = [...this.videoStream.getVideoTracks()];
    if (audioStream) {
      tracks.push(...audioStream.getAudioTracks());
    }
    const combinedStream = new MediaStream(tracks);

    this.chunks = [];
    try {
      this.mediaRecorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: dims.bitrate,
        audioBitsPerSecond: 192_000
      });
    } catch (_) {
      this.mediaRecorder = new MediaRecorder(combinedStream);
    }

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    this.mediaRecorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      this.chunks = [];
      const curState = store.getState();
      const base = sanitizeExportBaseName(curState.sourceFileName, curState.song?.name);
      const outName = `${base}_${this.activeRatio || curState.phoneRatio}_${curState.videoResolution}.webm`;
      triggerBlobDownload(blob, outName);
      const mb = (blob.size / (1024 * 1024)).toFixed(1);
      showToast(`Đã lưu video: ${outName} (${mb} MB)`, { duration: 4000, type: 'success' });

      this.cleanupStream();
      store.setState({ isRecording: false, recordingElapsedSec: 0 }, null);
      this.syncRecordingUI();
      this.phoneStudio.syncDisplayToggles();
    };

    this.mediaRecorder.start(250);
    this.recStartPerf = performance.now();
    store.setState({ isRecording: true, recordingElapsedSec: 0 }, null);
    this.syncRecordingUI();

    if (s.song.isFreePlay) {
      showToast(`Đang quay Đánh tự do (${s.videoResolution}) — Bấm Dừng khi biểu diễn xong`, 3200);
    } else {
      this.engine.pause();
      this.engine.seek(0);
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
      showToast(`Đang quay video ${s.videoResolution} (.webm)...`, 2400);
    }
  }

  stop() {
    if (!store.getState().isRecording) return;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    if (this.engine.isPlaying) {
      this.engine.pause();
      store.emit('playback:state', { isPlaying: false });
    }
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
    const { isRecording } = store.getState();
    if (this.el.recBadge) {
      this.el.recBadge.classList.toggle('hidden', !isRecording);
    }
    if (this.el.phoneRecordWebmBtn) {
      setButtonIconText(
        this.el.phoneRecordWebmBtn,
        isRecording ? 'stop' : 'record',
        isRecording ? 'Dừng & Lưu video' : 'Quay video (.webm)'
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

    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const theme = SKY_THEMES[s.themeId] || SKY_THEMES.night;

    // 1. Theme / Custom Background + Wallpaper + Ambient Dynamic Effects
    const bgTop = s.themeId === 'custom' ? (s.bgCustomTop || theme.bgTop) : theme.bgTop;
    const bgDeep = s.themeId === 'custom' ? (s.bgCustomBottom || theme.bgDeep) : theme.bgDeep;
    const bgMid = s.themeId === 'custom' ? bgTop : theme.bgMid;

    if (!theme.showStars) {
      ctx.fillStyle = theme.bgDeep;
      ctx.fillRect(0, 0, w, h);
    } else {
      const bgGrad = ctx.createRadialGradient(w * 0.5, 0, 10, w * 0.5, h * 0.25, Math.max(w, h) * 0.9);
      bgGrad.addColorStop(0, bgTop);
      bgGrad.addColorStop(0.48, bgMid);
      bgGrad.addColorStop(1, bgDeep);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);
      this.starfield.drawWallpaperToContext?.(ctx, w, h);
      this.starfield.drawToContext(ctx, w, h, perfNow * 0.001);
    }

    const padX = Math.round(w * 0.04);
    let topY = Math.round(h * 0.025);
    const lyricReserve = s.currentLyricText ? Math.round(h * 0.045) : 0;
    const bottomReserve = (s.phoneShowProgress ? Math.round(h * 0.055) : Math.round(h * 0.025)) + lyricReserve;
    const keyLabels = getKeyboardLayout(s.keyboardLayout).labels;

    // 2. Top Title Banner + Audio Spectrum
    if (s.phoneShowTitle) {
      const titleSize = Math.round(Math.min(w * 0.044, h * 0.026));
      const subSize = Math.round(titleSize * 0.58);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = `700 ${titleSize}px "Inter", "Segoe UI", sans-serif`;
      ctx.fillStyle = '#f8fafc';
      ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
      ctx.shadowBlur = 14;
      ctx.fillText(s.song.name, w / 2, topY, w - padX * 2);
      ctx.shadowBlur = 0;

      ctx.font = `500 ${subSize}px "JetBrains Mono", monospace`;
      ctx.fillStyle = 'rgba(203, 213, 225, 0.85)';
      const subLine = s.song.isFreePlay
        ? `Đánh tự do · Tông ${s.song.pitch} · ${s.song.layers[0]?.name || ''}`
        : `BPM: ${s.song.bpm} · Pitch: ${s.song.pitch}`;
      ctx.fillText(subLine, w / 2, topY + titleSize + 8);
      ctx.restore();
      topY += titleSize + subSize + 22;

      if (s.spectrumEnabled && this.engine.getFrequencyData(this.freqBuf)) {
        const specW = Math.min(w * 0.52, 480);
        const specH = Math.max(18, Math.round(h * 0.018));
        drawSpectrumBar(ctx, this.freqBuf, (w - specW) / 2, topY, specW, specH, DEFAULT_ACCENT_RGB);
        topY += specH + 14;
      }
    }

    // 3. Main Board Area
    const stageH = Math.max(200, h - topY - bottomReserve);
    const stageW = w - padX * 2;

    if (s.viewMode === 'merged') {
      const boxH = Math.min(stageH, stageW * 0.72);
      const boxY = topY + (stageH - boxH) / 2;
      this.drawCardContainer(ctx, padX, boxY, stageW, boxH, 'rgba(125, 211, 252, 0.3)', true);
      ctx.save();
      ctx.translate(padX + 18, boxY + 18);
      renderSkyBoardToContext(ctx, stageW - 36, boxH - 36, {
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
        nowPerf: perfNow
      });
      ctx.restore();
    } else {
      const visibleIndices = [];
      for (let i = 0; i < s.song.layers.length; i++) {
        if (!s.phoneHideMuted || this.engine.isLayerAudible(i)) {
          visibleIndices.push(i);
        }
      }
      const cols = visibleIndices.length === 1 ? 1 : Math.max(1, this.phoneStudio.getEffectiveColumnCount());
      const rows = Math.max(1, Math.ceil(visibleIndices.length / cols));
      const gap = Math.round(Math.min(w, h) * 0.018);
      const cardW = (stageW - gap * (cols - 1)) / cols;
      const cardH = Math.min((stageH - gap * (rows - 1)) / rows, cardW * 0.85);
      const totalGridH = cardH * rows + gap * (rows - 1);
      const startGridY = topY + Math.max(0, (stageH - totalGridH) / 2);

      for (let vi = 0; vi < visibleIndices.length; vi++) {
        const lIdx = visibleIndices[vi];
        const layer = s.song.layers[lIdx];
        const r = Math.floor(vi / cols);
        const c = vi % cols;
        const cx = padX + c * (cardW + gap);
        const cy = startGridY + r * (cardH + gap);

        const audible = this.engine.isLayerAudible(lIdx);
        const maps = frameData.interaction.getLayerMaps(lIdx);
        const isSingleOrFree = Boolean(s.song.isFreePlay || visibleIndices.length === 1);
        const hasLiveTouch = maps.liveHolds.size > 0 || maps.manualFlashes.size > 0;
        const active = (Boolean(frameData.layerIsActive[lIdx]) || hasLiveTouch || isSingleOrFree) && audible;

        ctx.save();
        if (!audible) ctx.globalAlpha = 0.28;
        else if (!active) ctx.globalAlpha = 0.56;

        this.drawCardContainer(ctx, cx, cy, cardW, cardH, active ? layer.color : 'rgba(148, 163, 184, 0.2)', active);

        const labelPad = Math.max(12, Math.round(cardW * 0.03));
        const labelSize = Math.max(15, Math.round(cardW * 0.042));
        ctx.font = `700 ${labelSize}px "Inter", sans-serif`;
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const cardTitle = s.song.isFreePlay ? `${layer.name} [${layer.pitch}]` : layer.alias;
        ctx.fillText(cardTitle, cx + labelPad, cy + labelPad * 0.8, cardW - labelPad * 2);

        const headH = labelPad + labelSize + 10;
        ctx.translate(cx + 10, cy + headH);
        renderSkyBoardToContext(ctx, cardW - 20, Math.max(60, cardH - headH - 10), {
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
          nowPerf: perfNow
        });
        ctx.restore();
      }
    }

    // 4. Synchronized .lrc Lyric Line
    if (s.currentLyricText) {
      const lyricSize = Math.round(Math.min(w * 0.032, h * 0.02));
      const lyricY = h - bottomReserve + Math.round(lyricReserve * 0.45);
      ctx.save();
      ctx.font = `600 ${lyricSize}px "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 10;
      ctx.fillText(s.currentLyricText, w / 2, lyricY, w - padX * 2);
      ctx.restore();
    }

    // 5. Optional Mini Progress Bar (or Live Recording Elapsed Badge for Free Play)
    if (s.phoneShowProgress) {
      const barY = h - Math.round(h * 0.032);
      ctx.save();
      if (s.song.isFreePlay) {
        ctx.font = `600 ${Math.max(16, Math.round(w * 0.019))}px "JetBrains Mono", monospace`;
        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`● LIVE · ${formatTime(elapsedSec * 1000)}`, w / 2, barY + 4);
      } else {
        const barW = stageW - 140;
        const pct = s.song.durationMs > 0 ? Math.max(0, Math.min(1, nowMs / s.song.durationMs)) : 0;

        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        this.fillRoundRect(ctx, padX, barY, barW, 8, 4);
        if (pct > 0) {
          const grad = ctx.createLinearGradient(padX, 0, padX + barW, 0);
          grad.addColorStop(0, '#38bdf8');
          grad.addColorStop(0.5, '#c084fc');
          grad.addColorStop(1, '#fde047');
          ctx.fillStyle = grad;
          this.fillRoundRect(ctx, padX, barY, Math.max(8, barW * pct), 8, 4);
        }

        ctx.font = `600 ${Math.max(16, Math.round(w * 0.019))}px "JetBrains Mono", monospace`;
        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${formatTime(nowMs)} / ${formatTime(s.song.durationMs)}`, w - padX, barY + 4);
      }
      ctx.restore();
    }
  }

  drawCardContainer(ctx, x, y, w, h, borderColor, glowing) {
    ctx.save();
    ctx.fillStyle = glowing ? 'rgba(20, 31, 58, 0.90)' : 'rgba(12, 20, 42, 0.76)';
    this.fillRoundRect(ctx, x, y, w, h, 24);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = glowing ? 2.5 : 1.5;
    if (glowing) {
      ctx.shadowColor = borderColor;
      ctx.shadowBlur = 18;
    }
    this.strokeRoundRect(ctx, x, y, w, h, 24);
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
