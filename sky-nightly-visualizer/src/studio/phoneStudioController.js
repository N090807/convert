/**
 * Phone Video Studio Controller Pro:
 * - Aspect ratios: 9:16, 4:5, 16:9, Fill
 * - Non-destructive auto column layout calculation
 * - Quick layer solo buttons & Safe-Zone guide overlay
 * - Creator Pro: Theme / Chroma Key selector, Video Resolution (720p/1080p/2K), Watermark, Spectrum & .lrc Lyrics
 */

import { SKY_THEMES } from '../config/skyConstants.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { store } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { showToast } from '../ui/toast.js';

export class PhoneStudioController {
  constructor(el, engine, youtubeHud, countdown, actions) {
    this.el = el;
    this.engine = engine;
    this.youtubeHud = youtubeHud;
    this.countdown = countdown;
    this.actions = actions;

    if (this.el.phoneSpectrumCanvas) {
      canvasManager.register(this.el.phoneSpectrumCanvas);
    }

    this.populateThemes();
    this.bindEvents();

    store.on('song:loaded', (song) => {
      this.syncSongBanner(song);
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    store.on('layer:updated', () => {
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    store.on('layers:reset', () => {
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    store.on('view:changed', () => this.syncViewBtnLabel());
    store.on('settings:changed', () => this.syncAllUI());
    store.on('lyrics:changed', () => this.syncLyricText(''));

    this.syncAllUI();
    this.syncSongBanner(store.getState().song);
  }

  populateThemes() {
    if (!this.el.phoneThemeSelect) return;
    this.el.phoneThemeSelect.innerHTML = '';
    for (const theme of Object.values(SKY_THEMES)) {
      const opt = document.createElement('option');
      opt.value = theme.id;
      opt.textContent = theme.label;
      this.el.phoneThemeSelect.appendChild(opt);
    }
  }

  syncSongBanner(song) {
    if (!this.el.phoneSongTitle || !this.el.phoneSongSub) return;
    if (!song) {
      this.el.phoneSongTitle.textContent = 'Sky Nightly Visualizer';
      this.el.phoneSongSub.textContent = 'BPM: -- · Pitch: C';
      return;
    }
    this.el.phoneSongTitle.textContent = song.name;
    this.el.phoneSongSub.textContent = `BPM: ${song.bpm} · Pitch: ${song.pitch} · ${song.layers.length} layers`;
  }

  syncLyricText(text) {
    if (!this.el.phoneLyricLine) return;
    const clean = (text || '').trim();
    this.el.phoneLyricLine.textContent = clean;
    this.el.phoneLyricLine.classList.toggle('hidden', clean.length === 0);
  }

  getEffectiveColumnCount() {
    const s = store.getState();
    if (s.phoneCols === '1' || s.phoneCols === '2') {
      return Number(s.phoneCols);
    }
    if (s.phoneRatio === '16-9' || s.phoneRatio === 'fill') {
      return 3;
    }
    if (!s.song) return 2;
    const visibleCount = s.song.layers.filter((_, i) =>
      s.phoneHideMuted ? this.engine.isLayerAudible(i) : true
    ).length;
    return visibleCount <= 3 ? 1 : 2;
  }

  applyRatio(ratio) {
    store.setState({ phoneRatio: ratio }, null);
    saveSettings({ phoneRatio: ratio });
    document.body.dataset.phoneRatio = ratio;
    if (this.el.phoneRatioGroup) {
      this.el.phoneRatioGroup.querySelectorAll('button[data-ratio]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.ratio === ratio);
      });
    }
    this.applyEffectiveCols();
  }

  applyColsPreference(cols) {
    store.setState({ phoneCols: cols }, null);
    saveSettings({ phoneCols: cols });
    if (this.el.phoneColsGroup) {
      this.el.phoneColsGroup.querySelectorAll('button[data-cols]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.cols === cols);
      });
    }
    this.applyEffectiveCols();
  }

  applyEffectiveCols() {
    const s = store.getState();
    const effective = this.getEffectiveColumnCount();
    document.body.dataset.phoneCols = s.phoneCols === 'auto' && (s.phoneRatio === '16-9' || s.phoneRatio === 'fill')
      ? 'auto'
      : String(effective);
  }

  syncDisplayToggles() {
    const s = store.getState();
    if (this.el.phoneShowTitle) this.el.phoneShowTitle.checked = s.phoneShowTitle;
    if (this.el.phoneShowProgress) this.el.phoneShowProgress.checked = s.phoneShowProgress;
    if (this.el.phoneHideMuted) this.el.phoneHideMuted.checked = s.phoneHideMuted;
    if (this.el.phoneShowBorder) this.el.phoneShowBorder.checked = s.phoneShowBorder;
    if (this.el.phoneSafeZoneChk) this.el.phoneSafeZoneChk.checked = s.phoneSafeZone;

    document.body.classList.toggle('phone-hide-title', !s.phoneShowTitle);
    document.body.classList.toggle('phone-hide-progress', !s.phoneShowProgress);
    document.body.classList.toggle('phone-hide-muted', s.phoneHideMuted);
    document.body.classList.toggle('phone-no-border', !s.phoneShowBorder);
    document.body.classList.toggle('phone-safe-zone-on', Boolean(s.phoneSafeZone && s.phoneStudio));
    document.body.classList.toggle('phone-spectrum-on', Boolean(s.spectrumEnabled && s.phoneStudio));

    if (this.el.phoneWatermark) {
      this.el.phoneWatermark.textContent = (s.watermarkText || '').trim();
    }
  }

  syncViewBtnLabel() {
    if (!this.el.phoneViewBtn) return;
    this.el.phoneViewBtn.textContent = store.getState().viewMode === 'multi'
      ? 'Đang xem: Lưới đa tầng (Đổi sang 1 Bàn phím)'
      : 'Đang xem: 1 Bàn phím gộp (Đổi sang Lưới)';
  }

  syncCountdownUI() {
    if (!this.el.phoneCountdownGroup) return;
    const sec = store.getState().countdownSec;
    this.el.phoneCountdownGroup.querySelectorAll('button[data-sec]').forEach((btn) => {
      btn.classList.toggle('active', parseInt(btn.dataset.sec, 10) === sec);
    });
  }

  syncCreatorProUI() {
    const s = store.getState();
    if (this.el.phoneThemeSelect) {
      this.el.phoneThemeSelect.value = s.themeId;
    }
    if (this.el.phoneWatermarkInput && document.activeElement !== this.el.phoneWatermarkInput) {
      this.el.phoneWatermarkInput.value = s.watermarkText || '';
    }
    if (this.el.phoneResGroup) {
      this.el.phoneResGroup.querySelectorAll('button[data-res]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.res === s.videoResolution);
      });
    }
  }

  syncAllUI() {
    const s = store.getState();
    document.body.dataset.phoneRatio = s.phoneRatio;
    if (this.el.phoneRatioGroup) {
      this.el.phoneRatioGroup.querySelectorAll('button[data-ratio]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.ratio === s.phoneRatio);
      });
    }
    if (this.el.phoneColsGroup) {
      this.el.phoneColsGroup.querySelectorAll('button[data-cols]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.cols === s.phoneCols);
      });
    }
    this.applyEffectiveCols();
    this.syncDisplayToggles();
    this.syncViewBtnLabel();
    this.syncCountdownUI();
    this.syncCreatorProUI();
  }

  renderQuickSoloChips() {
    if (!this.el.phoneQuickSolo) return;
    const container = this.el.phoneQuickSolo;
    container.innerHTML = '';
    const song = store.getState().song;
    if (!song) return;

    const anySolo = song.layers.some((l) => l.solo);

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `quick-solo-chip${!anySolo ? ' active' : ''}`;
    allBtn.textContent = 'Tất cả';
    allBtn.title = 'Nghe toàn bộ các tầng không bị Mute';
    allBtn.addEventListener('click', () => {
      song.layers.forEach((l, idx) => {
        l.solo = false;
        store.emit('layer:updated', { index: idx });
      });
      this.engine.updateLayerGains();
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    container.appendChild(allBtn);

    song.layers.forEach((layer, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `quick-solo-chip${layer.solo ? ' active' : ''}`;
      btn.style.setProperty('--layer-color', layer.color);
      btn.textContent = `#${idx + 1}`;
      btn.title = `Solo nhanh: ${layer.alias}`;
      btn.addEventListener('click', () => {
        const nextSolo = !layer.solo;
        song.layers.forEach((l, i) => {
          l.solo = i === idx ? nextSolo : false;
          if (i === idx && nextSolo) l.muted = false;
          store.emit('layer:updated', { index: i });
        });
        this.engine.updateLayerGains();
        this.renderQuickSoloChips();
        this.applyEffectiveCols();
      });
      container.appendChild(btn);
    });
  }

  async startCleanPlay() {
    const s = store.getState();
    if (!s.song) {
      showToast('Hãy mở tệp Skysheet .json trước khi phát', { type: 'warn' });
      return;
    }

    this.youtubeHud.forceHideCursorAndHud();
    document.body.classList.remove('phone-safe-zone-on');

    const proceeded = await this.countdown.run(s.countdownSec, 'Chuẩn bị phát sạch...');
    if (!proceeded) {
      this.syncDisplayToggles();
      this.youtubeHud.revealHud(true);
      return;
    }

    this.engine.pause();
    this.engine.seek(0);
    this.youtubeHud.updateProgress(0);
    this.engine.play();
    store.emit('playback:state', { isPlaying: true });
  }

  setActive(on) {
    if (on) {
      this.actions.exitFocusAndPractice?.();
    }
    store.setState({ phoneStudio: on }, null);
    document.body.classList.toggle('phone-studio', on);
    if (this.el.phoneStudioBtn) this.el.phoneStudioBtn.classList.toggle('active', on);
    if (this.el.ytPhoneBtn) this.el.ytPhoneBtn.classList.toggle('active', on);

    if (on) {
      this.syncAllUI();
      this.renderQuickSoloChips();
      this.youtubeHud.revealHud(!this.engine.isPlaying);
      showToast('Đã bật Studio Quay ĐT · Nhấn P hoặc Esc để thoát', 2600);
    } else {
      document.body.classList.remove('phone-safe-zone-on', 'phone-spectrum-on');
      if (!this.youtubeHud.isImmersiveMode()) {
        this.youtubeHud.clearIdleState();
      }
    }
  }

  toggle() {
    this.setActive(!store.getState().phoneStudio);
  }

  bindEvents() {
    if (this.el.phoneStudioBtn) this.el.phoneStudioBtn.addEventListener('click', () => this.toggle());
    if (this.el.phoneCloseBtn) this.el.phoneCloseBtn.addEventListener('click', () => this.setActive(false));

    if (this.el.phoneRatioGroup) {
      this.el.phoneRatioGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-ratio]');
        if (!btn) return;
        this.applyRatio(btn.dataset.ratio);
      });
    }

    if (this.el.phoneColsGroup) {
      this.el.phoneColsGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-cols]');
        if (!btn) return;
        this.applyColsPreference(btn.dataset.cols);
      });
    }

    if (this.el.phoneViewBtn) {
      this.el.phoneViewBtn.addEventListener('click', () => {
        this.actions.toggleViewMode();
        this.syncViewBtnLabel();
      });
    }

    if (this.el.phoneThemeSelect) {
      this.el.phoneThemeSelect.addEventListener('change', (e) => {
        this.actions.setTheme(e.target.value);
        e.target.blur();
      });
    }

    if (this.el.phoneWatermarkInput) {
      this.el.phoneWatermarkInput.addEventListener('input', (e) => {
        const watermarkText = e.target.value;
        store.setState({ watermarkText }, null);
        saveSettings({ watermarkText });
        if (this.el.phoneWatermark) {
          this.el.phoneWatermark.textContent = watermarkText.trim();
        }
      });
    }

    if (this.el.phoneResGroup) {
      this.el.phoneResGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-res]');
        if (!btn) return;
        const videoResolution = btn.dataset.res;
        store.setState({ videoResolution }, 'settings:changed');
        saveSettings({ videoResolution });
      });
    }

    const bindToggle = (chk, key) => {
      if (!chk) return;
      chk.addEventListener('change', () => {
        const val = chk.checked;
        store.setState({ [key]: val }, null);
        saveSettings({ [key]: val });
        this.syncDisplayToggles();
        if (key === 'phoneHideMuted') this.applyEffectiveCols();
      });
    };

    bindToggle(this.el.phoneShowTitle, 'phoneShowTitle');
    bindToggle(this.el.phoneShowProgress, 'phoneShowProgress');
    bindToggle(this.el.phoneHideMuted, 'phoneHideMuted');
    bindToggle(this.el.phoneShowBorder, 'phoneShowBorder');
    bindToggle(this.el.phoneSafeZoneChk, 'phoneSafeZone');

    if (this.el.phoneCountdownGroup) {
      this.el.phoneCountdownGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-sec]');
        if (!btn) return;
        const sec = parseInt(btn.dataset.sec, 10);
        this.actions.setCountdownSec(sec);
      });
    }

    if (this.el.phoneRecStartBtn) {
      this.el.phoneRecStartBtn.addEventListener('click', () => this.startCleanPlay());
    }
    if (this.el.phoneFsBtn) {
      this.el.phoneFsBtn.addEventListener('click', () => this.youtubeHud.toggleFullscreen());
    }
  }
}
