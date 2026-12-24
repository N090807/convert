/**
 * Multi-track Waterfall Sequencer Grid Canvas Renderer for "Chỉnh sửa" (Sheet Editor).
 * - Fixed draggable playhead strike bar (`playheadAnchorRatio`) while notes flow right-to-left
 *   into the strike line during playback like piano waterfall videos.
 * - Translucent airy canvas over Sky background.
 * - Zero getBoundingClientRect() and zero hex parsing inside renderComposerGrid() (60fps safe).
 */

import { KEY_SHAPES, QWERTY_LABELS } from '../config/skyConstants.js';
import { getLayerColorEntry, rgba } from '../config/palette.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { drawLivingStrikeBar } from '../renderer/waterfallFx.js';
import { t } from '../i18n/index.js';

export const COMPOSER_LEGEND_W = 50;
export const COMPOSER_RULER_H = 22;
export const COMPOSER_TEMPO_H = 18;
export const COMPOSER_HEADER_H = COMPOSER_RULER_H + COMPOSER_TEMPO_H;
export const COMPOSER_COL_W = 40;
const HOLD_HANDLE_HIT_PX = 10;

const TEMPO_LABELS = ['1x', '1/2', '1/4', '1/8'];
const TEMPO_RGB = [
  [148, 163, 184], // 0: 1x
  [125, 211, 252], // 1: 1/2
  [192, 132, 252], // 2: 1/4
  [253, 224, 71]   // 3: 1/8
];

const ACCENT_RGB = [125, 211, 252];
const PLAYHEAD_RGB = [52, 211, 153];
const FLAG_RGB = [253, 224, 71];
const SLATE_RGB = [148, 163, 184];

function clampAnchorRatio(r) {
  const n = Number(r);
  if (!Number.isFinite(n)) return 0.26;
  return Math.max(0.08, Math.min(0.88, n));
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function getShapeForKey(keyIdx, keyCount) {
  if (keyCount === 15) return KEY_SHAPES[keyIdx] || 'circle';
  if (keyIdx === 0) return 'root';
  return (keyIdx % 2 === 1) ? 'diamond' : 'circle';
}

function drawMiniSkySymbol(ctx, shape, cx, cy, r, strokeStyle, fillStyle = null, lineWidth = 1.4) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (shape === 'diamond') {
    const d = r * 1.08;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    ctx.stroke();
  } else if (shape === 'root') {
    const d = r * 1.12;
    const cr = d / Math.SQRT2;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, cr, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function getGridBodyWidth(canvas) {
  const prep = (canvas && typeof canvas.getContext === 'function') ? canvasManager.prepareCanvas(canvas) : null;
  const viewW = prep ? prep.width : (canvas?.clientWidth || 640);
  return Math.max(80, viewW - COMPOSER_LEGEND_W);
}

/**
 * Negative minimum scrollX allows Column 0 to sit directly under the fixed playhead strike bar.
 */
export function getMinScrollX(canvas, playheadAnchorRatio = 0.26) {
  const bodyW = getGridBodyWidth(canvas);
  return -Math.round(clampAnchorRatio(playheadAnchorRatio) * bodyW);
}

export function getMaxScrollX(canvas, numCols, playheadAnchorRatio = 0.26) {
  const bodyW = getGridBodyWidth(canvas);
  const anchorOffset = Math.round(clampAnchorRatio(playheadAnchorRatio) * bodyW);
  const totalW = Math.max(1, numCols) * COMPOSER_COL_W;
  return Math.max(0, totalW - anchorOffset);
}

export function computeWaterfallScrollForCol(canvas, colFloat, playheadAnchorRatio = 0.26) {
  const bodyW = getGridBodyWidth(canvas);
  const anchorOffset = clampAnchorRatio(playheadAnchorRatio) * bodyW;
  return colFloat * COMPOSER_COL_W - anchorOffset;
}

/**
 * Render the interactive multi-track waterfall grid canvas with fixed draggable playhead.
 */
export function renderComposerGrid(canvas, state) {
  const prep = canvasManager.prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, width, height } = prep;
  if (width < 40 || height < 60) return;

  const {
    doc,
    activeLayerIdx = 0,
    keyCount = 15,
    cursorCol = 0,
    selStart = null,
    selEnd = null,
    scrollX = 0,
    keyLabels = QWERTY_LABELS,
    playheadCol = null,
    playheadAnchorRatio = 0.26,
    isPlaying = false,
    hoverCell = null,
    holdPreview = null,
    fxPool = null,
    perfNow = performance.now()
  } = state;

  const numCols = Math.max(1, doc?.columnTempos?.length || 1);
  const colTempos = doc?.columnTempos || [0];
  const layers = doc?.layers || [];
  const bpSet = new Set(doc?.breakpoints || []);

  const bodyX = COMPOSER_LEGEND_W;
  const bodyY = COMPOSER_HEADER_H;
  const bodyW = Math.max(1, width - bodyX);
  const bodyH = Math.max(1, height - bodyY);
  const rowH = bodyH / Math.max(1, keyCount);

  const anchorRatio = clampAnchorRatio(playheadAnchorRatio);
  const anchorX = bodyX + Math.round(anchorRatio * bodyW);

  ctx.clearRect(0, 0, width, height);

  const firstVisCol = Math.max(0, Math.floor(scrollX / COMPOSER_COL_W) - 1);
  const lastVisCol = Math.min(numCols - 1, Math.ceil((scrollX + bodyW) / COMPOSER_COL_W) + 1);

  const hasSel = selStart !== null && selEnd !== null;
  const sMin = hasSel ? Math.min(selStart, selEnd) : -1;
  const sMax = hasSel ? Math.max(selStart, selEnd) : -1;

  // 1. Grid Body
  ctx.save();
  ctx.beginPath();
  ctx.rect(bodyX, bodyY, bodyW, bodyH);
  ctx.clip();

  // Horizontal row bands (translucent so Sky backdrop shows through)
  for (let r = 0; r < keyCount; r++) {
    const keyIdx = keyCount - 1 - r;
    const ry = bodyY + r * rowH;
    const isRoot = keyCount === 15 ? (keyIdx === 0 || keyIdx === 7 || keyIdx === 14) : keyIdx === 0;
    if (isRoot) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.055);
      ctx.fillRect(bodyX, ry, bodyW, rowH);
    } else if (r % 2 === 1) {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.2)';
      ctx.fillRect(bodyX, ry, bodyW, rowH);
    }
    ctx.fillStyle = rgba(SLATE_RGB, isRoot ? 0.16 : 0.08);
    ctx.fillRect(bodyX, ry + rowH - 1, bodyW, 1);
  }

  // Vertical column backgrounds & gridlines
  for (let c = firstVisCol; c <= lastVisCol; c++) {
    const cx = bodyX + c * COMPOSER_COL_W - scrollX;
    if (hasSel && c >= sMin && c <= sMax) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.15);
      ctx.fillRect(cx, bodyY, COMPOSER_COL_W, bodyH);
    }
    if (c === cursorCol && !isPlaying) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.21);
      ctx.fillRect(cx, bodyY, COMPOSER_COL_W, bodyH);
    }
    const isMeasure = c % 4 === 0;
    const isBp = bpSet.has(c) && c > 0;
    ctx.fillStyle = isBp
      ? rgba(FLAG_RGB, 0.85)
      : rgba(SLATE_RGB, isMeasure ? 0.48 : 0.18);
    ctx.fillRect(cx, bodyY, isBp ? 2.5 : (isMeasure ? 1.5 : 1), bodyH);
  }

  // Hover cell highlight
  if (hoverCell && hoverCell.col >= 0 && hoverCell.col < numCols && hoverCell.key >= 0 && hoverCell.key < keyCount) {
    const hx = bodyX + hoverCell.col * COMPOSER_COL_W - scrollX;
    const hr = keyCount - 1 - hoverCell.key;
    const hy = bodyY + hr * rowH;
    ctx.fillStyle = rgba(ACCENT_RGB, 0.1);
    ctx.fillRect(hx + 1, hy + 1, COMPOSER_COL_W - 2, rowH - 2);
  }

  // Subtle flat strike aura behind fixed playhead bar (zero per-frame gradient)
  ctx.fillStyle = rgba(PLAYHEAD_RGB, isPlaying ? 0.11 : 0.05);
  ctx.fillRect(anchorX - 12, bodyY, 24, bodyH);

  // Ghost notes from other visible layers
  for (let li = 0; li < layers.length; li++) {
    if (li === activeLayerIdx) continue;
    const layer = layers[li];
    if (!layer || layer.visible === false || !Array.isArray(layer.notes)) continue;
    const color = getLayerColorEntry(li).rgb;
    const ghostPadY = Math.max(3, rowH * 0.28);
    const ghostH = Math.max(4, rowH - ghostPadY * 2);

    for (let ni = 0; ni < layer.notes.length; ni++) {
      const n = layer.notes[ni];
      if (n.key < 0 || n.key >= keyCount) continue;
      const span = Math.max(1, n.holdCols || 1);
      const endCol = n.col + span - 1;
      if (endCol < firstVisCol || n.col > lastVisCol) continue;
      const isStriking = isPlaying && playheadCol !== null && playheadCol >= n.col && playheadCol <= n.col + span;
      const nx = bodyX + n.col * COMPOSER_COL_W - scrollX + 4;
      const nw = Math.max(10, span * COMPOSER_COL_W - 8);
      const nr = keyCount - 1 - n.key;
      const ny = bodyY + nr * rowH + ghostPadY;
      ctx.fillStyle = rgba(color, isStriking ? 0.44 : (layer.muted ? 0.12 : 0.18));
      roundRect(ctx, nx, ny, nw, ghostH, Math.min(4, ghostH * 0.45));
      ctx.fill();
    }
  }

  // Active layer notes & sustain spans (with living waterfall energy drain across anchorX!)
  const activeLayer = layers[activeLayerIdx];
  const strikingKeyFlags = new Uint8Array(keyCount);
  let activeStrikeCount = 0;

  if (activeLayer && Array.isArray(activeLayer.notes)) {
    const rgb = getLayerColorEntry(activeLayerIdx).rgb;
    const notePadX = 3;
    const notePadY = Math.max(2, rowH * 0.11);
    const noteH = Math.max(8, rowH - notePadY * 2);
    const symR = Math.max(3.5, Math.min((COMPOSER_COL_W - 14) * 0.42, (noteH - 4) * 0.42));

    for (let ni = 0; ni < activeLayer.notes.length; ni++) {
      const n = activeLayer.notes[ni];
      if (n.key < 0 || n.key >= keyCount) continue;
      const span = Math.max(1, n.holdCols || 1);
      const endCol = n.col + span - 1;
      if (endCol < firstVisCol || n.col > lastVisCol) continue;

      const nr = keyCount - 1 - n.key;
      const nx = bodyX + n.col * COMPOSER_COL_W - scrollX + notePadX;
      const ny = bodyY + nr * rowH + notePadY;
      const nw = span * COMPOSER_COL_W - notePadX * 2;
      const rad = Math.min(6, noteH * 0.35);
      const isStriking = isPlaying && playheadCol !== null && playheadCol >= n.col && playheadCol <= n.col + span;
      const isPassed = isPlaying && playheadCol !== null && playheadCol > n.col + span;
      const isAtCursor = !isPlaying && cursorCol >= n.col && cursorCol <= endCol;

      if (isStriking) {
        strikingKeyFlags[n.key] = 1;
        activeStrikeCount++;
      }

      if (isStriking) {
        roundRect(ctx, nx - 2.5, ny - 2.5, nw + 5, noteH + 5, rad + 2);
        ctx.fillStyle = rgba(rgb, 0.22);
        ctx.fill();
      }

      if (span >= 2) {
        roundRect(ctx, nx, ny, nw, noteH, rad);
        if (isStriking && anchorX > nx && anchorX < nx + nw) {
          // Flat split sustain drain: dimmed played left, glowing remaining right
          ctx.fillStyle = rgba(rgb, 0.22);
          ctx.fill();
          const remX = anchorX;
          const remW = Math.max(2, nx + nw - remX);
          roundRect(ctx, remX, ny, remW, noteH, Math.min(rad, remW * 0.5));
          ctx.fillStyle = rgba(rgb, 0.72);
          ctx.fill();
          roundRect(ctx, nx, ny, nw, noteH, rad);
        } else {
          ctx.fillStyle = rgba(rgb, isPassed ? 0.16 : (isStriking ? 0.68 : (isAtCursor ? 0.52 : 0.39)));
          ctx.fill();
        }
        ctx.strokeStyle = isStriking ? '#f8fafc' : rgba(rgb, isPassed ? 0.36 : (isAtCursor ? 1 : 0.88));
        ctx.lineWidth = isStriking ? 1.85 : 1.25;
        ctx.stroke();

        const headW = COMPOSER_COL_W - notePadX * 2;
        roundRect(ctx, nx, ny, headW, noteH, rad);
        ctx.fillStyle = rgba(rgb, isPassed ? 0.22 : (isStriking ? 0.85 : (isAtCursor ? 0.76 : 0.62)));
        ctx.fill();

        const handleX = nx + nw - 5;
        const handleH = Math.max(6, noteH * 0.52);
        roundRect(ctx, handleX, ny + (noteH - handleH) * 0.5, 2.5, handleH, 1.25);
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.fill();

        if (noteH >= 15) {
          ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
          ctx.font = '600 9.5px var(--font-mono), monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${span}`, nx + nw - 8, ny + noteH * 0.5 + 0.5);
        }
      } else {
        roundRect(ctx, nx, ny, nw, noteH, rad);
        ctx.fillStyle = rgba(rgb, isPassed ? 0.18 : (isStriking ? 0.86 : (isAtCursor ? 0.54 : 0.34)));
        ctx.fill();
        ctx.strokeStyle = isStriking ? '#f8fafc' : rgba(rgb, isPassed ? 0.38 : (isAtCursor ? 0.96 : 0.78));
        ctx.lineWidth = isStriking ? 1.85 : (isAtCursor ? 1.5 : 1.2);
        ctx.stroke();
      }

      if (isStriking) {
        // Luminous waterfall contact flare orb right on anchorX intersection (zero shadowBlur)
        const flarePulse = 0.82 + 0.18 * Math.sin(perfNow * 0.018);
        roundRect(ctx, anchorX - 5.5, ny - 3.5, 11, noteH + 7, 5);
        ctx.fillStyle = rgba(rgb, 0.32 * flarePulse);
        ctx.fill();
        roundRect(ctx, anchorX - 2.4, ny - 1.5, 4.8, noteH + 3, 2.4);
        ctx.fillStyle = `rgba(248, 250, 252, ${(0.95 * flarePulse).toFixed(3)})`;
        ctx.fill();
      }

      const symCx = nx + (COMPOSER_COL_W - notePadX * 2) * 0.5;
      const symCy = ny + noteH * 0.5;
      const shape = getShapeForKey(n.key, keyCount);
      drawMiniSkySymbol(ctx, shape, symCx, symCy, symR, isPassed ? 'rgba(226, 232, 240, 0.5)' : 'rgba(248, 250, 252, 0.96)', null, 1.35);
    }
  }

  // Cursor column outline when paused
  if (holdPreview) {
    const x = bodyX + holdPreview.col * COMPOSER_COL_W - scrollX;
    const y = bodyY + (keyCount - holdPreview.key - 1) * rowH;
    const w = holdPreview.span * COMPOSER_COL_W;
    ctx.fillStyle = rgba(ACCENT_RGB, 0.38);
    ctx.fillRect(x, y, w, rowH);
    ctx.strokeStyle = '#e0f2fe';
    ctx.strokeRect(x + 1, y + 1, w - 2, Math.max(1, rowH - 2));
  }

  if (!isPlaying && cursorCol >= firstVisCol && cursorCol <= lastVisCol) {
    const cx = bodyX + cursorCol * COMPOSER_COL_W - scrollX;
    ctx.strokeStyle = rgba(ACCENT_RGB, 0.97);
    ctx.lineWidth = 2;
    ctx.strokeRect(cx + 0.75, bodyY + 0.75, COMPOSER_COL_W - 1.5, bodyH - 1.5);
  }

  // Selection outline
  if (hasSel && sMax >= firstVisCol && sMin <= lastVisCol) {
    const sx = bodyX + sMin * COMPOSER_COL_W - scrollX;
    const sw = (sMax - sMin + 1) * COMPOSER_COL_W;
    ctx.strokeStyle = rgba(ACCENT_RGB, 0.85);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(sx + 1, bodyY + 1, sw - 2, bodyH - 2);
    ctx.setLineDash([]);
  }

  // Living Fixed Playhead Strike Beam + Strike Sparks
  drawLivingStrikeBar(ctx, anchorX, bodyY, bodyY + bodyH, PLAYHEAD_RGB, perfNow, isPlaying, activeStrikeCount);
  if (fxPool) {
    fxPool.render(ctx);
  }

  ctx.restore();

  // 2. Sticky Top Ruler + Tempo Changer Strip
  ctx.save();
  ctx.beginPath();
  ctx.rect(bodyX, 0, bodyW, COMPOSER_HEADER_H);
  ctx.clip();

  ctx.fillStyle = 'rgba(11, 18, 36, 0.84)';
  ctx.fillRect(bodyX, 0, bodyW, COMPOSER_HEADER_H);

  for (let c = firstVisCol; c <= lastVisCol; c++) {
    const cx = bodyX + c * COMPOSER_COL_W - scrollX;
    const isMeasure = c % 4 === 0;
    const isCursor = c === cursorCol;
    const isBp = bpSet.has(c) && c > 0;

    if (isCursor) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.4);
      ctx.fillRect(cx, 0, COMPOSER_COL_W, COMPOSER_RULER_H);
    }

    ctx.fillStyle = rgba(SLATE_RGB, isMeasure ? 0.54 : 0.2);
    ctx.fillRect(cx, 0, 1, COMPOSER_HEADER_H);

    if (isMeasure || isCursor) {
      ctx.fillStyle = isCursor ? '#f8fafc' : 'rgba(148, 163, 184, 0.86)';
      ctx.font = isCursor ? '600 10px "JetBrains Mono", monospace' : '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(c + 1), cx + COMPOSER_COL_W * 0.5, COMPOSER_RULER_H * 0.52, COMPOSER_COL_W - 6);
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.fillRect(cx + COMPOSER_COL_W * 0.5 - 1, COMPOSER_RULER_H * 0.5 - 1, 2, 2);
    }

    if (isBp) {
      ctx.fillStyle = rgba(FLAG_RGB, 0.95);
      ctx.beginPath();
      ctx.moveTo(cx + 2, 3);
      ctx.lineTo(cx + 9, 6.5);
      ctx.lineTo(cx + 2, 10);
      ctx.closePath();
      ctx.fill();
    }

    const tc = [0, 1, 2, 3].includes(colTempos[c]) ? colTempos[c] : 0;
    const tRgb = TEMPO_RGB[tc];
    const pillX = cx + 3;
    const pillY = COMPOSER_RULER_H + 2;
    const pillW = COMPOSER_COL_W - 6;
    const pillH = COMPOSER_TEMPO_H - 4;
    roundRect(ctx, pillX, pillY, pillW, pillH, 4);
    ctx.fillStyle = rgba(tRgb, tc === 0 ? 0.16 : 0.28);
    ctx.fill();
    if (tc > 0) {
      ctx.strokeStyle = rgba(tRgb, 0.8);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = tc === 0 ? '#e2e8f0' : rgba(tRgb, 1);
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(TEMPO_LABELS[tc], cx + COMPOSER_COL_W * 0.5, pillY + pillH * 0.5 + 0.5);
  }

  // Draggable Fixed Playhead Handle Pill on Top Ruler
  const handleW = 18;
  const handleH = 14;
  ctx.save();
  roundRect(ctx, anchorX - handleW * 0.5, 2, handleW, handleH, 4);
  ctx.fillStyle = rgba(PLAYHEAD_RGB, isPlaying ? 0.96 : 0.85);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(anchorX - 4, handleH + 1);
  ctx.lineTo(anchorX + 4, handleH + 1);
  ctx.lineTo(anchorX, handleH + 6);
  ctx.closePath();
  ctx.fill();
  // Subtle vertical grip bars inside pill
  ctx.fillStyle = '#041122';
  ctx.fillRect(anchorX - 3.5, 5.5, 1.5, 7);
  ctx.fillRect(anchorX - 0.75, 5.5, 1.5, 7);
  ctx.fillRect(anchorX + 2, 5.5, 1.5, 7);
  ctx.restore();

  ctx.fillStyle = rgba(SLATE_RGB, 0.2);
  ctx.fillRect(bodyX, COMPOSER_RULER_H - 1, bodyW, 1);
  ctx.fillRect(bodyX, COMPOSER_HEADER_H - 1, bodyW, 1);
  ctx.restore();

  // 3. Sticky Left Key Legend
  ctx.fillStyle = 'rgba(11, 18, 36, 0.86)';
  ctx.fillRect(0, 0, COMPOSER_LEGEND_W, height);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
  ctx.font = '600 9.5px var(--font-mono), monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(t('composer.colLabel'), COMPOSER_LEGEND_W * 0.5, COMPOSER_RULER_H * 0.5);
  ctx.fillText(t('composer.beatLabel'), COMPOSER_LEGEND_W * 0.5, COMPOSER_RULER_H + COMPOSER_TEMPO_H * 0.5);

  const legendSymR = Math.max(4, Math.min(7.5, rowH * 0.3));
  const activeLayerRgb = getLayerColorEntry(activeLayerIdx).rgb;
  for (let r = 0; r < keyCount; r++) {
    const keyIdx = keyCount - 1 - r;
    const ry = bodyY + r * rowH;
    const isHovered = hoverCell && hoverCell.key === keyIdx;
    const isStrikingRow = Boolean(strikingKeyFlags[keyIdx]);
    const isRoot = keyCount === 15 ? (keyIdx === 0 || keyIdx === 7 || keyIdx === 14) : keyIdx === 0;
    if (isStrikingRow) {
      ctx.fillStyle = rgba(activeLayerRgb, 0.34);
      ctx.fillRect(0, ry, COMPOSER_LEGEND_W, rowH);
    } else if (isHovered) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.16);
      ctx.fillRect(0, ry, COMPOSER_LEGEND_W, rowH);
    } else if (isRoot) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.06);
      ctx.fillRect(0, ry, COMPOSER_LEGEND_W, rowH);
    }

    const shape = getShapeForKey(keyIdx, keyCount);
    drawMiniSkySymbol(
      ctx,
      shape,
      15,
      ry + rowH * 0.5,
      legendSymR,
      isStrikingRow ? '#ffffff' : (isRoot ? rgba(ACCENT_RGB, 0.9) : 'rgba(203, 213, 225, 0.62)'),
      isStrikingRow ? rgba(activeLayerRgb, 0.45) : null,
      isStrikingRow ? 1.55 : 1.25
    );

    const lbl = keyLabels[keyIdx] ?? String(keyIdx + 1);
    ctx.fillStyle = isHovered ? '#f8fafc' : (isRoot ? '#e0f2fe' : 'rgba(203, 213, 225, 0.82)');
    ctx.font = '600 10.5px var(--font-mono), monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, 36, ry + rowH * 0.5 + 0.5);

    ctx.fillStyle = rgba(SLATE_RGB, 0.12);
    ctx.fillRect(0, ry + rowH - 1, COMPOSER_LEGEND_W, 1);
  }

  ctx.fillStyle = rgba(SLATE_RGB, 0.24);
  ctx.fillRect(COMPOSER_LEGEND_W - 1, 0, 1, height);
  ctx.fillRect(0, COMPOSER_HEADER_H - 1, COMPOSER_LEGEND_W, 1);
}

/**
 * Hit-test pointer coordinates against the composer waterfall grid canvas.
 */
export function hitTestComposerGrid(
  canvas,
  scrollX,
  clientX,
  clientY,
  keyCount,
  numCols,
  activeNotes = [],
  playheadAnchorRatio = 0.26
) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const bodyW = Math.max(1, rect.width - COMPOSER_LEGEND_W);
  const bodyH = Math.max(1, rect.height - COMPOSER_HEADER_H);
  const rowH = bodyH / Math.max(1, keyCount);

  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    return { zone: 'none', col: -1, key: -1, isHoldRightEdge: false, hitNote: null };
  }

  // Check draggable fixed playhead handle on top ruler first
  const anchorX = COMPOSER_LEGEND_W + Math.round(clampAnchorRatio(playheadAnchorRatio) * bodyW);
  if (y <= COMPOSER_RULER_H + 4 && Math.abs(x - anchorX) <= 13) {
    return { zone: 'playheadHandle', col: -1, key: -1, isHoldRightEdge: false, hitNote: null };
  }

  const rawRow = Math.floor((y - COMPOSER_HEADER_H) / rowH);
  const key = rawRow >= 0 && rawRow < keyCount ? (keyCount - 1 - rawRow) : -1;

  if (x < COMPOSER_LEGEND_W) {
    if (y >= COMPOSER_HEADER_H && key >= 0) {
      return { zone: 'keyLegend', col: -1, key, isHoldRightEdge: false, hitNote: null };
    }
    return { zone: 'none', col: -1, key: -1, isHoldRightEdge: false, hitNote: null };
  }

  const contentX = x - COMPOSER_LEGEND_W + scrollX;
  const col = Math.floor(contentX / COMPOSER_COL_W);
  if (col < 0 || col >= numCols) {
    return { zone: 'none', col: -1, key, isHoldRightEdge: false, hitNote: null };
  }

  if (y < COMPOSER_RULER_H) {
    return { zone: 'ruler', col, key: -1, isHoldRightEdge: false, hitNote: null };
  }
  if (y < COMPOSER_HEADER_H) {
    return { zone: 'tempo', col, key: -1, isHoldRightEdge: false, hitNote: null };
  }

  let hitNote = null;
  let isHoldRightEdge = false;
  if (key >= 0 && Array.isArray(activeNotes)) {
    for (let i = 0; i < activeNotes.length; i++) {
      const n = activeNotes[i];
      if (n.key !== key) continue;
      const span = Math.max(1, n.holdCols || 1);
      if (col >= n.col && col < n.col + span) {
        hitNote = n;
        const noteRightX = (n.col + span) * COMPOSER_COL_W - 3;
        if (Math.abs(contentX - noteRightX) <= HOLD_HANDLE_HIT_PX && span >= 1) {
          isHoldRightEdge = true;
        }
        break;
      }
    }
  }

  return { zone: 'cell', col, key, isHoldRightEdge, hitNote };
}
