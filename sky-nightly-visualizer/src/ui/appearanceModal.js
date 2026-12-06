/**
 * Live Appearance & Dynamic Background Customizer:
 * Lets users freely edit background themes, custom gradient colors, custom uploaded image/GIF wallpapers,
 * full-web dynamic effects (density, speed, audio-reactivity), accent colors, glass opacity, blur, and corner radius.
 */

import { BG_EFFECT_MODES, SKY_THEMES } from '../config/skyConstants.js';
import { store } from '../state/store.js';
import {
  saveSettings,
  saveCustomWallpaper,
  loadCustomWallpaper,
  clearCustomWallpaper
} from '../state/persistence.js';
import { taskProgress } from './taskProgress.js';
import { showToast } from './toast.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';

const DEFAULT_APPEARANCE = {
  themeId: 'night',
  bgEffect: 'stars',
  bgEffectDensity: 100,
  bgEffectSpeed: 100,
  bgAudioReactive: true,
  bgCustomTop: '#132044',
  bgCustomBottom: '#050814',
  bgDim: 35,
  bgBlur: 0,
  uiAccentColor: '#7dd3fc',
  uiCardOpacity: 48,
  uiCardBlur: 12,
  uiCardRadius: 14
};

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

    this.populateSelects();
    this.bindEvents();
    this.applyAllToDocument();
    this.syncUI();
    this.restoreSavedWallpaper();

    store.on('settings:changed', () => {
      this.applyAllToDocument();
      this.syncUI();
    });
  }

  populateSelects() {
    if (this.el.appThemeSelect) {
      this.el.appThemeSelect.innerHTML = '';
      for (const theme of Object.values(SKY_THEMES)) {
        const opt = document.createElement('option');
        opt.value = theme.id;
        opt.textContent = theme.label;
        this.el.appThemeSelect.appendChild(opt);
      }
    }
    if (this.el.bgEffectSelect) {
      this.el.bgEffectSelect.innerHTML = '';
      for (const mode of Object.values(BG_EFFECT_MODES)) {
        const opt = document.createElement('option');
        opt.value = mode.id;
        opt.textContent = mode.label;
        this.el.bgEffectSelect.appendChild(opt);
      }
    }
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
  }

  close() {
    closeAnimated(this.el.appearanceDrawer, 155);
    this.el.appearanceHeaderBtn?.classList.remove('active');
  }

  toggle() {
    if (this.isOpen()) this.close();
    else this.open();
  }

  updatePatch(patch) {
    store.setState(patch, null);
    saveSettings(patch);
    this.applyAllToDocument();
    store.emit('settings:changed', store.getState());
  }

  bindEvents() {
    this.el.appearanceHeaderBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });
    this.el.appearanceCloseBtn?.addEventListener('click', () => this.close());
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
      this.updatePatch({ themeId: 'custom', bgCustomTop: e.target.value });
    });
    this.el.bgCustomBottomInput?.addEventListener('input', (e) => {
      this.updatePatch({ themeId: 'custom', bgCustomBottom: e.target.value });
    });

    this.el.bgWallpaperInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Vui lòng chọn tệp ảnh (.jpg, .png, .webp, .gif)', { type: 'warn' });
        return;
      }
      await this.loadWallpaperFile(file);
    });

    this.el.bgWallpaperClearBtn?.addEventListener('click', async () => {
      await clearCustomWallpaper();
      this.applyWallpaperDataUrl(null);
      store.setState({ hasCustomWallpaper: false }, 'settings:changed');
      showToast('Đã gỡ ảnh nền tùy chỉnh');
    });

    this.el.bgDimSlider?.addEventListener('input', (e) => {
      this.updatePatch({ bgDim: Number(e.target.value) });
    });
    this.el.bgBlurSlider?.addEventListener('input', (e) => {
      this.updatePatch({ bgBlur: Number(e.target.value) });
    });

    this.el.bgEffectSelect?.addEventListener('change', (e) => {
      this.updatePatch({ bgEffect: e.target.value });
      e.target.blur();
    });
    this.el.bgDensitySlider?.addEventListener('input', (e) => {
      this.updatePatch({ bgEffectDensity: Number(e.target.value) });
    });
    this.el.bgSpeedSlider?.addEventListener('input', (e) => {
      this.updatePatch({ bgEffectSpeed: Number(e.target.value) });
    });
    this.el.bgReactiveChk?.addEventListener('change', (e) => {
      this.updatePatch({ bgAudioReactive: Boolean(e.target.checked) });
    });

    this.el.uiAccentInput?.addEventListener('input', (e) => {
      this.updatePatch({ uiAccentColor: e.target.value });
    });
    this.el.uiAccentSwatches?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-accent]');
      if (!btn) return;
      this.updatePatch({ uiAccentColor: btn.dataset.accent });
    });

    this.el.uiOpacitySlider?.addEventListener('input', (e) => {
      this.updatePatch({ uiCardOpacity: Number(e.target.value) });
    });
    this.el.uiBlurSlider?.addEventListener('input', (e) => {
      this.updatePatch({ uiCardBlur: Number(e.target.value) });
    });
    this.el.uiRadiusSlider?.addEventListener('input', (e) => {
      this.updatePatch({ uiCardRadius: Number(e.target.value) });
    });

    this.el.uiResetAppearanceBtn?.addEventListener('click', async () => {
      await clearCustomWallpaper();
      this.applyWallpaperDataUrl(null);
      this.updatePatch({ ...DEFAULT_APPEARANCE, hasCustomWallpaper: false });
      showToast('Đã khôi phục giao diện & nền mặc định');
    });
  }

  async loadWallpaperFile(file) {
    try {
      await taskProgress.run(
        'Tải hình nền tùy chỉnh',
        async (update) => {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onprogress = (ev) => {
              if (ev.lengthComputable && ev.total > 0) {
                update(Math.round((ev.loaded / ev.total) * 65), `Đang đọc ${file.name}`);
              }
            };
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error || new Error('Không thể đọc ảnh'));
            reader.readAsDataURL(file);
          });
          update(78, 'Đang lưu bộ nhớ đệm');
          await saveCustomWallpaper(dataUrl);
          update(94, 'Đang áp dụng hình nền');
          this.applyWallpaperDataUrl(dataUrl);
          store.setState({ hasCustomWallpaper: true }, 'settings:changed');
          update(100, 'Hoàn tất');
        },
        { detail: file.name }
      );
      showToast(`Đã áp dụng hình nền: ${file.name}`, { type: 'success' });
    } catch (err) {
      showToast(`Lỗi tải hình nền: ${err.message}`, { type: 'error' });
    }
  }

  async restoreSavedWallpaper() {
    const saved = await loadCustomWallpaper();
    if (saved) {
      this.applyWallpaperDataUrl(saved);
      store.setState({ hasCustomWallpaper: true }, 'settings:changed');
    }
  }

  applyWallpaperDataUrl(dataUrl) {
    this.wallpaperUrl = dataUrl || null;
    const el = this.el.skyWallpaper;
    if (!dataUrl) {
      if (el) {
        el.style.backgroundImage = '';
        el.classList.remove('has-wallpaper');
      }
      this.starfield.setWallpaperImage(null, 0, 0);
      return;
    }

    if (el) {
      el.style.backgroundImage = `url("${dataUrl}")`;
      el.classList.add('has-wallpaper');
    }

    const s = store.getState();
    const img = new Image();
    img.onload = () => {
      this.starfield.setWallpaperImage(img, s.bgDim, s.bgBlur);
    };
    img.src = dataUrl;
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

    const opacity = Math.max(0.08, Math.min(0.95, Number(s.uiCardOpacity ?? 48) / 100));
    const activeOpacity = Math.min(0.88, opacity + 0.14);
    const softOpacity = Math.max(0.05, opacity * 0.55);
    rootStyle.setProperty('--bg-card', `rgba(15, 23, 44, ${opacity.toFixed(2)})`);
    rootStyle.setProperty('--bg-card-active', `rgba(20, 31, 58, ${activeOpacity.toFixed(2)})`);
    rootStyle.setProperty('--bg-surface-soft', `rgba(12, 19, 38, ${softOpacity.toFixed(2)})`);

    const cardBlur = Math.max(0, Math.min(24, Number(s.uiCardBlur ?? 12)));
    rootStyle.setProperty('--card-blur', `${cardBlur}px`);

    const radius = Math.max(4, Math.min(26, Number(s.uiCardRadius ?? 14)));
    rootStyle.setProperty('--radius', `${radius}px`);
    rootStyle.setProperty('--radius-sm', `${Math.max(4, Math.round(radius * 0.65))}px`);

    // Wallpaper overlay dim/blur & Chroma Key safety
    const wp = this.el.skyWallpaper;
    if (wp) {
      const showWp = Boolean(this.wallpaperUrl && theme.showStars);
      wp.classList.toggle('has-wallpaper', showWp);
      const blurPx = Math.max(0, Math.min(24, Number(s.bgBlur ?? 0)));
      const dimAlpha = Math.max(0, Math.min(0.85, (Number(s.bgDim ?? 35)) / 100));
      rootStyle.setProperty('--wallpaper-blur', `${blurPx}px`);
      rootStyle.setProperty('--wallpaper-dim', dimAlpha.toFixed(2));
    }

    this.starfield.setTheme(theme.id);
    this.starfield.setConfig({
      effect: s.bgEffect || 'stars',
      density: s.bgEffectDensity ?? 100,
      speed: s.bgEffectSpeed ?? 100,
      audioReactive: s.bgAudioReactive ?? true,
      accentRgb: accentRgbStr
    });
    if (this.starfield.wallpaperImg) {
      this.starfield.setWallpaperImage(this.starfield.wallpaperImg, s.bgDim, s.bgBlur);
    }
  }

  syncUI() {
    const s = store.getState();
    if (this.el.appThemeSelect) this.el.appThemeSelect.value = s.themeId;
    if (this.el.bgCustomTopInput) this.el.bgCustomTopInput.value = s.bgCustomTop || '#132044';
    if (this.el.bgCustomBottomInput) this.el.bgCustomBottomInput.value = s.bgCustomBottom || '#050814';
    if (this.el.bgWallpaperClearBtn) {
      this.el.bgWallpaperClearBtn.classList.toggle('hidden', !s.hasCustomWallpaper);
    }
    if (this.el.bgDimSlider) this.el.bgDimSlider.value = String(s.bgDim ?? 35);
    if (this.el.bgDimVal) this.el.bgDimVal.textContent = `${s.bgDim ?? 35}%`;
    if (this.el.bgBlurSlider) this.el.bgBlurSlider.value = String(s.bgBlur ?? 0);
    if (this.el.bgBlurVal) this.el.bgBlurVal.textContent = `${s.bgBlur ?? 0}px`;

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
    if (this.el.uiOpacitySlider) this.el.uiOpacitySlider.value = String(s.uiCardOpacity ?? 78);
    if (this.el.uiOpacityVal) this.el.uiOpacityVal.textContent = `${s.uiCardOpacity ?? 78}%`;
    if (this.el.uiBlurSlider) this.el.uiBlurSlider.value = String(s.uiCardBlur ?? 12);
    if (this.el.uiBlurVal) this.el.uiBlurVal.textContent = `${s.uiCardBlur ?? 12}px`;
    if (this.el.uiRadiusSlider) this.el.uiRadiusSlider.value = String(s.uiCardRadius ?? 14);
    if (this.el.uiRadiusVal) this.el.uiRadiusVal.textContent = `${s.uiCardRadius ?? 14}px`;
  }
}
