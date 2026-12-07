/**
 * Centralized Keyboard Shortcuts Manager.
 * Safely skips text inputs/selects and avoids conflicts when 3x5 QWERTY live-play is active.
 */

import { getKeyboardLayout } from '../config/skyConstants.js';
import { store } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { showToast } from './toast.js';
import { closeLayerInfoPopover, isLayerInfoOpen } from './layerInfoPopover.js';

export class ShortcutsManager {
  constructor(deps) {
    this.engine = deps.engine;
    this.header = deps.header;
    this.transport = deps.transport;
    this.interaction = deps.interaction;
    this.phoneStudio = deps.phoneStudio;
    this.youtubeHud = deps.youtubeHud;
    this.mobileOrientation = deps.mobileOrientation || null;
    this.countdown = deps.countdown;
    this.midiStudio = deps.midiStudio || null;
    this.styleChoiceModal = deps.styleChoiceModal || null;
    this.practice = deps.practice || null;
    this.composer = deps.composer || null;
    this.appearance = deps.appearance || null;
    this.sidebar = deps.sidebar || null;
    this.actions = deps.actions;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  isEditableTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT' && target.type !== 'range') return true;
    if (target.isContentEditable) return true;
    return false;
  }

  onKeyDown(e) {
    if (this.isEditableTarget(e.target)) return;
    if (
      e.target &&
      e.target.tagName === 'INPUT' &&
      e.target.type === 'range' &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
      return;
    }

    const state = store.getState();

    // Global Ctrl+B / Cmd+B toggles navigation sidebar collapse
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      this.sidebar?.toggleCollapse();
      return;
    }

    // Global Escape priority: Layer Info -> Help -> MIDI Studio -> countdown -> Appearance -> Mobile Sidebar -> menus -> Composer -> Practice -> Focus -> Phone -> Clean
    if (e.key === 'Escape') {
      if (this.mobileOrientation?.isRotatePromptOpen?.()) {
        this.mobileOrientation.dismissRotatePrompt();
        this.mobileOrientation.syncSuggestBar();
        return;
      }
      if (isLayerInfoOpen()) {
        closeLayerInfoPopover();
        return;
      }
      if (this.header.isHelpOpen?.()) {
        this.header.closeHelpModal();
        return;
      }
      if (this.styleChoiceModal?.isOpen()) {
        this.styleChoiceModal.cancel();
        return;
      }
      if (this.midiStudio?.isOpen()) {
        this.midiStudio.close();
        return;
      }
      if (state.isCountingDown) {
        this.countdown.cancel();
        return;
      }
      if (this.appearance?.isOpen()) {
        this.appearance.close();
        return;
      }
      if (this.sidebar?.isMobileOpen()) {
        this.sidebar.closeMobile();
        return;
      }
      if (this.header.hasOpenMenu()) {
        this.header.closeAllMenus();
        return;
      }
      if (this.transport?.hasOpenSpeedPopover?.()) {
        this.transport.closeSpeedPopover();
        return;
      }
      if (this.composer?.active) {
        this.composer.handleKeyDown(e);
        return;
      }
      if (this.practice?.active) {
        this.practice.close();
        return;
      }
      if (state.focusLayer >= 0) {
        this.actions.setFocusLayer?.(-1);
        return;
      }
      if (state.phoneStudio && !state.isFullscreen) {
        this.phoneStudio.setActive(false);
        return;
      }
      if (state.cleanMode) {
        this.youtubeHud.setCleanMode(false);
        return;
      }
      return;
    }

    // Quick Help Modal shortcut (? or F1)
    if (e.key === '?' || e.key === 'F1') {
      e.preventDefault();
      this.header.toggleHelpModal?.();
      return;
    }

    // Ignore background playback/navigation shortcuts while Help, Style Choice, or MIDI Studio modal is open
    if (this.header.isHelpOpen?.() || this.styleChoiceModal?.isOpen() || this.midiStudio?.isOpen()) {
      return;
    }

    // Sheet Studio owns keyboard shortcuts & 15-key step input while active
    if (this.composer?.active) {
      this.composer.handleKeyDown(e);
      return;
    }

    // Practice Studio shortcuts: Shift+Left/Right steps chords, Alt+Left/Right switches layer
    if (this.practice?.active && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      this.practice.cycleLayer(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (this.practice?.active && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      this.practice.step(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }

    // Number keys 1..9 focus/switch layer; 0 exits focus
    if (!e.ctrlKey && !e.metaKey && !e.altKey && state.song && /^Digit[0-9]$/.test(e.code)) {
      const digit = Number(e.code.slice(5));
      if (digit === 0) {
        if (state.focusLayer >= 0 && !this.practice?.active) {
          e.preventDefault();
          this.actions.setFocusLayer?.(-1);
        }
        return;
      }
      const layerIdx = digit - 1;
      if (layerIdx < state.song.layers.length) {
        e.preventDefault();
        if (this.practice?.active) {
          this.practice.setLayer(layerIdx);
        } else {
          this.actions.setFocusLayer?.(layerIdx);
        }
      }
      return;
    }

    // Conflict-free toggle for computer-keyboard live play (F2 or Backquote `)
    if (e.key === 'F2' || e.code === 'Backquote') {
      e.preventDefault();
      const next = !state.qwertyEnabled;
      const hint = getKeyboardLayout(state.keyboardLayout).shortHint;
      store.setState({ qwertyEnabled: next }, 'qwerty:changed', { enabled: next });
      store.emit('settings:changed', store.getState());
      saveSettings({ qwertyEnabled: next });
      showToast(next ? `Đã bật chơi phím máy tính (${hint})` : 'Đã tắt chơi phím máy tính');
      return;
    }

    // If computer-keyboard 3x5 live play is enabled, let the 15 musical keys play first
    if (state.qwertyEnabled && this.interaction.handleQwertyKeyDown(e)) {
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (this.practice?.active && this.practice.mode === 'rhythm') {
        this.practice.toggleRhythmPause();
        return;
      }
      this.actions.togglePlayPause();
      this.youtubeHud.flashCenterIcon(this.engine.isPlaying ? 'play' : 'pause');
      if (this.youtubeHud.isImmersiveMode()) {
        this.youtubeHud.revealHud(!this.engine.isPlaying);
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (state.song) {
        this.engine.seek(this.engine.getCurrentTimeMs() - 5000);
        this.youtubeHud.flashCenterIcon('-5s');
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      if (state.song) {
        this.engine.seek(this.engine.getCurrentTimeMs() + 5000);
        this.youtubeHud.flashCenterIcon('+5s');
      }
      return;
    }

    // Legacy 'K' toggles keyboard play when keyboard play is currently OFF
    if (!state.qwertyEnabled && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      const hint = getKeyboardLayout(state.keyboardLayout).shortHint;
      store.setState({ qwertyEnabled: true }, 'qwerty:changed', { enabled: true });
      store.emit('settings:changed', store.getState());
      saveSettings({ qwertyEnabled: true });
      showToast(`Đã bật chơi phím máy tính (${hint}) · Bấm F2 hoặc \` để tắt`);
      return;
    }

    if (e.key === '[') {
      this.transport.setLoopA();
      return;
    }
    if (e.key === ']') {
      this.transport.setLoopB();
      return;
    }

    // Skip single-letter shortcuts only if they collide with the active keyboard layout
    const activeLayout = getKeyboardLayout(state.keyboardLayout);
    if (state.qwertyEnabled && activeLayout.codeToKey.has(e.code)) return;

    if (e.key === 'l' || e.key === 'L') {
      this.transport.toggleAbLoop();
      return;
    }
    if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      this.actions.setGlobalSustain(!state.globalSustainEnabled);
      return;
    }
    if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      if (this.actions.togglePhoneStudio) {
        this.actions.togglePhoneStudio();
      } else {
        this.phoneStudio.toggle();
      }
      return;
    }

    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      this.youtubeHud.toggleFullscreen();
    } else if (e.key === 'c' || e.key === 'C') {
      e.preventDefault();
      this.youtubeHud.setCleanMode(!state.cleanMode);
    } else if (e.key === 'v' || e.key === 'V') {
      this.actions.toggleViewMode();
    } else if (e.key === 'a' || e.key === 'A') {
      this.actions.setShowApproach(!state.showApproach);
    } else if (e.key === 'r' || e.key === 'R') {
      if (state.song) {
        this.engine.seek(0);
        this.youtubeHud.flashCenterIcon('restart');
      }
    }
  }

  onKeyUp(e) {
    if (store.getState().qwertyEnabled) {
      this.interaction.handleQwertyKeyUp(e);
    }
  }
}
