/**
 * Practice Chord-Frame Highway / Waterfall Strip Canvas Renderer:
 * - Fixed strike playhead beam with living glow & strike sparks
 * - Smooth continuous time-interpolated flow in Rhythm mode & exponential spring glide in Wait mode
 * - Touch/mouse horizontal pan-scrolling & flick momentum
 * - Visual A-B practice phrase loop bracket highlight
 * - Sustain tail indicator bar on held chord cards
 * - 60fps visibility culling (zero getBoundingClientRect() during render)
 */

import { canvasManager } from './canvasManager.js';
import { KEY_SHAPES } from '../config/skyConstants.js';
import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';
import { drawLivingStrikeBar } from './waterfallFx.js';
import { t } from '../i18n/index.js';

const layoutCache = new WeakMap();

const LABEL_H = 16;
const GAP = 10;
const PAD = 6;
const STRIKE_ANCHOR_RATIO = 0.24;
const LOOP_GOLD_RGB = [253, 224, 71];
const PLAYHEAD_RGB = [52, 211, 153];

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
  const anchorX = Math.max(PAD + cellW * 0.5, Math.round(safeW * STRIKE_ANCHOR_RATIO));
  const maxScrollPx = Math.max(0, totalContentW - (safeW - PAD * 2));
  const centeredOffsetX = totalContentW < (safeW - PAD * 2)
    ? Math.max(PAD, (safeW - totalContentW) * 0.5)
    : PAD;

  const autoScrollForIndex = (idxFloat) => {
    if (maxScrollPx <= 0) return 0;
    const safeIdx = Math.max(0, Math.min(Math.max(0, count - 1), Number(idxFloat) || 0));
    const leadOffset = Math.max(16, anchorX - cellW * 0.5 - PAD);
    const raw = safeIdx * stride - leadOffset;
    return Math.max(0, Math.min(maxScrollPx, raw));
  };

  return {
    width: safeW,
    height: safeH,
    cellW,
    cellH,
    stride,
    anchorX,
    totalContentW,
    maxScrollPx,
    centeredOffsetX,
    autoScrollForIndex
  };
}

// A stage page reads across the first row, then the second. Practice keeps its single highway.
export function computeStageStripMetrics(width, height, count) {
  const rowH = Math.floor((height - 4) / 2);
  const labelH = rowH < 72 ? 14 : 17;
  const side = Math.max(20, rowH - labelH - 8);
  const perRow = Math.max(1, Math.min(Math.ceil(count / 2), Math.floor((width - 2) / (side + GAP))));
  const pageSize = perRow * 2;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const stride = Math.min(side + 18, width / perRow);
  const left = (width - perRow * stride + stride - side) / 2;
  const autoScrollForIndex = (i) => Math.floor(Math.max(0, Math.min(count - 1, i)) / pageSize) * width;
  const cardPosition = (i, scrollPx) => ({
    x: Math.round(left + (i % perRow) * stride + autoScrollForIndex(i) - scrollPx),
    y: 4 + (Math.floor(i / perRow) % 2) * rowH
  });
  return {
    width, height, cellW: side, cellH: side, stride, pageSize, perRow, labelH,
    totalContentW: pages * width, maxScrollPx: (pages - 1) * width,
    autoScrollForIndex, cardPosition
  };
}

export function getPracticeStripScrollBounds(canvas, frameCount, twoRows = false) {
  const prep = (canvas && typeof canvas.getContext === 'function') ? canvasManager.prepareCanvas(canvas) : null;
  const width = prep ? prep.width : (canvas?.clientWidth || 640);
  const height = prep ? prep.height : (canvas?.clientHeight || 110);
  if (twoRows) return computeStageStripMetrics(width, height, frameCount);
  return computeStripMetrics(width, height, frameCount);
}

export function renderPracticeStrip(canvas, {
  frames = [],
  targetIdx = 0,
  floatIdx = null,
  rgb = DEFAULT_ACCENT_RGB,
  cols = 5,
  rows = 3,
  keyCount = 15,
  scrollPx = null,
  hideHints = false,
  isPlaying = false,
  loopA = null,
  loopB = null,
  loopEnabled = false,
  fxPool = null,
  ultraFx = false,
  stage = null,
  bpm = 0,
  liteMode = false,
  perfNow = performance.now()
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
    ctx.fillText(t('strip.empty'), width / 2, height / 2);
    ctx.restore();
    layoutCache.set(canvas, []);
    return;
  }

  const m = stage ?? computeStripMetrics(width, height, frames.length);
  const focusPos = (floatIdx !== null && Number.isFinite(floatIdx)) ? floatIdx : targetIdx;
  const effScrollPx = (scrollPx !== null && Number.isFinite(scrollPx))
    ? Math.max(0, Math.min(m.maxScrollPx, scrollPx))
    : m.autoScrollForIndex(focusPos);

  const hasLoop = Boolean(loopEnabled && loopA !== null && loopB !== null && loopB > loopA);
  const beatMs = bpm > 0 && bpm !== 60000 ? 60000 / bpm : 0;
  let firstVis, lastVis;
  if (stage) {
    firstVis = Math.floor(effScrollPx / width) * m.pageSize;
    lastVis = Math.min(frames.length - 1, (Math.ceil(effScrollPx / width) + 1) * m.pageSize - 1);
  } else {
    const strikeCardX = m.centeredOffsetX + focusPos * m.stride - effScrollPx + m.cellW * 0.5;
    const clampedStrikeX = Math.max(12, Math.min(width - 12, strikeCardX));
    drawLivingStrikeBar(ctx, clampedStrikeX, PAD - 2, PAD + m.cellH + 2, isPlaying ? PLAYHEAD_RGB : rgb, perfNow, isPlaying, isPlaying ? 1 : 0);
    firstVis = Math.max(0, Math.floor((effScrollPx - m.centeredOffsetX - m.cellW) / m.stride));
    lastVis = Math.min(frames.length - 1, Math.ceil((effScrollPx - m.centeredOffsetX + width + m.cellW) / m.stride));
  }

  const rects = [];
  const safeCols = Math.max(2, cols);
  const safeRows = Math.max(2, rows);

  for (let fi = firstVis; fi <= lastVis; fi++) {
    const frame = frames[fi];
    const { x, y } = stage ? m.cardPosition(fi, effScrollPx)
      : { x: m.centeredOffsetX + fi * m.stride - effScrollPx, y: PAD };
    if (x + m.cellW < -4 || x > width + 4) continue;

    const isTarget = fi === targetIdx;
    const isPast = fi < targetIdx;
    const margin = stage ? 0 : 25;
    const inLoop = hasLoop && frame.time >= loopA - margin && frame.time <= loopB + margin;
    if (stage && beatMs && fi > 0 && fi % m.perRow !== 0) {
      const beat = Math.floor((frame.time - frames[0].time + 0.5) / beatMs);
      const prev = Math.floor((frames[fi - 1].time - frames[0].time + 0.5) / beatMs);
      if (beat > prev) {
        const bar = Math.floor(beat / 4) !== Math.floor(prev / 4);
        ctx.fillStyle = bar ? '#93b5cf' : '#425979';
        ctx.fillRect(Math.round(x - (m.stride - m.cellW) / 2) - 1,
          y + m.cellH * (bar ? 0.1 : 0.35), bar ? 2 : 1, m.cellH * (bar ? 0.8 : 0.3));
      }
    }
    const maskKeys = Boolean(hideHints && !isPast);

    // Subtle A-B loop region backdrop strip
    if (inLoop) {
      ctx.fillStyle = rgba(LOOP_GOLD_RGB, 0.08);
      ctx.fillRect(x - (m.stride - m.cellW) * 0.5, y - 3, m.stride, m.cellH + 6);
      ctx.fillStyle = rgba(LOOP_GOLD_RGB, 0.72);
      ctx.fillRect(x - (m.stride - m.cellW) * 0.5, y - 3, m.stride, 2);
    }

    // Airy translucent crystal frame card
    ctx.save();
    roundRectPath(ctx, x, y, m.cellW, m.cellH, stage ? 7 : 10);
    if (isTarget) {
      if (stage && !liteMode) {
        ctx.shadowColor = rgba(rgb, 0.95);
        ctx.shadowBlur = 10;
      }
      const pulse = stage ? 0.31 : 0.22 + 0.06 * Math.sin(perfNow * 0.007);
      ctx.fillStyle = rgba(rgb, pulse);
      ctx.fill();
      ctx.strokeStyle = stage ? '#e0f7ff' : rgba(rgb, 0.96);
      ctx.lineWidth = stage ? 2.5 : 1.9;
      ctx.stroke();
      if (stage) ctx.shadowBlur = 0;
      // Top crystal specular highlight line on active target card
      ctx.beginPath();
      ctx.moveTo(x + 9, y + 1.2);
      ctx.lineTo(x + m.cellW - 9, y + 1.2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.lineWidth = 1.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    } else if (isPast) {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.32)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.68)';
      ctx.fill();
      ctx.strokeStyle = inLoop ? rgba(LOOP_GOLD_RGB, 0.36) : 'rgba(148, 163, 184, 0.38)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // Subtle top rim gleam on upcoming chord cards
      ctx.beginPath();
      ctx.moveTo(x + 9, y + 1);
      ctx.lineTo(x + m.cellW - 9, y + 1);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    // Inner dot/key matrix
    const insetX = m.cellW * (stage ? 0.135 : 0.15);
    const insetY = m.cellH * (stage ? 0.16 : 0.19);
    const innerW = Math.max(10, m.cellW - insetX * 2);
    const innerH = Math.max(10, m.cellH - insetY * 2 - (stage ? (m.cellH >= 60 ? 12 : 5) : 0));
    const stepX = innerW / (safeCols - 1);
    const stepY = innerH / (safeRows - 1);
    const sqSize = stage ? Math.min(stepX * 0.68, stepY * 0.68, m.cellW * 0.15)
      : Math.max(5.5, Math.min(stepX, stepY) * 0.52);

    for (let k = 0; k < keyCount; k++) {
      const col = k % cols;
      const row = Math.floor(k / cols);
      const gx = x + insetX + col * stepX;
      const gy = y + insetY + row * stepY;
      const isHit = !maskKeys && frame.keys.includes(k);

      ctx.save();
      if (isHit) {
        const kShape = KEY_SHAPES[k % KEY_SHAPES.length];
        if (isTarget) {
          roundRectPath(ctx, gx - sqSize * 0.8, gy - sqSize * 0.8, sqSize * 1.6, sqSize * 1.6, Math.max(3, sqSize * 0.44));
          ctx.fillStyle = rgba(rgb, 0.26);
          ctx.fill();
        }
        ctx.fillStyle = stage && isTarget ? '#ffffff' : rgba(rgb, isPast ? 0.49 : 1);
        if (isTarget && kShape === 'circle') {
          ctx.beginPath();
          ctx.arc(gx, gy, sqSize * 0.54, 0, Math.PI * 2);
          ctx.fill();
        } else if (isTarget && (kShape === 'diamond' || kShape === 'root')) {
          const dr = sqSize * 0.62;
          ctx.beginPath();
          ctx.moveTo(gx, gy - dr);
          ctx.lineTo(gx + dr, gy);
          ctx.lineTo(gx, gy + dr);
          ctx.lineTo(gx - dr, gy);
          ctx.closePath();
          ctx.fill();
          if (kShape === 'root') {
            ctx.beginPath();
            ctx.arc(gx, gy, dr * 0.35, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.fill();
          }
        } else {
          roundRectPath(ctx, gx - sqSize / 2, gy - sqSize / 2, sqSize, sqSize, Math.max(2, sqSize * 0.26));
          ctx.fill();
        }
      } else {
        ctx.beginPath();
        ctx.arc(gx, gy, stage ? Math.min(1.6, sqSize * 0.23) : 1.5, 0, Math.PI * 2);
        ctx.fillStyle = isPast
          ? 'rgba(148, 163, 184, 0.24)'
          : (maskKeys ? 'rgba(148, 163, 184, 0.32)' : 'rgba(148, 163, 184, 0.65)');
        ctx.fill();
      }
      ctx.restore();
    }

    // Sustain indicator bar + duration badge
    if (stage && frame.isHeld) {
      const showTime = m.cellH >= 60;
      const w = m.cellW - 10 - (showTime ? 31 : 0);
      const barY = y + m.cellH - (showTime ? 9 : 5);
      ctx.fillStyle = '#354762';
      ctx.fillRect(x + 5, barY, w, 3);
      ctx.fillStyle = isPast ? '#8498b5' : '#fde68a';
      ctx.fillRect(x + 5, barY, w * Math.min(1, Math.max(0.22, frame.maxDurationMs / 1800)), 3);
      if (showTime) {
        ctx.font = '600 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${(frame.maxDurationMs / 1000).toFixed(2)}s`, x + m.cellW - 4, barY + 1, 29);
      }
    } else if (frame.isHeld && !maskKeys) {
      ctx.save();
      const col = isPast ? 'rgba(148, 163, 184, 0.45)' : rgba(rgb, 0.95);
      const durRatio = Math.min(1, Math.max(0.22, (frame.maxDurationMs || 400) / 1800));
      const barW = Math.max(16, (m.cellW - 14) * durRatio);
      roundRectPath(ctx, x + 7, y + m.cellH - 5, barW, 2.5, 1.25);
      ctx.fillStyle = col;
      ctx.fill();

      if (frame.maxDurationMs >= 150) {
        ctx.fillStyle = col;
        ctx.font = '600 9px "JetBrains Mono", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(`${(frame.maxDurationMs / 1000).toFixed(1)}s`, x + m.cellW - 6, y + 4);
      }
      ctx.restore();
    }

    // Timestamp under card
    ctx.save();
    ctx.fillStyle = isTarget ? '#f8fafc' : (isPast ? '#8599b6' : '#d1e1f5');
    ctx.font = `${isTarget ? '600 ' : ''}${stage && m.cellW < 60 ? 9 : 10.5}px "JetBrains Mono", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const dense = stage && (frame.time - frames[fi - 1]?.time < 10 || frames[fi + 1]?.time - frame.time < 10);
    ctx.fillText(`${(frame.time / 1000).toFixed(dense ? 3 : 2)}s`, x + m.cellW / 2, y + m.cellH + 3, m.cellW);
    ctx.restore();

    rects.push({ fi, x, y, w: m.cellW, h: m.cellH + (m.labelH ?? LABEL_H) });
  }

  // Render strike sparks / shockwaves
  if (fxPool) {
    fxPool.render(ctx, ultraFx);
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
