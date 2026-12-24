/**
 * Sky Nightly Visual Column Strip Renderer for "Chỉnh sửa" (Đàn Sky mode).
 * Displays a horizontal scrollable/flowing timeline of mini 3x5 (or 2x4/2x3/2x2) Sky Chord Cards
 * with a fixed draggable anchor strike line so cards glide right-to-left during playback.
 * Zero getBoundingClientRect() and zero hex parsing inside renderComposerSkyStrip() (60fps safe).
 */

import { KEY_SHAPES } from '../config/skyConstants.js';
import { getLayerColorEntry, rgba } from '../config/palette.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { resolveBoardGridLayout } from '../renderer/skyBoardRenderer.js';
import { drawLivingStrikeBar } from '../renderer/waterfallFx.js';
import { computeColumnTimesMs } from './composerModel.js';
import { t } from '../i18n/index.js';

export const SKY_CARD_W = 104;
export const SKY_CARD_GAP = 10;
export const SKY_CARD_STRIDE = SKY_CARD_W + SKY_CARD_GAP;
const TOP_BAR_H = 18;
const FOOTER_H = 16;

const TEMPO_LABELS = ['1x', '1/2', '1/4', '1/8'];
const TEMPO_RGB = [
  [148, 163, 184],
  [125, 211, 252],
  [192, 132, 252],
  [253, 224, 71]
];
const PLAYHEAD_RGB = [52, 211, 153];
const FLAG_RGB = [253, 224, 71];
const ACCENT_RGB = [125, 211, 252];

function clampAnchorRatio(r) {
  const n = Number(r);
  if (!Number.isFinite(n)) return 0.26;
  return Math.max(0.1, Math.min(0.86, n));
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

function drawTinySkyGlyph(ctx, shape, cx, cy, r, fillStyle) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = fillStyle;
  if (shape === 'diamond') {
    const d = r * 1.15;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    ctx.fill();
  } else if (shape === 'root') {
    const d = r * 1.18;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function getSkyStripBounds(canvas, numCols, anchorRatio = 0.26) {
  const prep = (canvas && typeof canvas.getContext === 'function') ? canvasManager.prepareCanvas(canvas) : null;
  const width = prep ? prep.width : (canvas?.clientWidth || 640);
  const height = prep ? prep.height : (canvas?.clientHeight || 124);
  const ratio = clampAnchorRatio(anchorRatio);
  const anchorX = Math.round(ratio * width);
  const minScrollX = -anchorX + SKY_CARD_W * 0.5;
  const totalSlots = Math.max(1, Number(numCols) || 1) + 1; // +1 for append card
  const maxScrollX = Math.max(minScrollX, totalSlots * SKY_CARD_STRIDE - anchorX - SKY_CARD_W * 0.5);
  const scrollForCol = (colFloat) => colFloat * SKY_CARD_STRIDE - anchorX + SKY_CARD_W * 0.5;
  return { width, height, stride: SKY_CARD_STRIDE, anchorX, minScrollX, maxScrollX, scrollForCol };
}

export function renderComposerSkyStrip(canvas, state) {
  const prep = canvasManager.prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, width, height } = prep;
  if (width < 60 || height < 56) return;

  const {
    doc,
    activeLayerIdx = 0,
    spec = { keyCount: 15, shape: '3x5' },
    cursorCol = 0,
    selStart = null,
    selEnd = null,
    skyScrollX = 0,
    playheadCol = null,
    playheadAnchorRatio = 0.26,
    isPlaying = false,
    editLocked = false,
    fxPool = null,
    perfNow = performance.now()
  } = state;

  const numCols = Math.max(1, doc?.columnTempos?.length || 1);
  const colTempos = doc?.columnTempos || [0];
  const layers = doc?.layers || [];
  const bpSet = new Set(doc?.breakpoints || []);
  const colTimesMs = Number.isFinite(doc.gridOrigin) ? null : computeColumnTimesMs(doc?.bpm || 120, colTempos, 0);

  const layout = resolveBoardGridLayout(spec.shape || '3x5', true, Math.max(0, (spec.keyCount || 15) - 1), false);
  const cols = layout.cols;
  const rows = layout.rows;
  const keyCount = layout.keyCount;

  const anchorRatio = clampAnchorRatio(playheadAnchorRatio);
  const anchorX = Math.round(anchorRatio * width);
  const cardY = TOP_BAR_H + 2;
  const cardH = Math.max(46, height - cardY - FOOTER_H - 2);

  ctx.clearRect(0, 0, width, height);

  // Determine visible column slice
  const firstVis = Math.max(0, Math.floor((skyScrollX - SKY_CARD_W) / SKY_CARD_STRIDE));
  const lastVis = Math.min(numCols, Math.ceil((skyScrollX + width + SKY_CARD_W) / SKY_CARD_STRIDE));

  // Pre-index visible column notes for active layer + ghost layers (fast O(visNotes))
  const activeColMap = new Map(); // col -> Array<{ key, isHead, holdCols }>
  const ghostColMap = new Map();  // col -> Array<{ key, rgb }>

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    if (!layer || !Array.isArray(layer.notes)) continue;
    if (li !== activeLayerIdx && layer.visible === false) continue;
    const rgb = getLayerColorEntry(li).rgb;

    for (let ni = 0; ni < layer.notes.length; ni++) {
      const n = layer.notes[ni];
      const span = Math.max(1, n.holdCols || 1);
      const endC = n.col + span - 1;
      if (endC < firstVis || n.col > lastVis) continue;
      if (li === activeLayerIdx) {
        for (let c = Math.max(firstVis, n.col); c <= Math.min(lastVis, endC); c++) {
          if (!activeColMap.has(c)) activeColMap.set(c, []);
          activeColMap.get(c).push({ key: n.key, isHead: c === n.col, holdCols: span });
        }
      } else {
        for (let c = Math.max(firstVis, n.col); c <= Math.min(lastVis, endC); c++) {
          if (!ghostColMap.has(c)) ghostColMap.set(c, []);
          ghostColMap.get(c).push({ key: n.key, rgb });
        }
      }
    }
  }

  const activeRgb = getLayerColorEntry(activeLayerIdx).rgb;
  const hasSel = selStart !== null && selEnd !== null;
  const sMin = hasSel ? Math.min(selStart, selEnd) : -1;
  const sMax = hasSel ? Math.max(selStart, selEnd) : -1;
  const strikingCol = isPlaying && playheadCol !== null ? Math.floor(playheadCol) : -1;
  const activeStrikeCount = strikingCol >= 0 ? (activeColMap.get(strikingCol)?.length || 0) : 0;

  // Living strike beam anchored at anchorX
  drawLivingStrikeBar(ctx, anchorX, cardY - 2, cardY + cardH + 2, PLAYHEAD_RGB, perfNow, isPlaying, activeStrikeCount);

  const safeCols = Math.max(2, cols);
  const safeRows = Math.max(2, rows);
  const gridTop = cardY + 21;
  const gridH = Math.max(20, cardH - 27);
  const padX = 14;
  const innerW = Math.max(16, SKY_CARD_W - padX * 2);
  const stepX = innerW / (safeCols - 1);
  const stepY = gridH / (safeRows - 1);

  // Sky Music Nightly multi-card horizontal sustain bridges connecting held notes across columns
  const activeLayerObj = layers[activeLayerIdx];
  if (activeLayerObj && Array.isArray(activeLayerObj.notes)) {
    ctx.save();
    for (let ni = 0; ni < activeLayerObj.notes.length; ni++) {
      const n = activeLayerObj.notes[ni];
      const span = Math.max(1, n.holdCols || 1);
      if (span < 2) continue;
      const endC = n.col + span - 1;
      if (endC < firstVis || n.col > lastVis) continue;
      const kCol = n.key % cols;
      const kRow = Math.floor(n.key / cols);
      const x1 = n.col * SKY_CARD_STRIDE - skyScrollX + padX + kCol * stepX;
      const x2 = endC * SKY_CARD_STRIDE - skyScrollX + padX + kCol * stepX;
      const gy = gridTop + kRow * stepY;
      const isStrikingSpan = isPlaying && playheadCol !== null && playheadCol >= n.col && playheadCol <= n.col + span;
      ctx.beginPath();
      ctx.moveTo(x1, gy);
      ctx.lineTo(x2, gy);
      ctx.strokeStyle = rgba(activeRgb, isStrikingSpan ? 0.95 : 0.66);
      ctx.lineWidth = isStrikingSpan ? 3.2 : 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  for (let c = firstVis; c <= Math.min(numCols - 1, lastVis); c++) {
    const x = c * SKY_CARD_STRIDE - skyScrollX;
    if (x + SKY_CARD_W < -4 || x > width + 4) continue;

    // Subtle measure divider bar before every 4th column (Sky Nightly beat grouping)
    if (c > 0 && c % 4 === 0) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.62)';
      ctx.fillRect(x - SKY_CARD_GAP * 0.5 - 0.5, cardY + 2, 2, cardH - 4);
    }

    const isSelected = hasSel && c >= sMin && c <= sMax;
    const isStriking = isPlaying && playheadCol !== null && Math.floor(playheadCol) === c;
    const isCursor = !isPlaying && c === cursorCol;
    const isActiveCard = isStriking || isCursor;
    const isBp = bpSet.has(c) && c > 0;
    const tc = [0, 1, 2, 3].includes(colTempos[c]) ? colTempos[c] : 0;

    // Card frame
    ctx.save();
    roundRect(ctx, x, cardY, SKY_CARD_W, cardH, 10);
    if (isActiveCard) {
      ctx.fillStyle = rgba(activeRgb, isStriking ? 0.38 : 0.29);
      ctx.fill();
      ctx.strokeStyle = isStriking ? rgba(PLAYHEAD_RGB, 0.96) : rgba(activeRgb, 0.92);
      ctx.lineWidth = 2.4;
      ctx.stroke();
    } else if (isSelected) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.16);
      ctx.fill();
      ctx.strokeStyle = rgba(ACCENT_RGB, 0.72);
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.42)';
      ctx.fill();
      ctx.strokeStyle = isBp ? rgba(FLAG_RGB, 0.92) : 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = isBp ? 2 : 1;
      ctx.stroke();
    }
    ctx.restore();

    // Card top row: column number + breakpoint flag + tempo pill
    ctx.fillStyle = isActiveCard ? '#f8fafc' : 'rgba(203, 213, 225, 0.93)';
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`#${c + 1}`, x + 7, cardY + 5, 44);

    if (isBp) {
      ctx.fillStyle = rgba(FLAG_RGB, 0.95);
      ctx.beginPath();
      ctx.moveTo(x + 54, cardY + 5);
      ctx.lineTo(x + 61, cardY + 8.5);
      ctx.lineTo(x + 54, cardY + 12);
      ctx.closePath();
      ctx.fill();
    }

    const tRgb = TEMPO_RGB[tc];
    const tpW = 24;
    const tpH = 13;
    const tpX = x + SKY_CARD_W - tpW - 5;
    const tpY = cardY + 4;
    roundRect(ctx, tpX, tpY, tpW, tpH, 4);
    ctx.fillStyle = rgba(tRgb, tc === 0 ? 0.18 : 0.28);
    ctx.fill();
    ctx.fillStyle = tc === 0 ? '#e2e8f0' : rgba(tRgb, 1);
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(TEMPO_LABELS[tc], tpX + tpW * 0.5, tpY + tpH * 0.5 + 0.5);

    // Inner mini Sky grid (3x5 or adapted shape)
    const glyphR = Math.max(3.6, Math.min(stepX, stepY) * 0.34);

    const activeNotesHere = activeColMap.get(c) || [];
    const ghostNotesHere = ghostColMap.get(c) || [];

    for (let k = 0; k < keyCount; k++) {
      const col = k % cols;
      const row = Math.floor(k / cols);
      const gx = x + padX + col * stepX;
      const gy = gridTop + row * stepY;

      const hitActive = activeNotesHere.find((item) => item.key === k);
      if (hitActive) {
        const shape = keyCount === 15 ? (KEY_SHAPES[k] || 'circle') : (k === 0 ? 'root' : (k % 2 ? 'diamond' : 'circle'));
        if (hitActive.isHead) {
          drawTinySkyGlyph(ctx, shape, gx, gy, glyphR, rgba(activeRgb, 0.98));
        } else {
          // Sustained continuation dot
          ctx.beginPath();
          ctx.arc(gx, gy, glyphR * 0.65, 0, Math.PI * 2);
          ctx.fillStyle = rgba(activeRgb, 0.65);
          ctx.fill();
          ctx.strokeStyle = rgba(activeRgb, 1);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else {
        const ghost = ghostNotesHere.find((g) => g.key === k);
        if (ghost) {
          ctx.beginPath();
          ctx.arc(gx, gy, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = rgba(ghost.rgb, 0.34);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(gx, gy, 1.4, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
          ctx.fill();
        }
      }
    }

    // Sustain span badge if any active head note here holds >= 2 columns
    let maxHoldHere = 1;
    for (let i = 0; i < activeNotesHere.length; i++) {
      if (activeNotesHere[i].isHead && activeNotesHere[i].holdCols > maxHoldHere) {
        maxHoldHere = activeNotesHere[i].holdCols;
      }
    }
    if (maxHoldHere >= 2) {
      ctx.fillStyle = rgba(activeRgb, 0.95);
      ctx.font = '600 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`x${maxHoldHere}`, x + SKY_CARD_W - 2, cardY + cardH + 13, 29);
    }

    // Timestamp under card
    const tSec = (colTimesMs?.[c] ?? (doc.gridOrigin + c)) / 1000;
    ctx.fillStyle = isActiveCard ? '#f8fafc' : 'rgba(203, 213, 225, 0.92)';
    ctx.font = `${isActiveCard ? '600 ' : ''}10px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${tSec.toFixed(2)}s`, x + (maxHoldHere >= 2 ? 36 : SKY_CARD_W * 0.5), cardY + cardH + 3, 68);
  }

  // Trailing "+ Thêm cột" card
  const addX = numCols * SKY_CARD_STRIDE - skyScrollX;
  if (!editLocked && addX < width + 10 && addX + SKY_CARD_W > -10) {
    ctx.save();
    roundRect(ctx, addX, cardY, SKY_CARD_W * 0.78, cardH, 10);
    ctx.fillStyle = 'rgba(15, 23, 44, 0.28)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.85)';
    ctx.font = '600 12px var(--font-sans), system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('composer.add8Cols'), addX + SKY_CARD_W * 0.39, cardY + cardH * 0.5);
    ctx.restore();
  }

  // Render living strike sparks
  if (fxPool) {
    fxPool.render(ctx);
  }

  // Top draggable fixed playhead marker pill
  const handleW = 20;
  const handleH = 12;
  ctx.save();
  roundRect(ctx, anchorX - handleW * 0.5, 2, handleW, handleH, 4);
  ctx.fillStyle = rgba(PLAYHEAD_RGB, isPlaying ? 0.96 : 0.84);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(anchorX - 4, handleH + 1);
  ctx.lineTo(anchorX + 4, handleH + 1);
  ctx.lineTo(anchorX, handleH + 5.5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#041122';
  ctx.fillRect(anchorX - 3.5, 5, 1.5, 6);
  ctx.fillRect(anchorX - 0.75, 5, 1.5, 6);
  ctx.fillRect(anchorX + 2, 5, 1.5, 6);
  ctx.restore();
}

export function hitTestComposerSkyStrip(canvas, skyScrollX, anchorRatio, clientX, clientY, numCols) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    return { zone: 'none', col: -1 };
  }

  const anchorX = Math.round(clampAnchorRatio(anchorRatio) * rect.width);
  if (y <= TOP_BAR_H + 3 && Math.abs(x - anchorX) <= 14) {
    return { zone: 'playheadHandle', col: -1 };
  }

  const contentX = x + skyScrollX;
  const rawIdx = Math.floor(contentX / SKY_CARD_STRIDE);
  const offsetInSlot = contentX - rawIdx * SKY_CARD_STRIDE;

  if (rawIdx === numCols && offsetInSlot >= 0 && offsetInSlot <= SKY_CARD_W * 0.78) {
    return { zone: 'append', col: numCols };
  }

  if (rawIdx >= 0 && rawIdx < numCols && offsetInSlot >= 0 && offsetInSlot <= SKY_CARD_W) {
    // Tempo pill hit area at top-right of card
    if (y >= TOP_BAR_H && y <= TOP_BAR_H + 22 && offsetInSlot >= SKY_CARD_W - 32) {
      return { zone: 'tempo', col: rawIdx };
    }
    return { zone: 'card', col: rawIdx };
  }

  return { zone: 'none', col: -1 };
}
