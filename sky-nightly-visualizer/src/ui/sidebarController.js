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
 * Position a sidebar dropdown/popover using fixed coordinates on desktop (> 860px)
 * so .sidebar-scroll vertical scrolling NEVER clips flyout menus horizontally or vertically.
 * Clears inline positioning on mobile (<= 860px) so the responsive sheet CSS takes over.
 */
export function positionSidebarFlyout(triggerEl, panelEl) {
  if (!triggerEl || !panelEl || typeof window === 'undefined') return;
  if (window.innerWidth <= 860) {
    panelEl.style.position = '';
    panelEl.style.left = '';
    panelEl.style.right = '';
    panelEl.style.top = '';
    panelEl.style.bottom = '';
    return;
  }
  const rect = triggerEl.getBoundingClientRect();
  const sidebarEl = triggerEl.closest('.app-sidebar');
  const sbRect = sidebarEl ? sidebarEl.getBoundingClientRect() : rect;
  const pad = 12;

  panelEl.style.position = 'fixed';
  panelEl.style.right = 'auto';
  panelEl.style.bottom = 'auto';

  const panelW = Math.max(248, panelEl.offsetWidth || 280);
  const panelH = Math.max(120, panelEl.offsetHeight || 260);
  const left = Math.min(window.innerWidth - panelW - pad, Math.max(pad, Math.round(sbRect.right + 10)));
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
    store.on('composer:changed', () => this.syncActiveMode());
    store.on('settings:changed', () => this.syncActiveMode());
    store.on('state:change', () => this.syncActiveMode());

    this.syncActiveMode();
  }

  isMobileViewport() {
    return typeof window !== 'undefined' && window.innerWidth <= 860;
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

    this.el.navVisualizerBtn?.addEventListener('click', () => {
      this.actions.returnToVisualizer?.();
      this.closeMobile();
    });

    // Auto-close mobile drawer when user selects a direct action button in the sidebar
    this.el.appSidebar?.addEventListener('click', (e) => {
      if (!this.mobileOpen) return;
      const item = e.target.closest('.sidebar-nav-item');
      if (!item) return;
      const id = item.id;
      if (id === 'fileMenuBtn' || id === 'playlistMenuBtn' || id === 'settingsMenuBtn') return;
      this.closeMobile();
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        if (!this.isMobileViewport() && this.mobileOpen) {
          this.closeMobile();
        }
      }, { passive: true });
    }
  }

  syncActiveMode() {
    const s = store.getState();
    const isComposer = Boolean(s.composerActive);
    const isPractice = Boolean(s.practiceActive);
    const isFreePlay = Boolean(s.song?.isFreePlay && !isComposer && !isPractice);
    const isVisualizer = !isComposer && !isPractice && !isFreePlay;

    this.el.navVisualizerBtn?.classList.toggle('active', isVisualizer);
    this.el.freePlayHeaderBtn?.classList.toggle('active', isFreePlay);
    this.el.practiceHeaderBtn?.classList.toggle('active', isPractice);
    this.el.openComposerBtn?.classList.toggle('active', isComposer);
    this.el.phoneStudioBtn?.classList.toggle('active', Boolean(s.phoneStudio));
    this.el.cleanModeBtn?.classList.toggle('active', Boolean(s.cleanMode));
  }
}
