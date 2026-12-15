/**
 * Practice Studio Controller:
 * - Airy open workspace over the dynamic Sky backdrop
 * - Touch/mouse horizontal pan-scrolling & flick momentum on the chord-frame strip
 * - Easy layer switching: quick layer pills, prev/next buttons, and stage swipe gesture
 * - Hint visibility toggle (blind memory practice mode)
 * - Rhythm Play/Pause & Restart + dual-mode Time Scrubber slider
 */

import { formatTime, getKeyboardLayout } from '../config/skyConstants.js';
import { store } from '../state/store.js';
import { t } from '../i18n/index.js';
import { saveSettings } from '../state/persistence.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { hitTestSkyKey, renderSkyBoard, resolveBoardGridLayout } from '../renderer/skyBoardRenderer.js';
import {
  renderPracticeStrip,
  hitTestPracticeStrip,
  getPracticeStripScrollBounds
} from '../renderer/practiceStripRenderer.js';
import { WaterfallFxPool, dampScroll } from '../renderer/waterfallFx.js';
import {
  buildChordFrames,
  findFrameIndexAtOrAfter,
  PracticeSession
} from './practiceSession.js';
import { syncRangeSliderFill } from '../ui/formControls.js';
import { setButtonIconText } from '../ui/icons.js';
import { openLayerInfoPopover } from '../ui/layerInfoPopover.js';
import { showToast } from '../ui/toast.js';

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
    this.showHints = store.getState().practiceShowHints !== false;
    this.frames = [];
    this.session = new PracticeSession();
    this.snapshot = null;
    this.lastNowMs = 0;
    this.lastInfoKey = '';
    this.lastTimeSyncPerf = 0;
    this.feedbackTimer = null;
    this.completedShown = false;
    this.frameCountCache = { song: null, counts: [] };

    // Continuous pan-scroll, spring damping & momentum state for chord strip
    this.stripManualScrollPx = null;
    this.stripVisualScrollPx = null;
    this.stripVelocityPx = 0;
    this.stripLastFramePerf = 0;
    this.stripLastTargetIdx = -1;
    this.stripDrag = null;
    this.fxPool = new WaterfallFxPool();

    // Practice A-B phrase loop (works in both Wait & Rhythm modes)
    this.practiceLoopA = null;
    this.practiceLoopB = null;
    this.practiceLoopEnabled = false;

    // Time slider scrub & rhythm pause state
    this.scrubbingTime = false;
    this.userPausedRhythm = false;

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
        this.renderLayerPills();
        this.syncLayerLabels();
        this.updateInfo(true);
      }
    });
    store.on('playback:state', () => {
      if (this.active) this.syncPlayPauseBtn();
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

    this.el.practiceLayerPrevBtn?.addEventListener('click', () => this.cycleLayer(-1));
    this.el.practiceLayerNextBtn?.addEventListener('click', () => this.cycleLayer(1));
    this.el.practiceLayerInfoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const song = store.getState().song;
      const layer = song?.layers?.[this.layerIdx];
      if (layer) {
        openLayerInfoPopover(this.el.practiceLayerInfoBtn, {
          layer,
          index: this.layerIdx,
          songPitch: song.pitch
        });
      }
    });

    this.el.practiceLoopABtn?.addEventListener('click', () => this.setPracticeLoopPoint('A'));
    this.el.practiceLoopBBtn?.addEventListener('click', () => this.setPracticeLoopPoint('B'));
    this.el.practiceLoopToggleBtn?.addEventListener('click', () => this.togglePracticeLoop());
    this.el.practiceLoopClearBtn?.addEventListener('click', () => this.clearPracticeLoop());

    this.el.practiceModeGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pmode]');
      if (!btn) return;
      this.setMode(btn.dataset.pmode);
    });

    this.el.practiceHintChk?.addEventListener('change', () => {
      this.showHints = Boolean(this.el.practiceHintChk.checked);
      store.setState({ practiceShowHints: this.showHints }, null);
      saveSettings({ practiceShowHints: this.showHints });
      this.setFeedback(this.showHints ? '' : 'Ẩn gợi ý phím', '');
    });

    this.el.practiceSelfPlayChk?.addEventListener('change', () => {
      this.selfPlay = Boolean(this.el.practiceSelfPlayChk.checked);
      this.applyMode();
    });

    const applyPracticeSpeed = (rawVal) => {
      const parsed = parseFloat(rawVal);
      if (!Number.isFinite(parsed)) return;
      const speed = Math.max(0.25, Math.min(2.5, Math.round(parsed * 100) / 100));
      this.engine.setPlaybackRate(speed);
      store.setState({ playbackRate: speed }, 'settings:changed');
      saveSettings({ playbackRate: speed });
      if (this.el.practiceSpeedInput && document.activeElement !== this.el.practiceSpeedInput) {
        this.el.practiceSpeedInput.value = String(speed);
      }
      if (this.el.practiceSpeedSelect) {
        const match = [...this.el.practiceSpeedSelect.options].some((o) => Math.abs(parseFloat(o.value) - speed) < 0.005);
        if (match) this.el.practiceSpeedSelect.value = String(speed);
      }
    };

    this.el.practiceSpeedSelect?.addEventListener('change', (e) => {
      applyPracticeSpeed(e.target.value);
      e.target.blur();
    });

    if (this.el.practiceSpeedInput) {
      this.el.practiceSpeedInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          applyPracticeSpeed(this.el.practiceSpeedInput.value);
          this.el.practiceSpeedInput.blur();
        }
      });
      this.el.practiceSpeedInput.addEventListener('change', () => {
        applyPracticeSpeed(this.el.practiceSpeedInput.value);
      });
    }

    store.on('settings:changed', () => {
      const rate = Math.round((store.getState().playbackRate || 1) * 100) / 100;
      if (this.el.practiceSpeedInput && document.activeElement !== this.el.practiceSpeedInput) {
        this.el.practiceSpeedInput.value = String(rate);
      }
      if (this.el.practiceSpeedSelect) {
        const match = [...this.el.practiceSpeedSelect.options].some((o) => Math.abs(parseFloat(o.value) - rate) < 0.005);
        if (match) this.el.practiceSpeedSelect.value = String(rate);
      }
    });

    this.el.practicePlayPauseBtn?.addEventListener('click', () => this.toggleRhythmPause());
    this.el.practiceRestartBtn?.addEventListener('click', () => this.restartPractice());
    this.el.practiceExitBtn?.addEventListener('click', () => this.close());
    this.el.practicePrevBtn?.addEventListener('click', () => this.step(-1));
    this.el.practiceNextBtn?.addEventListener('click', () => this.step(1));

    this.el.practiceResetStatsBtn?.addEventListener('click', () => {
      this.session.reset();
      this.session.resync(this.engine.getCurrentTimeMs());
      this.completedShown = false;
      this.setFeedback(this.getDefaultFeedbackText(), '');
      this.updateInfo(true);
    });

    this.bindTimeSlider();
    this.bindChordStripGestures();
    this.bindLayerSwipeGestures();
  }

  bindTimeSlider() {
    const slider = this.el.practiceTimeSlider;
    if (!slider) return;

    const seekFromSlider = () => {
      const song = store.getState().song;
      if (!song || song.durationMs <= 0) return;
      const ratio = Math.max(0, Math.min(1, Number(slider.value) / 1000));
      const targetMs = ratio * song.durationMs;
      this.engine.seek(targetMs);
      this.session.resync(targetMs);
      this.lastNowMs = targetMs;
      this.stripManualScrollPx = null;
      this.stripVelocityPx = 0;
      this.completedShown = false;
      if (this.el.practiceCurrentTime) {
        this.el.practiceCurrentTime.textContent = formatTime(targetMs);
      }
      syncRangeSliderFill(slider);
      this.updateInfo(true);
    };

    slider.addEventListener('pointerdown', () => {
      this.scrubbingTime = true;
    });
    slider.addEventListener('input', () => {
      this.scrubbingTime = true;
      seekFromSlider();
    });
    const endScrub = () => {
      if (!this.scrubbingTime) return;
      this.scrubbingTime = false;
      seekFromSlider();
      if (this.mode === 'wait' && !this.engine.isPlaying) {
        this.engine.play();
        store.emit('playback:state', { isPlaying: true });
      }
    };
    slider.addEventListener('change', endScrub);
    slider.addEventListener('pointerup', endScrub);
    slider.addEventListener('pointercancel', endScrub);
  }

  bindChordStripGestures() {
    const canvas = this.el.practiceStripCanvas;
    if (!canvas) return;
    const wrap = canvas.parentElement;

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active || this.frames.length === 0) return;
      const bounds = getPracticeStripScrollBounds(canvas, this.frames.length);
      const targetIdx = this.getTargetIndex(this.engine.getCurrentTimeMs());
      const curScroll = this.stripManualScrollPx !== null
        ? this.stripManualScrollPx
        : bounds.autoScrollForIndex(targetIdx);

      this.stripVelocityPx = 0;
      this.stripDrag = {
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastT: performance.now(),
        startScrollPx: curScroll,
        maxScrollPx: bounds.maxScrollPx,
        axisLocked: null,
        moved: false
      };
      if (e.pointerType !== 'touch') {
        canvas.setPointerCapture?.(e.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.stripDrag || e.pointerId !== this.stripDrag.pointerId) return;
      const dx = e.clientX - this.stripDrag.startX;
      const dy = e.clientY - this.stripDrag.startY;
      if (!this.stripDrag.axisLocked) {
        if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
          this.stripDrag = null;
          wrap?.classList.remove('panning');
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          this.stripDrag.axisLocked = 'x';
          this.stripDrag.moved = true;
          wrap?.classList.add('panning');
          try { canvas.setPointerCapture?.(e.pointerId); } catch (_) {}
        }
      }
      if (!this.stripDrag.moved) return;

      const now = performance.now();
      const dt = Math.max(8, now - this.stripDrag.lastT);
      const stepDx = e.clientX - this.stripDrag.lastX;
      this.stripVelocityPx = (-stepDx / dt) * 16.67;
      this.stripDrag.lastX = e.clientX;
      this.stripDrag.lastT = now;

      const next = Math.max(0, Math.min(this.stripDrag.maxScrollPx, this.stripDrag.startScrollPx - dx));
      this.stripManualScrollPx = next;
    });

    const endPan = (e) => {
      if (!this.stripDrag || e.pointerId !== this.stripDrag.pointerId) return;
      const wasTap = !this.stripDrag.moved;
      this.stripDrag = null;
      wrap?.classList.remove('panning');
      if (wasTap) {
        const fi = hitTestPracticeStrip(canvas, e.clientX, e.clientY);
        if (fi >= 0) {
          this.jumpToFrame(fi);
        }
      }
    };

    canvas.addEventListener('pointerup', endPan);
    canvas.addEventListener('pointercancel', endPan);

    // Smooth wheel / trackpad horizontal scrolling on the chord strip
    canvas.addEventListener('wheel', (e) => {
      if (!this.active || this.frames.length === 0) return;
      e.preventDefault();
      const bounds = getPracticeStripScrollBounds(canvas, this.frames.length);
      if (bounds.maxScrollPx <= 0) return;
      const targetIdx = this.getTargetIndex(this.engine.getCurrentTimeMs());
      const base = this.stripManualScrollPx !== null
        ? this.stripManualScrollPx
        : bounds.autoScrollForIndex(targetIdx);
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.stripVelocityPx = 0;
      this.stripManualScrollPx = Math.max(0, Math.min(bounds.maxScrollPx, base + delta * 0.95));
    }, { passive: false });
  }

  bindLayerSwipeGestures() {
    // Swipe left/right on non-key board margin or HUD bar to effortlessly switch layers
    const attachSwipe = (targetEl, { checkOutsideKeys = false } = {}) => {
      if (!targetEl) return;
      let swipe = null;

      targetEl.addEventListener('pointerdown', (e) => {
        if (!this.active) return;
        if (e.target.closest('button, select, input, label, .practice-layer-pills')) return;
        if (checkOutsideKeys && this.el.practiceBoardCanvas) {
          const hitKey = hitTestSkyKey(this.el.practiceBoardCanvas, e.clientX, e.clientY);
          if (hitKey >= 0) return; // Keep key tap & glissando 100% untouched
        }
        swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      }, { passive: true });

      const finishSwipe = (e) => {
        if (!swipe || e.pointerId !== swipe.id) return;
        const dx = e.clientX - swipe.x;
        const dy = e.clientY - swipe.y;
        const dt = performance.now() - swipe.t;
        swipe = null;
        if (dt <= 650 && Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.55) {
          this.cycleLayer(dx < 0 ? 1 : -1);
        }
      };

      targetEl.addEventListener('pointerup', finishSwipe, { passive: true });
      targetEl.addEventListener('pointercancel', () => { swipe = null; }, { passive: true });
    };

    attachSwipe(this.el.practiceStageArea, { checkOutsideKeys: true });
    const hudBar = this.el.practiceStudio?.querySelector('.practice-hud-bar');
    attachSwipe(hudBar, { checkOutsideKeys: false });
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

  cycleLayer(dir) {
    const song = store.getState().song;
    if (!this.active || !song || song.layers.length <= 1) return;
    const counts = this.getLayerFrameCounts(song);
    const n = song.layers.length;
    for (let step = 1; step < n; step++) {
      const next = (this.layerIdx + dir * step + n * 4) % n;
      if (counts[next] > 0) {
        this.setLayer(next, { silent: false, autoStart: true });
        return;
      }
    }
  }

  setPracticeLoopPoint(which) {
    if (!this.active) return;
    const nowMs = this.engine.getCurrentTimeMs();
    if (which === 'A') {
      this.practiceLoopA = nowMs;
      if (this.practiceLoopB !== null && this.practiceLoopB <= nowMs + 200) {
        this.practiceLoopB = null;
        this.practiceLoopEnabled = false;
      }
    } else {
      this.practiceLoopB = nowMs;
      if (this.practiceLoopA === null) this.practiceLoopA = 0;
      if (this.practiceLoopB > this.practiceLoopA + 200) {
        this.practiceLoopEnabled = true;
      }
    }
    this.syncPracticeLoopUI();
  }

  togglePracticeLoop() {
    if (!this.active) return;
    if (this.practiceLoopA === null || this.practiceLoopB === null || this.practiceLoopB <= this.practiceLoopA + 200) {
      const song = store.getState().song;
      if (!song) return;
      const nowMs = this.engine.getCurrentTimeMs();
      this.practiceLoopA = Math.max(0, nowMs - 2000);
      this.practiceLoopB = Math.min(song.durationMs, nowMs + 6000);
      this.practiceLoopEnabled = true;
    } else {
      this.practiceLoopEnabled = !this.practiceLoopEnabled;
    }
    this.syncPracticeLoopUI();
  }

  clearPracticeLoop() {
    this.practiceLoopA = null;
    this.practiceLoopB = null;
    this.practiceLoopEnabled = false;
    this.syncPracticeLoopUI();
  }

  syncPracticeLoopUI() {
    const hasA = this.practiceLoopA !== null;
    const hasB = this.practiceLoopB !== null;
    const hasRange = hasA && hasB && this.practiceLoopB > this.practiceLoopA + 200;
    this.el.practiceLoopABtn?.classList.toggle('active', hasA);
    this.el.practiceLoopBBtn?.classList.toggle('active', hasB);
    this.el.practiceLoopToggleBtn?.classList.toggle('active', Boolean(this.practiceLoopEnabled && hasRange));
    this.el.practiceLoopClearBtn?.classList.toggle('hidden', !hasA && !hasB);
    if (this.el.practiceLoopABtn) {
      this.el.practiceLoopABtn.textContent = hasA ? `A ${formatTime(this.practiceLoopA)}` : 'A [';
    }
    if (this.el.practiceLoopBBtn) {
      this.el.practiceLoopBBtn.textContent = hasB ? `${formatTime(this.practiceLoopB)} B` : '] B';
    }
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

    this.showHints = s.practiceShowHints !== false;
    if (this.el.practiceHintChk) this.el.practiceHintChk.checked = this.showHints;

    this.active = true;
    this.userPausedRhythm = false;
    this.stripManualScrollPx = null;
    this.stripVisualScrollPx = null;
    this.stripVelocityPx = 0;
    this.fxPool.reset();
    this.clearPracticeLoop();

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
      this.el.practiceSongName.title = s.song.name;
    }
    if (this.el.practiceTotalTime) {
      this.el.practiceTotalTime.textContent = formatTime(s.song.durationMs);
    }

    const multiLayer = s.song.layers.length > 1;
    this.el.practiceLayerPrevBtn?.classList.toggle('hidden', !multiLayer);
    this.el.practiceLayerNextBtn?.classList.toggle('hidden', !multiLayer);

    this.populateLayerSelect();
    this.setLayer(target, { silent: true, autoStart: true });
    this.setFeedback(this.getDefaultFeedbackText(), '');
  }

  getDefaultFeedbackText() {
    return this.showHints ? '' : 'Ẩn gợi ý';
  }

  startImmediatePracticeSession({ resetPosition = false } = {}) {
    if (!this.active || this.frames.length === 0) return;
    const song = store.getState().song;
    if (!song) return;

    this.userPausedRhythm = false;
    this.stripManualScrollPx = null;
    this.stripVelocityPx = 0;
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
    this.syncPlayPauseBtn();
    this.syncTimeSlider(nowMs, true);
  }

  toggleRhythmPause() {
    if (!this.active || this.mode !== 'rhythm') return;
    if (this.engine.isPlaying) {
      this.engine.pause();
      this.userPausedRhythm = true;
      store.emit('playback:state', { isPlaying: false });
      this.setFeedback('Đã tạm dừng — bấm Tiếp tục hoặc nhấn Space', '');
    } else {
      this.userPausedRhythm = false;
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
      this.setFeedback(this.getDefaultFeedbackText(), '');
    }
    this.syncPlayPauseBtn();
  }

  restartPractice() {
    if (!this.active) return;
    this.session.reset();
    this.completedShown = false;
    this.startImmediatePracticeSession({ resetPosition: true });
    this.setFeedback(this.getDefaultFeedbackText(), '');
    this.updateInfo(true);
  }

  syncPlayPauseBtn() {
    const btn = this.el.practicePlayPauseBtn;
    if (!btn) return;
    const isRhythm = this.mode === 'rhythm';
    btn.classList.toggle('hidden', !isRhythm);
    if (!isRhythm) return;
    const playing = Boolean(this.engine.isPlaying);
    btn.classList.toggle('active', playing);
    setButtonIconText(btn, playing ? 'pause' : 'play', playing ? 'Tạm dừng' : 'Tiếp tục', null, 14);
  }

  syncTimeSlider(nowMs, force = false) {
    if (this.scrubbingTime) return;
    const song = store.getState().song;
    if (!song || song.durationMs <= 0) return;
    const nowPerf = performance.now();
    if (!force && nowPerf - this.lastTimeSyncPerf < 85) return;
    this.lastTimeSyncPerf = nowPerf;

    const slider = this.el.practiceTimeSlider;
    if (slider) {
      const val = Math.max(0, Math.min(1000, Math.round((nowMs / song.durationMs) * 1000)));
      if (String(val) !== slider.value) {
        slider.value = String(val);
        syncRangeSliderFill(slider);
      }
    }
    if (this.el.practiceCurrentTime) {
      this.el.practiceCurrentTime.textContent = formatTime(nowMs);
    }
    if (this.el.practiceTotalTime) {
      this.el.practiceTotalTime.textContent = formatTime(song.durationMs);
    }
  }

  populateLayerSelect() {
    const sel = this.el.practiceLayerSelect;
    const song = store.getState().song;
    if (!sel || !song) return;
    const counts = this.getLayerFrameCounts(song);

    sel.replaceChildren();
    song.layers.forEach((layer, i) => {
      const count = counts[i] || 0;
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `#${i + 1} · ${layer.alias} (${count})`;
      opt.disabled = count === 0;
      sel.appendChild(opt);
    });
    if (this.layerIdx >= 0) {
      sel.value = String(this.layerIdx);
    }
  }

  renderLayerPills() {
    const container = this.el.practiceLayerPills;
    const song = store.getState().song;
    if (!container || !song) return;

    if (song.layers.length <= 1) {
      container.classList.add('hidden');
      container.replaceChildren();
      return;
    }

    container.classList.remove('hidden');
    const counts = this.getLayerFrameCounts(song);
    container.replaceChildren();
    song.layers.forEach((layer, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'practice-layer-pill' + (i === this.layerIdx ? ' active' : '');
      btn.style.setProperty('--pill-color', layer.color);
      btn.disabled = !counts[i];
      btn.title = `#${i + 1} ${layer.alias} (${counts[i] || 0} hợp âm)`;

      const dot = document.createElement('span');
      dot.className = 'practice-layer-dot';
      const lbl = document.createElement('span');
      lbl.textContent = `${i + 1}. ${layer.alias}`;
      btn.append(dot, lbl);

      btn.addEventListener('click', () => this.setLayer(i));
      container.appendChild(btn);
    });
    const activePill = container.querySelector('.practice-layer-pill.active');
    activePill?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }

  syncLayerLabels() {
    const song = store.getState().song;
    const layer = song?.layers?.[this.layerIdx];
    if (!layer) return;
    if (this.el.practiceLayerName) {
      const txt = `#${this.layerIdx + 1} · ${layer.alias}`;
      this.el.practiceLayerName.textContent = txt;
      this.el.practiceLayerName.title = txt;
    }
    if (this.el.practiceInstName) {
      const txt = `${layer.displayName || layer.name} [${layer.pitch}]`;
      this.el.practiceInstName.textContent = txt;
      this.el.practiceInstName.title = txt;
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
    this.stripManualScrollPx = null;
    this.stripVisualScrollPx = null;
    this.stripVelocityPx = 0;
    this.fxPool.reset();

    this.interaction.practiceLiveHolds.clear();
    this.interaction.practiceManualFlashes.clear();

    store.setState({ practiceLayer: idx, qwertyTargetLayer: idx }, null);
    this.applyMode();

    if (this.el.practiceLayerSelect) {
      this.el.practiceLayerSelect.value = String(idx);
    }
    this.renderLayerPills();
    this.syncLayerLabels();
    if (autoStart) {
      this.startImmediatePracticeSession({ resetPosition: true });
    }
    this.updateInfo(true);
  }

  setMode(mode) {
    const next = mode === 'rhythm' ? 'rhythm' : 'wait';
    this.mode = next;
    this.userPausedRhythm = false;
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
    this.syncPlayPauseBtn();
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
    this.syncPlayPauseBtn();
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
    this.stripManualScrollPx = null;
    this.stripVisualScrollPx = null;
    this.stripVelocityPx = 0;
    this.fxPool.reset();
    this.clearPracticeLoop();
  }

  getTargetIndex(nowMs) {
    return findFrameIndexAtOrAfter(this.frames, nowMs - 40);
  }

  jumpToFrame(fi) {
    if (!this.active || this.frames.length === 0) return;
    const clamped = Math.max(0, Math.min(this.frames.length - 1, fi));
    const offset = this.mode === 'wait' ? 4 : 60;
    const targetTime = Math.max(0, this.frames[clamped].time - offset);
    this.stripManualScrollPx = null;
    this.stripVelocityPx = 0;
    this.userPausedRhythm = false;
    this.engine.seek(targetTime);
    if (!this.engine.isPlaying) {
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
    }
    const nowMs = this.engine.getCurrentTimeMs();
    this.session.resync(nowMs);
    this.lastNowMs = nowMs;
    this.completedShown = false;
    this.syncPlayPauseBtn();
    this.syncTimeSlider(nowMs, true);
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
    const clean = String(text || '').trim();
    el.textContent = clean;
    el.classList.toggle('empty', clean.length === 0);
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');

    clearTimeout(this.feedbackTimer);
    if (kind) {
      this.feedbackTimer = setTimeout(() => {
        if (!this.active) return;
        const idle = this.getDefaultFeedbackText();
        el.classList.remove('ok', 'bad');
        el.textContent = idle;
        el.classList.toggle('empty', idle.length === 0);
      }, 1400);
    }
  }

  handleLiveNote(layerIdx, key, waitingSnapshot) {
    if (!this.active || layerIdx !== this.layerIdx) return;

    // Auto-resume only if NOT intentionally paused in rhythm mode
    if (!this.engine.isPlaying && !(this.mode === 'rhythm' && this.userPausedRhythm)) {
      this.engine.play();
      store.emit('playback:state', { isPlaying: true });
      this.syncPlayPauseBtn();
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
      let msg = t('practice.fbExact');
      if (this.mode === 'rhythm' && res.offsetMs !== null) {
        if (Math.abs(res.offsetMs) < 35) msg = t('practice.fbOnBeat');
        else if (res.offsetMs < 0) msg = t('practice.fbEarly', { ms: Math.abs(res.offsetMs) });
        else msg = t('practice.fbLate', { ms: res.offsetMs });
      }
      this.setFeedback(msg, 'ok');
      if (this.el.practiceStripCanvas && store.getState().particlesEnabled !== false) {
        const bounds = getPracticeStripScrollBounds(this.el.practiceStripCanvas, this.frames.length);
        const layer = store.getState().song?.layers?.[this.layerIdx];
        this.fxPool.spawnStrike(bounds.anchorX, bounds.height * 0.44, layer?.rgb || [52, 211, 153], 4, 20);
      }
      this.updateInfo(true);
    } else if (res.result === 'wrong') {
      if (this.showHints && res.expectedKeys.length > 0) {
        const keyLabels = getKeyboardLayout(store.getState().keyboardLayout).labels;
        const labels = res.expectedKeys.map((k) => keyLabels[k] || `#${k + 1}`).join(' ');
        this.setFeedback(t('practice.fbWrongHint', { keys: labels }), 'bad');
      } else if (res.expectedKeys.length > 0) {
        this.setFeedback(t('practice.fbWrong'), 'bad');
      } else {
        this.setFeedback(t('practice.fbNotYet'), 'bad');
      }
      this.updateInfo(true);
    }
  }

  render(perfNow, nowMs, notesWindow, approachScaled, hitScaled, s) {
    if (!this.active || !s.song || this.layerIdx < 0) return;
    const layer = s.song.layers[this.layerIdx];
    if (!layer) return;

    if (nowMs < this.lastNowMs - 250 || nowMs > this.lastNowMs + 1500) {
      this.session.resync(nowMs);
    }
    this.lastNowMs = nowMs;

    if (this.mode === 'rhythm' && this.engine.isPlaying) {
      this.session.sweepMisses(nowMs);
    }

    const dtMs = this.fxPool.step(perfNow);

    // Practice A-B Phrase Loop enforcement (both Wait & Rhythm modes)
    if (
      this.practiceLoopEnabled &&
      this.practiceLoopA !== null &&
      this.practiceLoopB !== null &&
      this.practiceLoopB > this.practiceLoopA + 200 &&
      this.engine.isPlaying &&
      nowMs >= this.practiceLoopB - 15
    ) {
      const targetA = Math.max(0, this.practiceLoopA);
      this.engine.seek(targetA);
      this.session.resync(targetA);
      this.lastNowMs = targetA;
      if (this.mode === 'rhythm') {
        const { loopSpeedStep, playbackRate } = store.getState();
        if (loopSpeedStep > 0 && playbackRate < 1.0) {
          const nextRate = Math.min(1.0, Math.round((playbackRate + loopSpeedStep) * 100) / 100);
          if (nextRate !== playbackRate) {
            this.engine.setPlaybackRate(nextRate);
            store.setState({ playbackRate: nextRate }, 'settings:changed');
            if (this.el.practiceSpeedSelect) this.el.practiceSpeedSelect.value = String(nextRate);
          }
        }
      }
      return;
    }

    const layout = resolveBoardGridLayout(
      layer.boardShape,
      s.adaptBoardShape,
      layer.maxKeyUsed,
      false
    );
    const targetIdx = this.getTargetIndex(nowMs);

    // Continuous sub-ms fractional chord index in Rhythm mode so the highway flows smoothly
    let floatIdx = targetIdx;
    if (this.mode === 'rhythm' && this.frames.length > 0) {
      if (targetIdx <= 0) {
        const t0 = this.frames[0].time;
        floatIdx = t0 > 0 ? Math.max(0, Math.min(0, (nowMs - t0) / Math.max(200, t0))) : 0;
      } else if (targetIdx >= this.frames.length) {
        floatIdx = this.frames.length - 1;
      } else {
        const prevT = this.frames[targetIdx - 1].time;
        const nextT = this.frames[targetIdx].time;
        const span = Math.max(40, nextT - prevT);
        floatIdx = (targetIdx - 1) + Math.max(0, Math.min(1, (nowMs - prevT) / span));
      }
    }

    // Release manual strip pan automatically when active chord advances during play
    if (this.stripLastTargetIdx >= 0 && targetIdx !== this.stripLastTargetIdx && !this.stripDrag) {
      this.stripManualScrollPx = null;
      this.stripVelocityPx = 0;
      if (this.mode === 'rhythm' && this.engine.isPlaying && this.el.practiceStripCanvas && s.particlesEnabled !== false) {
        const b = getPracticeStripScrollBounds(this.el.practiceStripCanvas, this.frames.length);
        this.fxPool.spawnStrike(b.anchorX, b.height * 0.44, layer.rgb, 3, 18);
      }
    }
    this.stripLastTargetIdx = targetIdx;

    // Smooth inertial momentum after flicking OR exponential spring-glide when auto-following
    let renderScrollPx = this.stripManualScrollPx;
    if (this.el.practiceStripCanvas) {
      const bounds = getPracticeStripScrollBounds(this.el.practiceStripCanvas, this.frames.length);
      if (this.stripManualScrollPx !== null) {
        if (!this.stripDrag && Math.abs(this.stripVelocityPx) > 0.25) {
          const dtScale = Math.min(2.5, Math.max(0.4, dtMs / 16.67));
          this.stripManualScrollPx = Math.max(
            0,
            Math.min(bounds.maxScrollPx, this.stripManualScrollPx + this.stripVelocityPx * dtScale)
          );
          this.stripVelocityPx *= Math.pow(0.91, dtScale);
          if (Math.abs(this.stripVelocityPx) <= 0.25) this.stripVelocityPx = 0;
        }
        this.stripVisualScrollPx = this.stripManualScrollPx;
        renderScrollPx = this.stripManualScrollPx;
      } else {
        const targetScroll = bounds.autoScrollForIndex(this.mode === 'rhythm' ? floatIdx : targetIdx);
        if (this.stripVisualScrollPx === null || this.mode === 'rhythm') {
          this.stripVisualScrollPx = targetScroll;
        } else {
          this.stripVisualScrollPx = dampScroll(this.stripVisualScrollPx, targetScroll, dtMs, 0.02);
        }
        renderScrollPx = this.stripVisualScrollPx;
      }
    }
    this.stripLastFramePerf = perfNow;

    const ultraFx = Boolean(s.experimentalMode && s.expHdrBloom);
    if (this.el.practiceStripCanvas) {
      renderPracticeStrip(this.el.practiceStripCanvas, {
        frames: this.frames,
        targetIdx,
        floatIdx,
        rgb: layer.rgb,
        cols: layout.cols,
        rows: layout.rows,
        keyCount: layout.keyCount,
        scrollPx: renderScrollPx,
        hideHints: !this.showHints,
        isPlaying: Boolean(this.engine.isPlaying),
        loopA: this.practiceLoopA,
        loopB: this.practiceLoopB,
        loopEnabled: this.practiceLoopEnabled,
        fxPool: this.fxPool,
        ultraFx,
        perfNow
      });
    }

    let hintKeys = null;
    let nextHintKeys = null;
    if (this.showHints) {
      const targetFrame = targetIdx < this.frames.length ? this.frames[targetIdx] : null;
      const nextFrame = targetIdx + 1 < this.frames.length ? this.frames[targetIdx + 1] : null;
      if (this.mode === 'wait') {
        hintKeys = (s.waitingKeys && s.waitingKeys.length > 0)
          ? s.waitingKeys
          : (!this.engine.isPlaying && targetFrame ? targetFrame.keys : null);
        if (nextFrame && targetFrame && (nextFrame.time - targetFrame.time) <= 2200) {
          nextHintKeys = nextFrame.keys;
        }
      } else {
        hintKeys = !this.engine.isPlaying && targetFrame ? targetFrame.keys : null;
      }
    }

    if (this.el.practiceBoardCanvas) {
      renderSkyBoard(this.el.practiceBoardCanvas, {
        notesWindow: this.showHints ? notesWindow : [],
        showApproach: this.showHints && s.showApproach,
        approachWindowMs: approachScaled,
        hitFadeMs: hitScaled,
        mergedMode: false,
        singleLayerColor: layer.color,
        singleLayerRgb: layer.rgb,
        manualFlashes: this.interaction.practiceManualFlashes,
        liveHolds: this.interaction.practiceLiveHolds,
        globalSustain: this.engine.globalSustainEnabled,
        showKeyLabels: this.showHints,
        keyLabels: getKeyboardLayout(s.keyboardLayout).labels,
        boardShape: layer.boardShape,
        adaptBoardShape: s.adaptBoardShape,
        maxKeyUsed: layer.maxKeyUsed,
        waitingKeys: hintKeys,
        nextWaitingKeys: nextHintKeys,
        practiceMode: true,
        particlesEnabled: s.particlesEnabled,
        ultraFx,
        liteMode: Boolean(this.actions?.isMobileLiteActive?.()),
        constellationEnabled: Boolean(s.experimentalMode && s.expConstellation),
        ambientGlowEnabled: Boolean(s.experimentalMode && s.expAmbientGlow),
        nowPerf: perfNow
      });
    }

    this.syncTimeSlider(nowMs, false);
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
        ? `${n}/${n} · Xong`
        : `${doneCount}/${n}`;
    }
    if (this.el.practiceProgressFill) {
      const pct = n > 0 ? Math.min(100, (doneCount / n) * 100) : 0;
      this.el.practiceProgressFill.style.width = `${pct}%`;
    }
    if (this.el.practiceAccuracy) {
      this.el.practiceAccuracy.textContent = acc === null ? '--%' : `${acc}%`;
    }
    if (this.el.practiceStreak) {
      this.el.practiceStreak.textContent = String(st.streak);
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
