/**
 * Practice Studio Controller:
 * Dedicated per-layer practice workspace featuring an upcoming chord-frame strip,
 * large interactive Sky board with QWERTY hints, Wait-for-Note & Rhythm modes,
 * live accuracy/streak grading, and direct click-to-jump chord navigation.
 */

import { getKeyboardLayout } from '../config/skyConstants.js';
import { store } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { renderSkyBoard, resolveBoardGridLayout } from '../renderer/skyBoardRenderer.js';
import { renderPracticeStrip, hitTestPracticeStrip } from '../renderer/practiceStripRenderer.js';
import {
  buildChordFrames,
  findFrameIndexAtOrAfter,
  PracticeSession
} from './practiceSession.js';
import { showToast } from '../ui/toast.js';

const DEFAULT_FEEDBACK_TEXT = 'Đánh ngay các phím đang sáng (Y..P / H..; / N../ hoặc chạm mặt đàn)';

export class PracticeStudioController {
  constructor(el, engine, interaction, actions) {
    this.el = el;
    this.engine = engine;
    this.interaction = interaction;
    this.actions = actions;

    this.active = false;
    this.layerIdx = -1;
    this.mode = 'wait';
    this.selfPlay = true;
    this.frames = [];
    this.session = new PracticeSession();
    this.snapshot = null;
    this.lastNowMs = 0;
    this.lastInfoKey = '';
    this.feedbackTimer = null;
    this.completedShown = false;
    this.frameCountCache = { song: null, counts: [] };

    if (this.el.practiceStripCanvas) {
      canvasManager.register(this.el.practiceStripCanvas);
    }
    if (this.el.practiceBoardCanvas) {
      canvasManager.register(this.el.practiceBoardCanvas);
      this.interaction.bindCanvas(
        this.el.practiceBoardCanvas,
        () => this.layerIdx,
        this.interaction.practiceLiveHolds,
        this.interaction.practiceManualFlashes
      );
    }

    this.bindEvents();

    store.on('song:loaded', () => {
      this.frameCountCache = { song: null, counts: [] };
      if (this.active) this.close({ songChanged: true });
    });
    store.on('layer:updated', () => {
      if (this.active) {
        this.populateLayerSelect();
        this.syncLayerLabels();
        this.updateInfo(true);
      }
    });
  }

  bindEvents() {
    this.el.practiceLayerSelect?.addEventListener('change', (e) => {
      const idx = parseInt(e.target.value, 10);
      if (Number.isInteger(idx)) {
        this.setLayer(idx);
      }
      e.target.blur();
    });

    this.el.practiceModeGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pmode]');
      if (!btn) return;
      this.setMode(btn.dataset.pmode);
    });

    this.el.practiceSelfPlayChk?.addEventListener('change', () => {
      this.selfPlay = Boolean(this.el.practiceSelfPlayChk.checked);
      this.applyMode();
    });

    this.el.practiceSpeedSelect?.addEventListener('change', (e) => {
      const speed = parseFloat(e.target.value);
      if (Number.isFinite(speed)) {
        this.engine.setPlaybackRate(speed);
        store.setState({ playbackRate: speed }, 'settings:changed');
        saveSettings({ playbackRate: speed });
      }
      e.target.blur();
    });

    this.el.practiceExitBtn?.addEventListener('click', () => this.close());
    this.el.practicePrevBtn?.addEventListener('click', () => this.step(-1));
    this.el.practiceNextBtn?.addEventListener('click', () => this.step(1));

    this.el.practiceResetStatsBtn?.addEventListener('click', () => {
      this.session.reset();
      this.session.resync(this.engine.getCurrentTimeMs());
      this.completedShown = false;
      this.setFeedback(DEFAULT_FEEDBACK_TEXT, '');
      this.updateInfo(true);
    });

    this.el.practiceStripCanvas?.addEventListener('pointerdown', (e) => {
      if (!this.active || this.frames.length === 0) return;
      const fi = hitTestPracticeStrip(this.el.practiceStripCanvas, e.clientX, e.clientY);
      if (fi >= 0) {
        this.jumpToFrame(fi);
      }
    });

    // Smooth mouse-wheel / trackpad chord stepping on the chord strip
    let lastWheelPerf = 0;
    this.el.practiceStripCanvas?.addEventListener('wheel', (e) => {
      if (!this.active || this.frames.length === 0) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheelPerf < 95) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 4) return;
      lastWheelPerf = now;
      this.step(delta > 0 ? 1 : -1);
    }, { passive: false });
  }

  getLayerFrameCounts(song) {
    if (!song) return [];
    if (this.frameCountCache.song === song) return this.frameCountCache.counts;
    const counts = song.layers.map((_, idx) => buildChordFrames(song, idx).length);
    this.frameCountCache = { song, counts };
    return counts;
  }

  pickDefaultLayer() {
    const s = store.getState();
    const song = s.song;
    if (!song || song.layers.length === 0) return -1;
    const counts = this.getLayerFrameCounts(song);

    if (s.focusLayer >= 0 && s.focusLayer < song.layers.length && counts[s.focusLayer] > 0) {
      return s.focusLayer;
    }
    if (s.qwertyTargetLayer >= 0 && s.qwertyTargetLayer < song.layers.length && counts[s.qwertyTargetLayer] > 0) {
      return s.qwertyTargetLayer;
    }
    const audibleWithNotes = song.layers.findIndex((_, i) => this.engine.isLayerAudible(i) && counts[i] > 0);
    if (audibleWithNotes >= 0) return audibleWithNotes;
    return counts.findIndex((c) => c > 0);
  }

  open(idx = -1) {
    const s = store.getState();
    if (!s.song) {
      showToast('Hãy mở một bài nhạc trước khi luyện tập', { type: 'warn' });
      return;
    }
    if (s.song.isFreePlay) {
      showToast('Chế độ Đánh tự do không có bài để luyện — hãy mở một bài nhạc trước', { type: 'warn' });
      return;
    }
    if (s.phoneStudio || s.isRecording) {
      showToast('Luyện tập không dùng khi đang quay video', { type: 'warn' });
      return;
    }

    if (this.active) {
      if (idx >= 0) this.setLayer(idx);
      return;
    }

    const counts = this.getLayerFrameCounts(s.song);
    const target = idx >= 0 && idx < s.song.layers.length ? idx : this.pickDefaultLayer();
    if (target < 0 || !counts[target]) {
      showToast('Đàn này chưa có nốt nào để luyện tập', { type: 'warn' });
      return;
    }

    this.snapshot = {
      practiceWaitMode: s.practiceWaitMode,
      qwertyTargetLayer: s.qwertyTargetLayer,
      qwertyEnabled: s.qwertyEnabled,
      showKeyLabels: s.showKeyLabels,
      focusLayer: s.focusLayer
    };

    if (s.focusLayer >= 0) {
      this.actions.setFocusLayer?.(-1, { silent: true });
    }

    this.active = true;
    document.body.classList.add('practice-active');
    this.el.practiceStudio?.classList.remove('hidden');
    this.el.practiceHeaderBtn?.classList.add('active');

    store.setState({
      practiceActive: true,
      qwertyEnabled: true,
      showKeyLabels: true
    }, null);
    store.emit('qwerty:changed', { enabled: true });

    if (this.el.practiceSongName) {
      this.el.practiceSongName.textContent = s.song.name;
    }

    this.populateLayerSelect();
    this.setLayer(target, { silent: true, autoStart: true });
    this.setFeedback(this.getDefaultFeedbackText(), '');
    const hint = getKeyboardLayout(store.getState().keyboardLayout).shortHint;
    showToast(`Luyện tập sẵn sàng: đánh trực tiếp phím (${hint}) hoặc chạm mặt đàn`, { duration: 3200 });
  }

  getDefaultFeedbackText() {
    const hint = getKeyboardLayout(store.getState().keyboardLayout).shortHint;
    return `Đánh ngay các phím đang sáng (${hint} hoặc chạm mặt đàn)`;
  }

  startImmediatePracticeSession({ resetPosition = false } = {}) {
    if (!this.active || this.frames.length === 0) return;
    const song = store.getState().song;
    if (!song) return;

    this.engine.initContext();
    const curMs = this.engine.getCurrentTimeMs();
    const firstFrameMs = this.frames[0].time;

    if (this.mode === 'wait') {
      const hasAudibleIntro = song.notes.some(
        (n) => n.time < firstFrameMs - 22 && n.layer !== this.layerIdx && this.engine.isLayerAudible(n.layer)
      );
      if (resetPosition || curMs <= 5 || curMs >= song.durationMs - 80) {
        if (!hasAudibleIntro) {
          this.engine.seek(Math.max(0, firstFrameMs - 4));
        } else {
          this.engine.seek(0);
        }
      }
    } else if (resetPosition || curMs >= song.durationMs - 80) {
      this.engine.seek(0);
    }

    if (!this.engine.isPlaying) {
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
    } else {
      this.engine.schedulerTick();
    }

    const nowMs = this.engine.getCurrentTimeMs();
    this.session.resync(nowMs);
    this.lastNowMs = nowMs;
  }

  populateLayerSelect() {
    const sel = this.el.practiceLayerSelect;
    const song = store.getState().song;
    if (!sel || !song) return;
    const counts = this.getLayerFrameCounts(song);

    sel.innerHTML = '';
    song.layers.forEach((layer, i) => {
      const count = counts[i] || 0;
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `#${i + 1} · ${layer.alias} (${count} hợp âm)`;
      opt.disabled = count === 0;
      sel.appendChild(opt);
    });
    if (this.layerIdx >= 0) {
      sel.value = String(this.layerIdx);
    }
  }

  syncLayerLabels() {
    const song = store.getState().song;
    const layer = song?.layers?.[this.layerIdx];
    if (!layer) return;
    if (this.el.practiceLayerName) {
      this.el.practiceLayerName.textContent = `#${this.layerIdx + 1} · ${layer.alias}`;
    }
    if (this.el.practiceInstName) {
      this.el.practiceInstName.textContent = `${layer.name} [${layer.pitch}]`;
    }
  }

  setLayer(idx, { silent = false, autoStart = true } = {}) {
    const song = store.getState().song;
    if (!song || !Number.isInteger(idx) || idx < 0 || idx >= song.layers.length) return;

    const frames = buildChordFrames(song, idx);
    if (frames.length === 0) {
      if (!silent) showToast('Đàn này chưa có nốt nào để luyện tập', { type: 'warn' });
      return;
    }

    this.layerIdx = idx;
    this.frames = frames;
    this.session.setFrames(frames);
    const nowMs = this.engine.getCurrentTimeMs();
    this.session.resync(nowMs);
    this.lastNowMs = nowMs;
    this.completedShown = false;
    this.lastInfoKey = '';

    this.interaction.practiceLiveHolds.clear();
    this.interaction.practiceManualFlashes.clear();

    store.setState({ practiceLayer: idx, qwertyTargetLayer: idx }, null);
    this.applyMode();

    if (this.el.practiceLayerSelect) {
      this.el.practiceLayerSelect.value = String(idx);
    }
    this.syncLayerLabels();
    if (autoStart) {
      this.startImmediatePracticeSession({ resetPosition: true });
    }
    this.updateInfo(true);
  }

  setMode(mode) {
    const next = mode === 'rhythm' ? 'rhythm' : 'wait';
    this.mode = next;
    if (this.el.practiceModeGroup) {
      this.el.practiceModeGroup.querySelectorAll('button[data-pmode]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.pmode === next);
      });
    }
    this.applyMode();
    if (!this.engine.isPlaying) {
      this.startImmediatePracticeSession({ resetPosition: false });
    } else {
      this.session.resync(this.engine.getCurrentTimeMs());
    }
    this.updateInfo(true);
  }

  applyMode() {
    if (!this.active) return;
    if (this.mode === 'wait') {
      this.engine.setPracticeWaitMode(true, this.layerIdx);
      this.engine.setAutoPlayMutedLayer(-1);
      store.setState({ practiceWaitMode: true, waitingKeys: [] }, null);
      if (this.el.practiceSelfPlayChk) {
        this.el.practiceSelfPlayChk.disabled = true;
      }
      if (this.el.practiceSelfPlayWrap) {
        this.el.practiceSelfPlayWrap.classList.add('disabled', 'hidden');
      }
      this.el.practiceSpeedWrap?.classList.add('hidden');
    } else {
      this.engine.setPracticeWaitMode(false, this.layerIdx);
      this.engine.setAutoPlayMutedLayer(this.selfPlay ? this.layerIdx : -1);
      store.setState({ practiceWaitMode: false, waitingKeys: [] }, null);
      if (this.el.practiceSelfPlayChk) {
        this.el.practiceSelfPlayChk.disabled = false;
        this.el.practiceSelfPlayChk.checked = this.selfPlay;
      }
      if (this.el.practiceSelfPlayWrap) {
        this.el.practiceSelfPlayWrap.classList.remove('disabled', 'hidden');
        this.el.practiceSelfPlayWrap.title = 'Tắt phần tự phát của đàn này để bạn tự đánh';
      }
      if (this.el.practiceSpeedWrap) {
        this.el.practiceSpeedWrap.classList.remove('hidden');
      }
      if (this.el.practiceSpeedSelect) {
        this.el.practiceSpeedSelect.value = String(store.getState().playbackRate);
      }
    }
    store.emit('settings:changed', store.getState());
  }

  close({ songChanged = false } = {}) {
    if (!this.active) return;
    const snap = this.snapshot || {
      practiceWaitMode: false,
      qwertyTargetLayer: -1,
      qwertyEnabled: false,
      showKeyLabels: false
    };

    clearTimeout(this.feedbackTimer);
    this.feedbackTimer = null;

    this.engine.setAutoPlayMutedLayer(-1);
    const target = songChanged ? -1 : snap.qwertyTargetLayer;
    this.engine.setPracticeWaitMode(snap.practiceWaitMode, target);

    const prevQwerty = store.getState().qwertyEnabled;
    store.setState({
      practiceActive: false,
      practiceLayer: -1,
      practiceWaitMode: snap.practiceWaitMode,
      waitingKeys: [],
      qwertyEnabled: snap.qwertyEnabled,
      showKeyLabels: snap.showKeyLabels,
      qwertyTargetLayer: target
    }, null);

    if (prevQwerty !== snap.qwertyEnabled) {
      store.emit('qwerty:changed', { enabled: snap.qwertyEnabled });
    }
    store.emit('settings:changed', store.getState());

    this.el.practiceStudio?.classList.add('hidden');
    document.body.classList.remove('practice-active');
    this.el.practiceHeaderBtn?.classList.remove('active');

    this.interaction.practiceLiveHolds.clear();
    this.interaction.practiceManualFlashes.clear();

    this.active = false;
    this.layerIdx = -1;
    this.frames = [];
    this.snapshot = null;
    this.lastInfoKey = '';
  }

  getTargetIndex(nowMs) {
    return findFrameIndexAtOrAfter(this.frames, nowMs - 40);
  }

  jumpToFrame(fi) {
    if (!this.active || this.frames.length === 0) return;
    const clamped = Math.max(0, Math.min(this.frames.length - 1, fi));
    const offset = this.mode === 'wait' ? 4 : 60;
    const targetTime = Math.max(0, this.frames[clamped].time - offset);
    this.engine.seek(targetTime);
    if (!this.engine.isPlaying) {
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
    }
    const nowMs = this.engine.getCurrentTimeMs();
    this.session.resync(nowMs);
    this.lastNowMs = nowMs;
    this.completedShown = false;
    this.updateInfo(true);
  }

  step(dir) {
    if (!this.active || this.frames.length === 0) return;
    const cur = this.getTargetIndex(this.engine.getCurrentTimeMs());
    this.jumpToFrame(cur + dir);
  }

  setFeedback(text, kind = '') {
    const el = this.el.practiceFeedback;
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');

    clearTimeout(this.feedbackTimer);
    if (kind) {
      this.feedbackTimer = setTimeout(() => {
        if (!this.active) return;
        el.classList.remove('ok', 'bad');
        el.textContent = this.getDefaultFeedbackText();
      }, 1400);
    }
  }

  handleLiveNote(layerIdx, key, waitingSnapshot) {
    if (!this.active || layerIdx !== this.layerIdx) return;

    // Auto-resume if user paused earlier and immediately starts playing keys
    if (!this.engine.isPlaying) {
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
    }
    const effectiveWaiting = (waitingSnapshot && waitingSnapshot.length > 0)
      ? waitingSnapshot
      : (this.engine.waitingKeys.size > 0 ? [...this.engine.waitingKeys] : []);

    const nowMs = this.engine.getCurrentTimeMs();
    const res = this.session.registerPress(nowMs, key, {
      mode: this.mode,
      waitingKeys: effectiveWaiting
    });

    if (res.result === 'correct') {
      let msg = 'Chính xác';
      if (this.mode === 'rhythm' && res.offsetMs !== null) {
        if (Math.abs(res.offsetMs) < 35) msg = 'Chính xác · Đúng nhịp';
        else if (res.offsetMs < 0) msg = `Chính xác · Sớm ${Math.abs(res.offsetMs)}ms`;
        else msg = `Chính xác · Trễ ${res.offsetMs}ms`;
      }
      this.setFeedback(msg, 'ok');
      this.updateInfo(true);
    } else if (res.result === 'wrong') {
      const keyLabels = getKeyboardLayout(store.getState().keyboardLayout).labels;
      if (res.expectedKeys.length > 0) {
        const labels = res.expectedKeys.map((k) => keyLabels[k] || `#${k + 1}`).join(' ');
        this.setFeedback(`Sai phím — cần bấm: ${labels}`, 'bad');
      } else {
        this.setFeedback('Chưa tới nốt', 'bad');
      }
      this.updateInfo(true);
    }
  }

  render(perfNow, nowMs, notesWindow, approachScaled, hitScaled, s) {
    if (!this.active || !s.song || this.layerIdx < 0) return;
    const layer = s.song.layers[this.layerIdx];
    if (!layer) return;

    // Detect timeline seek / loop wrap
    if (nowMs < this.lastNowMs - 250 || nowMs > this.lastNowMs + 1500) {
      this.session.resync(nowMs);
    }
    this.lastNowMs = nowMs;

    if (this.mode === 'rhythm' && this.engine.isPlaying) {
      this.session.sweepMisses(nowMs);
    }

    const layout = resolveBoardGridLayout(
      layer.boardShape,
      s.adaptBoardShape,
      layer.maxKeyUsed,
      false
    );
    const targetIdx = this.getTargetIndex(nowMs);

    if (this.el.practiceStripCanvas) {
      renderPracticeStrip(this.el.practiceStripCanvas, {
        frames: this.frames,
        targetIdx,
        rgb: layer.rgb,
        cols: layout.cols,
        rows: layout.rows,
        keyCount: layout.keyCount
      });
    }

    let hintKeys = null;
    const targetFrame = targetIdx < this.frames.length ? this.frames[targetIdx] : null;
    if (this.mode === 'wait') {
      hintKeys = (s.waitingKeys && s.waitingKeys.length > 0)
        ? s.waitingKeys
        : (!this.engine.isPlaying && targetFrame ? targetFrame.keys : null);
    } else {
      hintKeys = !this.engine.isPlaying && targetFrame ? targetFrame.keys : null;
    }

    if (this.el.practiceBoardCanvas) {
      renderSkyBoard(this.el.practiceBoardCanvas, {
        notesWindow,
        showApproach: s.showApproach,
        approachWindowMs: approachScaled,
        hitFadeMs: hitScaled,
        mergedMode: false,
        singleLayerColor: layer.color,
        singleLayerRgb: layer.rgb,
        manualFlashes: this.interaction.practiceManualFlashes,
        liveHolds: this.interaction.practiceLiveHolds,
        globalSustain: this.engine.globalSustainEnabled,
        showKeyLabels: true,
        keyLabels: getKeyboardLayout(s.keyboardLayout).labels,
        boardShape: layer.boardShape,
        adaptBoardShape: s.adaptBoardShape,
        maxKeyUsed: layer.maxKeyUsed,
        waitingKeys: hintKeys,
        practiceMode: true,
        particlesEnabled: s.particlesEnabled,
        nowPerf: perfNow
      });
    }

    this.updateInfo(false, targetIdx);
  }

  updateInfo(force = false, providedTargetIdx = null) {
    if (!this.active) return;
    const n = this.frames.length;
    const targetIdx = providedTargetIdx !== null
      ? providedTargetIdx
      : this.getTargetIndex(this.engine.getCurrentTimeMs());
    const st = this.session.stats;
    const acc = this.session.getAccuracy();
    const key = `${this.layerIdx}|${targetIdx}|${n}|${st.correct}|${st.wrong}|${st.missed}|${st.streak}|${st.bestStreak}`;
    if (!force && key === this.lastInfoKey) return;
    this.lastInfoKey = key;

    const doneCount = Math.min(targetIdx, n);
    const isComplete = n > 0 && targetIdx >= n;

    if (this.el.practiceProgressLabel) {
      this.el.practiceProgressLabel.textContent = isComplete
        ? `${n} / ${n} hợp âm · Hoàn thành`
        : `${doneCount} / ${n} hợp âm`;
    }
    if (this.el.practiceProgressFill) {
      const pct = n > 0 ? Math.min(100, (doneCount / n) * 100) : 0;
      this.el.practiceProgressFill.style.width = `${pct}%`;
    }
    if (this.el.practiceAccuracy) {
      this.el.practiceAccuracy.textContent = acc === null ? '--%' : `${acc}%`;
    }
    if (this.el.practiceStreak) {
      this.el.practiceStreak.textContent = st.bestStreak > 0
        ? `${st.streak} (cao nhất ${st.bestStreak})`
        : String(st.streak);
    }
    if (this.el.practiceCorrect) {
      this.el.practiceCorrect.textContent = String(st.correct);
    }
    if (this.el.practiceWrong) {
      this.el.practiceWrong.textContent = String(st.wrong + st.missed);
    }

    if (isComplete && !this.completedShown) {
      this.completedShown = true;
      const layer = store.getState().song?.layers?.[this.layerIdx];
      const accText = acc === null ? '--%' : `${acc}%`;
      showToast(`Hoàn thành phần ${layer?.alias || ''} · Chính xác ${accText}`, {
        type: 'success',
        duration: 4000
      });
    }
  }
}
