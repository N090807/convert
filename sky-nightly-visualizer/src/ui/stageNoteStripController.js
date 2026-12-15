/**
 * Stage Note Highway Strip Controller (Right-to-Left Chord Flow):
 * Displays the live right-to-left scrolling Sky chord-frame strip in the main Visualizer
 * whenever viewing a single instrument:
 *   1. Single-layer / Solo 15-key song (`song.layers.length === 1 && !song.isFreePlay`)
 *   2. Enlarged single-instrument Focus mode (`focusLayer >= 0`)
 *   3. Audio Solo on a single layer (`layers.filter(l => l.solo).length === 1`)
 *
 * Supports touch/mouse pan-scrolling with momentum, trackpad wheel, and tap-to-seek.
 */

import { store } from '../state/store.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { resolveBoardGridLayout } from '../renderer/skyBoardRenderer.js';
import {
  getPracticeStripScrollBounds,
  hitTestPracticeStrip,
  renderPracticeStrip
} from '../renderer/practiceStripRenderer.js';
import { WaterfallFxPool, dampScroll } from '../renderer/waterfallFx.js';
import { buildChordFrames, findFrameIndexAtOrAfter } from '../practice/practiceSession.js';

const songFrameCache = new WeakMap();

function getCachedChordFrames(song, layerIdx) {
  if (!song || layerIdx < 0 || !song.layers?.[layerIdx]) return [];
  let perLayer = songFrameCache.get(song);
  if (!perLayer) {
    perLayer = new Map();
    songFrameCache.set(song, perLayer);
  }
  if (!perLayer.has(layerIdx)) {
    perLayer.set(layerIdx, buildChordFrames(song, layerIdx));
  }
  return perLayer.get(layerIdx);
}

export function resolveStageStripLayerIndex(state) {
  if (!state || !state.song || state.song.isFreePlay) return -1;
  if (
    state.homeViewActive ||
    state.practiceActive ||
    state.composerActive ||
    state.phoneStudio ||
    state.cleanMode
  ) {
    return -1;
  }
  const layers = state.song.layers || [];
  if (layers.length === 0) return -1;
  if (state.focusLayer >= 0 && state.focusLayer < layers.length) {
    return state.focusLayer;
  }
  if (layers.length === 1) {
    return 0;
  }
  let soloIdx = -1;
  let soloCount = 0;
  for (let i = 0; i < layers.length; i++) {
    if (layers[i].solo) {
      soloIdx = i;
      soloCount++;
      if (soloCount > 1) break;
    }
  }
  return soloCount === 1 ? soloIdx : -1;
}

export class StageNoteStripController {
  constructor(el, engine) {
    this.el = el;
    this.engine = engine;
    this.wrapEl = el.stageNoteStripWrap || null;
    this.canvas = el.stageNoteStripCanvas || null;

    this.visible = false;
    this.activeLayerIdx = -1;
    this.frames = [];
    this.lastSong = null;
    this.lastTargetIdx = -1;
    this._lastTargetScroll = null;
    this.manualScrollPx = null;
    this.visualScrollPx = null;
    this.velocityPx = 0;
    this.drag = null;
    this.fxPool = new WaterfallFxPool();

    this.bindGestures();

    const sync = () => this.syncVisibility();
    store.on('song:loaded', sync);
    store.on('focus:changed', sync);
    store.on('layer:updated', sync);
    store.on('layers:reset', sync);
    store.on('view:home', sync);
    store.on('view:changed', sync);
    store.on('composer:changed', sync);
    store.on('settings:changed', sync);

    this.syncVisibility();
  }

  isActive() {
    return this.visible && this.frames.length > 0;
  }

  isAnimating() {
    if (!this.visible || this.frames.length === 0) return false;
    if (this.drag || Math.abs(this.velocityPx) > 0.25 || this.fxPool.activeCount > 0) return true;
    if (this.manualScrollPx === null && this.visualScrollPx !== null && this._lastTargetScroll !== null) {
      return Math.abs(this.visualScrollPx - this._lastTargetScroll) > 0.5;
    }
    return false;
  }

  syncVisibility() {
    if (!this.wrapEl || !this.canvas) return;
    const s = store.getState();
    const nextLayerIdx = resolveStageStripLayerIndex(s);
    const nextFrames = nextLayerIdx >= 0 ? getCachedChordFrames(s.song, nextLayerIdx) : [];
    const shouldShow = nextLayerIdx >= 0 && nextFrames.length > 0;

    const layerChanged = nextLayerIdx !== this.activeLayerIdx || s.song !== this.lastSong;
    this.activeLayerIdx = nextLayerIdx;
    this.lastSong = s.song;
    this.frames = nextFrames;

    if (layerChanged) {
      this.manualScrollPx = null;
      this.visualScrollPx = null;
      this._lastTargetScroll = null;
      this.velocityPx = 0;
      this.lastTargetIdx = -1;
      this.fxPool.reset();
    }

    if (shouldShow !== this.visible) {
      this.visible = shouldShow;
      this.wrapEl.classList.toggle('hidden', !shouldShow);
      if (shouldShow) {
        canvasManager.register(this.canvas, { maxDpr: 1.75 });
      } else {
        canvasManager.unregister(this.canvas);
      }
    }
  }

  bindGestures() {
    const canvas = this.canvas;
    if (!canvas) return;

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.isActive()) return;
      const bounds = getPracticeStripScrollBounds(canvas, this.frames.length);
      const targetIdx = findFrameIndexAtOrAfter(this.frames, this.engine.getCurrentTimeMs() - 25);
      const safeTarget = Math.min(Math.max(0, targetIdx), Math.max(0, this.frames.length - 1));
      const curScroll = this.manualScrollPx !== null
        ? this.manualScrollPx
        : bounds.autoScrollForIndex(safeTarget);

      this.velocityPx = 0;
      this.drag = {
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastT: performance.now(),
        startScrollPx: curScroll,
        maxScrollPx: bounds.maxScrollPx,
        axisLocked: null,
        moved: false
      };
      if (e.pointerType !== 'touch') {
        canvas.setPointerCapture?.(e.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      const dx = e.clientX - this.drag.startX;
      const dy = e.clientY - this.drag.startY;
      if (!this.drag.axisLocked) {
        if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
          // Vertical scroll gesture confirmed: yield immediately to native vertical scroll
          this.drag = null;
          this.wrapEl?.classList.remove('panning');
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          this.drag.axisLocked = 'x';
          this.drag.moved = true;
          this.wrapEl?.classList.add('panning');
          try { canvas.setPointerCapture?.(e.pointerId); } catch (_) {}
        }
      }
      if (!this.drag.moved) return;

      const now = performance.now();
      const dt = Math.max(8, now - this.drag.lastT);
      const stepDx = e.clientX - this.drag.lastX;
      this.velocityPx = (-stepDx / dt) * 16.67;
      this.drag.lastX = e.clientX;
      this.drag.lastT = now;

      this.manualScrollPx = Math.max(0, Math.min(this.drag.maxScrollPx, this.drag.startScrollPx - dx));
    });

    const endPan = (e) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      const wasTap = !this.drag.moved;
      this.drag = null;
      this.wrapEl?.classList.remove('panning');
      if (wasTap) {
        const fi = hitTestPracticeStrip(canvas, e.clientX, e.clientY);
        if (fi >= 0 && fi < this.frames.length) {
          this.manualScrollPx = null;
          this.velocityPx = 0;
          this.engine.seek(Math.max(0, this.frames[fi].time));
        }
      }
    };

    canvas.addEventListener('pointerup', endPan);
    canvas.addEventListener('pointercancel', endPan);

    canvas.addEventListener('wheel', (e) => {
      if (!this.isActive()) return;
      e.preventDefault();
      const bounds = getPracticeStripScrollBounds(canvas, this.frames.length);
      if (bounds.maxScrollPx <= 0) return;
      const rawIdx = findFrameIndexAtOrAfter(this.frames, this.engine.getCurrentTimeMs() - 25);
      const safeTarget = Math.min(Math.max(0, rawIdx), Math.max(0, this.frames.length - 1));
      const base = this.manualScrollPx !== null
        ? this.manualScrollPx
        : bounds.autoScrollForIndex(safeTarget);
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.velocityPx = 0;
      this.manualScrollPx = Math.max(0, Math.min(bounds.maxScrollPx, base + delta * 0.95));
    }, { passive: false });
  }

  render(perfNow, nowMs, state) {
    this.syncVisibility();
    if (!this.visible || !this.canvas || this.frames.length === 0) return;

    const layer = state.song?.layers?.[this.activeLayerIdx];
    if (!layer) return;

    const dtMs = this.fxPool.step(perfNow);

    const layout = resolveBoardGridLayout(
      layer.boardShape,
      state.adaptBoardShape,
      layer.maxKeyUsed,
      false
    );

    const rawTargetIdx = findFrameIndexAtOrAfter(this.frames, nowMs - 25);
    const targetIdx = Math.min(rawTargetIdx, this.frames.length);

    let floatIdx = targetIdx;
    if (rawTargetIdx <= 0) {
      floatIdx = 0;
    } else if (rawTargetIdx >= this.frames.length) {
      floatIdx = this.frames.length - 1;
    } else {
      const prevT = this.frames[rawTargetIdx - 1].time;
      const nextT = this.frames[rawTargetIdx].time;
      const span = Math.max(40, nextT - prevT);
      floatIdx = (rawTargetIdx - 1) + Math.max(0, Math.min(1, (nowMs - prevT) / span));
    }

    const ultraFx = Boolean(state.experimentalMode && state.expHdrBloom);
    const bounds = getPracticeStripScrollBounds(this.canvas, this.frames.length);
    if (this.lastTargetIdx >= 0 && targetIdx !== this.lastTargetIdx && !this.drag) {
      this.manualScrollPx = null;
      this.velocityPx = 0;
      if (this.engine.isPlaying && state.particlesEnabled !== false) {
        this.fxPool.spawnStrike(bounds.anchorX, bounds.height * 0.44, layer.rgb, ultraFx ? 10 : 3, ultraFx ? 22 : 16);
      }
    }
    this.lastTargetIdx = targetIdx;

    let renderScrollPx = this.manualScrollPx;
    if (this.manualScrollPx !== null) {
      if (!this.drag && Math.abs(this.velocityPx) > 0.25) {
        const dtScale = Math.min(2.5, Math.max(0.4, dtMs / 16.67));
        this.manualScrollPx = Math.max(
          0,
          Math.min(bounds.maxScrollPx, this.manualScrollPx + this.velocityPx * dtScale)
        );
        this.velocityPx *= Math.pow(0.91, dtScale);
        if (Math.abs(this.velocityPx) <= 0.25) this.velocityPx = 0;
      }
      this._lastTargetScroll = null;
      this.visualScrollPx = this.manualScrollPx;
      renderScrollPx = this.manualScrollPx;
    } else {
      const targetScroll = bounds.autoScrollForIndex(floatIdx);
      this._lastTargetScroll = targetScroll;
      if (this.visualScrollPx === null || this.engine.isPlaying) {
        this.visualScrollPx = targetScroll;
      } else {
        this.visualScrollPx = dampScroll(this.visualScrollPx, targetScroll, dtMs, 0.02);
      }
      renderScrollPx = this.visualScrollPx;
    }

    renderPracticeStrip(this.canvas, {
      frames: this.frames,
      targetIdx: Math.min(targetIdx, this.frames.length - 1),
      floatIdx,
      rgb: layer.rgb,
      cols: layout.cols,
      rows: layout.rows,
      keyCount: layout.keyCount,
      scrollPx: renderScrollPx,
      hideHints: false,
      isPlaying: Boolean(this.engine.isPlaying),
      loopA: state.loopA,
      loopB: state.loopB,
      loopEnabled: state.loopEnabled,
      fxPool: this.fxPool,
      ultraFx,
      perfNow
    });
  }
}
