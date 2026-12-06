/**
 * 3x5 / 2x4 / 2x3 / 2x2 Sky Keyboard Canvas Renderer:
 * Authentic Sky: Children of the Light geometric symbols (root, diamond, circle)
 * with vertical-axis 3D flip on strike, centered key hints, synchronized hold progress arc,
 * approach rings, merged layer markers, and clean Practice Mode visual separation.
 */

import { DEFAULT_LIVE_HOLD_MS, KEY_SHAPES, QWERTY_LABELS } from '../config/skyConstants.js';
import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';
import { canvasManager } from './canvasManager.js';

const FLIP_DURATION_MS = 280;

// Preallocated zero-GC scratch buffers & bucket pools for 60fps multi-board rendering
const chordXs = new Float32Array(15);
const chordYs = new Float32Array(15);
const chordAlphas = new Float32Array(15);
const approachesBuckets = Array.from({ length: 15 }, () => []);
const hitsBuckets = Array.from({ length: 15 }, () => []);
const holdsBuckets = Array.from({ length: 15 }, () => []);
const waitingHeldBuf = new Uint8Array(15);
const approachObjPool = [];
const holdObjPool = [];
const manualHitObjPool = [];
const mergedCombinedPool = [];
const mergedSeenLayers = new Set();
const waitingKeySetScratch = new Set();
const nextWaitingKeySetScratch = new Set();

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

function drawSkySymbol(ctx, shape, cx, cy, r, strokeStyle, fillRgba, lineWidth, flipScaleX = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  if (flipScaleX !== 1) {
    ctx.scale(flipScaleX, 1);
  }
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shape === 'diamond') {
    const d = r * 1.12;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();
  } else if (shape === 'circle') {
    const cr = r * 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, cr, 0, Math.PI * 2);
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();
  } else {
    // Authentic Sky octave root: outer diamond with inscribed circle tangent to all 4 sides
    const d = r * 1.24;
    const cr = d / Math.SQRT2;
    ctx.beginPath();
    ctx.moveTo(0, -d);
    ctx.lineTo(d, 0);
    ctx.lineTo(0, d);
    ctx.lineTo(-d, 0);
    ctx.closePath();
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, cr, 0, Math.PI * 2);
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
    keyLabels = QWERTY_LABELS,
    boardShape = '3x5',
    adaptBoardShape = false,
    maxKeyUsed = 0,
    waitingKeys = null,
    nextWaitingKeys = null,
    composerOverlay = null,
    practiceMode = false,
    particlesEnabled = false,
    nowPerf = performance.now()
  } = options;

  const { cols, rows, keyCount } = resolveBoardGridLayout(boardShape, adaptBoardShape, maxKeyUsed, mergedMode);
  const { cell, gap, offsetX, offsetY } = computeGridMetrics(width, height, cols, rows);
  const radius = cell * 0.22;

  for (let k = 0; k < keyCount; k++) {
    approachesBuckets[k].length = 0;
    hitsBuckets[k].length = 0;
    holdsBuckets[k].length = 0;
  }
  const approaches = approachesBuckets;
  const hits = hitsBuckets;
  const holds = holdsBuckets;
  let waitingHeldFlags = null;
  if (practiceMode) {
    waitingHeldBuf.fill(0, 0, keyCount);
    waitingHeldFlags = waitingHeldBuf;
  }

  let apPoolIdx = 0;
  let holdPoolIdx = 0;
  let manualHitIdx = 0;

  for (let i = 0; i < notesWindow.length; i++) {
    const item = notesWindow[i];
    const k = item.note.key;
    if (k < 0 || k >= keyCount) continue;
    const layerSustains = globalSustain && item.layer.sustainEnabled;
    const isHeldNote = layerSustains && item.note.isHeld && item.note.durationMs >= 150;

    if (item.dtMs > 0 && item.dtMs <= approachWindowMs) {
      let apEntry = approachObjPool[apPoolIdx];
      if (!apEntry) {
        apEntry = { dtMs: 0, layer: null, isHeldNote: false };
        approachObjPool[apPoolIdx] = apEntry;
      }
      apPoolIdx++;
      apEntry.dtMs = item.dtMs;
      apEntry.layer = item.layer;
      apEntry.isHeldNote = isHeldNote;
      approaches[k].push(apEntry);
    } else if (item.dtMs <= 0) {
      const elapsedMs = -item.dtMs;
      if (practiceMode) {
        // In Practice Mode, timeline notes never auto-trigger hit flashes or active hold rings.
        // Only record if a currently waiting target note expects sustain so we can show a subtle guide.
        if (isHeldNote && elapsedMs <= item.note.durationMs && waitingHeldFlags) {
          waitingHeldFlags[k] = 1;
        }
        continue;
      }
      if (isHeldNote && elapsedMs <= item.note.durationMs) {
        const progress = Math.max(0, Math.min(1, elapsedMs / item.note.durationMs));
        let holdEntry = holdObjPool[holdPoolIdx];
        if (!holdEntry) {
          holdEntry = { progress: 0, elapsedMs: 0, targetDurationMs: 0, isLive: false, layer: null };
          holdObjPool[holdPoolIdx] = holdEntry;
        }
        holdPoolIdx++;
        holdEntry.progress = progress;
        holdEntry.elapsedMs = elapsedMs;
        holdEntry.targetDurationMs = item.note.durationMs;
        holdEntry.isLive = false;
        holdEntry.layer = item.layer;
        holds[k].push(holdEntry);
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
        let hitObj = manualHitObjPool[manualHitIdx];
        if (!hitObj) {
          hitObj = { dtMs: 0, isRelease: false, layer: { color: '', rgb: null, icon: 'border', index: -1 } };
          manualHitObjPool[manualHitIdx] = hitObj;
        }
        manualHitIdx++;
        hitObj.dtMs = -age;
        hitObj.isRelease = Boolean(flash.isRelease);
        hitObj.layer.color = flash.color;
        hitObj.layer.rgb = flash.rgb;
        hitObj.layer.icon = flash.icon || 'border';
        hits[k].push(hitObj);
      }
    }
  }

  if (liveHolds && liveHolds.size > 0) {
    for (const [k, lh] of liveHolds.entries()) {
      if (k < 0 || k >= keyCount) continue;
      const elapsedMs = Math.max(0, nowPerf - lh.startPerf);
      const targetMs = lh.targetDurationMs > 0 ? lh.targetDurationMs : DEFAULT_LIVE_HOLD_MS;
      const liveProgress = Math.max(0.03, Math.min(1, elapsedMs / targetMs));
      let liveHoldEntry = holdObjPool[holdPoolIdx];
      if (!liveHoldEntry) {
        liveHoldEntry = { progress: 0, elapsedMs: 0, targetDurationMs: 0, isLive: true, layer: null, _liveLayer: { color: '', rgb: null, icon: 'border', index: -2 } };
        holdObjPool[holdPoolIdx] = liveHoldEntry;
      }
      if (!liveHoldEntry._liveLayer) {
        liveHoldEntry._liveLayer = { color: '', rgb: null, icon: 'border', index: -2 };
      }
      holdPoolIdx++;
      liveHoldEntry.progress = liveProgress;
      liveHoldEntry.elapsedMs = elapsedMs;
      liveHoldEntry.targetDurationMs = targetMs;
      liveHoldEntry.isLive = true;
      liveHoldEntry._liveLayer.color = lh.color;
      liveHoldEntry._liveLayer.rgb = lh.rgb;
      liveHoldEntry._liveLayer.icon = lh.icon || 'border';
      liveHoldEntry.layer = liveHoldEntry._liveLayer;
      if (!mergedMode && holds[k].length > 0) {
        // Avoid stacked duplicate rings on single-layer board: sync live user hold directly as primary progress arc
        holds[k][0] = liveHoldEntry;
      } else {
        holds[k].push(liveHoldEntry);
      }
    }
  }

  const defaultColor = singleLayerColor || '#7dd3fc';
  const defaultRgb = singleLayerRgb || DEFAULT_ACCENT_RGB;
  let waitingSet = null;
  if (waitingKeys && waitingKeys.length > 0) {
    waitingKeySetScratch.clear();
    for (let i = 0; i < waitingKeys.length; i++) waitingKeySetScratch.add(waitingKeys[i]);
    waitingSet = waitingKeySetScratch;
  }
  let nextWaitSet = null;
  if (nextWaitingKeys && nextWaitingKeys.length > 0) {
    nextWaitingKeySetScratch.clear();
    for (let i = 0; i < nextWaitingKeys.length; i++) nextWaitingKeySetScratch.add(nextWaitingKeys[i]);
    nextWaitSet = nextWaitingKeySetScratch;
  }

  let chordCount = 0;
  let chordRgb = defaultRgb;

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
    const isNextPreview = Boolean(!isWaitingTarget && nextWaitSet && nextWaitSet.has(k));
    const compOnsetHold = composerOverlay?.onsetHolds?.get(k) || 0;
    const isCompOnset = compOnsetHold > 0;
    const isCompSustained = Boolean(!isCompOnset && composerOverlay?.sustainedKeys?.has(k));
    const compOtherColors = composerOverlay?.otherLayerColors?.get(k) || null;
    const shapeIdx = k < KEY_SHAPES.length ? k : (k % KEY_SHAPES.length);
    const keyShape = KEY_SHAPES[shapeIdx];

    let maxIntensity = 0;
    let primaryColor = defaultColor;
    let primaryRgb = defaultRgb;
    let freshestStrikeMs = Infinity;

    for (let h = 0; h < keyHits.length; h++) {
      const hitAge = Math.abs(keyHits[h].dtMs);
      if (!keyHits[h].isRelease && hitAge < freshestStrikeMs) {
        freshestStrikeMs = hitAge;
      }
      const p = 1 - hitAge / hitFadeMs;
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
      if (keyHolds[0].elapsedMs < freshestStrikeMs) {
        freshestStrikeMs = keyHolds[0].elapsedMs;
      }
      const pulse = 0.78 + 0.14 * Math.sin(nowPerf * 0.008);
      if (pulse > maxIntensity) {
        maxIntensity = pulse;
        primaryColor = keyHolds[0].layer.color;
        primaryRgb = keyHolds[0].layer.rgb || defaultRgb;
      }
    }

    if (maxIntensity > 0.28 && chordCount < 15) {
      chordXs[chordCount] = cx;
      chordYs[chordCount] = cy;
      chordAlphas[chordCount] = Math.min(1, maxIntensity);
      chordRgb = primaryRgb;
      chordCount++;
    }

    // Authentic Sky vertical-axis 180-degree flip + tactile spring pop on note strike
    let flipScaleX = 1;
    let strikeT = -1;
    let springPop = 0;
    if (freshestStrikeMs < FLIP_DURATION_MS) {
      strikeT = Math.max(0, Math.min(1, freshestStrikeMs / FLIP_DURATION_MS));
      const easedFlip = 1 - Math.pow(1 - strikeT, 3);
      flipScaleX = Math.max(0.08, Math.abs(Math.cos(Math.PI * easedFlip)));
      springPop = 0.068 * Math.sin(Math.PI * Math.pow(strikeT, 0.62)) * (1 - strikeT * 0.35);
    }

    const scale = 1 + springPop + maxIntensity * (isHolding ? 0.036 : 0.03);
    const hasTileScale = Math.abs(scale - 1) > 0.002;
    if (hasTileScale) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }

    // Subtle soft outer glow behind active tiles
    if (particlesEnabled && maxIntensity > 0.18) {
      ctx.save();
      const haloR = cell * (0.66 + 0.14 * maxIntensity);
      const halo = ctx.createRadialGradient(cx, cy, cell * 0.14, cx, cy, haloR);
      halo.addColorStop(0, rgba(primaryRgb, 0.3 * maxIntensity));
      halo.addColorStop(1, rgba(primaryRgb, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Base tile
    roundRectPath(ctx, x, y, cell, cell, radius);
    if (maxIntensity > 0.01) {
      const grad = ctx.createRadialGradient(cx, cy, cell * 0.06, cx, cy, cell * 0.74);
      grad.addColorStop(0, rgba(primaryRgb, (isHolding ? 0.58 : 0.5) * maxIntensity));
      grad.addColorStop(1, rgba(primaryRgb, (isHolding ? 0.2 : 0.12) * maxIntensity));
      ctx.fillStyle = grad;
      ctx.fill();
    } else if (isCompOnset) {
      const grad = ctx.createRadialGradient(cx, cy, cell * 0.08, cx, cy, cell * 0.72);
      grad.addColorStop(0, rgba(defaultRgb, 0.34));
      grad.addColorStop(1, rgba(defaultRgb, 0.14));
      ctx.fillStyle = grad;
      ctx.fill();
    } else if (isCompSustained) {
      ctx.fillStyle = rgba(defaultRgb, 0.12);
      ctx.fill();
    } else if (isWaitingTarget) {
      const waitBreath = 0.55 + 0.45 * Math.sin(nowPerf * 0.0055);
      ctx.fillStyle = `rgba(253, 224, 71, ${(0.12 + 0.1 * waitBreath).toFixed(3)})`;
      ctx.fill();
    } else if (isNextPreview) {
      ctx.fillStyle = 'rgba(125, 211, 252, 0.08)';
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fill();
    }

    // 3D specular light sheen sweeping across tile during vertical-axis flip
    if (strikeT >= 0 && strikeT < 1) {
      const sheenAlpha = 0.34 * Math.sin(Math.PI * strikeT);
      if (sheenAlpha > 0.02) {
        ctx.save();
        roundRectPath(ctx, x, y, cell, cell, radius);
        ctx.clip();
        const sweepX = x + cell * (-0.3 + strikeT * 1.6);
        const bandW = cell * 0.44;
        const sheen = ctx.createLinearGradient(sweepX - bandW, y, sweepX + bandW, y + cell * 0.35);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(0.5, `rgba(255, 255, 255, ${sheenAlpha.toFixed(3)})`);
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = sheen;
        ctx.fillRect(x, y, cell, cell);
        ctx.restore();
      }
    }

    // Tile border
    roundRectPath(ctx, x, y, cell, cell, radius);
    if (isCompOnset && maxIntensity <= 0.05) {
      ctx.lineWidth = Math.max(2, cell * 0.045);
      ctx.strokeStyle = rgba(defaultRgb, 0.92);
      ctx.stroke();
    } else if (isCompSustained && maxIntensity <= 0.05) {
      ctx.save();
      ctx.setLineDash([Math.max(4, cell * 0.08), Math.max(3, cell * 0.06)]);
      ctx.lineWidth = Math.max(1.6, cell * 0.036);
      ctx.strokeStyle = rgba(defaultRgb, 0.74);
      ctx.stroke();
      ctx.restore();
    } else if (isWaitingTarget && maxIntensity <= 0.05) {
      const waitPulse = 0.62 + 0.36 * Math.sin(nowPerf * 0.0055);
      ctx.lineWidth = Math.max(2.1, cell * 0.048);
      ctx.strokeStyle = `rgba(253, 224, 71, ${waitPulse.toFixed(3)})`;
      ctx.stroke();
    } else if (isNextPreview && maxIntensity <= 0.05) {
      ctx.save();
      ctx.setLineDash([Math.max(3, cell * 0.06), Math.max(3, cell * 0.06)]);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.lineWidth = maxIntensity > 0.05 ? Math.max(1.6, cell * 0.042) : 1.1;
      ctx.strokeStyle = maxIntensity > 0.05
        ? rgba(primaryRgb, 0.42 + 0.58 * maxIntensity)
        : 'rgba(148, 163, 184, 0.2)';
      ctx.stroke();
    }

    // Subtle dashed hold hint on waiting sustain targets in Practice Mode
    if (practiceMode && isWaitingTarget && maxIntensity <= 0.05 && waitingHeldFlags && waitingHeldFlags[k]) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.43, 0, Math.PI * 2);
      ctx.setLineDash([Math.max(4, cell * 0.08), Math.max(3, cell * 0.06)]);
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
      ctx.lineWidth = Math.max(1.5, cell * 0.032);
      ctx.stroke();
      ctx.restore();
    }

    // Authentic Sky geometric symbol (with vertical-axis flip on hit)
    const symRadius = cell * 0.32;
    const symColor = (maxIntensity > 0.08 || isCompOnset)
      ? '#f8fafc'
      : isWaitingTarget
        ? '#fde047'
        : isCompSustained
          ? rgba(defaultRgb, 0.88)
          : (keyShape === 'root' ? 'rgba(241, 245, 249, 0.88)' : 'rgba(226, 232, 240, 0.68)');
    const fillRgba = maxIntensity > 0.08
      ? rgba(primaryRgb, 0.28 * maxIntensity)
      : (isCompOnset ? rgba(defaultRgb, 0.2) : null);
    drawSkySymbol(
      ctx,
      keyShape,
      cx,
      cy,
      symRadius,
      symColor,
      fillRgba,
      Math.max(1.5, cell * 0.038),
      flipScaleX
    );

    // Centered key label inside symbol (authentic Sky PC / Sheet Editor style)
    const activeLabels = Array.isArray(keyLabels) && keyLabels.length > 0 ? keyLabels : QWERTY_LABELS;
    if (showKeyLabels && k < activeLabels.length) {
      ctx.save();
      ctx.translate(cx, cy);
      if (flipScaleX !== 1) {
        ctx.scale(Math.max(0.18, flipScaleX), 1);
      }
      ctx.font = `600 ${Math.max(10, Math.round(cell * 0.22))}px "Inter", "JetBrains Mono", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = maxIntensity > 0.12
        ? '#ffffff'
        : isWaitingTarget
          ? '#fef08a'
          : 'rgba(241, 245, 249, 0.78)';
      ctx.fillText(activeLabels[k], 0, 0.5);
      ctx.restore();
    }

    if (mergedMode && (keyHits.length > 0 || keyHolds.length > 0)) {
      mergedSeenLayers.clear();
      let badgeIdx = 0;
      let combLen = 0;
      for (let hi = 0; hi < keyHolds.length; hi++) {
        let slot = mergedCombinedPool[combLen];
        if (!slot) { slot = { layer: null, p: 0 }; mergedCombinedPool[combLen] = slot; }
        slot.layer = keyHolds[hi].layer;
        slot.p = 0.95;
        combLen++;
      }
      for (let hi = 0; hi < keyHits.length; hi++) {
        let slot = mergedCombinedPool[combLen];
        if (!slot) { slot = { layer: null, p: 0 }; mergedCombinedPool[combLen] = slot; }
        slot.layer = keyHits[hi].layer;
        slot.p = Math.max(0, 1 - Math.abs(keyHits[hi].dtMs) / hitFadeMs);
        combLen++;
      }
      for (let c = 0; c < combLen; c++) {
        const hitLayer = mergedCombinedPool[c].layer;
        if (mergedSeenLayers.has(hitLayer.index)) continue;
        mergedSeenLayers.add(hitLayer.index);
        const p = mergedCombinedPool[c].p;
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

    // Composer Sky Nightly overlays: sustain xN badge + multi-layer harmony corner dots
    if (isCompOnset && compOnsetHold >= 2 && cell >= 36) {
      ctx.save();
      ctx.fillStyle = rgba(defaultRgb, 0.96);
      ctx.font = `700 ${Math.max(9.5, Math.round(cell * 0.16))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(`x${compOnsetHold}`, x + cell - 6, y + 5);
      ctx.restore();
    }
    if (compOtherColors && compOtherColors.length > 0 && cell >= 32) {
      ctx.save();
      const dotR = Math.max(2.6, cell * 0.048);
      const maxDots = Math.min(4, compOtherColors.length);
      for (let di = 0; di < maxDots; di++) {
        ctx.beginPath();
        ctx.arc(x + 8 + di * (dotR * 2.5), y + cell - 8, dotR, 0, Math.PI * 2);
        ctx.fillStyle = rgba(compOtherColors[di], 0.92);
        ctx.fill();
      }
      ctx.restore();
    }

    if (hasTileScale) {
      ctx.restore();
    }

    // Hold Progress Arc + Subtle Breath Ring (zero shadowBlur for high FPS on weak GPUs)
    if (keyHolds.length > 0) {
      for (let hi = 0; hi < keyHolds.length; hi++) {
        const hold = keyHolds[hi];
        const arcR = cell * (0.43 - hi * 0.05);
        const colRgb = hold.layer.rgb || defaultRgb;

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, arcR, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(colRgb, 0.22);
        ctx.lineWidth = Math.max(2.2, cell * 0.055);
        ctx.stroke();

        const startAng = -Math.PI / 2;
        const clampedProgress = Math.max(0, Math.min(1, hold.progress));
        const endAng = startAng + Math.PI * 2 * clampedProgress;
        const coreW = Math.max(2.6, cell * 0.062);

        ctx.beginPath();
        ctx.arc(cx, cy, arcR, startAng, endAng);
        ctx.lineCap = 'round';
        ctx.strokeStyle = rgba(colRgb, 0.26);
        ctx.lineWidth = coreW * 2.1;
        ctx.stroke();

        ctx.strokeStyle = rgba(colRgb, 0.96);
        ctx.lineWidth = coreW;
        ctx.stroke();

        // Luminous leading-edge starlight bead tracking sustain progress
        const tipX = cx + Math.cos(endAng) * arcR;
        const tipY = cy + Math.sin(endAng) * arcR;
        ctx.beginPath();
        ctx.arc(tipX, tipY, Math.max(2.6, cell * 0.056), 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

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

    // Shape-Matched Sky Resonance Shockwave (Diamond / Twin Circle / Octave Root Starlight Burst)
    for (let h = 0; h < keyHits.length; h++) {
      if (keyHits[h].isRelease) continue;
      const progress = Math.abs(keyHits[h].dtMs) / hitFadeMs;
      if (progress < 0 || progress > 1) continue;
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const alpha = (1 - progress) * (1 - progress) * 0.78;
      const hitRgb = keyHits[h].layer.rgb || defaultRgb;
      const lw = Math.max(1.4, cell * 0.04 * (1 - progress * 0.55));

      ctx.save();
      ctx.strokeStyle = rgba(hitRgb, alpha);
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (keyShape === 'diamond') {
        const d = cell * (0.42 + eased * 0.46);
        ctx.beginPath();
        ctx.moveTo(cx, cy - d);
        ctx.lineTo(cx + d, cy);
        ctx.lineTo(cx, cy + d);
        ctx.lineTo(cx - d, cy);
        ctx.closePath();
        ctx.stroke();
      } else if (keyShape === 'root') {
        // Octave root grand resonance: expanding diamond + inscribed circle + 4 cardinal starlight flares
        const d = cell * (0.44 + eased * 0.48);
        ctx.beginPath();
        ctx.moveTo(cx, cy - d);
        ctx.lineTo(cx + d, cy);
        ctx.lineTo(cx, cy + d);
        ctx.lineTo(cx - d, cy);
        ctx.closePath();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, d / Math.SQRT2, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(hitRgb, alpha * 0.62);
        ctx.lineWidth = lw * 0.8;
        ctx.stroke();

        if (particlesEnabled) {
          const rayStart = cell * (0.34 + eased * 0.16);
          const rayEnd = cell * (0.52 + eased * 0.46);
          ctx.beginPath();
          ctx.moveTo(cx, cy - rayStart);
          ctx.lineTo(cx, cy - rayEnd);
          ctx.moveTo(cx, cy + rayStart);
          ctx.lineTo(cx, cy + rayEnd);
          ctx.moveTo(cx - rayStart, cy);
          ctx.lineTo(cx - rayEnd, cy);
          ctx.moveTo(cx + rayStart, cy);
          ctx.lineTo(cx + rayEnd, cy);
          ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.72).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.2, cell * 0.028 * (1 - progress * 0.6));
          ctx.stroke();
        }
      } else {
        // Circle key: twin harmonic water-rings
        const r1 = cell * (0.36 + eased * 0.44);
        ctx.beginPath();
        ctx.arc(cx, cy, r1, 0, Math.PI * 2);
        ctx.stroke();

        if (progress > 0.12) {
          const p2 = (progress - 0.12) / 0.88;
          const r2 = cell * (0.32 + p2 * 0.34);
          ctx.beginPath();
          ctx.arc(cx, cy, r2, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(hitRgb, (1 - p2) * (1 - p2) * 0.44);
          ctx.lineWidth = lw * 0.7;
          ctx.stroke();
        }
      }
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

  // Harmonic Chord Constellation Threads (connect simultaneously ringing keys with luminous starlight threads)
  if (particlesEnabled && chordCount >= 2) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < chordCount - 1; i++) {
      const x1 = chordXs[i];
      const y1 = chordYs[i];
      const x2 = chordXs[i + 1];
      const y2 = chordYs[i + 1];
      const pairAlpha = Math.min(chordAlphas[i], chordAlphas[i + 1]);
      if (pairAlpha <= 0.15) continue;

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = rgba(chordRgb, 0.34 * pairAlpha);
      ctx.lineWidth = Math.max(1.2, cell * 0.026);
      ctx.stroke();

      // Delicate starlight glint at constellation thread midpoint
      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5;
      const glintR = Math.max(2, cell * 0.045 * pairAlpha);
      ctx.beginPath();
      ctx.moveTo(mx - glintR, my);
      ctx.lineTo(mx + glintR, my);
      ctx.moveTo(mx, my - glintR);
      ctx.lineTo(mx, my + glintR);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.55 * pairAlpha).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, cell * 0.018);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function renderSkyBoard(canvas, options) {
  const { cols, rows, keyCount } = resolveBoardGridLayout(
    options.boardShape,
    options.adaptBoardShape,
    options.maxKeyUsed,
    options.mergedMode
  );
  if (canvas._gridCols !== cols || canvas._gridRows !== rows || canvas._gridKeyCount !== keyCount) {
    canvas._gridCols = cols;
    canvas._gridRows = rows;
    canvas._gridKeyCount = keyCount;
    canvas.dataset.cols = String(cols);
    canvas.dataset.rows = String(rows);
    canvas.dataset.keyCount = String(keyCount);
  }

  const prep = canvasManager.prepareCanvas(canvas);
  if (!prep) return;
  const { ctx, width, height, resized } = prep;

  const hasDynamic =
    Boolean(options.notesWindow && options.notesWindow.length > 0) ||
    Boolean(options.manualFlashes && options.manualFlashes.size > 0) ||
    Boolean(options.liveHolds && options.liveHolds.size > 0) ||
    Boolean(options.waitingKeys && options.waitingKeys.length > 0) ||
    Boolean(options.nextWaitingKeys && options.nextWaitingKeys.length > 0) ||
    Boolean(options.composerOverlay);

  if (!hasDynamic) {
    const labelSig = options.showKeyLabels
      ? (Array.isArray(options.keyLabels) && options.keyLabels.length > 0 ? options.keyLabels[0] : '1')
      : '0';
    const staticSig = `${cols}x${rows}:${keyCount}:${options.mergedMode ? 1 : 0}:${options.singleLayerColor || ''}:${labelSig}`;
    if (!resized && canvas._staticSig === staticSig) {
      return;
    }
    canvas._staticSig = staticSig;
  } else {
    canvas._staticSig = '';
  }

  ctx.clearRect(0, 0, width, height);
  renderSkyBoardToContext(ctx, width, height, options);
}
