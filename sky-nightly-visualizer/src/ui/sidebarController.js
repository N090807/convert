/**
 * Modern Studio Sidebar Controller:
 * - Desktop collapsible Icon Rail (58px) <-> Expanded Sidebar (220px), persisted in localStorage
 * - Mobile / narrow viewport slide-over drawer with backdrop
 * - Synchronized active workspace mode indicator
 */

import { store } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { svgIcon } from './icons.js';

/**
 * Detect whether the current viewport should use the slide-over mobile drawer
 * (narrow portrait/tablet <= 860px OR rotated phones <= 500px tall with coarse touch).
 */
export function isMobileDrawerViewport() {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth <= 860) return true;
  const isCoarse = typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  return Boolean(isCoarse && window.innerHeight <= 500);
}

/**
 * Position a root-body sidebar dropdown/popover using fixed viewport coordinates
 * on desktop (> 860px) so .sidebar-scroll overflow or .app-sidebar backdrop-filter
 * NEVER clips or covers flyout menus. On mobile drawers, CSS centers it cleanly.
 */
export function positionSidebarFlyout(triggerEl, panelEl) {
  if (!triggerEl || !panelEl || typeof window === 'undefined') return;
  if (isMobileDrawerViewport()) {
    panelEl.style.left = '';
    panelEl.style.right = '';
    panelEl.style.top = '';
    panelEl.style.bottom = '';
    return;
  }
  const rect = triggerEl.getBoundingClientRect();
  const sidebarEl = triggerEl.closest('.app-sidebar') || document.getElementById('appSidebar');
  const sbRect = sidebarEl ? sidebarEl.getBoundingClientRect() : rect;
  const pad = 12;

  panelEl.style.position = 'fixed';
  panelEl.style.right = 'auto';
  panelEl.style.bottom = 'auto';

  const panelW = Math.max(248, panelEl.offsetWidth || 296);
  const panelH = Math.max(120, panelEl.offsetHeight || 280);
  const anchorRight = sbRect.width > 0 ? sbRect.right : rect.right;
  const left = Math.min(window.innerWidth - panelW - pad, Math.max(pad, Math.round(anchorRight + 10)));
  const maxTop = Math.max(pad, window.innerHeight - panelH - pad);
  const top = Math.max(pad, Math.min(maxTop, Math.round(rect.top)));

  panelEl.style.left = `${left}px`;
  panelEl.style.top = `${top}px`;
}

export class SidebarController {
  constructor(el, actions) {
    this.el = el;
    this.actions = actions;
    this.mobileOpen = false;

    const saved = Boolean(store.getState().sidebarCollapsed);
    this.applyCollapsed(saved, false);
    this.bindEvents();

      store.on('song:loaded', () => this.syncActiveMode());
    store.on('view:home', () => this.syncActiveMode());
    store.on('composer:changed', () => this.syncActiveMode());
    store.on('settings:changed', () => this.syncActiveMode());
    store.on('state:change', () => this.syncActiveMode());

    this.syncActiveMode();
  }

  isMobileViewport() {
    return isMobileDrawerViewport();
  }

  applyCollapsed(collapsed, persist = true) {
    const next = Boolean(collapsed);
    document.body.classList.toggle('sidebar-collapsed', next);
    store.setState({ sidebarCollapsed: next }, null);
    if (persist) saveSettings({ sidebarCollapsed: next });

    if (this.el.sidebarCollapseBtn) {
      this.el.sidebarCollapseBtn.innerHTML = svgIcon(next ? 'sidebar' : 'sidebarClose', 16);
      this.el.sidebarCollapseBtn.title = next ? 'Mở rộng thanh bên (Ctrl+B)' : 'Thu gọn thanh bên (Ctrl+B)';
      this.el.sidebarCollapseBtn.setAttribute('aria-expanded', next ? 'false' : 'true');
    }
  }

  toggleCollapse() {
    if (this.isMobileViewport()) {
      this.setMobileOpen(!this.mobileOpen);
      return;
    }
    this.applyCollapsed(!store.getState().sidebarCollapsed, true);
  }

  setMobileOpen(open) {
    this.mobileOpen = Boolean(open);
    document.body.classList.toggle('sidebar-mobile-open', this.mobileOpen);
    this.el.sidebarBackdrop?.classList.toggle('hidden', !this.mobileOpen);
    this.el.mobileSidebarBtn?.setAttribute('aria-expanded', this.mobileOpen ? 'true' : 'false');
  }

  closeMobile() {
    if (this.mobileOpen) this.setMobileOpen(false);
  }

  isMobileOpen() {
    return this.mobileOpen;
  }

  bindEvents() {
    this.el.sidebarCollapseBtn?.addEventListener('click', () => {
      if (this.isMobileViewport()) {
        this.closeMobile();
      } else {
        this.toggleCollapse();
      }
    });

    this.el.mobileSidebarBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMobileOpen(!this.mobileOpen);
    });

    this.el.sidebarBackdrop?.addEventListener('click', () => this.closeMobile());

    this.el.sidebarBrandBtn?.addEventListener('click', () => {
      this.actions.goHome?.();
      this.closeMobile();
    });

    this.el.navHomeBtn?.addEventListener('click', () => {
      this.actions.goHome?.();
      this.closeMobile();
    });

    this.el.navVisualizerBtn?.addEventListener('click', () => {
      this.actions.returnToVisualizer?.();
      this.closeMobile();
    });

    // Dedicated Mobile Bottom Navigation Bar (5 thumb-reachable tabs)
    this.el.mobileNavHomeBtn?.addEventListener('click', () => {
      this.actions.goHome?.();
      this.closeMobile();
    });
    this.el.mobileNavPlayerBtn?.addEventListener('click', () => {
      this.actions.returnToVisualizer?.();
      this.closeMobile();
    });
    this.el.mobileNavFreePlayBtn?.addEventListener('click', () => {
      this.actions.startFreePlay?.();
      this.closeMobile();
    });
    this.el.mobileNavPracticeBtn?.addEventListener('click', () => {
      this.actions.togglePractice?.();
      this.closeMobile();
    });
    this.el.mobileNavComposerBtn?.addEventListener('click', () => {
      this.actions.openComposer?.();
      this.closeMobile();
    });

    // Auto-close mobile drawer when user selects any action button in the sidebar
    this.el.appSidebar?.addEventListener('click', (e) => {
      if (!this.mobileOpen) return;
      const item = e.target.closest('.sidebar-nav-item');
      if (!item) return;
      this.closeMobile();
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        if (!this.isMobileViewport() && this.mobileOpen) {
          this.closeMobile();
        }
        if (this.el.playlistPopover && !this.el.playlistPopover.classList.contains('hidden')) {
          positionSidebarFlyout(this.el.playlistMenuBtn, this.el.playlistPopover);
        }
        if (this.el.fileMenuDropdown && !this.el.fileMenuDropdown.classList.contains('hidden')) {
          positionSidebarFlyout(this.el.fileMenuBtn, this.el.fileMenuDropdown);
        }
        if (this.el.settingsPopover && !this.el.settingsPopover.classList.contains('hidden')) {
          positionSidebarFlyout(this.el.settingsMenuBtn, this.el.settingsPopover);
        }
      }, { passive: true });
    }
  }

  syncActiveMode() {
    const s = store.getState();
    const isComposer = Boolean(s.composerActive);
    const isPractice = Boolean(s.practiceActive);
    const isFreePlay = Boolean(s.song?.isFreePlay && !isComposer && !isPractice && !s.homeViewActive);
    const isHome = Boolean(!isComposer && !isPractice && (s.homeViewActive || !s.song));
    const isVisualizer = Boolean(!isHome && !isComposer && !isPractice && !isFreePlay && s.song);

    this.el.navHomeBtn?.classList.toggle('active', isHome);
    this.el.navVisualizerBtn?.classList.toggle('active', isVisualizer);
    this.el.freePlayHeaderBtn?.classList.toggle('active', isFreePlay);
    this.el.practiceHeaderBtn?.classList.toggle('active', isPractice);
    this.el.openComposerBtn?.classList.toggle('active', isComposer);
    this.el.phoneStudioBtn?.classList.toggle('active', Boolean(s.phoneStudio));
    this.el.cleanModeBtn?.classList.toggle('active', Boolean(s.cleanMode));

    const setMobileTab = (btn, active) => {
      if (!btn) return;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    };
    setMobileTab(this.el.mobileNavHomeBtn, isHome);
    setMobileTab(this.el.mobileNavPlayerBtn, isVisualizer);
    setMobileTab(this.el.mobileNavFreePlayBtn, isFreePlay);
    setMobileTab(this.el.mobileNavPracticeBtn, isPractice);
    setMobileTab(this.el.mobileNavComposerBtn, isComposer);
  }
}
