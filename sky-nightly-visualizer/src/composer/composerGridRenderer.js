/**
 * Multi-track Sequencer Grid Canvas Renderer for Sky Nightly v5 Sheet Studio.
 * Zero getBoundingClientRect() and zero hex parsing inside renderComposerGrid() (60fps safe).
 */

import { KEY_SHAPES, QWERTY_LABELS } from '../config/skyConstants.js';
import { getLayerColorEntry, rgba } from '../config/palette.js';
import { canvasManager } from '../renderer/canvasManager.js';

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

export function getMaxScrollX(canvas, numCols) {
  const prep = canvasManager.prepareCanvas(canvas);
  const viewW = prep ? prep.width : (canvas?.clientWidth || 600);
  const bodyW = Math.max(1, viewW - COMPOSER_LEGEND_W);
  const totalW = numCols * COMPOSER_COL_W;
  return Math.max(0, totalW - bodyW + COMPOSER_COL_W);
}

/**
 * Render the interactive multi-track sheet grid canvas.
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
    hoverCell = null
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

  ctx.clearRect(0, 0, width, height);

  // Determine visible column slice
  const firstVisCol = Math.max(0, Math.floor(scrollX / COMPOSER_COL_W));
  const lastVisCol = Math.min(numCols - 1, Math.ceil((scrollX + bodyW) / COMPOSER_COL_W));

  const hasSel = selStart !== null && selEnd !== null;
  const sMin = hasSel ? Math.min(selStart, selEnd) : -1;
  const sMax = hasSel ? Math.max(selStart, selEnd) : -1;

  // 1. Grid Body (clipped to right of sticky legend, below header)
  ctx.save();
  ctx.beginPath();
  ctx.rect(bodyX, bodyY, bodyW, bodyH);
  ctx.clip();

  // Horizontal row bands (row 0 = highest keyCount - 1, row keyCount-1 = key 0)
  for (let r = 0; r < keyCount; r++) {
    const keyIdx = keyCount - 1 - r;
    const ry = bodyY + r * rowH;
    const isRoot = keyCount === 15 ? (keyIdx === 0 || keyIdx === 7 || keyIdx === 14) : keyIdx === 0;
    if (isRoot) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.055);
      ctx.fillRect(bodyX, ry, bodyW, rowH);
    } else if (r % 2 === 1) {
      ctx.fillStyle = 'rgba(15, 23, 44, 0.28)';
      ctx.fillRect(bodyX, ry, bodyW, rowH);
    }
    ctx.fillStyle = rgba(SLATE_RGB, isRoot ? 0.16 : 0.08);
    ctx.fillRect(bodyX, ry + rowH - 1, bodyW, 1);
  }

  // Vertical column backgrounds & gridlines
  for (let c = firstVisCol; c <= lastVisCol; c++) {
    const cx = bodyX + c * COMPOSER_COL_W - scrollX;
    if (hasSel && c >= sMin && c <= sMax) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.14);
      ctx.fillRect(cx, bodyY, COMPOSER_COL_W, bodyH);
    }
    if (c === cursorCol) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.11);
      ctx.fillRect(cx, bodyY, COMPOSER_COL_W, bodyH);
    }
    const isMeasure = c % 4 === 0;
    const isBp = bpSet.has(c) && c > 0;
    ctx.fillStyle = isBp
      ? rgba(FLAG_RGB, 0.42)
      : rgba(SLATE_RGB, isMeasure ? 0.22 : 0.09);
    ctx.fillRect(cx, bodyY, isBp ? 1.5 : 1, bodyH);
  }

  // Hover preview cell
  if (hoverCell && hoverCell.col >= 0 && hoverCell.col < numCols && hoverCell.key >= 0 && hoverCell.key < keyCount) {
    const hx = bodyX + hoverCell.col * COMPOSER_COL_W - scrollX;
    const hr = keyCount - 1 - hoverCell.key;
    const hy = bodyY + hr * rowH;
    ctx.fillStyle = rgba(ACCENT_RGB, 0.09);
    ctx.fillRect(hx + 1, hy + 1, COMPOSER_COL_W - 2, rowH - 2);
  }

  // Ghost notes from other visible layers
  for (let li = 0; li < layers.length; li++) {
    if (li === activeLayerIdx) continue;
    const layer = layers[li];
    if (!layer || layer.visible === false || !Array.isArray(layer.notes)) continue;
    const color = getLayerColorEntry(li).rgb;
    const ghostPadY = Math.max(3, rowH * 0.28);
    const ghostH = Math.max(4, rowH - ghostPadY * 2);

    ctx.fillStyle = rgba(color, layer.muted ? 0.12 : 0.26);
    for (let ni = 0; ni < layer.notes.length; ni++) {
      const n = layer.notes[ni];
      if (n.key < 0 || n.key >= keyCount) continue;
      const endCol = n.col + (n.holdCols || 1) - 1;
      if (endCol < firstVisCol || n.col > lastVisCol) continue;
      const nx = bodyX + n.col * COMPOSER_COL_W - scrollX + 4;
      const nw = Math.max(10, (n.holdCols || 1) * COMPOSER_COL_W - 8);
      const nr = keyCount - 1 - n.key;
      const ny = bodyY + nr * rowH + ghostPadY;
      roundRect(ctx, nx, ny, nw, ghostH, Math.min(4, ghostH * 0.45));
      ctx.fill();
    }
  }

  // Active layer notes & sustain spans
  const activeLayer = layers[activeLayerIdx];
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
      const isAtCursor = cursorCol >= n.col && cursorCol <= endCol;

      if (span >= 2) {
        // Continuous sustain ribbon
        roundRect(ctx, nx, ny, nw, noteH, rad);
        ctx.fillStyle = rgba(rgb, isAtCursor ? 0.38 : 0.28);
        ctx.fill();
        ctx.strokeStyle = rgba(rgb, isAtCursor ? 0.92 : 0.68);
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Brighter onset head covering the first column
        const headW = COMPOSER_COL_W - notePadX * 2;
        roundRect(ctx, nx, ny, headW, noteH, rad);
        ctx.fillStyle = rgba(rgb, isAtCursor ? 0.56 : 0.42);
        ctx.fill();

        // Right-edge drag handle tick
        const handleX = nx + nw - 5;
        const handleH = Math.max(6, noteH * 0.52);
        roundRect(ctx, handleX, ny + (noteH - handleH) * 0.5, 2.5, handleH, 1.25);
        ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.fill();

        // Hold length tag when wide enough
        if (span >= 2 && noteH >= 15) {
          ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
          ctx.font = '600 9.5px var(--font-mono), monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${span}`, nx + nw - 8, ny + noteH * 0.5 + 0.5);
        }
      } else {
        roundRect(ctx, nx, ny, nw, noteH, rad);
        ctx.fillStyle = rgba(rgb, isAtCursor ? 0.54 : 0.34);
        ctx.fill();
        ctx.strokeStyle = rgba(rgb, isAtCursor ? 0.96 : 0.78);
        ctx.lineWidth = isAtCursor ? 1.5 : 1.2;
        ctx.stroke();
      }

      // Authentic Sky symbol centered inside onset column
      const symCx = nx + (COMPOSER_COL_W - notePadX * 2) * 0.5;
      const symCy = ny + noteH * 0.5;
      const shape = getShapeForKey(n.key, keyCount);
      drawMiniSkySymbol(ctx, shape, symCx, symCy, symR, 'rgba(248, 250, 252, 0.94)', null, 1.35);
    }
  }

  // Cursor column outline
  if (cursorCol >= firstVisCol && cursorCol <= lastVisCol) {
    const cx = bodyX + cursorCol * COMPOSER_COL_W - scrollX;
    ctx.strokeStyle = rgba(ACCENT_RGB, 0.55);
    ctx.lineWidth = 1.5;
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

  // Playback playhead
  if (playheadCol !== null && Number.isFinite(playheadCol)) {
    const px = bodyX + playheadCol * COMPOSER_COL_W - scrollX;
    if (px >= bodyX - 4 && px <= width + 4) {
      ctx.fillStyle = rgba(PLAYHEAD_RGB, 0.95);
      ctx.fillRect(px - 1, bodyY, 2, bodyH);
    }
  }

  ctx.restore();

  // 2. Sticky Top Ruler + Tempo Changer Strip
  ctx.save();
  ctx.beginPath();
  ctx.rect(bodyX, 0, bodyW, COMPOSER_HEADER_H);
  ctx.clip();

  ctx.fillStyle = 'rgba(11, 18, 36, 0.95)';
  ctx.fillRect(bodyX, 0, bodyW, COMPOSER_HEADER_H);

  for (let c = firstVisCol; c <= lastVisCol; c++) {
    const cx = bodyX + c * COMPOSER_COL_W - scrollX;
    const isMeasure = c % 4 === 0;
    const isCursor = c === cursorCol;
    const isBp = bpSet.has(c) && c > 0;

    if (isCursor) {
      ctx.fillStyle = rgba(ACCENT_RGB, 0.22);
      ctx.fillRect(cx, 0, COMPOSER_COL_W, COMPOSER_RULER_H);
    }

    ctx.fillStyle = rgba(SLATE_RGB, isMeasure ? 0.28 : 0.1);
    ctx.fillRect(cx, 0, 1, COMPOSER_HEADER_H);

    // Column index (1-based on measure boundaries or cursor)
    if (isMeasure || isCursor) {
      ctx.fillStyle = isCursor ? '#f8fafc' : 'rgba(148, 163, 184, 0.86)';
      ctx.font = isCursor ? '600 10px var(--font-mono), monospace' : '500 10px var(--font-mono), monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(c + 1), cx + COMPOSER_COL_W * 0.5, COMPOSER_RULER_H * 0.52);
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.fillRect(cx + COMPOSER_COL_W * 0.5 - 1, COMPOSER_RULER_H * 0.5 - 1, 2, 2);
    }

    // Breakpoint flag triangle
    if (isBp) {
      ctx.fillStyle = rgba(FLAG_RGB, 0.95);
      ctx.beginPath();
      ctx.moveTo(cx + 2, 3);
      ctx.lineTo(cx + 9, 6.5);
      ctx.lineTo(cx + 2, 10);
      ctx.closePath();
      ctx.fill();
    }

    // Bottom tempo changer pill
    const tc = [0, 1, 2, 3].includes(colTempos[c]) ? colTempos[c] : 0;
    const tRgb = TEMPO_RGB[tc];
    const pillX = cx + 3;
    const pillY = COMPOSER_RULER_H + 2;
    const pillW = COMPOSER_COL_W - 6;
    const pillH = COMPOSER_TEMPO_H - 4;
    roundRect(ctx, pillX, pillY, pillW, pillH, 4);
    ctx.fillStyle = rgba(tRgb, tc === 0 ? 0.08 : 0.22);
    ctx.fill();
    if (tc > 0) {
      ctx.strokeStyle = rgba(tRgb, 0.5);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = rgba(tRgb, tc === 0 ? 0.65 : 0.98);
    ctx.font = '600 9px var(--font-mono), monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(TEMPO_LABELS[tc], cx + COMPOSER_COL_W * 0.5, pillY + pillH * 0.5 + 0.5);
  }

  // Playhead cap on ruler
  if (playheadCol !== null && Number.isFinite(playheadCol)) {
    const px = bodyX + playheadCol * COMPOSER_COL_W - scrollX;
    ctx.fillStyle = rgba(PLAYHEAD_RGB, 0.98);
    ctx.beginPath();
    ctx.moveTo(px - 5, 0);
    ctx.lineTo(px + 5, 0);
    ctx.lineTo(px, 8);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = rgba(SLATE_RGB, 0.2);
  ctx.fillRect(bodyX, COMPOSER_RULER_H - 1, bodyW, 1);
  ctx.fillRect(bodyX, COMPOSER_HEADER_H - 1, bodyW, 1);
  ctx.restore();

  // 3. Sticky Left Key Legend
  ctx.fillStyle = 'rgba(11, 18, 36, 0.96)';
  ctx.fillRect(0, 0, COMPOSER_LEGEND_W, height);

  // Corner header label
  ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
  ctx.font = '600 9.5px var(--font-mono), monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Cột', COMPOSER_LEGEND_W * 0.5, COMPOSER_RULER_H * 0.5);
  ctx.fillText('Nhịp', COMPOSER_LEGEND_W * 0.5, COMPOSER_RULER_H + COMPOSER_TEMPO_H * 0.5);

  const legendSymR = Math.max(4, Math.min(7.5, rowH * 0.3));
  for (let r = 0; r < keyCount; r++) {
    const keyIdx = keyCount - 1 - r;
    const ry = bodyY + r * rowH;
    const isHovered = hoverCell && hoverCell.key === keyIdx;
    const isRoot = keyCount === 15 ? (keyIdx === 0 || keyIdx === 7 || keyIdx === 14) : keyIdx === 0;
    if (isHovered) {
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
      isRoot ? rgba(ACCENT_RGB, 0.9) : 'rgba(203, 213, 225, 0.62)',
      null,
      1.25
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
 * Hit-test pointer coordinates against the composer grid canvas.
 * Only invoked on pointer events (never inside the 60fps RAF loop).
 */
export function hitTestComposerGrid(canvas, scrollX, clientX, clientY, keyCount, numCols, activeNotes = []) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const bodyH = Math.max(1, rect.height - COMPOSER_HEADER_H);
  const rowH = bodyH / Math.max(1, keyCount);

  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    return { zone: 'none', col: -1, key: -1, isHoldRightEdge: false, hitNote: null };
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
