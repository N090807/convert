/**
 * YouTube-style Fullscreen, Clean Mode, Auto-Hiding HUD & Center Flash Feedback.
 */

import { formatTime } from '../config/skyConstants.js';
import { store } from '../state/store.js';
import { svgIcon, setButtonIconText } from '../ui/icons.js';

export class YoutubeHudController {
  constructor(el, engine, actions) {
    this.el = el;
    this.engine = engine;
    this.actions = actions;

    this.idleTimer = null;
    this.flashTimer = null;
    this.pointerOverOverlay = false;
    this.ytScrubbing = false;

    this.bindEvents();

    store.on('song:loaded', (song) => {
      if (this.el.ytTitleChip) {
        this.el.ytTitleChip.textContent = song ? song.name : 'Sky Nightly Visualizer';
      }
      this.updateProgress(0);
    });
    store.on('view:changed', () => {
      if (this.isImmersiveMode()) this.revealHud(!this.engine.isPlaying);
    });
  }

  isImmersiveMode() {
    const s = store.getState();
    return s.isFullscreen || s.cleanMode || s.phoneStudio;
  }

  flashCenterIcon(symbol) {
    if (!this.isImmersiveMode() || !this.el.ytCenterFlash) return;
    if (symbol === 'play' || symbol === 'pause' || symbol === 'restart') {
      this.el.ytCenterFlash.innerHTML = svgIcon(symbol, 28);
    } else {
      this.el.ytCenterFlash.textContent = symbol;
    }
    this.el.ytCenterFlash.classList.add('show');
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.el.ytCenterFlash.classList.remove('show');
    }, 420);
  }

  clearIdleState() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    document.body.classList.remove('yt-hud-visible', 'yt-idle');
  }

  forceHideCursorAndHud() {
    this.pointerOverOverlay = false;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    document.body.classList.remove('yt-hud-visible');
    document.body.classList.add('yt-idle');
  }

  revealHud(keepVisible = false) {
    if (!this.isImmersiveMode()) {
      this.clearIdleState();
      return;
    }
    document.body.classList.add('yt-hud-visible');
    document.body.classList.remove('yt-idle');
    clearTimeout(this.idleTimer);

    if (keepVisible || this.pointerOverOverlay) return;

    // Auto-hide HUD and cursor after 2.4s idle (YouTube behavior)
    this.idleTimer = setTimeout(() => {
      const s = store.getState();
      if (!this.isImmersiveMode() || this.pointerOverOverlay) return;
      if (!this.engine.isPlaying && !s.phoneStudio) return;
      document.body.classList.remove('yt-hud-visible');
      document.body.classList.add('yt-idle');
    }, 2400);
  }

  updateProgress(nowMs) {
    const song = store.getState().song;
    const dur = song ? song.durationMs : 0;
    const pct = dur > 0 ? Math.max(0, Math.min(100, (nowMs / dur) * 100)) : 0;
    const timeStr = `${formatTime(nowMs)} / ${formatTime(dur)}`;
    if (this.el.ytTimelineFill) this.el.ytTimelineFill.style.width = `${pct}%`;
    if (this.el.ytTimeText) this.el.ytTimeText.textContent = timeStr;
    if (this.el.phoneProgressFill) this.el.phoneProgressFill.style.width = `${pct}%`;
    if (this.el.phoneProgressTime) this.el.phoneProgressTime.textContent = timeStr;
  }

  syncFullscreenUI(isFs) {
    const appMode = Boolean(isFs && store.getState().mobileAppFullscreen);
    if (!isFs) {
      store.setState({ mobileAppFullscreen: false }, null);
      document.body.classList.remove('app-immersive-fs');
    }
    if (appMode) {
      store.setState({ isFullscreen: false }, null);
      document.body.classList.remove('yt-fullscreen');
      document.body.classList.add('app-immersive-fs');
      if (!this.isImmersiveMode()) this.clearIdleState();
      store.emit('fullscreen:changed', { isFullscreen: true, appMode: true });
      return;
    }

    store.setState({ isFullscreen: isFs }, null);
    document.body.classList.toggle('yt-fullscreen', isFs);
    if (this.el.fullscreenBtn) {
      this.el.fullscreenBtn.classList.toggle('active', isFs);
      const navLabel = isFs ? 'Thoát toàn màn hình' : 'Toàn màn hình';
      const tipText = `${navLabel} (F)`;
      this.el.fullscreenBtn.dataset.tip = tipText;
      this.el.fullscreenBtn.setAttribute('aria-label', tipText);
      this.el.fullscreenBtn.innerHTML =
        `${svgIcon(isFs ? 'exitFullscreen' : 'fullscreen', 16)}` +
        `<span class="sidebar-nav-label">${navLabel}</span>` +
        `<span class="sidebar-nav-kbd">F</span>`;
      if (typeof document !== 'undefined' && document.activeElement === this.el.fullscreenBtn) {
        this.el.fullscreenBtn.blur();
      }
    }
    if (this.el.phoneFsBtn) {
      const phoneLabel = isFs ? 'Thoát toàn màn hình' : 'Toàn màn hình';
      setButtonIconText(
        this.el.phoneFsBtn,
        isFs ? 'exitFullscreen' : 'fullscreen',
        phoneLabel
      );
      this.el.phoneFsBtn.title = `${phoneLabel} (F)`;
      this.el.phoneFsBtn.classList.toggle('active', isFs);
      if (typeof document !== 'undefined' && document.activeElement === this.el.phoneFsBtn) {
        this.el.phoneFsBtn.blur();
      }
    }
    if (this.el.ytExitFsBtn) {
      setButtonIconText(
        this.el.ytExitFsBtn,
        isFs ? 'exitFullscreen' : 'close',
        isFs ? 'Thoát FS' : 'Thoát Clean',
        null,
        14
      );
    }
    if (isFs) this.revealHud(!this.engine.isPlaying);
    else if (!this.isImmersiveMode()) this.clearIdleState();
    store.emit('fullscreen:changed', { isFullscreen: isFs, appMode: false });
  }

  async toggleFullscreen() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const state = store.getState();
    const isFs = state.isFullscreen;
    try {
      // Promote app-immersive fullscreen (browser bar hidden) directly to cinema YouTube fullscreen
      if (fsEl && state.mobileAppFullscreen) {
        store.setState({ mobileAppFullscreen: false }, null);
        document.body.classList.remove('app-immersive-fs');
        this.syncFullscreenUI(true);
        return;
      }
      if (!fsEl && !isFs) {
        store.setState({ mobileAppFullscreen: false }, null);
        document.body.classList.remove('app-immersive-fs');
        const root = document.documentElement;
        if (root.requestFullscreen) await root.requestFullscreen();
        else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
        else this.syncFullscreenUI(true);
      } else if (fsEl) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } else {
        this.syncFullscreenUI(false);
      }
    } catch (_) {
      this.syncFullscreenUI(!isFs);
    }
  }

  setCleanMode(on) {
    store.setState({ cleanMode: on }, null);
    document.body.classList.toggle('clean-mode', on);
    if (this.el.cleanModeBtn) this.el.cleanModeBtn.classList.toggle('active', on);
    if (on) this.revealHud(!this.engine.isPlaying);
    else if (!this.isImmersiveMode()) this.clearIdleState();
  }

  ytClientXToMs(clientX) {
    const song = store.getState().song;
    if (!song) return 0;
    const rect = this.el.ytTimelineBar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * song.durationMs;
  }

  bindEvents() {
    [this.el.ytHud, this.el.phoneStudioPanel].forEach((panel) => {
      if (!panel) return;
      panel.addEventListener('pointerenter', () => {
        this.pointerOverOverlay = true;
        this.revealHud(true);
      });
      panel.addEventListener('pointerleave', () => {
        this.pointerOverOverlay = false;
        this.revealHud(false);
      });
    });

    window.addEventListener('pointermove', () => {
      if (this.isImmersiveMode()) this.revealHud(false);
    }, { passive: true });

    const onBrowserFsChange = () => {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      this.syncFullscreenUI(isFs);
    };
    document.addEventListener('fullscreenchange', onBrowserFsChange);
    document.addEventListener('webkitfullscreenchange', onBrowserFsChange);

    if (this.el.fullscreenBtn) {
      this.el.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
    }
    if (this.el.cleanModeBtn) {
      this.el.cleanModeBtn.addEventListener('click', () => this.setCleanMode(!store.getState().cleanMode));
    }
    if (this.el.exitCleanBtn) {
      this.el.exitCleanBtn.addEventListener('click', () => this.setCleanMode(false));
    }

    if (this.el.ytTimelineBar) {
      this.el.ytTimelineBar.addEventListener('pointerdown', (e) => {
        if (!store.getState().song) return;
        this.ytScrubbing = true;
        this.el.ytTimelineBar.setPointerCapture(e.pointerId);
        this.engine.seek(this.ytClientXToMs(e.clientX));
        this.revealHud(true);
      });
      this.el.ytTimelineBar.addEventListener('pointermove', (e) => {
        if (!this.ytScrubbing || !store.getState().song) return;
        this.engine.seek(this.ytClientXToMs(e.clientX));
      });
      this.el.ytTimelineBar.addEventListener('pointerup', (e) => {
        if (!this.ytScrubbing) return;
        this.ytScrubbing = false;
        try { this.el.ytTimelineBar.releasePointerCapture(e.pointerId); } catch (_) {}
        this.revealHud(false);
      });
    }

    if (this.el.ytPlayPauseBtn) {
      this.el.ytPlayPauseBtn.addEventListener('click', () => {
        this.actions.togglePlayPause();
        this.flashCenterIcon(this.engine.isPlaying ? 'play' : 'pause');
        this.revealHud(!this.engine.isPlaying);
      });
    }
    if (this.el.ytRestartBtn) {
      this.el.ytRestartBtn.addEventListener('click', () => {
        if (!store.getState().song) return;
        this.engine.seek(0);
        if (!this.engine.isPlaying) {
          this.engine.play();
          store.emit('playback:state', { isPlaying: true });
        }
        this.flashCenterIcon('restart');
        this.revealHud(false);
      });
    }
    if (this.el.ytBack5Btn) {
      this.el.ytBack5Btn.addEventListener('click', () => {
        if (!store.getState().song) return;
        this.engine.seek(this.engine.getCurrentTimeMs() - 5000);
        this.flashCenterIcon('-5s');
        this.revealHud(false);
      });
    }
    if (this.el.ytFwd5Btn) {
      this.el.ytFwd5Btn.addEventListener('click', () => {
        if (!store.getState().song) return;
        this.engine.seek(this.engine.getCurrentTimeMs() + 5000);
        this.flashCenterIcon('+5s');
        this.revealHud(false);
      });
    }
    if (this.el.ytViewBtn) {
      this.el.ytViewBtn.addEventListener('click', () => {
        this.actions.toggleViewMode();
        this.revealHud(false);
      });
    }
    if (this.el.ytPhoneBtn) {
      this.el.ytPhoneBtn.addEventListener('click', () => {
        this.actions.togglePhoneStudio();
      });
    }
    if (this.el.ytExitFsBtn) {
      this.el.ytExitFsBtn.addEventListener('click', () => {
        const s = store.getState();
        if (s.isFullscreen) this.toggleFullscreen();
        else if (s.cleanMode) this.setCleanMode(false);
      });
    }
  }
}
