/**
 * MIDI Transfer Studio Modal Controller:
 * Interactive MIDI (.mid) + Optional Audio Reference (.wav/.mp3) -> Hybrid Skysheet Converter UI.
 * Real-time mode switching (1 Pitch / Free Pitch / Solo 15-Key), per-track instrument picker,
 * Goertzel DSP audit, live invariant badges, and 1-click Load / Hybrid JSON / v5 .skysheet / 0ms .zip export.
 */

import { BUILTIN_INSTRUMENTS } from '../config/instruments.js';
import { formatTime } from '../config/skyConstants.js';
import { inspectMidiSummary, convertMidiBufferWithReport } from '../parser/midiParser.js';
import { autoSynthesizeAndAuditMidi, synthesizeMidiToMonoPcm } from '../audio/midiWavAudit.js';
import {
  exportModifiedSkysheet,
  exportPureV5Skysheet,
  exportSplitLayersZip
} from '../parser/skysheetExporter.js';
import { showToast } from './toast.js';
import { setButtonIconText } from './icons.js';

const MIDI_NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const ROLE_LABELS = {
  melody: 'Giai điệu',
  bass: 'Bass',
  percussion: 'Bộ gõ',
  inner: 'Hợp âm'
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
      auditedNotes: null,
      auditStats: null,
      isPreviewingWav: false,
      mode: '1pitch',
      rootPitch: 'AUTO',
      soloInstrument: 'GrandPiano',
      maxPolyphony: 3,
      maxLayers: 12,
      softForteSplit: false,
      usePedal: true,
      autoBalanceVolume: true,
      enabledTrackIds: new Set(),
      trackInstrumentOverrides: {},
      lastResult: null
    };

    this.previewCtx = null;
    this.previewSource = null;

    this.populateSelects();
    this.bindEvents();
    this.syncControlsVisibility();
    this.syncAudioCard();
    this.renderEmptyPreview();
  }

  isOpen() {
    return Boolean(this.el.midiStudioModal && !this.el.midiStudioModal.classList.contains('hidden'));
  }

  getDefaultOptions() {
    return {
      mode: this.state.mode,
      rootPitch: this.state.rootPitch,
      soloInstrument: this.state.soloInstrument,
      maxPolyphony: this.state.maxPolyphony,
      maxLayers: this.state.maxLayers,
      softForteSplit: this.state.softForteSplit,
      usePedal: this.state.usePedal,
      autoBalanceVolume: this.state.autoBalanceVolume
    };
  }

  open() {
    if (!this.el.midiStudioModal) return;
    this.actions.closeHeaderMenus?.();
    this.el.midiStudioModal.classList.remove('hidden');
  }

  close() {
    this.stopWavPreview();
    if (!this.el.midiStudioModal) return;
    this.el.midiStudioModal.classList.add('hidden');
  }

  populateSelects() {
    if (this.el.midiPitchSelect) {
      this.el.midiPitchSelect.innerHTML = '<option value="AUTO">Tự động tối ưu (Khuyên dùng)</option>';
      for (const p of MIDI_NOTE_NAMES) {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = `Giọng ${p} trưởng`;
        this.el.midiPitchSelect.appendChild(opt);
      }
    }

    if (this.el.midiSoloInstSelect) {
      this.el.midiSoloInstSelect.innerHTML = '';
      for (const inst of BUILTIN_INSTRUMENTS) {
        if (inst.keyCount < 15 || !inst.pitched) continue;
        const opt = document.createElement('option');
        opt.value = inst.id;
        opt.textContent = `${inst.displayName} (15 phím)`;
        this.el.midiSoloInstSelect.appendChild(opt);
      }
      this.el.midiSoloInstSelect.value = 'GrandPiano';
    }
  }

  bindEvents() {
    if (!this.el.midiStudioModal) return;

    this.el.midiStudioCloseBtn?.addEventListener('click', () => this.close());
    this.el.midiStudioModal.addEventListener('click', (e) => {
      if (e.target === this.el.midiStudioModal) this.close();
    });

    this.el.midiStudioFileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await this.loadMidiFile(file);
      e.target.value = '';
    });

    this.el.midiAutoWavChk?.addEventListener('change', () => {
      this.state.autoWavEnabled = Boolean(this.el.midiAutoWavChk.checked);
      this.stopWavPreview();
      if (this.state.autoWavEnabled) {
        this.runAutoWavComparison();
      } else {
        this.state.auditedNotes = null;
        this.state.auditStats = null;
        this.syncAudioCard();
        this.recomputePreview();
      }
    });

    this.el.midiPreviewWavBtn?.addEventListener('click', () => {
      this.toggleWavPreview();
    });

    // Local drag & drop inside modal dialog
    const dialog = this.el.midiStudioModal.querySelector('.midi-modal-dialog');
    if (dialog) {
      dialog.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.el.midiDropCard?.classList.add('dragover');
      });
      dialog.addEventListener('dragleave', () => {
        this.el.midiDropCard?.classList.remove('dragover');
      });
      dialog.addEventListener('drop', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.el.midiDropCard?.classList.remove('dragover');
        const files = Array.from(e.dataTransfer?.files || []);
        const midFile = files.find((f) => /\.(mid|midi)$/i.test(f.name));
        if (midFile) await this.loadMidiFile(midFile);
      });
    }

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

    this.el.midiPitchSelect?.addEventListener('change', (e) => {
      this.state.rootPitch = e.target.value;
      this.recomputePreview();
    });

    this.el.midiSoloInstSelect?.addEventListener('change', (e) => {
      this.state.soloInstrument = e.target.value;
      this.recomputePreview();
    });

    this.el.midiPolyphonySelect?.addEventListener('change', (e) => {
      this.state.maxPolyphony = Number(e.target.value) || 3;
      this.recomputePreview();
    });

    this.el.midiMaxLayersSelect?.addEventListener('change', (e) => {
      this.state.maxLayers = Number(e.target.value) || 12;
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
        this.refreshSummaryFromBuffer();
        if (this.state.autoWavEnabled) {
          this.runAutoWavComparison();
        } else {
          this.recomputePreview();
        }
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
      if (!this.state.lastResult) {
        showToast('Hãy chọn tệp .mid trước', { type: 'warn' });
        return;
      }
      const { skysheetJson, report } = this.state.lastResult;
      const suffix = report.mode === 'free' ? '_FreePitch' : (report.mode === 'solo' ? '_Solo15' : '_1Pitch');
      const label = this.state.fileName.replace(/\.(mid|midi)$/i, '') + `${suffix}.json`;
      let referenceWav = this.state.synthesizedWav;
      if (!referenceWav && this.state.summary?._parsed) {
        try {
          referenceWav = synthesizeMidiToMonoPcm(this.state.summary._parsed);
          this.state.synthesizedWav = referenceWav;
        } catch (_) {}
      }
      this.close();
      await this.actions.loadSkysheetData(skysheetJson, label, { referenceWav });
    });

    this.el.midiDownloadHybridBtn?.addEventListener('click', () => {
      if (!this.state.lastResult) return;
      const { skysheetJson } = this.state.lastResult;
      const outName = exportModifiedSkysheet(skysheetJson, null, true, this.state.fileName);
      showToast(`Đã tải Hybrid Skysheet: ${outName}`, { type: 'success' });
    });

    this.el.midiDownloadV5Btn?.addEventListener('click', () => {
      if (!this.state.lastResult) return;
      const { skysheetJson } = this.state.lastResult;
      const outName = exportPureV5Skysheet(skysheetJson, null, true, this.state.fileName);
      showToast(`Đã tải .skysheet (v5): ${outName}`, { type: 'success' });
    });

    this.el.midiDownloadZipBtn?.addEventListener('click', () => {
      if (!this.state.lastResult) return;
      try {
        const { skysheetJson } = this.state.lastResult;
        const { outName, count } = exportSplitLayersZip(skysheetJson, null, true, this.state.fileName);
        showToast(`Đã tải ${count} tầng khớp 0ms: ${outName}`, { type: 'success' });
      } catch (err) {
        showToast(`Lỗi xuất ZIP: ${err.message}`, { type: 'error' });
      }
    });
  }

  syncControlsVisibility() {
    const mode = this.state.mode;
    this.el.midiModeCards?.querySelectorAll('button[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });

    this.el.midiPitchField?.classList.toggle('hidden', mode === 'free');
    this.el.midiSoloInstField?.classList.toggle('hidden', mode !== 'solo');
    this.el.midiPolyphonyField?.classList.toggle('hidden', mode !== 'solo');
    this.el.midiMaxLayersField?.classList.toggle('hidden', mode === 'solo');
    this.el.midiSoftForteWrap?.classList.toggle('hidden', mode === 'solo');
  }

  refreshSummaryFromBuffer() {
    const summary = inspectMidiSummary(this.state.arrayBuffer, this.state.fileName, {
      usePedal: this.state.usePedal
    });
    this.state.summary = summary;
    // Preserve track selections/overrides if IDs match, otherwise enable all
    const validIds = new Set(summary.sourceTracks.map((t) => t.id));
    if (this.state.enabledTrackIds.size === 0) {
      this.state.enabledTrackIds = validIds;
    } else {
      const kept = new Set([...this.state.enabledTrackIds].filter((id) => validIds.has(id)));
      this.state.enabledTrackIds = kept.size > 0 ? kept : validIds;
    }
  }

  async loadMidiFile(file) {
    try {
      this.stopWavPreview();
      const arr = await file.arrayBuffer();
      this.state.fileName = file.name;
      this.state.arrayBuffer = arr;
      this.state.enabledTrackIds = new Set();
      this.state.trackInstrumentOverrides = {};
      this.state.synthesizedWav = null;
      this.state.auditedNotes = null;
      this.state.auditStats = null;

      this.refreshSummaryFromBuffer();
      this.syncSourceCard();
      this.renderTrackList();
      if (this.state.autoWavEnabled) {
        this.runAutoWavComparison();
      } else {
        this.syncAudioCard();
        this.recomputePreview();
      }
      this.open();
    } catch (err) {
      console.error(err);
      showToast(`Lỗi đọc tệp MIDI (${file.name}): ${err.message}`, { type: 'error', duration: 4000 });
    }
  }

  runAutoWavComparison() {
    if (!this.state.summary || !this.state.summary._parsed) {
      this.syncAudioCard();
      return;
    }
    try {
      const { mono, sampleRate, auditedNotes, stats } = autoSynthesizeAndAuditMidi(this.state.summary._parsed);
      this.state.synthesizedWav = { mono, sampleRate };
      this.state.auditedNotes = auditedNotes;
      this.state.auditStats = stats;
      this.syncAudioCard();
      this.recomputePreview();
      showToast(
        `Đã tự chuyển WAV đối chiếu (${stats.audioDurationSec}s · lọc ${stats.ghostNotesRemoved} nốt chìm · cắt ${stats.pedalTailsTrimmed} đuôi pedal)`,
        { type: 'success' }
      );
    } catch (err) {
      console.error(err);
      this.state.auditedNotes = null;
      this.state.auditStats = null;
      this.syncAudioCard();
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

  toggleWavPreview() {
    if (this.state.isPreviewingWav) {
      this.stopWavPreview();
      return;
    }
    if (!this.state.synthesizedWav && this.state.summary?._parsed) {
      this.state.synthesizedWav = synthesizeMidiToMonoPcm(this.state.summary._parsed);
    }
    if (!this.state.synthesizedWav) {
      showToast('Hãy chọn tệp .mid trước', { type: 'warn' });
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.previewCtx) this.previewCtx = new AudioCtx();
    if (this.previewCtx.state === 'suspended') this.previewCtx.resume().catch(() => {});

    const { mono, sampleRate } = this.state.synthesizedWav;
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
    const show = Boolean(this.state.autoWavEnabled && this.state.summary);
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
      if (this.el.midiSourceName) this.el.midiSourceName.textContent = 'Chưa chọn tệp .mid / .midi';
      if (this.el.midiSourceMeta) this.el.midiSourceMeta.textContent = 'Kéo-thả trực tiếp vào đây hoặc bấm Chọn tệp';
      return;
    }
    this.el.midiDropCard?.classList.add('has-file');
    if (this.el.midiSourceName) this.el.midiSourceName.textContent = `${s.songName} (${this.state.fileName})`;
    const pedalTag = s.hasPedalEvents ? ' · Có CC64 Pedal' : '';
    const tempoTag = s.tempoChangeCount > 1 ? ` · ${s.tempoChangeCount} mốc tempo` : '';
    if (this.el.midiSourceMeta) {
      this.el.midiSourceMeta.textContent =
        `${formatTime(s.durationMs)} · ${s.dominantBpm} BPM · ${s.sourceTracks.length} track · ${s.totalNotes.toLocaleString()} nốt gốc${pedalTag}${tempoTag}`;
    }
  }

  syncAudioCard() {
    const on = Boolean(this.state.autoWavEnabled);
    if (this.el.midiAutoWavChk) this.el.midiAutoWavChk.checked = on;
    this.el.midiAudioCard?.classList.toggle('has-file', Boolean(on && this.state.auditStats));
    if (this.el.midiAudioMeta) {
      if (on && this.state.auditStats) {
        const st = this.state.auditStats;
        this.el.midiAudioMeta.textContent =
          `Đã tự chuyển WAV gốc (${st.audioDurationSec}s) · Lọc ${st.ghostNotesRemoved} nốt chìm · Cắt ${st.pedalTailsTrimmed} đuôi pedal`;
      } else if (on) {
        this.el.midiAudioMeta.textContent = 'Đang bật — chọn tệp .mid để tự tổng hợp WAV gốc & đối chiếu';
      } else {
        this.el.midiAudioMeta.textContent = 'Bật để tự tạo WAV 12 bán cung từ tệp MIDI, lọc đuôi vang thừa và nghe đối chiếu trực tiếp';
      }
    }
    this.syncPreviewBtn();
  }

  renderTrackList() {
    const container = this.el.midiTrackList;
    if (!container) return;
    const summary = this.state.summary;
    if (!summary) {
      container.innerHTML = '<div class="playlist-empty">Chọn một tệp .mid để xem và phối nhạc cụ cho từng track.</div>';
      return;
    }

    container.innerHTML = '';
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
      roleEl.textContent = ROLE_LABELS[tr.dominantRole] || 'Hợp âm';

      const statsEl = document.createElement('span');
      statsEl.className = 'midi-track-stats';
      statsEl.textContent = `${tr.noteCount} nốt · ${midiToNoteLabel(tr.minMidi)}–${midiToNoteLabel(tr.maxMidi)}`;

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

  renderEmptyPreview() {
    const bar = this.el.midiAuditBadges;
    if (bar) {
      bar.classList.add('empty');
      bar.innerHTML = '<span class="pill">Chọn tệp .mid để xem trước kết quả chuyển đổi</span>';
    }
    this.setActionButtonsEnabled(false);
  }

  setActionButtonsEnabled(enabled) {
    const btns = [
      this.el.midiLoadVisualizerBtn,
      this.el.midiDownloadHybridBtn,
      this.el.midiDownloadV5Btn,
      this.el.midiDownloadZipBtn
    ];
    for (const b of btns) {
      if (b) b.disabled = !enabled;
    }
  }

  recomputePreview() {
    if (!this.state.arrayBuffer || !this.state.summary) {
      this.state.lastResult = null;
      this.renderEmptyPreview();
      return;
    }

    try {
      const result = convertMidiBufferWithReport(this.state.arrayBuffer, this.state.fileName, {
        mode: this.state.mode,
        rootPitch: this.state.rootPitch,
        soloInstrument: this.state.soloInstrument,
        maxPolyphony: this.state.maxPolyphony,
        maxLayers: this.state.maxLayers,
        softForteSplit: this.state.softForteSplit,
        usePedal: this.state.usePedal,
        autoBalanceVolume: this.state.autoBalanceVolume,
        enabledTrackIds: this.state.enabledTrackIds,
        trackInstrumentOverrides: this.state.trackInstrumentOverrides,
        auditedNotesOverride: this.state.auditedNotes,
        auditStats: this.state.auditStats,
        _preParsed: this.state.summary._parsed
      });
      this.state.lastResult = result;
      this.renderAuditReport(result.report);
      this.setActionButtonsEnabled(true);
    } catch (err) {
      this.state.lastResult = null;
      this.setActionButtonsEnabled(false);
      if (this.el.midiAuditBadges) {
        this.el.midiAuditBadges.classList.add('empty');
        this.el.midiAuditBadges.innerHTML = `<span class="pill warn">${err.message}</span>`;
      }
    }
  }

  renderAuditReport(r) {
    const bar = this.el.midiAuditBadges;
    if (!bar) return;
    bar.classList.remove('empty');

    const pills = [];
    pills.push(
      `<span class="pill ok">${r.layerCount} nhạc cụ · ${r.noteCount.toLocaleString()} nốt${r.heldNoteCount > 0 ? ` (${r.heldNoteCount} ngân)` : ''}</span>`
    );
    if (r.mode === 'free') {
      pills.push('<span class="pill ok">Giữ đủ nốt bản gốc</span>');
    } else {
      pills.push(`<span class="pill">Tông ${r.rootPitch} (${r.inScalePct}% khớp)</span>`);
    }
    pills.push(`<span class="pill">${r.bpm} BPM</span>`);
    if (r.ghostNotesRemoved > 0 || r.pedalTailsTrimmed > 0) {
      pills.push(`<span class="pill ok">Đã lọc −${r.ghostNotesRemoved} nốt thừa</span>`);
    }
    bar.innerHTML = pills.join('');
  }
}
