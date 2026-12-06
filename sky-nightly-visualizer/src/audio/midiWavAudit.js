/**
 * In-Browser MIDI -> Reference WAV Synthesizer & DSP Auditor (Goertzel Narrowband + RMS Envelope).
 * Synthesizes 12-tone chromatic MIDI directly to mono Float32 PCM in-browser for zero-upload
 * comparison (A/B listening + ghost-note/pedal-tail DSP audit), and still supports optional external files.
 */

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const TABLE_SIZE = 4096;
const TABLE_MASK = TABLE_SIZE - 1;

function buildHarmonicTable(amps) {
  const tbl = new Float32Array(TABLE_SIZE);
  let peak = 0;
  for (let i = 0; i < TABLE_SIZE; i++) {
    const phase = (i / TABLE_SIZE) * Math.PI * 2;
    let sum = 0;
    for (let h = 0; h < amps.length; h++) {
      sum += amps[h] * Math.sin(phase * (h + 1));
    }
    tbl[i] = sum;
    if (Math.abs(sum) > peak) peak = Math.abs(sum);
  }
  const inv = peak > 0 ? 1 / peak : 1;
  for (let i = 0; i < TABLE_SIZE; i++) tbl[i] *= inv;
  return tbl;
}

const PIANO_TABLE = buildHarmonicTable([1.0, 0.42, 0.22, 0.11, 0.055, 0.025]);
const SUSTAIN_TABLE = buildHarmonicTable([1.0, 0.36, 0.24, 0.14, 0.07]);

function isSustainedGmProgram(prog) {
  return (prog >= 40 && prog <= 55) || (prog >= 64 && prog <= 79) || (prog >= 88 && prog <= 95);
}

/**
 * Fast, deterministic pure-JS polyphonic MIDI -> Mono Float32 PCM synthesizer.
 * Renders full 12-semitone chromatic MIDI directly in memory (~15-35ms per song, Node & Browser safe).
 */
export function synthesizeMidiToMonoPcm(parsedMidi, opts = {}) {
  const sampleRate = Math.max(8000, Math.min(48000, Number(opts.sampleRate) || 24000));
  const maxDurationSec = Math.max(10, Number(opts.maxDurationSec) || 600);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const notes = Array.isArray(parsedMidi?.notes) ? parsedMidi.notes : [];
  if (onProgress) onProgress(0, 'Đang tổng hợp WAV 12 bán cung');

  let maxEndSec = 1.0;
  for (let i = 0; i < notes.length; i++) {
    const endSec = (Number(notes[i].endMs) || 0) / 1000;
    if (endSec > maxEndSec) maxEndSec = endSec;
  }
  const totalDurSec = Math.min(maxDurationSec, maxEndSec + 0.55);
  const totalSamples = Math.max(1, Math.ceil(totalDurSec * sampleRate));
  const mono = new Float32Array(totalSamples);
  const invSr = 1 / sampleRate;

  let noiseSeed = 123456789;
  const totalNotes = notes.length;
  const reportStep = Math.max(1, Math.min(250, Math.ceil(totalNotes / 16)));
  let lastPct = 0;

  for (let i = 0; i < totalNotes; i++) {
    if (onProgress && i > 0 && (i % reportStep === 0)) {
      const pct = Math.min(85, Math.round((i / totalNotes) * 85));
      if (pct > lastPct) {
        lastPct = pct;
        onProgress(pct, 'Đang tổng hợp WAV 12 bán cung');
      }
    }
    const n = notes[i];
    const startSec = Math.max(0, (Number(n.startMs) || 0) / 1000);
    if (startSec >= totalDurSec) continue;

    const velNorm = Math.max(0.12, Math.min(1, (Number(n.velocity ?? 80)) / 127));
    const startIdx = Math.floor(startSec * sampleRate);

    if (n.channel === 9) {
      // Compact synthesized drum transient (kick/snare/hat)
      const isKick = n.midi <= 36;
      const durSamples = Math.min(totalSamples - startIdx, Math.floor((isKick ? 0.14 : 0.075) * sampleRate));
      const amp = 0.22 * velNorm;
      let phase = 0;
      for (let s = 0; s < durSamples; s++) {
        const t = s * invSr;
        let sample = 0;
        if (isKick) {
          const f = 135 * Math.exp(-t * 28) + 46;
          phase += f * invSr * TABLE_SIZE;
          sample = PIANO_TABLE[phase & TABLE_MASK] * Math.exp(-t * 20);
        } else {
          noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
          const white = ((noiseSeed >>> 16) / 32768) - 1;
          sample = white * Math.exp(-t * 42);
        }
        mono[startIdx + s] += sample * amp;
      }
      continue;
    }

    const freq = midiToHz(Number(n.midi) || 60);
    if (freq < 24 || freq >= sampleRate * 0.45) continue;

    const sustained = isSustainedGmProgram(Number(n.program) || 0);
    const table = sustained ? SUSTAIN_TABLE : PIANO_TABLE;
    const rawDurSec = Math.max(0.05, ((Number(n.endMs) || (Number(n.startMs) + 180)) - (Number(n.startMs) || 0)) / 1000);
    const holdSec = Math.min(5.2, rawDurSec);
    const attackSec = sustained ? 0.032 : 0.008;
    const releaseSec = sustained ? 0.22 : 0.18;
    const totalNoteSec = holdSec + releaseSec;
    const endIdx = Math.min(totalSamples, startIdx + Math.ceil(totalNoteSec * sampleRate));
    if (endIdx <= startIdx) continue;

    const amp = (sustained ? 0.14 : 0.18) * velNorm;
    const phaseInc = freq * invSr * TABLE_SIZE;
    const attackSamples = Math.max(1, Math.floor(attackSec * sampleRate));
    const holdSamples = Math.max(attackSamples, Math.floor(holdSec * sampleRate));
    const releaseSamples = Math.max(1, endIdx - startIdx - holdSamples);
    const decayRate = sustained ? 0.22 : (1.1 + Math.max(0, (n.midi - 48) * 0.035));

    let phase = 0;
    const len = endIdx - startIdx;
    for (let s = 0; s < len; s++) {
      let env;
      if (s < attackSamples) {
        env = s / attackSamples;
      } else if (s < holdSamples) {
        const dt = (s - attackSamples) * invSr;
        env = sustained ? (0.85 + 0.15 * Math.exp(-dt * 2.5)) : Math.exp(-dt * decayRate);
      } else {
        const dtHold = (holdSamples - attackSamples) * invSr;
        const baseLevel = sustained ? 0.85 : Math.exp(-dtHold * decayRate);
        const relProg = (s - holdSamples) / releaseSamples;
        env = baseLevel * (1 - relProg) * (1 - relProg);
      }
      mono[startIdx + s] += table[phase & TABLE_MASK] * env * amp;
      phase += phaseInc;
    }
  }

  // Soft limiter + peak normalization (-1.1 dBFS)
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const v = Math.abs(mono[i]);
    if (v > peak) peak = v;
  }
  if (peak > 1e-5) {
    const targetPeak = 0.88;
    if (peak > 1.2) {
      const preScale = 1.35 / peak;
      for (let i = 0; i < totalSamples; i++) {
        mono[i] = Math.tanh(mono[i] * preScale) * targetPeak;
      }
    } else {
      const gain = targetPeak / peak;
      for (let i = 0; i < totalSamples; i++) {
        mono[i] *= gain;
      }
    }
  }

  if (onProgress) onProgress(100, 'Đã tổng hợp WAV 12 bán cung');
  return { mono, sampleRate, durationSec: totalSamples / sampleRate };
}

/**
 * Automatically synthesize the parsed MIDI to reference WAV PCM and run Goertzel/RMS DSP audit.
 */
export function autoSynthesizeAndAuditMidi(parsedMidi, opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const { mono, sampleRate, durationSec } = synthesizeMidiToMonoPcm(parsedMidi, {
    ...opts,
    onProgress: onProgress
      ? (p) => onProgress(Math.round(p * 0.55), 'Đang tổng hợp WAV 12 bán cung')
      : null
  });
  const { auditedNotes, stats } = auditNotesWithMonoPcm(parsedMidi.notes, mono, sampleRate, {
    ...opts,
    onProgress: onProgress
      ? (p) => onProgress(55 + Math.round(p * 0.45), 'Đang lọc âm phổ Goertzel')
      : null
  });
  return {
    mono,
    sampleRate,
    durationSec,
    auditedNotes,
    stats
  };
}

export function computeRmsDb(mono, sr, startSec, durSec) {
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const i1 = Math.min(mono.length, Math.floor((startSec + durSec) * sr));
  const n = i1 - i0;
  if (n <= 0) return -120;
  let sq = 0;
  for (let i = i0; i < i1; i++) {
    const v = mono[i];
    sq += v * v;
  }
  return 20 * Math.log10(Math.sqrt(sq / n) + 1e-12);
}

export function goertzelDb(mono, sr, startSec, durSec, freqHz) {
  if (freqHz <= 0 || freqHz >= sr * 0.48) return -120;
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const i1 = Math.min(mono.length, Math.floor((startSec + durSec) * sr));
  const n = i1 - i0;
  if (n < 16) return -120;

  const omega = (2 * Math.PI * freqHz) / sr;
  const coeff = 2 * Math.cos(omega);
  const invNm1 = (2 * Math.PI) / (n - 1);
  let sPrev = 0;
  let sPrev2 = 0;

  for (let k = 0; k < n; k++) {
    const w = 0.5 * (1 - Math.cos(invNm1 * k));
    const s = mono[i0 + k] * w + coeff * sPrev - sPrev2;
    sPrev2 = sPrev;
    sPrev = s;
  }

  const power = sPrev2 * sPrev2 + sPrev * sPrev - coeff * sPrev * sPrev2;
  const amp = Math.sqrt(Math.max(0, power)) / (0.25 * n);
  return 20 * Math.log10(amp + 1e-12);
}

function harmonicEnergyDb(mono, sr, startSec, durSec, midi) {
  const f0 = midiToHz(midi);
  return Math.max(
    goertzelDb(mono, sr, startSec, durSec, f0),
    goertzelDb(mono, sr, startSec, durSec, 2 * f0)
  );
}

function estimateOnsetOffsetSec(notes, mono, sr) {
  const probes = [];
  for (let i = 0; i < notes.length && probes.length < 60; i++) {
    if (notes[i].channel !== 9) probes.push(notes[i]);
  }
  if (probes.length === 0) return 0;

  let bestOff = 0;
  let bestScore = -1e18;
  for (let step = -12; step <= 12; step++) {
    const off = step * 0.01;
    let score = 0;
    for (let i = 0; i < probes.length; i++) {
      const t0 = probes[i].startMs / 1000 + off;
      if (t0 < 0.02) continue;
      score += computeRmsDb(mono, sr, t0, 0.04) - computeRmsDb(mono, sr, t0 - 0.025, 0.025);
    }
    if (score > bestScore) {
      bestScore = score;
      bestOff = off;
    }
  }
  return Math.round(bestOff * 1000) / 1000;
}

export function auditNotesWithMonoPcm(notes, mono, sr, opts = {}) {
  const ghostDbThreshold = Number.isFinite(opts.ghostDbThreshold) ? opts.ghostDbThreshold : -45;
  const ghostVelCutoff = Number.isFinite(opts.ghostVelCutoff) ? opts.ghostVelCutoff : 38;
  const pedalDropDb = Number.isFinite(opts.pedalDropDb) ? opts.pedalDropDb : 32;
  const minTrimCheckMs = Number.isFinite(opts.minTrimCheckMs) ? opts.minTrimCheckMs : 450;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

  if (onProgress) onProgress(0, 'Đang căn chỉnh mốc âm thanh');
  const audioDurSec = mono.length / sr;
  const offsetSec = estimateOnsetOffsetSec(notes, mono, sr);
  if (onProgress) onProgress(10, 'Đang lọc âm phổ Goertzel');

  const auditedNotes = [];
  let ghostNotesRemoved = 0;
  let pedalTailsTrimmed = 0;
  const totalNotes = notes.length;
  const reportStep = Math.max(1, Math.min(200, Math.ceil(totalNotes / 18)));
  let lastPct = 10;

  for (let i = 0; i < totalNotes; i++) {
    if (onProgress && i > 0 && (i % reportStep === 0)) {
      const pct = Math.min(99, 10 + Math.round((i / totalNotes) * 89));
      if (pct > lastPct) {
        lastPct = pct;
        onProgress(pct, 'Đang lọc âm phổ Goertzel');
      }
    }
    const item = { ...notes[i] };
    if (item.channel === 9) {
      auditedNotes.push(item);
      continue;
    }

    const t0 = item.startMs / 1000 + offsetSec;
    const t1 = item.endMs / 1000 + offsetSec;
    if (t0 < 0 || t0 >= audioDurSec) {
      auditedNotes.push(item);
      continue;
    }

    const f0 = 440 * Math.pow(2, (item.midi - 69) / 12);
    const attackWinSec = Math.max(0.065, Math.min(0.16, 6.0 / Math.max(20, f0)));
    const decayWinSec = Math.max(0.05, Math.min(0.14, 5.0 / Math.max(20, f0)));

    const attackDb = harmonicEnergyDb(mono, sr, t0, attackWinSec, item.midi);
    const localRms = computeRmsDb(mono, sr, Math.max(0, t0 - 0.05), 0.15);

    if ((item.velocity ?? 80) < ghostVelCutoff) {
      if (attackDb < ghostDbThreshold && attackDb < localRms - 18) {
        ghostNotesRemoved++;
        continue;
      }
    }

    const durMs = item.endMs - item.startMs;
    if (durMs > minTrimCheckMs && attackDb > -60) {
      const cutoffDb = attackDb - pedalDropDb;
      let cursor = t0 + 0.12;
      let lowStreak = 0;
      let trimmedT1 = t1;
      const limitSec = Math.min(t1, audioDurSec - 0.04);
      while (cursor < limitSec) {
        const curDb = harmonicEnergyDb(mono, sr, cursor, decayWinSec, item.midi);
        if (curDb < cutoffDb) {
          lowStreak++;
          if (lowStreak >= 2) {
            trimmedT1 = cursor - 0.05;
            break;
          }
        } else {
          lowStreak = 0;
        }
        cursor += 0.05;
      }

      const newEndMs = Math.max(item.startMs + 120, (trimmedT1 - offsetSec) * 1000);
      if (newEndMs < item.endMs - 80) {
        item.endMs = newEndMs;
        item.durMs = newEndMs - item.startMs;
        pedalTailsTrimmed++;
      }
    }

    auditedNotes.push(item);
  }

  if (onProgress) onProgress(100, 'Hoàn tất đối chiếu WAV');
  return {
    auditedNotes,
    stats: {
      ghostNotesRemoved,
      pedalTailsTrimmed,
      offsetMs: Math.round(offsetSec * 1000),
      audioDurationSec: Math.round(audioDurSec * 10) / 10
    }
  };
}

export async function auditMidiWithAudioFile(parsedMidi, audioFile, opts = {}) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Trình duyệt không hỗ trợ Web Audio API để giải mã audio.');

  const ctx = new AudioCtx();
  try {
    const arr = await audioFile.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arr.slice(0));
    const len = audioBuf.length;
    const mono = new Float32Array(len);
    const nch = audioBuf.numberOfChannels;
    for (let ch = 0; ch < nch; ch++) {
      const data = audioBuf.getChannelData(ch);
      const scale = 1 / nch;
      for (let i = 0; i < len; i++) mono[i] += data[i] * scale;
    }
    return auditNotesWithMonoPcm(parsedMidi.notes, mono, audioBuf.sampleRate, opts);
  } finally {
    try { await ctx.close(); } catch (_) {}
  }
}
