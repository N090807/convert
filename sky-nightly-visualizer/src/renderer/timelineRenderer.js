/**
 * Timeline Note Density Bitmap (with sustain ribbons) & A-B Loop + Playhead renderer.
 */

import { rgba } from '../config/palette.js';
import { yieldToMain } from '../utils/asyncYield.js';
import { canvasManager } from './canvasManager.js';

export function buildTimelineDensityBitmap(song, globalSustainEnabled) {
  const w = 1200;
  const h = 60;
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  if (!song || song.notes.length === 0 || song.durationMs <= 0) {
    return off;
  }

  const layerCount = Math.max(1, song.layers.length);
  const bandH = Math.max(2.5, (h - 8) / layerCount);
  const drawH = Math.max(1.8, bandH - 1.2);

  for (let i = 0; i < song.notes.length; i++) {
    const n = song.notes[i];
    const layer = song.layers[n.layer];
    if (!layer) continue;
    const x = Math.floor((n.time / song.durationMs) * w);
    const y = 4 + n.layer * bandH;
    const isRibbon = globalSustainEnabled && layer.sustainEnabled && n.isHeld && n.durationMs >= 150;

    if (isRibbon) {
      const rw = Math.max(3, Math.ceil((n.durationMs / song.durationMs) * w));
      ctx.fillStyle = rgba(layer.rgb, 0.45);
      ctx.fillRect(x, y, rw, drawH);
      ctx.fillStyle = rgba(layer.rgb, 0.95);
      ctx.fillRect(x, y, 2, drawH);
    } else {
      ctx.fillStyle = rgba(layer.rgb, 0.78);
      ctx.fillRect(x, y, 2, drawH);
    }
  }
  return off;
}

/**
 * Chunked async timeline density bitmap builder so huge multi-layer songs (>1,200 notes)
 * never cause a main-thread frame hitch on load.
 */
export async function buildTimelineDensityBitmapAsync(song, globalSustainEnabled, isCancelled = null) {
  if (!song || !Array.isArray(song.notes) || song.notes.length <= 1200 || song.durationMs <= 0) {
    return buildTimelineDensityBitmap(song, globalSustainEnabled);
  }

  const w = 1200;
  const h = 60;
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const layerCount = Math.max(1, song.layers.length);
  const bandH = Math.max(2.5, (h - 8) / layerCount);
  const drawH = Math.max(1.8, bandH - 1.2);
  const notes = song.notes;
  const chunkSize = 1500;

  for (let start = 0; start < notes.length; start += chunkSize) {
    if (isCancelled && isCancelled()) return null;
    const end = Math.min(notes.length, start + chunkSize);
    for (let i = start; i < end; i++) {
      const n = notes[i];
      const layer = song.layers[n.layer];
      if (!layer) continue;
      const x = Math.floor((n.time / song.durationMs) * w);
      const y = 4 + n.layer * bandH;
      const isRibbon = globalSustainEnabled && layer.sustainEnabled && n.isHeld && n.durationMs >= 150;

      if (isRibbon) {
        const rw = Math.max(3, Math.ceil((n.durationMs / song.durationMs) * w));
        ctx.fillStyle = rgba(layer.rgb, 0.45);
        ctx.fillRect(x, y, rw, drawH);
        ctx.fillStyle = rgba(layer.rgb, 0.95);
        ctx.fillRect(x, y, 2, drawH);
      } else {
        ctx.fillStyle = rgba(layer.rgb, 0.78);
        ctx.fillRect(x, y, 2, drawH);
      }
    }
    if (end < notes.length) {
      await yieldToMain();
    }
  }
  if (isCancelled && isCancelled()) return null;
  return off;
}

export function renderTimeline(canvas, nowMs, song, bitmap, loopState) {
  const prep = canvasManager.prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, width, height, resized } = prep;

  const duration = song ? song.durationMs : 1;
  const progress = Math.max(0, Math.min(1, nowMs / duration));
  const px = progress * width;
  const qPx = Math.round(px * 2);
  const loopA = loopState ? loopState.loopA : null;
  const loopB = loopState ? loopState.loopB : null;
  const loopEnabled = Boolean(loopState && loopState.loopEnabled);

  if (
    !resized &&
    canvas._lastQPx === qPx &&
    canvas._lastBitmap === bitmap &&
    canvas._lastLoopA === loopA &&
    canvas._lastLoopB === loopB &&
    canvas._lastLoopEn === loopEnabled
  ) {
    return;
  }
  canvas._lastQPx = qPx;
  canvas._lastBitmap = bitmap;
  canvas._lastLoopA = loopA;
  canvas._lastLoopB = loopB;
  canvas._lastLoopEn = loopEnabled;

  ctx.clearRect(0, 0, width, height);

  // Played fill
  ctx.fillStyle = 'rgba(56, 189, 248, 0.13)';
  ctx.fillRect(0, 0, px, height);

  // A-B Loop region & markers
  if (song && loopState) {
    const ax = loopA !== null ? Math.max(0, Math.min(width, (loopA / duration) * width)) : null;
    const bx = loopB !== null ? Math.max(0, Math.min(width, (loopB / duration) * width)) : null;

    if (ax !== null && bx !== null && bx > ax) {
      ctx.fillStyle = loopEnabled ? 'rgba(253, 224, 71, 0.16)' : 'rgba(253, 224, 71, 0.07)';
      ctx.fillRect(ax, 0, bx - ax, height);
    }

    if (ax !== null) {
      ctx.fillStyle = loopEnabled ? '#fde047' : 'rgba(253, 224, 71, 0.65)';
      ctx.fillRect(ax, 0, 2, height);
    }
    if (bx !== null) {
      ctx.fillStyle = loopEnabled ? '#fb923c' : 'rgba(251, 146, 60, 0.65)';
      ctx.fillRect(Math.max(0, bx - 2), 0, 2, height);
    }
  }

  if (bitmap) {
    ctx.drawImage(bitmap, 0, 0, width, height);
  }

  // Playhead (zero-blur dual-rect glow: eliminates expensive Gaussian shadowBlur every frame)
  ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
  ctx.fillRect(Math.max(0, px - 2.6), 0, 5.4, height);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(Math.max(0, px - 1), 0, 2.2, height);
}
