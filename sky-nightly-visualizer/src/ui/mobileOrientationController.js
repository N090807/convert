/**
 * Mobile Orientation & Browser-Bar Immersive Controller:
 * - Recommends landscape orientation on portrait phones with 1-tap browser-bar hide + orientation lock
 * - Keeps all Sky Studio controls visible when entering app-immersive fullscreen (distinct from YouTube cinema mode)
 * - Displays an optional animated rotate-to-landscape overlay when entering horizontal-heavy views (Composer) on narrow portrait phones
 * - Gracefully handles iOS iPhone Safari where DOM Fullscreen API is unavailable
 */

import { store } from '../state/store.js';
import { svgIcon } from './icons.js';
import { showToast } from './toast.js';

const SUGGEST_DISMISS_KEY = 'sky_mobile_landscape_suggest_dismissed';
const ROTATE_SKIP_KEY = 'sky_mobile_rotate_prompt_skipped';

function safeSessionGet(key) {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) === '1' : false;
  } catch (_) {
    return false;
  }
}

function safeSessionSet(key, val) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (val) sessionStorage.setItem(key, '1');
      else sessionStorage.removeItem(key);
    }
  } catch (_) {}
}

export function isCoarseTouchDevice() {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  const touchPoints = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0;
  return Boolean(coarse || touchPoints > 0);
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  const mqStandalone = typeof window.matchMedia === 'function'
    ? window.matchMedia('(display-mode: standalone)').matches
    : false;
  const iosStandalone = typeof navigator !== 'undefined' && navigator.standalone === true;
  return Boolean(mqStandalone || iosStandalone);
}

export function canRequestBrowserFullscreen() {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (!root) return false;
  const hasMethod = typeof root.requestFullscreen === 'function' || typeof root.webkitRequestFullscreen === 'function';
  if (!hasMethod) return false;
  if (document.fullscreenEnabled === false && document.webkitFullscreenEnabled === false) return false;
  return true;
}

export function isMobilePortraitViewport(maxWidth = 860, minAspect = 1.08) {
  if (typeof window === 'undefined') return false;
  const w = window.innerWidth || 0;
  const h = window.innerHeight || 0;
  if (w <= 0 || h <= 0) return false;
  return w <= maxWidth && h > w * minAspect;
}

export class MobileOrientationController {
  constructor(el, youtubeHud = null) {
    this.el = el || {};
    this.youtubeHud = youtubeHud;
    this.suggestDismissed = safeSessionGet(SUGGEST_DISMISS_KEY);
    this.rotateSkipped = safeSessionGet(ROTATE_SKIP_KEY);
    this.iosCompactActive = false;

    this.onResize = this.syncAll.bind(this);
    this.bindEvents();
    this.syncAll();
  }

  isRotatePromptOpen() {
    return Boolean(this.el.rotatePromptOverlay && !this.el.rotatePromptOverlay.classList.contains('hidden'));
  }

  dismissRotatePrompt() {
    this.rotateSkipped = true;
    safeSessionSet(ROTATE_SKIP_KEY, true);
    this.el.rotatePromptOverlay?.classList.add('hidden');
  }

  dismissSuggestBar() {
    this.suggestDismissed = true;
    safeSessionSet(SUGGEST_DISMISS_KEY, true);
    this.el.landscapeSuggestBar?.classList.add('hidden');
  }

  isBrowserBarHidden() {
    if (typeof document === 'undefined') return false;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    return Boolean((fsEl && store.getState().mobileAppFullscreen) || this.iosCompactActive);
  }

  async enterBrowserBarHiddenAndLandscape() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    const root = document.documentElement;

    if (canRequestBrowserFullscreen()) {
      store.setState({ mobileAppFullscreen: true }, null);
      document.body.classList.add('app-immersive-fs');
      try {
        if (typeof root.requestFullscreen === 'function') {
          try {
            await root.requestFullscreen({ navigationUI: 'hide' });
          } catch (_) {
            await root.requestFullscreen();
          }
        } else if (typeof root.webkitRequestFullscreen === 'function') {
          root.webkitRequestFullscreen();
        }
      } catch (_) {
        store.setState({ mobileAppFullscreen: false }, null);
        document.body.classList.remove('app-immersive-fs');
        this.showManualHintToast();
        this.syncAll();
        return false;
      }

      // Best-effort landscape orientation lock (works on Android Chrome/Edge/Samsung/Firefox)
      try {
        if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function') {
          await screen.orientation.lock('landscape');
        }
      } catch (_) {
        // Orientation lock unsupported or blocked by OS rotation lock — fullscreen bar hiding still succeeded
      }

      try { window.scrollTo(0, 1); } catch (_) {}
      this.syncAll();
      return true;
    }

    // Fallback (iOS iPhone Safari where DOM Fullscreen API is unavailable)
    this.iosCompactActive = !this.iosCompactActive;
    document.body.classList.toggle('ios-compact-bar', this.iosCompactActive);
    try { window.scrollTo(0, 1); } catch (_) {}
    if (this.iosCompactActive) {
      this.showManualHintToast();
    }
    this.syncAll();
    return this.iosCompactActive;
  }

  async exitBrowserBarHidden() {
    if (typeof document === 'undefined') return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    store.setState({ mobileAppFullscreen: false }, null);
    document.body.classList.remove('app-immersive-fs');

    if (this.iosCompactActive) {
      this.iosCompactActive = false;
      document.body.classList.remove('ios-compact-bar');
    }

    try {
      if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock();
      }
    } catch (_) {}

    if (fsEl) {
      try {
        if (typeof document.exitFullscreen === 'function') await document.exitFullscreen();
        else if (typeof document.webkitExitFullscreen === 'function') document.webkitExitFullscreen();
      } catch (_) {}
    }
    this.syncAll();
  }

  async toggleBrowserBarHidden() {
    if (this.isBrowserBarHidden()) {
      await this.exitBrowserBarHidden();
    } else {
      await this.enterBrowserBarHiddenAndLandscape();
    }
  }

  showManualHintToast() {
    if (isStandalonePwa()) {
      showToast('Hãy xoay ngang điện thoại để mở rộng không gian bàn đàn', { duration: 3600 });
      return;
    }
    showToast(
      'Safari iPhone: bấm AA → Ẩn thanh công cụ, hoặc Chia sẻ → Thêm vào MH chính để tắt thanh trình duyệt',
      { duration: 5200 }
    );
  }

  syncHeaderButton() {
    const btn = this.el.mobileExpandBarBtn;
    if (!btn) return;
    const active = this.isBrowserBarHidden();
    btn.classList.toggle('active', active);
    const label = active
      ? 'Hiện lại thanh trình duyệt'
      : 'Ẩn thanh trình duyệt & xoay ngang';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.innerHTML = svgIcon(active ? 'exitFullscreen' : 'fullscreen', 15);
  }

  syncSuggestBar() {
    const bar = this.el.landscapeSuggestBar;
    if (!bar) return;
    const s = store.getState();
    const shouldShow =
      !this.suggestDismissed &&
      isMobilePortraitViewport(860, 1.08) &&
      !s.phoneStudio &&
      !s.isRecording &&
      !s.cleanMode &&
      !s.isFullscreen &&
      !this.isBrowserBarHidden() &&
      !this.isRotatePromptOpen();
    bar.classList.toggle('hidden', !shouldShow);
  }

  syncRotatePrompt() {
    const overlay = this.el.rotatePromptOverlay;
    if (!overlay) return;
    const s = store.getState();
    const needsLandscape = Boolean(s.composerActive);
    const narrowPortrait = isMobilePortraitViewport(560, 1.12);

    // Auto-clear overlay immediately when user rotates to landscape or leaves Composer
    const shouldShow =
      needsLandscape &&
      narrowPortrait &&
      !this.rotateSkipped &&
      !s.phoneStudio &&
      !s.isRecording;

    overlay.classList.toggle('hidden', !shouldShow);
  }

  syncAll() {
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement && !document.webkitFullscreenElement && store.getState().mobileAppFullscreen) {
      store.setState({ mobileAppFullscreen: false }, null);
      document.body.classList.remove('app-immersive-fs');
    }
    this.syncHeaderButton();
    this.syncRotatePrompt();
    this.syncSuggestBar();
  }

  bindEvents() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    this.el.mobileExpandBarBtn?.addEventListener('click', () => {
      this.toggleBrowserBarHidden();
    });

    this.el.landscapeLockBtn?.addEventListener('click', async () => {
      await this.enterBrowserBarHiddenAndLandscape();
    });

    this.el.landscapeDismissBtn?.addEventListener('click', () => {
      this.dismissSuggestBar();
    });

    this.el.rotateNowBtn?.addEventListener('click', async () => {
      const ok = await this.enterBrowserBarHiddenAndLandscape();
      // If browser couldn't force-lock landscape (e.g. OS auto-rotate off or iOS Safari), keep or let user dismiss cleanly
      if (ok && !isMobilePortraitViewport(560, 1.12)) {
        this.el.rotatePromptOverlay?.classList.add('hidden');
      }
    });

    this.el.rotateKeepPortraitBtn?.addEventListener('click', () => {
      this.dismissRotatePrompt();
      this.syncSuggestBar();
    });

    this.el.rotatePromptOverlay?.addEventListener('click', (e) => {
      if (e.target === this.el.rotatePromptOverlay) {
        this.dismissRotatePrompt();
        this.syncSuggestBar();
      }
    });

    window.addEventListener('resize', this.onResize, { passive: true });
    window.addEventListener('orientationchange', this.onResize, { passive: true });
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.addEventListener === 'function') {
      screen.orientation.addEventListener('change', this.onResize);
    }

    store.on('fullscreen:changed', this.onResize);
    store.on('composer:changed', this.onResize);
    store.on('state:change', this.onResize);
  }
}
