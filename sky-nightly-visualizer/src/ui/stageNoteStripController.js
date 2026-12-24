/**
 * Stage chord cards follow the current onset across two rows when viewing a single instrument:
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
import { WaterfallFxPool } from '../renderer/waterfallFx.js';
import { buildChordFrames, findFrameIndexAtOrAfter } from '../practice/practiceSession.js';

const songFrameCache = new WeakMap();

export function currentStageFrame(frames, nowMs) {
  const next = findFrameIndexAtOrAfter(frames, nowMs);
  return frames[next]?.time === nowMs ? next : Math.max(0, next - 1);
}

function getCachedChordFrames(song, layerIdx) {
  if (!song || layerIdx < 0 || !song.layers?.[layerIdx]) return [];
  let perLayer = songFrameCache.get(song);
  if (!perLayer) {
    perLayer = new Map();
    songFrameCache.set(song, perLayer);
  }
  if (!perLayer.has(layerIdx)) {
    // A fast eighth-beat column can be much shorter than the practice grading window.
    const tolerance = Math.min(22, Math.floor(3750 / (song.bpm || 120)));
    const frames = buildChordFrames(song, layerIdx, tolerance);
    // Explicit short holds on fast sheets still need a tail below the key matrix.
    let index = 0;
    for (const note of song.notes ?? []) {
      if (note.layer !== layerIdx || !note.isHeld) continue;
      while (index + 1 < frames.length && frames[index + 1].time <= note.time) index++;
      if (frames[index]) frames[index].isHeld = true;
    }
    perLayer.set(layerIdx, frames);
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
    this.manualScrollPx = null;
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
    return Boolean(this.drag || Math.abs(this.velocityPx) > 0.25 || this.fxPool.activeCount > 0);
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
      this.drag = null;
      this.wrapEl.classList.remove('panning');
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
      if (!this.isActive() || e.button !== 0 || e.isPrimary === false) return;
      const bounds = getPracticeStripScrollBounds(canvas, this.frames.length, true);
      const target = currentStageFrame(this.frames, this.engine.getCurrentTimeMs());
      const curScroll = this.manualScrollPx ?? bounds.autoScrollForIndex(target);

      this.velocityPx = 0;
      this.drag = {
        pointerId: e.pointerId,
        startFrame: hitTestPracticeStrip(canvas, e.clientX, e.clientY),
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
      const startFrame = this.drag.startFrame;
      const wasTap = e.type === 'pointerup' && !this.drag.moved &&
        Math.hypot(e.clientX - this.drag.startX, e.clientY - this.drag.startY) <= 6;
      this.drag = null;
      this.wrapEl?.classList.remove('panning');
      if (wasTap) {
        const fi = hitTestPracticeStrip(canvas, e.clientX, e.clientY);
        if (fi === startFrame && fi >= 0 && fi < this.frames.length) {
          this.manualScrollPx = null;
          this.velocityPx = 0;
          this.engine.seek(Math.max(0, this.frames[fi].time));
        }
      }
    };

    canvas.addEventListener('pointerup', endPan);
    canvas.addEventListener('pointercancel', endPan);
    canvas.addEventListener('lostpointercapture', endPan);

    canvas.addEventListener('wheel', (e) => {
      if (!this.isActive()) return;
      e.preventDefault();
      const bounds = getPracticeStripScrollBounds(canvas, this.frames.length, true);
      if (bounds.maxScrollPx <= 0) return;
      const target = currentStageFrame(this.frames, this.engine.getCurrentTimeMs());
      const base = this.manualScrollPx ?? bounds.autoScrollForIndex(target);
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

    const targetIdx = currentStageFrame(this.frames, nowMs);
    const liteMode = canvasManager.mobileLite || Boolean(state.liteMode);
    const ultraFx = !liteMode && Boolean(state.experimentalMode && state.expHdrBloom);
    const bounds = getPracticeStripScrollBounds(this.canvas, this.frames.length, true);
    if (this.lastTargetIdx >= 0 && targetIdx !== this.lastTargetIdx && !this.drag) {
      this.manualScrollPx = null;
      this.velocityPx = 0;
      if (!liteMode && this.engine.isPlaying && state.particlesEnabled !== false) {
        const pos = bounds.cardPosition(targetIdx, bounds.autoScrollForIndex(targetIdx));
        this.fxPool.spawnStrike(pos.x + bounds.cellW / 2, pos.y + 2, layer.rgb, ultraFx ? 6 : 2, 12);
      }
    }
    this.lastTargetIdx = targetIdx;

    if (this.manualScrollPx !== null) {
      this.manualScrollPx = Math.min(bounds.maxScrollPx, this.manualScrollPx);
      if (!this.drag && Math.abs(this.velocityPx) > 0.25) {
        const dtScale = Math.min(2.5, Math.max(0.4, dtMs / 16.67));
        this.manualScrollPx = Math.max(
          0,
          Math.min(bounds.maxScrollPx, this.manualScrollPx + this.velocityPx * dtScale)
        );
        this.velocityPx *= Math.pow(0.91, dtScale);
        if (Math.abs(this.velocityPx) <= 0.25) this.velocityPx = 0;
      }
    }

    renderPracticeStrip(this.canvas, {
      frames: this.frames,
      targetIdx,
      stage: bounds,
      bpm: state.song.bpm,
      liteMode,
      rgb: layer.rgb,
      cols: layout.cols,
      rows: layout.rows,
      keyCount: layout.keyCount,
      scrollPx: this.manualScrollPx,
      hideHints: false,
      isPlaying: Boolean(this.engine.isPlaying),
      loopA: state.loopA,
      loopB: state.loopB,
      loopEnabled: state.loopEnabled,
      fxPool: liteMode ? null : this.fxPool,
      ultraFx,
      perfNow
    });
  }
}
