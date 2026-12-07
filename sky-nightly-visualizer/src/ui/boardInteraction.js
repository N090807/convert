/**
 * Live 3x5 Board Interaction:
 * - Pointer press-and-hold + glissando drag
 * - Physical QWERTY 3x5 live play (Q..T / A..G / Z..B) with sustain hold & blur cleanup
 */

import { getKeyboardLayout } from '../config/skyConstants.js';
import { hitTestSkyKey } from '../renderer/skyBoardRenderer.js';
import { store, getEffectiveViewMode } from '../state/store.js';

export class BoardInteractionManager {
  constructor(engine) {
    this.engine = engine;
    this.activePointers = new Map(); // pointerId -> { layerIdx, keyIdx, handle, liveMap, flashMap }
    this.qwertyHolds = new Map(); // keyIdx -> { layerIdx, handle, liveMap, flashMap }

    this.layerMaps = []; // [{ liveHolds, manualFlashes }]
    this.mergedLiveHolds = new Map();
    this.mergedManualFlashes = new Map();
    this.practiceLiveHolds = new Map();
    this.practiceManualFlashes = new Map();

    window.addEventListener('blur', () => this.releaseAll());
    store.on('song:loaded', () => this.resetForSong());
    store.on('qwerty:changed', ({ enabled }) => {
      if (!enabled) this.releaseAllQwerty();
    });
  }

  resetForSong() {
    this.releaseAll();
    const song = store.getState().song;
    const count = song ? song.layers.length : 0;
    this.layerMaps = Array.from({ length: count }, () => ({
      liveHolds: new Map(),
      manualFlashes: new Map()
    }));
    this.mergedLiveHolds.clear();
    this.mergedManualFlashes.clear();
    this.practiceLiveHolds.clear();
    this.practiceManualFlashes.clear();
  }

  getLayerMaps(layerIdx) {
    if (!this.layerMaps[layerIdx]) {
      this.layerMaps[layerIdx] = {
        liveHolds: new Map(),
        manualFlashes: new Map()
      };
    }
    return this.layerMaps[layerIdx];
  }

  /**
   * Bind pointer press-and-hold & glissando drag to any 3x5 board canvas.
   */
  bindCanvas(canvas, getLayerIndex, liveMap, flashMap, opts = {}) {
    const stopPointer = (pointerId) => {
      const active = this.activePointers.get(pointerId);
      if (!active) return;
      if (active.handle) this.engine.releaseLiveNote(active.handle);
      const prevLive = active.liveMap.get(active.keyIdx);
      active.liveMap.delete(active.keyIdx);
      if (prevLive) {
        // Smooth release decay glow instead of snapping dark in 1 frame
        active.flashMap.set(active.keyIdx, {
          startPerf: performance.now() - 160,
          color: prevLive.color,
          rgb: prevLive.rgb,
          icon: prevLive.icon,
          isRelease: true
        });
      }
      this.activePointers.delete(pointerId);
    };

    const startKey = (pointerId, layerIdx, keyIdx) => {
      const song = store.getState().song;
      if (!song) return;
      const layer = song.layers[layerIdx];
      if (!layer) return;
      const targetDurationMs = this.engine.resolveExpectedHoldDurationMs(layerIdx, keyIdx);
      const handle = this.engine.startLiveNote(layerIdx, keyIdx);
      if (handle) {
        liveMap.set(keyIdx, {
          startPerf: performance.now(),
          color: layer.color,
          rgb: layer.rgb,
          icon: layer.icon,
          targetDurationMs
        });
      } else {
        flashMap.set(keyIdx, {
          startPerf: performance.now(),
          color: layer.color,
          rgb: layer.rgb,
          icon: layer.icon
        });
      }
      this.activePointers.set(pointerId, { layerIdx, keyIdx, handle, liveMap, flashMap });
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!store.getState().song) return;
      if (opts.shouldDelegateToCard?.()) return;
      const k = hitTestSkyKey(canvas, e.clientX, e.clientY);
      if (k < 0) return;
      const layerIdx = getLayerIndex();
      if (layerIdx < 0) return;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      stopPointer(e.pointerId);
      startKey(e.pointerId, layerIdx, k);
    });

    canvas.addEventListener('pointermove', (e) => {
      const active = this.activePointers.get(e.pointerId);
      if (!active || !store.getState().song) return;
      const k = hitTestSkyKey(canvas, e.clientX, e.clientY);
      if (k === active.keyIdx) return;
      const prevLayerIdx = active.layerIdx;
      stopPointer(e.pointerId);
      if (k >= 0) {
        startKey(e.pointerId, prevLayerIdx, k);
      }
    });

    canvas.addEventListener('pointerup', (e) => stopPointer(e.pointerId));
    canvas.addEventListener('pointercancel', (e) => stopPointer(e.pointerId));
    canvas.addEventListener('lostpointercapture', (e) => stopPointer(e.pointerId));
  }

  resolveQwertyLayerIndex() {
    const { song, qwertyTargetLayer } = store.getState();
    if (!song || song.layers.length === 0) return -1;
    if (qwertyTargetLayer >= 0 && qwertyTargetLayer < song.layers.length) {
      return qwertyTargetLayer;
    }
    const firstAudible = song.layers.findIndex((_, idx) => this.engine.isLayerAudible(idx));
    return firstAudible >= 0 ? firstAudible : 0;
  }

  /**
   * Handle physical QWERTY keydown when QWERTY play mode is enabled.
   * @returns {boolean} true if key was consumed as a musical note
   */
  handleQwertyKeyDown(e) {
    const state = store.getState();
    if (!state.qwertyEnabled || !state.song) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.shiftKey && e.code === 'Slash') return false;

    const layout = getKeyboardLayout(state.keyboardLayout);
    const keyIdx = layout.codeToKey.get(e.code);
    if (keyIdx === undefined) return false;

    e.preventDefault();
    if (e.repeat || this.qwertyHolds.has(keyIdx)) return true;

    const layerIdx = this.resolveQwertyLayerIndex();
    if (layerIdx < 0) return true;

    const layer = state.song.layers[layerIdx];
    if (!layer) return true;

    const isMerged = getEffectiveViewMode(state) === 'merged';
    const maps = state.practiceActive
      ? { liveHolds: this.practiceLiveHolds, manualFlashes: this.practiceManualFlashes }
      : (isMerged
          ? { liveHolds: this.mergedLiveHolds, manualFlashes: this.mergedManualFlashes }
          : this.getLayerMaps(layerIdx));

    const targetDurationMs = this.engine.resolveExpectedHoldDurationMs(layerIdx, keyIdx);
    const handle = this.engine.startLiveNote(layerIdx, keyIdx);
    const meta = {
      startPerf: performance.now(),
      color: layer.color,
      rgb: layer.rgb,
      icon: layer.icon,
      targetDurationMs
    };

    if (handle) {
      maps.liveHolds.set(keyIdx, meta);
    } else {
      maps.manualFlashes.set(keyIdx, meta);
    }

    this.qwertyHolds.set(keyIdx, {
      layerIdx,
      handle,
      liveMap: maps.liveHolds,
      flashMap: maps.manualFlashes
    });
    return true;
  }

  handleQwertyKeyUp(e) {
    const layout = getKeyboardLayout(store.getState().keyboardLayout);
    const keyIdx = layout.codeToKey.get(e.code);
    if (keyIdx === undefined) return false;
    const held = this.qwertyHolds.get(keyIdx);
    if (!held) return false;
    if (held.handle) this.engine.releaseLiveNote(held.handle);
    const prevLive = held.liveMap.get(keyIdx);
    held.liveMap.delete(keyIdx);
    if (prevLive && held.flashMap) {
      held.flashMap.set(keyIdx, {
        startPerf: performance.now() - 160,
        color: prevLive.color,
        rgb: prevLive.rgb,
        icon: prevLive.icon,
        isRelease: true
      });
    }
    this.qwertyHolds.delete(keyIdx);
    return true;
  }

  releaseAllQwerty() {
    for (const [keyIdx, held] of this.qwertyHolds.entries()) {
      if (held.handle) this.engine.releaseLiveNote(held.handle);
      held.liveMap.delete(keyIdx);
    }
    this.qwertyHolds.clear();
  }

  releaseAllPointers() {
    for (const [, active] of this.activePointers.entries()) {
      if (active.handle) this.engine.releaseLiveNote(active.handle);
      active.liveMap.delete(active.keyIdx);
    }
    this.activePointers.clear();
  }

  hasAnyActiveInput() {
    if (this.activePointers.size > 0 || this.qwertyHolds.size > 0) return true;
    if (this.mergedManualFlashes.size > 0 || this.practiceManualFlashes.size > 0) return true;
    for (let i = 0; i < this.layerMaps.length; i++) {
      const m = this.layerMaps[i];
      if (m && (m.manualFlashes.size > 0 || m.liveHolds.size > 0)) return true;
    }
    return false;
  }

  releaseAll() {
    this.releaseAllPointers();
    this.releaseAllQwerty();
  }
}
