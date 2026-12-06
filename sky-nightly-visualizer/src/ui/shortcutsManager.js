/**
 * Centralized Keyboard Shortcuts Manager.
 * Safely skips text inputs/selects and avoids conflicts when 3x5 QWERTY live-play is active.
 */

import { store } from '../state/store.js';
import { saveSettings } from '../state/persistence.js';
import { showToast } from './toast.js';

export class ShortcutsManager {
  constructor(deps) {
    this.engine = deps.engine;
    this.header = deps.header;
    this.transport = deps.transport;
    this.interaction = deps.interaction;
    this.phoneStudio = deps.phoneStudio;
    this.youtubeHud = deps.youtubeHud;
    this.countdown = deps.countdown;
    this.midiStudio = deps.midiStudio || null;
    this.practice = deps.practice || null;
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

    // Global Escape priority: close Help -> close MIDI Studio -> cancel countdown -> close menus -> exit Phone Studio -> exit Clean Mode
    if (e.key === 'Escape') {
      if (this.header.isHelpOpen?.()) {
        this.header.closeHelpModal();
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
      if (this.header.hasOpenMenu()) {
        this.header.closeAllMenus();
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

    // Ignore background playback/navigation shortcuts while Help or MIDI Studio modal is open
    if (this.header.isHelpOpen?.() || this.midiStudio?.isOpen()) {
      return;
    }

    // Practice Studio chord step navigation (Shift + Left/Right)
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

    // If QWERTY 3x5 live play is enabled, let Q..B play musical notes first
    if (state.qwertyEnabled && this.interaction.handleQwertyKeyDown(e)) {
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      this.actions.togglePlayPause();
      this.youtubeHud.flashCenterIcon(this.engine.isPlaying ? '▶' : '⏸');
      if (this.youtubeHud.isImmersiveMode()) {
        this.youtubeHud.revealHud(!this.engine.isPlaying);
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (state.song) {
        this.engine.seek(this.engine.getCurrentTimeMs() - 5000);
        this.youtubeHud.flashCenterIcon('«5s');
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      if (state.song) {
        this.engine.seek(this.engine.getCurrentTimeMs() + 5000);
        this.youtubeHud.flashCenterIcon('5s»');
      }
      return;
    }

    // Non-QWERTY-conflicting shortcuts (always active)
    if (e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      const next = !state.qwertyEnabled;
      store.setState({ qwertyEnabled: next }, 'qwerty:changed', { enabled: next });
      store.emit('settings:changed', store.getState());
      saveSettings({ qwertyEnabled: next });
      showToast(next ? 'Đã bật chơi phím QWERTY (Q..B)' : 'Đã tắt chơi phím QWERTY');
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
      this.phoneStudio.toggle();
      return;
    }

    // Shortcuts that overlap with Q..B (disabled while QWERTY mode is active)
    if (state.qwertyEnabled) return;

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
        this.youtubeHud.flashCenterIcon('⟲');
      }
    }
  }

  onKeyUp(e) {
    if (store.getState().qwertyEnabled) {
      this.interaction.handleQwertyKeyUp(e);
    }
  }
}
