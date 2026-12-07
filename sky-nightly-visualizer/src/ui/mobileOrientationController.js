/**
 * Mobile Edition, Orientation & Natural Browser-Bar Collapse Controller:
 * - Detects Mobile vs Desktop edition (`body.is-mobile-ui`) and removes PC keyboard shortcut hints on phones
 * - Recommends landscape orientation on portrait phones WITHOUT entering Fullscreen
 * - Enables natural browser address-bar collapsing (`100lvh` scrollable document + sticky `100dvh` shell + scroll nudge)
 *   so Chrome/Edge/Samsung/Firefox/Safari can retract their URL bar while keeping normal window & status bar
 * - Displays an optional animated rotate-to-landscape prompt when opening horizontal-heavy views (Composer) on narrow portrait phones
 */

import { store } from '../state/store.js';
import { svgIcon } from './icons.js';
import { showToast } from './toast.js';

const SUGGEST_DISMISS_KEY = 'sky_composer_landscape_suggest_dismissed';
const ROTATE_SKIP_KEY = 'sky_composer_rotate_prompt_skipped';

const PC_SHORTCUT_TITLE_RE = /\s*\((?:Space|Esc(?:\s*\/\s*0)?|Ctrl\+[A-Za-z]|Shift\+[^)]+|Alt\+[^)]+|Del|F1|F2|[FCVPRLHA←→[\]0-9–-]+)\)/g;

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

export function isMobileUiViewport() {
  if (typeof window === 'undefined') return false;
  const w = window.innerWidth || 0;
  const h = window.innerHeight || 0;
  if (w <= 0 || h <= 0) return false;
  if (w <= 820) return true;
  if (isCoarseTouchDevice() && (w <= 1024 || h <= 520)) return true;
  return false;
}

export function isIosBrowser() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPod|iPad/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  const mqStandalone = typeof window.matchMedia === 'function'
    ? window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: minimal-ui)').matches
    : false;
  const iosStandalone = typeof navigator !== 'undefined' && navigator.standalone === true;
  return Boolean(mqStandalone || iosStandalone);
}

export function isMobilePortraitViewport(maxWidth = 860, minAspect = 1.06) {
  if (typeof window === 'undefined') return false;
  const w = window.innerWidth || 0;
  const h = window.innerHeight || 0;
  if (w <= 0 || h <= 0) return false;
  return w <= maxWidth && h > w * minAspect;
}

export function stripPcShortcutFromTitle(rawTitle) {
  if (!rawTitle) return '';
  return String(rawTitle)
    .replace(PC_SHORTCUT_TITLE_RE, '')
    .replace(/\s*·\s*\[\s*đặt[^)]*/i, '')
    .trim();
}

export class MobileOrientationController {
  constructor(el, actions = null) {
    this.el = el || {};
    this.actions = actions || null;
    this.suggestDismissed = safeSessionGet(SUGGEST_DISMISS_KEY);
    this.rotateSkipped = safeSessionGet(ROTATE_SKIP_KEY);
    this.barCollapseActive = false;
    this._lastMobileMode = null;
    this._nudgeTimer = 0;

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

  /**
   * Nudge root document scroll by a couple pixels so mobile browsers (Chrome/Samsung/Firefox/Safari)
   * can naturally retract their URL/address bar WITHOUT entering Fullscreen mode.
   */
  nudgeBrowserBarCollapse() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (isStandalonePwa()) return;
    const doScroll = () => {
      try {
        if (window.scrollY < 2) {
          window.scrollTo(0, 2);
        }
      } catch (_) {}
    };
    doScroll();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(doScroll);
    }
    if (this._nudgeTimer) clearTimeout(this._nudgeTimer);
    this._nudgeTimer = setTimeout(doScroll, 140);
  }

  setBrowserBarCollapseMode(enabled, { showGuideToast = false } = {}) {
    if (typeof document === 'undefined') return;
    this.barCollapseActive = Boolean(enabled);
    document.documentElement?.classList?.toggle('mobile-bar-collapse', this.barCollapseActive);
    document.body?.classList?.toggle('mobile-bar-collapse', this.barCollapseActive);

    if (this.barCollapseActive) {
      // Best-effort silent orientation hint if browser allows it without fullscreen; never calls requestFullscreen()
      try {
        if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function') {
          screen.orientation.lock('landscape').catch(() => {});
        }
      } catch (_) {}

      this.nudgeBrowserBarCollapse();

      if (showGuideToast && !isStandalonePwa()) {
        const portrait = isMobilePortraitViewport(860, 1.02);
        if (isIosBrowser()) {
          showToast(
            portrait
              ? 'Xoay ngang điện thoại — vuốt nhẹ lên hoặc bấm AA → Ẩn thanh công cụ để thu gọn thanh trình duyệt'
              : 'Vuốt nhẹ lên hoặc bấm AA → Ẩn thanh công cụ trên Safari để thu gọn thanh địa chỉ',
            { duration: 4200 }
          );
        } else {
          showToast(
            portrait
              ? 'Xoay ngang điện thoại & vuốt nhẹ lên để trình duyệt tự thu gọn thanh địa chỉ'
              : 'Đã bật thu gọn thanh địa chỉ — vuốt nhẹ lên nếu thanh trình duyệt còn hiển thị',
            { duration: 3600 }
          );
        }
      }
    } else {
      try {
        if (typeof window !== 'undefined') window.scrollTo(0, 0);
      } catch (_) {}
    }

    this.syncHeaderButton();
    this.syncSuggestBar();
  }

  toggleBrowserBarCollapse() {
    this.setBrowserBarCollapseMode(!this.barCollapseActive, { showGuideToast: true });
  }

  syncMobileTooltips(isMobile) {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    if (this._lastMobileMode === isMobile) return;
    this._lastMobileMode = isMobile;

    const nodes = document.querySelectorAll('[title], [data-tip]');
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.hasAttribute('title')) {
        if (node.dataset.desktopTitle === undefined) {
          node.dataset.desktopTitle = node.getAttribute('title') || '';
        }
        const orig = node.dataset.desktopTitle;
        node.setAttribute('title', isMobile ? stripPcShortcutFromTitle(orig) : orig);
      }
      if (node.hasAttribute('data-tip')) {
        if (node.dataset.desktopTip === undefined) {
          node.dataset.desktopTip = node.getAttribute('data-tip') || '';
        }
        const origTip = node.dataset.desktopTip;
        node.setAttribute('data-tip', isMobile ? stripPcShortcutFromTitle(origTip) : origTip);
      }
    }
  }

  syncHeaderButton() {
    const btn = this.el.mobileExpandBarBtn;
    if (!btn) return;
    const active = Boolean(this.barCollapseActive);
    btn.classList.toggle('active', active);
    const label = active
      ? 'Đang bật thu gọn thanh trình duyệt (bấm để tắt)'
      : 'Xoay ngang & thu gọn thanh trình duyệt';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.innerHTML = svgIcon('rotatePhone', 15);
  }

  syncSuggestBar() {
    const bar = this.el.landscapeSuggestBar;
    if (!bar) return;
    const s = store.getState();
    const shouldShow =
      !this.suggestDismissed &&
      isMobilePortraitViewport(860, 1.06) &&
      !s.phoneStudio &&
      !s.isRecording &&
      !s.cleanMode &&
      !s.isFullscreen &&
      !this.isRotatePromptOpen();
    bar.classList.toggle('hidden', !shouldShow);
  }

  syncRotatePrompt() {
    const overlay = this.el.rotatePromptOverlay;
    if (!overlay) return;
    const s = store.getState();
    const needsLandscape = Boolean(s.composerActive);
    const narrowPortrait = isMobilePortraitViewport(560, 1.12);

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
    const isMobile = isMobileUiViewport();
    document.body?.classList?.toggle('is-mobile-ui', isMobile);
    document.documentElement?.classList?.toggle('is-mobile-ui', isMobile);
    this.syncMobileTooltips(isMobile);

    // Automatically enable natural URL-bar collapse space when phone is rotated to landscape
    if (typeof window !== 'undefined' && isMobile && !isStandalonePwa()) {
      const isLandscapePhone = (window.innerWidth || 0) > (window.innerHeight || 0) && (window.innerHeight || 0) <= 520;
      if (isLandscapePhone && !this.barCollapseActive) {
        this.barCollapseActive = true;
        document.documentElement?.classList?.add('mobile-bar-collapse');
        document.body?.classList?.add('mobile-bar-collapse');
        this.nudgeBrowserBarCollapse();
      }
    }

    this.syncHeaderButton();
    this.syncRotatePrompt();
    this.syncSuggestBar();
  }

  bindEvents() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    this.el.mobileExpandBarBtn?.addEventListener('click', () => {
      this.toggleBrowserBarCollapse();
    });

    this.el.landscapeLockBtn?.addEventListener('click', () => {
      this.setBrowserBarCollapseMode(true, { showGuideToast: true });
      this.dismissSuggestBar();
    });

    this.el.landscapeDismissBtn?.addEventListener('click', () => {
      this.dismissSuggestBar();
    });

    this.el.rotateNowBtn?.addEventListener('click', () => {
      this.setBrowserBarCollapseMode(true, { showGuideToast: true });
      this.dismissRotatePrompt();
    });

    this.el.rotateKeepPortraitBtn?.addEventListener('click', () => {
      this.dismissRotatePrompt();
      this.syncSuggestBar();
    });

    const cancelFromRotatePrompt = (e) => {
      e.stopPropagation();
      this.el.rotatePromptOverlay?.classList.add('hidden');
      this.actions?.exitComposerFromPrompt?.();
      this.syncSuggestBar();
    };
    this.el.rotatePromptCloseBtn?.addEventListener('click', cancelFromRotatePrompt);
    this.el.rotatePromptBackBtn?.addEventListener('click', cancelFromRotatePrompt);

    this.el.rotatePromptOverlay?.addEventListener('click', (e) => {
      if (e.target === this.el.rotatePromptOverlay) {
        this.dismissRotatePrompt();
        this.syncSuggestBar();
      }
    });

    // Reveal physical-keyboard settings if a hardware keyboard is used on a tablet/phone
    const onHardwareKey = (e) => {
      if (e.key && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
        const tag = e.target?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          document.body?.classList?.add('has-hardware-kbd');
          window.removeEventListener('keydown', onHardwareKey);
        }
      }
    };
    window.addEventListener('keydown', onHardwareKey, { passive: true });

    window.addEventListener('resize', this.onResize, { passive: true });
    window.addEventListener('orientationchange', () => {
      this.syncAll();
      if (this.barCollapseActive) {
        this.nudgeBrowserBarCollapse();
      }
    }, { passive: true });
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.addEventListener === 'function') {
      screen.orientation.addEventListener('change', this.onResize);
    }

    store.on('fullscreen:changed', this.onResize);
    store.on('composer:changed', this.onResize);
    store.on('state:change', this.onResize);
  }
}
