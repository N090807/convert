/**
 * Live Appearance & Dynamic Background Customizer:
 * - 15 curated built-in Sky backgrounds (`./bg/*`) with calibrated focal points (`posX`, `posY`)
 *   and per-artwork matched dynamic effects (`stars`, `orbs`, `snow`, `meteor`, `aurora`, `rain`, `sakura`)
 * - Persistent user modes (`preset` / `random` / `slideshow` / `custom` / `none`) that NEVER reset on reload
 * - Untouched default (`bgUserCustomized: false`): picks a fresh random background + matched effect on every web open
 *   (and whenever `Khôi phục gốc` is clicked)
 */

import { BG_EFFECT_MODES, SKY_THEMES } from '../config/skyConstants.js';
import {
  BUILTIN_BACKGROUNDS,
  getBuiltinBackgroundById,
  getBuiltinBackgroundThumbUrl,
  getBuiltinBackgroundUrl,
  getNextBuiltinBackground,
  pickRandomBuiltinBackground
} from '../config/backgrounds.js';
import { store } from '../state/store.js';
import {
  saveSettings,
  saveCustomWallpaper,
  loadCustomWallpaper,
  clearCustomWallpaper
} from '../state/persistence.js';
import { syncAllRangeSliders } from './formControls.js';
import { taskProgress } from './taskProgress.js';
import { showToast } from './toast.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';
import { t } from '../i18n/index.js';

const SESSION_LAST_BG_KEY = 'sky_nightly_last_random_bg';

export const DEFAULT_APPEARANCE = {
  themeId: 'night',
  bgSourceMode: 'random',
  bgBuiltinId: '',
  bgSlideshowSec: 30,
  bgUserCustomized: false,
  bgEffect: 'stars',
  bgEffectDensity: 100,
  bgEffectSpeed: 100,
  bgAudioReactive: true,
  bgCustomTop: '#132044',
  bgCustomBottom: '#050814',
  bgDim: 0,
  bgBlur: 0,
  uiAccentColor: '#7dd3fc',
  uiCardOpacity: 55,
  uiCardBlur: 0,
  uiCardRadius: 26
};

function readSessionLastBg() {
  if (typeof sessionStorage === 'undefined') return '';
  try {
    return sessionStorage.getItem(SESSION_LAST_BG_KEY) || '';
  } catch (_) {
    return '';
  }
}

function writeSessionLastBg(id) {
  if (typeof sessionStorage === 'undefined' || !id) return;
  try {
    sessionStorage.setItem(SESSION_LAST_BG_KEY, id);
  } catch (_) { }
}

function hexToRgbTuple(hex) {
  const clean = String(hex || '#7dd3fc').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [125, 211, 252];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function blendHex(hexA, hexB, ratio = 0.5) {
  const a = hexToRgbTuple(hexA);
  const b = hexToRgbTuple(hexB);
  const mix = a.map((v, i) => Math.round(v + (b[i] - v) * ratio));
  return `#${mix.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export class AppearanceController {
  constructor(el, starfield, actions) {
    this.el = el;
    this.starfield = starfield;
    this.actions = actions;
    this.wallpaperUrl = null;
    this._ownedBlobUrl = null;
    this.wallpaperPosX = 50;
    this.wallpaperPosY = 50;
    this._wpLoadSeq = 0;
    this._wpLayers = null;
    this._activeWpIdx = -1;
    this._wpFadeTimer = 0;
    this.slideshowTimer = null;
    this._prefetchTimer = null;
    this._prefetchedUrl = '';
    this._thumbsBuilt = false;
    this._applyRaf = 0;
    this._saveTimer = 0;
    this._pendingSavePatch = {};
    this._selfEmitting = false;

    this.populateSelects();
    this.bindEvents();
    this.applyAllToDocument();
    this.syncUI();
    this.initBackgroundOnStartup();

    store.on('settings:changed', () => {
      if (this._selfEmitting) return;
      this.applyAllToDocument();
      if (this.isOpen()) this.syncUI();
    });
    store.on('lang:changed', () => {
      this.populateSelects();
      this.syncUI();
    });
  }

  populateSelects() {
    if (this.el.appThemeSelect) {
      this.el.appThemeSelect.replaceChildren();
      for (const theme of Object.values(SKY_THEMES)) {
        const opt = document.createElement('option');
        opt.value = theme.id;
        opt.textContent = t(`theme.${theme.id}`);
        this.el.appThemeSelect.appendChild(opt);
      }
    }
    if (this.el.bgEffectSelect) {
      this.el.bgEffectSelect.replaceChildren();
      for (const mode of Object.values(BG_EFFECT_MODES)) {
        const opt = document.createElement('option');
        opt.value = mode.id;
        opt.textContent = t(`effect.${mode.id}`);
        this.el.bgEffectSelect.appendChild(opt);
      }
    }
    if (this.el.bgBuiltinSelect) {
      this.el.bgBuiltinSelect.replaceChildren();
      for (const bg of BUILTIN_BACKGROUNDS) {
        const opt = document.createElement('option');
        opt.value = bg.id;
        opt.textContent = bg.label;
        this.el.bgBuiltinSelect.appendChild(opt);
      }
    }
  }

  buildThumbnailGrid() {
    if (this._thumbsBuilt) return;
    const grid = this.el.bgThumbGrid;
    if (!grid) return;
    this._thumbsBuilt = true;
    const frag = document.createDocumentFragment();
    const activeId = store.getState().bgBuiltinId || '';
    for (const bg of BUILTIN_BACKGROUNDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bg-thumb-btn${bg.id === activeId ? ' active' : ''}`;
      btn.dataset.bgId = bg.id;
      btn.title = bg.label;
      btn.setAttribute('aria-label', `Chọn nền ${bg.label}`);

      const img = document.createElement('img');
      img.src = getBuiltinBackgroundThumbUrl(bg);
      img.alt = bg.label;
      img.width = 64;
      img.height = 38;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.style.objectPosition = `${bg.posX}% ${bg.posY}%`;

      btn.appendChild(img);
      frag.appendChild(btn);
    }
    grid.replaceChildren(frag);
  }

  isOpen() {
    return isElementOpen(this.el.appearanceDrawer);
  }

  open() {
    if (!this.el.appearanceDrawer) return;
    this.actions.closeHeaderMenus?.();
    openAnimated(this.el.appearanceDrawer);
    this.el.appearanceHeaderBtn?.classList.add('active');
    this.syncUI();
    if (!this._thumbsBuilt) {
      requestAnimationFrame(() => {
        if (this.isOpen()) this.buildThumbnailGrid();
      });
    }
  }

  close() {
    closeAnimated(this.el.appearanceDrawer, 155);
    this.el.appearanceHeaderBtn?.classList.remove('active');
  }

  toggle() {
    if (this.isOpen()) this.close();
    else this.open();
  }

  stopSlideshowTimer() {
    if (this.slideshowTimer) {
      clearTimeout(this.slideshowTimer);
      this.slideshowTimer = null;
    }
    if (this._prefetchTimer) {
      clearTimeout(this._prefetchTimer);
      this._prefetchTimer = null;
    }
  }

  prefetchNextSlideshowImage() {
    if (typeof Image === 'undefined') return;
    const cur = store.getState();
    if (cur.bgSourceMode !== 'slideshow') return;
    const nextBg = getNextBuiltinBackground(cur.bgBuiltinId);
    const url = getBuiltinBackgroundUrl(nextBg);
    if (!url || url === this._prefetchedUrl) return;
    this._prefetchedUrl = url;
    const pre = new Image();
    pre.decoding = 'async';
    pre.src = url;
  }

  startSlideshowTimer() {
    this.stopSlideshowTimer();
    const s = store.getState();
    if (s.bgSourceMode !== 'slideshow') return;
    const sec = Math.max(5, Math.min(3600, Math.round(Number(s.bgSlideshowSec) || 30)));
    const delayMs = sec * 1000;
    const prefetchLeadMs = Math.max(400, delayMs - 2500);
    this._prefetchTimer = setTimeout(() => {
      this._prefetchTimer = null;
      this.prefetchNextSlideshowImage();
    }, prefetchLeadMs);

    this.slideshowTimer = setTimeout(() => {
      this.slideshowTimer = null;
      const cur = store.getState();
      if (cur.bgSourceMode !== 'slideshow') return;
      if (typeof document !== 'undefined' && document.hidden) {
        this.startSlideshowTimer();
        return;
      }
      const nextBg = getNextBuiltinBackground(cur.bgBuiltinId);
      this.activateBuiltinBackground(nextBg, {
        mode: 'slideshow',
        userCustomized: true,
        applyMatchedEffect: true,
        persistEffect: true
      });
      this.startSlideshowTimer();
    }, delayMs);
  }

  applySlideshowInterval(rawSec) {
    const parsed = parseInt(rawSec, 10);
    if (!Number.isFinite(parsed)) return;
    const bgSlideshowSec = Math.max(5, Math.min(3600, parsed));
    this.updatePatch({ bgSlideshowSec, bgUserCustomized: true });
    if (store.getState().bgSourceMode === 'slideshow') {
      this.startSlideshowTimer();
    }
  }

  /**
   * Apply a curated built-in background (`./bg/*`), its focal coordinates, and optionally its matched effect.
   */
  activateBuiltinBackground(bg, opts = {}) {
    if (!bg) return;
    const {
      mode = 'preset',
      userCustomized = true,
      applyMatchedEffect = true,
      persistEffect = true
    } = opts;

    writeSessionLastBg(bg.id);
    const url = getBuiltinBackgroundUrl(bg);
    this.applyWallpaperUrl(url, bg.posX, bg.posY);

    const curState = store.getState();
    const liteActive = Boolean(this.actions?.isMobileLiteActive?.());
    const suppressAutoEffect = liteActive && !curState.bgEffectUserCustomized;
    const nextEffect = suppressAutoEffect
      ? 'none'
      : (applyMatchedEffect ? bg.effect : (curState.bgEffect || bg.effect));
    const statePatch = {
      bgSourceMode: mode,
      bgBuiltinId: bg.id,
      bgUserCustomized: userCustomized,
      bgEffect: nextEffect,
      hasCustomWallpaper: false
    };
    store.setState(statePatch, null);

    if (userCustomized) {
      const storagePatch = {
        bgSourceMode: mode,
        bgBuiltinId: bg.id,
        bgUserCustomized: true
      };
      if (persistEffect && !suppressAutoEffect) storagePatch.bgEffect = nextEffect;
      saveSettings(storagePatch);
    }

    this.applyAllToDocument();
    store.emit('settings:changed', store.getState());
  }

  async initBackgroundOnStartup() {
    const s = store.getState();
    const lastId = readSessionLastBg() || s.bgBuiltinId || '';

    // 1. Untouched default: pick a fresh random built-in background (+ matched effect) every web open
    if (!s.bgUserCustomized) {
      const chosen = pickRandomBuiltinBackground(lastId);
      this.activateBuiltinBackground(chosen, {
        mode: 'random',
        userCustomized: false,
        applyMatchedEffect: true,
        persistEffect: false
      });
      return;
    }

    // 2. User explicitly customized background mode/image: restore without resetting!
    if (s.bgSourceMode === 'custom') {
      const savedAsset = await loadCustomWallpaper();
      if (savedAsset) {
        let resolvedUrl = null;
        if (typeof savedAsset === 'string') {
          resolvedUrl = savedAsset;
        } else if (typeof Blob !== 'undefined' && savedAsset instanceof Blob && typeof URL !== 'undefined') {
          if (this._ownedBlobUrl) {
            try { URL.revokeObjectURL(this._ownedBlobUrl); } catch (_) {}
          }
          resolvedUrl = URL.createObjectURL(savedAsset);
          this._ownedBlobUrl = resolvedUrl;
        }
        if (resolvedUrl) {
          this.applyWallpaperUrl(resolvedUrl, 50, 50);
          store.setState({ hasCustomWallpaper: true }, 'settings:changed');
          return;
        }
      }
      // Fallback if custom IndexedDB blob was cleared externally
      const fallbackBg = getBuiltinBackgroundById(s.bgBuiltinId) || BUILTIN_BACKGROUNDS[0];
      this.activateBuiltinBackground(fallbackBg, {
        mode: 'preset',
        userCustomized: true,
        applyMatchedEffect: false
      });
      return;
    }

    if (s.bgSourceMode === 'none') {
      this.applyWallpaperUrl(null, 50, 50);
      store.setState({ hasCustomWallpaper: false }, 'settings:changed');
      return;
    }

    if (s.bgSourceMode === 'preset') {
      const chosen = getBuiltinBackgroundById(s.bgBuiltinId) || BUILTIN_BACKGROUNDS[0];
      this.activateBuiltinBackground(chosen, {
        mode: 'preset',
        userCustomized: true,
        applyMatchedEffect: false, // keep user's saved bgEffect (which already matched chosen or user's custom tweak)
        persistEffect: false
      });
      return;
    }

    if (s.bgSourceMode === 'slideshow') {
      const startBg = getBuiltinBackgroundById(s.bgBuiltinId) || pickRandomBuiltinBackground(lastId);
      this.activateBuiltinBackground(startBg, {
        mode: 'slideshow',
        userCustomized: true,
        applyMatchedEffect: true,
        persistEffect: true
      });
      this.startSlideshowTimer();
      return;
    }

    // Explicit 'random' mode chosen by user
    const chosen = pickRandomBuiltinBackground(lastId);
    this.activateBuiltinBackground(chosen, {
      mode: 'random',
      userCustomized: true,
      applyMatchedEffect: true,
      persistEffect: true
    });
  }

  updatePatch(patch) {
    store.setState(patch, null);
    saveSettings(patch);
    this.applyAllToDocument();
    if (this.isOpen()) this.syncUI();
    this._selfEmitting = true;
    store.emit('settings:changed', store.getState());
    this._selfEmitting = false;
  }

  updateLivePatch(patch) {
    store.setState(patch, null);
    Object.assign(this._pendingSavePatch, patch);
    if (!this._applyRaf && typeof requestAnimationFrame === 'function') {
      this._applyRaf = requestAnimationFrame(() => {
        this._applyRaf = 0;
        this.applyAllToDocument();
        this.syncSliderReadouts();
      });
    } else if (typeof requestAnimationFrame !== 'function') {
      this.applyAllToDocument();
    }
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = 0;
      const toSave = this._pendingSavePatch;
      this._pendingSavePatch = {};
      saveSettings(toSave);
      this._selfEmitting = true;
      store.emit('settings:changed', store.getState());
      this._selfEmitting = false;
    }, 180);
  }

  syncSliderReadouts() {
    const s = store.getState();
    if (this.el.bgDimVal) this.el.bgDimVal.textContent = `${s.bgDim ?? 0}%`;
    if (this.el.bgBlurVal) this.el.bgBlurVal.textContent = `${s.bgBlur ?? 0}px`;
    if (this.el.bgDensityVal) this.el.bgDensityVal.textContent = `${s.bgEffectDensity ?? 100}%`;
    if (this.el.bgSpeedVal) this.el.bgSpeedVal.textContent = `${s.bgEffectSpeed ?? 100}%`;
    if (this.el.uiOpacityVal) this.el.uiOpacityVal.textContent = `${s.uiCardOpacity ?? 55}%`;
    if (this.el.uiBlurVal) this.el.uiBlurVal.textContent = `${s.uiCardBlur ?? 0}px`;
    if (this.el.uiRadiusVal) this.el.uiRadiusVal.textContent = `${s.uiCardRadius ?? 26}px`;
  }

  bindEvents() {
    this.el.appearanceHeaderBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });
    this.el.appearanceCloseBtn?.addEventListener('click', () => this.close());
    this.el.appearanceMobileDoneBtn?.addEventListener('click', () => this.close());
    this.el.appearanceMobileBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.actions?.backToMobileSidebar?.();
    });
    this.el.appearanceDrawer?.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', (e) => {
      if (!this.isOpen()) return;
      const insideDrawer = this.el.appearanceDrawer?.contains(e.target);
      const insideTrigger = this.el.appearanceHeaderBtn?.contains(e.target);
      if (!insideDrawer && !insideTrigger) {
        this.close();
      }
    });

    this.el.appThemeSelect?.addEventListener('change', (e) => {
      this.actions.setTheme(e.target.value);
      e.target.blur();
    });

    this.el.bgCustomTopInput?.addEventListener('input', (e) => {
      this.updateLivePatch({ themeId: 'custom', bgCustomTop: e.target.value });
    });
    this.el.bgCustomBottomInput?.addEventListener('input', (e) => {
      this.updateLivePatch({ themeId: 'custom', bgCustomBottom: e.target.value });
    });

    // 3-mode selector: Chọn ảnh (preset) | Ngẫu nhiên (random) | Slideshow
    this.el.bgModeTabs?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-bg-mode]');
      if (!btn) return;
      const mode = btn.dataset.bgMode;
      const s = store.getState();

      if (mode === 'preset') {
        this.stopSlideshowTimer();
        const curBg = getBuiltinBackgroundById(s.bgBuiltinId) || BUILTIN_BACKGROUNDS[0];
        this.activateBuiltinBackground(curBg, {
          mode: 'preset',
          userCustomized: true,
          applyMatchedEffect: true,
          persistEffect: true
        });
      } else if (mode === 'random') {
        this.stopSlideshowTimer();
        const nextBg = pickRandomBuiltinBackground(s.bgBuiltinId);
        this.activateBuiltinBackground(nextBg, {
          mode: 'random',
          userCustomized: true,
          applyMatchedEffect: true,
          persistEffect: true
        });
      } else if (mode === 'slideshow') {
        const startBg = getBuiltinBackgroundById(s.bgBuiltinId) || pickRandomBuiltinBackground('');
        this.activateBuiltinBackground(startBg, {
          mode: 'slideshow',
          userCustomized: true,
          applyMatchedEffect: true,
          persistEffect: true
        });
        this.startSlideshowTimer();
      }
    });

    // Built-in dropdown select
    this.el.bgBuiltinSelect?.addEventListener('change', (e) => {
      const chosen = getBuiltinBackgroundById(e.target.value);
      e.target.blur();
      if (!chosen) return;
      const s = store.getState();
      const keepSlideshow = s.bgSourceMode === 'slideshow';
      if (!keepSlideshow) this.stopSlideshowTimer();
      this.activateBuiltinBackground(chosen, {
        mode: keepSlideshow ? 'slideshow' : 'preset',
        userCustomized: true,
        applyMatchedEffect: true,
        persistEffect: true
      });
      if (keepSlideshow) this.startSlideshowTimer();
    });

    // 1-click shuffle button
    this.el.bgShuffleBtn?.addEventListener('click', () => {
      const s = store.getState();
      const nextBg = pickRandomBuiltinBackground(s.bgBuiltinId);
      const targetMode = s.bgSourceMode === 'slideshow'
        ? 'slideshow'
        : (s.bgSourceMode === 'preset' ? 'preset' : 'random');
      this.activateBuiltinBackground(nextBg, {
        mode: targetMode,
        userCustomized: true,
        applyMatchedEffect: true,
        persistEffect: true
      });
      if (targetMode === 'slideshow') this.startSlideshowTimer();
    });

    // Thumbnail click -> lock preset (or jump slide if in slideshow)
    this.el.bgThumbGrid?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-bg-id]');
      if (!btn) return;
      const chosen = getBuiltinBackgroundById(btn.dataset.bgId);
      if (!chosen) return;
      const s = store.getState();
      const keepSlideshow = s.bgSourceMode === 'slideshow';
      if (!keepSlideshow) this.stopSlideshowTimer();
      this.activateBuiltinBackground(chosen, {
        mode: keepSlideshow ? 'slideshow' : 'preset',
        userCustomized: true,
        applyMatchedEffect: true,
        persistEffect: true
      });
      if (keepSlideshow) this.startSlideshowTimer();
    });

    // Slideshow interval presets (10s / 30s / 1p / 5p) + custom numeric seconds (5–3600s)
    this.el.bgSlideshowGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-sec]');
      if (!btn) return;
      this.applySlideshowInterval(btn.dataset.sec);
    });
    if (this.el.bgSlideshowInput) {
      this.el.bgSlideshowInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.applySlideshowInterval(this.el.bgSlideshowInput.value);
          this.el.bgSlideshowInput.blur();
        }
      });
      this.el.bgSlideshowInput.addEventListener('change', () => {
        this.applySlideshowInterval(this.el.bgSlideshowInput.value);
      });
    }

    this.el.bgWallpaperInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast(t('toast.pickImageWarn'), { type: 'warn' });
        return;
      }
      await this.loadWallpaperFile(file);
    });

    this.el.bgWallpaperClearBtn?.addEventListener('click', async () => {
      this.stopSlideshowTimer();
      await clearCustomWallpaper();
      this.applyWallpaperUrl(null, 50, 50);
      this.updatePatch({
        bgSourceMode: 'none',
        hasCustomWallpaper: false,
        bgUserCustomized: true
      });
      showToast(t('toast.wallpaperCleared'));
    });

    this.el.bgDimSlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ bgDim: Number(e.target.value) });
    });
    this.el.bgBlurSlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ bgBlur: Number(e.target.value) });
    });

    this.el.bgEffectSelect?.addEventListener('change', (e) => {
      this.updatePatch({ bgEffect: e.target.value, bgEffectUserCustomized: true });
      e.target.blur();
    });
    this.el.bgDensitySlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ bgEffectDensity: Number(e.target.value) });
    });
    this.el.bgSpeedSlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ bgEffectSpeed: Number(e.target.value) });
    });
    this.el.bgReactiveChk?.addEventListener('change', (e) => {
      this.updatePatch({ bgAudioReactive: Boolean(e.target.checked) });
    });

    this.el.uiAccentInput?.addEventListener('input', (e) => {
      this.updateLivePatch({ uiAccentColor: e.target.value });
    });
    this.el.uiAccentSwatches?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-accent]');
      if (!btn) return;
      this.updatePatch({ uiAccentColor: btn.dataset.accent });
    });

    this.el.uiOpacitySlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ uiCardOpacity: Number(e.target.value) });
    });
    this.el.uiBlurSlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ uiCardBlur: Number(e.target.value) });
    });
    this.el.uiRadiusSlider?.addEventListener('input', (e) => {
      this.updateLivePatch({ uiCardRadius: Number(e.target.value) });
    });

    // Reset to defaults -> restores exact preset values AND rolls a fresh random built-in background (bgUserCustomized: false)
    this.el.uiResetAppearanceBtn?.addEventListener('click', async () => {
      this.stopSlideshowTimer();
      await clearCustomWallpaper();
      const prevId = store.getState().bgBuiltinId;
      const liteActive = Boolean(this.actions?.isMobileLiteActive?.());
      const resetPatch = {
        ...DEFAULT_APPEARANCE,
        bgEffect: liteActive ? 'none' : DEFAULT_APPEARANCE.bgEffect,
        bgAudioReactive: !liteActive,
        bgUserCustomized: false,
        bgEffectUserCustomized: false
      };
      saveSettings(resetPatch);
      store.setState({
        ...resetPatch,
        hasCustomWallpaper: false
      }, null);
      const freshBg = pickRandomBuiltinBackground(prevId);
      this.activateBuiltinBackground(freshBg, {
        mode: 'random',
        userCustomized: false,
        applyMatchedEffect: !liteActive,
        persistEffect: false
      });
      showToast(t('toast.appearanceReset'));
    });
  }

  async loadWallpaperFile(file) {
    try {
      this.stopSlideshowTimer();
      await taskProgress.run(
        'Tải hình nền tùy chỉnh',
        async (update) => {
          update(28, 'Đang lưu ảnh gốc không nén vào bộ nhớ đệm');
          // Store raw binary File/Blob directly in IndexedDB (zero base64 bloat, lossless 4K/8K support)
          let url = null;
          const savedBlobOk = await saveCustomWallpaper(file);
          if (savedBlobOk && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            if (this._ownedBlobUrl) {
              try { URL.revokeObjectURL(this._ownedBlobUrl); } catch (_) {}
            }
            url = URL.createObjectURL(file);
            this._ownedBlobUrl = url;
          } else {
            // Fallback to DataURL if Blob storage unavailable
            url = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error || new Error('Không thể đọc ảnh'));
              reader.readAsDataURL(file);
            });
            await saveCustomWallpaper(url);
          }
          update(90, 'Đang áp dụng hình nền');
          this.applyWallpaperUrl(url, 50, 50);
          this.updatePatch({
            bgSourceMode: 'custom',
            hasCustomWallpaper: true,
            bgUserCustomized: true
          });
          update(100, 'Hoàn tất');
        },
        { detail: file.name }
      );
      showToast(t('toast.wallpaperApplied', { name: file.name }), { type: 'success' });
    } catch (err) {
      showToast(t('toast.wallpaperError', { msg: err.message }), { type: 'error' });
    }
  }

  ensureWallpaperLayers() {
    const container = this.el.skyWallpaper;
    if (!container || typeof document === 'undefined') return null;
    if (this._wpLayers && this._wpLayers[0]?.parentNode === container) {
      return this._wpLayers;
    }
    const layerA = document.createElement('div');
    layerA.className = 'sky-wp-layer';
    const layerB = document.createElement('div');
    layerB.className = 'sky-wp-layer';
    container.replaceChildren(layerA, layerB);
    this._wpLayers = [layerA, layerB];
    return this._wpLayers;
  }

  applyWallpaperUrl(url, posX = 50, posY = 50) {
    const seq = ++this._wpLoadSeq;
    const prevUrl = this.wallpaperUrl;
    this.wallpaperUrl = url || null;
    this.wallpaperPosX = posX;
    this.wallpaperPosY = posY;
    const el = this.el.skyWallpaper;

    if (!url) {
      if (this._wpFadeTimer) {
        clearTimeout(this._wpFadeTimer);
        this._wpFadeTimer = 0;
      }
      if (el) {
        el.classList.remove('has-wallpaper');
        if (this._wpLayers) {
          for (const l of this._wpLayers) {
            l.classList.remove('is-active', 'is-under', 'is-entering');
            l.style.backgroundImage = '';
          }
        }
        this._activeWpIdx = -1;
      }
      this.starfield.setWallpaperImage(null, 0, 0, 50, 50);
      return;
    }

    const rootStyle = document.documentElement.style;
    const img = new Image();
    img.decoding = 'async';
    const commitWallpaper = (readyImg) => {
      if (seq !== this._wpLoadSeq) return;
      rootStyle.setProperty('--wallpaper-pos', `${posX}% ${posY}%`);

      if (el) {
        const layers = this.ensureWallpaperLayers();
        const curTheme = SKY_THEMES[store.getState().themeId] || SKY_THEMES.night;
        const shouldShow = Boolean(curTheme.showStars);
        el.classList.toggle('has-wallpaper', shouldShow);

        if (layers) {
          const hasPrevActive = this._activeWpIdx >= 0 && Boolean(prevUrl);
          if (!hasPrevActive || prevUrl === url) {
            const idx = this._activeWpIdx >= 0 ? this._activeWpIdx : 0;
            const otherIdx = 1 - idx;
            const target = layers[idx];
            const other = layers[otherIdx];
            target.style.backgroundImage = `url("${url}")`;
            target.style.backgroundPosition = `${posX}% ${posY}%`;
            target.classList.remove('is-under', 'is-entering');
            target.classList.add('is-active');
            other.classList.remove('is-active', 'is-under', 'is-entering');
            this._activeWpIdx = idx;
          } else {
            // Seamless zero-dip GPU dissolve: keep outgoing layer at opacity 1 underneath while fading incoming layer 0 -> 1 on top
            const outIdx = this._activeWpIdx;
            const inIdx = 1 - outIdx;
            const outLayer = layers[outIdx];
            const inLayer = layers[inIdx];

            if (this._wpFadeTimer) {
              clearTimeout(this._wpFadeTimer);
              this._wpFadeTimer = 0;
            }

            outLayer.classList.remove('is-active', 'is-entering');
            outLayer.classList.add('is-under');

            inLayer.classList.remove('is-active', 'is-under');
            inLayer.classList.add('is-entering');
            inLayer.style.backgroundImage = `url("${url}")`;
            inLayer.style.backgroundPosition = `${posX}% ${posY}%`;
            this._activeWpIdx = inIdx;

            const startFade = () => {
              if (seq !== this._wpLoadSeq) return;
              // Force style flush so initial opacity:0 + scale(1.032) commits before crossfade
              void inLayer.offsetWidth;
              inLayer.classList.remove('is-entering');
              inLayer.classList.add('is-active');
              this._wpFadeTimer = setTimeout(() => {
                this._wpFadeTimer = 0;
                if (this._activeWpIdx === inIdx) {
                  outLayer.classList.remove('is-under', 'is-active', 'is-entering');
                }
              }, 1600);
            };
            if (typeof requestAnimationFrame === 'function') {
              requestAnimationFrame(() => requestAnimationFrame(startFade));
            } else {
              startFade();
            }
          }
        }
      }

      if (readyImg) {
        const s = store.getState();
        this.starfield.setWallpaperImage(readyImg, s.bgDim ?? 0, s.bgBlur ?? 0, posX, posY);
      }
    };
    img.onload = () => {
      if (seq !== this._wpLoadSeq) return;
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).then(() => commitWallpaper(img));
      } else {
        commitWallpaper(img);
      }
    };
    img.onerror = () => commitWallpaper(null);
    img.src = url;
  }

  applyAllToDocument() {
    const s = store.getState();
    const theme = SKY_THEMES[s.themeId] || SKY_THEMES.night;
    const rootStyle = document.documentElement.style;

    const bgTop = s.themeId === 'custom' ? (s.bgCustomTop || theme.bgTop) : theme.bgTop;
    const bgDeep = s.themeId === 'custom' ? (s.bgCustomBottom || theme.bgDeep) : theme.bgDeep;
    const bgMid = s.themeId === 'custom' ? blendHex(bgTop, bgDeep, 0.45) : theme.bgMid;

    rootStyle.setProperty('--bg-top', bgTop);
    rootStyle.setProperty('--bg-mid', bgMid);
    rootStyle.setProperty('--bg-deep', bgDeep);

    const [ar, ag, ab] = hexToRgbTuple(s.uiAccentColor || '#7dd3fc');
    const accentRgbStr = `${ar}, ${ag}, ${ab}`;
    rootStyle.setProperty('--accent', s.uiAccentColor || '#7dd3fc');
    rootStyle.setProperty('--accent-glow', `rgba(${accentRgbStr}, 0.36)`);
    rootStyle.setProperty('--border-bright', `rgba(${accentRgbStr}, 0.42)`);

    const opacity = Math.max(0.08, Math.min(0.95, Number(s.uiCardOpacity ?? 55) / 100));
    const activeOpacity = Math.min(0.88, opacity + 0.14);
    const softOpacity = Math.max(0.05, opacity * 0.55);
    rootStyle.setProperty('--bg-card', `rgba(15, 23, 44, ${opacity.toFixed(2)})`);
    rootStyle.setProperty('--bg-card-active', `rgba(20, 31, 58, ${activeOpacity.toFixed(2)})`);
    rootStyle.setProperty('--bg-surface-soft', `rgba(12, 19, 38, ${softOpacity.toFixed(2)})`);

    const cardBlur = Math.max(0, Math.min(24, Number(s.uiCardBlur ?? 0)));
    rootStyle.setProperty('--card-blur', `${cardBlur}px`);
    document.documentElement.classList.toggle('has-card-blur', cardBlur > 0);

    const radius = Math.max(4, Math.min(26, Number(s.uiCardRadius ?? 26)));
    rootStyle.setProperty('--radius', `${radius}px`);
    rootStyle.setProperty('--radius-sm', `${Math.max(4, Math.round(radius * 0.65))}px`);

    // Wallpaper overlay dim/blur/scale & Chroma Key safety + Ultra HDR / Ken Burns motion
    const wp = this.el.skyWallpaper;
    const bgUltraActive = Boolean(s.experimentalMode && s.expBgUltra);
    if (wp) {
      const showWp = Boolean(this.wallpaperUrl && theme.showStars && s.bgSourceMode !== 'none');
      wp.classList.toggle('has-wallpaper', showWp);
      wp.classList.toggle('ultra-bg-hdr', showWp && bgUltraActive);
      wp.classList.toggle('ultra-ken-burns', showWp && bgUltraActive);
      const blurPx = Math.max(0, Math.min(24, Number(s.bgBlur ?? 0)));
      const dimAlpha = Math.max(0, Math.min(0.85, (Number(s.bgDim ?? 0)) / 100));
      document.documentElement.classList.toggle('has-wp-blur', blurPx > 0);
      rootStyle.setProperty('--wallpaper-blur', `${blurPx}px`);
      rootStyle.setProperty('--wallpaper-scale', blurPx > 0 ? '1.03' : '1');
      rootStyle.setProperty('--wallpaper-dim', dimAlpha.toFixed(2));
      rootStyle.setProperty('--wallpaper-pos', `${this.wallpaperPosX}% ${this.wallpaperPosY}%`);
    }

    this.starfield.setTheme(theme.id);
    this.starfield.setUltraQuality?.(bgUltraActive);
    this.starfield.setConfig({
      effect: s.bgEffect || 'stars',
      density: s.bgEffectDensity ?? 100,
      speed: s.bgEffectSpeed ?? 100,
      audioReactive: s.bgAudioReactive ?? true,
      accentRgb: accentRgbStr
    });
    if (this.starfield.wallpaperImg) {
      this.starfield.setWallpaperImage(
        this.starfield.wallpaperImg,
        s.bgDim ?? 0,
        s.bgBlur ?? 0,
        this.wallpaperPosX,
        this.wallpaperPosY
      );
    }
  }

  syncUI() {
    const s = store.getState();
    if (this.el.appThemeSelect) this.el.appThemeSelect.value = s.themeId;
    if (this.el.bgCustomTopInput) this.el.bgCustomTopInput.value = s.bgCustomTop || '#132044';
    if (this.el.bgCustomBottomInput) this.el.bgCustomBottomInput.value = s.bgCustomBottom || '#050814';

    const mode = s.bgSourceMode || 'random';
    if (this.el.bgModeTabs) {
      const tabIdxMap = { preset: 0, random: 1, slideshow: 2 };
      const idx = tabIdxMap[mode];
      if (idx !== undefined) {
        this.el.bgModeTabs.style.setProperty('--tab-idx', String(idx));
        this.el.bgModeTabs.dataset.noPill = '0';
      } else {
        this.el.bgModeTabs.dataset.noPill = '1';
      }
      this.el.bgModeTabs.querySelectorAll('button[data-bg-mode]').forEach((btn) => {
        const active = btn.dataset.bgMode === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }

    const activeBgId = (mode !== 'custom' && mode !== 'none') ? (s.bgBuiltinId || '') : '';
    if (this.el.bgBuiltinSelect && activeBgId) {
      this.el.bgBuiltinSelect.value = activeBgId;
    }
    if (this.el.bgThumbGrid) {
      this.el.bgThumbGrid.querySelectorAll('button[data-bg-id]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.bgId === activeBgId);
      });
    }
    if (this.el.bgSlideshowRow) {
      this.el.bgSlideshowRow.classList.toggle('hidden', mode !== 'slideshow');
    }
    const curSec = Math.max(5, Math.min(3600, Math.round(Number(s.bgSlideshowSec) || 30)));
    if (this.el.bgSlideshowGroup) {
      this.el.bgSlideshowGroup.querySelectorAll('button[data-sec]').forEach((btn) => {
        btn.classList.toggle('active', parseInt(btn.dataset.sec, 10) === curSec);
      });
    }
    if (this.el.bgSlideshowInput && document.activeElement !== this.el.bgSlideshowInput) {
      this.el.bgSlideshowInput.value = String(curSec);
    }

    if (this.el.bgWallpaperClearBtn) {
      const hasAnyWp = mode !== 'none' && Boolean(this.wallpaperUrl || s.bgBuiltinId || s.hasCustomWallpaper);
      this.el.bgWallpaperClearBtn.classList.toggle('hidden', !hasAnyWp);
    }

    const dim = s.bgDim ?? 0;
    const blur = s.bgBlur ?? 0;
    if (this.el.bgDimSlider) this.el.bgDimSlider.value = String(dim);
    if (this.el.bgDimVal) this.el.bgDimVal.textContent = `${dim}%`;
    if (this.el.bgBlurSlider) this.el.bgBlurSlider.value = String(blur);
    if (this.el.bgBlurVal) this.el.bgBlurVal.textContent = `${blur}px`;

    if (this.el.bgEffectSelect) this.el.bgEffectSelect.value = s.bgEffect || 'stars';
    if (this.el.bgDensitySlider) this.el.bgDensitySlider.value = String(s.bgEffectDensity ?? 100);
    if (this.el.bgDensityVal) this.el.bgDensityVal.textContent = `${s.bgEffectDensity ?? 100}%`;
    if (this.el.bgSpeedSlider) this.el.bgSpeedSlider.value = String(s.bgEffectSpeed ?? 100);
    if (this.el.bgSpeedVal) this.el.bgSpeedVal.textContent = `${s.bgEffectSpeed ?? 100}%`;
    if (this.el.bgReactiveChk) this.el.bgReactiveChk.checked = Boolean(s.bgAudioReactive);

    if (this.el.uiAccentInput) this.el.uiAccentInput.value = s.uiAccentColor || '#7dd3fc';
    if (this.el.uiAccentSwatches) {
      const cur = (s.uiAccentColor || '').toLowerCase();
      this.el.uiAccentSwatches.querySelectorAll('button[data-accent]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.accent.toLowerCase() === cur);
      });
    }

    const op = s.uiCardOpacity ?? 55;
    const cBlur = s.uiCardBlur ?? 0;
    const rad = s.uiCardRadius ?? 26;
    if (this.el.uiOpacitySlider) this.el.uiOpacitySlider.value = String(op);
    if (this.el.uiOpacityVal) this.el.uiOpacityVal.textContent = `${op}%`;
    if (this.el.uiBlurSlider) this.el.uiBlurSlider.value = String(cBlur);
    if (this.el.uiBlurVal) this.el.uiBlurVal.textContent = `${cBlur}px`;
    if (this.el.uiRadiusSlider) this.el.uiRadiusSlider.value = String(rad);
    if (this.el.uiRadiusVal) this.el.uiRadiusVal.textContent = `${rad}px`;

    if (this.el.appearanceDrawer) {
      syncAllRangeSliders(this.el.appearanceDrawer);
    }
  }
}
