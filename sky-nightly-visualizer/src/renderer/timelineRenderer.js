/**
 * Timeline Note Density Bitmap (with sustain ribbons) & A-B Loop + Playhead renderer.
 */

import { rgba } from '../config/palette.js';
import { yieldToMain } from '../utils/asyncYield.js';
import { canvasManager } from './canvasManager.js';

function drawDensityNote(ctx, x, y, drawH, rw, rgb, isRibbon) {
  const r = Math.min(drawH * 0.5, 2.2);
  if (isRibbon) {
    ctx.fillStyle = rgba(rgb, 0.52);
    if (typeof ctx.roundRect === 'function') {
      ctx.beginPath();
      ctx.roundRect(x, y, rw, drawH, r);
      ctx.fill();
    } else {
      ctx.fillRect(x, y, rw, drawH);
    }
    ctx.fillStyle = rgba('255, 255, 255', 0.42);
    ctx.fillRect(x + 1, y, Math.max(1, rw - 2), Math.max(0.7, drawH * 0.28));
    ctx.fillStyle = rgba(rgb, 0.98);
    ctx.fillRect(x, y, 2.2, drawH);
  } else {
    ctx.fillStyle = rgba(rgb, 0.84);
    ctx.fillRect(x, y, 2.2, drawH);
  }
}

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
    const rw = isRibbon ? Math.max(3, Math.ceil((n.durationMs / song.durationMs) * w)) : 2.2;
    drawDensityNote(ctx, x, y, drawH, rw, layer.rgb, isRibbon);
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
      const rw = isRibbon ? Math.max(3, Math.ceil((n.durationMs / song.durationMs) * w)) : 2.2;
      drawDensityNote(ctx, x, y, drawH, rw, layer.rgb, isRibbon);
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

  // Played fill + subtle top crystal sheen
  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.fillRect(0, 0, px, height);
  if (px > 2) {
    ctx.fillStyle = 'rgba(186, 230, 253, 0.24)';
    ctx.fillRect(0, 0, px, 1.5);
  }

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

  // Multi-pass luminous playhead needle + diamond cap (zero Gaussian shadowBlur)
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fillRect(Math.max(0, px - 5.5), 0, 11, height);
  ctx.fillStyle = 'rgba(125, 211, 252, 0.36)';
  ctx.fillRect(Math.max(0, px - 2.4), 0, 4.8, height);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(Math.max(0, px - 1), 0, 2, height);
  const capR = Math.min(4.2, Math.max(2.6, height * 0.14));
  ctx.beginPath();
  ctx.moveTo(px, 0.5);
  ctx.lineTo(px + capR, capR + 0.5);
  ctx.lineTo(px, capR * 2 + 0.5);
  ctx.lineTo(px - capR, capR + 0.5);
  ctx.closePath();
  ctx.fillStyle = '#e0f2fe';
  ctx.fill();
}
