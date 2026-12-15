/**
 * Sky Keyboard Canvas Renderer (3x5 / 2x4 / 2x3 / 2x2):
 * Caches static idle key tiles per canvas to avoid redundant path/text draws,
 * and renders dynamic active-key overlays using flat primitives (zero per-frame gradients,
 * zero ctx.clip(), zero additive blend-mode switches).
 */

import { DEFAULT_LIVE_HOLD_MS, KEY_SHAPES, QWERTY_LABELS } from '../config/skyConstants.js';
import { DEFAULT_ACCENT_RGB, rgba } from '../config/palette.js';
import { canvasManager } from './canvasManager.js';
import { getBloomSprite } from './effectsRenderer.js';
import { svgUse } from '../ui/dom.js';

const POP_DURATION_MS = 220;
const MAX_APPROACH_RINGS_PER_KEY = 2;

const DASH_SUSTAIN = [5, 4];
const DASH_PREVIEW = [3, 3];
const DASH_LINE_ICON = [5, 4];
const DASH_NONE = [];

// Preallocated scratch buffers & bucket pools for zero-GC multi-board rendering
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
const MAX_CONSTELLATION_POINTS = 8;
const constellationPool = Array.from({ length: MAX_CONSTELLATION_POINTS }, () => ({
  k: -1,
  cx: 0,
  cy: 0,
  ageMs: 0,
  rgb: null
}));

// Per-canvas offscreen static base board cache
const staticBoardCache = new WeakMap();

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
  const safeW = Math.max(cols, Number(width) || 0);
  const safeH = Math.max(rows, Number(height) || 0);
  const minSide = Math.max(1, Math.min(safeW, safeH));
  const pad = Math.max(2, Math.min(10, minSide * 0.04));
  const gap = Math.max(2, Math.min(9, minSide * 0.032));
  const availW = Math.max(cols, safeW - pad * 2 - gap * (cols - 1));
  const availH = Math.max(rows, safeH - pad * 2 - gap * (rows - 1));
  const cell = Math.max(2, Math.min(availW / cols, availH / rows));
  const gridW = cell * cols + gap * (cols - 1);
  const gridH = cell * rows + gap * (rows - 1);
  const offsetX = Math.max(0, (safeW - gridW) / 2);
  const offsetY = Math.max(0, (safeH - gridH) / 2);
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

export function createLayerIconBadgeElement(iconType) {
  const iconName = iconType === 'line'
    ? 'layerLine'
    : (iconType === 'circle' ? 'layerCircle' : 'layerSquare');
  return svgUse(iconName, 13, '', {
    viewBox: '0 0 16 16',
    strokeWidth: iconType === 'line' ? 2.2 : 2,
    rawClass: ''
  });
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
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shape === 'diamond') {
    const d = r * 1.12;
    ctx.beginPath();
    ctx.moveTo(cx, cy - d);
    ctx.lineTo(cx + d, cy);
    ctx.lineTo(cx, cy + d);
    ctx.lineTo(cx - d, cy);
    ctx.closePath();
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();
  } else if (shape === 'circle') {
    const cr = r * 0.9;
    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();
  } else {
    const d = r * 1.24;
    const cr = d / Math.SQRT2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - d);
    ctx.lineTo(cx + d, cy);
    ctx.lineTo(cx, cy + d);
    ctx.lineTo(cx - d, cy);
    ctx.closePath();
    if (fillRgba) {
      ctx.fillStyle = fillRgba;
      ctx.fill();
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawIdleTile(ctx, x, y, cell, radius, keyShape, labelText, labelFont) {
  const cx = x + cell * 0.5;
  const cy = y + cell * 0.5;
  const isRoot = keyShape === 'root';
  const inset = Math.max(1.5, cell * 0.055);
  const innerRad = Math.max(2, radius - inset);

  // Translucent crystal glass base body
  roundRectPath(ctx, x, y, cell, cell, radius);
  ctx.fillStyle = isRoot ? 'rgba(18, 30, 58, 0.84)' : 'rgba(13, 21, 42, 0.78)';
  ctx.fill();

  if (isRoot) {
    ctx.fillStyle = 'rgba(253, 224, 71, 0.038)';
    ctx.fill();
  }

  // Upper crystal facet sheen
  roundRectPath(ctx, x + inset, y + inset, cell - inset * 2, cell * 0.42, innerRad);
  ctx.fillStyle = isRoot ? 'rgba(254, 249, 195, 0.075)' : 'rgba(226, 232, 240, 0.052)';
  ctx.fill();

  // Bottom inner depth bevel
  roundRectPath(ctx, x + inset, y + cell * 0.66, cell - inset * 2, Math.max(2, cell * 0.34 - inset), innerRad);
  ctx.fillStyle = 'rgba(3, 7, 18, 0.28)';
  ctx.fill();

  // Outer crystal bevel border
  roundRectPath(ctx, x, y, cell, cell, radius);
  ctx.lineWidth = isRoot ? 1.35 : 1.1;
  ctx.strokeStyle = isRoot ? 'rgba(186, 230, 253, 0.38)' : 'rgba(148, 163, 184, 0.24)';
  ctx.stroke();

  // Top specular rim gleam line
  ctx.beginPath();
  ctx.moveTo(x + radius * 0.85, y + 1.2);
  ctx.lineTo(x + cell - radius * 0.85, y + 1.2);
  ctx.strokeStyle = isRoot ? 'rgba(254, 240, 138, 0.44)' : 'rgba(226, 232, 240, 0.28)';
  ctx.lineWidth = Math.max(1, cell * 0.022);
  ctx.lineCap = 'round';
  ctx.stroke();

  if (isRoot) {
    ctx.beginPath();
    ctx.arc(cx, cy, cell * 0.35, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  const symColor = isRoot
    ? 'rgba(248, 250, 252, 0.94)'
    : 'rgba(226, 232, 240, 0.72)';
  drawSkySymbol(ctx, keyShape, cx, cy, cell * 0.32, symColor, null, Math.max(1.5, cell * 0.038));

  if (labelText) {
    ctx.font = labelFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isRoot ? 'rgba(254, 249, 195, 0.88)' : 'rgba(241, 245, 249, 0.78)';
    ctx.fillText(labelText, cx, cy + 0.5);
  }
}

function getOrBuildStaticBoardCache(canvas, width, height, dpr, layout, mergedMode, singleLayerColor, showKeyLabels, keyLabels) {
  if (typeof document === 'undefined' || !canvas) return null;
  const pw = Math.max(1, Math.round(width * dpr));
  const ph = Math.max(1, Math.round(height * dpr));
  const activeLabels = Array.isArray(keyLabels) && keyLabels.length > 0 ? keyLabels : QWERTY_LABELS;
  const labelsSig = showKeyLabels ? activeLabels.join('') : '0';
  const sig = `v2crystal|${pw}x${ph}@${dpr}|${layout.cols}x${layout.rows}:${layout.keyCount}|${mergedMode ? 1 : 0}|${singleLayerColor || ''}|${labelsSig}`;

  let entry = staticBoardCache.get(canvas);
  if (entry && entry.sig === sig) {
    return entry.offCanvas;
  }

  const offCanvas = entry?.offCanvas || document.createElement('canvas');
  if (offCanvas.width !== pw || offCanvas.height !== ph) {
    offCanvas.width = pw;
    offCanvas.height = ph;
  }
  const offCtx = offCanvas.getContext('2d');
  if (!offCtx) return null;

  offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  offCtx.clearRect(0, 0, width, height);

  const { cell, gap, offsetX, offsetY } = computeGridMetrics(width, height, layout.cols, layout.rows);
  const radius = cell * 0.22;
  const labelFont = `600 ${Math.max(10, Math.round(cell * 0.22))}px "Inter", "JetBrains Mono", sans-serif`;

  for (let k = 0; k < layout.keyCount; k++) {
    const row = Math.floor(k / layout.cols);
    const col = k % layout.cols;
    const x = offsetX + col * (cell + gap);
    const y = offsetY + row * (cell + gap);
    const keyShape = KEY_SHAPES[k < KEY_SHAPES.length ? k : (k % KEY_SHAPES.length)];
    const labelText = (showKeyLabels && k < activeLabels.length) ? activeLabels[k] : '';
    drawIdleTile(offCtx, x, y, cell, radius, keyShape, labelText, labelFont);
  }

  staticBoardCache.set(canvas, { offCanvas, sig });
  return offCanvas;
}

function insertNearestApproach(bucket, entry, maxRings = MAX_APPROACH_RINGS_PER_KEY) {
  if (bucket.length < maxRings) {
    bucket.push(entry);
    for (let i = bucket.length - 1; i > 0 && bucket[i].dtMs < bucket[i - 1].dtMs; i--) {
      const tmp = bucket[i - 1];
      bucket[i - 1] = bucket[i];
      bucket[i] = tmp;
    }
    return;
  }
  // Keep only the nearest approaching rings so dense trills stay crisp and bounded
  if (entry.dtMs < bucket[bucket.length - 1].dtMs) {
    bucket[bucket.length - 1] = entry;
    for (let i = bucket.length - 1; i > 0 && bucket[i].dtMs < bucket[i - 1].dtMs; i--) {
      const tmp = bucket[i - 1];
      bucket[i - 1] = bucket[i];
      bucket[i] = tmp;
    }
  }
}

export function renderSkyBoardToContext(ctx, width, height, options) {
  const {
    notesWindow = [],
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
    ultraFx = false,
    liteMode = false,
    constellationEnabled = false,
    ambientGlowEnabled = false,
    baseBlitted = false,
    nowPerf = performance.now()
  } = options;

  const maxApproachRings = ultraFx ? 4 : MAX_APPROACH_RINGS_PER_KEY;

  const { cols, rows, keyCount } = resolveBoardGridLayout(boardShape, adaptBoardShape, maxKeyUsed, mergedMode);
  const { cell, gap, offsetX, offsetY } = computeGridMetrics(width, height, cols, rows);
  const radius = cell * 0.22;
  const activeLabels = Array.isArray(keyLabels) && keyLabels.length > 0 ? keyLabels : QWERTY_LABELS;
  const labelFont = `600 ${Math.max(10, Math.round(cell * 0.22))}px "Inter", "JetBrains Mono", sans-serif`;

  for (let k = 0; k < keyCount; k++) {
    approachesBuckets[k].length = 0;
    hitsBuckets[k].length = 0;
    holdsBuckets[k].length = 0;
  }

  let waitingHeldFlags = null;
  if (practiceMode) {
    waitingHeldBuf.fill(0, 0, keyCount);
    waitingHeldFlags = waitingHeldBuf;
  }

  let apPoolIdx = 0;
  let holdPoolIdx = 0;
  let manualHitIdx = 0;
  let constCount = 0;
  const constWindowMs = Math.max(hitFadeMs * 1.25, 620);

  const pushConstellationPoint = (keyIdx, ageMs, rgbVal) => {
    for (let ci = 0; ci < constCount; ci++) {
      if (constellationPool[ci].k === keyIdx) {
        if (ageMs < constellationPool[ci].ageMs) {
          constellationPool[ci].ageMs = ageMs;
          constellationPool[ci].rgb = rgbVal;
        }
        return;
      }
    }
    const r = Math.floor(keyIdx / cols);
    const c = keyIdx % cols;
    const pcx = offsetX + c * (cell + gap) + cell * 0.5;
    const pcy = offsetY + r * (cell + gap) + cell * 0.5;
    if (constCount < MAX_CONSTELLATION_POINTS) {
      const slot = constellationPool[constCount++];
      slot.k = keyIdx;
      slot.cx = pcx;
      slot.cy = pcy;
      slot.ageMs = ageMs;
      slot.rgb = rgbVal;
      return;
    }
    let oldestIdx = 0;
    for (let ci = 1; ci < MAX_CONSTELLATION_POINTS; ci++) {
      if (constellationPool[ci].ageMs > constellationPool[oldestIdx].ageMs) {
        oldestIdx = ci;
      }
    }
    if (ageMs < constellationPool[oldestIdx].ageMs) {
      const slot = constellationPool[oldestIdx];
      slot.k = keyIdx;
      slot.cx = pcx;
      slot.cy = pcy;
      slot.ageMs = ageMs;
      slot.rgb = rgbVal;
    }
  };

  for (let i = 0; i < notesWindow.length; i++) {
    const item = notesWindow[i];
    const k = item.note.key;
    if (k < 0 || k >= keyCount) continue;
    const layerSustains = globalSustain && item.layer.sustainEnabled;
    const isHeldNote = layerSustains && item.note.isHeld && item.note.durationMs >= 150;

    if (item.dtMs > 0 && item.dtMs <= approachWindowMs) {
      if (showApproach) {
        let apEntry = approachObjPool[apPoolIdx];
        if (!apEntry) {
          apEntry = { dtMs: 0, layer: null, isHeldNote: false };
          approachObjPool[apPoolIdx] = apEntry;
        }
        apPoolIdx++;
        apEntry.dtMs = item.dtMs;
        apEntry.layer = item.layer;
        apEntry.isHeldNote = isHeldNote;
        insertNearestApproach(approachesBuckets[k], apEntry, maxApproachRings);
      }
    } else if (item.dtMs <= 0) {
      const elapsedMs = -item.dtMs;
      if (practiceMode) {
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
        holdsBuckets[k].push(holdEntry);
      }
      if (elapsedMs <= hitFadeMs) {
        hitsBuckets[k].push(item);
      }
      if (constellationEnabled && elapsedMs >= 0 && elapsedMs <= constWindowMs) {
        pushConstellationPoint(k, elapsedMs, item.layer.rgb || singleLayerRgb || DEFAULT_ACCENT_RGB);
      }
    }
  }

  if (manualFlashes && manualFlashes.size > 0) {
    for (const [k, flash] of manualFlashes.entries()) {
      if (k < 0 || k >= keyCount) continue;
      const age = nowPerf - flash.startPerf;
      if (age > hitFadeMs) {
        if (constellationEnabled && !flash.isRelease && age >= 0 && age <= constWindowMs) {
          pushConstellationPoint(k, age, flash.rgb || singleLayerRgb || DEFAULT_ACCENT_RGB);
        }
        if (age > constWindowMs || !constellationEnabled) {
          manualFlashes.delete(k);
        }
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
        hitsBuckets[k].push(hitObj);
        if (constellationEnabled && !flash.isRelease && age >= 0 && age <= constWindowMs) {
          pushConstellationPoint(k, age, flash.rgb || singleLayerRgb || DEFAULT_ACCENT_RGB);
        }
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
        liveHoldEntry = {
          progress: 0,
          elapsedMs: 0,
          targetDurationMs: 0,
          isLive: true,
          layer: null,
          _liveLayer: { color: '', rgb: null, icon: 'border', index: -2 }
        };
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
      if (!mergedMode && holdsBuckets[k].length > 0) {
        holdsBuckets[k][0] = liveHoldEntry;
      } else {
        holdsBuckets[k].push(liveHoldEntry);
      }
    }
  }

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

  const holdPulse = 0.78 + 0.1 * Math.sin(nowPerf * 0.007);
  const waitBreath = 0.55 + 0.45 * Math.sin(nowPerf * 0.0055);
  const symLineW = Math.max(1.5, cell * 0.038);
  const symRadius = cell * 0.32;
  let simultaneousFreshCount = 0;
  let freshestChordAgeMs = Infinity;
  let chordRgb = defaultRgb;
  let boardMaxIntensity = 0;
  let boardDominantRgb = defaultRgb;

  for (let k = 0; k < keyCount; k++) {
    const keyHits = hitsBuckets[k];
    const keyHolds = holdsBuckets[k];
    const keyApproaches = approachesBuckets[k];
    const isWaitingTarget = Boolean(waitingSet && waitingSet.has(k));
    const isNextPreview = Boolean(!isWaitingTarget && nextWaitSet && nextWaitSet.has(k));
    const compOnsetHold = composerOverlay?.onsetHolds?.get(k) || 0;
    const isCompOnset = compOnsetHold > 0;
    const isCompSustained = Boolean(!isCompOnset && composerOverlay?.sustainedKeys?.has(k));
    const compOtherColors = composerOverlay?.otherLayerColors?.get(k) || null;

    const hasKeyTileOverlay =
      keyHits.length > 0 ||
      keyHolds.length > 0 ||
      isWaitingTarget ||
      isNextPreview ||
      isCompOnset ||
      isCompSustained ||
      Boolean(compOtherColors && compOtherColors.length > 0);

    if (baseBlitted && !hasKeyTileOverlay && keyApproaches.length === 0) {
      continue;
    }

    const row = Math.floor(k / cols);
    const col = k % cols;
    const x = offsetX + col * (cell + gap);
    const y = offsetY + row * (cell + gap);
    const cx = x + cell * 0.5;
    const cy = y + cell * 0.5;
    const keyShape = KEY_SHAPES[k < KEY_SHAPES.length ? k : (k % KEY_SHAPES.length)];
    const labelText = (showKeyLabels && k < activeLabels.length) ? activeLabels[k] : '';

    if (!hasKeyTileOverlay) {
      if (!baseBlitted) {
        drawIdleTile(ctx, x, y, cell, radius, keyShape, labelText, labelFont);
      }
    } else {
      let maxIntensity = 0;
      let primaryRgb = defaultRgb;
      let freshestStrikeMs = Infinity;
      let freshestRippleProg = -1;
      let freshestRippleRgb = defaultRgb;

      for (let h = 0; h < keyHits.length; h++) {
        const hitItem = keyHits[h];
        const hitAge = Math.abs(hitItem.dtMs);
        if (!hitItem.isRelease && hitAge < freshestStrikeMs) {
          freshestStrikeMs = hitAge;
          freshestRippleProg = hitAge / hitFadeMs;
          freshestRippleRgb = hitItem.layer.rgb || defaultRgb;
        }
        const p = 1 - hitAge / hitFadeMs;
        const eased = p * p;
        if (eased >= maxIntensity) {
          maxIntensity = eased;
          primaryRgb = hitItem.layer.rgb || defaultRgb;
        }
      }

      const isHolding = keyHolds.length > 0;
      if (isHolding) {
        if (keyHolds[0].elapsedMs < freshestStrikeMs) {
          freshestStrikeMs = keyHolds[0].elapsedMs;
        }
        if (holdPulse > maxIntensity) {
          maxIntensity = holdPulse;
          primaryRgb = keyHolds[0].layer.rgb || defaultRgb;
        }
      }

      if (maxIntensity > boardMaxIntensity) {
        boardMaxIntensity = maxIntensity;
        boardDominantRgb = primaryRgb;
      }

      let popScale = 1;
      if (freshestStrikeMs < POP_DURATION_MS) {
        const st = freshestStrikeMs / POP_DURATION_MS;
        popScale += 0.045 * Math.sin(Math.PI * st) * (1 - st * 0.35);
      } else if (maxIntensity > 0.02) {
        popScale += maxIntensity * 0.02;
      }

      const drawCell = cell * popScale;
      const drawX = cx - drawCell * 0.5;
      const drawY = cy - drawCell * 0.5;
      const drawRad = radius * popScale;

      if (ultraFx && freshestStrikeMs <= 95) {
        simultaneousFreshCount++;
        if (freshestStrikeMs < freshestChordAgeMs) {
          freshestChordAgeMs = freshestStrikeMs;
          chordRgb = freshestRippleRgb;
        }
      }

      // Soft outer bloom behind active tiles (sprite-blitted in normal & Ultra mode; flat pad in lite mode)
      const bloomSprite = (!liteMode && (ultraFx ? maxIntensity > 0.05 : maxIntensity > 0.06))
        ? getBloomSprite(primaryRgb)
        : null;
      if (bloomSprite && typeof ctx.drawImage === 'function') {
        const bloomR = ultraFx
          ? drawCell * (0.88 + 0.24 * maxIntensity)
          : drawCell * (0.78 + 0.18 * maxIntensity);
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = prevAlpha * (ultraFx
          ? Math.min(0.68, 0.56 * maxIntensity)
          : Math.min(0.46, 0.34 * maxIntensity));
        ctx.drawImage(bloomSprite, cx - bloomR, cy - bloomR, bloomR * 2, bloomR * 2);
        ctx.globalAlpha = prevAlpha;
      } else if (maxIntensity > 0.08) {
        const pad = Math.max(3, cell * 0.075 * maxIntensity);
        roundRectPath(ctx, drawX - pad, drawY - pad, drawCell + pad * 2, drawCell + pad * 2, drawRad + pad * 0.7);
        ctx.fillStyle = rgba(primaryRgb, 0.2 * maxIntensity);
        ctx.fill();
      }

      // Opaque dark crystal base underneath when scaling over cached base tile
      roundRectPath(ctx, drawX, drawY, drawCell, drawCell, drawRad);
      ctx.fillStyle = 'rgba(13, 21, 42, 0.88)';
      ctx.fill();

      // Dynamic tile tint fill
      if (maxIntensity > 0.008) {
        ctx.fillStyle = rgba(primaryRgb, (isHolding ? 0.52 : 0.45) * maxIntensity);
        ctx.fill();
      } else if (isCompOnset) {
        ctx.fillStyle = rgba(defaultRgb, 0.28);
        ctx.fill();
      } else if (isCompSustained) {
        ctx.fillStyle = rgba(defaultRgb, 0.14);
        ctx.fill();
      } else if (isWaitingTarget) {
        ctx.fillStyle = `rgba(253, 224, 71, ${(0.12 + 0.1 * waitBreath).toFixed(3)})`;
        ctx.fill();
      } else if (isNextPreview) {
        ctx.fillStyle = 'rgba(125, 211, 252, 0.09)';
        ctx.fill();
      }

      // Active crystal inner upper refraction facet & bright top specular rim
      if (!liteMode && maxIntensity > 0.04) {
        const activeInset = Math.max(2, drawCell * 0.06);
        roundRectPath(
          ctx,
          drawX + activeInset,
          drawY + activeInset,
          drawCell - activeInset * 2,
          drawCell * 0.40,
          Math.max(2, drawRad - activeInset)
        );
        ctx.fillStyle = rgba('255, 255, 255', 0.13 * maxIntensity);
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(drawX + drawRad * 0.85, drawY + 1.4);
        ctx.lineTo(drawX + drawCell - drawRad * 0.85, drawY + 1.4);
        ctx.strokeStyle = rgba('255, 255, 255', 0.52 * maxIntensity);
        ctx.lineWidth = Math.max(1.2, cell * 0.028);
        ctx.lineCap = 'round';
        ctx.stroke();

        // Re-establish tile outline path for border stroke below
        roundRectPath(ctx, drawX, drawY, drawCell, drawCell, drawRad);
      }

      // Dynamic tile border
      if (isCompOnset && maxIntensity <= 0.05) {
        ctx.lineWidth = Math.max(2, cell * 0.045);
        ctx.strokeStyle = rgba(defaultRgb, 0.92);
        ctx.stroke();
      } else if (isCompSustained && maxIntensity <= 0.05) {
        ctx.setLineDash(DASH_SUSTAIN);
        ctx.lineWidth = Math.max(1.6, cell * 0.036);
        ctx.strokeStyle = rgba(defaultRgb, 0.74);
        ctx.stroke();
        ctx.setLineDash(DASH_NONE);
      } else if (isWaitingTarget && maxIntensity <= 0.05) {
        ctx.setLineDash(DASH_SUSTAIN);
        ctx.lineWidth = Math.max(2.1, cell * 0.048);
        ctx.strokeStyle = `rgba(253, 224, 71, ${(0.62 + 0.36 * waitBreath).toFixed(3)})`;
        ctx.stroke();
        ctx.setLineDash(DASH_NONE);
      } else if (isNextPreview && maxIntensity <= 0.05) {
        ctx.setLineDash(DASH_PREVIEW);
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
        ctx.stroke();
        ctx.setLineDash(DASH_NONE);
      } else if (maxIntensity > 0.05) {
        ctx.lineWidth = Math.max(1.6, cell * 0.042);
        ctx.strokeStyle = rgba(primaryRgb, 0.45 + 0.55 * maxIntensity);
        ctx.stroke();
      } else {
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
        ctx.stroke();
      }

      // Practice wait sustain hint ring
      if (practiceMode && isWaitingTarget && maxIntensity <= 0.05 && waitingHeldFlags && waitingHeldFlags[k]) {
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.43, 0, Math.PI * 2);
        ctx.setLineDash(DASH_SUSTAIN);
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
        ctx.lineWidth = Math.max(1.5, cell * 0.032);
        ctx.stroke();
        ctx.setLineDash(DASH_NONE);
      }

      // Sky geometric symbol
      const symColor = (maxIntensity > 0.08 || isCompOnset)
        ? '#ffffff'
        : isWaitingTarget
          ? '#fde047'
          : isCompSustained
            ? rgba(defaultRgb, 0.88)
            : (keyShape === 'root' ? 'rgba(241, 245, 249, 0.88)' : 'rgba(226, 232, 240, 0.68)');
      const fillRgba = maxIntensity > 0.08
        ? rgba(primaryRgb, 0.34 * maxIntensity)
        : (isCompOnset ? rgba(defaultRgb, 0.2) : null);
      drawSkySymbol(ctx, keyShape, cx, cy, symRadius * popScale, symColor, fillRgba, symLineW);

      if (labelText) {
        ctx.font = labelFont;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = maxIntensity > 0.12
          ? '#ffffff'
          : isWaitingTarget
            ? '#fef08a'
            : 'rgba(241, 245, 249, 0.78)';
        ctx.fillText(labelText, cx, cy + 0.5);
      }

      // Merged mode per-layer icon markers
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

          ctx.strokeStyle = rgba(colRgb, 0.92 * p);
          ctx.fillStyle = rgba(colRgb, 0.92 * p);
          if (hitLayer.icon === 'border') {
            const inset = 3 + badgeIdx * 2.5;
            roundRectPath(ctx, drawX + inset, drawY + inset, drawCell - inset * 2, drawCell - inset * 2, Math.max(4, drawRad - inset));
            ctx.lineWidth = Math.max(2, cell * 0.045);
            ctx.stroke();
          } else if (hitLayer.icon === 'line') {
            const barW = drawCell * 0.54;
            const barY = drawY + drawCell - 6 - badgeIdx * 4;
            ctx.lineWidth = Math.max(2.5, cell * 0.055);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(cx - barW * 0.5, barY);
            ctx.lineTo(cx + barW * 0.5, barY);
            ctx.stroke();
          } else if (hitLayer.icon === 'circle') {
            const dotR = Math.max(3.2, cell * 0.068);
            const dotX = drawX + drawCell - 8 - badgeIdx * (dotR * 2.3);
            const dotY = drawY + 8;
            ctx.beginPath();
            ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
            ctx.fill();
          }
          badgeIdx++;
        }
      }

      // Composer overlays: sustain xN badge + harmony corner dots
      if (isCompOnset && compOnsetHold >= 2 && cell >= 36) {
        ctx.fillStyle = rgba(defaultRgb, 0.96);
        ctx.font = `700 ${Math.max(9.5, Math.round(cell * 0.16))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(`x${compOnsetHold}`, drawX + drawCell - 6, drawY + 5);
      }
      if (compOtherColors && compOtherColors.length > 0 && cell >= 32) {
        const dotR = Math.max(2.6, cell * 0.048);
        const maxDots = Math.min(4, compOtherColors.length);
        for (let di = 0; di < maxDots; di++) {
          ctx.beginPath();
          ctx.arc(drawX + 8 + di * (dotR * 2.5), drawY + drawCell - 8, dotR, 0, Math.PI * 2);
          ctx.fillStyle = rgba(compOtherColors[di], 0.92);
          ctx.fill();
        }
      }

      // Sustain Hold Progress Arc (track + progress arc + leading dot)
      if (isHolding) {
        const maxArcs = mergedMode ? Math.min(2, keyHolds.length) : 1;
        const startAng = -Math.PI * 0.5;
        for (let hi = 0; hi < maxArcs; hi++) {
          const hold = keyHolds[hi];
          const arcR = cell * (0.43 - hi * 0.055);
          const colRgb = hold.layer.rgb || defaultRgb;
          const clampedProgress = Math.max(0, Math.min(1, hold.progress));
          const endAng = startAng + Math.PI * 2 * clampedProgress;
          const coreW = Math.max(2.2, cell * 0.055);

          ctx.beginPath();
          ctx.arc(cx, cy, arcR, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(colRgb, 0.22);
          ctx.lineWidth = coreW;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, arcR, startAng, endAng);
          ctx.lineCap = 'round';
          ctx.strokeStyle = rgba(colRgb, 0.95);
          ctx.lineWidth = coreW;
          ctx.stroke();

          const tipX = cx + Math.cos(endAng) * arcR;
          const tipY = cy + Math.sin(endAng) * arcR;
          if (ultraFx) {
            const tipSprite = getBloomSprite(colRgb);
            if (tipSprite && typeof ctx.drawImage === 'function') {
              const tipGlowR = Math.max(7, cell * 0.17);
              const prevA = ctx.globalAlpha;
              ctx.globalAlpha = prevA * 0.82;
              ctx.drawImage(tipSprite, tipX - tipGlowR, tipY - tipGlowR, tipGlowR * 2, tipGlowR * 2);
              ctx.globalAlpha = prevA;
            }
          }
          ctx.beginPath();
          ctx.arc(tipX, tipY, Math.max(2.4, cell * 0.048), 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        }
      }

      // Shape-matched hit ripple (dual echo + 6 deterministic starlight micro-sparks in Ultra HDR mode)
      if (particlesEnabled && freshestRippleProg >= 0 && freshestRippleProg < 1 && maxIntensity > 0.02) {
        const drawRippleShape = (prog, alphaScale) => {
          const eased = 1 - Math.pow(1 - prog, 2);
          const alpha = (1 - prog) * alphaScale;
          ctx.strokeStyle = rgba(freshestRippleRgb, alpha);
          ctx.lineWidth = Math.max(1.3, cell * (ultraFx ? 0.038 : 0.032) * (1 - prog * 0.5));
          if (keyShape === 'circle') {
            const r = symRadius * (0.95 + eased * (ultraFx ? 0.85 : 0.7));
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            const d = symRadius * (1.08 + eased * (ultraFx ? 0.88 : 0.72));
            ctx.beginPath();
            ctx.moveTo(cx, cy - d);
            ctx.lineTo(cx + d, cy);
            ctx.lineTo(cx, cy + d);
            ctx.lineTo(cx - d, cy);
            ctx.closePath();
            ctx.stroke();
          }
        };

        drawRippleShape(freshestRippleProg, ultraFx ? 0.72 : 0.55);

        // 4-point starlight cross glint on fresh hits + deterministic rising starlight embers
        if (!liteMode) {
          if (freshestRippleProg < 0.55) {
            const glintFade = (1 - freshestRippleProg / 0.55) * (ultraFx ? 0.55 : 0.34);
            const armLen = symRadius * (0.6 + freshestRippleProg * 0.9);
            const armW = Math.max(1.2, cell * 0.032) * (1 - freshestRippleProg);
            ctx.beginPath();
            ctx.moveTo(cx, cy - armLen);
            ctx.lineTo(cx + armW, cy - armW);
            ctx.lineTo(cx + armLen, cy);
            ctx.lineTo(cx + armW, cy + armW);
            ctx.lineTo(cx, cy + armLen);
            ctx.lineTo(cx - armW, cy + armW);
            ctx.lineTo(cx - armLen, cy);
            ctx.lineTo(cx - armW, cy - armW);
            ctx.closePath();
            ctx.fillStyle = rgba('255, 255, 255', glintFade);
            ctx.fill();
          }

          const emberCount = ultraFx ? 8 : 4;
          const emberEased = 1 - Math.pow(1 - freshestRippleProg, 1.85);
          const emberAlpha = (1 - freshestRippleProg) * (1 - freshestRippleProg) * (ultraFx ? 0.86 : 0.68);
          if (emberAlpha > 0.04) {
            const emberR = Math.max(1.1, cell * 0.028 * (1 - freshestRippleProg * 0.55));
            for (let ei = 0; ei < emberCount; ei++) {
              const lane = (ei / Math.max(1, emberCount - 1)) - 0.5;
              const sway = Math.sin(freshestRippleProg * 5.2 + ei * 1.9 + k) * cell * 0.09;
              const ex = cx + lane * cell * 0.66 + sway;
              const ey = cy - cell * (0.14 + emberEased * (0.52 + (ei % 3) * 0.16));
              ctx.beginPath();
              ctx.arc(ex, ey, emberR, 0, Math.PI * 2);
              ctx.fillStyle = ei % 2 === 0
                ? rgba('255, 255, 255', emberAlpha * 0.92)
                : rgba(freshestRippleRgb, emberAlpha);
              ctx.fill();
            }
          }
        }

        if (ultraFx) {
          const echoProg = freshestRippleProg - 0.18;
          if (echoProg > 0 && echoProg < 1) {
            drawRippleShape(echoProg, 0.45);
          }
          // 6 deterministic radial starlight micro-sparks (zero-GC, identical in live & offline 4K render)
          const sparkEased = 1 - Math.pow(1 - freshestRippleProg, 2.2);
          const sparkAlpha = (1 - freshestRippleProg) * (1 - freshestRippleProg) * 0.92;
          if (sparkAlpha > 0.04) {
            const baseAng = (k * 1.17) % (Math.PI * 2);
            const maxTravel = cell * 0.68;
            const sparkR = Math.max(1.2, cell * 0.034 * (1 - freshestRippleProg * 0.55));
            for (let si = 0; si < 6; si++) {
              const ang = baseAng + (si * Math.PI * 2) / 6 + (si % 2 === 0 ? 0.14 : -0.14);
              const dist = cell * 0.24 + sparkEased * maxTravel * (0.78 + (si % 3) * 0.14);
              const sx = cx + Math.cos(ang) * dist;
              const sy = cy + Math.sin(ang) * dist;
              ctx.beginPath();
              ctx.arc(sx, sy, sparkR, 0, Math.PI * 2);
              ctx.fillStyle = si % 2 === 0
                ? `rgba(255, 255, 255, ${(sparkAlpha * 0.9).toFixed(3)})`
                : rgba(freshestRippleRgb, sparkAlpha);
              ctx.fill();
            }
          }
        }
      }
    }

    // Approach rings (max 2 nearest per key; dual crystal glow ring when !liteMode)
    if (showApproach && keyApproaches.length > 0) {
      const startR = cell * 0.62;
      const endR = cell * 0.34;
      const lineW = Math.max(1.5, cell * 0.034);
      for (let a = 0; a < keyApproaches.length; a++) {
        const ap = keyApproaches[a];
        const ratio = ap.dtMs / approachWindowMs;
        const currR = endR + (startR - endR) * ratio;
        const alpha = (1 - ratio) * 0.82 + 0.12;
        const apRgb = ap.layer.rgb || defaultRgb;

        if (mergedMode && ap.layer.icon === 'border') {
          const s = currR * 1.65;
          if (!liteMode) {
            ctx.strokeStyle = rgba(apRgb, alpha * 0.24);
            ctx.lineWidth = lineW * 2.3;
            roundRectPath(ctx, cx - s * 0.5, cy - s * 0.5, s, s, s * 0.24);
            ctx.stroke();
          }
          ctx.strokeStyle = rgba(apRgb, alpha);
          ctx.lineWidth = lineW;
          roundRectPath(ctx, cx - s * 0.5, cy - s * 0.5, s, s, s * 0.24);
          ctx.stroke();
          continue;
        }
        if (mergedMode && ap.layer.icon === 'line') {
          ctx.setLineDash(DASH_LINE_ICON);
        }
        if (!liteMode) {
          ctx.strokeStyle = rgba(apRgb, alpha * 0.24);
          ctx.lineWidth = lineW * 2.3;
          ctx.beginPath();
          ctx.arc(cx, cy, currR, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.strokeStyle = rgba(apRgb, alpha);
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.arc(cx, cy, currR, 0, Math.PI * 2);
        ctx.stroke();
        if (mergedMode && ap.layer.icon === 'line') {
          ctx.setLineDash(DASH_NONE);
        }
      }
    }
  }

  // Ambient Glow Aura synced to dominant active instrument color
  if (ambientGlowEnabled && boardMaxIntensity > 0.04) {
    const auraSprite = getBloomSprite(boardDominantRgb);
    if (auraSprite && typeof ctx.drawImage === 'function') {
      const auraR = Math.max(width, height) * 0.56;
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = prevA * Math.min(0.16, 0.16 * boardMaxIntensity);
      ctx.drawImage(auraSprite, width * 0.5 - auraR, height * 0.5 - auraR, auraR * 2, auraR * 2);
      ctx.globalAlpha = prevA;
    }
  }

  // Constellation Melody Light Threads connecting consecutive melody keys (zero-GC)
  if (constellationEnabled && constCount >= 2) {
    // Insertion sort descending by ageMs (oldest -> newest)
    for (let i = 1; i < constCount; i++) {
      const curK = constellationPool[i].k;
      const curCx = constellationPool[i].cx;
      const curCy = constellationPool[i].cy;
      const curAge = constellationPool[i].ageMs;
      const curRgb = constellationPool[i].rgb;
      let j = i - 1;
      while (j >= 0 && constellationPool[j].ageMs < curAge) {
        constellationPool[j + 1].k = constellationPool[j].k;
        constellationPool[j + 1].cx = constellationPool[j].cx;
        constellationPool[j + 1].cy = constellationPool[j].cy;
        constellationPool[j + 1].ageMs = constellationPool[j].ageMs;
        constellationPool[j + 1].rgb = constellationPool[j].rgb;
        j--;
      }
      constellationPool[j + 1].k = curK;
      constellationPool[j + 1].cx = curCx;
      constellationPool[j + 1].cy = curCy;
      constellationPool[j + 1].ageMs = curAge;
      constellationPool[j + 1].rgb = curRgb;
    }

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 1; i < constCount; i++) {
      const prev = constellationPool[i - 1];
      const curr = constellationPool[i];
      const dt = prev.ageMs - curr.ageMs;
      if (prev.k === curr.k || dt < 12 || dt > 620) continue;
      const fade = Math.max(0, 1 - prev.ageMs / constWindowMs) * Math.max(0.25, 1 - curr.ageMs / constWindowMs);
      if (fade <= 0.04) continue;

      const dx = curr.cx - prev.cx;
      const dy = curr.cy - prev.cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 4) continue;
      const arch = Math.min(cell * 0.44, Math.max(8, dist * 0.18));
      const midX = (prev.cx + curr.cx) * 0.5 - (dy / dist) * arch * 0.42;
      const midY = (prev.cy + curr.cy) * 0.5 - Math.abs(arch * 0.72);
      const lineRgb = curr.rgb || defaultRgb;

      // Soft colored starlight outer glow stroke
      ctx.beginPath();
      ctx.moveTo(prev.cx, prev.cy);
      ctx.quadraticCurveTo(midX, midY, curr.cx, curr.cy);
      ctx.strokeStyle = rgba(lineRgb, fade * 0.44);
      ctx.lineWidth = Math.max(2.4, cell * 0.064);
      ctx.stroke();

      // Crisp luminous inner thread
      ctx.beginPath();
      ctx.moveTo(prev.cx, prev.cy);
      ctx.quadraticCurveTo(midX, midY, curr.cx, curr.cy);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(fade * 0.8).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.0, cell * 0.022);
      ctx.stroke();

      // Travelling starlight spark moving along the curve toward the newest note
      const u = Math.max(0.16, Math.min(0.96, 1 - (curr.ageMs / Math.max(120, dt + 140))));
      const omt = 1 - u;
      const sx = omt * omt * prev.cx + 2 * omt * u * midX + u * u * curr.cx;
      const sy = omt * omt * prev.cy + 2 * omt * u * midY + u * u * curr.cy;
      const sparkR = Math.max(1.8, cell * 0.045);
      ctx.beginPath();
      ctx.arc(sx, sy, sparkR, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${(Math.min(1, fade * 1.1)).toFixed(3)})`;
      ctx.fill();
    }
    ctx.restore();
  }

  // Ultra HDR Harmonic Chord Shockwave Aura when >= 5 keys strike simultaneously
  if (ultraFx && particlesEnabled && simultaneousFreshCount >= 5 && freshestChordAgeMs < hitFadeMs) {
    const chordProg = Math.max(0, Math.min(1, freshestChordAgeMs / Math.max(160, hitFadeMs * 0.9)));
    const eased = 1 - Math.pow(1 - chordProg, 2.5);
    const waveAlpha = (1 - chordProg) * 0.42;
    const minSide = Math.min(width, height);
    const boardCx = width * 0.5;
    const boardCy = height * 0.5;
    const ringR = minSide * (0.14 + eased * 0.46);
    ctx.save();
    ctx.beginPath();
    ctx.arc(boardCx, boardCy, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(chordRgb, waveAlpha);
    ctx.lineWidth = Math.max(1.8, cell * 0.048 * (1 - chordProg * 0.55));
    ctx.stroke();
    ctx.restore();
  }
}

export function renderSkyBoard(canvas, options) {
  const layout = resolveBoardGridLayout(
    options.boardShape,
    options.adaptBoardShape,
    options.maxKeyUsed,
    options.mergedMode
  );
  const { cols, rows, keyCount } = layout;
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
  const { ctx, width, height, dpr, resized } = prep;

  const hasDynamic =
    Boolean(options.notesWindow && options.notesWindow.length > 0) ||
    Boolean(options.manualFlashes && options.manualFlashes.size > 0) ||
    Boolean(options.liveHolds && options.liveHolds.size > 0) ||
    Boolean(options.waitingKeys && options.waitingKeys.length > 0) ||
    Boolean(options.nextWaitingKeys && options.nextWaitingKeys.length > 0) ||
    Boolean(options.composerOverlay);

  const labelSig = options.showKeyLabels
    ? (Array.isArray(options.keyLabels) && options.keyLabels.length > 0 ? options.keyLabels[0] : '1')
    : '0';
  const staticSig = `${cols}x${rows}:${keyCount}:${options.mergedMode ? 1 : 0}:${options.singleLayerColor || ''}:${labelSig}`;

  if (!hasDynamic) {
    if (!resized && canvas._staticSig === staticSig) {
      return;
    }
    canvas._staticSig = staticSig;
  } else {
    canvas._staticSig = '';
  }

  ctx.clearRect(0, 0, width, height);

  const cachedBase = getOrBuildStaticBoardCache(
    canvas,
    width,
    height,
    dpr || 1,
    layout,
    Boolean(options.mergedMode),
    options.singleLayerColor || '',
    Boolean(options.showKeyLabels),
    options.keyLabels
  );

  if (cachedBase) {
    ctx.drawImage(cachedBase, 0, 0, width, height);
    if (!hasDynamic) return;
    renderSkyBoardToContext(ctx, width, height, { ...options, baseBlitted: true });
    return;
  }

  renderSkyBoardToContext(ctx, width, height, options);
}
