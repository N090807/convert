/**
 * Free Play Live -> Hybrid Skysheet Recorder:
 * Captures every live input source routed through SkyAudioEngine
 * (canvas pointer tap, glissando drag, keyboard layout, and Web MIDI USB),
 * trims leading dead silence (starts clock on first note), provides an optional
 * Web Audio metronome click, and quantizes directly to a strict Hybrid v3+v5 Skysheet.
 */

import { PITCH_OFFSETS } from '../config/skyConstants.js';
import { COMPOSER_PITCH_NAMES } from '../composer/composerModel.js';
import { store } from '../state/store.js';
import { setButtonIconText } from '../ui/icons.js';
import { taskProgress } from '../ui/taskProgress.js';
import { showToast } from '../ui/toast.js';
import { workerClient } from '../workers/workerClient.js';

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class SheetRecorder {
  constructor(el, engine, actions) {
    this.el = el;
    this.engine = engine;
    this.actions = actions;

    this.status = 'idle'; // 'idle' | 'armed' | 'recording'
    this.firstNotePerf = 0;
    this.openNotes = new Map(); // token -> { layerIdx, keyIdx, startMs }
    this.events = [];
    this.bpm = 120;
    this.metronomeOn = false;
    this.metroTimer = null;
    this.uiTimer = null;
    this.metroBeat = 0;

    this.bindEvents();
    this.syncUi();
  }

  bindEvents() {
    this.el.freePlaySheetRecBtn?.addEventListener('click', () => {
      if (this.status === 'idle') {
        this.start();
      } else {
        this.stopAndSave();
      }
    });

    this.el.freePlayMetroBtn?.addEventListener('click', () => {
      this.toggleMetronome();
    });

    this.el.freePlayBpmInput?.addEventListener('change', () => {
      const val = Number(this.el.freePlayBpmInput.value);
      const clamped = Number.isFinite(val) ? Math.max(40, Math.min(320, Math.round(val))) : 120;
      this.bpm = clamped;
      this.el.freePlayBpmInput.value = String(clamped);
      if (this.metronomeOn) {
        this.restartMetronomeTimer();
      }
    });

    store.on('song:loaded', (song) => {
      if (!song || !song.isFreePlay) {
        this.cancel({ silent: true });
      }
      this.syncUi();
    });
  }

  isActive() {
    return this.status === 'armed' || this.status === 'recording';
  }

  toggleMetronome(force = null) {
    const next = force === null ? !this.metronomeOn : Boolean(force);
    this.metronomeOn = next;
    if (next) {
      this.engine.initContext();
      this.metroBeat = 0;
      this.playMetroClick(true);
      this.restartMetronomeTimer();
    } else {
      this.stopMetronomeTimer();
    }
    this.syncUi();
  }

  restartMetronomeTimer() {
    this.stopMetronomeTimer();
    const intervalMs = Math.max(180, Math.round(60000 / Math.max(40, this.bpm)));
    this.metroTimer = setInterval(() => {
      if (!this.metronomeOn) return;
      const song = store.getState().song;
      if (!song || !song.isFreePlay) {
        this.toggleMetronome(false);
        return;
      }
      this.metroBeat = (this.metroBeat + 1) % 4;
      this.playMetroClick(this.metroBeat === 0);
    }, intervalMs);
  }

  stopMetronomeTimer() {
    if (this.metroTimer) {
      clearInterval(this.metroTimer);
      this.metroTimer = null;
    }
  }

  playMetroClick(accent) {
    const ctx = this.engine.ctx;
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const now = ctx.currentTime + 0.005;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(accent ? 880 : 660, now);
      gain.gain.setValueAtTime(accent ? 0.14 : 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      osc.connect(gain);
      gain.connect(this.engine.masterGain || ctx.destination);
      osc.start(now);
      osc.stop(now + 0.045);
    } catch (_) {}
  }

  start() {
    const s = store.getState();
    if (!s.song || !s.song.isFreePlay) {
      showToast('Hãy mở chế độ Đánh tự do để ghi thành sheet', { type: 'warn' });
      return;
    }
    if (this.el.freePlayBpmInput) {
      const val = Number(this.el.freePlayBpmInput.value);
      if (Number.isFinite(val)) {
        this.bpm = Math.max(40, Math.min(320, Math.round(val)));
        this.el.freePlayBpmInput.value = String(this.bpm);
      }
    }
    this.engine.initContext();
    this.status = 'armed';
    this.firstNotePerf = 0;
    this.openNotes.clear();
    this.events = [];
    this.startUiTimer();
    this.syncUi();
    showToast('Sẵn sàng ghi sheet — đánh nốt đầu tiên để bắt đầu tính nhịp', { duration: 2800 });
  }

  handleNoteStart(layerIdx, keyIdx, token, perfNow) {
    if (!this.isActive()) return;
    const s = store.getState();
    if (!s.song || !s.song.isFreePlay) return;

    const now = Number.isFinite(perfNow) ? perfNow : performance.now();
    if (this.status === 'armed') {
      this.status = 'recording';
      this.firstNotePerf = now;
      this.syncUi();
    }
    const startMs = Math.max(0, now - this.firstNotePerf);
    this.openNotes.set(token, { layerIdx: 0, keyIdx, startMs });
  }

  handleNoteEnd(layerIdx, keyIdx, token, perfNow) {
    if (!this.isActive()) return;
    const entry = this.openNotes.get(token);
    if (!entry) return;
    this.openNotes.delete(token);
    const now = Number.isFinite(perfNow) ? perfNow : performance.now();
    const endMs = this.firstNotePerf > 0
      ? Math.max(entry.startMs + 40, now - this.firstNotePerf)
      : entry.startMs + 90;
    this.events.push({
      layerIdx: entry.layerIdx,
      keyIdx: entry.keyIdx,
      startMs: entry.startMs,
      endMs
    });
  }

  async stopAndSave() {
    if (!this.isActive()) return;
    const now = performance.now();
    for (const entry of this.openNotes.values()) {
      const endMs = this.firstNotePerf > 0
        ? Math.max(entry.startMs + 40, now - this.firstNotePerf)
        : entry.startMs + 90;
      this.events.push({
        layerIdx: entry.layerIdx,
        keyIdx: entry.keyIdx,
        startMs: entry.startMs,
        endMs
      });
    }
    this.openNotes.clear();

    const captured = [...this.events];
    this.status = 'idle';
    this.firstNotePerf = 0;
    this.events = [];
    this.stopUiTimer();
    this.toggleMetronome(false);
    this.syncUi();

    if (captured.length === 0) {
      showToast('Đã hủy ghi sheet (chưa có nốt nào)', { type: 'info' });
      return;
    }

    const s = store.getState();
    const song = s.song;
    const activeLayer = song?.layers?.[0];
    const instName = activeLayer?.name || 'GrandPiano';
    const baseSemi = PITCH_OFFSETS[activeLayer?.pitch || song?.pitch || 'C'] ?? 0;
    const transpose = Number(s.transposeSemitones) || 0;
    const effSemi = (((baseSemi + transpose) % 12) + 12) % 12;
    const effPitch = COMPOSER_PITCH_NAMES[effSemi] || 'C';

    const nowDate = new Date();
    const hh = String(nowDate.getHours()).padStart(2, '0');
    const mm = String(nowDate.getMinutes()).padStart(2, '0');
    const title = `Bản thu ${hh}${mm}`;

    const { hybridJson, stats } = await taskProgress.run(
      'Đang căn nhịp bản thu',
      (update) => workerClient.quantizeLiveRecording(
        {
          events: captured,
          layers: [{
            name: instName,
            alias: instName,
            pitch: '',
            volume: Math.max(0, Math.min(200, Math.round(activeLayer?.volume ?? 95))),
            icon: 'border'
          }],
          bpm: this.bpm,
          rootPitch: effPitch,
          reverb: Boolean(s.reverbEnabled && s.reverbPreset !== 'off'),
          name: title
        },
        (pct, stage) => update(pct, stage)
      ),
      { detail: `${captured.length} nốt` }
    );

    if (transpose !== 0) {
      this.actions.setTranspose?.(0);
    }

    const fileName = `${title} - ${instName}.json`;
    if (!await this.actions.loadSkysheetData(hybridJson, fileName, { silentToast: true })) return;
    const heldSuffix = stats.heldCount > 0 ? ` · ${stats.heldCount} nốt ngân` : '';
    showToast(
      `Đã ghi thành sheet (${stats.noteCount} nốt${heldSuffix}) · Bấm Phát để nghe hoặc Chỉnh sửa`,
      { duration: 4200, type: 'success' }
    );
  }

  cancel({ silent = false } = {}) {
    const wasActive = this.isActive();
    this.status = 'idle';
    this.firstNotePerf = 0;
    this.openNotes.clear();
    this.events = [];
    this.stopUiTimer();
    if (this.metronomeOn) {
      this.metronomeOn = false;
      this.stopMetronomeTimer();
    }
    this.syncUi();
    if (wasActive && !silent) {
      showToast('Đã hủy ghi sheet', { type: 'info' });
    }
  }

  startUiTimer() {
    this.stopUiTimer();
    this.uiTimer = setInterval(() => this.syncUi(), 250);
  }

  stopUiTimer() {
    if (this.uiTimer) {
      clearInterval(this.uiTimer);
      this.uiTimer = null;
    }
  }

  syncUi() {
    const btn = this.el.freePlaySheetRecBtn;
    if (btn) {
      btn.classList.toggle('sheet-rec-armed', this.status === 'armed');
      btn.classList.toggle('sheet-rec-active', this.status === 'recording');
      if (this.status === 'armed') {
        setButtonIconText(btn, 'record', 'Chờ nốt đầu...', null, 14);
      } else if (this.status === 'recording') {
        const elapsed = formatElapsed(performance.now() - this.firstNotePerf);
        const count = this.events.length + this.openNotes.size;
        setButtonIconText(btn, 'stop', `Dừng (${count} · ${elapsed})`, null, 13);
      } else {
        setButtonIconText(btn, 'music', 'Ghi sheet', null, 14);
      }
    }

    const metroBtn = this.el.freePlayMetroBtn;
    if (metroBtn) {
      metroBtn.classList.toggle('active', this.metronomeOn);
      metroBtn.setAttribute('aria-pressed', String(this.metronomeOn));
    }

    if (this.el.freePlayBpmInput && document.activeElement !== this.el.freePlayBpmInput) {
      this.el.freePlayBpmInput.value = String(this.bpm);
    }
  }
}
