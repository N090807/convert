/**
 * MIDI Transfer Studio Modal Controller:
 * Interactive MIDI (.mid) + Optional Auto-Synthesized Audio Reference -> Hybrid Skysheet Converter UI.
 * All MIDI parsing, WAV synthesis, Goertzel DSP audit, conversion, and ZIP bundling run off-thread
 * via workerClient with smooth inline + global visual progress and sequence-ID coalescing (zero UI freeze).
 */

import { BUILTIN_INSTRUMENTS, getInstrumentDisplayName } from '../config/instruments.js';
import { formatTime } from '../config/skyConstants.js';
import { MIDI_CONVERSION_STYLES } from '../parser/midiStyleMeta.js';
import { parseSkysheet } from '../parser/skysheetParser.js';
import { formatHumanTabsMarkdown } from '../parser/bespokeCore.js';
import {
  cleanFileBaseTitle,
  exportModifiedSkysheet,
  exportPureV5Skysheet,
  sanitizeExportBaseName,
  triggerBlobDownload
} from '../parser/skysheetExporter.js';
import { workerClient } from '../workers/workerClient.js';
import { taskProgress } from './taskProgress.js';
import { waitNextPaint } from '../utils/asyncYield.js';
import { reportRuntimeError } from '../utils/errorBoundary.js';
import { showToast } from './toast.js';
import { setButtonIconText } from './icons.js';
import { openAnimated, closeAnimated, isElementOpen } from './motion.js';
import { store } from '../state/store.js';
import { t } from '../i18n/index.js';

const MIDI_NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const ROLE_LABEL_KEYS = {
  melody: 'midi.roleMelody',
  bass: 'midi.roleBass',
  percussion: 'midi.rolePercussion',
  inner: 'midi.roleInner'
};

function midiToNoteLabel(midi) {
  const n = Math.max(0, Math.min(127, Math.round(midi)));
  const oct = Math.floor(n / 12) - 1;
  return `${MIDI_NOTE_NAMES[n % 12]}${oct}`;
}

export class MidiStudioModal {
  constructor(el, actions) {
    this.el = el;
    this.actions = actions;

    this.state = {
      fileName: '',
      arrayBuffer: null,
      summary: null,
      autoWavEnabled: false,
      synthesizedWav: null,
      externalWav: null,
      externalAudioName: '',
      auditStats: null,
      isPreviewingWav: false,
      style: 'enhanced',
      styleExplicitlyPicked: false,
      variants: null,
      mode: '1pitch',
      rootPitch: 'AUTO',
      soloInstrument: 'AUTO',
      maxPolyphony: 3,
      maxLayers: 12,
      softForteSplit: false,
      normalizeModulation: true,
      usePedal: true,
      autoBalanceVolume: true,
      enabledTrackIds: new Set(),
      trackInstrumentOverrides: {},
      lastResult: null,
      busy: false
    };

    this.opSeq = 0;
    this.progressHideTimer = null;
    this.previewCtx = null;
    this.previewSource = null;

    this.populateSelects();
    this.bindEvents();
    this.syncControlsVisibility();
    this.syncAudioCard();
    this.renderEmptyPreview();

    store.on('lang:changed', () => {
      const prevPitch = this.el.midiPitchSelect?.value || this.state.rootPitch || 'AUTO';
      const prevSolo = this.el.midiSoloInstSelect?.value || this.state.soloInstrument;
      this.populateSelects();
      if (this.el.midiPitchSelect) this.el.midiPitchSelect.value = prevPitch;
      if (this.el.midiSoloInstSelect) this.el.midiSoloInstSelect.value = prevSolo;
      if (this.state.summary) this.renderTrackList();
      if (this.state.lastResult?.report) this.renderAuditReport(this.state.lastResult.report);
    });
  }

  isOpen() {
    return Boolean(this.el.midiStudioModal && !this.el.midiStudioModal.classList.contains('hidden'));
  }

  getDefaultOptions() {
    const isExp = Boolean(store.getState().experimentalMode);
    return {
      style: this.state.style,
      mode: this.state.mode,
      rootPitch: this.state.rootPitch,
      soloInstrument: this.state.soloInstrument,
      maxPolyphony: this.state.maxPolyphony,
      maxLayers: this.state.maxLayers,
      softForteSplit: this.state.softForteSplit,
      normalizeModulation: this.state.normalizeModulation,
      usePedal: this.state.usePedal,
      autoBalanceVolume: this.state.autoBalanceVolume,
      quantTolMs: isExp ? 2.0 : undefined
    };
  }

  getStudioOptionsPayload() {
    return {
      ...this.getDefaultOptions(),
      enabledTrackIds: [...this.state.enabledTrackIds],
      trackInstrumentOverrides: { ...this.state.trackInstrumentOverrides }
    };
  }

  setInlineProgress(visible, pct = 0, label = '') {
    const wrap = this.el.midiProgressWrap;
    if (!wrap) return;
    if (this.progressHideTimer) {
      clearTimeout(this.progressHideTimer);
      this.progressHideTimer = null;
    }
    if (!visible) {
      wrap.classList.add('hidden');
      if (this.el.midiProgressFill) this.el.midiProgressFill.style.transform = 'scaleX(0)';
      return;
    }
    const safePct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    wrap.classList.remove('hidden');
    if (this.el.midiProgressLabel && label) {
      this.el.midiProgressLabel.textContent = label;
    }
    if (this.el.midiProgressPct) {
      this.el.midiProgressPct.textContent = `${safePct}%`;
    }
    if (this.el.midiProgressFill) {
      this.el.midiProgressFill.style.transform = `scaleX(${Math.max(0.03, safePct / 100).toFixed(4)})`;
    }
  }

  finishInlineProgress(label = 'Hoàn tất') {
    if (!this.el.midiProgressWrap) return;
    this.setInlineProgress(true, 100, label);
    this.progressHideTimer = setTimeout(() => {
      this.progressHideTimer = null;
      if (!this.state.busy) {
        this.setInlineProgress(false);
      }
    }, 240);
  }

  open(opts = {}) {
    if (!this.el.midiStudioModal) return;
    this._openedFromSidebar = Boolean(opts && opts.fromSidebar);
    this.actions.closeHeaderMenus?.();
    openAnimated(this.el.midiStudioModal);
  }

  closeAudioExportMenu() {
    closeAnimated(this.el.midiExportAudioDropdown, 145);
    this.el.midiExportAudioBtn?.setAttribute('aria-expanded', 'false');
  }

  close() {
    this.closeAudioExportMenu();
    this.stopWavPreview();
    this.setDropTargetActive(false);
    if (!this.el.midiStudioModal) return;
    closeAnimated(this.el.midiStudioModal, 155);
  }

  setDropTargetActive(active) {
    this.el.midiDropCard?.classList.toggle('dragover', Boolean(active));
  }

  refreshPitchSelectLabels() {
    const sel = this.el.midiPitchSelect;
    if (!sel) return;
    const prevVal = this.state.rootPitch || sel.value || 'AUTO';
    const fitMap = this.state.lastResult?.report?.pitchFitMap || this.state.summary?.pitchFitMap || null;
    const autoPitch = this.state.lastResult?.report?.autoRootPitch || this.state.summary?.autoRootPitch || null;

    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'AUTO';
    if (fitMap && autoPitch && Number.isFinite(fitMap[autoPitch])) {
      autoOpt.textContent = t('midi.autoPitchFit', { pitch: autoPitch, pct: Math.round(fitMap[autoPitch]) });
    } else {
      autoOpt.textContent = t('midi.autoPitch');
    }
    sel.appendChild(autoOpt);

    const pitches = fitMap
      ? [...MIDI_NOTE_NAMES].sort((a, b) => ((fitMap[b] ?? 0) - (fitMap[a] ?? 0)) || (MIDI_NOTE_NAMES.indexOf(a) - MIDI_NOTE_NAMES.indexOf(b)))
      : MIDI_NOTE_NAMES;

    for (const p of pitches) {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = (fitMap && Number.isFinite(fitMap[p]))
        ? t('midi.majorKeyFit', { pitch: p, pct: Math.round(fitMap[p]) })
        : t('midi.majorKey', { pitch: p });
      sel.appendChild(opt);
    }
    sel.value = prevVal;
  }

  refreshSoloInstSelectLabels() {
    const sel = this.el.midiSoloInstSelect;
    if (!sel) return;
    const prevVal = this.state.soloInstrument || sel.value || 'AUTO';
    const pickedId = this.state.lastResult?.report?.chosenSoloInstrument || this.state.summary?.soloRecommendedInst || '';

    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'AUTO';
    autoOpt.textContent = pickedId
      ? t('midi.soloAutoPicked', { inst: getInstrumentDisplayName(pickedId) })
      : t('midi.soloAutoMatch');
    sel.appendChild(autoOpt);

    for (const inst of BUILTIN_INSTRUMENTS) {
      if (inst.keyCount < 15 || !inst.pitched) continue;
      const opt = document.createElement('option');
      opt.value = inst.id;
      opt.textContent = inst.displayName;
      sel.appendChild(opt);
    }
    sel.value = prevVal;
    if (!sel.value) sel.value = 'AUTO';
  }

  populateSelects() {
    this.refreshPitchSelectLabels();
    if (this.el.midiPolyphonySelect) {
      const curPoly = this.el.midiPolyphonySelect.value !== '' ? this.el.midiPolyphonySelect.value : '3';
      this.el.midiPolyphonySelect.querySelectorAll('option').forEach((opt) => {
        opt.textContent = opt.value === '0' ? t('common.unlimited') : t('midi.polyOption', { n: opt.value });
      });
      this.el.midiPolyphonySelect.value = curPoly;
    }
    if (this.el.midiMaxLayersSelect) {
      const curMax = this.el.midiMaxLayersSelect.value || '12';
      this.el.midiMaxLayersSelect.querySelectorAll('option').forEach((opt) => {
        opt.textContent = opt.value === '0' ? t('common.unlimited') : t('midi.layersOption', { n: opt.value });
      });
      this.el.midiMaxLayersSelect.value = curMax;
    }

    this.refreshSoloInstSelectLabels();
  }

  bindEvents() {
    if (!this.el.midiStudioModal) return;

    this.el.midiStudioCloseBtn?.addEventListener('click', () => this.close());
    this.el.midiStudioMobileCloseBtn?.addEventListener('click', () => this.close());
    this.el.midiStudioMobileBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const backToSidebar = Boolean(this._openedFromSidebar);
      this.close();
      if (backToSidebar) {
        this.actions?.openMobileSidebar?.();
      }
    });
    this.el.midiStudioModal.addEventListener('click', (e) => {
      if (e.target === this.el.midiStudioModal) this.close();
    });

    this.el.midiStudioFileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await this.loadMidiFile(file);
      e.target.value = '';
    });

    this.el.midiExternalAudioInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await this.loadExternalAudioFile(file);
      e.target.value = '';
    });

    this.el.midiClearAudioBtn?.addEventListener('click', async () => {
      await this.clearExternalAudioFile();
    });

    this.el.midiAutoWavChk?.addEventListener('change', () => {
      this.state.autoWavEnabled = Boolean(this.el.midiAutoWavChk.checked);
      this.stopWavPreview();
      if (!this.state.summary) {
        this.syncAudioCard();
        return;
      }
      this.runAutoWavComparison(this.state.autoWavEnabled);
    });

    this.el.midiPreviewWavBtn?.addEventListener('click', () => {
      this.toggleWavPreview();
    });

    this.el.midiStyleTabs?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-style]');
      if (!btn) return;
      this.setStyle(btn.dataset.style, true);
    });

    // Drag & drop inside modal: highlight the entire "Tệp MIDI" card cleanly without child-element flicker
    const modalBackdrop = this.el.midiStudioModal;
    const hasFileTransfer = (ev) => {
      const types = ev.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes('Files'));
    };

    modalBackdrop.addEventListener('dragenter', (e) => {
      if (!this.isOpen() || !hasFileTransfer(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.setDropTargetActive(true);
    });
    modalBackdrop.addEventListener('dragover', (e) => {
      if (!this.isOpen() || !hasFileTransfer(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      this.setDropTargetActive(true);
    });
    modalBackdrop.addEventListener('dragleave', (e) => {
      if (!this.isOpen()) return;
      if (!e.relatedTarget || !modalBackdrop.contains(e.relatedTarget)) {
        this.setDropTargetActive(false);
      }
    });
    modalBackdrop.addEventListener('drop', async (e) => {
      if (!this.isOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      this.setDropTargetActive(false);
      const files = Array.from(e.dataTransfer?.files || []);
      const midFile = files.find((f) => /\.(mid|midi)$/i.test(f.name));
      const audioFile = files.find((f) => /\.(wav|mp3|flac|ogg|m4a)$/i.test(f.name));
      if (midFile) {
        await this.loadMidiFile(midFile);
        if (audioFile) await this.loadExternalAudioFile(audioFile);
      } else if (audioFile) {
        await this.loadExternalAudioFile(audioFile);
      } else if (files.length > 0) {
        showToast('Chỉ nhận tệp .mid/.midi hoặc audio .wav/.mp3/.flac tại hộp thoại Chuyển MIDI', { type: 'warn' });
      }
    });

    // Mode cards
    this.el.midiModeCards?.addEventListener('click', (e) => {
      const card = e.target.closest('button[data-mode]');
      if (!card) return;
      this.state.mode = card.dataset.mode;
      if (this.state.mode === 'free' && this.state.maxLayers < 16) {
        this.state.maxLayers = 16;
        if (this.el.midiMaxLayersSelect) this.el.midiMaxLayersSelect.value = '16';
      }
      this.syncControlsVisibility();
      this.recomputePreview();
    });

    const advDetails = this.el.midiAdvancedDetails || (typeof document !== 'undefined' ? document.getElementById('midiAdvancedDetails') : null);
    advDetails?.addEventListener('toggle', () => {
      if (!advDetails.open || typeof requestAnimationFrame !== 'function') return;
      requestAnimationFrame(() => {
        advDetails.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });

    this.el.midiPitchSelect?.addEventListener('change', (e) => {
      this.state.rootPitch = e.target.value;
      this.recomputePreview();
    });

    this.el.midiSoloInstSelect?.addEventListener('change', (e) => {
      this.state.soloInstrument = e.target.value;
      this.recomputePreview();
    });

    this.el.midiPolyphonySelect?.addEventListener('change', (e) => {
      const raw = e.target.value;
      const parsed = Number(raw);
      this.state.maxPolyphony = raw === '0' || parsed === 0
        ? 0
        : (Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 3);
      this.recomputePreview();
    });

    this.el.midiMaxLayersSelect?.addEventListener('change', (e) => {
      const raw = e.target.value;
      const parsed = Number(raw);
      this.state.maxLayers = raw === '0' || parsed === 0
        ? 0
        : (Number.isFinite(parsed) && parsed > 0 ? parsed : 12);
      this.recomputePreview();
    });

    this.el.midiModulationChk?.addEventListener('change', (e) => {
      this.state.normalizeModulation = e.target.checked;
      this.recomputePreview();
    });

    this.el.midiSoftForteChk?.addEventListener('change', (e) => {
      this.state.softForteSplit = e.target.checked;
      this.recomputePreview();
    });

    this.el.midiUsePedalChk?.addEventListener('change', () => {
      this.state.usePedal = this.el.midiUsePedalChk.checked;
      if (this.state.arrayBuffer) {
        this.stopWavPreview();
        this.state.synthesizedWav = null;
        this.recomputePreview({ pedalChanged: true });
      }
    });

    this.el.midiAutoBalanceChk?.addEventListener('change', (e) => {
      this.state.autoBalanceVolume = e.target.checked;
      this.recomputePreview();
    });

    this.el.midiTrackSelectAllBtn?.addEventListener('click', () => {
      if (!this.state.summary) return;
      this.state.enabledTrackIds = new Set(this.state.summary.sourceTracks.map((t) => t.id));
      this.renderTrackList();
      this.recomputePreview();
    });

    // Footer actions
    this.el.midiLoadVisualizerBtn?.addEventListener('click', async () => {
      if (!this.state.lastResult || this.state.busy) {
        if (!this.state.lastResult) showToast('Hãy chọn tệp .mid trước', { type: 'warn' });
        return;
      }
      const { skysheetJson, report } = this.state.lastResult;
      const suffix = report.mode === 'free' ? '_FreePitch' : (report.mode === 'solo' ? '_Solo15' : '_1Pitch');
      const label = this.state.fileName.replace(/\.(mid|midi)$/i, '') + `${suffix}.json`;
      const referenceWav = this.state.externalWav || this.state.synthesizedWav || null;
      const lazyMidiBuffer = !referenceWav && this.state.arrayBuffer
        ? this.state.arrayBuffer.slice(0)
        : null;
      const lazyMidiName = this.state.fileName || label;
      const midiVariants = this.state.variants
        ? {
          enhanced: this.state.variants.enhanced?.skysheetJson || null,
          classic: this.state.variants.classic?.skysheetJson || null
        }
        : null;

      this.close();
      await this.actions.loadSkysheetData(skysheetJson, label, {
        referenceWav,
        lazyMidiBuffer,
        lazyMidiName,
        midiVariants,
        activeMidiStyle: this.state.style
      });
    });

    this.el.midiDownloadHybridBtn?.addEventListener('click', async () => {
      if (!this.state.lastResult || this.state.busy) return;
      const chosenRes = await this.resolveResultForDirectExport('Lưu bản nhạc (.json)');
      if (!chosenRes) return;
      const { skysheetJson } = chosenRes;
      await taskProgress.run('Lưu bản nhạc (.json)', async (update) => {
        update(45, 'Đang tạo tệp JSON');
        await waitNextPaint();
        const outName = exportModifiedSkysheet(skysheetJson, null, true, this.state.fileName);
        update(100, outName);
        showToast(`Đã lưu bản nhạc: ${outName}`, { type: 'success' });
      });
    });

    this.el.midiDownloadV5Btn?.addEventListener('click', async () => {
      if (!this.state.lastResult || this.state.busy) return;
      const chosenRes = await this.resolveResultForDirectExport('Xuất Sky Nightly (.skysheet)');
      if (!chosenRes) return;
      const { skysheetJson } = chosenRes;
      await taskProgress.run('Xuất Sky Nightly (.skysheet)', async (update) => {
        update(45, 'Đang tạo tệp .skysheet');
        await waitNextPaint();
        const outName = exportPureV5Skysheet(skysheetJson, null, true, this.state.fileName);
        update(100, outName);
        showToast(`Đã lưu tệp Sky Nightly: ${outName}`, { type: 'success' });
      });
    });

    this.el.midiDownloadZipBtn?.addEventListener('click', async () => {
      if (!this.state.lastResult || this.state.busy) return;
      const chosenRes = await this.resolveResultForDirectExport('Tách từng đàn (.zip)');
      if (!chosenRes) return;
      try {
        this.setActionButtonsEnabled(false);
        const { skysheetJson } = chosenRes;
        const res = await taskProgress.run('Tách từng đàn (.zip)', async (update) => {
          this.setInlineProgress(true, 10, 'Đang tách riêng từng đàn');
          return workerClient.buildSplitZip(skysheetJson, null, true, this.state.fileName, (pct, stage) => {
            update(pct, stage);
            this.setInlineProgress(true, pct, stage);
          });
        });
        const blob = new Blob([res.zipBuffer], { type: 'application/zip' });
        triggerBlobDownload(blob, res.outName);
        this.finishInlineProgress('Đã xuất tệp ZIP');
        showToast(`Đã tách ${res.count} đàn thành tệp .zip: ${res.outName}`, { type: 'success' });
      } catch (err) {
        this.setInlineProgress(false);
        showToast(`Lỗi xuất ZIP: ${err.message}`, { type: 'error' });
      } finally {
        this.setActionButtonsEnabled(Boolean(this.state.lastResult && !this.state.busy));
      }
    });

    this.el.midiDownloadTabBtn?.addEventListener('click', async () => {
      if (!this.state.lastResult || this.state.busy) return;
      const chosenRes = await this.resolveResultForDirectExport('Xuất TAB (.md)');
      if (!chosenRes) return;
      const { skysheetJson, report } = chosenRes;
      await taskProgress.run('Xuất Sky TAB (.md)', async (update) => {
        update(45, 'Đang tạo bảng phím A1-C5');
        await waitNextPaint();
        const md = formatHumanTabsMarkdown(
          skysheetJson,
          this.state.summary?.dominantBpm || report.bpm,
          [],
          report.graceCols || []
        );
        const cleanTitle = cleanFileBaseTitle(this.state.fileName) || skysheetJson?.[0]?.name || 'skysheet';
        const outName = `${sanitizeExportBaseName(cleanTitle, this.state.fileName)}_SkyTAB.md`;
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        triggerBlobDownload(blob, outName);
        update(100, outName);
        showToast(`Đã tải Sky TAB: ${outName}`, { type: 'success' });
      });
    });

    this.el.midiExportAudioBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.state.lastResult || this.state.busy || !this.el.midiExportAudioDropdown) return;
      const willOpen = !isElementOpen(this.el.midiExportAudioDropdown);
      this.closeAudioExportMenu();
      if (willOpen) {
        openAnimated(this.el.midiExportAudioDropdown);
        this.el.midiExportAudioBtn.setAttribute('aria-expanded', 'true');
      }
    });

    const bindAudioExport = (btnEl, fmt) => {
      btnEl?.addEventListener('click', async () => {
        this.closeAudioExportMenu();
        if (!this.state.lastResult || this.state.busy) return;
        const chosenRes = await this.resolveResultForDirectExport(`Xuất âm thanh (.${fmt})`);
        if (!chosenRes) return;
        try {
          const parsed = parseSkysheet(chosenRes.skysheetJson);
          await this.actions.exportAudio?.(fmt, btnEl, {
            songOverride: parsed,
            sourceFileNameOverride: this.state.fileName,
            skipStylePrompt: true
          });
        } catch (err) {
          showToast(`Lỗi xuất ${fmt.toUpperCase()}: ${err.message}`, { type: 'error' });
        }
      });
    };
    bindAudioExport(this.el.midiDownloadMp3Btn, 'mp3');
    bindAudioExport(this.el.midiDownloadWavBtn, 'wav');
    bindAudioExport(this.el.midiDownloadFlacBtn, 'flac');

    document.addEventListener('click', (e) => {
      if (this.el.midiExportAudioAnchor && !this.el.midiExportAudioAnchor.contains(e.target)) {
        this.closeAudioExportMenu();
      }
    });
  }

  syncStyleTabsUI() {
    const style = this.state.style === 'classic' ? 'classic' : 'enhanced';
    if (this.el.midiStyleTabs) {
      this.el.midiStyleTabs.style.setProperty('--tab-idx', style === 'classic' ? '1' : '0');
      this.el.midiStyleTabs.querySelectorAll('button[data-style]').forEach((btn) => {
        const active = btn.dataset.style === style;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
  }

  setStyle(nextStyle, explicitByUser = false) {
    const clean = nextStyle === 'classic' ? 'classic' : 'enhanced';
    this.state.style = clean;
    if (explicitByUser) {
      this.state.styleExplicitlyPicked = true;
    }
    this.syncStyleTabsUI();
    if (this.state.variants && this.state.variants[clean]) {
      this.state.lastResult = this.state.variants[clean];
      this.renderAuditReport(this.state.lastResult.report);
    }
  }

  async resolveResultForDirectExport(actionLabel) {
    if (!this.state.lastResult) return null;
    if (!this.state.variants || this.state.styleExplicitlyPicked || typeof this.actions.promptMidiStyleChoice !== 'function') {
      return this.state.lastResult;
    }
    const picked = await this.actions.promptMidiStyleChoice({
      actionLabel,
      enhancedJson: this.state.variants.enhanced?.skysheetJson,
      classicJson: this.state.variants.classic?.skysheetJson,
      currentStyle: this.state.style
    });
    if (!picked) return null;
    this.setStyle(picked, true);
    return this.state.lastResult;
  }

  syncControlsVisibility() {
    this.syncStyleTabsUI();
    const mode = this.state.mode;
    this.el.midiModeCards?.querySelectorAll('button[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });

    this.el.midiPitchField?.classList.toggle('hidden', mode === 'free');
    this.el.midiModulationWrap?.classList.toggle('hidden', mode === 'free');
    if (this.el.midiModulationChk) {
      this.el.midiModulationChk.checked = this.state.normalizeModulation !== false;
    }
    this.el.midiSoloInstField?.classList.toggle('hidden', mode !== 'solo');
    this.el.midiPolyphonyField?.classList.toggle('hidden', mode !== 'solo');
    this.el.midiMaxLayersField?.classList.toggle('hidden', mode === 'solo');
    this.el.midiSoftForteWrap?.classList.toggle('hidden', mode === 'solo');
  }

  async loadMidiFile(file) {
    const seq = ++this.opSeq;
    this.open();
    this.stopWavPreview();
    this.state.busy = true;
    this.state.lastResult = null;
    this.setActionButtonsEnabled(false);
    this.setInlineProgress(true, 6, `Đang đọc ${file.name}`);

    const prog = taskProgress.start('Nhập tệp MIDI', file.name, 6, { silentPill: true });
    try {
      await waitNextPaint();
      const arr = await file.arrayBuffer();
      if (seq !== this.opSeq) {
        prog.done();
        return;
      }

      this.state.fileName = file.name;
      this.state.arrayBuffer = arr;
      this.state.styleExplicitlyPicked = false;
      this.state.variants = null;
      this.state.enabledTrackIds = new Set();
      this.state.trackInstrumentOverrides = {};
      this.state.synthesizedWav = null;
      this.state.externalWav = null;
      this.state.externalAudioName = '';
      this.state.auditStats = null;

      const data = await workerClient.midiStudioLoad(
        arr,
        file.name,
        this.getDefaultOptions(),
        this.state.autoWavEnabled,
        (pct, stage) => {
          if (seq !== this.opSeq) return;
          prog.update(pct, stage);
          this.setInlineProgress(true, pct, stage || 'Đang phân tích MIDI');
        }
      );

      if (seq !== this.opSeq) {
        prog.done();
        return;
      }

      this.state.summary = data.summary;
      this.state.enabledTrackIds = new Set((data.summary?.sourceTracks || []).map((t) => t.id));
      this.state.auditStats = data.auditStats || null;
      this.state.synthesizedWav = data.wavMonoCopy
        ? { mono: data.wavMonoCopy, sampleRate: data.wavSampleRate }
        : null;
      this.state.variants = data.variants || null;
      const curVariant = data.variants?.[this.state.style] || { skysheetJson: data.skysheetJson, report: data.report };
      this.state.lastResult = curVariant;
      this.state.busy = false;

      this.syncSourceCard();
      this.refreshPitchSelectLabels();
      this.refreshSoloInstSelectLabels();
      this.renderTrackList();
      this.syncAudioCard();
      this.renderAuditReport(curVariant.report);
      this.setActionButtonsEnabled(true);
      this.finishInlineProgress('Hoàn tất phân tích MIDI');
      prog.done();
    } catch (err) {
      if (seq === this.opSeq) {
        this.state.busy = false;
        this.state.lastResult = null;
        this.setInlineProgress(false);
        this.setActionButtonsEnabled(false);
        this.renderAuditStatusMessage(err?.message || 'Lỗi xử lý tệp MIDI', 'warn');
      }
      prog.fail();
      reportRuntimeError('midiStudio.loadFile', err);
      showToast(`Lỗi đọc tệp MIDI (${file.name}): ${err.message}`, { type: 'error', duration: 4000 });
    }
  }

  async loadExternalAudioFile(file) {
    if (!this.state.summary || !this.state.arrayBuffer) {
      showToast('Hãy chọn tệp .mid trước khi gắn âm thanh gốc để đối chiếu', { type: 'warn' });
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      showToast('Trình duyệt không hỗ trợ Web Audio API để giải mã tệp âm thanh', { type: 'error' });
      return;
    }

    const seq = ++this.opSeq;
    this.stopWavPreview();
    this.state.busy = true;
    this.setActionButtonsEnabled(false);
    this.setInlineProgress(true, 6, `Đang giải mã ${file.name}`);

    const prog = taskProgress.start('Đang phân tích tệp nhạc gốc', file.name, 6, { silentPill: true });
    let ctx = null;
    try {
      await waitNextPaint();
      const rawBuf = await file.arrayBuffer();
      ctx = new AudioCtx();
      const audioBuf = await ctx.decodeAudioData(rawBuf.slice(0));
      if (seq !== this.opSeq) {
        prog.done();
        return;
      }

      const len = audioBuf.length;
      const mono = new Float32Array(len);
      const nch = audioBuf.numberOfChannels;
      const scale = 1 / Math.max(1, nch);
      for (let ch = 0; ch < nch; ch++) {
        const chData = audioBuf.getChannelData(ch);
        for (let i = 0; i < len; i++) mono[i] += chData[i] * scale;
      }
      const sampleRate = audioBuf.sampleRate;

      this.state.externalWav = { mono, sampleRate, fileName: file.name };
      this.state.externalAudioName = file.name;
      this.state.autoWavEnabled = true;

      const data = await workerClient.midiStudioExternalWav(
        mono,
        sampleRate,
        file.name,
        this.getStudioOptionsPayload(),
        (pct, stage) => {
          if (seq !== this.opSeq) return;
          prog.update(pct, stage);
          this.setInlineProgress(true, pct, stage || 'Đang phân tích Dual-Window FFT');
        }
      );

      if (seq !== this.opSeq) {
        prog.done();
        return;
      }

      this.state.auditStats = data.auditStats || null;
      if (data.variants) this.state.variants = data.variants;
      const curVariant = data.variants?.[this.state.style] || (data.skysheetJson && data.report ? { skysheetJson: data.skysheetJson, report: data.report } : null);
      if (curVariant) {
        this.state.lastResult = curVariant;
        this.refreshPitchSelectLabels();
        this.refreshSoloInstSelectLabels();
        this.renderAuditReport(curVariant.report);
        this.setActionButtonsEnabled(true);
      }
      this.state.busy = false;
      this.syncAudioCard();
      this.finishInlineProgress('Hoàn tất đối chiếu audio gốc');
      prog.done();

      if (data.auditStats) {
        const st = data.auditStats;
        const removed = (st.ghostNotesRemoved || 0) + (st.echoNotesRemoved || 0);
        showToast(
          t('midi.externalWavStats', {
            name: file.name,
            ghost: removed,
            merged: st.sustainRetriggersMerged || 0,
            recovered: st.missedMelodyRecovered || 0
          }),
          { type: 'success' }
        );
      }
    } catch (err) {
      if (seq === this.opSeq) {
        this.state.busy = false;
        this.setInlineProgress(false);
        this.setActionButtonsEnabled(Boolean(this.state.lastResult));
      }
      prog.fail();
      reportRuntimeError('midiStudio.externalAudio', err);
      showToast(`Lỗi đọc audio đối chiếu (${file.name}): ${err.message}`, { type: 'error' });
    } finally {
      if (ctx) {
        try { await ctx.close(); } catch (_) {}
      }
    }
  }

  async clearExternalAudioFile() {
    if (!this.state.externalWav) return;
    const seq = ++this.opSeq;
    this.stopWavPreview();
    this.state.externalWav = null;
    this.state.externalAudioName = '';
    if (!this.state.summary) {
      this.syncAudioCard();
      return;
    }

    this.state.busy = true;
    this.setActionButtonsEnabled(false);
    this.setInlineProgress(true, 15, 'Đang gỡ tệp âm thanh đối chiếu');
    const prog = taskProgress.start('Gỡ audio đối chiếu', this.state.fileName, 15, { silentPill: true });
    try {
      const data = await workerClient.midiStudioClearExternalWav(
        this.state.autoWavEnabled,
        this.getStudioOptionsPayload(),
        (pct, stage) => {
          if (seq !== this.opSeq) return;
          prog.update(pct, stage);
          this.setInlineProgress(true, pct, stage || 'Đang tính lại bản chuyển đổi');
        }
      );
      if (seq !== this.opSeq) {
        prog.done();
        return;
      }
      if (data.wavMonoCopy) {
        this.state.synthesizedWav = { mono: data.wavMonoCopy, sampleRate: data.wavSampleRate };
      }
      this.state.auditStats = data.auditStats || null;
      if (data.variants) this.state.variants = data.variants;
      const curVariant = data.variants?.[this.state.style] || (data.skysheetJson && data.report ? { skysheetJson: data.skysheetJson, report: data.report } : null);
      if (curVariant) {
        this.state.lastResult = curVariant;
        this.refreshPitchSelectLabels();
        this.refreshSoloInstSelectLabels();
        this.renderAuditReport(curVariant.report);
        this.setActionButtonsEnabled(true);
      }
      this.state.busy = false;
      this.syncAudioCard();
      this.finishInlineProgress('Đã gỡ audio đối chiếu');
      prog.done();
    } catch (err) {
      if (seq === this.opSeq) {
        this.state.busy = false;
        this.setInlineProgress(false);
        this.setActionButtonsEnabled(Boolean(this.state.lastResult));
        this.syncAudioCard();
      }
      prog.fail();
      reportRuntimeError('midiStudio.clearExternalAudio', err);
    }
  }

  async runAutoWavComparison(enabled) {
    if (!this.state.summary) {
      this.syncAudioCard();
      return;
    }
    const seq = ++this.opSeq;
    this.state.busy = true;
    this.setActionButtonsEnabled(false);
    const label = enabled ? 'Đang tổng hợp WAV 12 bán cung' : 'Đang tính lại bản chuyển đổi';
    this.setInlineProgress(true, 8, label);
    const prog = taskProgress.start(
      enabled ? 'Đối chiếu WAV gốc' : 'Cập nhật chuyển đổi MIDI',
      this.state.fileName,
      8,
      { silentPill: true }
    );

    try {
      await waitNextPaint();
      const data = await workerClient.midiStudioWavAudit(
        enabled,
        this.getStudioOptionsPayload(),
        (pct, stage) => {
          if (seq !== this.opSeq) return;
          prog.update(pct, stage);
          this.setInlineProgress(true, pct, stage || label);
        }
      );

      if (seq !== this.opSeq) {
        prog.done();
        return;
      }

      if (data.wavMonoCopy) {
        this.state.synthesizedWav = { mono: data.wavMonoCopy, sampleRate: data.wavSampleRate };
      }
      this.state.auditStats = data.auditStats || null;
      if (data.variants) {
        this.state.variants = data.variants;
      }
      const curWavVariant = data.variants?.[this.state.style] || (data.skysheetJson && data.report ? { skysheetJson: data.skysheetJson, report: data.report } : null);
      if (curWavVariant) {
        this.state.lastResult = curWavVariant;
        this.refreshPitchSelectLabels();
        this.renderAuditReport(curWavVariant.report);
        this.setActionButtonsEnabled(true);
      }
      this.state.busy = false;
      this.syncAudioCard();
      this.finishInlineProgress(enabled ? 'Hoàn tất đối chiếu WAV' : 'Đã tắt đối chiếu WAV');
      prog.done();

      if (enabled && data.auditStats) {
        const st = data.auditStats;
        showToast(
          `Đã tự chuyển WAV đối chiếu (${st.audioDurationSec}s · lọc ${st.ghostNotesRemoved} nốt chìm · cắt ${st.pedalTailsTrimmed} đuôi pedal)`,
          { type: 'success' }
        );
      }
    } catch (err) {
      if (seq === this.opSeq) {
        this.state.busy = false;
        this.state.auditStats = null;
        this.syncAudioCard();
        this.setInlineProgress(false);
        this.setActionButtonsEnabled(Boolean(this.state.lastResult));
      }
      prog.fail();
      reportRuntimeError('midiStudio.autoWav', err);
      showToast(`Lỗi tự chuyển WAV đối chiếu: ${err.message}`, { type: 'error' });
    }
  }

  stopWavPreview() {
    if (this.previewSource) {
      try {
        this.previewSource.onended = null;
        this.previewSource.stop();
        this.previewSource.disconnect();
      } catch (_) {}
      this.previewSource = null;
    }
    this.state.isPreviewingWav = false;
    this.syncPreviewBtn();
  }

  async toggleWavPreview() {
    if (this.state.isPreviewingWav) {
      this.stopWavPreview();
      return;
    }
    let activeWav = this.state.externalWav || this.state.synthesizedWav;
    if (!activeWav && this.state.summary) {
      try {
        const res = await taskProgress.run(
          'Tạo WAV nghe thử',
          (update) => {
            this.setInlineProgress(true, 10, 'Đang tổng hợp WAV gốc');
            return workerClient.midiStudioEnsureWav((pct, stage) => {
              update(pct, stage);
              this.setInlineProgress(true, pct, stage);
            });
          },
          { silentPill: true }
        );
        this.finishInlineProgress('WAV gốc sẵn sàng');
        if (res?.mono) {
          this.state.synthesizedWav = { mono: res.mono, sampleRate: res.sampleRate };
          activeWav = this.state.synthesizedWav;
        }
      } catch (err) {
        this.setInlineProgress(false);
        showToast(`Lỗi tạo WAV nghe thử: ${err.message}`, { type: 'error' });
        return;
      }
    }
    if (!activeWav) {
      showToast('Hãy chọn tệp .mid trước', { type: 'warn' });
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.previewCtx) this.previewCtx = new AudioCtx();
    if (this.previewCtx.state === 'suspended') this.previewCtx.resume().catch(() => {});

    const { mono, sampleRate } = activeWav;
    const buf = this.previewCtx.createBuffer(1, mono.length, sampleRate);
    buf.copyToChannel(mono, 0);
    const src = this.previewCtx.createBufferSource();
    src.buffer = buf;
    src.connect(this.previewCtx.destination);
    src.onended = () => {
      if (this.previewSource === src) {
        this.previewSource = null;
        this.state.isPreviewingWav = false;
        this.syncPreviewBtn();
      }
    };
    this.previewSource = src;
    this.state.isPreviewingWav = true;
    src.start(0);
    this.syncPreviewBtn();
  }

  syncPreviewBtn() {
    const btn = this.el.midiPreviewWavBtn;
    if (!btn) return;
    const show = Boolean((this.state.autoWavEnabled || this.state.externalWav) && this.state.summary);
    btn.classList.toggle('hidden', !show);
    btn.classList.toggle('active', Boolean(this.state.isPreviewingWav && show));
    setButtonIconText(
      btn,
      this.state.isPreviewingWav ? 'stop' : 'play',
      this.state.isPreviewingWav ? 'Dừng WAV gốc' : 'Nghe WAV gốc',
      null,
      14
    );
  }

  syncSourceCard() {
    const s = this.state.summary;
    if (!s) {
      this.el.midiDropCard?.classList.remove('has-file');
      if (this.el.midiSourceName) {
        this.el.midiSourceName.textContent = 'Chưa chọn tệp .mid / .midi';
        this.el.midiSourceName.title = '';
      }
      if (this.el.midiSourceMeta) {
        this.el.midiSourceMeta.textContent = 'Kéo-thả trực tiếp vào đây hoặc bấm Chọn tệp';
        this.el.midiSourceMeta.title = '';
      }
      return;
    }
    this.el.midiDropCard?.classList.add('has-file');
    const cleanFileBase = cleanFileBaseTitle(this.state.fileName);
    const sameName = cleanFileBase && s.songName && cleanFileBase.toLowerCase() === s.songName.trim().toLowerCase();
    const displayTitle = sameName ? this.state.fileName : `${s.songName} (${this.state.fileName})`;
    if (this.el.midiSourceName) {
      this.el.midiSourceName.textContent = displayTitle;
      this.el.midiSourceName.title = displayTitle;
    }
    const pedalTag = s.hasPedalEvents ? ' · Có bàn đạp ngân' : '';
    const tempoTag = s.tempoChangeCount > 1 ? ` · ${s.tempoChangeCount} lần đổi nhịp` : '';
    const metaText = `${formatTime(s.durationMs)} · ${s.dominantBpm} BPM · ${s.sourceTracks.length} track · ${s.totalNotes.toLocaleString()} nốt gốc${pedalTag}${tempoTag}`;
    if (this.el.midiSourceMeta) {
      this.el.midiSourceMeta.textContent = metaText;
      this.el.midiSourceMeta.title = metaText;
    }
  }

  syncAudioCard() {
    const on = Boolean(this.state.autoWavEnabled);
    const hasExt = Boolean(this.state.externalWav);
    if (this.el.midiAutoWavChk) this.el.midiAutoWavChk.checked = on;
    this.el.midiClearAudioBtn?.classList.toggle('hidden', !hasExt);
    this.el.midiUploadAudioLabel?.classList.toggle('active', hasExt);
    this.el.midiAudioCard?.classList.toggle('has-file', Boolean((on || hasExt) && this.state.auditStats));
    if (this.el.midiAudioMeta) {
      if (hasExt && this.state.auditStats) {
        const st = this.state.auditStats;
        const ghostSum = (st.ghostNotesRemoved || 0) + (st.echoNotesRemoved || 0);
        this.el.midiAudioMeta.textContent = t('midi.externalWavStats', {
          name: this.state.externalAudioName,
          ghost: ghostSum,
          merged: st.sustainRetriggersMerged || 0,
          recovered: st.missedMelodyRecovered || 0
        });
      } else if (on && this.state.auditStats) {
        const st = this.state.auditStats;
        this.el.midiAudioMeta.textContent =
          `Bản gốc (${st.audioDurationSec}s) · Bỏ ${st.ghostNotesRemoved} nốt thừa · Gọn ${st.pedalTailsTrimmed} nốt ngân`;
      } else if (on) {
        this.el.midiAudioMeta.textContent = 'Đang bật — chọn tệp .mid để tạo âm thanh gốc và lọc nốt thừa';
      } else {
        this.el.midiAudioMeta.textContent = 'Bật để nghe thử tiếng gốc, hoặc gắn tệp nhạc ngoài để lọc nốt chuẩn hơn';
      }
    }
    this.syncPreviewBtn();
  }

  renderTrackList() {
    const container = this.el.midiTrackList;
    if (!container) return;
    const summary = this.state.summary;
    if (!summary) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'playlist-empty';
      emptyEl.textContent = 'Chọn một tệp .mid để xem và phối nhạc cụ cho từng track.';
      container.replaceChildren(emptyEl);
      return;
    }

    container.replaceChildren();
    for (const tr of summary.sourceTracks) {
      const enabled = this.state.enabledTrackIds.has(tr.id);
      const row = document.createElement('div');
      row.className = `midi-track-row${enabled ? '' : ' disabled'}`;

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = enabled;
      chk.title = 'Bật / tắt track này khi chuyển đổi';
      chk.addEventListener('change', () => {
        if (chk.checked) this.state.enabledTrackIds.add(tr.id);
        else this.state.enabledTrackIds.delete(tr.id);
        row.classList.toggle('disabled', !chk.checked);
        this.recomputePreview();
      });

      const nameEl = document.createElement('div');
      nameEl.className = 'midi-track-name';
      nameEl.textContent = tr.name;
      nameEl.title = `${tr.name} (GM Program ${tr.program}, Ch ${tr.channel + 1})`;

      const roleEl = document.createElement('span');
      roleEl.className = `midi-role-chip ${tr.dominantRole}`;
      roleEl.textContent = t(ROLE_LABEL_KEYS[tr.dominantRole] || 'midi.roleInner');

      const statsEl = document.createElement('span');
      statsEl.className = 'midi-track-stats';
      statsEl.textContent = `${t('common.notesCount', { count: tr.noteCount })} · ${midiToNoteLabel(tr.minMidi)}–${midiToNoteLabel(tr.maxMidi)}`;

      const sel = document.createElement('select');
      sel.className = 'midi-select';
      const curInst = this.state.trackInstrumentOverrides[tr.id] || tr.suggestedInstrument;
      for (const b of BUILTIN_INSTRUMENTS) {
        const opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = b.displayName;
        if (b.id === curInst) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        this.state.trackInstrumentOverrides[tr.id] = sel.value;
        this.recomputePreview();
      });

      row.append(chk, nameEl, roleEl, statsEl, sel);
      container.appendChild(row);
    }
  }

  renderAuditStatusMessage(message, variant = '') {
    const bar = this.el.midiAuditBadges;
    if (!bar) return;
    bar.classList.add('empty');
    const pill = document.createElement('span');
    pill.className = variant ? `pill ${variant}` : 'pill';
    pill.textContent = String(message || '');
    bar.replaceChildren(pill);
  }

  renderEmptyPreview() {
    this.renderAuditStatusMessage('Chọn tệp .mid để xem trước kết quả chuyển đổi');
    this.setInlineProgress(false);
    this.setActionButtonsEnabled(false);
  }

  setActionButtonsEnabled(enabled) {
    const btns = [
      this.el.midiLoadVisualizerBtn,
      this.el.midiDownloadHybridBtn,
      this.el.midiDownloadV5Btn,
      this.el.midiDownloadZipBtn,
      this.el.midiDownloadTabBtn,
      this.el.midiExportAudioBtn,
      this.el.midiDownloadMp3Btn,
      this.el.midiDownloadWavBtn,
      this.el.midiDownloadFlacBtn
    ];
    for (const b of btns) {
      if (b) b.disabled = !enabled;
    }
    if (!enabled) this.closeAudioExportMenu();
  }

  async recomputePreview({ pedalChanged = false } = {}) {
    if (!this.state.arrayBuffer || !this.state.summary) {
      this.state.lastResult = null;
      this.renderEmptyPreview();
      return;
    }

    const seq = ++this.opSeq;
    this.state.busy = true;
    this.setActionButtonsEnabled(false);
    this.setInlineProgress(true, 18, pedalChanged ? 'Đang cập nhật pedal CC64' : 'Đang tối ưu lưới phím Sky');

    const prog = taskProgress.start('Chuyển đổi MIDI', this.state.fileName, 18, { silentPill: true });
    try {
      const data = await workerClient.midiStudioRecompute(this.getStudioOptionsPayload(), {
        pedalChanged,
        autoWavEnabled: this.state.autoWavEnabled,
        onProgress: (pct, stage) => {
          if (seq !== this.opSeq) return;
          prog.update(pct, stage);
          this.setInlineProgress(true, pct, stage || 'Đang tối ưu lưới phím Sky');
        }
      });

      if (seq !== this.opSeq) {
        prog.done();
        return;
      }

      if (data.summary) {
        this.state.summary = data.summary;
        const validIds = new Set(data.summary.sourceTracks.map((t) => t.id));
        const kept = new Set([...this.state.enabledTrackIds].filter((id) => validIds.has(id)));
        this.state.enabledTrackIds = kept.size > 0 ? kept : validIds;
        this.syncSourceCard();
        this.renderTrackList();
      }
      if (pedalChanged) {
        this.state.auditStats = data.auditStats || null;
        this.state.synthesizedWav = data.wavMonoCopy
          ? { mono: data.wavMonoCopy, sampleRate: data.wavSampleRate }
          : null;
        this.syncAudioCard();
      }

      this.state.variants = data.variants || this.state.variants;
      const curVariant = data.variants?.[this.state.style] || { skysheetJson: data.skysheetJson, report: data.report };
      this.state.lastResult = curVariant;
      this.state.busy = false;
      this.refreshPitchSelectLabels();
      this.refreshSoloInstSelectLabels();
      this.renderAuditReport(curVariant.report);
      this.setActionButtonsEnabled(true);
      this.finishInlineProgress('Hoàn tất');
      prog.done();
    } catch (err) {
      if (seq === this.opSeq) {
        this.state.busy = false;
        this.state.lastResult = null;
        this.setInlineProgress(false);
        this.setActionButtonsEnabled(false);
        this.renderAuditStatusMessage(err?.message || 'Lỗi xử lý tệp MIDI', 'warn');
      }
      prog.fail();
    }
  }

  renderAuditReport(r) {
    const bar = this.el.midiAuditBadges;
    if (!bar) return;
    bar.classList.remove('empty');

    const makePill = (text, variant = '') => {
      const span = document.createElement('span');
      span.className = variant ? `pill ${variant}` : 'pill';
      span.textContent = text;
      return span;
    };

    const nodes = [];
    nodes.push(makePill(r.style === 'classic' ? t('header.styleClassic') : t('header.styleEnhanced'), 'ok'));
    const notesStr = r.noteCount.toLocaleString();
    nodes.push(
      makePill(
        r.heldNoteCount > 0
          ? t('midi.pillLayerNotesHeld', { layers: r.layerCount, notes: notesStr, held: r.heldNoteCount })
          : t('midi.pillLayerNotes', { layers: r.layerCount, notes: notesStr }),
        'ok'
      )
    );
    if (r.mode === 'free') {
      nodes.push(makePill(t('midi.pillFreeExact'), 'ok'));
    } else {
      nodes.push(makePill(t('midi.pillPitchFit', { pitch: r.rootPitch, pct: r.inScalePct })));
    }
    if (r.modulatedSections > 0) {
      nodes.push(makePill(t('midi.pillModNormalized', { count: r.modulatedSections }), 'ok'));
    }
    if (r.style === 'enhanced') {
      if (r.mode !== 'solo' && r.octaveFolds === 0) {
        nodes.push(makePill(t('midi.pillZeroFold'), 'ok'));
      }
      if (r.ornamentsPreserved > 0) {
        nodes.push(makePill(t('midi.pillOrnaments', { count: r.ornamentsPreserved }), 'ok'));
      }
      if (Number.isFinite(r.maxErrorMs)) {
        nodes.push(makePill(t('midi.pillTimingErr', { ms: Number(r.maxErrorMs).toFixed(2) }), r.maxErrorMs <= 5 ? 'ok' : ''));
      }
      if (r.invariantsPassed && r.invariantsTotal) {
        nodes.push(
          makePill(
            t('midi.pillInvariantsOk', { passed: r.invariantsPassed, total: r.invariantsTotal }),
            r.invariantOk ? 'ok' : 'warn'
          )
        );
      }
    }
    nodes.push(makePill(`${r.bpm} BPM`));
    const filteredCount = (r.ghostNotesRemoved || 0) + (r.echoNotesRemoved || 0) + (r.sustainRetriggersMerged || 0);
    if (filteredCount > 0 || r.pedalTailsTrimmed > 0) {
      nodes.push(makePill(t('midi.pillGhostFiltered', { count: filteredCount }), 'ok'));
    }
    bar.replaceChildren(...nodes);
  }
}
