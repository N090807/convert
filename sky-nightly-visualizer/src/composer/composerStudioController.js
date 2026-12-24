/**
 * Sky Nightly v5 Sheet Studio (Composer) Controller:
 * - Multi-track sequencer grid with hold span dragging (holdCols >= 2)
 * - Per-column tempo changers (1x, 1/2, 1/4, 1/8) & page breakpoints
 * - Draw / Erase / Select tools, Copy / Paste / Clear, Insert / Append / Delete columns
 * - 60-step Undo / Redo history
 * - Synced interactive Sky Pad + active keyboard layout step-input
 * - In-studio preview playback with safe snapshot restoration on cancel
 * - Apply directly to Visualizer & export Hybrid JSON
 */

import { applySelectionHold } from './selectionHold.js';
import { PITCH_OFFSETS, getKeyboardLayout } from '../config/skyConstants.js';
import { getLayerColorEntry } from '../config/palette.js';
import { store } from '../state/store.js';
import { t } from '../i18n/index.js';
import { parseSkysheet } from '../parser/skysheetParser.js';
import { exportModifiedSkysheet, exportPureV5Skysheet, sanitizeExportBaseName } from '../parser/skysheetExporter.js';
import { canvasManager } from '../renderer/canvasManager.js';
import { hitTestSkyKey, renderSkyBoard } from '../renderer/skyBoardRenderer.js';
import { WaterfallFxPool, dampScroll } from '../renderer/waterfallFx.js';
import { populateInstrumentSelect } from '../ui/multiGridView.js';
import { setButtonIconText, setIcon } from '../ui/icons.js';
import { openLayerInfoPopover } from '../ui/layerInfoPopover.js';
import { taskProgress } from '../ui/taskProgress.js';
import { showToast } from '../ui/toast.js';
import { workerClient } from '../workers/workerClient.js';
import {
  normalizeComposerBpm,
  COMPOSER_PITCH_NAMES,
  ComposerHistory,
  compileComposerDocToHybrid,
  computeColumnTimesMs,
  createBlankComposerDoc,
  findColumnAtTimeMs,
  getComposerInstSpec,
  importSkysheetToComposerDoc
} from './composerModel.js';
import {
  COMPOSER_COL_W,
  COMPOSER_HEADER_H,
  COMPOSER_LEGEND_W,
  computeWaterfallScrollForCol,
  getGridBodyWidth,
  getMaxScrollX,
  getMinScrollX,
  hitTestComposerGrid,
  renderComposerGrid
} from './composerGridRenderer.js';
import {
  getSkyStripBounds,
  hitTestComposerSkyStrip,
  renderComposerSkyStrip
} from './composerSkyStripRenderer.js';

export class ComposerStudioController {
  constructor(el, engine, actions) {
    this.el = el;
    this.engine = engine;
    this.actions = actions;

    this.history = new ComposerHistory();
    this.active = false;
    this.activeLayerIdx = 0;
    this.cursorCol = 0;
    this.selStart = null;
    this.selEnd = null;
    this.tool = 'draw'; // 'draw' | 'erase' | 'select'
    this.viewMode = 'sky'; // Default to Sky Music Nightly visual composer ('sky' | 'grid')
    this.playheadAnchorRatio = 0.26;
    this.scrollX = 0;
    this.renderScrollX = 0;
    this.skyScrollX = 0;
    this.renderSkyScrollX = 0;
    this.holdColsInput = 1;
    this.clipboard = null;
    this.autoStep = false;
    this.liveRec = false;

    this.isPreviewPlaying = false;
    this.previewColTimesMs = [];
    this.previewSong = null;
    this.snapshot = null;
    this.lastStrikeCol = -1;
    this.fxPool = new WaterfallFxPool();

    this.hoverCell = null;
    this.dragState = null;
    this.skyDrag = null;

    this.padManualFlashes = new Map();
    this.padLiveHolds = new Map();

    this.populateRootPitchSelect();
    this.bindEvents();
    store.on('lang:changed', () => {
      if (this.active) {
        this.syncToolbarUI();
        this.renderLayerList();
      }
    });
  }

  populateRootPitchSelect() {
    const sel = this.el.composerPitchSelect;
    if (!sel) return;
    sel.replaceChildren();
    for (const p of COMPOSER_PITCH_NAMES) {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p;
      sel.appendChild(opt);
    }
  }

  getActiveLayer() {
    const layers = this.history.doc.layers;
    if (!layers.length) return null;
    if (this.activeLayerIdx < 0 || this.activeLayerIdx >= layers.length) {
      this.activeLayerIdx = 0;
    }
    return layers[this.activeLayerIdx];
  }

  getActiveRange() {
    if (this.selStart !== null && this.selEnd !== null) {
      return [Math.min(this.selStart, this.selEnd), Math.max(this.selStart, this.selEnd)];
    }
    return [this.cursorCol, this.cursorCol];
  }

  clampCursor() {
    const maxCol = Math.max(0, this.history.doc.columnTempos.length - 1);
    this.cursorCol = Math.max(0, Math.min(maxCol, this.cursorCol));
    if (this.selStart !== null) this.selStart = Math.max(0, Math.min(maxCol, this.selStart));
    if (this.selEnd !== null) this.selEnd = Math.max(0, Math.min(maxCol, this.selEnd));
  }

  ensureColumnVisible(col, { centerOnAnchor = false } = {}) {
    const numCols = this.history.doc.columnTempos.length;
    const canvas = this.el.composerGridCanvas;
    if (canvas) {
      const minScroll = getMinScrollX(canvas, this.playheadAnchorRatio);
      const maxScroll = getMaxScrollX(canvas, numCols, this.playheadAnchorRatio);
      if (centerOnAnchor) {
        const target = computeWaterfallScrollForCol(canvas, col, this.playheadAnchorRatio);
        this.scrollX = Math.max(minScroll, Math.min(maxScroll, target));
      } else {
        const bodyW = getGridBodyWidth(canvas);
        const colLeft = col * COMPOSER_COL_W;
        const colRight = colLeft + COMPOSER_COL_W;
        if (colLeft < this.scrollX + COMPOSER_COL_W * 0.5 || colRight > this.scrollX + bodyW - COMPOSER_COL_W * 0.5) {
          const target = computeWaterfallScrollForCol(canvas, col, this.playheadAnchorRatio);
          this.scrollX = Math.max(minScroll, Math.min(maxScroll, target));
        }
      }
    }

    const skyCanvas = this.el.composerSkyStripCanvas;
    if (skyCanvas) {
      const b = getSkyStripBounds(skyCanvas, numCols, this.playheadAnchorRatio);
      const targetSky = b.scrollForCol(col);
      this.skyScrollX = Math.max(b.minScrollX, Math.min(b.maxScrollX, targetSky));
    }
  }

  setViewMode(nextMode) {
    const mode = nextMode === 'sky' ? 'sky' : 'grid';
    this.viewMode = mode;
    this.el.composerStudio?.classList.toggle('sky-view-mode', mode === 'sky');
    this.el.composerSkyViewWrap?.classList.toggle('hidden', mode !== 'sky');
    if (this.el.composerViewToggleGroup) {
      for (const btn of this.el.composerViewToggleGroup.querySelectorAll('button[data-cview]')) {
        btn.classList.toggle('active', btn.dataset.cview === mode);
      }
    }
    this.ensureColumnVisible(this.cursorCol, { centerOnAnchor: true });
    this.syncToolbarUi();
  }

  applyUserReverb() {
    const s = store.getState();
    const revOn = Boolean(s.reverbEnabled && s.reverbPreset !== 'off' && s.reverbWet > 0);
    this.engine.setReverb(revOn);
  }

  async open({ blank = false } = {}) {
    const s = store.getState();
    if (s.isRecording) {
      showToast('Hãy dừng quay video trước khi mở Chỉnh sửa', { type: 'warn' });
      return;
    }
    if (s.phoneStudio) {
      this.actions.togglePhoneStudio?.();
    }
    if (s.practiceActive || s.focusLayer >= 0) {
      this.actions.exitFocusAndPractice?.();
    }

    if (this.engine.isPlaying) {
      this.engine.pause();
      store.emit('playback:state', { isPlaying: false });
    }

    // Save snapshot so cancelling never corrupts the loaded player song
    this.snapshot = {
      song: s.song,
      rawJson: s.rawJson,
      sourceFileName: s.sourceFileName,
      seekMs: this.engine.getCurrentTimeMs(),
      compareWavActive: Boolean(s.compareWavActive)
    };

    if (this.engine.compareWavEnabled) {
      this.engine.setCompareWavEnabled(false);
    }

    const useBlank = blank || !s.song || s.song.isFreePlay;
    let initialDoc;
    if (useBlank) {
      initialDoc = createBlankComposerDoc({
        name: 'Bản nhạc mới',
        bpm: 120,
        pitch: 'C',
        reverb: Boolean(s.reverbEnabled && s.reverbPreset !== 'off'),
        instrument: s.song?.isFreePlay ? (s.song.layers?.[0]?.name || 'GrandPiano') : 'GrandPiano',
        columns: 32
      });
    } else if ((s.song.notes?.length || 0) > 800) {
      initialDoc = await taskProgress.run(
        'Mở chế độ Chỉnh sửa',
        (update) => workerClient.importToComposerDoc(s.rawJson, s.song, (pct, stage) => update(pct, stage)),
        { detail: `${s.song.notes.length.toLocaleString()} nốt` }
      );
    } else {
      initialDoc = importSkysheetToComposerDoc(s.rawJson, s.song);
    }

    this.history.reset(initialDoc);
    this.active = true;
    this.activeLayerIdx = 0;
    this.cursorCol = 0;
    this.selStart = null;
    this.selEnd = null;
    this.scrollX = 0;
    this.renderScrollX = 0;
    this.skyScrollX = 0;
    this.renderSkyScrollX = 0;
    this.isPreviewPlaying = false;
    this.previewSong = null;
    this.previewColTimesMs = [];
    this.lastStrikeCol = -1;
    this.fxPool.reset();
    this.hoverCell = null;
    this.dragState = null;
    this.padManualFlashes.clear();
    this.padLiveHolds.clear();

    document.body.classList.add('composer-active');
    this.el.composerStudio?.classList.remove('hidden');
    if (this.el.composerGridCanvas) canvasManager.register(this.el.composerGridCanvas);
    if (this.el.composerSkyStripCanvas) canvasManager.register(this.el.composerSkyStripCanvas);
    if (this.el.composerPadCanvas) canvasManager.register(this.el.composerPadCanvas);

    store.setState({ composerActive: true }, 'composer:changed', { active: true });
    this.el.openComposerBtn?.classList.add('active');

    this.setViewMode(this.viewMode);
    this.syncAllUi();
    requestAnimationFrame(() => {
      if (this.active) {
        this.ensureColumnVisible(this.cursorCol, { centerOnAnchor: true });
        this.renderScrollX = this.scrollX;
        this.renderSkyScrollX = this.skyScrollX;
      }
    });

    const instNames = [...new Set(this.history.doc.layers.map((l) => l.name))];
    if (instNames.length > 0 && typeof location !== 'undefined' && location.protocol !== 'file:') {
      this.engine.autoFetchSamples(instNames).then((cnt) => {
        if (cnt > 0) {
          store.emit('samples:updated');
          if (this.active) this.renderLayerList();
        }
      }).catch(() => {});
    }
  }

  close({ applied = false } = {}) {
    if (!this.active) return;
    this.closeExportMenu();
    this.stopPreview();
    this.active = false;
    this.dragState = null;
    this.hoverCell = null;

    document.body.classList.remove('composer-active');
    this.el.composerStudio?.classList.add('hidden');
    if (this.el.composerGridCanvas) canvasManager.unregister(this.el.composerGridCanvas);
    if (this.el.composerSkyStripCanvas) canvasManager.unregister(this.el.composerSkyStripCanvas);
    if (this.el.composerPadCanvas) canvasManager.unregister(this.el.composerPadCanvas);

    if (!applied && this.snapshot) {
      if (this.snapshot.song) {
        this.engine.loadSong(this.snapshot.song);
        this.applyUserReverb();
        if (this.snapshot.seekMs > 0) {
          this.engine.seek(this.snapshot.seekMs);
        }
        if (this.snapshot.compareWavActive && this.engine.hasReferenceWav()) {
          this.engine.setCompareWavEnabled(true);
        }
      } else {
        this.engine.stop();
        this.engine.song = null;
      }
    }
    this.snapshot = null;

    store.setState({ composerActive: false }, 'composer:changed', { active: false });
    this.el.openComposerBtn?.classList.remove('active');
  }

  closeExportMenu() {
    this.el.composerExportDropdown?.classList.add('hidden');
    this.el.composerExportBtn?.setAttribute('aria-expanded', 'false');
  }

  bindEvents() {
    this.el.composerExitBtn?.addEventListener('click', () => this.close({ applied: false }));
    this.el.composerPlayBtn?.addEventListener('click', () => this.togglePreviewPlay());
    this.el.composerApplyBtn?.addEventListener('click', () => this.applyToPlayer());

    this.el.composerExportBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.el.composerExportDropdown) {
        this.exportJson();
        return;
      }
      const willOpen = this.el.composerExportDropdown.classList.contains('hidden');
      this.closeExportMenu();
      if (willOpen) {
        this.el.composerExportDropdown.classList.remove('hidden');
        this.el.composerExportBtn.setAttribute('aria-expanded', 'true');
      }
    });

    this.el.composerExportJsonBtn?.addEventListener('click', () => {
      this.closeExportMenu();
      this.exportJson();
    });
    this.el.composerExportV5Btn?.addEventListener('click', () => {
      this.closeExportMenu();
      this.exportV5();
    });
    this.el.composerExportMidiBtn?.addEventListener('click', () => {
      this.closeExportMenu();
      this.exportMidi();
    });
    this.el.composerExportMp3Btn?.addEventListener('click', () => {
      this.closeExportMenu();
      this.exportAudioFormat('mp3', this.el.composerExportMp3Btn);
    });
    this.el.composerExportWavBtn?.addEventListener('click', () => {
      this.closeExportMenu();
      this.exportAudioFormat('wav', this.el.composerExportWavBtn);
    });
    this.el.composerExportFlacBtn?.addEventListener('click', () => {
      this.closeExportMenu();
      this.exportAudioFormat('flac', this.el.composerExportFlacBtn);
    });
    this.el.composerExportMobileCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeExportMenu();
    });

    document.addEventListener('click', (e) => {
      if (this.el.composerExportMenuAnchor && !this.el.composerExportMenuAnchor.contains(e.target)) {
        this.closeExportMenu();
      }
    });

    this.el.composerTitleInput?.addEventListener('change', () => {
      const val = this.el.composerTitleInput.value.trim() || 'Bản nhạc';
      if (val !== this.history.doc.name) {
        this.history.setMeta({ name: val });
        this.syncToolbarUi();
      }
    });

    this.el.composerBpmInput?.addEventListener('change', () => {
      const clamped = normalizeComposerBpm(this.el.composerBpmInput.value, this.history.doc.bpm);
      this.el.composerBpmInput.value = String(clamped);
      if (clamped !== this.history.doc.bpm) {
        this.stopPreview();
        this.history.setMeta({ bpm: clamped });
        this.syncToolbarUi();
      }
    });

    this.el.composerPitchSelect?.addEventListener('change', (e) => {
      this.stopPreview();
      this.history.setMeta({ pitch: e.target.value });
      this.syncToolbarUi();
      e.target.blur();
    });

    this.el.composerViewToggleGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cview]');
      if (!btn) return;
      this.setViewMode(btn.dataset.cview);
    });

    this.el.composerHoldMinusBtn?.addEventListener('click', () => {
      this.holdColsInput = Math.max(1, this.holdColsInput - 1);
      this.syncToolbarUi();
    });
    this.el.composerHoldPlusBtn?.addEventListener('click', () => {
      this.holdColsInput = Math.min(16, this.holdColsInput + 1);
      this.syncToolbarUi();
    });

    this.el.composerApplyHoldBtn?.addEventListener('click', () => {
      this.stopPreview();
      const count = applySelectionHold(this.history, this.activeLayerIdx, this.selStart, this.selEnd, this.holdColsInput);
      this.syncToolbarUi();
      showToast(t('composer.holdsChanged', { count }));
    });

    this.el.composerToolGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tool]');
      if (!btn) return;
      this.setTool(btn.dataset.tool);
    });

    this.el.composerTempoGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tc]');
      if (!btn) return;
      const tc = Number(btn.dataset.tc);
      const [a, b] = this.getActiveRange();
      this.stopPreview();
      this.history.setColumnTempo(a, b, tc);
      this.syncToolbarUi();
    });

    this.el.composerInsertColBtn?.addEventListener('click', () => {
      this.stopPreview();
      const tc = this.history.doc.columnTempos[this.cursorCol] ?? 0;
      this.history.insertColumns(this.cursorCol, 1, tc);
      this.clampCursor();
      this.syncToolbarUi();
    });

    this.el.composerAppend16Btn?.addEventListener('click', () => {
      this.stopPreview();
      this.history.appendColumns(16, 0);
      this.ensureColumnVisible(this.history.doc.columnTempos.length - 1);
      this.syncToolbarUi();
    });

    this.el.composerDeleteColBtn?.addEventListener('click', () => {
      if (this.history.doc.columnTempos.length <= 1) return;
      this.stopPreview();
      const [a, b] = this.getActiveRange();
      if (this.history.deleteColumns(a, b)) {
        this.cursorCol = a;
        this.selStart = null;
        this.selEnd = null;
        this.clampCursor();
        this.renderLayerList();
        this.syncToolbarUi();
      }
    });

    this.el.composerBreakpointBtn?.addEventListener('click', () => {
      this.history.toggleBreakpoint(this.cursorCol);
      this.syncToolbarUi();
    });

    this.el.composerUndoBtn?.addEventListener('click', () => this.undo());
    this.el.composerRedoBtn?.addEventListener('click', () => this.redo());
    this.el.composerCopyBtn?.addEventListener('click', () => this.copySelection());
    this.el.composerPasteBtn?.addEventListener('click', () => this.pasteAtCursor());
    this.el.composerClearSelBtn?.addEventListener('click', () => this.clearSelectionNotes());

    this.el.composerAddLayerBtn?.addEventListener('click', () => {
      this.stopPreview();
      const nextIdx = this.history.addLayer('GrandPiano');
      this.activeLayerIdx = nextIdx;
      this.renderLayerList();
      this.syncToolbarUi();
    });

    this.el.composerAutoStepChk?.addEventListener('change', () => {
      this.autoStep = Boolean(this.el.composerAutoStepChk.checked);
    });
    this.el.composerLiveRecChk?.addEventListener('change', () => {
      this.liveRec = Boolean(this.el.composerLiveRecChk.checked);
    });

    this.el.composerPrevColBtn?.addEventListener('click', () => this.moveCursor(-1, false));
    this.el.composerNextColBtn?.addEventListener('click', () => this.stepNextNightly());

    // Sky Music Nightly Left & Right Quick Rails
    this.el.composerSkyInsertBtn?.addEventListener('click', () => {
      this.stopPreview();
      const tc = this.history.doc.columnTempos[this.cursorCol] ?? 0;
      this.history.insertColumns(this.cursorCol, 1, tc);
      this.clampCursor();
      this.ensureColumnVisible(this.cursorCol, { centerOnAnchor: true });
      this.syncToolbarUi();
    });
    this.el.composerSkyDupBtn?.addEventListener('click', () => {
      this.stopPreview();
      const [a, b] = this.getActiveRange();
      const res = this.history.duplicateRange(a, b);
      if (res) {
        this.cursorCol = res.startCol;
        this.selStart = res.width > 1 ? res.startCol : null;
        this.selEnd = res.width > 1 ? res.endCol : null;
        this.ensureColumnVisible(res.startCol, { centerOnAnchor: true });
        this.renderLayerList();
        this.syncToolbarUi();
      }
    });
    this.el.composerSkyShiftUpBtn?.addEventListener('click', () => this.shiftSelectionKeys(1));
    this.el.composerSkyShiftDownBtn?.addEventListener('click', () => this.shiftSelectionKeys(-1));
    this.el.composerSkyClearColBtn?.addEventListener('click', () => this.clearSelectionNotes());
    this.el.composerSkyDelColBtn?.addEventListener('click', () => this.el.composerDeleteColBtn?.click());
    this.el.composerSkyPrevBtn?.addEventListener('click', () => this.moveCursor(-1, false));
    this.el.composerSkyNextBtn?.addEventListener('click', () => this.stepNextNightly());
    this.el.composerSkyTempoGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tc]');
      if (!btn) return;
      const tc = Number(btn.dataset.tc);
      const [a, b] = this.getActiveRange();
      this.stopPreview();
      this.history.setColumnTempo(a, b, tc);
      this.syncToolbarUi();
    });

    this.bindGridPointerEvents();
    this.bindSkyStripPointerEvents();
    this.bindPadPointerEvents();

    store.on('samples:updated', () => {
      if (this.active) this.renderLayerList();
    });
  }

  setTool(tool) {
    if (!['draw', 'erase', 'select'].includes(tool)) return;
    this.tool = tool;
    if (this.el.composerGridCanvas) {
      this.el.composerGridCanvas.style.cursor =
        tool === 'erase' ? 'not-allowed' : (tool === 'select' ? 'text' : 'crosshair');
    }
    this.syncToolbarUi();
  }

  bindGridPointerEvents() {
    const canvas = this.el.composerGridCanvas;
    if (!canvas) return;

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      if (this.isPreviewPlaying) this.stopPreview();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const minScroll = getMinScrollX(canvas, this.playheadAnchorRatio);
      const maxScroll = getMaxScrollX(canvas, this.history.doc.columnTempos.length, this.playheadAnchorRatio);
      this.scrollX = Math.max(minScroll, Math.min(maxScroll, this.scrollX + delta * 0.9));
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      const layer = this.getActiveLayer();
      if (!layer) return;
      const spec = getComposerInstSpec(layer.name);
      const numCols = this.history.doc.columnTempos.length;
      const hit = hitTestComposerGrid(
        canvas,
        this.scrollX,
        e.clientX,
        e.clientY,
        spec.keyCount,
        numCols,
        layer.notes,
        this.playheadAnchorRatio
      );

      if (hit.zone === 'playheadHandle') {
        canvas.setPointerCapture?.(e.pointerId);
        this.dragState = { mode: 'playheadAnchor' };
        canvas.style.cursor = 'ew-resize';
        return;
      }

      if (hit.zone === 'keyLegend' && hit.key >= 0) {
        this.auditionKey(layer, hit.key, 0.35);
        this.flashPadKey(hit.key);
        return;
      }

      if (hit.zone === 'ruler' && hit.col >= 0) {
        this.cursorCol = hit.col;
        if (e.shiftKey && this.selStart !== null) {
          this.selEnd = hit.col;
        } else {
          this.selStart = null;
          this.selEnd = null;
        }
        if (this.isPreviewPlaying && this.previewColTimesMs.length > hit.col) {
          this.engine.seek(this.previewColTimesMs[hit.col]);
        } else {
          this.auditionColumn(hit.col);
        }
        this.syncToolbarUi();
        return;
      }

      if (hit.zone === 'tempo' && hit.col >= 0) {
        this.stopPreview();
        const curTc = this.history.doc.columnTempos[hit.col] ?? 0;
        const nextTc = (curTc + 1) % 4;
        this.history.setColumnTempo(hit.col, hit.col, nextTc);
        this.cursorCol = hit.col;
        this.syncToolbarUi();
        return;
      }

      if (hit.zone !== 'cell' || hit.col < 0 || hit.key < 0) return;

      canvas.setPointerCapture?.(e.pointerId);
      const isRightErase = e.button === 2 || this.tool === 'erase';

      if (this.tool === 'select' && e.button !== 2) {
        this.cursorCol = hit.col;
        this.selStart = hit.col;
        this.selEnd = hit.col;
        this.dragState = { mode: 'select', anchorCol: hit.col };
        this.syncToolbarUi();
        return;
      }

      this.stopPreview();
      this.cursorCol = hit.col;
      this.selStart = null;
      this.selEnd = null;

      if (isRightErase) {
        this.dragState = { mode: 'erase', pushed: false };
        if (this.history.findNoteSpanning(this.activeLayerIdx, hit.col, hit.key)) {
          this.history.pushSnapshot();
          this.dragState.pushed = true;
          this.history.eraseNote(this.activeLayerIdx, hit.col, hit.key, { recordHistory: false });
          this.renderLayerList();
          this.syncToolbarUi();
        }
        return;
      }

      // Draw tool: drag existing note's right edge to resize sustain, toggle onset, or draw + drag new sustain span
      if (hit.hitNote) {
        if (hit.isHoldRightEdge && hit.hitNote.holdCols >= 2) {
          this.history.pushSnapshot();
          this.dragState = {
            mode: 'resize',
            noteCol: hit.hitNote.col,
            noteKey: hit.hitNote.key,
            didMove: false
          };
          return;
        }
        if (hit.hitNote.col === hit.col) {
          // Clicking onset: arm potential sustain drag; if released on same col, remove note
          this.history.pushSnapshot();
          this.dragState = {
            mode: 'toggleOrResize',
            noteCol: hit.col,
            noteKey: hit.key,
            origHold: hit.hitNote.holdCols,
            didMove: false
          };
          return;
        }
        // Clicked middle of sustain ribbon -> resize down to clicked col
        const newHold = Math.max(1, hit.col - hit.hitNote.col + 1);
        this.history.setNoteHold(this.activeLayerIdx, hit.hitNote.col, hit.hitNote.key, newHold);
        this.renderLayerList();
        this.syncToolbarUi();
        return;
      }

      // Empty cell: add note and allow immediate horizontal drag to extend sustain holdCols
      this.history.pushSnapshot();
      this.history.setNoteHold(this.activeLayerIdx, hit.col, hit.key, 1, { recordHistory: false });
      this.auditionKey(layer, hit.key, 0.3);
      this.flashPadKey(hit.key);
      this.dragState = {
        mode: 'drawHold',
        noteCol: hit.col,
        noteKey: hit.key,
        didMove: false
      };
      this.renderLayerList();
      this.syncToolbarUi();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;

      if (this.dragState?.mode === 'playheadAnchor') {
        const rect = canvas.getBoundingClientRect();
        const bodyW = Math.max(80, rect.width - COMPOSER_LEGEND_W);
        const relX = e.clientX - rect.left - COMPOSER_LEGEND_W;
        const prevRatio = this.playheadAnchorRatio;
        const nextRatio = Math.max(0.08, Math.min(0.88, relX / bodyW));
        this.playheadAnchorRatio = nextRatio;
        // Keep current column anchored under handle as user drags its fixed position
        this.scrollX -= (nextRatio - prevRatio) * bodyW;
        canvas.style.cursor = 'ew-resize';
        return;
      }

      const layer = this.getActiveLayer();
      if (!layer) return;
      const spec = getComposerInstSpec(layer.name);
      const numCols = this.history.doc.columnTempos.length;
      const hit = hitTestComposerGrid(
        canvas,
        this.scrollX,
        e.clientX,
        e.clientY,
        spec.keyCount,
        numCols,
        layer.notes,
        this.playheadAnchorRatio
      );

      this.hoverCell = (hit.zone === 'cell' || hit.zone === 'keyLegend') ? { col: hit.col, key: hit.key } : null;

      if (!this.dragState) {
        if (hit.zone === 'playheadHandle') {
          canvas.style.cursor = 'ew-resize';
        } else if (this.tool === 'draw' && hit.zone === 'cell' && hit.hitNote && hit.isHoldRightEdge && hit.hitNote.holdCols >= 2) {
          canvas.style.cursor = 'ew-resize';
        } else if (hit.zone === 'ruler' || hit.zone === 'tempo' || hit.zone === 'keyLegend') {
          canvas.style.cursor = 'pointer';
        } else {
          canvas.style.cursor = this.tool === 'erase' ? 'not-allowed' : (this.tool === 'select' ? 'text' : 'crosshair');
        }
        return;
      }

      if (hit.col < 0) return;

      if (this.dragState.mode === 'select') {
        this.selEnd = hit.col;
        this.cursorCol = hit.col;
        this.syncToolbarUi();
      } else if (this.dragState.mode === 'erase' && hit.key >= 0) {
        if (this.history.findNoteSpanning(this.activeLayerIdx, hit.col, hit.key)) {
          if (!this.dragState.pushed) {
            this.history.pushSnapshot();
            this.dragState.pushed = true;
          }
          this.history.eraseNote(this.activeLayerIdx, hit.col, hit.key, { recordHistory: false });
          this.renderLayerList();
          this.syncToolbarUi();
        }
      } else if (
        this.dragState.mode === 'drawHold' ||
        this.dragState.mode === 'resize' ||
        this.dragState.mode === 'toggleOrResize'
      ) {
        const span = Math.max(1, hit.col - this.dragState.noteCol + 1);
        if (hit.col > this.dragState.noteCol || (this.dragState.mode === 'resize' && span !== 1)) {
          this.dragState.didMove = true;
        }
        if (this.dragState.didMove) {
          this.history.setNoteHold(
            this.activeLayerIdx,
            this.dragState.noteCol,
            this.dragState.noteKey,
            span,
            { recordHistory: false }
          );
          this.syncToolbarUi();
        }
      }
    });

    const endDrag = () => {
      if (!this.dragState) return;
      if (this.dragState.mode === 'toggleOrResize' && !this.dragState.didMove) {
        this.history.eraseNote(
          this.activeLayerIdx,
          this.dragState.noteCol,
          this.dragState.noteKey,
          { recordHistory: false }
        );
        this.renderLayerList();
        this.syncToolbarUi();
      }
      this.dragState = null;
    };

    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('pointerleave', () => {
      this.hoverCell = null;
    });
  }

  bindSkyStripPointerEvents() {
    const canvas = this.el.composerSkyStripCanvas;
    if (!canvas) return;
    const wrap = this.el.composerSkyViewWrap;

    canvas.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      if (this.isPreviewPlaying) this.stopPreview();
      const b = getSkyStripBounds(canvas, this.history.doc.columnTempos.length, this.playheadAnchorRatio);
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.skyScrollX = Math.max(b.minScrollX, Math.min(b.maxScrollX, this.skyScrollX + delta * 0.95));
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      const numCols = this.history.doc.columnTempos.length;
      const hit = hitTestComposerSkyStrip(canvas, this.skyScrollX, this.playheadAnchorRatio, e.clientX, e.clientY, numCols);

      if (hit.zone === 'playheadHandle') {
        canvas.setPointerCapture?.(e.pointerId);
        this.skyDrag = { mode: 'anchor', pointerId: e.pointerId };
        canvas.style.cursor = 'ew-resize';
        return;
      }

      if (e.pointerType !== 'touch') {
        canvas.setPointerCapture?.(e.pointerId);
      }

      this.skyDrag = {
        mode: 'panOrClick',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startScrollX: this.skyScrollX,
        axisLocked: null,
        moved: false,
        hit
      };
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      const numCols = this.history.doc.columnTempos.length;
      if (!this.skyDrag) {
        const hit = hitTestComposerSkyStrip(canvas, this.skyScrollX, this.playheadAnchorRatio, e.clientX, e.clientY, numCols);
        canvas.style.cursor = hit.zone === 'playheadHandle'
          ? 'ew-resize'
          : (hit.zone === 'tempo' || hit.zone === 'append' ? 'pointer' : 'grab');
        return;
      }
      if (e.pointerId !== this.skyDrag.pointerId) return;

      if (this.skyDrag.mode === 'anchor') {
        const rect = canvas.getBoundingClientRect();
        const prev = this.playheadAnchorRatio;
        const next = Math.max(0.1, Math.min(0.86, (e.clientX - rect.left) / Math.max(80, rect.width)));
        this.playheadAnchorRatio = next;
        this.skyScrollX -= (next - prev) * rect.width;
        this.renderSkyScrollX = this.skyScrollX;
        return;
      }

      const dx = e.clientX - this.skyDrag.startX;
      const dy = e.clientY - this.skyDrag.startY;
      if (!this.skyDrag.axisLocked) {
        if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
          this.skyDrag = null;
          wrap?.classList.remove('panning');
          return;
        }
        if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
          this.skyDrag.axisLocked = 'x';
          this.skyDrag.moved = true;
          if (this.isPreviewPlaying) this.stopPreview();
          wrap?.classList.add('panning');
          try { canvas.setPointerCapture?.(e.pointerId); } catch (_) {}
        }
      }
      if (!this.skyDrag.moved) return;

      const b = getSkyStripBounds(canvas, numCols, this.playheadAnchorRatio);
      this.skyScrollX = Math.max(b.minScrollX, Math.min(b.maxScrollX, this.skyDrag.startScrollX - dx));
      this.renderSkyScrollX = this.skyScrollX;
    });

    const endSkyDrag = (e) => {
      if (!this.skyDrag || e.pointerId !== this.skyDrag.pointerId) return;
      const drag = this.skyDrag;
      this.skyDrag = null;
      wrap?.classList.remove('panning');
      if (drag.mode !== 'panOrClick' || drag.moved) return;

      const hit = drag.hit;
      if (hit.zone === 'append') {
        this.stopPreview();
        const prevLen = this.history.doc.columnTempos.length;
        this.history.appendColumns(8, this.history.doc.columnTempos[prevLen - 1] ?? 0);
        this.cursorCol = prevLen;
        this.ensureColumnVisible(prevLen, { centerOnAnchor: true });
        this.syncToolbarUi();
        return;
      }
      if (hit.zone === 'tempo' && hit.col >= 0) {
        this.stopPreview();
        const curTc = this.history.doc.columnTempos[hit.col] ?? 0;
        this.history.setColumnTempo(hit.col, hit.col, (curTc + 1) % 4);
        this.cursorCol = hit.col;
        this.syncToolbarUi();
        return;
      }
      if (hit.zone === 'card' && hit.col >= 0) {
        if (e.shiftKey) {
          if (this.selStart === null) this.selStart = this.cursorCol;
          this.selEnd = hit.col;
        } else {
          this.selStart = null;
          this.selEnd = null;
        }
        this.cursorCol = hit.col;
        this.ensureColumnVisible(hit.col, { centerOnAnchor: true });
        if (this.isPreviewPlaying && this.previewColTimesMs.length > hit.col) {
          this.engine.seek(this.previewColTimesMs[hit.col]);
        } else {
          this.auditionColumn(hit.col);
        }
        this.syncToolbarUi();
      }
    };

    canvas.addEventListener('pointerup', endSkyDrag);
    canvas.addEventListener('pointercancel', endSkyDrag);
  }

  bindPadPointerEvents() {
    const pad = this.el.composerPadCanvas;
    if (!pad) return;

    pad.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      const keyIdx = hitTestSkyKey(pad, e.clientX, e.clientY);
      if (keyIdx < 0) return;
      this.toggleKeyAtCursor(keyIdx, { cycleHold: e.shiftKey });
    });
  }

  stepNextNightly() {
    const maxCol = Math.max(0, this.history.doc.columnTempos.length - 1);
    if (this.cursorCol >= maxCol) {
      const tc = this.history.doc.columnTempos[maxCol] ?? 0;
      this.history.appendColumns(1, tc);
    }
    this.moveCursor(1, false);
    this.ensureColumnVisible(this.cursorCol, { centerOnAnchor: true });
  }

  shiftSelectionKeys(delta) {
    this.stopPreview();
    const [a, b] = this.getActiveRange();
    if (this.history.transposeRangeKeys(this.activeLayerIdx, a, b, delta)) {
      this.auditionColumn(this.cursorCol);
      this.renderLayerList();
      this.syncToolbarUi();
    }
  }

  spawnStripFeedback(keyIdx) {
    if (store.getState().particlesEnabled === false) return;
    const color = getLayerColorEntry(this.activeLayerIdx);
    if (this.viewMode === 'sky' && this.el.composerSkyStripCanvas) {
      const b = getSkyStripBounds(this.el.composerSkyStripCanvas, this.history.doc.columnTempos.length, this.playheadAnchorRatio);
      this.fxPool.spawnStrike(b.anchorX, b.height * 0.5, color.rgb, 4, 20);
    } else if (this.viewMode === 'grid' && this.el.composerGridCanvas) {
      const bodyW = getGridBodyWidth(this.el.composerGridCanvas);
      const anchorX = COMPOSER_LEGEND_W + Math.round(this.playheadAnchorRatio * bodyW);
      const spec = getComposerInstSpec(this.getActiveLayer()?.name || 'GrandPiano');
      const h = this.el.composerGridCanvas.clientHeight || 300;
      const rowH = (h - COMPOSER_HEADER_H) / Math.max(1, spec.keyCount);
      const ny = COMPOSER_HEADER_H + (spec.keyCount - 1 - keyIdx + 0.5) * rowH;
      this.fxPool.spawnStrike(anchorX, ny, color.rgb, 4, 18);
    }
  }

  toggleKeyAtCursor(keyIdx, { cycleHold = false } = {}) {
    const layer = this.getActiveLayer();
    if (!layer) return;
    const spec = getComposerInstSpec(layer.name);
    if (keyIdx < 0 || keyIdx >= spec.keyCount) return;

    // Live Record mode: while preview is playing, write note into the live column without stopping!
    if (this.isPreviewPlaying && this.liveRec) {
      const holdSpan = Math.max(1, this.holdColsInput);
      this.history.setNoteHold(this.activeLayerIdx, this.cursorCol, keyIdx, holdSpan);
      this.auditionKey(layer, keyIdx, holdSpan >= 2 ? 0.5 : 0.28);
      this.flashPadKey(keyIdx);
      this.spawnStripFeedback(keyIdx);
      this.renderLayerList();
      this.syncToolbarUi();
      return;
    }

    this.stopPreview();
    if (cycleHold) {
      const existing = this.history.getNote(this.activeLayerIdx, this.cursorCol, keyIdx);
      const nextHold = existing ? ((existing.holdCols % 6) + 1) : Math.max(2, this.holdColsInput);
      this.history.setNoteHold(this.activeLayerIdx, this.cursorCol, keyIdx, nextHold);
      this.auditionKey(layer, keyIdx, nextHold >= 2 ? 0.55 : 0.3);
      this.flashPadKey(keyIdx);
      this.spawnStripFeedback(keyIdx);
      this.renderLayerList();
      this.syncToolbarUi();
      return;
    }

    const holdSpan = this.viewMode === 'sky' ? Math.max(1, this.holdColsInput) : 1;
    const res = this.history.toggleNote(this.activeLayerIdx, this.cursorCol, keyIdx, holdSpan);
    if (res.added) {
      this.auditionKey(layer, keyIdx, holdSpan >= 2 ? 0.55 : 0.3);
      this.flashPadKey(keyIdx);
      this.spawnStripFeedback(keyIdx);
      if (this.autoStep) {
        if (this.cursorCol >= this.history.doc.columnTempos.length - 1) {
          this.history.appendColumns(8, this.history.doc.columnTempos[this.cursorCol] ?? 0);
        }
        this.cursorCol++;
        this.ensureColumnVisible(this.cursorCol, { centerOnAnchor: true });
      }
    }
    this.renderLayerList();
    this.syncToolbarUi();
  }

  flashPadKey(keyIdx) {
    const layer = this.getActiveLayer();
    const color = getLayerColorEntry(this.activeLayerIdx);
    this.padManualFlashes.set(keyIdx, {
      startPerf: performance.now(),
      color: color.css,
      rgb: color.rgb,
      icon: layer?.icon || 'border'
    });
  }

  auditionKey(layer, keyIdx, holdSec = 0.28) {
    if (!layer) return;
    try {
      this.engine.initContext();
      this.applyUserReverb();
      const ctx = this.engine.ctx;
      if (!ctx || !this.engine.dryBus || !this.engine.reverbSend) return;

      const dest = ctx.createGain();
      const vol = Math.max(0.05, Math.min(1.6, ((layer.volume ?? 90) / 100) * 0.72));
      dest.gain.setValueAtTime(vol, ctx.currentTime);
      dest.connect(this.engine.dryBus);
      dest.connect(this.engine.reverbSend);

      const startTime = ctx.currentTime + 0.005;
      const effPitchName = layer.pitch || this.history.doc.pitch || 'C';
      const baseSemi = PITCH_OFFSETS[effPitchName] ?? 0;
      const spec = getComposerInstSpec(layer.name);
      const resolved = this.engine.sampleLoader.resolveSampleForPlayback(layer.name, keyIdx);

      if (resolved.buffer) {
        const pitchSemi = resolved.pitched
          ? (baseSemi + resolved.extraSemitone + this.engine.transposeSemitones)
          : 0;
        this.engine.scheduleSampleNote(
          resolved.buffer,
          pitchSemi,
          startTime,
          dest,
          spec.sustain && this.engine.globalSustainEnabled,
          holdSec,
          false,
          ctx,
          true,
          resolved.builtin,
          resolved.mappedKey
        );
      } else {
        const synthSemi = resolved.pitched ? (baseSemi + this.engine.transposeSemitones) : baseSemi;
        this.engine.scheduleFallbackSynth(
          layer.name.toLowerCase(),
          keyIdx,
          synthSemi,
          startTime,
          dest,
          spec.sustain && this.engine.globalSustainEnabled,
          holdSec,
          false,
          ctx,
          true
        );
      }
    } catch (_) {}
  }

  auditionColumn(col) {
    const layers = this.history.doc.layers;
    const anySolo = layers.some((l) => l && l.solo);
    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li];
      if (!layer) continue;
      const audible = anySolo ? Boolean(layer.solo) : !layer.muted;
      if (!audible) continue;
      for (const n of layer.notes) {
        if (n.col === col) {
          this.auditionKey(layer, n.key, n.holdCols >= 2 ? 0.55 : 0.28);
          if (li === this.activeLayerIdx) this.flashPadKey(n.key);
        }
      }
    }
  }

  moveCursor(delta, extendSelection = false) {
    const maxCol = Math.max(0, this.history.doc.columnTempos.length - 1);
    const prev = this.cursorCol;
    const next = Math.max(0, Math.min(maxCol, prev + delta));
    if (extendSelection) {
      if (this.selStart === null) this.selStart = prev;
      this.selEnd = next;
    } else {
      this.selStart = null;
      this.selEnd = null;
    }
    this.cursorCol = next;
    this.ensureColumnVisible(next);
    if (this.isPreviewPlaying && this.previewColTimesMs.length > next) {
      this.engine.seek(this.previewColTimesMs[next]);
    }
    this.syncToolbarUi();
  }

  undo() {
    this.stopPreview();
    if (!this.history.undo()) return;
    this.clampCursor();
    this.syncAllUi();
  }

  redo() {
    this.stopPreview();
    if (!this.history.redo()) return;
    this.clampCursor();
    this.syncAllUi();
  }

  copySelection() {
    const [a, b] = this.getActiveRange();
    const clip = this.history.copyRange(this.activeLayerIdx, a, b);
    if (!clip) return;
    this.clipboard = clip;
    this.syncToolbarUi();
  }

  pasteAtCursor() {
    if (!this.clipboard) return;
    this.stopPreview();
    if (this.history.pasteAt(this.activeLayerIdx, this.cursorCol, this.clipboard)) {
      this.ensureColumnVisible(this.cursorCol + this.clipboard.width - 1);
      this.renderLayerList();
      this.syncToolbarUi();
    }
  }

  clearSelectionNotes() {
    const [a, b] = this.getActiveRange();
    this.stopPreview();
    if (this.history.clearRange(this.activeLayerIdx, a, b)) {
      this.renderLayerList();
      this.syncToolbarUi();
    }
  }

  togglePreviewPlay() {
    if (this.isPreviewPlaying) {
      this.stopPreview();
      return;
    }
    const hybrid = compileComposerDocToHybrid(this.history.doc);
    const parsed = parseSkysheet(hybrid);
    this.history.doc.layers.forEach((l, i) => {
      if (parsed.layers[i]) parsed.layers[i].solo = Boolean(l.solo);
    });
    this.previewSong = parsed;
    this.previewColTimesMs = computeColumnTimesMs(this.history.doc.bpm, this.history.doc.columnTempos, this.history.doc.gridOrigin ?? 100);

    this.engine.loadSong(parsed);
    this.applyUserReverb();
    const startMs = this.previewColTimesMs[this.cursorCol] ?? 0;
    this.engine.seek(startMs);
    this.engine.play();
    this.isPreviewPlaying = true;
    this.syncPlayBtn();
  }

  stopPreview() {
    if (!this.isPreviewPlaying) return;
    this.isPreviewPlaying = false;
    if (this.engine.isPlaying) {
      this.engine.pause();
    }
    this.syncPlayBtn();
  }

  async applyToPlayer() {
    this.stopPreview();
    const docName = this.history.doc.name;
    const hybrid = await taskProgress.run(
      'Áp dụng bản nhạc',
      (update) => workerClient.compileComposerDoc(this.history.doc, 100, (pct, stage) => update(pct, stage)),
      { detail: docName }
    );
    const baseName = sanitizeExportBaseName(docName, 'skysheet');
    this.close({ applied: true });
    if (!await this.actions.loadSkysheetData(hybrid, `${baseName}.json`, { silentToast: true })) return;
    showToast(`Đã áp dụng thay đổi sheet: ${docName}`, { type: 'success' });
  }

  async exportJson() {
    const docName = this.history.doc.name;
    const reverbFlag = Boolean(this.history.doc.reverb);
    const hybrid = await taskProgress.run(
      'Lưu bản nhạc (.json)',
      (update) => workerClient.compileComposerDoc(this.history.doc, 100, (pct, stage) => update(pct, stage)),
      { detail: docName }
    );
    const outName = exportModifiedSkysheet(hybrid, null, reverbFlag, docName);
    showToast(`Đã lưu bản nhạc: ${outName}`, { type: 'success' });
  }

  async exportV5() {
    const docName = this.history.doc.name;
    const reverbFlag = Boolean(this.history.doc.reverb);
    const hybrid = await taskProgress.run(
      'Xuất Sky Nightly (.skysheet)',
      (update) => workerClient.compileComposerDoc(this.history.doc, 100, (pct, stage) => update(pct, stage)),
      { detail: docName }
    );
    const outName = exportPureV5Skysheet(hybrid, null, reverbFlag, docName);
    showToast(`Đã lưu tệp .skysheet: ${outName}`, { type: 'success' });
  }

  async exportMidi() {
    const docName = this.history.doc.name;
    const hybrid = await workerClient.compileComposerDoc(this.history.doc, 100);
    const parsed = parseSkysheet(hybrid);
    await this.actions.exportMidi?.(parsed, docName);
  }

  async exportAudioFormat(format, btnEl) {
    this.stopPreview();
    const docName = this.history.doc.name;
    const hybrid = await workerClient.compileComposerDoc(this.history.doc, 100);
    const parsed = parseSkysheet(hybrid);
    await this.actions.exportAudio?.(format, btnEl, {
      songOverride: parsed,
      sourceFileNameOverride: docName
    });
  }

  handleKeyDown(e) {
    if (!this.active) return false;

    const isMod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (e.key === 'Escape') {
      e.preventDefault();
      if (this.selStart !== null || this.selEnd !== null) {
        this.selStart = null;
        this.selEnd = null;
        this.syncToolbarUi();
      } else {
        this.close({ applied: false });
      }
      return true;
    }

    if (isMod && keyLower === 'z' && !e.shiftKey) {
      e.preventDefault();
      this.undo();
      return true;
    }
    if (isMod && (keyLower === 'y' || (keyLower === 'z' && e.shiftKey))) {
      e.preventDefault();
      this.redo();
      return true;
    }
    if (isMod && keyLower === 'c') {
      e.preventDefault();
      this.copySelection();
      return true;
    }
    if (isMod && keyLower === 'v') {
      e.preventDefault();
      this.pasteAtCursor();
      return true;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      this.togglePreviewPlay();
      return true;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.moveCursor(-1, e.shiftKey);
      return true;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (!e.shiftKey && this.viewMode === 'sky' && this.cursorCol >= this.history.doc.columnTempos.length - 1) {
        this.stepNextNightly();
      } else {
        this.moveCursor(1, e.shiftKey);
      }
      return true;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.clearSelectionNotes();
      return true;
    }

    // Active 15-key Sky keyboard layout step-input
    if (!isMod && !e.altKey) {
      const layout = getKeyboardLayout(store.getState().keyboardLayout);
      const keyIdx = layout.codeToKey.get(e.code);
      if (keyIdx !== undefined) {
        e.preventDefault();
        if (!e.repeat) {
          this.toggleKeyAtCursor(keyIdx);
        }
        return true;
      }
    }

    return true;
  }

  syncAllUi() {
    const doc = this.history.doc;
    if (this.el.composerTitleInput) this.el.composerTitleInput.value = doc.name;
    if (this.el.composerBpmInput) {
      this.el.composerBpmInput.value = String(doc.bpm);
      this.el.composerBpmInput.readOnly = Number.isFinite(doc.gridOrigin);
    }
    if (this.el.composerPitchSelect) this.el.composerPitchSelect.value = doc.pitch;
    if (this.el.composerAutoStepChk) this.el.composerAutoStepChk.checked = this.autoStep;
    this.renderLayerList();
    this.syncToolbarUi();
    this.syncPlayBtn();
  }

  syncPlayBtn() {
    if (!this.el.composerPlayBtn) return;
    this.el.composerPlayBtn.classList.toggle('active', this.isPreviewPlaying);
    if (this.isPreviewPlaying) {
      setButtonIconText(this.el.composerPlayBtn, 'pause', 'Tạm dừng', null, 14);
    } else {
      setButtonIconText(this.el.composerPlayBtn, 'play', 'Nghe thử', null, 14);
    }
  }

  syncToolbarUi() {
    const doc = this.history.doc;
    if (this.el.composerToolGroup) {
      for (const btn of this.el.composerToolGroup.querySelectorAll('button[data-tool]')) {
        btn.classList.toggle('active', btn.dataset.tool === this.tool);
      }
    }

    const curTc = doc.columnTempos[this.cursorCol] ?? 0;
    if (this.el.composerTempoGroup) {
      for (const btn of this.el.composerTempoGroup.querySelectorAll('button[data-tc]')) {
        btn.classList.toggle('active', Number(btn.dataset.tc) === curTc);
      }
    }
    if (this.el.composerSkyTempoGroup) {
      for (const btn of this.el.composerSkyTempoGroup.querySelectorAll('button[data-tc]')) {
        btn.classList.toggle('active', Number(btn.dataset.tc) === curTc);
      }
    }
    if (this.el.composerLiveRecChk) {
      this.el.composerLiveRecChk.checked = this.liveRec;
    }
    if (this.el.composerSkyColBadge) {
      const selSuffix = (this.selStart !== null && this.selEnd !== null)
        ? ` (${Math.min(this.selStart, this.selEnd) + 1}–${Math.max(this.selStart, this.selEnd) + 1})`
        : '';
      this.el.composerSkyColBadge.textContent = `${t('composer.colBadge', {
        cur: this.cursorCol + 1,
        total: doc.columnTempos.length
      })}${selSuffix}`;
    }

    if (this.el.composerBreakpointBtn) {
      const hasBp = doc.breakpoints.includes(this.cursorCol);
      this.el.composerBreakpointBtn.classList.toggle('active', hasBp);
    }

    if (this.el.composerUndoBtn) this.el.composerUndoBtn.disabled = !this.history.canUndo();
    if (this.el.composerRedoBtn) this.el.composerRedoBtn.disabled = !this.history.canRedo();
    if (this.el.composerPasteBtn) this.el.composerPasteBtn.disabled = !this.clipboard;
    if (this.el.composerDeleteColBtn) this.el.composerDeleteColBtn.disabled = doc.columnTempos.length <= 1;
    if (this.el.composerHoldVal) this.el.composerHoldVal.textContent = String(this.holdColsInput);
    const hasSelection = this.selStart !== null && this.selEnd !== null;
    this.el.composerHoldWrap?.classList.toggle('hidden', this.viewMode !== 'sky' && !hasSelection);
    this.el.composerApplyHoldBtn?.classList.toggle('hidden', !hasSelection);

    if (this.el.composerStatusText) {
      const totalCols = doc.columnTempos.length;
      const totalNotes = this.history.totalNoteCount();
      const selInfo = (this.selStart !== null && this.selEnd !== null)
        ? ` · ${Math.min(this.selStart, this.selEnd) + 1}–${Math.max(this.selStart, this.selEnd) + 1}`
        : '';
      this.el.composerStatusText.textContent = `${t('composer.status', {
        cur: this.cursorCol + 1,
        total: totalCols,
        notes: totalNotes,
        layers: doc.layers.length
      })}${selInfo}`;
    }
  }

  renderLayerList() {
    const container = this.el.composerLayerList;
    if (!container) return;
    const layers = this.history.doc.layers;
    if (this.activeLayerIdx >= layers.length) this.activeLayerIdx = Math.max(0, layers.length - 1);
    const catalog = this.engine.sampleLoader.getInstrumentCatalog(layers);

    container.replaceChildren();

    layers.forEach((layer, idx) => {
      const color = getLayerColorEntry(idx);
      const spec = getComposerInstSpec(layer.name);
      const item = document.createElement('div');
      item.className = 'composer-layer-item' + (idx === this.activeLayerIdx ? ' active' : '');
      item.addEventListener('click', (e) => {
        if (e.target.closest('select, button, input')) return;
        this.activeLayerIdx = idx;
        this.renderLayerList();
        this.syncToolbarUi();
      });

      const head = document.createElement('div');
      head.className = 'composer-layer-row';

      const dot = document.createElement('span');
      dot.className = 'composer-layer-dot';
      dot.style.backgroundColor = color.css;

      const nameEl = document.createElement('span');
      nameEl.className = 'composer-layer-name';
      nameEl.textContent = `${idx + 1}. ${layer.alias || layer.name}`;

      const cntEl = document.createElement('span');
      cntEl.className = 'composer-layer-count';
      cntEl.textContent = `${layer.notes.length}`;

      head.append(dot, nameEl, cntEl);

      const ctrlRow = document.createElement('div');
      ctrlRow.className = 'composer-layer-controls';

      const instSel = document.createElement('select');
      instSel.className = 'popover-select composer-layer-select';
      instSel.setAttribute('aria-label', `Nhạc cụ tầng ${idx + 1}`);
      populateInstrumentSelect(instSel, catalog, layer.name);
      instSel.addEventListener('change', async (e) => {
        const nextInst = e.target.value;
        this.stopPreview();
        this.history.updateLayer(idx, { name: nextInst });
        this.renderLayerList();
        this.syncToolbarUi();
        if (!this.engine.hasSampleForInstrument(nextInst)) {
          await this.engine.autoFetchSamples([nextInst]);
          store.emit('samples:updated');
        }
      });
      ctrlRow.appendChild(instSel);

      if (spec.pitched) {
        const pitchSel = document.createElement('select');
        pitchSel.className = 'popover-select composer-layer-pitch';
        pitchSel.title = 'Tông riêng của tầng này';
        pitchSel.setAttribute('aria-label', `Tông riêng tầng ${idx + 1}`);
        const defOpt = document.createElement('option');
        defOpt.value = '';
        defOpt.textContent = `Bài (${this.history.doc.pitch})`;
        pitchSel.appendChild(defOpt);
        for (const p of COMPOSER_PITCH_NAMES) {
          const opt = document.createElement('option');
          opt.value = p;
          opt.textContent = p;
          pitchSel.appendChild(opt);
        }
        pitchSel.value = layer.pitch || '';
        pitchSel.addEventListener('change', (e) => {
          this.stopPreview();
          this.history.updateLayer(idx, { pitch: e.target.value });
          this.syncToolbarUi();
        });
        ctrlRow.appendChild(pitchSel);
      }

      const actRow = document.createElement('div');
      actRow.className = 'composer-layer-actions';

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'mini-btn' + (layer.muted ? ' muted' : '');
      muteBtn.title = layer.muted ? 'Bật tiếng tầng này' : 'Tắt tiếng tầng này';
      muteBtn.setAttribute('aria-label', muteBtn.title);
      setIcon(muteBtn, layer.muted ? 'volumeOff' : 'volumeOn', 13);
      muteBtn.addEventListener('click', () => {
        this.stopPreview();
        this.history.updateLayer(idx, { muted: !layer.muted });
        this.renderLayerList();
      });

      let soloBtn = null;
      if (layers.length > 1) {
        soloBtn = document.createElement('button');
        soloBtn.type = 'button';
        soloBtn.className = 'mini-btn solo-btn' + (layer.solo ? ' s-on' : '');
        soloBtn.style.width = 'auto';
        soloBtn.style.padding = '0 6px';
        soloBtn.textContent = 'Solo';
        soloBtn.title = layer.solo ? 'Tắt chế độ nghe riêng tầng này' : 'Chỉ nghe riêng tầng này';
        soloBtn.setAttribute('aria-label', `${soloBtn.title} (${idx + 1})`);
        soloBtn.addEventListener('click', () => {
          this.stopPreview();
          this.history.updateLayer(idx, { solo: !layer.solo });
          this.renderLayerList();
        });
      }

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = 'mini-btn' + (layer.visible === false ? ' muted' : '');
      visBtn.title = layer.visible === false ? 'Hiện nốt mờ tầng này' : 'Ẩn nốt mờ tầng này';
      visBtn.setAttribute('aria-label', visBtn.title);
      setIcon(visBtn, layer.visible === false ? 'eyeOff' : 'eye', 13);
      visBtn.addEventListener('click', () => {
        this.history.updateLayer(idx, { visible: layer.visible === false });
        this.renderLayerList();
      });

      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'mini-btn';
      infoBtn.title = 'Thông tin layer';
      infoBtn.setAttribute('aria-label', `Thông tin tầng ${idx + 1}`);
      setIcon(infoBtn, 'info', 13);
      infoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        let minC = Infinity;
        let maxC = -1;
        for (const n of layer.notes) {
          if (n.col < minC) minC = n.col;
          const endC = n.col + (n.holdCols || 1) - 1;
          if (endC > maxC) maxC = endC;
        }
        const spanText = maxC >= 0 ? `Cột ${minC + 1} – ${maxC + 1}` : 'Chưa có nốt';
        openLayerInfoPopover(infoBtn, {
          layer: { ...layer, color: color.css },
          index: idx,
          songPitch: this.history.doc.pitch,
          columnSpanText: spanText
        });
      });

      if (soloBtn) {
        actRow.append(muteBtn, soloBtn, visBtn, infoBtn);
      } else {
        actRow.append(muteBtn, visBtn, infoBtn);
      }

      if (layers.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'mini-btn';
        delBtn.title = 'Xóa tầng này';
        delBtn.setAttribute('aria-label', `Xóa tầng ${idx + 1}`);
        setIcon(delBtn, 'trash', 13);
        delBtn.addEventListener('click', () => {
          this.stopPreview();
          if (this.history.removeLayer(idx)) {
            if (this.activeLayerIdx >= this.history.doc.layers.length) {
              this.activeLayerIdx = Math.max(0, this.history.doc.layers.length - 1);
            }
            this.renderLayerList();
            this.syncToolbarUi();
          }
        });
        actRow.appendChild(delBtn);
      }

      item.append(head, ctrlRow, actRow);
      container.appendChild(item);
    });
  }

  render(perfNow) {
    if (!this.active) return;
    const layer = this.getActiveLayer();
    if (!layer) return;
    const spec = getComposerInstSpec(layer.name);
    const s = store.getState();
    const keyLabels = getKeyboardLayout(s.keyboardLayout).labels;
    const color = getLayerColorEntry(this.activeLayerIdx);

    const dtMs = this.fxPool.step(perfNow);
    let playheadCol = null;
    const padNotesWindow = [];

    if (this.isPreviewPlaying) {
      if (!this.engine.isPlaying) {
        this.isPreviewPlaying = false;
        this.lastStrikeCol = -1;
        this.syncPlayBtn();
      } else {
        const nowMs = this.engine.getCurrentTimeMs();
        const times = this.previewColTimesMs;
        if (times.length > 1) {
          const cIdx = findColumnAtTimeMs(times, nowMs);
          const t0 = times[cIdx] ?? 0;
          const t1 = times[cIdx + 1] ?? (t0 + 250);
          const frac = t1 > t0 ? Math.max(0, Math.min(1, (nowMs - t0) / (t1 - t0))) : 0;
          playheadCol = cIdx + frac;

          // Fixed Playhead Waterfall: lock scroll smoothly to playheadCol so notes flow right-to-left!
          if (this.viewMode === 'grid' && this.el.composerGridCanvas) {
            this.scrollX = computeWaterfallScrollForCol(this.el.composerGridCanvas, playheadCol, this.playheadAnchorRatio);
            this.renderScrollX = this.scrollX;
          } else if (this.viewMode === 'sky' && this.el.composerSkyStripCanvas) {
            const b = getSkyStripBounds(this.el.composerSkyStripCanvas, this.history.doc.columnTempos.length, this.playheadAnchorRatio);
            this.skyScrollX = b.scrollForCol(playheadCol);
            this.renderSkyScrollX = this.skyScrollX;
          }

          // Emit waterfall strike sparks right when playhead enters a column with note onsets!
          if (cIdx !== this.lastStrikeCol) {
            this.lastStrikeCol = cIdx;
            const onsets = store.getState().particlesEnabled !== false
              ? layer.notes.filter((n) => n.col === cIdx)
              : [];
            if (onsets.length > 0) {
              if (this.viewMode === 'grid' && this.el.composerGridCanvas) {
                const bodyW = getGridBodyWidth(this.el.composerGridCanvas);
                const anchorX = COMPOSER_LEGEND_W + Math.round(this.playheadAnchorRatio * bodyW);
                const h = this.el.composerGridCanvas.clientHeight || 300;
                const rowH = (h - COMPOSER_HEADER_H) / Math.max(1, spec.keyCount);
                for (let oi = 0; oi < Math.min(4, onsets.length); oi++) {
                  const ny = COMPOSER_HEADER_H + (spec.keyCount - 1 - onsets[oi].key + 0.5) * rowH;
                  this.fxPool.spawnStrike(anchorX, ny, color.rgb, 3, 18);
                }
              } else if (this.viewMode === 'sky' && this.el.composerSkyStripCanvas) {
                const b = getSkyStripBounds(this.el.composerSkyStripCanvas, this.history.doc.columnTempos.length, this.playheadAnchorRatio);
                this.fxPool.spawnStrike(b.anchorX, b.height * 0.5, color.rgb, Math.min(6, onsets.length + 2), 22);
              }
            }
          }

          if (cIdx !== this.cursorCol) {
            this.cursorCol = cIdx;
            this.syncToolbarUi();
          }
        }
        if (this.previewSong) {
          const pLayer = this.previewSong.layers[this.activeLayerIdx];
          if (pLayer) {
            const notes = this.previewSong.notes;
            const approachWin = this.viewMode === 'sky' ? 520 : 0;
            for (let i = 0; i < notes.length; i++) {
              const n = notes[i];
              if (n.layer !== this.activeLayerIdx) continue;
              const dtMsNote = n.time - nowMs;
              const isHeld = this.engine.globalSustainEnabled && pLayer.sustainEnabled && n.isHeld && dtMsNote <= 0 && (-dtMsNote) <= n.durationMs;
              if (isHeld || (dtMsNote >= -260 && dtMsNote <= approachWin)) {
                padNotesWindow.push({ note: n, dtMs: dtMsNote, layer: pLayer });
              }
            }
          }
        }
      }
    } else {
      // Smooth exponential camera glide when navigating columns (eliminates stiff instant jumps!)
      this.renderScrollX = this.dragState ? this.scrollX : dampScroll(this.renderScrollX, this.scrollX, dtMs, 0.024);
      this.renderSkyScrollX = this.skyDrag ? this.skyScrollX : dampScroll(this.renderSkyScrollX, this.skyScrollX, dtMs, 0.024);
    }

    if (this.viewMode === 'grid' && this.el.composerGridCanvas) {
      renderComposerGrid(this.el.composerGridCanvas, {
        doc: this.history.doc,
        activeLayerIdx: this.activeLayerIdx,
        keyCount: spec.keyCount,
        cursorCol: this.cursorCol,
        selStart: this.selStart,
        selEnd: this.selEnd,
        scrollX: this.renderScrollX,
        keyLabels,
        playheadCol,
        playheadAnchorRatio: this.playheadAnchorRatio,
        isPlaying: this.isPreviewPlaying,
        hoverCell: this.hoverCell,
        fxPool: this.fxPool,
        perfNow
      });
    } else if (this.viewMode === 'sky' && this.el.composerSkyStripCanvas) {
      renderComposerSkyStrip(this.el.composerSkyStripCanvas, {
        doc: this.history.doc,
        activeLayerIdx: this.activeLayerIdx,
        spec,
        cursorCol: this.cursorCol,
        selStart: this.selStart,
        selEnd: this.selEnd,
        skyScrollX: this.renderSkyScrollX,
        playheadCol,
        playheadAnchorRatio: this.playheadAnchorRatio,
        isPlaying: this.isPreviewPlaying,
        fxPool: this.fxPool,
        perfNow
      });
    }

    if (this.el.composerPadCanvas) {
      let composerOverlay = null;
      if (!this.isPreviewPlaying) {
        const onsetHolds = new Map();
        const sustainedKeys = new Set();
        const otherLayerColors = new Map();
        const allLayers = this.history.doc.layers;
        for (let li = 0; li < allLayers.length; li++) {
          const ly = allLayers[li];
          if (!ly || !Array.isArray(ly.notes)) continue;
          if (li !== this.activeLayerIdx && ly.visible === false) continue;
          const lyRgb = getLayerColorEntry(li).rgb;
          for (let i = 0; i < ly.notes.length; i++) {
            const n = ly.notes[i];
            const span = Math.max(1, n.holdCols || 1);
            if (this.cursorCol >= n.col && this.cursorCol < n.col + span) {
              if (li === this.activeLayerIdx) {
                if (n.col === this.cursorCol) onsetHolds.set(n.key, span);
                else sustainedKeys.add(n.key);
              } else {
                if (!otherLayerColors.has(n.key)) otherLayerColors.set(n.key, []);
                otherLayerColors.get(n.key).push(lyRgb);
              }
            }
          }
        }
        composerOverlay = { onsetHolds, sustainedKeys, otherLayerColors };
      }

      renderSkyBoard(this.el.composerPadCanvas, {
        notesWindow: padNotesWindow,
        showApproach: this.isPreviewPlaying && this.viewMode === 'sky',
        approachWindowMs: 520,
        hitFadeMs: 260,
        mergedMode: false,
        singleLayerColor: color.css,
        singleLayerRgb: color.rgb,
        manualFlashes: this.padManualFlashes,
        liveHolds: this.padLiveHolds,
        globalSustain: this.engine.globalSustainEnabled,
        showKeyLabels: true,
        keyLabels,
        boardShape: spec.shape || '3x5',
        adaptBoardShape: true,
        maxKeyUsed: Math.max(0, spec.keyCount - 1),
        waitingKeys: null,
        composerOverlay,
        practiceMode: !this.isPreviewPlaying,
        particlesEnabled: s.particlesEnabled,
        nowPerf: perfNow
      });
    }
  }
}
