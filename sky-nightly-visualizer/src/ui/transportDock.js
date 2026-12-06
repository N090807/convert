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

    this.syncMasterAndSpeedUI();
    this.syncAbLoopUI();
    this.syncCompareWavUI();
  }

  onSongLoaded(song) {
    this._lastShownSec = -1;
    const isFreePlay = Boolean(song && song.isFreePlay);
    this.el.controlsDock?.classList.toggle('hidden', !song);
    this.el.controlsDock?.classList.toggle('free-play-mode', isFreePlay);
    this.el.freePlayBar?.classList.toggle('hidden', !isFreePlay);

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
      compareWavActive ? 'WAV gốc: Bật' : 'So sánh WAV',
      null,
      14
    );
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
    const label = this.engine.isPlaying ? 'Tạm dừng' : 'Phát';
    setButtonIconText(this.el.playPauseBtn, icon, label, null, 15);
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

  syncMasterAndSpeedUI() {
    const { masterVolume, playbackRate, transposeSemitones } = store.getState();
    const pct = Math.round(masterVolume * 100);
    this.el.masterVol.value = String(pct);
    this.el.masterVolLabel.textContent = `${pct}%`;

    if (this.el.speedSelect) {
      this.el.speedSelect.value = String(playbackRate);
    }
    if (this.el.speedGroup) {
      this.el.speedGroup.querySelectorAll('button[data-speed]').forEach((btn) => {
        btn.classList.toggle('active', parseFloat(btn.dataset.speed) === playbackRate);
      });
    }
    if (this.el.freePlayPitchLabel) {
      this.el.freePlayPitchLabel.textContent = transposeSemitones > 0
        ? `+${transposeSemitones}`
        : String(transposeSemitones);
    }
  }

  timelineClientXToMs(clientX) {
    const song = store.getState().song;
    if (!song) return 0;
    const rect = this.el.timelineWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * song.durationMs;
  }

  bindTimeline() {
    this.el.timelineWrap.addEventListener('pointerdown', (e) => {
      if (!store.getState().song) return;
      this.scrubbing = true;
      this.el.timelineWrap.setPointerCapture(e.pointerId);
      this.engine.seek(this.timelineClientXToMs(e.clientX));
    });

    this.el.timelineWrap.addEventListener('pointermove', (e) => {
      const song = store.getState().song;
      if (!song) return;
      const rect = this.el.timelineWrap.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const ms = (x / rect.width) * song.durationMs;
      this.el.timelineTooltip.style.left = `${x}px`;
      this.el.timelineTooltip.textContent = formatTime(ms);
      if (this.scrubbing) this.engine.seek(ms);
    });

    this.el.timelineWrap.addEventListener('pointerup', (e) => {
      if (this.scrubbing) {
        this.scrubbing = false;
        try { this.el.timelineWrap.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    });
  }

  bindTransport() {
    this.el.playPauseBtn.addEventListener('click', () => this.actions.togglePlayPause());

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

    if (this.el.speedSelect) {
      this.el.speedSelect.addEventListener('change', (e) => {
        const speed = parseFloat(e.target.value);
        if (!Number.isFinite(speed)) return;
        this.engine.setPlaybackRate(speed);
        store.setState({ playbackRate: speed }, 'settings:changed');
        saveSettings({ playbackRate: speed });
        e.target.blur();
      });
    }

    if (this.el.speedGroup) {
      this.el.speedGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-speed]');
        if (!btn) return;
        const speed = parseFloat(btn.dataset.speed);
        this.engine.setPlaybackRate(speed);
        store.setState({ playbackRate: speed }, 'settings:changed');
        saveSettings({ playbackRate: speed });
      });
    }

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
    const t = Math.round(this.engine.getCurrentTimeMs());
    let { loopB, loopEnabled } = store.getState();
    if (loopB !== null && t >= loopB - 200) {
      loopB = null;
      loopEnabled = false;
    }
    this.engine.setLoopConfig({ loopA: t, loopB, enabled: loopEnabled });
    store.setState({ loopA: t, loopB, loopEnabled }, 'loop:changed');
    showToast(`Đã đặt điểm Loop A: ${formatTime(t)}`);
  }

  setLoopB() {
    const song = store.getState().song;
    if (!song) return;
    const t = Math.round(this.engine.getCurrentTimeMs());
    let { loopA } = store.getState();
    if (loopA === null) {
      loopA = 0;
    }
    if (t <= loopA + 200) {
      showToast('Điểm B phải sau điểm A ít nhất 0.2s', { type: 'warn' });
      return;
    }
    this.engine.setLoopConfig({ loopA, loopB: t, enabled: true });
    store.setState({ loopA, loopB: t, loopEnabled: true }, 'loop:changed');
    showToast(`Đang lặp đoạn A–B: ${formatTime(loopA)} → ${formatTime(t)}`);
  }

  toggleAbLoop() {
    const { song, loopA, loopB, loopEnabled } = store.getState();
    if (!song) return;
    if (loopA === null || loopB === null || loopB - loopA < 200) {
      showToast('Hãy đặt điểm [A và B] trước khi bật lặp', { type: 'warn' });
      return;
    }
    const next = !loopEnabled;
    this.engine.setLoopConfig({ enabled: next });
    store.setState({ loopEnabled: next }, 'loop:changed');
    showToast(next ? `Bật A-B Loop (${formatTime(loopA)}–${formatTime(loopB)})` : 'Đã tắt A-B Loop');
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
      showToast('Đã xóa đoạn lặp');
    });
  }
}
