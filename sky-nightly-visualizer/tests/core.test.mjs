import test from 'node:test';
import assert from 'node:assert/strict';

import { WaterfallFxPool } from '../src/renderer/waterfallFx.js';
import { renderSkyBoardToContext } from '../src/renderer/skyBoardRenderer.js';
import { normalizeFpsLimit, shouldRenderFrame } from '../src/utils/framePacer.js';
import {
  normalizeLanguageSetting,
  resolveBrowserLanguage,
  resolveEffectiveLocale
} from '../src/i18n/index.js';
import { store, getEffectiveViewMode } from '../src/state/store.js';
import {
  StageNoteStripController,
  resolveStageStripLayerIndex
} from '../src/ui/stageNoteStripController.js';
import { convertMidiDualStyles } from '../src/parser/midiParser.js';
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
