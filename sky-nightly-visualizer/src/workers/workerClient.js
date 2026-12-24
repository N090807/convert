/**
 * Non-blocking Worker Client with seamless async chunked fallback
 * when Web Workers are unavailable (Node unit tests, restricted file:// origin, etc.).
 */

import { yieldToMain } from '../utils/asyncYield.js';
import {
  buildSplitLayersEntries,
  buildZipUint8Array,
  cleanFileBaseTitle,
  sanitizeExportBaseName,
  stripTrailingInstrumentSuffix
} from '../parser/skysheetExporter.js';
// Lazy-loaded fallback module cache (0 KB parsed on main thread when Web Worker is active!)
let _midiParserMod = null;
let _midiExporterMod = null;

async function getMidiParserMod() {
  if (!_midiParserMod) _midiParserMod = await import('../parser/midiParser.js');
  return _midiParserMod;
}
async function getMidiExporterMod() {
  if (!_midiExporterMod) _midiExporterMod = await import('../audio/midiExporter.js');
  return _midiExporterMod;
}

let workerInstance = null;
let workerFailed = false;
let nextReqId = 1;
const pending = new Map();

// Fallback session cache when running without Web Worker
const fallbackSession = {
  buffer: null,
  fileName: '',
  usePedal: true,
  summary: null,
  auditedNotes: null,
  auditStats: null,
  synthesizedWav: null,
  externalWav: null
};

function canSpawnWorker() {
  if (workerFailed) return false;
  if (typeof Worker === 'undefined' || typeof window === 'undefined') return false;
  if (typeof location !== 'undefined' && location.protocol === 'file:') return false;
  return true;
}

function getWorker() {
  if (workerInstance) return workerInstance;
  if (!canSpawnWorker()) return null;

  try {
    const w = new Worker(new URL('./processingWorker.js', import.meta.url), { type: 'module' });
    w.onmessage = (event) => {
      const msg = event.data || {};
      const entry = pending.get(msg.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(msg.pct, msg.stage || '');
      } else if (msg.type === 'result') {
        pending.delete(msg.id);
        entry.resolve(msg.data);
      } else if (msg.type === 'error') {
        pending.delete(msg.id);
        entry.reject(new Error(msg.message || 'Lỗi xử lý nền'));
      }
    };
    w.onerror = () => {
      workerFailed = true;
      workerInstance = null;
      const retries = [...pending.values()];
      pending.clear();
      try { w.terminate(); } catch (_) {}
      for (const entry of retries) {
        if (entry.fallbackFn) {
          entry.fallbackFn().then(entry.resolve, entry.reject);
        } else {
          entry.reject(new Error('Không thể khởi chạy luồng xử lý nền.'));
        }
      }
    };
    workerInstance = w;
    return w;
  } catch (_) {
    workerFailed = true;
    return null;
  }
}

async function runFallbackOperation(op, payload, onProgress) {
  const report = (pct, stage = '') => {
    if (typeof onProgress === 'function') {
      onProgress(Math.max(0, Math.min(100, Math.round(Number(pct) || 0))), stage);
    }
  };

  await yieldToMain();

  if (op === 'wav:encode16') {
    const { encodeWavChannels16Bit } = await import('../audio/wavExporter.js');
    const wavBuffer = encodeWavChannels16Bit(payload.channels, payload.sampleRate, (p) => {
      report(p, 'Đang đóng gói WAV 16-bit');
    });
    return { wavBuffer };
  }

  if (op === 'wav:encode32f') {
    const { encodeWavChannels32BitFloat } = await import('../audio/wavExporter.js');
    const wavBuffer = encodeWavChannels32BitFloat(payload.channels, payload.sampleRate, (p) => {
      report(p, 'Đang đóng gói WAV 32-bit Float');
    });
    return { wavBuffer };
  }

  if (op === 'audio:encodeMp3') {
    const kbps = payload.kbps || 192;
    const { encodeMp3Channels } = await import('../audio/audioFormatEncoders.js');
    const audioBuffer = await encodeMp3Channels(payload.channels, payload.sampleRate, {
      kbps,
      onProgress: (p) => report(p, `Đang nén MP3 ${kbps} kbps`)
    });
    return { audioBuffer };
  }

  if (op === 'audio:encodeFlac') {
    const { encodeFlacChannels16Bit } = await import('../audio/audioFormatEncoders.js');
    const audioBuffer = encodeFlacChannels16Bit(payload.channels, payload.sampleRate, (p) => {
      report(p, 'Đang nén FLAC Lossless');
    });
    return { audioBuffer };
  }

  if (op === 'export:midi') {
    const { encodeSongToMidiBytes } = await getMidiExporterMod();
    const midiBytes = encodeSongToMidiBytes(payload.songSnapshot, {
      ...(payload.options || {}),
      onProgress: (p, stage) => report(p, stage)
    });
    return { midiBuffer: midiBytes.buffer };
  }

  if (op === 'export:splitZip') {
    report(18, 'Đang tách từng tầng khớp 0ms');
    await yieldToMain();
    const entries = buildSplitLayersEntries(
      payload.rawJson,
      payload.songSnapshot,
      payload.reverbEnabled,
      payload.sourceFileName
    );
    if (entries.length === 0) {
      throw new Error('Bài nhạc hiện tại chưa có dữ liệu tracks[] v5 để tách tầng.');
    }
    report(64, `Đang đóng gói ${entries.length} tầng (.zip)`);
    await yieldToMain();
    const zipBytes = buildZipUint8Array(entries);
    const cleanTitle = stripTrailingInstrumentSuffix(
      payload.songSnapshot?.name || cleanFileBaseTitle(payload.sourceFileName) || 'skysheet'
    );
    const outName = `${sanitizeExportBaseName(cleanTitle, payload.sourceFileName)}_layers_0ms.zip`;
    report(100, 'Hoàn tất tạo tệp ZIP');
    return { zipBuffer: zipBytes.buffer, count: entries.length, outName };
  }

  if (op === 'json:parse') {
    report(35, 'Đang phân tích JSON Skysheet');
    const rawJson = JSON.parse(payload.text);
    report(100, 'Hoàn tất đọc tệp');
    return { rawJson };
  }

  if (op === 'composer:import') {
    report(30, 'Đang dựng dữ liệu Sheet Studio');
    const { importSkysheetToComposerDoc } = await import('../composer/composerModel.js');
    const doc = importSkysheetToComposerDoc(payload.rawJson, payload.songSnapshot);
    report(100, 'Sẵn sàng chỉnh sửa');
    return { doc };
  }

  if (op === 'composer:compile') {
    report(35, 'Đang biên dịch Hybrid Skysheet v5');
    const { compileComposerDocToHybrid } = await import('../composer/composerModel.js');
    const hybridJson = compileComposerDocToHybrid(payload.doc, payload.startOffsetMs ?? 100);
    report(100, 'Hoàn tất biên dịch');
    return { hybridJson };
  }

  if (op === 'composer:quantizeLive') {
    report(30, 'Đang lượng tử hóa nhịp 1/2/4/8');
    const { quantizeLiveRecordingToHybrid } = await import('../composer/composerModel.js');
    const result = quantizeLiveRecordingToHybrid(payload);
    report(100, 'Hoàn tất tạo sheet');
    return result;
  }

  if (op === 'midi:synthesizeWav') {
    const [{ parseMidiBinary }, { synthesizeMidiToMonoPcm }] = await Promise.all([
      getMidiParserMod(),
      import('../audio/midiWavAudit.js')
    ]);
    const { buffer, fileName, usePedal = true } = payload;
    report(12, 'Đang đọc tệp MIDI');
    const parsedMidi = parseMidiBinary(buffer, fileName || 'MIDI Song.mid', { usePedal });
    await yieldToMain();
    const synth = synthesizeMidiToMonoPcm(parsedMidi, {
      onProgress: (p, st) => report(16 + Math.round(p * 0.84), st || 'Đang tổng hợp WAV đối chiếu')
    });
    return { mono: synth.mono, sampleRate: synth.sampleRate };
  }

  if (op === 'midi:directConvert') {
    const [{ parseMidiBinary, convertMidiDualStyles }, { synthesizeMidiToMonoPcm }] = await Promise.all([
      getMidiParserMod(),
      import('../audio/midiWavAudit.js')
    ]);
    const { buffer, fileName, options = {}, wantReferenceWav = true } = payload;
    report(12, 'Đang đọc tệp MIDI');
    const parsedMidi = parseMidiBinary(buffer, fileName, { usePedal: options.usePedal !== false });
    await yieldToMain();
    report(wantReferenceWav ? 32 : 52, 'Đang chuyển đổi 2 phong cách Skysheet');
    const activeStyle = options.style === 'classic' ? 'classic' : 'enhanced';
    const dual = convertMidiDualStyles(buffer, fileName, {
      ...options,
      _preParsed: parsedMidi
    });
    const chosen = dual[activeStyle];
    let referenceWav = null;
    if (wantReferenceWav) {
      await yieldToMain();
      const synth = synthesizeMidiToMonoPcm(parsedMidi, {
        onProgress: (p) => report(52 + Math.round(p * 0.46), 'Đang tổng hợp WAV đối chiếu')
      });
      referenceWav = { mono: synth.mono, sampleRate: synth.sampleRate };
    }
    report(100, 'Hoàn tất chuyển đổi MIDI');
    return {
      jsonObj: chosen.skysheetJson,
      report: chosen.report,
      midiVariants: {
        enhanced: dual.enhanced.skysheetJson,
        classic: dual.classic.skysheetJson
      },
      reports: {
        enhanced: dual.enhanced.report,
        classic: dual.classic.report
      },
      activeMidiStyle: activeStyle,
      referenceWav
    };
  }

  if (op.startsWith('midi:studio')) {
    const [
      { inspectMidiSummary, convertMidiDualStyles },
      { autoSynthesizeAndAuditMidi, synthesizeMidiToMonoPcm, auditNotesWithMonoPcm }
    ] = await Promise.all([
      getMidiParserMod(),
      import('../audio/midiWavAudit.js')
    ]);

    const stripSummary = (s) => {
      if (!s) return null;
      const { _parsed, ...light } = s;
      return light;
    };

    const runConvert = (options, preserveEmpty) => {
      const s = fallbackSession.summary;
      const validIds = new Set(s.sourceTracks.map((t) => t.id));
      const rawIds = options.enabledTrackIds;
      const arr = rawIds instanceof Set ? [...rawIds] : (Array.isArray(rawIds) ? rawIds : []);
      const enabledTrackIds = preserveEmpty
        ? new Set(arr.filter((id) => validIds.has(id)))
        : (arr.length > 0 ? new Set(arr.filter((id) => validIds.has(id))) : validIds);
      const activeStyle = options.style === 'classic' ? 'classic' : 'enhanced';
      const variants = convertMidiDualStyles(fallbackSession.buffer, fallbackSession.fileName, {
        mode: options.mode || '1pitch',
        rootPitch: options.rootPitch || 'AUTO',
        soloInstrument: options.soloInstrument || 'GrandPiano',
        maxPolyphony: (options.maxPolyphony === 0 || options.maxPolyphony === '0' || options.maxPolyphony === 'unlimited')
          ? 0
          : (Number(options.maxPolyphony) || 3),
        maxLayers: (options.maxLayers === 0 || options.maxLayers === '0' || options.maxLayers === 'unlimited')
          ? 0
          : (Number(options.maxLayers) || 12),
        softForteSplit: Boolean(options.softForteSplit),
        normalizeModulation: options.normalizeModulation !== false,
        usePedal: fallbackSession.usePedal,
        autoBalanceVolume: options.autoBalanceVolume !== false,
        quantTolMs: Number.isFinite(options.quantTolMs) ? options.quantTolMs : undefined,
        enabledTrackIds,
        trackInstrumentOverrides: options.trackInstrumentOverrides || {},
        auditedNotesOverride: fallbackSession.auditedNotes,
        auditStats: fallbackSession.auditStats,
        _preParsed: s._parsed
      });
      return {
        skysheetJson: variants[activeStyle].skysheetJson,
        report: variants[activeStyle].report,
        variants
      };
    };

    if (op === 'midi:studioLoad') {
      const { buffer, fileName, options = {}, autoWavEnabled = false } = payload;
      report(12, 'Đang đọc dữ liệu nhị phân MIDI');
      fallbackSession.buffer = buffer;
      fallbackSession.fileName = fileName || 'MIDI Song.mid';
      fallbackSession.usePedal = options.usePedal !== false;
      fallbackSession.auditedNotes = null;
      fallbackSession.auditStats = null;
      fallbackSession.synthesizedWav = null;
      fallbackSession.externalWav = null;

      const summary = inspectMidiSummary(buffer, fallbackSession.fileName, {
        usePedal: fallbackSession.usePedal
      });
      fallbackSession.summary = summary;
      report(autoWavEnabled ? 28 : 58, 'Đã phân tích track và nhịp MIDI');
      await yieldToMain();

      let wavMonoCopy = null;
      let wavSampleRate = 0;
      if (autoWavEnabled && summary._parsed) {
        const audited = autoSynthesizeAndAuditMidi(summary._parsed, {
          onProgress: (p, st) => report(28 + Math.round(p * 0.48), st)
        });
        fallbackSession.synthesizedWav = { mono: audited.mono, sampleRate: audited.sampleRate };
        fallbackSession.auditedNotes = audited.auditedNotes;
        fallbackSession.auditStats = audited.stats;
        wavMonoCopy = audited.mono.slice(0);
        wavSampleRate = audited.sampleRate;
        await yieldToMain();
      }
      report(82, 'Đang tối ưu lưới phím Sky');
      const res = runConvert({ ...options, enabledTrackIds: summary.sourceTracks.map((t) => t.id) }, false);
      report(100, 'Hoàn tất phân tích MIDI');
      return {
        summary: stripSummary(summary),
        auditStats: fallbackSession.auditStats,
        skysheetJson: res.skysheetJson,
        report: res.report,
        variants: res.variants,
        wavMonoCopy,
        wavSampleRate
      };
    }

    if (op === 'midi:studioRecompute') {
      const { options = {}, pedalChanged = false, autoWavEnabled = false } = payload;
      let summaryOut = null;
      let wavMonoCopy = null;
      let wavSampleRate = 0;
      if (pedalChanged) {
        report(14, 'Đang cập nhật dữ liệu pedal CC64');
        fallbackSession.usePedal = options.usePedal !== false;
        fallbackSession.synthesizedWav = null;
        fallbackSession.auditedNotes = null;
        fallbackSession.auditStats = null;
        const summary = inspectMidiSummary(fallbackSession.buffer, fallbackSession.fileName, {
          usePedal: fallbackSession.usePedal
        });
        fallbackSession.summary = summary;
        summaryOut = stripSummary(summary);
        await yieldToMain();
        if (fallbackSession.externalWav && summary._parsed) {
          const audited = auditNotesWithMonoPcm(
            summary._parsed.notes,
            fallbackSession.externalWav.mono,
            fallbackSession.externalWav.sampleRate,
            {
              isExternalAudio: true,
              recoverMissedMelody: true,
              onProgress: (p, st) => report(25 + Math.round(p * 0.50), st)
            }
          );
          fallbackSession.auditedNotes = audited.auditedNotes;
          fallbackSession.auditStats = {
            ...audited.stats,
            audioFileName: fallbackSession.externalWav.fileName
          };
          await yieldToMain();
        } else if (autoWavEnabled && summary._parsed) {
          const audited = autoSynthesizeAndAuditMidi(summary._parsed, {
            onProgress: (p, st) => report(25 + Math.round(p * 0.50), st)
          });
          fallbackSession.synthesizedWav = { mono: audited.mono, sampleRate: audited.sampleRate };
          fallbackSession.auditedNotes = audited.auditedNotes;
          fallbackSession.auditStats = audited.stats;
          wavMonoCopy = audited.mono.slice(0);
          wavSampleRate = audited.sampleRate;
          await yieldToMain();
        }
      }
      report(60, 'Đang tối ưu lưới phím Sky');
      const res = runConvert(options, true);
      report(100, 'Hoàn tất');
      return {
        summary: summaryOut,
        auditStats: fallbackSession.auditStats,
        skysheetJson: res.skysheetJson,
        report: res.report,
        variants: res.variants,
        wavMonoCopy,
        wavSampleRate
      };
    }

    if (op === 'midi:studioExternalWav') {
      const { mono, sampleRate, audioFileName = 'Audio.wav', options = {} } = payload;
      if (!fallbackSession.summary?._parsed) {
        throw new Error('Chưa nạp tệp MIDI trước khi gắn âm thanh đối chiếu.');
      }
      fallbackSession.externalWav = { mono, sampleRate, fileName: audioFileName };
      const audited = auditNotesWithMonoPcm(fallbackSession.summary._parsed.notes, mono, sampleRate, {
        isExternalAudio: true,
        recoverMissedMelody: true,
        onProgress: (p, st) => report(6 + Math.round(p * 0.74), st)
      });
      fallbackSession.auditedNotes = audited.auditedNotes;
      fallbackSession.auditStats = { ...audited.stats, audioFileName };
      await yieldToMain();
      report(84, 'Đang cập nhật lưới phím Sky');
      const res = runConvert(options, true);
      report(100, 'Hoàn tất đối chiếu audio gốc');
      return {
        auditStats: fallbackSession.auditStats,
        skysheetJson: res.skysheetJson,
        report: res.report,
        variants: res.variants
      };
    }

    if (op === 'midi:studioWavAudit') {
      const { enabled = false, clearExternal = false, options = {} } = payload;
      if (!fallbackSession.summary?._parsed) {
        return { auditStats: null, skysheetJson: null, report: null, wavMonoCopy: null, wavSampleRate: 0 };
      }
      if (clearExternal) {
        fallbackSession.externalWav = null;
        fallbackSession.auditedNotes = null;
        fallbackSession.auditStats = null;
      }
      let wavMonoCopy = null;
      let wavSampleRate = 0;
      if (fallbackSession.externalWav) {
        if (enabled) {
          if (!fallbackSession.auditedNotes) {
            const audited = auditNotesWithMonoPcm(
              fallbackSession.summary._parsed.notes,
              fallbackSession.externalWav.mono,
              fallbackSession.externalWav.sampleRate,
              {
                isExternalAudio: true,
                recoverMissedMelody: true,
                onProgress: (p, st) => report(4 + Math.round(p * 0.76), st)
              }
            );
            fallbackSession.auditedNotes = audited.auditedNotes;
            fallbackSession.auditStats = { ...audited.stats, audioFileName: fallbackSession.externalWav.fileName };
            await yieldToMain();
          }
        } else {
          fallbackSession.auditedNotes = null;
          fallbackSession.auditStats = null;
        }
      } else if (enabled) {
        const audited = autoSynthesizeAndAuditMidi(fallbackSession.summary._parsed, {
          onProgress: (p, st) => report(4 + Math.round(p * 0.76), st)
        });
        fallbackSession.synthesizedWav = { mono: audited.mono, sampleRate: audited.sampleRate };
        fallbackSession.auditedNotes = audited.auditedNotes;
        fallbackSession.auditStats = audited.stats;
        wavMonoCopy = audited.mono.slice(0);
        wavSampleRate = audited.sampleRate;
        await yieldToMain();
      } else {
        fallbackSession.auditedNotes = null;
        fallbackSession.auditStats = null;
      }
      report(84, 'Đang cập nhật lưới phím Sky');
      const res = runConvert(options, true);
      report(100, 'Hoàn tất');
      return {
        auditStats: fallbackSession.auditStats,
        skysheetJson: res.skysheetJson,
        report: res.report,
        variants: res.variants,
        wavMonoCopy,
        wavSampleRate
      };
    }

    if (op === 'midi:studioEnsureWav') {
      if (!fallbackSession.summary?._parsed) return { mono: null, sampleRate: 0 };
      if (fallbackSession.externalWav) {
        report(100, 'Audio gốc đã sẵn sàng');
        return {
          mono: fallbackSession.externalWav.mono.slice(0),
          sampleRate: fallbackSession.externalWav.sampleRate
        };
      }
      if (!fallbackSession.synthesizedWav) {
        const synth = synthesizeMidiToMonoPcm(fallbackSession.summary._parsed, {
          onProgress: (p, st) => report(p, st)
        });
        fallbackSession.synthesizedWav = { mono: synth.mono, sampleRate: synth.sampleRate };
      } else {
        report(100, 'WAV đối chiếu đã sẵn sàng');
      }
      return {
        mono: fallbackSession.synthesizedWav.mono.slice(0),
        sampleRate: fallbackSession.synthesizedWav.sampleRate
      };
    }
  }

  throw new Error(`Tác vụ không hỗ trợ: ${op}`);
}

export function runWorkerTask(op, payload, { transfer = [], onProgress = null } = {}) {
  const w = getWorker();
  if (!w) {
    return runFallbackOperation(op, payload, onProgress);
  }
  const id = nextReqId++;
  return new Promise((resolve, reject) => {
    const fallbackFn = transfer.length === 0
      ? () => runFallbackOperation(op, payload, onProgress)
      : null;
    pending.set(id, { resolve, reject, onProgress, fallbackFn });
    try {
      w.postMessage({ id, op, payload }, transfer);
    } catch (_) {
      pending.delete(id);
      runFallbackOperation(op, payload, onProgress).then(resolve, reject);
    }
  });
}

function makeSongLayersSnapshot(song) {
  if (!song) return null;
  return {
    name: song.name,
    pitch: song.pitch,
    bpm: song.bpm,
    reverb: song.reverb,
    layers: (song.layers || []).map((l) => ({
      name: l.name,
      alias: l.alias,
      pitch: l.pitch,
      semitone: l.semitone,
      defaultSemitone: l.defaultSemitone,
      volume: l.volume,
      pan: l.pan,
      muted: l.muted,
      solo: l.solo,
      visible: l.visible,
      pitched: l.pitched
    }))
  };
}

export const workerClient = {
  midiStudioLoad(arrayBuffer, fileName, options, autoWavEnabled, onProgress = null) {
    const bufCopy = arrayBuffer.slice(0);
    return runWorkerTask(
      'midi:studioLoad',
      { buffer: bufCopy, fileName, options, autoWavEnabled },
      { transfer: [bufCopy], onProgress }
    );
  },

  midiStudioRecompute(options, { pedalChanged = false, autoWavEnabled = false, onProgress = null } = {}) {
    return runWorkerTask(
      'midi:studioRecompute',
      {
        options: {
          ...options,
          enabledTrackIds: options.enabledTrackIds instanceof Set
            ? [...options.enabledTrackIds]
            : (options.enabledTrackIds || [])
        },
        pedalChanged,
        autoWavEnabled
      },
      { onProgress }
    );
  },

  midiStudioWavAudit(enabled, options, onProgress = null) {
    return runWorkerTask(
      'midi:studioWavAudit',
      {
        enabled: Boolean(enabled),
        options: {
          ...options,
          enabledTrackIds: options.enabledTrackIds instanceof Set
            ? [...options.enabledTrackIds]
            : (options.enabledTrackIds || [])
        }
      },
      { onProgress }
    );
  },

  midiStudioExternalWav(monoFloat32, sampleRate, audioFileName, options, onProgress = null) {
    const monoCopy = monoFloat32 instanceof Float32Array ? monoFloat32.slice(0) : new Float32Array(monoFloat32);
    return runWorkerTask(
      'midi:studioExternalWav',
      {
        mono: monoCopy,
        sampleRate,
        audioFileName: audioFileName || 'Audio.wav',
        options: {
          ...options,
          enabledTrackIds: options.enabledTrackIds instanceof Set
            ? [...options.enabledTrackIds]
            : (options.enabledTrackIds || [])
        }
      },
      { transfer: [monoCopy.buffer], onProgress }
    );
  },

  midiStudioClearExternalWav(autoWavEnabled, options, onProgress = null) {
    return runWorkerTask(
      'midi:studioWavAudit',
      {
        enabled: Boolean(autoWavEnabled),
        clearExternal: true,
        options: {
          ...options,
          enabledTrackIds: options.enabledTrackIds instanceof Set
            ? [...options.enabledTrackIds]
            : (options.enabledTrackIds || [])
        }
      },
      { onProgress }
    );
  },

  midiStudioEnsureWav(onProgress = null) {
    return runWorkerTask('midi:studioEnsureWav', {}, { onProgress });
  },

  synthesizeMidiWav(arrayBuffer, fileName = 'MIDI Song.mid', { usePedal = true, onProgress = null } = {}) {
    const bufCopy = arrayBuffer.slice(0);
    return runWorkerTask(
      'midi:synthesizeWav',
      { buffer: bufCopy, fileName, usePedal },
      { transfer: [bufCopy], onProgress }
    );
  },

  convertDirectMidi(arrayBuffer, fileName, options = {}, { wantReferenceWav = true, onProgress = null } = {}) {
    const bufCopy = arrayBuffer.slice(0);
    return runWorkerTask(
      'midi:directConvert',
      { buffer: bufCopy, fileName, options, wantReferenceWav },
      { transfer: [bufCopy], onProgress }
    );
  },

  async encodeWav16Bit(channels, sampleRate, onProgress = null) {
    const copies = channels.map((ch) => (ch instanceof Float32Array ? ch.slice(0) : new Float32Array(ch)));
    const transfer = copies.map((c) => c.buffer);
    const res = await runWorkerTask(
      'wav:encode16',
      { channels: copies, sampleRate },
      { transfer, onProgress }
    );
    return res.wavBuffer;
  },

  async encodeWav32Float(channels, sampleRate, onProgress = null) {
    const copies = channels.map((ch) => (ch instanceof Float32Array ? ch.slice(0) : new Float32Array(ch)));
    const transfer = copies.map((c) => c.buffer);
    const res = await runWorkerTask(
      'wav:encode32f',
      { channels: copies, sampleRate },
      { transfer, onProgress }
    );
    return res.wavBuffer;
  },

  async encodeMp3(channels, sampleRate, opts = {}, onProgress = null) {
    const copies = channels.map((ch) => (ch instanceof Float32Array ? ch.slice(0) : new Float32Array(ch)));
    const transfer = copies.map((c) => c.buffer);
    const res = await runWorkerTask(
      'audio:encodeMp3',
      { channels: copies, sampleRate, kbps: opts.kbps || 192 },
      { transfer, onProgress }
    );
    return res.audioBuffer;
  },

  async encodeFlac16Bit(channels, sampleRate, onProgress = null) {
    const copies = channels.map((ch) => (ch instanceof Float32Array ? ch.slice(0) : new Float32Array(ch)));
    const transfer = copies.map((c) => c.buffer);
    const res = await runWorkerTask(
      'audio:encodeFlac',
      { channels: copies, sampleRate },
      { transfer, onProgress }
    );
    return res.audioBuffer;
  },

  async exportMidi(song, options = {}, onProgress = null) {
    const songSnapshot = {
      name: song?.name || 'Skysheet',
      bpm: song?.bpm || 120,
      pitch: song?.pitch || 'C',
      layers: (song?.layers || []).map((l) => ({
        name: l.name,
        displayName: l.displayName,
        alias: l.alias,
        pitch: l.pitch,
        semitone: l.semitone,
        volume: l.volume,
        pan: l.pan,
        muted: Boolean(l.muted),
        solo: Boolean(l.solo),
        sustainEnabled: Boolean(l.sustainEnabled)
      })),
      notes: (song?.notes || []).map((n) => ({
        layer: n.layer,
        key: n.key,
        time: n.time,
        durationMs: n.durationMs || 0
      }))
    };
    const res = await runWorkerTask(
      'export:midi',
      { songSnapshot, options },
      { onProgress }
    );
    return res.midiBuffer;
  },

  buildSplitZip(rawJson, song, reverbEnabled, sourceFileName = '', onProgress = null) {
    return runWorkerTask(
      'export:splitZip',
      {
        rawJson,
        songSnapshot: makeSongLayersSnapshot(song),
        reverbEnabled: Boolean(reverbEnabled),
        sourceFileName
      },
      { onProgress }
    );
  },

  async parseJsonText(text, onProgress = null) {
    const res = await runWorkerTask('json:parse', { text }, { onProgress });
    return res.rawJson;
  },

  async importToComposerDoc(rawJson, song, onProgress = null) {
    const res = await runWorkerTask(
      'composer:import',
      { rawJson, songSnapshot: song ? { ...song, layers: makeSongLayersSnapshot(song).layers } : null },
      { onProgress }
    );
    return res.doc;
  },

  async compileComposerDoc(doc, startOffsetMs = 100, onProgress = null) {
    const res = await runWorkerTask('composer:compile', { doc, startOffsetMs }, { onProgress });
    return res.hybridJson;
  },

  quantizeLiveRecording(payload, onProgress = null) {
    return runWorkerTask('composer:quantizeLive', payload, { onProgress });
  }
};
