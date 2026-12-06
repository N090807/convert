/**
 * Practice Chord-Frame Strip Canvas Renderer:
 * Draws upcoming chord frames (mini Sky key grids + timestamps) inspired by Sheet Editor,
 * and supports pointer hit-testing to jump directly to any chord frame.
 */

import { canvasManager } from './canvasManager.js';
import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';

const layoutCache = new WeakMap();

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function renderPracticeStrip(canvas, {
  frames = [],
  targetIdx = 0,
  rgb = DEFAULT_ACCENT_RGB,
  cols = 5,
  rows = 3,
  keyCount = 15
}) {
  const prep = canvasManager.prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, width, height } = prep;
  ctx.clearRect(0, 0, width, height);

  if (!frames || frames.length === 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = '13px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Đàn này không có nốt nào để luyện', width / 2, height / 2);
    ctx.restore();
    layoutCache.set(canvas, []);
    return;
  }

  const labelH = 16;
  const gap = 10;
  const pad = 4;
  const cellH = Math.max(40, height - labelH - pad * 2);
  const cellW = Math.min(cellH * 1.75, 260);
  const visible = Math.max(1, Math.floor((width - pad * 2 + gap) / (cellW + gap)));
  const start = Math.max(0, Math.min(targetIdx - 1, Math.max(0, frames.length - visible)));
  const count = Math.min(visible, frames.length - start);

  const totalW = count * cellW + (count - 1) * gap;
  const startX = Math.max(pad, (width - totalW) / 2);
  const y = pad;

  const rects = [];
  const safeCols = Math.max(2, cols);
  const safeRows = Math.max(2, rows);

  for (let i = 0; i < count; i++) {
    const fi = start + i;
    const frame = frames[fi];
    const x = startX + i * (cellW + gap);
    const isTarget = fi === targetIdx;
    const isPast = fi < targetIdx;

    // Frame card background & border
    ctx.save();
    roundRectPath(ctx, x, y, cellW, cellH, 10);
    if (isTarget) {
      ctx.fillStyle = rgba(rgb, 0.24);
      ctx.fill();
      ctx.strokeStyle = rgba(rgb, 0.9);
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (isPast) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.32)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    // Inner dot/key matrix
    const insetX = cellW * 0.14;
    const insetY = cellH * 0.18;
    const innerW = Math.max(10, cellW - insetX * 2);
    const innerH = Math.max(10, cellH - insetY * 2);
    const stepX = innerW / (safeCols - 1);
    const stepY = innerH / (safeRows - 1);
    const sqSize = Math.max(6, Math.min(stepX, stepY) * 0.5);

    for (let k = 0; k < keyCount; k++) {
      const col = k % cols;
      const row = Math.floor(k / cols);
      const gx = x + insetX + col * stepX;
      const gy = y + insetY + row * stepY;
      const isHit = frame.keys.includes(k);

      ctx.save();
      if (isHit) {
        roundRectPath(ctx, gx - sqSize / 2, gy - sqSize / 2, sqSize, sqSize, Math.max(2, sqSize * 0.24));
        ctx.fillStyle = rgba(rgb, isPast ? 0.35 : 0.95);
        if (isTarget) {
          ctx.shadowColor = rgba(rgb, 0.8);
          ctx.shadowBlur = 8;
        }
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(gx, gy, 1.6, 0, Math.PI * 2);
        ctx.fillStyle = isPast ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.55)';
        ctx.fill();
      }
      ctx.restore();
    }

    // Sustain indicator (crisp vector wave + duration badge on top-right)
    if (frame.isHeld) {
      ctx.save();
      const col = isPast ? 'rgba(148, 163, 184, 0.45)' : rgba(rgb, 0.95);
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      const hasDur = frame.maxDurationMs >= 150;
      const durText = hasDur ? `${(frame.maxDurationMs / 1000).toFixed(1)}s` : '';
      let waveRight = x + cellW - 6;
      if (hasDur) {
        ctx.font = '600 10px "JetBrains Mono", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(durText, x + cellW - 6, y + 4);
        waveRight -= ctx.measureText(durText).width + 4;
      }
      const wx = waveRight - 11;
      const wy = y + 8.5;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.quadraticCurveTo(wx + 2.75, wy - 3, wx + 5.5, wy);
      ctx.quadraticCurveTo(wx + 8.25, wy + 3, wx + 11, wy);
      ctx.stroke();
      ctx.restore();
    }

    // Timestamp label under card
    ctx.save();
    ctx.fillStyle = isTarget ? '#f8fafc' : (isPast ? 'rgba(148, 163, 184, 0.48)' : 'rgba(148, 163, 184, 0.85)');
    ctx.font = `${isTarget ? '600 ' : ''}11px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${(frame.time / 1000).toFixed(2)}s`, x + cellW / 2, y + cellH + 3);
    ctx.restore();

    rects.push({ fi, x, y, w: cellW, h: cellH + labelH });
  }

  layoutCache.set(canvas, rects);
}

/**
 * Hit-test pointer position against rendered chord frame rects.
 * @returns {number} frame index or -1
 */
export function hitTestPracticeStrip(canvas, clientX, clientY) {
  const rects = layoutCache.get(canvas);
  if (!rects || rects.length === 0) return -1;
  const bounds = canvas.getBoundingClientRect();
  const x = clientX - bounds.left;
  const y = clientY - bounds.top;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      return r.fi;
    }
  }
  return -1;
}
