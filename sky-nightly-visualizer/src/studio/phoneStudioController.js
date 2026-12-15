/**
 * Phone Video Studio Controller:
 * - Aspect ratios: 9:16, 4:5, 1:1, 16:9, Fill
 * - Non-destructive auto / 1 / 2 / 3 column layout calculation
 * - Collapsible 2-tab docked panel (Bố cục | Chữ & Xuất) with sliding tab indicator
 * - Font scale (75–140%), Board scale (80–115%), optional custom subtitle, .lrc Lyrics
 * - Quick layer solo buttons, Safe-Zone guide overlay, Resolution (480p/720p/1080p/2K) & FPS (30/60)
 */

import { SKY_THEMES } from '../config/skyConstants.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { store, getEffectiveViewMode } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { showToast } from '../ui/toast.js';
import { setButtonIconText } from '../ui/icons.js';
import { t } from '../i18n/index.js';

function updateRangeFill(sliderEl) {
  if (!sliderEl) return;
  const min = parseFloat(sliderEl.min) || 0;
  const max = parseFloat(sliderEl.max) || 100;
  const val = parseFloat(sliderEl.value) || 0;
  const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
  sliderEl.style.setProperty('--slider-pct', `${pct}%`);
}

export class PhoneStudioController {
  constructor(el, engine, youtubeHud, countdown, actions) {
    this.el = el;
    this.engine = engine;
    this.youtubeHud = youtubeHud;
    this.countdown = countdown;
    this.actions = actions;
    this.activeTab = 'layout';

    if (this.el.phoneSpectrumCanvas) {
      canvasManager.register(this.el.phoneSpectrumCanvas, { maxDpr: 1.5 });
    }

    this.populateThemes();
    this.bindEvents();

    store.on('song:loaded', (song) => {
      this.syncSongBanner(song);
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    store.on('layer:updated', () => {
      this.syncSongBanner(store.getState().song);
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    store.on('layers:reset', () => {
      this.syncSongBanner(store.getState().song);
      this.renderQuickSoloChips();
      this.applyEffectiveCols();
    });
    store.on('view:changed', () => this.syncViewBtnLabel());
    store.on('settings:changed', () => this.syncAllUI());
    store.on('lyrics:changed', () => this.syncLyricText(''));
    store.on('lang:changed', () => {
      this.populateThemes();
      this.syncAllUI();
    });

    this.switchTab('layout', false);
    this.syncAllUI();
    this.syncSongBanner(store.getState().song);
  }

  populateThemes() {
    if (!this.el.phoneThemeSelect) return;
    const prev = this.el.phoneThemeSelect.value || store.getState().themeId;
    this.el.phoneThemeSelect.replaceChildren();
    for (const theme of Object.values(SKY_THEMES)) {
      const opt = document.createElement('option');
      opt.value = theme.id;
      const key = `theme.${theme.id}`;
      const label = t(key);
      opt.textContent = label === key ? theme.label : label;
      this.el.phoneThemeSelect.appendChild(opt);
    }
    if (prev) this.el.phoneThemeSelect.value = prev;
  }

  switchTab(tabId, animate = true) {
    const next = tabId === 'export' ? 'export' : 'layout';
    const prevIdx = this.activeTab === 'export' ? 1 : 0;
    const nextIdx = next === 'export' ? 1 : 0;
    this.activeTab = next;

    if (this.el.phoneTabsBar) {
      this.el.phoneTabsBar.style.setProperty('--tab-idx', String(nextIdx));
      this.el.phoneTabsBar.querySelectorAll('button[data-phone-tab]').forEach((btn) => {
        const isActive = btn.dataset.phoneTab === next;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
    }

    const showPane = next === 'export' ? this.el.phonePaneExport : this.el.phonePaneLayout;
    const hidePane = next === 'export' ? this.el.phonePaneLayout : this.el.phonePaneExport;
    if (hidePane) {
      hidePane.classList.add('hidden');
      hidePane.classList.remove('slide-from-left', 'slide-from-right');
    }
    if (showPane) {
      showPane.classList.remove('hidden', 'slide-from-left', 'slide-from-right');
      if (animate && prevIdx !== nextIdx) {
        void showPane.offsetWidth;
        showPane.classList.add(nextIdx > prevIdx ? 'slide-from-right' : 'slide-from-left');
      }
    }
  }

  setPanelCollapsed(collapsed) {
    const next = Boolean(collapsed);
    store.setState({ phonePanelCollapsed: next }, null);
    document.body.classList.toggle('phone-panel-collapsed', next);
  }

  syncSongBanner(song) {
    if (!this.el.phoneSongTitle || !this.el.phoneSongSub) return;
    const customSub = (store.getState().phoneCustomSubtitle || '').trim();
    if (!song) {
      this.el.phoneSongTitle.textContent = 'Sky Composer';
      this.el.phoneSongSub.textContent = customSub || 'BPM: -- · Pitch: C';
      return;
    }
    this.el.phoneSongTitle.textContent = song.name;
    const baseSub = song.isFreePlay
      ? `Đánh tự do · Tông ${song.pitch} · ${song.layers[0]?.name || ''}`
      : `BPM: ${song.bpm} · Pitch: ${song.pitch} · ${song.layers.length} layers`;
    this.el.phoneSongSub.textContent = customSub ? `${baseSub} · ${customSub}` : baseSub;
    if (this.el.phoneMiniProgress) {
      this.el.phoneMiniProgress.classList.toggle('hidden', Boolean(song.isFreePlay));
    }
  }

  syncLyricText(text) {
    if (!this.el.phoneLyricLine) return;
    const clean = (text || '').trim();
    this.el.phoneLyricLine.textContent = clean;
    this.el.phoneLyricLine.classList.toggle('hidden', clean.length === 0);
  }

  getEffectiveColumnCount() {
    const s = store.getState();
    if (s.phoneCols === '1' || s.phoneCols === '2' || s.phoneCols === '3') {
      return Number(s.phoneCols);
    }
    const visibleCount = s.song
      ? s.song.layers.filter((_, i) => (s.phoneHideMuted ? this.engine.isLayerAudible(i) : true)).length
      : 0;
    if (s.phoneRatio === '16-9' || s.phoneRatio === 'fill') {
      if (visibleCount <= 1) return 1;
      if (visibleCount <= 2) return 2;
      if (visibleCount >= 9) return 4;
      return 3;
    }
    if (!s.song) return 2;
    if (s.phoneRatio === '1-1') {
      if (visibleCount <= 2) return 1;
      if (visibleCount <= 4) return 2;
      return 3;
    }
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
    const effective = this.getEffectiveColumnCount();
    document.body.dataset.phoneCols = String(effective);
  }

  syncScaleUI() {
    const s = store.getState();
    const fontScale = Math.max(75, Math.min(140, Math.round(Number(s.phoneFontScale) || 100)));
    const boardScale = Math.max(80, Math.min(115, Math.round(Number(s.phoneBoardScale) || 100)));

    document.body.style.setProperty('--phone-font-scale', (fontScale / 100).toFixed(2));
    document.body.style.setProperty('--phone-board-scale', (boardScale / 100).toFixed(2));

    if (this.el.phoneFontScaleSlider) {
      this.el.phoneFontScaleSlider.value = String(fontScale);
      updateRangeFill(this.el.phoneFontScaleSlider);
    }
    if (this.el.phoneFontScaleVal) {
      this.el.phoneFontScaleVal.textContent = `${fontScale}%`;
    }
    if (this.el.phoneBoardScaleSlider) {
      this.el.phoneBoardScaleSlider.value = String(boardScale);
      updateRangeFill(this.el.phoneBoardScaleSlider);
    }
    if (this.el.phoneBoardScaleVal) {
      this.el.phoneBoardScaleVal.textContent = `${boardScale}%`;
    }
    if (this.el.phoneSubtitleInput && document.activeElement !== this.el.phoneSubtitleInput) {
      this.el.phoneSubtitleInput.value = s.phoneCustomSubtitle || '';
    }
  }

  syncDisplayToggles() {
    const s = store.getState();
    if (this.el.phoneShowTitle) this.el.phoneShowTitle.checked = s.phoneShowTitle;
    if (this.el.phoneShowProgress) this.el.phoneShowProgress.checked = s.phoneShowProgress;
    if (this.el.phoneHideMuted) this.el.phoneHideMuted.checked = s.phoneHideMuted;
    if (this.el.phoneShowBorder) this.el.phoneShowBorder.checked = s.phoneShowBorder;

    document.body.classList.toggle('phone-hide-title', !s.phoneShowTitle);
    document.body.classList.toggle('phone-hide-progress', !s.phoneShowProgress);
    document.body.classList.toggle('phone-hide-muted', s.phoneHideMuted);
    document.body.classList.toggle('phone-no-border', !s.phoneShowBorder);
    document.body.classList.toggle('phone-spectrum-on', Boolean(s.spectrumEnabled && s.phoneStudio));
  }

  syncViewBtnLabel() {
    if (!this.el.phoneViewBtn) return;
    const isMulti = getEffectiveViewMode() === 'multi';
    setButtonIconText(
      this.el.phoneViewBtn,
      isMulti ? 'grid' : 'merged',
      isMulti ? t('phone.viewMulti') : t('phone.viewMerged'),
      null,
      14
    );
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
    if (this.el.phoneResGroup) {
      this.el.phoneResGroup.querySelectorAll('button[data-res]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.res === s.videoResolution);
      });
    }
    if (this.el.phoneFpsGroup) {
      const fps = s.videoFps === 120 ? '120' : (s.videoFps === 60 ? '60' : '30');
      this.el.phoneFpsGroup.querySelectorAll('button[data-fps]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.fps === fps);
      });
    }
    if (this.el.phoneFormatGroup) {
      const fmt = s.videoFormat === 'webm' ? 'webm' : 'mp4';
      this.el.phoneFormatGroup.querySelectorAll('button[data-fmt]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.fmt === fmt);
      });
    }
    if (this.el.phoneIntroDurGroup) {
      const introSec = Number(s.videoIntroSec) || 0;
      this.el.phoneIntroDurGroup.querySelectorAll('button[data-intro-sec]').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.introSec) === introSec);
      });
    }
    if (this.el.phoneIntroStyleWrap) {
      this.el.phoneIntroStyleWrap.classList.toggle('hidden', (Number(s.videoIntroSec) || 0) <= 0);
    }
    if (this.el.phoneIntroStyleGroup) {
      const style = s.videoIntroStyle || 'slide';
      this.el.phoneIntroStyleGroup.querySelectorAll('button[data-intro-style]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.introStyle === style);
      });
    }
    if (this.el.phoneOutroChk) {
      this.el.phoneOutroChk.checked = s.videoOutroEnabled !== false;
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
    this.syncScaleUI();
    this.syncDisplayToggles();
    this.syncViewBtnLabel();
    this.syncCountdownUI();
    this.syncCreatorProUI();
  }

  renderQuickSoloChips() {
    if (!this.el.phoneQuickSolo) return;
    const container = this.el.phoneQuickSolo;
    container.replaceChildren();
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

    const proceeded = await this.countdown.run(
      s.countdownSec,
      s.song.isFreePlay ? 'Chuẩn bị biểu diễn Đánh tự do...' : 'Chuẩn bị phát sạch...'
    );
    if (!proceeded) {
      this.syncDisplayToggles();
      this.youtubeHud.revealHud(true);
      return;
    }

    if (s.song.isFreePlay) {
      this.engine.initContext();
      showToast('Bắt đầu biểu diễn trực tiếp · Nhấn Esc hoặc P để hiện thanh điều khiển', 2600);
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
    store.setState({ phoneStudio: on }, 'phoneStudio:changed', { phoneStudio: on });
    document.body.classList.toggle('phone-studio', on);
    if (this.el.phoneStudioBtn) this.el.phoneStudioBtn.classList.toggle('active', on);
    if (this.el.ytPhoneBtn) this.el.ytPhoneBtn.classList.toggle('active', on);

    if (on) {
      // On narrow mobile screens, default to collapsed panel? Keep open initially so user sees controls immediately.
      this.setPanelCollapsed(false);
      this.syncAllUI();
      this.syncSongBanner(store.getState().song);
      this.renderQuickSoloChips();
      this.youtubeHud.revealHud(!this.engine.isPlaying);
      showToast('Đã bật Studio Quay Video · Nhấn P hoặc Esc để thoát', 2400);
    } else {
      document.body.classList.remove('phone-spectrum-on', 'phone-panel-collapsed');
      store.setState({ phonePanelCollapsed: false }, null);
      if (!this.youtubeHud.isImmersiveMode()) {
        this.youtubeHud.clearIdleState();
      }
    }
  }

  toggle() {
    this.setActive(!store.getState().phoneStudio);
  }

  bindEvents() {
    if (this.el.phoneStudioBtn) {
      this.el.phoneStudioBtn.addEventListener('click', () => {
        if (this.actions?.togglePhoneStudio) {
          this.actions.togglePhoneStudio();
        } else {
          this.toggle();
        }
      });
    }
    if (this.el.phoneCloseBtn) this.el.phoneCloseBtn.addEventListener('click', () => this.setActive(false));
    if (this.el.phoneMobileExitBtn) this.el.phoneMobileExitBtn.addEventListener('click', () => this.setActive(false));
    if (this.el.phoneFloatingExitBtn) this.el.phoneFloatingExitBtn.addEventListener('click', () => this.setActive(false));
    if (this.el.phoneCollapseBtn) {
      this.el.phoneCollapseBtn.addEventListener('click', () => this.setPanelCollapsed(true));
    }
    if (this.el.phoneFloatingExpandBtn) {
      this.el.phoneFloatingExpandBtn.addEventListener('click', () => this.setPanelCollapsed(false));
    }

    if (this.el.phoneTabsBar) {
      this.el.phoneTabsBar.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-phone-tab]');
        if (!btn) return;
        this.switchTab(btn.dataset.phoneTab, true);
      });
    }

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

    if (this.el.phoneFontScaleSlider) {
      this.el.phoneFontScaleSlider.addEventListener('input', (e) => {
        const phoneFontScale = Math.max(75, Math.min(140, Math.round(Number(e.target.value) || 100)));
        store.setState({ phoneFontScale }, null);
        saveSettings({ phoneFontScale });
        this.syncScaleUI();
      });
    }

    if (this.el.phoneBoardScaleSlider) {
      this.el.phoneBoardScaleSlider.addEventListener('input', (e) => {
        const phoneBoardScale = Math.max(80, Math.min(115, Math.round(Number(e.target.value) || 100)));
        store.setState({ phoneBoardScale }, null);
        saveSettings({ phoneBoardScale });
        this.syncScaleUI();
      });
    }

    if (this.el.phoneSubtitleInput) {
      this.el.phoneSubtitleInput.addEventListener('input', (e) => {
        const phoneCustomSubtitle = String(e.target.value || '').slice(0, 60);
        store.setState({ phoneCustomSubtitle }, null);
        saveSettings({ phoneCustomSubtitle });
        this.syncSongBanner(store.getState().song);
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

    if (this.el.phoneFpsGroup) {
      this.el.phoneFpsGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-fps]');
        if (!btn) return;
        const parsed = parseInt(btn.dataset.fps, 10);
        const videoFps = parsed === 120 ? 120 : (parsed === 60 ? 60 : 30);
        store.setState({ videoFps }, 'settings:changed');
        saveSettings({ videoFps });
      });
    }

    if (this.el.phoneFormatGroup) {
      this.el.phoneFormatGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-fmt]');
        if (!btn) return;
        const videoFormat = btn.dataset.fmt === 'webm' ? 'webm' : 'mp4';
        store.setState({ videoFormat }, 'settings:changed');
        saveSettings({ videoFormat });
      });
    }

    if (this.el.phoneIntroDurGroup) {
      this.el.phoneIntroDurGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-intro-sec]');
        if (!btn) return;
        const parsed = parseFloat(btn.dataset.introSec);
        const videoIntroSec = parsed === 3.5 ? 3.5 : (parsed === 2 ? 2 : 0);
        store.setState({ videoIntroSec }, 'settings:changed');
        saveSettings({ videoIntroSec });
      });
    }

    if (this.el.phoneIntroStyleGroup) {
      this.el.phoneIntroStyleGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-intro-style]');
        if (!btn) return;
        const raw = btn.dataset.introStyle;
        const videoIntroStyle = (raw === 'starlight' || raw === 'focus') ? raw : 'slide';
        store.setState({ videoIntroStyle }, 'settings:changed');
        saveSettings({ videoIntroStyle });
      });
    }

    if (this.el.phoneOutroChk) {
      this.el.phoneOutroChk.addEventListener('change', () => {
        const videoOutroEnabled = Boolean(this.el.phoneOutroChk.checked);
        store.setState({ videoOutroEnabled }, 'settings:changed');
        saveSettings({ videoOutroEnabled });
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
