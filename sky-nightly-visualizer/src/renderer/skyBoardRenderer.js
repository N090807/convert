/**
 * 3x5 / 2x4 / 2x3 / 2x2 Sky Keyboard Canvas Renderer:
 * Geometric symbols, merged layer markers, hold progress arc + vibrato ripple,
 * approach double-ring, QWERTY key hints, Practice Wait-for-Note gold guides & hit sparkles.
 */

import { KEY_SHAPES, QWERTY_LABELS } from '../config/skyConstants.js';
import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';
import { canvasManager } from './canvasManager.js';

export function resolveBoardGridLayout(shape, adaptBoardShape, maxKeyUsed = 0, mergedMode = false) {
  if (mergedMode || !adaptBoardShape) {
    return { cols: 5, rows: 3, keyCount: 15 };
  }
  if (shape === '2x2' && maxKeyUsed < 4) {
    return { cols: 2, rows: 2, keyCount: 4 };
  }
  if (shape === '2x3' && maxKeyUsed < 6) {
    return { cols: 3, rows: 2, keyCount: 6 };
  }
  if (shape === '2x4' && maxKeyUsed < 8) {
    return { cols: 4, rows: 2, keyCount: 8 };
  }
  return { cols: 5, rows: 3, keyCount: 15 };
}

export function computeGridMetrics(width, height, cols = 5, rows = 3) {
  const pad = Math.max(6, Math.min(width, height) * 0.04);
  const gap = Math.max(5, Math.min(width, height) * 0.032);
  const availW = width - pad * 2 - gap * (cols - 1);
  const availH = height - pad * 2 - gap * (rows - 1);
  const cell = Math.max(12, Math.min(availW / cols, availH / rows));
  const gridW = cell * cols + gap * (cols - 1);
  const gridH = cell * rows + gap * (rows - 1);
  const offsetX = (width - gridW) / 2;
  const offsetY = (height - gridH) / 2;
  return { cell, gap, offsetX, offsetY, cols, rows };
}

export function hitTestSkyKey(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const cols = Number(canvas.dataset.cols) || 5;
  const rows = Number(canvas.dataset.rows) || 3;
  const keyCount = Number(canvas.dataset.keyCount) || 15;
  const { cell, gap, offsetX, offsetY } = computeGridMetrics(rect.width, rect.height, cols, rows);

  for (let k = 0; k < keyCount; k++) {
    const row = Math.floor(k / cols);
    const col = k % cols;
    const kx = offsetX + col * (cell + gap);
    const ky = offsetY + row * (cell + gap);
    if (x >= kx && x <= kx + cell && y >= ky && y <= ky + cell) {
      return k;
    }
  }
  return -1;
}

export function drawLayerIconBadgeSVG(iconType) {
  if (iconType === 'line') {
    return `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="2.5" y1="5.5" x2="13.5" y2="5.5"/><line x1="2.5" y1="10.5" x2="13.5" y2="10.5"/></svg>`;
  }
  if (iconType === 'circle') {
    return `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/></svg>`;
  }
  return `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/></svg>`;
}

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

function drawSkySymbol(ctx, shape, cx, cy, r, strokeStyle, fillRgba, lineWidth) {
  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shape === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();

    const ir = r * 0.44;
    ctx.beginPath();
    ctx.moveTo(cx, cy - ir);
    ctx.lineTo(cx + ir, cy);
    ctx.lineTo(cx, cy + ir);
    ctx.lineTo(cx - ir, cy);
    ctx.closePath();
    ctx.stroke();
  } else if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    const outer = r * 1.04;
    const inner = r * 0.38;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 - Math.PI / 2;
      const rad = i % 2 === 0 ? outer : inner;
      const x = cx + Math.cos(ang) * rad;
      const y = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderSkyBoardToContext(ctx, width, height, options) {
  const {
    notesWindow,
    showApproach,
    approachWindowMs,
    hitFadeMs,
    mergedMode,
    singleLayerColor,
    singleLayerRgb,
    manualFlashes,
    liveHolds,
    globalSustain,
    showKeyLabels = false,
    boardShape = '3x5',
    adaptBoardShape = false,
    maxKeyUsed = 0,
    waitingKeys = null,
    particlesEnabled = false,
    nowPerf = performance.now()
  } = options;

  const { cols, rows, keyCount } = resolveBoardGridLayout(boardShape, adaptBoardShape, maxKeyUsed, mergedMode);
  const { cell, gap, offsetX, offsetY } = computeGridMetrics(width, height, cols, rows);
  const radius = cell * 0.22;

  const approaches = Array.from({ length: keyCount }, () => []);
  const hits = Array.from({ length: keyCount }, () => []);
  const holds = Array.from({ length: keyCount }, () => []);

  for (let i = 0; i < notesWindow.length; i++) {
    const item = notesWindow[i];
    const k = item.note.key;
    if (k < 0 || k >= keyCount) continue;
    const layerSustains = globalSustain && item.layer.sustainEnabled;
    const isHeldNote = layerSustains && item.note.isHeld && item.note.durationMs >= 150;

    if (item.dtMs > 0 && item.dtMs <= approachWindowMs) {
      approaches[k].push({ ...item, isHeldNote });
    } else if (item.dtMs <= 0) {
      const elapsedMs = -item.dtMs;
      if (isHeldNote && elapsedMs <= item.note.durationMs) {
        const progress = Math.max(0, Math.min(1, elapsedMs / item.note.durationMs));
        holds[k].push({
          progress,
          elapsedMs,
          isLive: false,
          layer: item.layer
        });
      }
      if (elapsedMs <= hitFadeMs) {
        hits[k].push(item);
      }
    }
  }

  if (manualFlashes && manualFlashes.size > 0) {
    for (const [k, flash] of manualFlashes.entries()) {
      if (k < 0 || k >= keyCount) continue;
      const age = nowPerf - flash.startPerf;
      if (age > hitFadeMs) {
        manualFlashes.delete(k);
      } else {
        hits[k].push({
          dtMs: -age,
          layer: { color: flash.color, rgb: flash.rgb, icon: flash.icon || 'border', index: -1 }
        });
      }
    }
  }

  if (liveHolds && liveHolds.size > 0) {
    for (const [k, lh] of liveHolds.entries()) {
      if (k < 0 || k >= keyCount) continue;
      holds[k].push({
        progress: -1,
        elapsedMs: nowPerf - lh.startPerf,
        isLive: true,
        layer: { color: lh.color, rgb: lh.rgb, icon: lh.icon || 'border', index: -2 }
      });
    }
  }

  const defaultColor = singleLayerColor || '#7dd3fc';
  const defaultRgb = singleLayerRgb || DEFAULT_ACCENT_RGB;
  const waitingSet = waitingKeys && waitingKeys.length > 0 ? new Set(waitingKeys) : null;

  for (let k = 0; k < keyCount; k++) {
    const row = Math.floor(k / cols);
    const col = k % cols;
    const x = offsetX + col * (cell + gap);
    const y = offsetY + row * (cell + gap);
    const cx = x + cell / 2;
    const cy = y + cell / 2;

    const keyHits = hits[k];
    const keyHolds = holds[k];
    const keyApproaches = approaches[k];
    const isWaitingTarget = Boolean(waitingSet && waitingSet.has(k));

    let maxIntensity = 0;
    let primaryColor = defaultColor;
    let primaryRgb = defaultRgb;

    for (let h = 0; h < keyHits.length; h++) {
      const p = 1 - Math.abs(keyHits[h].dtMs) / hitFadeMs;
      const eased = p * p;
      if (eased >= maxIntensity) {
        maxIntensity = eased;
        primaryColor = keyHits[h].layer.color;
        primaryRgb = keyHits[h].layer.rgb || defaultRgb;
      }
    }

    let isHolding = false;
    if (keyHolds.length > 0) {
      isHolding = true;
      const pulse = 0.78 + 0.16 * Math.sin(nowPerf * 0.012);
      if (pulse > maxIntensity) {
        maxIntensity = pulse;
        primaryColor = keyHolds[0].layer.color;
        primaryRgb = keyHolds[0].layer.rgb || defaultRgb;
      }
    }

    const scale = 1 + maxIntensity * (isHolding ? 0.045 : 0.055);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);

    // Base tile
    roundRectPath(ctx, x, y, cell, cell, radius);
    if (maxIntensity > 0.01) {
      const grad = ctx.createRadialGradient(cx, cy, cell * 0.05, cx, cy, cell * 0.74);
      grad.addColorStop(0, rgba(primaryRgb, (isHolding ? 0.62 : 0.52) * maxIntensity));
      grad.addColorStop(1, rgba(primaryRgb, (isHolding ? 0.22 : 0.14) * maxIntensity));
      ctx.fillStyle = grad;
      ctx.fill();
    } else if (isWaitingTarget) {
      ctx.fillStyle = 'rgba(253, 224, 71, 0.22)';
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(15, 24, 48, 0.86)';
      ctx.fill();
    }

    // Tile border
    if (isWaitingTarget) {
      const waitPulse = 0.65 + 0.35 * Math.sin(nowPerf * 0.01);
      ctx.lineWidth = Math.max(2.2, cell * 0.055);
      ctx.strokeStyle = `rgba(253, 224, 71, ${waitPulse})`;
    } else {
      ctx.lineWidth = maxIntensity > 0.05 ? Math.max(1.6, cell * 0.045) : 1.1;
      ctx.strokeStyle = maxIntensity > 0.05
        ? rgba(primaryRgb, 0.4 + 0.6 * maxIntensity)
        : 'rgba(148, 163, 184, 0.22)';
    }
    ctx.stroke();

    // Sky geometric symbol
    const symRadius = cell * 0.28;
    const shapeIdx = k < KEY_SHAPES.length ? k : (k % KEY_SHAPES.length);
    const symColor = maxIntensity > 0.08
      ? primaryColor
      : isWaitingTarget
        ? '#fde047'
        : (KEY_SHAPES[shapeIdx] === 'root' ? 'rgba(226, 232, 240, 0.78)' : 'rgba(148, 163, 184, 0.45)');
    const fillRgba = maxIntensity > 0.08 ? rgba(primaryRgb, 0.35 * maxIntensity) : null;
    drawSkySymbol(
      ctx,
      KEY_SHAPES[shapeIdx],
      cx,
      cy,
      symRadius,
      symColor,
      fillRgba,
      Math.max(1.3, cell * 0.036)
    );

    if (showKeyLabels && k < QWERTY_LABELS.length) {
      ctx.save();
      ctx.font = `600 ${Math.max(9, Math.round(cell * 0.18))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = maxIntensity > 0.12
        ? 'rgba(248, 250, 252, 0.92)'
        : 'rgba(148, 163, 184, 0.56)';
      ctx.fillText(QWERTY_LABELS[k], x + cell - cell * 0.1, y + cell - cell * 0.07);
      ctx.restore();
    }

    if (mergedMode && (keyHits.length > 0 || keyHolds.length > 0)) {
      const seenLayers = new Set();
      let badgeIdx = 0;
      const combined = [
        ...keyHolds.map((h) => ({ layer: h.layer, p: 0.95 })),
        ...keyHits.map((h) => ({ layer: h.layer, p: Math.max(0, 1 - Math.abs(h.dtMs) / hitFadeMs) }))
      ];
      for (let c = 0; c < combined.length; c++) {
        const hitLayer = combined[c].layer;
        if (seenLayers.has(hitLayer.index)) continue;
        seenLayers.add(hitLayer.index);
        const p = combined[c].p;
        const colRgb = hitLayer.rgb || defaultRgb;

        ctx.save();
        ctx.strokeStyle = rgba(colRgb, 0.92 * p);
        ctx.fillStyle = rgba(colRgb, 0.92 * p);
        if (hitLayer.icon === 'border') {
          const inset = 3 + badgeIdx * 2.5;
          roundRectPath(ctx, x + inset, y + inset, cell - inset * 2, cell - inset * 2, Math.max(4, radius - inset));
          ctx.lineWidth = Math.max(2, cell * 0.045);
          ctx.stroke();
        } else if (hitLayer.icon === 'line') {
          const barW = cell * 0.54;
          const barY = y + cell - 6 - badgeIdx * 4;
          ctx.lineWidth = Math.max(2.5, cell * 0.055);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx - barW / 2, barY);
          ctx.lineTo(cx + barW / 2, barY);
          ctx.stroke();
        } else if (hitLayer.icon === 'circle') {
          const dotR = Math.max(3.2, cell * 0.068);
          const dotX = x + cell - 8 - badgeIdx * (dotR * 2.3);
          const dotY = y + 8;
          ctx.beginPath();
          ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        badgeIdx++;
      }
    }

    ctx.restore();

    // Starlight Hit/Sustain Sparkle Dots around active keys (deterministic zero-GC orbit)
    if (particlesEnabled && maxIntensity > 0.25) {
      const sparkCount = isHolding ? 4 : 3;
      ctx.save();
      for (let sp = 0; sp < sparkCount; sp++) {
        const phase = nowPerf * 0.004 + k * 1.7 + sp * ((Math.PI * 2) / sparkCount);
        const dist = cell * (0.42 + 0.18 * (1 - maxIntensity) + 0.08 * Math.sin(phase * 1.5));
        const sx = cx + Math.cos(phase) * dist;
        const sy = cy + Math.sin(phase) * dist - (isHolding ? 0 : (1 - maxIntensity) * cell * 0.22);
        const sr = Math.max(1.4, cell * 0.036 * maxIntensity);
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fillStyle = rgba(primaryRgb, 0.78 * maxIntensity);
        ctx.fill();
      }
      ctx.restore();
    }

    // Hold Progress Arc + Vibrato Wave
    if (keyHolds.length > 0) {
      for (let hi = 0; hi < keyHolds.length; hi++) {
        const hold = keyHolds[hi];
        const arcR = cell * (0.43 - hi * 0.05);
        const colr = hold.layer.color;
        const colRgb = hold.layer.rgb || defaultRgb;

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, arcR, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(colRgb, 0.22);
        ctx.lineWidth = Math.max(2.2, cell * 0.055);
        ctx.stroke();

        ctx.beginPath();
        if (hold.isLive) {
          const spin = (nowPerf * 0.004) % (Math.PI * 2);
          ctx.arc(cx, cy, arcR, spin, spin + Math.PI * 1.45);
        } else {
          const startAng = -Math.PI / 2;
          const endAng = startAng + Math.PI * 2 * hold.progress;
          ctx.arc(cx, cy, arcR, startAng, endAng);
        }
        ctx.strokeStyle = rgba(colRgb, 0.96);
        ctx.lineWidth = Math.max(2.6, cell * 0.062);
        ctx.lineCap = 'round';
        ctx.shadowColor = colr;
        ctx.shadowBlur = 8;
        ctx.stroke();
        ctx.shadowBlur = 0;

        const waveCycle = (hold.elapsedMs % 620) / 620;
        const waveR = cell * (0.38 + waveCycle * 0.34);
        const waveAlpha = (1 - waveCycle) * 0.42;
        ctx.beginPath();
        ctx.arc(cx, cy, waveR, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(colRgb, waveAlpha);
        ctx.lineWidth = Math.max(1.2, cell * 0.028);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Expanding Hit Ripple
    for (let h = 0; h < keyHits.length; h++) {
      const progress = Math.abs(keyHits[h].dtMs) / hitFadeMs;
      if (progress < 0 || progress > 1) continue;
      const ripRadius = cell * (0.36 + progress * 0.42);
      const alpha = (1 - progress) * (1 - progress) * 0.72;
      const hitRgb = keyHits[h].layer.rgb || defaultRgb;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, ripRadius, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(hitRgb, alpha);
      ctx.lineWidth = Math.max(1.4, cell * 0.04 * (1 - progress * 0.5));
      ctx.stroke();
      ctx.restore();
    }

    // Approach Circles
    if (showApproach && keyApproaches.length > 0) {
      for (let a = 0; a < keyApproaches.length; a++) {
        const ap = keyApproaches[a];
        const ratio = ap.dtMs / approachWindowMs;
        const startR = cell * 0.66;
        const endR = cell * 0.34;
        const currR = endR + (startR - endR) * ratio;
        const alpha = (1 - ratio) * 0.85 + 0.1;
        const apRgb = ap.layer.rgb || defaultRgb;

        ctx.save();
        ctx.strokeStyle = rgba(apRgb, alpha);
        ctx.lineWidth = Math.max(1.5, cell * 0.036);
        if (mergedMode && ap.layer.icon === 'line') {
          ctx.setLineDash([Math.max(4, cell * 0.09), Math.max(3, cell * 0.06)]);
        } else if (mergedMode && ap.layer.icon === 'border') {
          const s = currR * 1.7;
          roundRectPath(ctx, cx - s / 2, cy - s / 2, s, s, s * 0.24);
          ctx.stroke();
          if (ap.isHeldNote) {
            const s2 = s + Math.max(5, cell * 0.11);
            ctx.strokeStyle = rgba(apRgb, alpha * 0.55);
            roundRectPath(ctx, cx - s2 / 2, cy - s2 / 2, s2, s2, s2 * 0.24);
            ctx.stroke();
          }
          ctx.restore();
          continue;
        }

        ctx.beginPath();
        ctx.arc(cx, cy, currR, 0, Math.PI * 2);
        ctx.stroke();

        if (ap.isHeldNote) {
          ctx.beginPath();
          ctx.arc(cx, cy, currR + Math.max(3.5, cell * 0.075), 0, Math.PI * 2);
          ctx.strokeStyle = rgba(apRgb, alpha * 0.52);
          ctx.lineWidth = Math.max(1.2, cell * 0.025);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }
}

export function renderSkyBoard(canvas, options) {
  const { cols, rows, keyCount } = resolveBoardGridLayout(
    options.boardShape,
    options.adaptBoardShape,
    options.maxKeyUsed,
    options.mergedMode
  );
  canvas.dataset.cols = String(cols);
  canvas.dataset.rows = String(rows);
  canvas.dataset.keyCount = String(keyCount);

  const prep = canvasManager.prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, width, height } = prep;
  ctx.clearRect(0, 0, width, height);
  renderSkyBoardToContext(ctx, width, height, options);
}
