import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { WaterfallFxPool } from '../src/renderer/waterfallFx.js';
import { renderSkyBoardToContext, computeGridMetrics, createLayerIconBadgeElement } from '../src/renderer/skyBoardRenderer.js';
import { StarfieldRenderer } from '../src/renderer/starfieldRenderer.js';
import { drawSpectrumBar } from '../src/renderer/effectsRenderer.js';
import { clearChildren, svgUse, setIcon } from '../src/ui/dom.js';
import { setButtonIconText } from '../src/ui/icons.js';
import {
  extractSongLibraryMeta,
  normalizeLibraryMetaRecord,
  filterAndSortPlaylist
} from '../src/state/persistence.js';
import { computeMultiGridLayout } from '../src/ui/multiGridView.js';
import { normalizeFpsLimit, shouldRenderFrame } from '../src/utils/framePacer.js';
import {
  MobilePerformanceGovernor,
  computeMobilePolyphonyBudget,
  computeVoicePriority,
  detectDevicePerfProfile,
  isLiteProfileActive,
  normalizePerfMode
} from '../src/utils/mobileLoadGovernor.js';
import { SkyAudioEngine, computeEnsembleGainScale } from '../src/audio/audioEngine.js';
import { encodeWavChannels32BitFloat } from '../src/audio/wavExporter.js';
import { fixMp4Duration, fixWebmDuration } from '../src/studio/videoContainerFixer.js';
import {
  initI18n,
  setLanguage,
  t,
  normalizeLanguageSetting,
  resolveBrowserLanguage,
  resolveEffectiveLocale
} from '../src/i18n/index.js';
import { store, getEffectiveViewMode } from '../src/state/store.js';
import {
  StageNoteStripController,
  currentStageFrame,
  resolveStageStripLayerIndex
} from '../src/ui/stageNoteStripController.js';
import { computeStageStripMetrics, hitTestPracticeStrip, renderPracticeStrip } from '../src/renderer/practiceStripRenderer.js';
import { buildTimelineDensityBitmap, buildTimelineDensityBitmapAsync } from '../src/renderer/timelineRenderer.js';
import { TransportDock } from '../src/ui/transportDock.js';
import {
  convertMidiBufferWithReport,
  convertMidiDualStyles,
  detectAndLinkOrnaments,
  enforceV5SustainLaws,
  formatHumanTabsMarkdown,
  normalizeSoloPolyphony,
  validate14Invariants
} from '../src/parser/midiParser.js';
import { auditNotesWithMonoPcm } from '../src/audio/midiWavAudit.js';
import { parseSkysheet } from '../src/parser/skysheetParser.js';
import {
  ComposerHistory,
  compileComposerDocToHybrid,
  createBlankComposerDoc,
  importSkysheetToComposerDoc
} from '../src/composer/composerModel.js';

function createMockClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      const next = force === undefined ? !set.has(c) : Boolean(force);
      if (next) set.add(c);
      else set.delete(c);
      return next;
    }
  };
}

function createMock2dContext() {
  const noop = () => {};
  return {
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    fill: noop,
    stroke: noop,
    fillText: noop,
    setTransform: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic'
  };
}

function createMockCanvas(width = 720, height = 110) {
  const ctx = createMock2dContext();
  return {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    addEventListener: () => {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height })
  };
}

function makeSmf({ notes, pedal = true }) {
  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const pushU16 = (v) => bytes.push((v >> 8) & 0xff, v & 0xff);
  const pushU32 = (v) => bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  const pushVar = (v) => {
    let buffer = v & 0x7f;
    while ((v >>= 7)) {
      buffer <<= 8;
      buffer |= (v & 0x7f) | 0x80;
    }
    while (true) {
      bytes.push(buffer & 0xff);
      if (buffer & 0x80) buffer >>>= 8;
      else break;
    }
  };

  pushStr('MThd');
  pushU32(6);
  pushU16(1);
  pushU16(2);
  pushU16(480);

  const t0 = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0xff, 0x2f, 0x00];
  pushStr('MTrk');
  pushU32(t0.length);
  bytes.push(...t0);

  const evs = [];
  if (pedal) {
    evs.push({ tick: 0, data: [0xb0, 64, 127] });
    evs.push({ tick: 1920, data: [0xb0, 64, 0] });
  }
  for (const n of notes) {
    const ch = n.ch ?? 0;
    evs.push({ tick: n.start, data: [0x90 | ch, n.midi, n.vel ?? 90] });
    evs.push({ tick: n.end, data: [0x80 | ch, n.midi, 0] });
  }
  evs.sort((a, b) => a.tick - b.tick);

  const startTrack = bytes.length;
  pushStr('MTrk');
  pushU32(0);
  const bodyStart = bytes.length;
  let lastTick = 0;
  for (const ev of evs) {
    pushVar(ev.tick - lastTick);
    lastTick = ev.tick;
    bytes.push(...ev.data);
  }
  pushVar(0);
  bytes.push(0xff, 0x2f, 0x00);
  const trackLen = bytes.length - bodyStart;
  bytes[startTrack + 4] = (trackLen >>> 24) & 0xff;
  bytes[startTrack + 5] = (trackLen >>> 16) & 0xff;
  bytes[startTrack + 6] = (trackLen >>> 8) & 0xff;
  bytes[startTrack + 7] = trackLen & 0xff;

  return new Uint8Array(bytes).buffer;
}

test('WaterfallFxPool & StageNoteStripController render cleanly in Solo, Focus, and Audio-Solo modes', () => {
  const pool = new WaterfallFxPool();
  pool.spawnStrike(120, 48, [125, 211, 252], 4, 20);
  const dt1 = pool.step(100);
  assert.ok(dt1 > 0);
  assert.ok(pool.activeCount > 0);
  pool.reset();
  assert.equal(pool.activeCount, 0);

  const doc = createBlankComposerDoc({ name: 'Solo Regression', bpm: 120, pitch: 'C', columns: 8 });
  doc.layers[0].notes.push({ col: 0, key: 0, holdCols: 1 }, { col: 2, key: 4, holdCols: 2 }, { col: 5, key: 7, holdCols: 1 });
  const soloSong = parseSkysheet(compileComposerDocToHybrid(doc));

  assert.equal(resolveStageStripLayerIndex({ song: soloSong, homeViewActive: false, focusLayer: -1 }), 0);
  assert.equal(resolveStageStripLayerIndex({ song: soloSong, homeViewActive: true, focusLayer: -1 }), -1);
  assert.equal(resolveStageStripLayerIndex({ song: soloSong, composerActive: true, focusLayer: -1 }), -1);
  assert.equal(resolveStageStripLayerIndex({ song: soloSong, practiceActive: true, focusLayer: -1 }), -1);
  assert.equal(resolveStageStripLayerIndex({ song: { ...soloSong, isFreePlay: true }, focusLayer: -1 }), -1);

  const twoLayerSong = {
    ...soloSong,
    layers: [
      { ...soloSong.layers[0], solo: false },
      { ...soloSong.layers[0], index: 1, solo: true }
    ]
  };
  assert.equal(resolveStageStripLayerIndex({ song: twoLayerSong, focusLayer: -1 }), 1);
  assert.equal(resolveStageStripLayerIndex({ song: twoLayerSong, focusLayer: 0 }), 0);

  const wrapEl = { classList: createMockClassList(['hidden']) };
  const canvas = createMockCanvas(720, 110);
  const mockEngine = { isPlaying: true, getCurrentTimeMs: () => 250 };

  store.setState({
    song: soloSong,
    homeViewActive: false,
    practiceActive: false,
    composerActive: false,
    phoneStudio: false,
    cleanMode: false,
    focusLayer: -1
  }, null);

  const strip = new StageNoteStripController(
    { stageNoteStripWrap: wrapEl, stageNoteStripCanvas: canvas },
    mockEngine
  );
  assert.equal(strip.visible, true);
  assert.equal(wrapEl.classList.contains('hidden'), false);

  assert.doesNotThrow(() => {
    strip.render(1000, 100, store.getState());
    strip.render(1016.67, 600, store.getState());
    strip.render(1033.33, 1200, store.getState());
  });
  assert.equal(typeof strip.isAnimating(), 'boolean');

  // Cleanup shared store state
  store.setState({ song: null, homeViewActive: true }, null);
});

test('Stage highlights the sounding chord until the exact next onset, including dense frames', () => {
  const frames = [100, 109, 117, 800].map(time => ({ time }));
  assert.deepEqual([0, 100, 108.99, 109, 116, 117, 795, 900].map(ms => currentStageFrame(frames, ms)),
    [0, 0, 0, 1, 1, 2, 2, 3]);
});

test('Square stage cards wrap in reading order and keep both rows seekable across pages', () => {
  const frames = Array.from({ length: 125 }, (_, i) => ({
    time: i * 125, keys: [0, 3], isHeld: true, maxDurationMs: 500
  }));
  for (const [width, height, rows, cols] of [[1352, 196, 3, 5], [360, 162, 2, 4], [720, 130, 2, 3], [320, 150, 2, 2]]) {
    const canvas = createMockCanvas(width, height);
    const stage = computeStageStripMetrics(width, height, frames.length);
    const { perRow, pageSize, cellW, cellH, labelH } = stage;
    assert.equal(cellH, cellW);
    assert.ok(stage.cardPosition(0, 0).y + cellH + labelH < stage.cardPosition(perRow, 0).y);
    assert.equal(stage.autoScrollForIndex(pageSize - 1), 0);
    assert.equal(stage.autoScrollForIndex(pageSize), width);
    for (const start of [0, pageSize]) {
      renderPracticeStrip(canvas, { stage, frames, rows, cols, keyCount: rows * cols,
        targetIdx: start + perRow, liteMode: width < 400, bpm: 480 });
      for (let i = start; i < start + pageSize; i++) {
        const { x, y } = stage.cardPosition(i, stage.autoScrollForIndex(i));
        assert.ok(x >= 0 && x + cellW <= width && y + cellH + labelH <= height);
        assert.equal(hitTestPracticeStrip(canvas, x + cellW / 2, y + cellH / 2), i);
      }
    }
  }
});

test('Timeline density keeps the final layer inside the bitmap for sync and chunked builds', async () => {
  const saved = globalThis.document;
  const marks = [];
  globalThis.document = { createElement() {
    const canvas = createMockCanvas();
    canvas.getContext().fillRect = (x, y, w, h) => marks.push([y, y + h]);
    return canvas;
  } };
  try {
    const song = { durationMs: 5000, layers: Array.from({ length: 40 }, () => ({ rgb: [125, 211, 252] })),
      notes: Array.from({ length: 1201 }, (_, time) => ({ time, layer: time % 40 })) };
    const bitmap = buildTimelineDensityBitmap(song, false);
    assert.equal(marks.length, song.notes.length);
    assert.ok(marks[39][1] <= bitmap.height && marks[39][0] > marks[38][1]);
    const sync = marks.splice(0);
    const asyncBitmap = await buildTimelineDensityBitmapAsync(song, false);
    assert.equal(asyncBitmap.height, bitmap.height);
    assert.deepEqual(marks, sync);
    assert.equal(await buildTimelineDensityBitmapAsync(song, false, () => true), null);
  } finally {
    if (saved === undefined) delete globalThis.document;
    else globalThis.document = saved;
  }
});

test('getEffectiveViewMode forces multi layout for Solo / 1-layer songs even when saved viewMode is merged', () => {
  const oneLayer = { layers: [{ name: 'GrandPiano' }] };
  const twoLayers = { layers: [{ name: 'GrandPiano' }, { name: 'Harp' }] };

  assert.equal(getEffectiveViewMode({ song: null, viewMode: 'merged' }), 'multi');
  assert.equal(getEffectiveViewMode({ song: oneLayer, viewMode: 'merged' }), 'multi');
  assert.equal(getEffectiveViewMode({ song: oneLayer, viewMode: 'multi' }), 'multi');
  assert.equal(getEffectiveViewMode({ song: twoLayers, viewMode: 'merged' }), 'merged');
  assert.equal(getEffectiveViewMode({ song: twoLayers, viewMode: 'multi' }), 'multi');
});

test('convertMidiDualStyles supports solo, 1pitch, free and rejects percussion-only MIDI in solo mode', () => {
  const polyNotes = [
    { start: 0, end: 480, midi: 72, vel: 100 },
    { start: 0, end: 960, midi: 48, vel: 85 },
    { start: 0, end: 480, midi: 64, vel: 78 },
    { start: 240, end: 480, midi: 74, vel: 96 },
    { start: 480, end: 960, midi: 76, vel: 102 },
    { start: 480, end: 960, midi: 60, vel: 75 },
    { start: 720, end: 960, midi: 73, vel: 95 },
    { start: 960, end: 1920, midi: 79, vel: 108 },
    { start: 960, end: 1920, midi: 55, vel: 88 },
    { start: 960, end: 1200, midi: 36, vel: 90, ch: 9 }
  ];

  for (const mode of ['solo', '1pitch', 'free']) {
    const dual = convertMidiDualStyles(makeSmf({ notes: polyNotes }), 'SuiteTest.mid', {
      mode,
      soloInstrument: 'GrandPiano'
    });
    for (const style of ['enhanced', 'classic']) {
      const res = dual[style];
      assert.equal(res.report.invariantOk, true, `${mode}/${style} violated invariants`);
      assert.ok(res.report.noteCount > 0, `${mode}/${style} produced 0 notes`);
      const parsed = parseSkysheet(res.skysheetJson);
      if (mode === 'solo') {
        assert.equal(parsed.layers.length, 1, `solo/${style} must produce exactly 1 layer`);
      } else {
        assert.ok(parsed.layers.length >= 1);
      }
      assert.equal(parsed.notes.length, res.report.noteCount);
    }
  }

  const drumOnly = makeSmf({
    notes: [
      { start: 0, end: 240, midi: 36, ch: 9 },
      { start: 480, end: 720, midi: 38, ch: 9 }
    ],
    pedal: false
  });
  assert.throws(
    () => convertMidiDualStyles(drumOnly, 'DrumsOnly.mid', { mode: 'solo' }),
    /Solo 15 phím/
  );
});

test('ComposerHistory + Hybrid v5 compile/import roundtrip preserves notes, holds, tempos, undo/redo, and solo/mute exclusivity', () => {
  const history = new ComposerHistory(createBlankComposerDoc({ name: 'Roundtrip', bpm: 132, pitch: 'D', columns: 16 }));
  history.setNoteHold(0, 0, 2, 1);
  history.setNoteHold(0, 2, 7, 3);
  history.setColumnTempo(4, 7, 2);

  const l2 = history.addLayer('Harp');
  assert.equal(l2, 1);
  history.setNoteHold(1, 0, 0, 1);

  // Mute / Solo mutual exclusivity
  history.updateLayer(1, { solo: true });
  assert.equal(history.doc.layers[1].solo, true);
  assert.equal(history.doc.layers[1].muted, false);
  history.updateLayer(1, { muted: true });
  assert.equal(history.doc.layers[1].muted, true);
  assert.equal(history.doc.layers[1].solo, false);

  // Undo restores solo=true / muted=false
  assert.equal(history.undo(), true);
  assert.equal(history.doc.layers[1].solo, true);
  assert.equal(history.doc.layers[1].muted, false);

  // Export default clears solo flag; preserveSolo keeps it
  const exported = compileComposerDocToHybrid(history.doc);
  assert.equal(exported[0].instruments[1].solo, false);
  const previewExport = compileComposerDocToHybrid(history.doc, 100, { preserveSolo: true });
  assert.equal(previewExport[0].instruments[1].solo, true);

  // Lossless import roundtrip
  const parsed = parseSkysheet(exported);
  assert.equal(parsed.layers.length, 2);
  assert.equal(parsed.notes.length, 3);
  const heldNote = parsed.notes.find((n) => n.layer === 0 && n.key === 7);
  assert.ok(heldNote && heldNote.durationCols === 3);

  const reimported = importSkysheetToComposerDoc(exported, parsed);
  assert.equal(reimported.bpm, 132);
  assert.equal(reimported.pitch, 'D');
  assert.equal(reimported.columnTempos[4], 2);
  assert.equal(reimported.layers[0].notes.find((n) => n.key === 7)?.holdCols, 3);
  assert.equal(reimported.layers[1].notes.length, 1);
});

test('i18n browser auto-detection resolves supported locales and falls back to en', () => {
  assert.equal(resolveBrowserLanguage(['vi-VN', 'en-US'], 'en-US'), 'vi');
  assert.equal(resolveBrowserLanguage(['ja-JP'], 'ja'), 'ja');
  assert.equal(resolveBrowserLanguage(['ko'], 'en'), 'ko');
  assert.equal(resolveBrowserLanguage(['zh-TW', 'en-US'], 'zh-TW'), 'zh');
  assert.equal(resolveBrowserLanguage(['zh_CN'], ''), 'zh');
  assert.equal(resolveBrowserLanguage(['fr-FR', 'de-DE'], 'es-ES'), 'en');
  assert.equal(resolveBrowserLanguage([], 'vi'), 'vi');
  assert.equal(resolveBrowserLanguage(null, null), 'en');

  assert.equal(resolveEffectiveLocale('auto', ['ja-JP'], 'ja-JP'), 'ja');
  assert.equal(resolveEffectiveLocale('vi', ['en-US'], 'en-US'), 'vi');
  assert.equal(resolveEffectiveLocale('unknown', ['ko-KR'], 'ko-KR'), 'ko');
  assert.equal(normalizeLanguageSetting('JA'), 'ja');
  assert.equal(normalizeLanguageSetting('fr'), 'auto');
  assert.equal(normalizeLanguageSetting(null), 'auto');
});

test('framePacer normalizes FPS limits and paces 30/60/120 caps on 60Hz, 120Hz, and 144Hz displays', () => {
  assert.equal(normalizeFpsLimit(30), 30);
  assert.equal(normalizeFpsLimit('30'), 30);
  assert.equal(normalizeFpsLimit(60), 60);
  assert.equal(normalizeFpsLimit(120), 120);
  assert.equal(normalizeFpsLimit('120'), 120);
  assert.equal(normalizeFpsLimit(75), 60);
  assert.equal(normalizeFpsLimit('invalid'), 60);

  const countRenderedOver1Sec = (displayHz, fpsCap) => {
    const step = 1000 / displayHz;
    let lastPerf = 0;
    let rendered = 0;
    for (let i = 1; i <= displayHz; i++) {
      const now = 1000 + i * step;
      const res = shouldRenderFrame(now, lastPerf, fpsCap);
      if (res.render) {
        rendered++;
        lastPerf = res.nextLastPerf;
      }
    }
    return rendered;
  };

  // 60Hz display
  assert.ok(countRenderedOver1Sec(60, 30) >= 29 && countRenderedOver1Sec(60, 30) <= 31);
  assert.equal(countRenderedOver1Sec(60, 60), 60);
  assert.equal(countRenderedOver1Sec(60, 120), 60);

  // 120Hz display
  assert.ok(countRenderedOver1Sec(120, 30) >= 29 && countRenderedOver1Sec(120, 30) <= 31);
  assert.ok(countRenderedOver1Sec(120, 60) >= 59 && countRenderedOver1Sec(120, 60) <= 61);
  assert.equal(countRenderedOver1Sec(120, 120), 120);

  // 144Hz display
  assert.ok(countRenderedOver1Sec(144, 30) >= 28 && countRenderedOver1Sec(144, 30) <= 32);
  assert.ok(countRenderedOver1Sec(144, 60) >= 58 && countRenderedOver1Sec(144, 60) <= 62);
  assert.ok(countRenderedOver1Sec(144, 120) >= 115 && countRenderedOver1Sec(144, 120) <= 125);

  // Backward timestamp resets safely
  const back = shouldRenderFrame(500, 1000, 60);
  assert.equal(back.render, true);
  assert.equal(back.nextLastPerf, 500);
});

test('renderSkyBoardToContext avoids per-frame gradients, clip(), and lighter compositing', () => {
  const counts = { radial: 0, linear: 0, clip: 0, lighter: 0, fills: 0, strokes: 0 };
  let compositeOp = 'source-over';
  const noop = () => {};
  const spyCtx = {
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: () => { counts.fills++; },
    strokeRect: () => { counts.strokes++; },
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    rect: noop,
    roundRect: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    setLineDash: noop,
    setTransform: noop,
    fillText: noop,
    fill: () => { counts.fills++; },
    stroke: () => { counts.strokes++; },
    clip: () => { counts.clip++; },
    createRadialGradient: () => {
      counts.radial++;
      return { addColorStop: noop };
    },
    createLinearGradient: () => {
      counts.linear++;
      return { addColorStop: noop };
    },
    get globalCompositeOperation() {
      return compositeOp;
    },
    set globalCompositeOperation(v) {
      compositeOp = v;
      if (v === 'lighter') counts.lighter++;
    },
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic'
  };

  const layerA = { index: 0, color: '#7dd3fc', rgb: [125, 211, 252], icon: 'border', sustainEnabled: true };
  const layerB = { index: 1, color: '#f9a8d4', rgb: [249, 168, 212], icon: 'dot', sustainEnabled: true };
  const notesWindow = [
    { dtMs: 180, note: { key: 0, isHeld: false, durationMs: 0 }, layer: layerA },
    { dtMs: 320, note: { key: 0, isHeld: true, durationMs: 500 }, layer: layerB },
    { dtMs: 490, note: { key: 0, isHeld: false, durationMs: 0 }, layer: layerA },
    { dtMs: -40, note: { key: 4, isHeld: false, durationMs: 0 }, layer: layerA },
    { dtMs: -120, note: { key: 7, isHeld: true, durationMs: 600 }, layer: layerA },
    { dtMs: -60, note: { key: 7, isHeld: true, durationMs: 600 }, layer: layerB }
  ];

  renderSkyBoardToContext(spyCtx, 420, 260, {
    notesWindow,
    showApproach: true,
    approachWindowMs: 650,
    hitFadeMs: 420,
    mergedMode: false,
    singleLayerColor: '#7dd3fc',
    singleLayerRgb: [125, 211, 252],
    globalSustain: true,
    showKeyLabels: true,
    particlesEnabled: true,
    baseBlitted: false,
    nowPerf: 1200
  });

  renderSkyBoardToContext(spyCtx, 420, 260, {
    notesWindow,
    showApproach: true,
    approachWindowMs: 650,
    hitFadeMs: 420,
    mergedMode: true,
    globalSustain: true,
    showKeyLabels: false,
    particlesEnabled: true,
    baseBlitted: true,
    nowPerf: 1216
  });

  assert.ok(counts.fills > 0 && counts.strokes > 0, 'renderer should actually draw shapes');
  assert.equal(counts.radial, 0, 'must not call createRadialGradient per frame');
  assert.equal(counts.linear, 0, 'must not call createLinearGradient per frame');
  assert.equal(counts.clip, 0, 'must not call clip() per frame');
  assert.equal(counts.lighter, 0, 'must not use lighter globalCompositeOperation');
});

function makeMultiTrackSmf(trackSpecs, tpq = 480) {
  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0x7f);
  };
  const pushU16 = (v) => bytes.push((v >> 8) & 0xff, v & 0xff);
  const pushU32 = (v) => bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  const pushVar = (v) => {
    let buffer = v & 0x7f;
    while ((v >>= 7)) {
      buffer <<= 8;
      buffer |= (v & 0x7f) | 0x80;
    }
    while (true) {
      bytes.push(buffer & 0xff);
      if (buffer & 0x80) buffer >>>= 8;
      else break;
    }
  };

  pushStr('MThd');
  pushU32(6);
  pushU16(1);
  pushU16(1 + trackSpecs.length);
  pushU16(tpq);

  // Track 0: tempo 120 BPM
  const t0 = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0xff, 0x2f, 0x00];
  pushStr('MTrk');
  pushU32(t0.length);
  bytes.push(...t0);

  for (const spec of trackSpecs) {
    const startTrack = bytes.length;
    pushStr('MTrk');
    pushU32(0);
    const bodyStart = bytes.length;
    const ch = spec.ch ?? 0;

    if (spec.name) {
      pushVar(0);
      bytes.push(0xff, 0x03);
      pushVar(spec.name.length);
      pushStr(spec.name);
    }
    if (Number.isInteger(spec.program) && ch !== 9) {
      pushVar(0);
      bytes.push(0xc0 | ch, spec.program & 0x7f);
    }

    const evs = [];
    for (const n of spec.notes) {
      evs.push({ tick: n.start, data: [0x90 | ch, n.midi, n.vel ?? 92] });
      evs.push({ tick: n.end, data: [0x80 | ch, n.midi, 0] });
    }
    evs.sort((a, b) => a.tick - b.tick);
    let lastTick = 0;
    for (const ev of evs) {
      pushVar(ev.tick - lastTick);
      lastTick = ev.tick;
      bytes.push(...ev.data);
    }
    pushVar(0);
    bytes.push(0xff, 0x2f, 0x00);
    const trackLen = bytes.length - bodyStart;
    bytes[startTrack + 4] = (trackLen >>> 24) & 0xff;
    bytes[startTrack + 5] = (trackLen >>> 16) & 0xff;
    bytes[startTrack + 6] = (trackLen >>> 8) & 0xff;
    bytes[startTrack + 7] = trackLen & 0xff;
  }

  return new Uint8Array(bytes).buffer;
}

test('Solo 15-key preserves sustained-melody ascending climax contour and enforces maxPolyphony: 1', () => {
  // Held RH melody climbing G5(79) -> A5(81) -> B5(83) -> D6(86) (above GrandPiano C6=84)
  // over continuous LH 8th-note broken chords (C3, G3, C4)
  const rhNotes = [
    { start: 0, end: 480, midi: 79, vel: 105 },
    { start: 480, end: 960, midi: 81, vel: 106 },
    { start: 960, end: 1440, midi: 83, vel: 108 },
    { start: 1440, end: 1920, midi: 86, vel: 112 }
  ];
  const lhNotes = [
    { start: 0, end: 220, midi: 48, vel: 72 },
    { start: 240, end: 460, midi: 55, vel: 68 },
    { start: 480, end: 700, midi: 60, vel: 72 },
    { start: 720, end: 940, midi: 55, vel: 68 },
    { start: 960, end: 1180, midi: 48, vel: 72 },
    { start: 1200, end: 1420, midi: 55, vel: 68 },
    { start: 1440, end: 1660, midi: 60, vel: 72 },
    { start: 1680, end: 1900, midi: 55, vel: 68 }
  ];
  const smf = makeMultiTrackSmf([
    { name: 'Right Hand', ch: 0, program: 0, notes: rhNotes },
    { name: 'Left Hand', ch: 1, program: 0, notes: lhNotes }
  ]);

  const monoRes = convertMidiBufferWithReport(smf, 'ClimaxTest.mid', {
    mode: 'solo',
    rootPitch: 'C',
    soloInstrument: 'GrandPiano',
    maxPolyphony: 1,
    usePedal: false
  });
  assert.equal(monoRes.report.invariantOk, true);
  assert.equal(monoRes.report.layerCount, 1);

  const trackNotes = monoRes.skysheetJson[0].tracks[0].notes;
  const byCol = new Map();
  for (const entry of trackNotes) {
    const col = entry[0];
    if (!byCol.has(col)) byCol.set(col, []);
    byCol.get(col).push(entry[1]);
  }
  for (const [col, midis] of byCol.entries()) {
    assert.ok(midis.length <= 1, `maxPolyphony: 1 violated at col ${col} (${midis.length} notes)`);
  }

  // Beat columns (0, 2, 4, 6 on 8th-note grid) should hold the intact ascending climax G4->A4->B4->D5
  const beatCols = [0, 2, 4, 6].map((c) => byCol.get(c)?.[0]).filter((m) => Number.isFinite(m));
  assert.equal(beatCols.length, 4, `expected 4 melody beat notes, got ${JSON.stringify(beatCols)}`);
  assert.ok(
    beatCols[0] < beatCols[1] && beatCols[1] < beatCols[2] && beatCols[2] < beatCols[3],
    `climax contour must stay strictly ascending instead of wrapping D6 down: ${JSON.stringify(beatCols)}`
  );
});

test('Sectional key modulation normalization maps +1 semitone chorus back to rootPitch when enabled', () => {
  const cMajPattern = [60, 64, 67, 69, 65, 67, 71, 72];
  const notes = [];
  // 20 beats (5 bars) in C major
  for (let b = 0; b < 20; b++) {
    notes.push({ start: b * 480, end: b * 480 + 420, midi: cMajPattern[b % cMajPattern.length], vel: 95 });
  }
  // 16 beats (4 bars) modulated +1 semitone to Db major
  for (let b = 20; b < 36; b++) {
    notes.push({ start: b * 480, end: b * 480 + 420, midi: cMajPattern[b % cMajPattern.length] + 1, vel: 100 });
  }
  const smf = makeSmf({ notes, pedal: false });

  const normalized = convertMidiBufferWithReport(smf, 'ModulationTest.mid', {
    mode: '1pitch',
    rootPitch: 'C',
    normalizeModulation: true,
    usePedal: false
  });
  const raw = convertMidiBufferWithReport(smf, 'ModulationTest.mid', {
    mode: '1pitch',
    rootPitch: 'C',
    normalizeModulation: false,
    usePedal: false
  });

  assert.equal(normalized.report.invariantOk, true);
  assert.ok(normalized.report.modulatedSections >= 1, 'should detect and normalize the Db major modulation');
  assert.equal(normalized.report.accidentalsResolved, 0, 'normalized chorus should sit cleanly in C major');
  assert.equal(normalized.report.inScalePct, 100);

  assert.equal(raw.report.modulatedSections, 0, 'disabled normalizeModulation must leave section untouched');
  assert.ok(raw.report.accidentalsResolved >= 8, 'un-normalized Db section should trigger accidentals in C major');
});

test('1-Pitch ranks tracks by musical salience (preserving sparse Vocal Lead under maxLayers: 2) and exposes 12-key pitchFitMap', () => {
  const accompNotes = [];
  const drumNotes = [];
  for (let i = 0; i < 64; i++) {
    accompNotes.push({ start: i * 120, end: i * 120 + 100, midi: [48, 52, 55, 60][i % 4], vel: 72 });
    drumNotes.push({ start: i * 120, end: i * 120 + 80, midi: i % 4 === 0 ? 36 : 42, vel: 85 });
  }
  const leadNotes = [];
  const melodySeq = [64, 67, 69, 72, 71, 69, 67, 64, 65, 69, 72, 74, 72, 71, 67, 72];
  for (let i = 0; i < melodySeq.length; i++) {
    leadNotes.push({ start: i * 480, end: i * 480 + 440, midi: melodySeq[i], vel: 108 });
  }

  const smf = makeMultiTrackSmf([
    { name: 'Accomp Arp', ch: 1, program: 0, notes: accompNotes },
    { name: 'Drums', ch: 9, notes: drumNotes },
    { name: 'Vocal Lead', ch: 0, program: 40, notes: leadNotes }
  ]);

  const res = convertMidiBufferWithReport(smf, 'SalienceTest.mid', {
    mode: '1pitch',
    maxLayers: 2,
    usePedal: false
  });
  assert.equal(res.report.invariantOk, true);
  assert.equal(res.report.layerCount, 2);

  const trackNames = res.skysheetJson[0].instruments.map((inst) => inst.midiSource?.trackName || '');
  assert.ok(
    trackNames.includes('Vocal Lead'),
    `expected sparse Vocal Lead track to be preserved under maxLayers=2, got: ${JSON.stringify(trackNames)}`
  );

  const fitMap = res.report.pitchFitMap;
  assert.ok(fitMap && typeof fitMap === 'object', 'report.pitchFitMap should be present');
  assert.equal(Object.keys(fitMap).length, 12, 'pitchFitMap must cover all 12 pitch classes');
  assert.equal(fitMap.C, 100);
});

test('TransportDock setLoopA/setLoopB execute without i18n t() shadowing and sync mobile dockMoreBtn state', () => {
  const mkEl = (cls = []) => {
    const attrs = new Map();
    return {
      classList: createMockClassList(cls),
      style: { setProperty: () => {} },
      dataset: {},
      textContent: '',
      value: '100',
      min: '0',
      max: '200',
      replaceChildren: () => {},
      addEventListener: () => {},
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 26 })
    };
  };

  let curMs = 1500;
  let loopCfg = null;
  const mockEngine = {
    isPlaying: false,
    getCurrentTimeMs: () => curMs,
    setLoopConfig: (cfg) => { loopCfg = { ...(loopCfg || {}), ...cfg }; },
    setPlaybackRate: () => {},
    setMasterVolume: () => {},
    seek: (ms) => { curMs = ms; },
    play: () => {}
  };

  const el = {
    controlsDock: mkEl([]),
    dockMoreBtn: mkEl([]),
    freePlayBar: mkEl(['hidden']),
    timelineCanvas: createMockCanvas(200, 26),
    timelineWrap: mkEl([]),
    timelineTooltip: mkEl([]),
    currentTimeLabel: mkEl([]),
    totalTimeLabel: mkEl([]),
    playPauseBtn: mkEl([]),
    restartBtn: mkEl([]),
    back5Btn: mkEl([]),
    fwd5Btn: mkEl([]),
    resetMixBtn: mkEl([]),
    masterVol: mkEl([]),
    masterVolLabel: mkEl([]),
    loopDrawerBtn: mkEl([]),
    abLoopDrawer: mkEl(['hidden']),
    loopABtn: mkEl([]),
    loopBBtn: mkEl([]),
    loopToggleBtn: mkEl([]),
    loopClearBtn: mkEl(['hidden']),
    loopRangeLabel: mkEl(['hidden'])
  };

  store.setState({
    song: { name: 'Loop Test', durationMs: 12000, notes: [], layers: [] },
    loopA: null,
    loopB: null,
    loopEnabled: false,
    playbackRate: 1,
    compareWavActive: false
  }, null);

  const dock = new TransportDock(el, mockEngine, {});

  // Expand / collapse mobile dock
  dock.setDockExpanded(true);
  assert.equal(el.controlsDock.classList.contains('dock-expanded'), true);
  assert.equal(el.dockMoreBtn.getAttribute('aria-expanded'), 'true');
  dock.setDockExpanded(false);
  assert.equal(el.controlsDock.classList.contains('dock-expanded'), false);
  assert.equal(el.dockMoreBtn.getAttribute('aria-expanded'), 'false');

  // Loop A / Loop B / invalid Loop B / Toggle / Clear must not throw TypeError: t is not a function
  assert.doesNotThrow(() => dock.setLoopA());
  assert.equal(store.getState().loopA, 1500);
  assert.equal(el.dockMoreBtn.classList.contains('has-state'), true);

  curMs = 1550; // Too close to A (<200ms) -> warning branch calling t('toast.loopBInvalid')
  assert.doesNotThrow(() => dock.setLoopB());
  assert.equal(store.getState().loopB, null);

  curMs = 4500;
  assert.doesNotThrow(() => dock.setLoopB());
  assert.equal(store.getState().loopB, 4500);
  assert.equal(store.getState().loopEnabled, true);
  assert.equal(loopCfg.enabled, true);

  assert.doesNotThrow(() => dock.toggleAbLoop());
  assert.equal(store.getState().loopEnabled, false);

  dock.clearAbLoop();
  assert.equal(store.getState().loopA, null);
  assert.equal(store.getState().loopB, null);
  assert.equal(el.dockMoreBtn.classList.contains('has-state'), false);

  // Speed != 1 or compareWavActive lights up has-state dot
  store.setState({ playbackRate: 1.25 }, 'settings:changed');
  assert.equal(el.dockMoreBtn.classList.contains('has-state'), true);
  store.setState({ playbackRate: 1, compareWavActive: true }, 'compareWav:changed');
  assert.equal(el.dockMoreBtn.classList.contains('has-state'), true);

  // Cleanup shared store state
  store.setState({ song: null, compareWavActive: false, playbackRate: 1 }, null);
});

test('mobileLoadGovernor profiles devices, avoids 30 FPS false-positives, and escalates/recovers cleanly', () => {
  assert.equal(normalizePerfMode('LITE'), 'lite');
  assert.equal(normalizePerfMode('full'), 'full');
  assert.equal(normalizePerfMode('unknown'), 'auto');

  const lowPhone = detectDevicePerfProfile({
    innerWidth: 360,
    innerHeight: 740,
    maxTouchPoints: 5,
    hardwareConcurrency: 4,
    deviceMemory: 3,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; Mobile)',
    coarsePointer: true
  });
  assert.equal(lowPhone.isMobile, true);
  assert.equal(lowPhone.tier, 'low');
  assert.equal(isLiteProfileActive('auto', lowPhone), true);
  assert.equal(isLiteProfileActive('full', lowPhone), false);

  const midPhone = detectDevicePerfProfile({
    innerWidth: 412,
    innerHeight: 915,
    maxTouchPoints: 5,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile)',
    coarsePointer: true
  });
  assert.equal(midPhone.isMobile, true);
  assert.equal(midPhone.tier, 'mid');
  assert.equal(isLiteProfileActive('auto', midPhone), true);

  const desktop = detectDevicePerfProfile({
    innerWidth: 1920,
    innerHeight: 1080,
    maxTouchPoints: 0,
    hardwareConcurrency: 12,
    deviceMemory: 16,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    coarsePointer: false
  });
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.tier, 'high');
  assert.equal(isLiteProfileActive('auto', desktop), false);
  assert.equal(isLiteProfileActive('lite', desktop), true);

  // Voice priority & polyphony budgets
  assert.ok(
    computeVoicePriority({ isLive: true }) >
    computeVoicePriority({ isFocusedLayer: true }) &&
    computeVoicePriority({ isFocusedLayer: true }) >
    computeVoicePriority({ layerIndex: 0, keyIndex: 10 }) &&
    computeVoicePriority({ layerIndex: 0, keyIndex: 10 }) >
    computeVoicePriority({ layerIndex: 2, keyIndex: 2 }) &&
    computeVoicePriority({ layerIndex: 2, keyIndex: 2 }) >
    computeVoicePriority({ layerIndex: 2, keyIndex: 13 })
  );
  assert.equal(computeMobilePolyphonyBudget({ liteActive: true, tier: 'low', shedLevel: 0 }), 12);
  assert.equal(computeMobilePolyphonyBudget({ liteActive: true, tier: 'low', shedLevel: 2 }), 9);
  assert.equal(computeMobilePolyphonyBudget({ liteActive: false, isMobile: false, speakerSafeMode: false }), 42);

  // 30 FPS pacer immunity: 33.3ms frame gaps with 3ms work must NEVER trigger shedding
  const gov = new MobilePerformanceGovernor(lowPhone);
  let tMs = 1000;
  for (let i = 0; i < 120; i++) {
    tMs += 33.33;
    gov.recordRenderedFrame({ perfNow: tMs, workMs: 3.0, fpsLimit: 30, isPlaying: true, isRecording: false });
  }
  assert.equal(gov.shedLevel, 0, '30 FPS steady light work must not false-trigger shedding');

  // Sustained heavy frame work escalates 0 -> 1 -> 2
  for (let i = 0; i < 45; i++) {
    tMs += 26;
    gov.recordRenderedFrame({ perfNow: tMs, workMs: 18, fpsLimit: 60, isPlaying: true, isRecording: false });
  }
  assert.ok(gov.shedLevel >= 1, 'sustained heavy work should escalate to shedLevel >= 1');
  const dir1 = gov.resolveDirectives({
    perfMode: 'auto',
    bgEffect: 'sakura',
    bgAudioReactive: true,
    particlesEnabled: true,
    viewMode: 'multi',
    focusLayer: -1,
    isPlaying: true,
    isRecording: false
  });
  assert.equal(dir1.effectiveBgEffect, 'none');
  assert.equal(dir1.effectiveParticles, false);
  assert.equal(dir1.dprCap, 1.0);

  for (let i = 0; i < 55; i++) {
    tMs += 30;
    gov.recordRenderedFrame({ perfNow: tMs, workMs: 19, fpsLimit: 60, isPlaying: true, isRecording: false });
  }
  assert.equal(gov.shedLevel, 2, 'continued overload should escalate to shedLevel 2');
  const dir2 = gov.resolveDirectives({
    perfMode: 'auto',
    bgEffect: 'stars',
    bgAudioReactive: true,
    particlesEnabled: true,
    viewMode: 'multi',
    focusLayer: -1,
    isPlaying: true,
    isRecording: false
  });
  assert.equal(dir2.suppressSecondaryApproach, true);
  assert.equal(dir2.timelineMinIntervalMs, 110);

  // Full mode immediately resets shedding
  gov.setPerfMode('full');
  assert.equal(gov.shedLevel, 0);

  // Hysteresis recovery back down after sustained light work (>4s)
  gov.setPerfMode('auto');
  gov.shedLevel = 1;
  gov.emaWorkMs = 3.0;
  gov.emaGapMs = 16.7;
  for (let i = 0; i < 270; i++) {
    tMs += 16.7;
    gov.recordRenderedFrame({ perfNow: tMs, workMs: 2.5, fpsLimit: 60, isPlaying: true, isRecording: false });
  }
  assert.equal(gov.shedLevel, 0, 'sustained light load >4s should smoothly recover shedLevel to 0');
});

test('SkyAudioEngine mobile anti-crackling: headroom curve, unison dedup, priority shedding, and DSP bypass', () => {
  // Desktop headroom curve unchanged; mobileLite headroom curve provides extra micro-speaker margin
  assert.equal(computeEnsembleGainScale(2, false), 1.0);
  assert.ok(computeEnsembleGainScale(8, true) < computeEnsembleGainScale(8, false));
  assert.ok(computeEnsembleGainScale(20, true) >= 0.36);

  const engine = new SkyAudioEngine();
  engine.setMobileAudioProfile({ liteActive: true, tier: 'low', shedLevel: 0 });
  assert.equal(engine.maxVoices, 12);

  // 12ms unison deduplication
  assert.equal(engine.shouldSkipMobileUnison('grandpiano:7:0', 1.000), false);
  assert.equal(engine.shouldSkipMobileUnison('grandpiano:7:0', 1.008), true);
  assert.equal(engine.shouldSkipMobileUnison('grandpiano:7:0', 1.030), false);

  // Priority voice headroom drops simultaneous low-priority chord filler without stealing higher-priority melody/live voices
  engine.maxVoices = 4;
  engine.activeSources.clear();
  for (let i = 0; i < 4; i++) {
    engine.activeSources.add({
      priority: i === 0 ? 100 : 75,
      isLive: i === 0,
      isSustained: false,
      startTime: 2.00,
      stopping: false,
      gain: null,
      nodes: []
    });
  }
  // Low-priority secondary ornament firing in the same 45ms chord burst should be cleanly dropped
  assert.equal(engine.ensureVoiceHeadroom(34, 2.01, false), false);
  assert.equal(engine.activeSources.size, 4);

  // Live user touch (priority 100) MUST still steal a non-live voice and succeed
  assert.equal(engine.ensureVoiceHeadroom(100, 2.01, true), true);
  assert.equal(engine.activeSources.size, 3);
  assert.ok([...engine.activeSources].some((v) => v.isLive), 'live voice must remain protected');

  // Emergency shedLevel 2 bypasses reverb send gain without flipping user reverbEnabled preference
  engine.reverbEnabled = true;
  engine.reverbPreset = 'forest';
  engine.reverbWet = 35;
  assert.ok(engine.getEffectiveReverbSendGain() > 0);
  engine.setMobileAudioProfile({ liteActive: true, tier: 'low', shedLevel: 2 });
  assert.equal(engine.getEffectiveReverbSendGain(), 0);
  assert.equal(engine.reverbEnabled, true);

  // Analyser inactive returns false and zeroes target buffer
  const buf = new Uint8Array([99, 88, 77, 66]);
  engine.setAnalyserActive(false);
  assert.equal(engine.getFrequencyData(buf), false);
  assert.deepEqual([...buf], [0, 0, 0, 0]);
});

test('TransportDock speedPopoverCloseBtn closes open speed popover cleanly', () => {
  const mkEl = (classes = []) => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      classList: createMockClassList(classes),
      style: { setProperty: () => {} },
      value: '100',
      textContent: '',
      title: '',
      dataset: {},
      contains: () => false,
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch: (ev, payload = {}) => {
        for (const fn of (listeners.get(ev) || [])) fn({ stopPropagation: () => {}, preventDefault: () => {}, ...payload });
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      querySelectorAll: () => []
    };
  };

  const speedMenuBtn = mkEl([]);
  const speedPopover = mkEl(['hidden']);
  const speedPopoverCloseBtn = mkEl([]);
  const el = {
    controlsDock: mkEl([]),
    dockMoreBtn: mkEl([]),
    freePlayBar: mkEl(['hidden']),
    timelineCanvas: createMockCanvas(200, 26),
    timelineWrap: mkEl([]),
    timelineTooltip: mkEl([]),
    currentTimeLabel: mkEl([]),
    totalTimeLabel: mkEl([]),
    playPauseBtn: mkEl([]),
    restartBtn: mkEl([]),
    back5Btn: mkEl([]),
    fwd5Btn: mkEl([]),
    resetMixBtn: mkEl([]),
    masterVol: mkEl([]),
    masterVolLabel: mkEl([]),
    loopDrawerBtn: mkEl([]),
    abLoopDrawer: mkEl(['hidden']),
    loopABtn: mkEl([]),
    loopBBtn: mkEl([]),
    loopToggleBtn: mkEl([]),
    loopClearBtn: mkEl(['hidden']),
    loopRangeLabel: mkEl(['hidden']),
    speedMenuBtn,
    speedPopover,
    speedPopoverCloseBtn
  };

  const mockEngine = {
    isPlaying: false,
    getCurrentTimeMs: () => 0,
    setLoopConfig: () => {},
    setMasterVolume: () => {},
    setPlaybackRate: () => {},
    seek: () => {},
    play: () => {}
  };

  const prevDoc = globalThis.document;
  globalThis.document = { addEventListener: () => {} };
  try {
    new TransportDock(el, mockEngine, {});
    speedPopover.classList.remove('hidden');
    speedMenuBtn.setAttribute('aria-expanded', 'true');
    speedPopoverCloseBtn.dispatch('click');
    assert.equal(speedMenuBtn.getAttribute('aria-expanded'), 'false');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Noir.mid real benchmark achieves 0 octave folds, 22/22 ornaments, Bar 2 Bb5 blue-note, <=5 free layers, and 14/14 invariants', () => {
  const noirPath = fileURLToPath(new URL('./fixtures/Noir.mid', import.meta.url));
  assert.equal(fs.existsSync(noirPath), true, `Expected Noir.mid fixture at ${noirPath}`);
  const buf = fs.readFileSync(noirPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

  // 1-Pitch: 0 octave folds, 22/22 ornaments, <= 0.5ms drift, Bar 2 A5->Bb5->G5 (no A5->A5 stutter), 14/14 invariants
  const res1p = convertMidiBufferWithReport(ab, 'Noir.mid', { mode: '1pitch' });
  assert.equal(res1p.report.invariantOk, true, `1pitch errors: ${JSON.stringify(res1p.report.invariantErrors)}`);
  assert.equal(res1p.report.invariantsPassed, 14);
  assert.equal(res1p.report.octaveFolds, 0);
  assert.equal(res1p.report.ornamentsPreserved, 22);
  assert.equal(res1p.report.ornamentsTotal, 22);
  assert.ok(res1p.report.maxErrorMs <= 0.5, `expected maxErrorMs <= 0.5, got ${res1p.report.maxErrorMs}`);
  assert.equal(res1p.report.layerCount, 3);
  const gpNotes = res1p.skysheetJson[0].tracks[0].notes;
  const bar2Mel = gpNotes.filter((e) => e[0] >= 25 && e[0] <= 29 && e[1] >= 78).map((e) => e[1]);
  assert.ok(bar2Mel.includes(82), `expected Bar 2 blue-note Bb5 (82) in ${JSON.stringify(bar2Mel)}`);
  assert.ok(!(bar2Mel[0] === 81 && bar2Mel[1] === 81), `Bar 2 must not stutter A5->A5: ${JSON.stringify(bar2Mel)}`);

  // Free Pitch: <= 5 clean layers, 0 folds, 22/22 ornaments, 14/14 invariants
  const resFree = convertMidiBufferWithReport(ab, 'Noir.mid', { mode: 'free' });
  assert.equal(resFree.report.invariantOk, true, `free errors: ${JSON.stringify(resFree.report.invariantErrors)}`);
  assert.equal(resFree.report.invariantsPassed, 14);
  assert.ok(resFree.report.layerCount <= 5, `expected <= 5 free layers, got ${resFree.report.layerCount}`);
  assert.equal(resFree.report.ornamentsPreserved, 22);

  // Solo AUTO: GrandPiano match, 16/16 RH ornaments, 0 clashes, 14/14 invariants, TAB markdown export
  const resSolo = convertMidiBufferWithReport(ab, 'Noir.mid', { mode: 'solo', soloInstrument: 'AUTO' });
  assert.equal(resSolo.report.invariantOk, true, `solo errors: ${JSON.stringify(resSolo.report.invariantErrors)}`);
  assert.equal(resSolo.report.invariantsPassed, 14);
  assert.equal(resSolo.report.chosenSoloInstrument, 'GrandPiano');
  assert.equal(resSolo.report.ornamentsPreserved, 16);
  const tabMd = formatHumanTabsMarkdown(resSolo.skysheetJson, 88, [], resSolo.report.graceCols);
  assert.ok(tabMd.includes('Bar 1') && tabMd.includes('~'), 'TAB markdown should include bar markers and grace ~ markers');
});

test('Bidirectional OMR/Notation ornament linker preserves SmartScore 0ms crush and MuseScore 25ms CC64 pedal-held graces', () => {
  // 1) SmartScore 0ms crush (Ab5=80 + A5=81 starting at identical tick 480)
  // 2) MuseScore 25ms pre-principal grace (G5=79 at 25ms before A5=81, keyDurMs=25ms, pedal-extended durMs=900ms)
  const rawNotes = [
    { noteId: 0, startMs: 0, endMs: 450, durMs: 450, keyDurMs: 450, midi: 74, velocity: 90, channel: 0, trackId: '1:0' },
    { noteId: 1, startMs: 500, endMs: 560, durMs: 60, keyDurMs: 60, midi: 80, velocity: 76, channel: 0, trackId: '1:0' },
    { noteId: 2, startMs: 500, endMs: 1000, durMs: 500, keyDurMs: 500, midi: 81, velocity: 92, channel: 0, trackId: '1:0' },
    { noteId: 3, startMs: 1475, endMs: 2375, durMs: 900, keyDurMs: 25, midi: 79, velocity: 78, channel: 0, trackId: '1:0', pedalExtended: true },
    { noteId: 4, startMs: 1500, endMs: 2400, durMs: 900, keyDurMs: 480, midi: 81, velocity: 94, channel: 0, trackId: '1:0', pedalExtended: true }
  ];
  const { adjustedNotes, ornamentLinks } = detectAndLinkOrnaments(rawNotes, [{ tick: 0, majorSemi: 5 }]);
  assert.equal(ornamentLinks.length, 2, `expected 2 ornaments, got ${ornamentLinks.length}`);
  assert.equal(ornamentLinks[0].kind, 'smartscore_0ms_crush');
  assert.equal(ornamentLinks[1].kind, 'musescore_short');

  const g0 = adjustedNotes.find((n) => n.noteId === ornamentLinks[0].graceId);
  const p0 = adjustedNotes.find((n) => n.noteId === ornamentLinks[0].principalId);
  assert.ok(g0.startMs < p0.startMs, 'SmartScore 0ms crush must be separated before principal');

  const g1 = adjustedNotes.find((n) => n.noteId === ornamentLinks[1].graceId);
  const p1 = adjustedNotes.find((n) => n.noteId === ornamentLinks[1].principalId);
  assert.ok(g1.startMs < p1.startMs && p1.startMs - g1.startMs >= 35, 'MuseScore 25ms grace under CC64 must widen cleanly');
});

test('enforceV5SustainLaws enforces all 4 Native v5 Anti-Sticky Sustain Laws and passes 14/14 invariants', () => {
  const violinSpec = {
    id: 'Violin',
    baseMidi: 60,
    keyCount: 15,
    pitched: true,
    sustain: true,
    keySemitones: [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24]
  };
  const columnTempos = [0, 0, 1, 1, 0, 0, 0, 0, 0, 0];
  const builtTracks = [
    {
      instrument: { name: 'Violin', pitch: '', volume: 90, visible: true, icon: 'border', alias: 'Violin', muted: false, solo: false },
      spec: violinSpec,
      pitchSemi: 0,
      // Deliberate violations:
      // col 0: two simultaneous holds (mono_hold), spanning tc=1 at col 2 (span_nz_tc), touching col 4 (zero_gap)
      // col 5: long hold overlapping layer 1's staggered C5 at col 7 (cross_stagger)
      notes: [
        [0, 60, 4],
        [0, 67, 4],
        [4, 64, 1],
        [5, 72, 4]
      ]
    },
    {
      instrument: { name: 'Violin', pitch: '', volume: 85, visible: true, icon: 'line', alias: 'Violin 2', muted: false, solo: false },
      spec: violinSpec,
      pitchSemi: 0,
      notes: [
        [7, 72, 2]
      ]
    }
  ];

  const stats = enforceV5SustainLaws(builtTracks, columnTempos, 0);
  assert.ok(stats.monoHoldDemoted >= 1);
  assert.ok(stats.spanNzTcClamped >= 1);
  assert.ok(stats.crossStaggerClamped >= 1);

  const song = {
    name: 'SustainLawTest',
    bpm: 120,
    pitch: 'C',
    pitchLevel: 0,
    columnTempos,
    instruments: builtTracks.map((t) => t.instrument),
    tracks: builtTracks.map((t) => ({ instrument: t.instrument, notes: t.notes }))
  };
  const val = validate14Invariants([song], { isSolo: false, strictHybrid: false });
  assert.equal(val.ok, true, `Sustain law validation failed: ${JSON.stringify(val.errors)}`);
  assert.equal(val.invariantsPassed, 14);
  assert.equal(val.metrics.spanNzTcViolations, 0);
  assert.equal(val.metrics.zeroGapViolations, 0);
  assert.equal(val.metrics.monoHoldViolations, 0);
  assert.equal(val.metrics.crossStaggerViolations, 0);
});

test('Dual-Window Radix-2 FFT external audio audit removes ghosts, merges sustain retriggers, masks bass partials, and recovers missed D5', () => {
  const sr = 22050;
  const durSec = 3.0;
  const mono = new Float32Array(Math.floor(sr * durSec));
  const addPianoTone = (startSec, lenSec, midi, amp, withHammer = true) => {
    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const i0 = Math.floor(startSec * sr);
    const n = Math.min(mono.length - i0, Math.floor(lenSec * sr));
    for (let s = 0; s < n; s++) {
      const t = s / sr;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 1.1);
      let sample = 0;
      for (let k = 1; k <= 5; k++) {
        const fk = f0 * k * Math.sqrt(1 + 0.00025 * k * k);
        if (fk < sr * 0.45) sample += (1 / (k * k)) * Math.sin(2 * Math.PI * fk * t);
      }
      if (withHammer && t < 0.025) {
        sample += 0.35 * Math.sin(2 * Math.PI * 3600 * t) * Math.exp(-t * 140);
      }
      mono[i0 + s] += sample * env * amp;
    }
  };

  // Real bass C3 (48) at t=0.20s with strong inharmonic partials (k=2..8 reaches C4, G4, C5, E5, G5...)
  addPianoTone(0.20, 1.3, 48, 0.32, true);
  // Real sustained A4 (69) at t=0.60s (MIDI will also carry a fake sustain-tail retrigger at t=1.10s!)
  addPianoTone(0.60, 1.1, 69, 0.30, true);
  // Real missed melody D5 (74) at t=1.90s — present in audio, completely missing from MIDI!
  addPianoTone(1.90, 0.65, 74, 0.34, true);

  const midiNotes = [
    { startMs: 200, endMs: 1400, durMs: 1200, keyDurMs: 1200, midi: 48, velocity: 95, channel: 0, trackId: '2:0' },
    { startMs: 600, endMs: 1050, durMs: 450, keyDurMs: 450, midi: 69, velocity: 92, channel: 0, trackId: '1:0' },
    // Fake sustain-tail retrigger of A4 (69) at 1100ms (no new hammer strike, decaying tail)
    { startMs: 1100, endMs: 1550, durMs: 450, keyDurMs: 450, midi: 69, velocity: 48, channel: 0, trackId: '1:0' },
    // Silent low-velocity ghost F#5 (78) at 1500ms (zero energy in audio)
    { startMs: 1500, endMs: 1800, durMs: 300, keyDurMs: 300, midi: 78, velocity: 28, channel: 0, trackId: '1:0' }
  ];

  const { auditedNotes, stats } = auditNotesWithMonoPcm(midiNotes, mono, sr, {
    isExternalAudio: true,
    recoverMissedMelody: true
  });

  assert.ok(stats.ghostNotesRemoved >= 1, `expected ghost removed, got ${JSON.stringify(stats)}`);
  assert.ok(stats.sustainRetriggersMerged >= 1, `expected sustain retrigger merged, got ${JSON.stringify(stats)}`);
  assert.ok(stats.missedMelodyRecovered >= 1, `expected D5 recovered, got ${JSON.stringify(stats)}`);
  assert.equal(auditedNotes.some((n) => n.midi === 78), false, 'silent ghost F#5 must be removed');
  assert.equal(auditedNotes.filter((n) => n.midi === 69).length, 1, 'duplicate sustain retrigger A4 must be merged');
  const recD5 = auditedNotes.find((n) => n.midi === 74 && n.recoveredByDsp);
  assert.ok(recD5 && Math.abs(recD5.startMs - 1900) <= 100, `expected D5 near 1900ms, got ${JSON.stringify(recD5)}`);
});

test('Unlimited song library strips heavy payloads, extracts v3/v5 metadata, and filters/sorts 160+ songs without cap', () => {
  const sampleV5 = [{
    name: 'Orchestra Sky',
    bpm: 132,
    pitch: 'F',
    tracks: [
      { instrument: 'GrandPiano', notes: [{ time: 0, key: 0 }, { time: 45000, key: 4 }] },
      { instrument: 'Harp', notes: [{ time: 500, key: 7 }] },
      { instrument: 'Horn', notes: [{ time: 62500, key: 12 }] }
    ]
  }];
  const sampleV3 = [{
    name: 'Solo Harp',
    bpm: 96,
    pitchLevel: 7,
    songNotes: [{ time: 0, key: '1Key0' }, { time: 18000, key: '1Key4' }]
  }];

  const metaV5 = extractSongLibraryMeta({ id: 'midi::orch', fileName: 'orch.mid', rawJson: sampleV5, midiVariants: { enhanced: sampleV5, classic: sampleV5 } });
  assert.equal(metaV5.bpm, 132);
  assert.equal(metaV5.pitch, 'F');
  assert.equal(metaV5.layerCount, 3);
  assert.equal(metaV5.noteCount, 4);
  assert.equal(metaV5.durationMs, 62500);
  assert.equal(metaV5.sourceType, 'midi');
  assert.equal(metaV5.hasMidiVariants, true);

  const leanV3 = normalizeLibraryMetaRecord({
    id: 'sheet::solo',
    name: 'Solo Harp',
    fileName: 'solo.json',
    rawJson: sampleV3,
    lyrics: [{ timeMs: 1000, text: 'La' }],
    favorite: true,
    updatedAt: 1000
  });
  assert.equal('rawJson' in leanV3, false, 'normalized metadata must strip rawJson from RAM');
  assert.equal('midiVariants' in leanV3, false, 'normalized metadata must strip midiVariants from RAM');
  assert.equal(leanV3.pitch, 'G');
  assert.equal(leanV3.layerCount, 1);
  assert.equal(leanV3.durationMs, 18000);
  assert.equal(leanV3.sourceType, 'sheet');
  assert.equal(leanV3.hasLyrics, true);
  assert.equal(leanV3.favorite, true);

  // Build 160 songs (well beyond the old 25-song cap)
  const manySongs = [];
  for (let i = 0; i < 160; i++) {
    manySongs.push({
      id: `song_${i}`,
      name: `Track ${String(i + 1).padStart(3, '0')}`,
      fileName: i % 3 === 0 ? `midi_${i}.mid` : `sheet_${i}.json`,
      sourceType: i % 3 === 0 ? 'midi' : 'sheet',
      layerCount: i % 4 === 0 ? 1 : (i % 12) + 2,
      bpm: 70 + (i % 100),
      pitch: ['C', 'D', 'F', 'G'][i % 4],
      durationMs: (i + 1) * 1000,
      favorite: i % 10 === 0,
      updatedAt: 10000 + i
    });
  }

  const allSorted = filterAndSortPlaylist(manySongs, { category: 'all', sortBy: 'recent' });
  assert.equal(allSorted.length, 160, 'must preserve all 160 songs with no 25-song cap');
  assert.equal(allSorted[0].id, 'song_159');

  const favOnly = filterAndSortPlaylist(manySongs, { category: 'fav', sortBy: 'nameAsc' });
  assert.equal(favOnly.length, 16);
  assert.equal(favOnly[0].id, 'song_0');

  const soloOnly = filterAndSortPlaylist(manySongs, { category: 'solo' });
  assert.equal(soloOnly.length, 40);
  assert.ok(soloOnly.every((s) => s.layerCount === 1));

  const ensembleOnly = filterAndSortPlaylist(manySongs, { category: 'ensemble', sortBy: 'layersDesc' });
  assert.equal(ensembleOnly.length, 120);
  assert.ok(ensembleOnly[0].layerCount >= ensembleOnly[ensembleOnly.length - 1].layerCount);

  const midiSearch = filterAndSortPlaylist(manySongs, { category: 'midi', query: 'track 001' });
  assert.equal(midiSearch.length, 1);
  assert.equal(midiSearch[0].id, 'song_0');

  const byDur = filterAndSortPlaylist(manySongs, { sortBy: 'durationDesc' });
  assert.equal(byDur[0].durationMs, 160000);
});

test('Multi-layer grid layout paginates 24 layers cleanly, handles active/muted fallback, and computeGridMetrics never overflows small cards', () => {
  // 24 layers in paged mode with 4 columns -> 8 per page -> 3 pages
  const p0 = computeMultiGridLayout({ totalLayers: 24, mode: 'paged', colsSetting: '4', page: 0, viewportWidth: 1440 });
  assert.equal(p0.effectiveCols, 4);
  assert.equal(p0.pageSize, 8);
  assert.equal(p0.totalPages, 3);
  assert.deepEqual(p0.visibleIndices, [0, 1, 2, 3, 4, 5, 6, 7]);

  const p2 = computeMultiGridLayout({ totalLayers: 24, mode: 'paged', colsSetting: '4', page: 99, viewportWidth: 1440 });
  assert.equal(p2.currentPage, 2, 'out-of-range page must clamp to last page');
  assert.deepEqual(p2.visibleIndices, [16, 17, 18, 19, 20, 21, 22, 23]);

  // 24 layers with 3 columns -> 6 per page -> 4 pages
  const p3col = computeMultiGridLayout({ totalLayers: 24, mode: 'paged', colsSetting: '3', page: 1, viewportWidth: 1440 });
  assert.equal(p3col.pageSize, 6);
  assert.equal(p3col.totalPages, 4);
  assert.deepEqual(p3col.visibleIndices, [6, 7, 8, 9, 10, 11]);

  // Active-only mode filters muted layers
  const audibleMask = Array.from({ length: 16 }, (_, i) => i % 4 === 0);
  const act = computeMultiGridLayout({ totalLayers: 16, mode: 'active', audibleMask, viewportWidth: 1440 });
  assert.equal(act.allMutedFallback, false);
  assert.deepEqual(act.visibleIndices, [0, 4, 8, 12]);

  // Active-only fallback when all layers muted must never show blank stage
  const allMuted = computeMultiGridLayout({
    totalLayers: 10,
    mode: 'active',
    audibleMask: new Array(10).fill(false),
    viewportWidth: 1440
  });
  assert.equal(allMuted.allMutedFallback, true);
  assert.equal(allMuted.visibleIndices.length, 10);

  // Small card canvas dimensions must never produce negative offsets or overflowing grids
  const tiny = computeGridMetrics(140, 36, 5, 3);
  assert.ok(tiny.offsetX >= 0, `offsetX must be >= 0, got ${tiny.offsetX}`);
  assert.ok(tiny.offsetY >= 0, `offsetY must be >= 0, got ${tiny.offsetY}`);
  const gridW = tiny.cell * 5 + tiny.gap * 4;
  const gridH = tiny.cell * 3 + tiny.gap * 2;
  assert.ok(gridW <= 140.01, `gridW ${gridW} must fit inside 140px`);
  assert.ok(gridH <= 36.01, `gridH ${gridH} must fit inside 36px`);
});

test('On-demand lazy i18n loads individual locale chunks and translates with interpolation', async () => {
  const viRes = await initI18n('vi');
  assert.equal(viRes.locale, 'vi');
  assert.equal(t('playlist.title'), 'Danh sách bài hát');
  assert.equal(t('playlist.countTotal', { count: 42 }), '42 bài');

  const jaRes = await setLanguage('ja');
  assert.equal(jaRes.locale, 'ja');
  assert.equal(t('playlist.title'), 'プレイリスト');
  assert.equal(t('playlist.countTotal', { count: 7 }), '7 曲');

  const enRes = await setLanguage('en');
  assert.equal(enRes.locale, 'en');
  assert.equal(t('playlist.title'), 'Playlist');
  assert.equal(t('grid.showingCount', { shown: 8, total: 24 }), '8/24 layers');
});

test('Safe zero-innerHTML DOM & SVG sprite helpers work cleanly in headless environments', () => {
  const iconDesc = svgUse('play', 16);
  assert.equal(iconDesc.tagName, 'svg');
  assert.equal(iconDesc.iconName, 'play');
  assert.equal(iconDesc.size, 16);

  const badgeDesc = createLayerIconBadgeElement('circle');
  assert.equal(badgeDesc.tagName, 'svg');
  assert.equal(badgeDesc.iconName, 'layerCircle');

  let replaced = false;
  const mockBtn = {
    textContent: 'old',
    replaceChildren: () => { replaced = true; }
  };
  clearChildren(mockBtn);
  assert.equal(replaced, true);

  setButtonIconText(mockBtn, 'play', 'Play Song');
  assert.equal(mockBtn.textContent, 'Play Song');

  setIcon(mockBtn, 'close', 13);
  assert.equal(mockBtn.textContent, '');
});

test('Multi-finger Solo (5, 6, 7, 8 & Unlimited/0) fixes falsy-0 trap, emits dense chords, and passes 14/14 invariants', () => {
  assert.deepEqual(normalizeSoloPolyphony(0), { maxPolyphony: 15, isUnlimitedPoly: true, optionValue: 0 });
  assert.deepEqual(normalizeSoloPolyphony('0'), { maxPolyphony: 15, isUnlimitedPoly: true, optionValue: 0 });
  assert.deepEqual(normalizeSoloPolyphony('unlimited'), { maxPolyphony: 15, isUnlimitedPoly: true, optionValue: 0 });
  assert.deepEqual(normalizeSoloPolyphony(6), { maxPolyphony: 6, isUnlimitedPoly: false, optionValue: 6 });
  assert.deepEqual(normalizeSoloPolyphony(undefined, 3), { maxPolyphony: 3, isUnlimitedPoly: false, optionValue: 3 });

  // Build minimal Format-0 SMF containing two 12-note C-major piano chords
  const vlq = (v) => {
    const out = [v & 0x7f];
    let x = v >> 7;
    while (x > 0) {
      out.push((x & 0x7f) | 0x80);
      x >>= 7;
    }
    return out.reverse();
  };
  const evs = [[0, [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20]]];
  const chords = [
    [0, [48, 55, 60, 62, 64, 65, 67, 69, 71, 72, 76, 79]],
    [960, [50, 57, 62, 64, 65, 67, 69, 71, 72, 74, 77, 81]]
  ];
  for (const [tk, notes] of chords) {
    for (const m of notes) {
      evs.push([tk, [0x90, m, 96]]);
      evs.push([tk + 720, [0x80, m, 0]]);
    }
  }
  evs.sort((a, b) => a[0] - b[0]);
  const body = [];
  let prev = 0;
  for (const [tk, raw] of evs) {
    body.push(...vlq(Math.max(0, tk - prev)), ...raw);
    prev = tk;
  }
  body.push(0x00, 0xff, 0x2f, 0x00);
  const trkLen = body.length;
  const smfBytes = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0,
    0x4d, 0x54, 0x72, 0x6b, (trkLen >>> 24) & 255, (trkLen >>> 16) & 255, (trkLen >>> 8) & 255, trkLen & 255,
    ...body
  ]);
  const ab = smfBytes.buffer;

  const peaks = {};
  const counts = {};
  for (const poly of [3, 5, 6, 7, 8, 0]) {
    const dual = convertMidiDualStyles(ab, 'DenseChord.mid', {
      mode: 'solo',
      rootPitch: 'C',
      soloInstrument: 'GrandPiano',
      maxPolyphony: poly
    });
    const enh = dual.enhanced;
    assert.equal(enh.report.invariantOk, true, `enhanced poly=${poly} errors: ${JSON.stringify(enh.report.invariantErrors)}`);
    assert.equal(enh.report.invariantsPassed, 14);
    assert.equal(enh.report.unlimitedPolyphony, poly === 0);
    peaks[poly] = enh.report.maxSimultaneousKeys;
    counts[poly] = enh.report.noteCount;

    const cls = dual.classic;
    assert.equal(cls.report.invariantsPassed, 14, `classic poly=${poly} invariants failed`);
    assert.ok(cls.report.maxSimultaneousKeys >= (poly === 0 ? 10 : Math.min(poly, 5)), `classic poly=${poly} peak=${cls.report.maxSimultaneousKeys}`);
  }

  assert.ok(peaks[3] <= 3, `poly=3 peak should be <=3, got ${peaks[3]}`);
  assert.ok(peaks[5] >= 5, `poly=5 peak should be >=5, got ${peaks[5]}`);
  assert.ok(peaks[6] >= 6, `poly=6 peak should be >=6, got ${peaks[6]}`);
  assert.ok(peaks[7] >= 7, `poly=7 peak should be >=7, got ${peaks[7]}`);
  assert.ok(peaks[8] >= 8, `poly=8 peak should be >=8, got ${peaks[8]}`);
  assert.ok(peaks[0] >= 10, `unlimited peak should be >=10, got ${peaks[0]}`);
  assert.ok(counts[3] < counts[5] && counts[5] <= counts[6] && counts[6] <= counts[7] && counts[7] <= counts[8] && counts[8] < counts[0]);
});

test('Experimental Ultra Mode: 240/MAX FPS pacer, Ultra governor (4x DPR, 256 voices), 32-bit/96kHz WAV, and Ultra Audio Engine', () => {
  // 1. Frame Pacer: 240 FPS & Uncapped (0 / 'unlimited')
  assert.equal(normalizeFpsLimit(240), 240);
  assert.equal(normalizeFpsLimit(0), 0);
  assert.equal(normalizeFpsLimit('0'), 0);
  assert.equal(normalizeFpsLimit('unlimited'), 0);
  const uncapped = shouldRenderFrame(100.5, 100.0, 0);
  assert.equal(uncapped.render, true);
  assert.equal(uncapped.nextLastPerf, 100.5);
  const fps240Skip = shouldRenderFrame(102.0, 100.0, 240);
  assert.equal(fps240Skip.render, false);
  const fps240Draw = shouldRenderFrame(104.2, 100.0, 240);
  assert.equal(fps240Draw.render, true);

  // 2. Performance Governor Ultra mode & 256-voice polyphony budget
  assert.equal(normalizePerfMode('ULTRA'), 'ultra');
  assert.equal(computeMobilePolyphonyBudget({ ultraAudio: true, liteActive: true, tier: 'low', shedLevel: 2 }), 256);

  const phone = detectDevicePerfProfile({
    innerWidth: 390,
    innerHeight: 844,
    maxTouchPoints: 5,
    hardwareConcurrency: 6,
    deviceMemory: 6,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)',
    coarsePointer: true
  });
  assert.equal(isLiteProfileActive('ultra', phone), false);
  const ultraGov = new MobilePerformanceGovernor(phone);
  ultraGov.setPerfMode('ultra');
  for (let i = 0; i < 40; i++) {
    ultraGov.recordRenderedFrame({ perfNow: 1000 + i * 24, workMs: 20, fpsLimit: 0, isPlaying: true, isRecording: false });
  }
  assert.equal(ultraGov.shedLevel, 0, 'Ultra mode must never shed effects');
  const uDir = ultraGov.resolveDirectives({
    perfMode: 'ultra',
    experimentalMode: true,
    bgEffect: 'cosmos',
    bgAudioReactive: true,
    particlesEnabled: true,
    viewMode: 'multi',
    focusLayer: -1,
    isPlaying: true,
    isRecording: false
  });
  assert.equal(uDir.ultraActive, true);
  assert.equal(uDir.dprCap, 4.0);
  assert.equal(uDir.timelineMinIntervalMs, 0);
  assert.equal(uDir.stripMinIntervalMs, 0);
  assert.equal(uDir.effectiveBgEffect, 'cosmos');
  assert.equal(uDir.effectiveParticles, true);

  // 3. 32-bit IEEE Float WAV encoder (96kHz stereo roundtrip)
  const chL = new Float32Array([0.0, 0.5, -0.75, 1.0]);
  const chR = new Float32Array([-0.25, 0.25, 0.0, -1.0]);
  const wavBuf = encodeWavChannels32BitFloat([chL, chR], 96000);
  const dv = new DataView(wavBuf);
  assert.equal(wavBuf.byteLength, 44 + 4 * 2 * 4);
  assert.equal(dv.getUint16(20, true), 3, 'WAVE_FORMAT_IEEE_FLOAT = 3');
  assert.equal(dv.getUint16(22, true), 2, 'stereo channels');
  assert.equal(dv.getUint32(24, true), 96000, '96kHz sample rate');
  assert.equal(dv.getUint16(34, true), 32, '32 bits per sample');
  assert.ok(Math.abs(dv.getFloat32(44, true) - 0.0) < 1e-6);
  assert.ok(Math.abs(dv.getFloat32(48, true) - (-0.25)) < 1e-6);
  assert.ok(Math.abs(dv.getFloat32(52, true) - 0.5) < 1e-6);
  assert.ok(Math.abs(dv.getFloat32(60, true) - (-0.75)) < 1e-6);

  // 4. SkyAudioEngine Ultra Mastering (256 voices, 432/444 Hz concert pitch, 0.1-4.0x speed, ±24 transpose)
  const eng = new SkyAudioEngine();
  eng.setUltraAudioMaster(true);
  assert.equal(eng.maxVoices, 256);

  eng.setConcertTuningHz(432);
  assert.equal(eng.concertTuningHz, 432);
  assert.ok(Math.abs(eng.tuningDetuneCents - (-31.76665)) < 0.05);

  eng.setConcertTuningHz(444);
  assert.equal(eng.concertTuningHz, 444);
  assert.ok(Math.abs(eng.tuningDetuneCents - 15.667) < 0.05);

  eng.setConcertTuningHz(440);
  assert.equal(eng.tuningDetuneCents, 0);

  eng.setPlaybackRate(0.1);
  assert.equal(eng.playbackRate, 0.1);
  eng.setPlaybackRate(4.0);
  assert.equal(eng.playbackRate, 4.0);

  eng.setExtendedTranspose(false);
  eng.setTranspose(20);
  assert.equal(eng.transposeSemitones, 12);

  eng.setExtendedTranspose(true);
  eng.setTranspose(24);
  assert.equal(eng.transposeSemitones, 24);
  eng.setTranspose(-24);
  assert.equal(eng.transposeSemitones, -24);

  eng.setHumanizerEnabled(true);
  const snap = eng.getTelemetrySnapshot();
  assert.equal(snap.maxVoices, 256);
  assert.equal(snap.ultraAudioMaster, true);
  assert.equal(snap.concertTuningHz, 440);
});

test('videoContainerFixer: fixWebmDuration patches infinite Segment size and injects exact float64 Duration', () => {
  // Synthetic WebM: EBML header + Segment(unknown 8B size) + Info(TimestampScale=1_000_000) + Tracks + Cluster(ts=12000, SimpleBlock +500)
  const ebmlBody = new Uint8Array([0x42, 0x86, 0x81, 0x01]); // EBMLVersion = 1
  const ebml = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x80 | ebmlBody.length, ...ebmlBody]);

  // TimestampScale (0x2AD7B1) = 1_000_000 (0x0F4240, 3 bytes)
  const infoBody = new Uint8Array([0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]);
  const info = new Uint8Array([0x15, 0x49, 0xa9, 0x66, 0x80 | infoBody.length, ...infoBody]);

  // Dummy Tracks element (0x1654AE6B, size 2)
  const tracks = new Uint8Array([0x16, 0x54, 0xae, 0x6b, 0x82, 0x00, 0x00]);

  // Cluster (0x1F43B675) with Timestamp (0xE7) = 12000 (0x2EE0) and SimpleBlock (0xA3) Track=1, relTc=+500 (0x01F4), flags=0x80
  const clusterBody = new Uint8Array([
    0xe7, 0x82, 0x2e, 0xe0,
    0xa3, 0x84, 0x81, 0x01, 0xf4, 0x80
  ]);
  const cluster = new Uint8Array([0x1f, 0x43, 0xb6, 0x75, 0x80 | clusterBody.length, ...clusterBody]);

  const segHeader = new Uint8Array([
    0x18, 0x53, 0x80, 0x67,
    0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff // unknown/infinite size
  ]);

  const raw = new Uint8Array(ebml.length + segHeader.length + info.length + tracks.length + cluster.length);
  let p = 0;
  for (const part of [ebml, segHeader, info, tracks, cluster]) {
    raw.set(part, p);
    p += part.length;
  }

  // Case A: explicit durationMs = 12500
  const fixedAb = fixWebmDuration(raw.buffer, 12500);
  const fixed = new Uint8Array(fixedAb);
  assert.equal(fixed.length, raw.length + 11, 'should splice 11-byte Duration element into Info');

  // Verify Segment size is finite and equals remaining segment body length
  const segSizePos = ebml.length + 4;
  assert.equal(fixed[segSizePos], 0x01, 'Segment size keeps 8-byte VINT marker');
  let segBodyLen = 0;
  for (let i = 1; i < 8; i++) segBodyLen = segBodyLen * 256 + fixed[segSizePos + i];
  const expectedSegBody = fixed.length - (segSizePos + 8);
  assert.equal(segBodyLen, expectedSegBody, 'Segment size must equal exact finite byte length');

  // Verify Info size grew by 11 and ends with 0x44 0x89 0x88 + float64BE(12500)
  const infoSizePos = segSizePos + 8 + 4;
  assert.equal(fixed[infoSizePos], 0x80 | (infoBody.length + 11));
  const durPos = infoSizePos + 1 + infoBody.length;
  assert.equal(fixed[durPos], 0x44);
  assert.equal(fixed[durPos + 1], 0x89);
  assert.equal(fixed[durPos + 2], 0x88);
  const patchedDur = new DataView(fixedAb).getFloat64(durPos + 3, false);
  assert.equal(patchedDur, 12500);

  // Case B: durationMs = 0 -> falls back to Cluster timestamp + SimpleBlock relative timecode (12000 + 500)
  const fixedFromCluster = fixWebmDuration(raw.buffer, 0);
  const clusterDur = new DataView(fixedFromCluster).getFloat64(durPos + 3, false);
  assert.equal(clusterDur, 12500);
});

test('videoContainerFixer: fixMp4Duration patches zero durations across mvhd, mvex/mehd, trak/tkhd, and mdia/mdhd', () => {
  const makeBox = (type, payloadBytes) => {
    const out = new Uint8Array(8 + payloadBytes.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, out.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(payloadBytes, 8);
    return out;
  };
  const concat = (...arrs) => {
    const total = arrs.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  };

  // ftyp (minimal)
  const ftyp = makeBox('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]));

  // mvhd v0 (timescale=1000 @ +12, duration=0 @ +16)
  const mvhdPayload = new Uint8Array(24);
  new DataView(mvhdPayload.buffer).setUint32(12, 1000, false);
  new DataView(mvhdPayload.buffer).setUint32(16, 0, false);
  const mvhd = makeBox('mvhd', mvhdPayload);

  // mvex -> mehd v0 (fragment_duration=0 @ +4)
  const mehd = makeBox('mehd', new Uint8Array(8));
  const mvex = makeBox('mvex', mehd);

  // trak -> tkhd v0 (duration=0 @ +20) + mdia -> mdhd v0 (timescale=48000 @ +12, duration=0 @ +16)
  const tkhdPayload = new Uint8Array(28);
  const tkhd = makeBox('tkhd', tkhdPayload);
  const mdhdPayload = new Uint8Array(24);
  new DataView(mdhdPayload.buffer).setUint32(12, 48000, false);
  const mdhd = makeBox('mdhd', mdhdPayload);
  const mdia = makeBox('mdia', mdhd);
  const trak = makeBox('trak', concat(tkhd, mdia));

  const moov = makeBox('moov', concat(mvhd, mvex, trak));
  const mp4 = concat(ftyp, moov);

  const patchedAb = fixMp4Duration(mp4.buffer, 15250);
  const dv = new DataView(patchedAb);

  // Compute exact offsets of each box payload inside patchedAb
  const moovPayloadStart = ftyp.length + 8;
  const mvhdPayloadStart = moovPayloadStart + 8;
  const mvexPayloadStart = moovPayloadStart + mvhd.length + 8;
  const mehdPayloadStart = mvexPayloadStart + 8;
  const trakPayloadStart = moovPayloadStart + mvhd.length + mvex.length + 8;
  const tkhdPayloadStart = trakPayloadStart + 8;
  const mdiaPayloadStart = trakPayloadStart + tkhd.length + 8;
  const mdhdPayloadStart = mdiaPayloadStart + 8;

  assert.equal(dv.getUint32(mvhdPayloadStart + 16, false), 15250, 'mvhd duration patched to 15250ms');
  assert.equal(dv.getUint32(mehdPayloadStart + 4, false), 15250, 'mehd fragment_duration patched to 15250ms');
  assert.equal(dv.getUint32(tkhdPayloadStart + 20, false), 15250, 'tkhd duration patched to 15250ms');
  assert.equal(dv.getUint32(mdhdPayloadStart + 16, false), 732000, 'mdhd duration patched in 48kHz timescale (15.25*48000)');
});

test('Body Resonance toggle & Constellation + Ambient Glow board rendering work cleanly without errors', () => {
  const eng = new SkyAudioEngine();
  assert.equal(eng.bodyResonanceEnabled, false);
  eng.setBodyResonanceEnabled(true);
  assert.equal(eng.bodyResonanceEnabled, true);
  eng.setBodyResonanceEnabled(false);
  assert.equal(eng.bodyResonanceEnabled, false);

  let quadCurveCalls = 0;
  const mockCtx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    quadraticCurveTo() { quadCurveCalls++; },
    fill() {},
    stroke() {},
    fillRect() {},
    clearRect() {},
    fillText() {},
    setLineDash() {},
    drawImage() {}
  };

  const layer = { color: '#38bdf8', rgb: '56, 189, 248', icon: 'border', index: 0, sustainEnabled: false };
  const notesWindow = [
    { note: { key: 2, time: 1000, durationMs: 0, isHeld: false }, dtMs: -280, layer },
    { note: { key: 7, time: 1180, durationMs: 0, isHeld: false }, dtMs: -100, layer },
    { note: { key: 11, time: 1260, durationMs: 0, isHeld: false }, dtMs: -20, layer }
  ];

  renderSkyBoardToContext(mockCtx, 500, 300, {
    notesWindow,
    showApproach: true,
    approachWindowMs: 500,
    hitFadeMs: 420,
    mergedMode: false,
    singleLayerColor: layer.color,
    singleLayerRgb: layer.rgb,
    manualFlashes: new Map(),
    liveHolds: new Map(),
    globalSustain: true,
    particlesEnabled: true,
    ultraFx: true,
    constellationEnabled: true,
    ambientGlowEnabled: true,
    nowPerf: 2000
  });

  assert.ok(quadCurveCalls >= 4, `expected constellation threads to draw outer+inner quadratic curves for 2 melody links, got ${quadCurveCalls}`);
});

test('Crystal Sky keys, dual approach rings, and rising embers remain zero-gradient and zero-clip in Ultra and Lite modes', () => {
  const counts = { radial: 0, linear: 0, clip: 0, lighter: 0, fills: 0, strokes: 0 };
  let compositeOp = 'source-over';
  const noop = () => {};
  const spyCtx = {
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: () => { counts.fills++; },
    strokeRect: () => { counts.strokes++; },
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    rect: noop,
    roundRect: noop,
    quadraticCurveTo: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    setLineDash: noop,
    setTransform: noop,
    fillText: noop,
    fill: () => { counts.fills++; },
    stroke: () => { counts.strokes++; },
    clip: () => { counts.clip++; },
    createRadialGradient: () => {
      counts.radial++;
      return { addColorStop: noop };
    },
    createLinearGradient: () => {
      counts.linear++;
      return { addColorStop: noop };
    },
    get globalCompositeOperation() {
      return compositeOp;
    },
    set globalCompositeOperation(v) {
      compositeOp = v;
      if (v === 'lighter') counts.lighter++;
    },
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic'
  };

  const layer = { index: 0, color: '#7dd3fc', rgb: [125, 211, 252], icon: 'border', sustainEnabled: true };
  const notesWindow = [
    { dtMs: 220, note: { key: 0, isHeld: false, durationMs: 0 }, layer },
    { dtMs: -25, note: { key: 7, isHeld: false, durationMs: 0 }, layer },
    { dtMs: -140, note: { key: 14, isHeld: true, durationMs: 600 }, layer }
  ];

  // Ultra / Full crystal path
  renderSkyBoardToContext(spyCtx, 480, 290, {
    notesWindow,
    showApproach: true,
    approachWindowMs: 650,
    hitFadeMs: 420,
    mergedMode: false,
    singleLayerColor: layer.color,
    singleLayerRgb: layer.rgb,
    globalSustain: true,
    showKeyLabels: true,
    particlesEnabled: true,
    ultraFx: true,
    liteMode: false,
    constellationEnabled: true,
    ambientGlowEnabled: true,
    baseBlitted: false,
    nowPerf: 1500
  });

  // Lite fallback path
  renderSkyBoardToContext(spyCtx, 480, 290, {
    notesWindow,
    showApproach: true,
    approachWindowMs: 650,
    hitFadeMs: 420,
    mergedMode: false,
    singleLayerColor: layer.color,
    singleLayerRgb: layer.rgb,
    globalSustain: true,
    showKeyLabels: false,
    particlesEnabled: true,
    ultraFx: false,
    liteMode: true,
    baseBlitted: false,
    nowPerf: 1516
  });

  assert.ok(counts.fills > 20 && counts.strokes > 10, 'crystal board should draw facets, borders, and approach rings');
  assert.equal(counts.radial, 0, 'must not call createRadialGradient per frame');
  assert.equal(counts.linear, 0, 'must not call createLinearGradient per frame');
  assert.equal(counts.clip, 0, 'must not call clip() per frame');
  assert.equal(counts.lighter, 0, 'must not use lighter globalCompositeOperation');
});

test('StarfieldRenderer draws sunbeams and upgraded parallax sky effects cleanly in normal and lite modes', () => {
  const sf = new StarfieldRenderer(null, 40);
  sf.setConfig({ audioReactive: true });
  sf.setAudioLevel(0.6);
  sf.meteors[0].life = 0.4;

  const modes = ['sunbeams', 'aurora', 'sakura', 'stars', 'meteor', 'cosmos'];
  for (const lite of [false, true]) {
    sf.setLiteMode(lite);
    assert.equal(sf.liteMode, lite);

    for (const mode of modes) {
      let draws = 0;
      const noop = () => {};
      const mockCtx = {
        globalAlpha: 1,
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineCap: 'butt',
        save: noop,
        restore: noop,
        translate: noop,
        rotate: noop,
        scale: noop,
        beginPath: noop,
        closePath: noop,
        moveTo: noop,
        lineTo: noop,
        quadraticCurveTo: noop,
        arc: noop,
        fillRect: () => { draws++; },
        fill: () => { draws++; },
        stroke: () => { draws++; }
      };

      sf.setEffect(mode);
      sf.drawEffect(mockCtx, 1280, 720, 2.5, 0.016);
      assert.ok(draws > 0, `expected StarfieldRenderer mode "${mode}" (lite=${lite}) to issue draw calls`);
    }
  }
});

test('drawSpectrumBar renders upper waveform bars and mirrored water reflection below baseline', () => {
  const rects = [];
  let horizonLines = 0;
  const mockCtx = {
    fillStyle: '',
    save() {},
    restore() {},
    beginPath() {},
    roundRect(x, y, w, h) {
      rects.push({ x, y, w, h });
    },
    rect(x, y, w, h) {
      rects.push({ x, y, w, h });
    },
    fillRect() {
      horizonLines++;
    },
    fill() {}
  };

  const freqData = new Uint8Array(64);
  for (let i = 0; i < freqData.length; i++) {
    freqData[i] = 90 + ((i * 7) % 140);
  }

  const y = 100;
  const h = 60;
  const baselineY = y + h * 0.66;
  drawSpectrumBar(mockCtx, freqData, 0, y, 400, h, '125, 211, 252', false);

  const upperBars = rects.filter((r) => r.y < baselineY);
  const reflectionBars = rects.filter((r) => r.y >= baselineY);
  assert.ok(horizonLines >= 1, 'should draw subtle mirror horizon hairline');
  assert.ok(upperBars.length >= 64, `expected at least 64 upper mirrored bars, got ${upperBars.length}`);
  assert.ok(reflectionBars.length >= 64, `expected at least 64 lower water-reflection bars, got ${reflectionBars.length}`);
});
