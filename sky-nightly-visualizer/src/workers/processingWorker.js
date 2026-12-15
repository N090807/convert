/**
 * Dedicated ES Module Web Worker for CPU-heavy audio/MIDI/Skysheet operations.
 * Keeps the main thread at 60fps with zero UI freezes and real-time step progress.
 *
 * All imported modules are 100% DOM-free and safe in Worker scope.
 */

import {
  inspectMidiSummary,
  convertMidiDualStyles,
  parseMidiBinary
} from '../parser/midiParser.js';
import {
  buildSplitLayersEntries,
  buildZipUint8Array,
  cleanFileBaseTitle,
  sanitizeExportBaseName,
  stripTrailingInstrumentSuffix
} from '../parser/skysheetExporter.js';
import {
  synthesizeMidiToMonoPcm,
  autoSynthesizeAndAuditMidi,
  auditNotesWithMonoPcm
} from '../audio/midiWavAudit.js';
import { encodeWavChannels16Bit, encodeWavChannels32BitFloat } from '../audio/wavExporter.js';
import { encodeFlacChannels16Bit, encodeMp3Channels } from '../audio/audioFormatEncoders.js';
import { encodeSongToMidiBytes } from '../audio/midiExporter.js';
import {
  importSkysheetToComposerDoc,
  compileComposerDocToHybrid,
  quantizeLiveRecordingToHybrid
} from '../composer/composerModel.js';

const studioSession = {
  buffer: null,
  fileName: '',
  usePedal: true,
  summary: null,
  auditedNotes: null,
  auditStats: null,
  synthesizedWav: null,
  externalWav: null
};

function stripParsedSummary(summary) {
  if (!summary) return null;
  const { _parsed, ...light } = summary;
  return light;
}

function toTrackIdSet(rawIds, summary) {
  const validIds = new Set((summary?.sourceTracks || []).map((t) => t.id));
  if (!rawIds) return validIds;
  const arr = rawIds instanceof Set ? [...rawIds] : (Array.isArray(rawIds) ? rawIds : []);
  if (arr.length === 0) return new Set();
  const kept = new Set(arr.filter((id) => validIds.has(id)));
  return kept;
}

function runConvertFromSession(options) {
  const summary = studioSession.summary;
  if (!summary || !studioSession.buffer) {
    throw new Error('Chưa nạp tệp MIDI trong phiên làm việc.');
  }
  const enabledTrackIds = options.preserveEmptyTracks
    ? toTrackIdSet(options.enabledTrackIds, summary)
    : (options.enabledTrackIds && (options.enabledTrackIds.length > 0 || options.enabledTrackIds.size > 0)
        ? toTrackIdSet(options.enabledTrackIds, summary)
        : new Set(summary.sourceTracks.map((t) => t.id)));

  const activeStyle = options.style === 'classic' ? 'classic' : 'enhanced';
  const variants = convertMidiDualStyles(studioSession.buffer, studioSession.fileName, {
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
    usePedal: studioSession.usePedal,
    autoBalanceVolume: options.autoBalanceVolume !== false,
    quantTolMs: Number.isFinite(options.quantTolMs) ? options.quantTolMs : undefined,
    enabledTrackIds,
    trackInstrumentOverrides: options.trackInstrumentOverrides || {},
    auditedNotesOverride: studioSession.auditedNotes,
    auditStats: studioSession.auditStats,
    _preParsed: summary._parsed
  });
  return {
    skysheetJson: variants[activeStyle].skysheetJson,
    report: variants[activeStyle].report,
    variants
  };
}

async function handleOperation(op, payload, reportProgress) {
  const transfer = [];

  if (op === 'midi:studioLoad') {
    const { buffer, fileName, options = {}, autoWavEnabled = false } = payload;
    reportProgress(12, 'Đang đọc dữ liệu nhị phân MIDI');
    studioSession.buffer = buffer;
    studioSession.fileName = fileName || 'MIDI Song.mid';
    studioSession.usePedal = options.usePedal !== false;
    studioSession.auditedNotes = null;
    studioSession.auditStats = null;
    studioSession.synthesizedWav = null;
    studioSession.externalWav = null;

    const summary = inspectMidiSummary(buffer, studioSession.fileName, {
      usePedal: studioSession.usePedal
    });
    studioSession.summary = summary;
    reportProgress(autoWavEnabled ? 28 : 58, 'Đã phân tích track và nhịp MIDI');

    let wavMonoCopy = null;
    let wavSampleRate = 0;
    if (autoWavEnabled && summary._parsed) {
      const audited = autoSynthesizeAndAuditMidi(summary._parsed, {
        onProgress: (p, stage) => {
          reportProgress(28 + Math.round(p * 0.48), stage);
        }
      });
      studioSession.synthesizedWav = { mono: audited.mono, sampleRate: audited.sampleRate };
      studioSession.auditedNotes = audited.auditedNotes;
      studioSession.auditStats = audited.stats;
      wavMonoCopy = audited.mono.slice(0);
      wavSampleRate = audited.sampleRate;
      transfer.push(wavMonoCopy.buffer);
    }

    reportProgress(autoWavEnabled ? 82 : 74, 'Đang tối ưu lưới phím Sky');
    const allIds = summary.sourceTracks.map((t) => t.id);
    const result = runConvertFromSession({
      ...options,
      enabledTrackIds: allIds,
      preserveEmptyTracks: false
    });
    reportProgress(100, 'Hoàn tất phân tích MIDI');

    return {
      data: {
        summary: stripParsedSummary(summary),
        auditStats: studioSession.auditStats,
        skysheetJson: result.skysheetJson,
        report: result.report,
        variants: result.variants,
        wavMonoCopy,
        wavSampleRate
      },
      transfer
    };
  }

  if (op === 'midi:studioRecompute') {
    const { options = {}, pedalChanged = false, autoWavEnabled = false } = payload;
    if (!studioSession.buffer) {
      throw new Error('Chưa có tệp MIDI để tính lại.');
    }

    let summaryOut = null;
    let wavMonoCopy = null;
    let wavSampleRate = 0;

    if (pedalChanged) {
      reportProgress(14, 'Đang cập nhật dữ liệu pedal CC64');
      studioSession.usePedal = options.usePedal !== false;
      studioSession.synthesizedWav = null;
      studioSession.auditedNotes = null;
      studioSession.auditStats = null;
      const summary = inspectMidiSummary(studioSession.buffer, studioSession.fileName, {
        usePedal: studioSession.usePedal
      });
      studioSession.summary = summary;
      summaryOut = stripParsedSummary(summary);

      if (studioSession.externalWav && summary._parsed) {
        const audited = auditNotesWithMonoPcm(
          summary._parsed.notes,
          studioSession.externalWav.mono,
          studioSession.externalWav.sampleRate,
          {
            isExternalAudio: true,
            recoverMissedMelody: true,
            onProgress: (p, stage) => {
              reportProgress(25 + Math.round(p * 0.50), stage);
            }
          }
        );
        studioSession.auditedNotes = audited.auditedNotes;
        studioSession.auditStats = {
          ...audited.stats,
          audioFileName: studioSession.externalWav.fileName
        };
      } else if (autoWavEnabled && summary._parsed) {
        const audited = autoSynthesizeAndAuditMidi(summary._parsed, {
          onProgress: (p, stage) => {
            reportProgress(25 + Math.round(p * 0.50), stage);
          }
        });
        studioSession.synthesizedWav = { mono: audited.mono, sampleRate: audited.sampleRate };
        studioSession.auditedNotes = audited.auditedNotes;
        studioSession.auditStats = audited.stats;
        wavMonoCopy = audited.mono.slice(0);
        wavSampleRate = audited.sampleRate;
        transfer.push(wavMonoCopy.buffer);
      }
    }

    reportProgress(pedalChanged ? 82 : 42, 'Đang tối ưu lưới phím Sky');
    const result = runConvertFromSession({
      ...options,
      preserveEmptyTracks: true
    });
    reportProgress(100, 'Hoàn tất');

    return {
      data: {
        summary: summaryOut,
        auditStats: studioSession.auditStats,
        skysheetJson: result.skysheetJson,
        report: result.report,
        variants: result.variants,
        wavMonoCopy,
        wavSampleRate
      },
      transfer
    };
  }

  if (op === 'midi:studioExternalWav') {
    const { mono, sampleRate, audioFileName = 'Audio.wav', options = {} } = payload;
    if (!studioSession.summary || !studioSession.summary._parsed) {
      throw new Error('Chưa nạp tệp MIDI trước khi gắn âm thanh đối chiếu.');
    }
    studioSession.externalWav = { mono, sampleRate, fileName: audioFileName };
    const audited = auditNotesWithMonoPcm(studioSession.summary._parsed.notes, mono, sampleRate, {
      isExternalAudio: true,
      recoverMissedMelody: true,
      onProgress: (p, stage) => {
        reportProgress(6 + Math.round(p * 0.74), stage);
      }
    });
    studioSession.auditedNotes = audited.auditedNotes;
    studioSession.auditStats = { ...audited.stats, audioFileName };

    reportProgress(84, 'Đang cập nhật lưới phím Sky');
    const result = runConvertFromSession({
      ...options,
      preserveEmptyTracks: true
    });
    reportProgress(100, 'Hoàn tất đối chiếu audio gốc');

    return {
      data: {
        auditStats: studioSession.auditStats,
        skysheetJson: result.skysheetJson,
        report: result.report,
        variants: result.variants
      },
      transfer
    };
  }

  if (op === 'midi:studioWavAudit') {
    const { enabled = false, clearExternal = false, options = {} } = payload;
    if (!studioSession.summary || !studioSession.summary._parsed) {
      return {
        data: {
          auditStats: null,
          skysheetJson: null,
          report: null,
          wavMonoCopy: null,
          wavSampleRate: 0
        },
        transfer
      };
    }

    if (clearExternal) {
      studioSession.externalWav = null;
      studioSession.auditedNotes = null;
      studioSession.auditStats = null;
    }

    let wavMonoCopy = null;
    let wavSampleRate = 0;

    if (studioSession.externalWav) {
      if (enabled) {
        if (!studioSession.auditedNotes) {
          const audited = auditNotesWithMonoPcm(
            studioSession.summary._parsed.notes,
            studioSession.externalWav.mono,
            studioSession.externalWav.sampleRate,
            {
              isExternalAudio: true,
              recoverMissedMelody: true,
              onProgress: (p, stage) => reportProgress(4 + Math.round(p * 0.76), stage)
            }
          );
          studioSession.auditedNotes = audited.auditedNotes;
          studioSession.auditStats = { ...audited.stats, audioFileName: studioSession.externalWav.fileName };
        }
      } else {
        studioSession.auditedNotes = null;
        studioSession.auditStats = null;
        reportProgress(35, 'Đang tính lại bản chuyển đổi');
      }
    } else if (enabled) {
      const audited = autoSynthesizeAndAuditMidi(studioSession.summary._parsed, {
        onProgress: (p, stage) => {
          reportProgress(4 + Math.round(p * 0.76), stage);
        }
      });
      studioSession.synthesizedWav = { mono: audited.mono, sampleRate: audited.sampleRate };
      studioSession.auditedNotes = audited.auditedNotes;
      studioSession.auditStats = audited.stats;
      wavMonoCopy = audited.mono.slice(0);
      wavSampleRate = audited.sampleRate;
      transfer.push(wavMonoCopy.buffer);
    } else {
      studioSession.auditedNotes = null;
      studioSession.auditStats = null;
      reportProgress(35, 'Đang tính lại bản chuyển đổi');
    }

    reportProgress(84, 'Đang cập nhật lưới phím Sky');
    const result = runConvertFromSession({
      ...options,
      preserveEmptyTracks: true
    });
    reportProgress(100, 'Hoàn tất');

    return {
      data: {
        auditStats: studioSession.auditStats,
        skysheetJson: result.skysheetJson,
        report: result.report,
        variants: result.variants,
        wavMonoCopy,
        wavSampleRate
      },
      transfer
    };
  }

  if (op === 'midi:studioEnsureWav') {
    if (!studioSession.summary || !studioSession.summary._parsed) {
      return { data: { mono: null, sampleRate: 0 }, transfer };
    }
    if (studioSession.externalWav) {
      reportProgress(100, 'Audio gốc đã sẵn sàng');
      const copy = studioSession.externalWav.mono.slice(0);
      transfer.push(copy.buffer);
      return {
        data: {
          mono: copy,
          sampleRate: studioSession.externalWav.sampleRate
        },
        transfer
      };
    }
    if (!studioSession.synthesizedWav) {
      const synth = synthesizeMidiToMonoPcm(studioSession.summary._parsed, {
        onProgress: (p, stage) => reportProgress(p, stage)
      });
      studioSession.synthesizedWav = { mono: synth.mono, sampleRate: synth.sampleRate };
    } else {
      reportProgress(100, 'WAV đối chiếu đã sẵn sàng');
    }
    const copy = studioSession.synthesizedWav.mono.slice(0);
    transfer.push(copy.buffer);
    return {
      data: {
        mono: copy,
        sampleRate: studioSession.synthesizedWav.sampleRate
      },
      transfer
    };
  }

  if (op === 'midi:synthesizeWav') {
    const { buffer, fileName, usePedal = true } = payload;
    reportProgress(12, 'Đang đọc tệp MIDI');
    const parsedMidi = parseMidiBinary(buffer, fileName || 'MIDI Song.mid', { usePedal });
    const synth = synthesizeMidiToMonoPcm(parsedMidi, {
      onProgress: (p, stage) => reportProgress(16 + Math.round(p * 0.84), stage || 'Đang tổng hợp WAV đối chiếu')
    });
    transfer.push(synth.mono.buffer);
    return {
      data: { mono: synth.mono, sampleRate: synth.sampleRate },
      transfer
    };
  }

  if (op === 'midi:directConvert') {
    const { buffer, fileName, options = {}, wantReferenceWav = true } = payload;
    reportProgress(12, 'Đang đọc tệp MIDI');
    const parsedMidi = parseMidiBinary(buffer, fileName, { usePedal: options.usePedal !== false });
    reportProgress(wantReferenceWav ? 32 : 52, 'Đang chuyển đổi 2 phong cách Skysheet');
    const activeStyle = options.style === 'classic' ? 'classic' : 'enhanced';
    const dual = convertMidiDualStyles(buffer, fileName, {
      ...options,
      _preParsed: parsedMidi
    });
    const chosen = dual[activeStyle];

    let referenceWav = null;
    if (wantReferenceWav) {
      const synth = synthesizeMidiToMonoPcm(parsedMidi, {
        onProgress: (p) => reportProgress(52 + Math.round(p * 0.46), 'Đang tổng hợp WAV đối chiếu')
      });
      referenceWav = { mono: synth.mono, sampleRate: synth.sampleRate };
      transfer.push(synth.mono.buffer);
    }

    reportProgress(100, 'Hoàn tất chuyển đổi MIDI');
    return {
      data: {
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
      },
      transfer
    };
  }

  if (op === 'wav:encode16') {
    const { channels, sampleRate } = payload;
    const wavBuffer = encodeWavChannels16Bit(channels, sampleRate, (p) => {
      reportProgress(p, 'Đang đóng gói WAV 16-bit');
    });
    transfer.push(wavBuffer);
    return { data: { wavBuffer }, transfer };
  }

  if (op === 'wav:encode32f') {
    const { channels, sampleRate } = payload;
    const wavBuffer = encodeWavChannels32BitFloat(channels, sampleRate, (p) => {
      reportProgress(p, 'Đang đóng gói WAV 32-bit Float');
    });
    transfer.push(wavBuffer);
    return { data: { wavBuffer }, transfer };
  }

  if (op === 'audio:encodeMp3') {
    const { channels, sampleRate, kbps = 192 } = payload;
    const mp3Buffer = await encodeMp3Channels(channels, sampleRate, {
      kbps,
      onProgress: (p) => reportProgress(p, `Đang nén MP3 ${kbps} kbps`)
    });
    transfer.push(mp3Buffer);
    return { data: { audioBuffer: mp3Buffer }, transfer };
  }

  if (op === 'audio:encodeFlac') {
    const { channels, sampleRate } = payload;
    const flacBuffer = encodeFlacChannels16Bit(channels, sampleRate, (p) => {
      reportProgress(p, 'Đang nén FLAC Lossless');
    });
    transfer.push(flacBuffer);
    return { data: { audioBuffer: flacBuffer }, transfer };
  }

  if (op === 'export:midi') {
    const { songSnapshot, options = {} } = payload;
    const midiBytes = encodeSongToMidiBytes(songSnapshot, {
      ...options,
      onProgress: (p, stage) => reportProgress(p, stage)
    });
    transfer.push(midiBytes.buffer);
    return { data: { midiBuffer: midiBytes.buffer }, transfer };
  }

  if (op === 'export:splitZip') {
    const { rawJson, songSnapshot, reverbEnabled, sourceFileName } = payload;
    reportProgress(18, 'Đang tách từng tầng khớp 0ms');
    const entries = buildSplitLayersEntries(rawJson, songSnapshot, reverbEnabled, sourceFileName);
    if (entries.length === 0) {
      throw new Error('Bài nhạc hiện tại chưa có dữ liệu tracks[] v5 để tách tầng.');
    }
    reportProgress(64, `Đang đóng gói ${entries.length} tầng (.zip)`);
    const zipBytes = buildZipUint8Array(entries);
    const cleanTitle = stripTrailingInstrumentSuffix(
      songSnapshot?.name || cleanFileBaseTitle(sourceFileName) || 'skysheet'
    );
    const outName = `${sanitizeExportBaseName(cleanTitle, sourceFileName)}_layers_0ms.zip`;
    reportProgress(100, 'Hoàn tất tạo tệp ZIP');
    transfer.push(zipBytes.buffer);
    return {
      data: { zipBuffer: zipBytes.buffer, count: entries.length, outName },
      transfer
    };
  }

  if (op === 'json:parse') {
    const { text } = payload;
    reportProgress(35, 'Đang phân tích JSON Skysheet');
    const rawJson = JSON.parse(text);
    reportProgress(100, 'Hoàn tất đọc tệp');
    return { data: { rawJson }, transfer };
  }

  if (op === 'composer:import') {
    const { rawJson, songSnapshot } = payload;
    reportProgress(30, 'Đang dựng dữ liệu Sheet Studio');
    const doc = importSkysheetToComposerDoc(rawJson, songSnapshot);
    reportProgress(100, 'Sẵn sàng chỉnh sửa');
    return { data: { doc }, transfer };
  }

  if (op === 'composer:compile') {
    const { doc, startOffsetMs = 100 } = payload;
    reportProgress(35, 'Đang biên dịch Hybrid Skysheet v5');
    const hybridJson = compileComposerDocToHybrid(doc, startOffsetMs);
    reportProgress(100, 'Hoàn tất biên dịch');
    return { data: { hybridJson }, transfer };
  }

  if (op === 'composer:quantizeLive') {
    reportProgress(30, 'Đang lượng tử hóa nhịp 1/2/4/8');
    const result = quantizeLiveRecordingToHybrid(payload);
    reportProgress(100, 'Hoàn tất tạo sheet');
    return { data: result, transfer };
  }

  throw new Error(`Tác vụ worker không hỗ trợ: ${op}`);
}

self.onmessage = async (event) => {
  const { id, op, payload } = event.data || {};
  if (id === undefined || !op) return;

  const reportProgress = (pct, stage = '') => {
    const safePct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    self.postMessage({ type: 'progress', id, pct: safePct, stage });
  };

  try {
    const { data, transfer } = await handleOperation(op, payload, reportProgress);
    self.postMessage({ type: 'result', id, data }, transfer);
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || String(err) || 'Lỗi xử lý nền'
    });
  }
};
