/**
 * Practice Chord-Frame Strip Canvas Renderer:
 * - Continuous horizontal pixel panning (touch & mouse drag + flick momentum)
 * - Auto-follow alignment to targetIdx when playing/stepping
 * - 60fps visibility culling (zero getBoundingClientRect() during render)
 * - Translucent airy cards so Sky background shines through
 * - Optional blind-memory `hideHints` mode hiding upcoming key prompts
 */

import { canvasManager } from './canvasManager.js';
import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';

const layoutCache = new WeakMap();

const LABEL_H = 16;
const GAP = 10;
const PAD = 6;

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

export function computeStripMetrics(width, height, frameCount) {
  const safeW = Math.max(100, Number(width) || 600);
  const safeH = Math.max(56, Number(height) || 110);
  const cellH = Math.max(38, safeH - LABEL_H - PAD * 2);
  const cellW = Math.max(88, Math.min(cellH * 1.65, 200));
  const stride = cellW + GAP;
  const count = Math.max(0, Number(frameCount) || 0);
  const totalContentW = count > 0 ? (count * stride - GAP) : 0;
  const maxScrollPx = Math.max(0, totalContentW - (safeW - PAD * 2));
  const centeredOffsetX = totalContentW < (safeW - PAD * 2)
    ? Math.max(PAD, (safeW - totalContentW) * 0.5)
    : PAD;

  const autoScrollForIndex = (idx) => {
    if (maxScrollPx <= 0) return 0;
    const safeIdx = Math.max(0, Math.min(Math.max(0, count - 1), Number(idx) || 0));
    const leadOffset = Math.max(16, (safeW - cellW) * 0.28);
    const raw = safeIdx * stride - leadOffset;
    return Math.max(0, Math.min(maxScrollPx, raw));
  };

  return {
    width: safeW,
    height: safeH,
    cellW,
    cellH,
    stride,
    totalContentW,
    maxScrollPx,
    centeredOffsetX,
    autoScrollForIndex
  };
}

/**
 * Pure helper (Node-testable) to query scroll bounds for a practice strip canvas.
 */
export function getPracticeStripScrollBounds(canvas, frameCount) {
  const prep = (canvas && typeof canvas.getContext === 'function') ? canvasManager.prepareCanvas(canvas) : null;
  const width = prep ? prep.width : (canvas?.clientWidth || 640);
  const height = prep ? prep.height : (canvas?.clientHeight || 110);
  return computeStripMetrics(width, height, frameCount);
}

export function renderPracticeStrip(canvas, {
  frames = [],
  targetIdx = 0,
  rgb = DEFAULT_ACCENT_RGB,
  cols = 5,
  rows = 3,
  keyCount = 15,
  scrollPx = null,
  hideHints = false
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

  const m = computeStripMetrics(width, height, frames.length);
  const effScrollPx = (scrollPx !== null && Number.isFinite(scrollPx))
    ? Math.max(0, Math.min(m.maxScrollPx, scrollPx))
    : m.autoScrollForIndex(targetIdx);

  const firstVis = Math.max(0, Math.floor((effScrollPx - m.centeredOffsetX - m.cellW) / m.stride));
  const lastVis = Math.min(frames.length - 1, Math.ceil((effScrollPx - m.centeredOffsetX + width + m.cellW) / m.stride));

  const y = PAD;
  const rects = [];
  const safeCols = Math.max(2, cols);
  const safeRows = Math.max(2, rows);

  for (let fi = firstVis; fi <= lastVis; fi++) {
    const frame = frames[fi];
    const x = m.centeredOffsetX + fi * m.stride - effScrollPx;
    if (x + m.cellW < -4 || x > width + 4) continue;

    const isTarget = fi === targetIdx;
    const isPast = fi < targetIdx;
    const maskKeys = Boolean(hideHints && !isPast);

    // Airy translucent frame card
    ctx.save();
    roundRectPath(ctx, x, y, m.cellW, m.cellH, 10);
    if (isTarget) {
      ctx.fillStyle = rgba(rgb, 0.22);
      ctx.fill();
      ctx.strokeStyle = rgba(rgb, 0.9);
      ctx.lineWidth = 1.8;
      ctx.stroke();
    } else if (isPast) {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.44)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    // Inner dot/key matrix
    const insetX = m.cellW * 0.15;
    const insetY = m.cellH * 0.19;
    const innerW = Math.max(10, m.cellW - insetX * 2);
    const innerH = Math.max(10, m.cellH - insetY * 2);
    const stepX = innerW / (safeCols - 1);
    const stepY = innerH / (safeRows - 1);
    const sqSize = Math.max(5.5, Math.min(stepX, stepY) * 0.52);

    for (let k = 0; k < keyCount; k++) {
      const col = k % cols;
      const row = Math.floor(k / cols);
      const gx = x + insetX + col * stepX;
      const gy = y + insetY + row * stepY;
      const isHit = !maskKeys && frame.keys.includes(k);

      ctx.save();
      if (isHit) {
        roundRectPath(ctx, gx - sqSize / 2, gy - sqSize / 2, sqSize, sqSize, Math.max(2, sqSize * 0.26));
        ctx.fillStyle = rgba(rgb, isPast ? 0.35 : 0.95);
        if (isTarget) {
          ctx.shadowColor = rgba(rgb, 0.78);
          ctx.shadowBlur = 8;
        }
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(gx, gy, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = isPast
          ? 'rgba(148, 163, 184, 0.24)'
          : (maskKeys ? 'rgba(148, 163, 184, 0.32)' : 'rgba(148, 163, 184, 0.52)');
        ctx.fill();
      }
      ctx.restore();
    }

    // Sustain indicator (vector wave + duration badge)
    if (frame.isHeld && !maskKeys) {
      ctx.save();
      const col = isPast ? 'rgba(148, 163, 184, 0.45)' : rgba(rgb, 0.95);
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      const hasDur = frame.maxDurationMs >= 150;
      const durText = hasDur ? `${(frame.maxDurationMs / 1000).toFixed(1)}s` : '';
      let waveRight = x + m.cellW - 6;
      if (hasDur) {
        ctx.font = '600 9.5px "JetBrains Mono", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(durText, x + m.cellW - 6, y + 4);
        waveRight -= ctx.measureText(durText).width + 4;
      }
      const wx = waveRight - 11;
      const wy = y + 8;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.quadraticCurveTo(wx + 2.75, wy - 3, wx + 5.5, wy);
      ctx.quadraticCurveTo(wx + 8.25, wy + 3, wx + 11, wy);
      ctx.stroke();
      ctx.restore();
    }

    // Timestamp under card
    ctx.save();
    ctx.fillStyle = isTarget ? '#f8fafc' : (isPast ? 'rgba(148, 163, 184, 0.46)' : 'rgba(148, 163, 184, 0.82)');
    ctx.font = `${isTarget ? '600 ' : ''}10.5px "JetBrains Mono", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${(frame.time / 1000).toFixed(2)}s`, x + m.cellW / 2, y + m.cellH + 3);
    ctx.restore();

    rects.push({ fi, x, y, w: m.cellW, h: m.cellH + LABEL_H });
  }

  // Subtle horizontal scroll indicator bar at very bottom if scrollable
  if (m.maxScrollPx > 2) {
    const ratio = effScrollPx / m.maxScrollPx;
    const thumbW = Math.max(32, (width / (m.totalContentW + PAD * 2)) * width);
    const thumbX = ratio * Math.max(0, width - thumbW);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    roundRectPath(ctx, thumbX, height - 2.5, thumbW, 2, 1);
    ctx.fill();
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
