/**
 * Transport Dock Controller:
 * - Timeline scrubbing + tooltip
 * - Play/Pause, Restart, -5s/+5s
 * - A-B Loop controls
 * - Playback speed, Reset Mix, Master Volume
 */

import { formatTime } from '../config/skyConstants.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { buildTimelineDensityBitmap, buildTimelineDensityBitmapAsync } from '../renderer/timelineRenderer.js';
import { store } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { showToast } from './toast.js';
import { setButtonIconText } from './icons.js';
import { syncRangeSliderFill } from './formControls.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';
import { t } from '../i18n/index.js';

function formatRateLabel(rate) {
  const clean = Math.round(Number(rate || 1) * 100) / 100;
  return `${clean}x`;
}

export class TransportDock {
  constructor(el, engine, actions) {
    this.el = el;
    this.engine = engine;
    this.actions = actions;
    this.scrubbing = false;

    canvasManager.register(this.el.timelineCanvas);
    this.bindTimeline();
    this.bindTransport();
    this.bindAbLoop();

    store.on('song:loaded', (song) => this.onSongLoaded(song));
    store.on('timeline:rebuild', () => this.rebuildBitmap());
    store.on('playback:state', () => this.syncPlayButton());
    store.on('loop:changed', () => this.syncAbLoopUI());
    store.on('settings:changed', () => this.syncMasterAndSpeedUI());
    store.on('compareWav:changed', () => this.syncCompareWavUI());
    store.on('lang:changed', () => {
      this.syncPlayButton();
      this.syncCompareWavUI();
    });

    this.syncMasterAndSpeedUI();
    this.syncAbLoopUI();
    this.syncCompareWavUI();

    if (typeof ResizeObserver !== 'undefined' && this.el.controlsDock) {
      const updateDockHeightVar = () => {
        const h = this.el.controlsDock?.getBoundingClientRect().height || 0;
        if (h > 0 && typeof document !== 'undefined') {
          document.documentElement.style.setProperty('--dock-h', `${Math.round(h)}px`);
        }
      };
      this._dockResizeObserver = new ResizeObserver(updateDockHeightVar);
      this._dockResizeObserver.observe(this.el.controlsDock);
      updateDockHeightVar();
    }
  }

  setDockExpanded(open) {
    const next = Boolean(open);
    this.el.controlsDock?.classList.toggle('dock-expanded', next);
    this.el.dockMoreBtn?.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (!next) {
      this.closeSpeedPopover();
    }
  }

  syncMoreBadge() {
    if (!this.el.dockMoreBtn) return;
    const { loopA, loopB, loopEnabled, playbackRate, compareWavActive } = store.getState();
    const hasState =
      loopA !== null ||
      loopB !== null ||
      Boolean(loopEnabled) ||
      Math.abs((Number(playbackRate) || 1) - 1) > 0.005 ||
      Boolean(compareWavActive);
    this.el.dockMoreBtn.classList.toggle('has-state', hasState);
  }

  onSongLoaded(song) {
    this._lastShownSec = -1;
    const isFreePlay = Boolean(song && song.isFreePlay);
    this.el.controlsDock?.classList.toggle('hidden', !song);
    this.el.controlsDock?.classList.toggle('free-play-mode', isFreePlay);
    this.el.freePlayBar?.classList.toggle('hidden', !isFreePlay);
    this.setDockExpanded(false);

    this.el.totalTimeLabel.textContent = formatTime(song ? song.durationMs : 0);
    this.el.currentTimeLabel.textContent = '0:00';
    this.rebuildBitmap();
    this.clearAbLoop();
    this.syncPlayButton();
    this.syncMasterAndSpeedUI();
    this.syncCompareWavUI();
  }

  syncCompareWavUI() {
    const btn = this.el.compareWavBtn;
    if (!btn) return;
    const { hasReferenceWav, compareWavActive, song } = store.getState();
    const visible = Boolean(hasReferenceWav && song && !song.isFreePlay);
    btn.classList.toggle('hidden', !visible);
    btn.classList.toggle('active', Boolean(compareWavActive && visible));
    setButtonIconText(
      btn,
      'compare',
      compareWavActive ? t('transport.compareWavOn') : t('transport.compareWav'),
      null,
      14
    );
    this.syncMoreBadge();
  }

  rebuildBitmap() {
    const seq = (this._bitmapSeq || 0) + 1;
    this._bitmapSeq = seq;
    const { song, globalSustainEnabled } = store.getState();
    if (!song || !Array.isArray(song.notes) || song.notes.length <= 1200) {
      const bitmap = buildTimelineDensityBitmap(song, globalSustainEnabled);
      store.setState({ timelineBitmap: bitmap }, null);
      return;
    }
    buildTimelineDensityBitmapAsync(song, globalSustainEnabled, () => this._bitmapSeq !== seq)
      .then((bitmap) => {
        if (bitmap && this._bitmapSeq === seq) {
          store.setState({ timelineBitmap: bitmap }, null);
        }
      })
      .catch(() => {});
  }

  syncPlayButton() {
    const icon = this.engine.isPlaying ? 'pause' : 'play';
    const label = this.engine.isPlaying ? t('common.pause') : t('common.play');
    setButtonIconText(this.el.playPauseBtn, icon, label, null, 15);
    this.el.playPauseBtn?.setAttribute('aria-label', label);
    if (this.el.ytPlayPauseBtn) {
      setButtonIconText(this.el.ytPlayPauseBtn, icon, label, null, 14);
    }
  }

  syncTimeDisplay(nowMs) {
    const wholeSec = Math.max(0, Math.floor(nowMs / 1000));
    if (this._lastShownSec === wholeSec) return;
    this._lastShownSec = wholeSec;
    this.el.currentTimeLabel.textContent = formatTime(wholeSec * 1000);
  }

  hasOpenSpeedPopover() {
    return isElementOpen(this.el.speedPopover);
  }

  closeSpeedPopover() {
    if (!this.el.speedPopover) return;
    closeAnimated(this.el.speedPopover, 145);
    this.el.speedMenuBtn?.setAttribute('aria-expanded', 'false');
  }

  applyPlaybackSpeed(rawSpeed) {
    const parsed = parseFloat(rawSpeed);
    if (!Number.isFinite(parsed)) return;
    const speed = Math.max(0.1, Math.min(4, Math.round(parsed * 100) / 100));
    this.engine.setPlaybackRate(speed);
    store.setState({ playbackRate: speed }, 'settings:changed');
    saveSettings({ playbackRate: speed });
  }

  syncMasterAndSpeedUI() {
    const { masterVolume, playbackRate, transposeSemitones } = store.getState();
    const pct = Math.round(masterVolume * 100);
    this.el.masterVol.value = String(pct);
    this.el.masterVolLabel.textContent = `${pct}%`;
    syncRangeSliderFill(this.el.masterVol);

    const cleanRate = Math.round((Number(playbackRate) || 1) * 100) / 100;
    if (this.el.speedBtnLabel) {
      this.el.speedBtnLabel.textContent = formatRateLabel(cleanRate);
    }
    if (this.el.speedMenuBtn) {
      this.el.speedMenuBtn.classList.toggle('active', Math.abs(cleanRate - 1) > 0.005);
    }
    if (this.el.speedCustomInput && document.activeElement !== this.el.speedCustomInput) {
      this.el.speedCustomInput.value = String(cleanRate);
    }
    if (this.el.speedRangeSlider) {
      this.el.speedRangeSlider.value = String(cleanRate);
      syncRangeSliderFill(this.el.speedRangeSlider);
    }
    if (this.el.speedPresetGrid) {
      this.el.speedPresetGrid.querySelectorAll('button[data-speed]').forEach((btn) => {
        btn.classList.toggle('active', Math.abs(parseFloat(btn.dataset.speed) - cleanRate) < 0.005);
      });
    }
    if (this.el.freePlayPitchLabel) {
      this.el.freePlayPitchLabel.textContent = transposeSemitones > 0
        ? `+${transposeSemitones}`
        : String(transposeSemitones);
    }
    this.syncMoreBadge();
  }

  timelineClientXToMs(clientX) {
    const song = store.getState().song;
    if (!song) return 0;
    const rect = this.el.timelineWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * song.durationMs;
  }

  bindTimeline() {
    let touchPending = null;
    const wrap = this.el.timelineWrap;
    const clearPreview = () => wrap.classList.remove('seeking');
    wrap.addEventListener('pointerleave', clearPreview);
    wrap.addEventListener('pointerdown', (e) => {
      if (!store.getState().song) return;
      if (e.pointerType === 'touch') {
        // Yield to vertical touch scrolling if user swipes up/down over the timeline bar
        touchPending = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY
        };
        return;
      }
      this.scrubbing = true;
      this.el.timelineWrap.setPointerCapture(e.pointerId);
      this.engine.seek(this.timelineClientXToMs(e.clientX));
    });

    this.el.timelineWrap.addEventListener('pointermove', (e) => {
      const song = store.getState().song;
      if (!song) return;
      if (touchPending && e.pointerId === touchPending.pointerId && !this.scrubbing) {
        const dx = e.clientX - touchPending.startX;
        const dy = e.clientY - touchPending.startY;
        if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
          touchPending = null;
          clearPreview();
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          this.scrubbing = true;
          touchPending = null;
          try { this.el.timelineWrap.setPointerCapture(e.pointerId); } catch (_) {}
        }
      }
      const rect = this.el.timelineWrap.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const ms = (x / rect.width) * song.durationMs;
      wrap.style.setProperty('--seek-x', `${x}px`);
      wrap.classList.add('seeking');
      const hundredths = Math.floor(ms / 10) % 100;
      this.el.timelineTooltip.textContent = `${formatTime(ms)}.${String(hundredths).padStart(2, '0')}`;
      if (this.scrubbing) this.engine.seek(ms);
    });

    const endScrub = (e) => {
      if (e.pointerType === 'touch' || e.type === 'pointercancel') clearPreview();
      if (touchPending && e.pointerId === touchPending.pointerId) {
        const isCleanTap = e.type === 'pointerup';
        touchPending = null;
        if (isCleanTap && store.getState().song) {
          this.engine.seek(this.timelineClientXToMs(e.clientX));
        }
      }
      if (this.scrubbing) {
        this.scrubbing = false;
        try { this.el.timelineWrap.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    };
    this.el.timelineWrap.addEventListener('pointerup', endScrub);
    this.el.timelineWrap.addEventListener('pointercancel', endScrub);
  }

  bindTransport() {
    this.el.playPauseBtn.addEventListener('click', () => this.actions.togglePlayPause());

    this.el.dockMoreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setDockExpanded(!this.el.controlsDock?.classList.contains('dock-expanded'));
    });

    this.el.restartBtn.addEventListener('click', () => {
      if (!store.getState().song) return;
      this.engine.seek(0);
      if (!this.engine.isPlaying) {
        this.engine.play();
        this.syncPlayButton();
      }
    });

    this.el.back5Btn.addEventListener('click', () => {
      if (store.getState().song) {
        this.engine.seek(this.engine.getCurrentTimeMs() - 5000);
      }
    });

    this.el.fwd5Btn.addEventListener('click', () => {
      if (store.getState().song) {
        this.engine.seek(this.engine.getCurrentTimeMs() + 5000);
      }
    });

    if (this.el.speedMenuBtn && this.el.speedPopover) {
      this.el.speedMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !isElementOpen(this.el.speedPopover);
        this.actions.closeHeaderMenus?.();
        if (willOpen) {
          openAnimated(this.el.speedPopover);
          this.el.speedMenuBtn.setAttribute('aria-expanded', 'true');
          this.syncMasterAndSpeedUI();
        } else {
          this.closeSpeedPopover();
        }
      });

      this.el.speedPopover.addEventListener('click', (e) => e.stopPropagation());

      document.addEventListener('click', (e) => {
        if (!this.hasOpenSpeedPopover()) return;
        if (!this.el.speedGroup?.contains(e.target)) {
          this.closeSpeedPopover();
        }
      });
    }

    this.el.speedStepDownBtn?.addEventListener('click', () => {
      this.applyPlaybackSpeed((store.getState().playbackRate || 1) - 0.05);
    });
    this.el.speedStepUpBtn?.addEventListener('click', () => {
      this.applyPlaybackSpeed((store.getState().playbackRate || 1) + 0.05);
    });
    this.el.speedPopoverCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeSpeedPopover();
    });

    if (this.el.speedCustomInput) {
      this.el.speedCustomInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.applyPlaybackSpeed(this.el.speedCustomInput.value);
          this.el.speedCustomInput.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.closeSpeedPopover();
        }
      });
      this.el.speedCustomInput.addEventListener('change', () => {
        this.applyPlaybackSpeed(this.el.speedCustomInput.value);
      });
    }

    this.el.speedRangeSlider?.addEventListener('input', (e) => {
      this.applyPlaybackSpeed(e.target.value);
    });

    this.el.speedPresetGrid?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-speed]');
      if (!btn) return;
      this.applyPlaybackSpeed(btn.dataset.speed);
    });

    this.el.freePlayPitchDownBtn?.addEventListener('click', () => {
      this.actions.setTranspose(store.getState().transposeSemitones - 1);
    });
    this.el.freePlayPitchUpBtn?.addEventListener('click', () => {
      this.actions.setTranspose(store.getState().transposeSemitones + 1);
    });
    this.el.freePlayDemoBtn?.addEventListener('click', () => {
      this.actions.loadDemoSong();
    });
    this.el.freePlayStudioBtn?.addEventListener('click', () => {
      this.actions.togglePhoneStudio?.();
    });

    const updateMasterVol = (pct) => {
      const clamped = Math.max(0, Math.min(200, Math.round(pct)));
      const vol = clamped / 100;
      this.engine.setMasterVolume(vol);
      store.setState({ masterVolume: vol }, 'settings:changed');
      saveSettings({ masterVolume: vol });
    };

    this.el.masterVol.addEventListener('input', (e) => updateMasterVol(Number(e.target.value)));
    this.el.masterVol.addEventListener('dblclick', () => updateMasterVol(100));
    this.el.resetMixBtn.addEventListener('click', () => this.actions.resetAllLayerMix());
    this.el.compareWavBtn?.addEventListener('click', () => this.actions.toggleCompareWav?.());
  }

  setLoopA() {
    const song = store.getState().song;
    if (!song) return;
    const nowMs = Math.round(this.engine.getCurrentTimeMs());
    let { loopB, loopEnabled } = store.getState();
    if (loopB !== null && nowMs >= loopB - 200) {
      loopB = null;
      loopEnabled = false;
    }
    this.engine.setLoopConfig({ loopA: nowMs, loopB, enabled: loopEnabled });
    store.setState({ loopA: nowMs, loopB, loopEnabled }, 'loop:changed');
    showToast(t('toast.loopA', { time: formatTime(nowMs) }));
  }

  setLoopB() {
    const song = store.getState().song;
    if (!song) return;
    const nowMs = Math.round(this.engine.getCurrentTimeMs());
    let { loopA } = store.getState();
    if (loopA === null) {
      loopA = 0;
    }
    if (nowMs <= loopA + 200) {
      showToast(t('toast.loopBInvalid'), { type: 'warn' });
      return;
    }
    this.engine.setLoopConfig({ loopA, loopB: nowMs, enabled: true });
    store.setState({ loopA, loopB: nowMs, loopEnabled: true }, 'loop:changed');
    showToast(t('toast.loopAB', { a: formatTime(loopA), b: formatTime(nowMs) }));
  }

  toggleAbLoop() {
    const { song, loopA, loopB, loopEnabled } = store.getState();
    if (!song) return;
    if (loopA === null || loopB === null || loopB - loopA < 200) {
      showToast(t('toast.loopNeedBoth'), { type: 'warn' });
      return;
    }
    const next = !loopEnabled;
    this.engine.setLoopConfig({ enabled: next });
    store.setState({ loopEnabled: next }, 'loop:changed');
    showToast(next ? t('toast.loopEnabled', { a: formatTime(loopA), b: formatTime(loopB) }) : t('toast.loopDisabled'));
  }

  clearAbLoop() {
    this.engine.setLoopConfig({ enabled: false, loopA: null, loopB: null });
    store.setState({ loopEnabled: false, loopA: null, loopB: null }, 'loop:changed');
  }

  syncAbLoopUI() {
    const { loopA, loopB, loopEnabled } = store.getState();
    const hasA = loopA !== null;
    const hasB = loopB !== null;
    const hasBoth = hasA && hasB && loopB - loopA >= 200;

    this.el.loopABtn.classList.toggle('active', hasA);
    this.el.loopBBtn.classList.toggle('active', hasB);
    this.el.loopToggleBtn.classList.toggle('active', Boolean(loopEnabled && hasBoth));
    this.el.loopClearBtn.classList.toggle('hidden', !hasA && !hasB);
    this.el.loopRangeLabel.classList.toggle('hidden', !hasA && !hasB);

    if (hasA || hasB) {
      this.el.abLoopDrawer?.classList.remove('hidden');
      this.el.loopDrawerBtn?.classList.add('active');
      const aStr = hasA ? formatTime(loopA) : '--:--';
      const bStr = hasB ? formatTime(loopB) : '--:--';
      this.el.loopRangeLabel.textContent = `${aStr}–${bStr}`;
    } else if (this.el.abLoopDrawer && this.el.loopDrawerBtn) {
      const drawerOpen = !this.el.abLoopDrawer.classList.contains('hidden');
      this.el.loopDrawerBtn.classList.toggle('active', drawerOpen);
    }
    this.syncMoreBadge();
  }

  bindAbLoop() {
    if (this.el.loopDrawerBtn && this.el.abLoopDrawer) {
      this.el.loopDrawerBtn.addEventListener('click', () => {
        const isNowHidden = this.el.abLoopDrawer.classList.toggle('hidden');
        this.el.loopDrawerBtn.classList.toggle('active', !isNowHidden);
      });
    }
    this.el.loopABtn.addEventListener('click', () => this.setLoopA());
    this.el.loopBBtn.addEventListener('click', () => this.setLoopB());
    this.el.loopToggleBtn.addEventListener('click', () => this.toggleAbLoop());
    this.el.loopClearBtn.addEventListener('click', () => {
      this.clearAbLoop();
      this.el.abLoopDrawer?.classList.add('hidden');
      this.el.loopDrawerBtn?.classList.remove('active');
      showToast(t('toast.loopCleared'));
    });
  }
}
