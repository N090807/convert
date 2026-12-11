/**
 * In-Browser MIDI -> Reference WAV Synthesizer & Dual-Window Radix-2 FFT DSP Auditor.
 * Synthesizes 12-tone chromatic MIDI directly to mono Float32 PCM in-browser for zero-upload
 * comparison, and provides full external WAV/MP3/FLAC transcription auditing:
 * - Pure-JS Radix-2 Cooley-Tukey FFT (Fast 2048 + Fine 8192 Dual-Window + 2.5-6 kHz Hammer Transient)
 * - Ghost Note Filter & Same-Pitch Sustain-Tail Re-Trigger Merger
 * - Zero-Flux Echo Filter & Chord-Bleed Virtual Pedal Cutoff
 * - Inharmonic-Comb (k=1..8, B=0.00025) Missed Melody Recovery with Bass Partial Masking
 */

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const TABLE_SIZE = 4096;
const TABLE_MASK = TABLE_SIZE - 1;
const INHARMONIC_B = 0.00025;

// Cached FFT plan (bit-reversal indices, twiddle tables, Hann window) per power-of-2 size
const FFT_PLAN_CACHE = new Map();

function getFftPlan(n) {
  const cached = FFT_PLAN_CACHE.get(n);
  if (cached) return cached;

  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    rev[i] = r;
  }

  const half = n >>> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const twoPiOverN = (2 * Math.PI) / n;
  for (let i = 0; i < half; i++) {
    const ang = -twoPiOverN * i;
    cos[i] = Math.cos(ang);
    sin[i] = Math.sin(ang);
  }

  const hann = new Float64Array(n);
  const invNm1 = (2 * Math.PI) / Math.max(1, n - 1);
  for (let i = 0; i < n; i++) {
    hann[i] = 0.5 * (1 - Math.cos(invNm1 * i));
  }

  const plan = {
    n,
    rev,
    cos,
    sin,
    hann,
    re: new Float64Array(n),
    im: new Float64Array(n)
  };
  FFT_PLAN_CACHE.set(n, plan);
  return plan;
}

/**
 * Compute single-sided Hann-windowed Radix-2 Cooley-Tukey FFT magnitude spectrum (`0..n/2`).
 * Normalized by Hann coherent gain (`0.25 * n`) so a unit-amplitude sinusoid reads `~1.0`.
 */
export function rfftMagnitude(mono, sr, startSec, nFft) {
  const plan = getFftPlan(nFft);
  const { n, rev, cos, sin, hann, re, im } = plan;
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const len = mono.length;

  for (let i = 0; i < n; i++) {
    const srcIdx = i0 + i;
    const sample = srcIdx < len ? mono[srcIdx] : 0;
    const dst = rev[i];
    re[dst] = sample * hann[i];
    im[dst] = 0;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >>> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      let twIdx = 0;
      for (let j = 0; j < halfSize; j++) {
        const k1 = i + j;
        const k2 = k1 + halfSize;
        const wr = cos[twIdx];
        const wi = sin[twIdx];
        const tr = wr * re[k2] - wi * im[k2];
        const ti = wr * im[k2] + wi * re[k2];
        re[k2] = re[k1] - tr;
        im[k2] = im[k1] - ti;
        re[k1] += tr;
        im[k1] += ti;
        twIdx += step;
      }
    }
  }

  const bins = (n >>> 1) + 1;
  const mag = new Float64Array(bins);
  const norm = 1 / (0.25 * n);
  for (let b = 0; b < bins; b++) {
    mag[b] = Math.hypot(re[b], im[b]) * norm;
  }
  return mag;
}

/**
 * Parabolic-interpolated spectral peak amplitude around `freqHz` (searches +-1 bin for exact peak).
 */
export function parabolicBinAmp(mag, sr, nFft, freqHz) {
  if (!mag || freqHz <= 0 || freqHz >= sr * 0.48) return 0;
  const maxBin = mag.length - 1;
  const center = Math.round((freqHz * nFft) / sr);
  if (center <= 0 || center >= maxBin) return 0;

  let peakBin = center;
  let peakVal = mag[center];
  if (center > 1 && mag[center - 1] > peakVal) {
    peakBin = center - 1;
    peakVal = mag[center - 1];
  }
  if (center + 1 < maxBin && mag[center + 1] > peakVal) {
    peakBin = center + 1;
    peakVal = mag[center + 1];
  }

  if (peakBin > 0 && peakBin < maxBin && peakVal > 1e-12) {
    const y0 = Math.log(mag[peakBin - 1] + 1e-12);
    const y1 = Math.log(peakVal + 1e-12);
    const y2 = Math.log(mag[peakBin + 1] + 1e-12);
    const denom = y0 - 2 * y1 + y2;
    if (denom < -1e-9) {
      const p = Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / denom));
      return Math.exp(y1 - 0.25 * (y0 - y2) * p);
    }
  }
  return peakVal;
}

/**
 * RMS spectral energy across `[fLo, fHi]` Hz (used for 2.5-6.0 kHz Piano Hammer Transient detection).
 */
export function bandEnergy(mag, sr, nFft, fLo, fHi) {
  if (!mag || fHi <= fLo) return 0;
  const b0 = Math.max(1, Math.floor((fLo * nFft) / sr));
  const b1 = Math.min(mag.length - 1, Math.ceil((fHi * nFft) / sr));
  if (b1 < b0) return 0;
  let sq = 0;
  for (let b = b0; b <= b1; b++) {
    const v = mag[b];
    sq += v * v;
  }
  return Math.sqrt(sq / (b1 - b0 + 1));
}

function localNoiseFloor(mag, sr, nFft, freqHz) {
  const c = Math.round((freqHz * nFft) / sr);
  const bLo = Math.max(1, Math.floor(c * 0.72));
  const bHi = Math.min(mag.length - 1, Math.ceil(c * 1.35));
  const vals = [];
  for (let b = bLo; b <= bHi; b++) {
    if (Math.abs(b - c) <= 2) continue;
    vals.push(mag[b]);
  }
  if (vals.length === 0) return 1e-6;
  vals.sort((a, b) => a - b);
  return Math.max(1e-6, vals[vals.length >>> 1]);
}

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
  const strongProbes = [];
  const allProbes = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.channel === 9) continue;
    if (allProbes.length < 64) allProbes.push(n);
    if ((n.velocity ?? 80) >= 45 && strongProbes.length < 64) strongProbes.push(n);
  }
  const probes = strongProbes.length >= 6 ? strongProbes : allProbes;
  if (probes.length === 0) return 0;

  let bestOff = 0;
  let bestScore = -1e18;
  for (let step = -30; step <= 30; step++) {
    const off = step * 0.005;
    let score = 0;
    let count = 0;
    for (let i = 0; i < probes.length; i++) {
      const t0 = probes[i].startMs / 1000 + off;
      if (t0 < 0.03) continue;
      const jump = computeRmsDb(mono, sr, t0, 0.04) - computeRmsDb(mono, sr, t0 - 0.025, 0.025);
      // Clip silence-floor outliers so a single silent probe never skews global onset alignment
      score += Math.max(-20, Math.min(25, jump));
      count++;
    }
    if (count === 0) continue;
    const avg = score / count;
    if (avg > bestScore + 1e-6 || (Math.abs(avg - bestScore) <= 1e-6 && Math.abs(off) < Math.abs(bestOff))) {
      bestScore = avg;
      bestOff = off;
    }
  }
  return Math.round(bestOff * 1000) / 1000;
}

function findLeadTrackMeta(notes) {
  const byTrack = new Map();
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.channel === 9) continue;
    const tid = String(n.trackId ?? '0:0');
    if (!byTrack.has(tid)) byTrack.set(tid, { tid, channel: n.channel ?? 0, program: n.program ?? 0, midis: [] });
    byTrack.get(tid).midis.push(n.midi);
  }
  let best = { tid: '0:0', channel: 0, program: 0 };
  let bestMed = -1;
  for (const info of byTrack.values()) {
    info.midis.sort((a, b) => a - b);
    const med = info.midis[info.midis.length >>> 1] ?? 60;
    if (med > bestMed) {
      bestMed = med;
      best = info;
    }
  }
  return best;
}

export function auditNotesWithMonoPcm(notes, mono, sr, opts = {}) {
  const isExternalAudio = Boolean(opts.isExternalAudio);
  const recoverMissedMelody = opts.recoverMissedMelody !== undefined ? Boolean(opts.recoverMissedMelody) : isExternalAudio;
  const ghostVelCutoff = Number.isFinite(opts.ghostVelCutoff) ? opts.ghostVelCutoff : 42;
  const pedalDropDb = Number.isFinite(opts.pedalDropDb) ? opts.pedalDropDb : 32;
  const minTrimCheckMs = Number.isFinite(opts.minTrimCheckMs) ? opts.minTrimCheckMs : 450;
  const retriggerWindowMs = Number.isFinite(opts.retriggerWindowMs) ? opts.retriggerWindowMs : 1200;
  const virtualPedalCutoffMs = Number.isFinite(opts.virtualPedalCutoffMs) ? opts.virtualPedalCutoffMs : 12;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

  if (onProgress) onProgress(0, 'Đang căn chỉnh mốc âm thanh');
  const audioDurSec = mono.length / sr;
  const offsetSec = estimateOnsetOffsetSec(notes, mono, sr);
  if (onProgress) onProgress(10, 'Đang phân tích Dual-Window FFT');

  // Dual-Window FFT sizes adapted to sample rate (Fast ~46ms, Fine ~185ms, Hammer ~23ms)
  const nFast = sr > 28000 ? 2048 : 1024;
  const nFine = sr > 28000 ? 8192 : 4096;
  const nHammer = sr > 28000 ? 1024 : 512;
  const fineWinSec = nFine / sr;
  const fastWinSec = nFast / sr;
  const hammerWinSec = nHammer / sr;

  const fftCache = new Map();
  const getCachedMag = (startSec, nFft) => {
    const clampedSec = Math.max(0, startSec);
    const bucket = Math.round(clampedSec * 250); // 4ms quantization bucket for simultaneous chord sharing
    const key = `${nFft}:${bucket}`;
    const hit = fftCache.get(key);
    if (hit) return hit;
    if (fftCache.size > 2400) fftCache.clear();
    const mag = rfftMagnitude(mono, sr, clampedSec, nFft);
    fftCache.set(key, mag);
    return mag;
  };

  const sortedInput = notes
    .map((n) => ({ ...n }))
    .sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));

  const auditedNotes = [];
  const lastKeptByMidi = new Map();
  let ghostNotesRemoved = 0;
  let pedalTailsTrimmed = 0;
  let echoNotesRemoved = 0;
  let sustainRetriggersMerged = 0;
  let chordBleedTrimmed = 0;
  let missedMelodyRecovered = 0;

  const totalNotes = sortedInput.length;
  const reportStep = Math.max(1, Math.min(180, Math.ceil(totalNotes / 16)));
  let lastPct = 10;
  const mainSpanPct = (isExternalAudio && recoverMissedMelody) ? 68 : 88;

  for (let i = 0; i < totalNotes; i++) {
    if (onProgress && i > 0 && (i % reportStep === 0)) {
      const pct = Math.min(10 + mainSpanPct, 10 + Math.round((i / totalNotes) * mainSpanPct));
      if (pct > lastPct) {
        lastPct = pct;
        onProgress(pct, 'Đang phân tích Dual-Window FFT');
      }
    }

    const item = sortedInput[i];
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

    const f0 = midiToHz(item.midi);
    const f2 = 2 * f0 * Math.sqrt(1 + INHARMONIC_B * 4);
    const vel = item.velocity ?? 80;

    // Dual-Window FFT (Fine 8192 + Fast 2048 + Hammer Transient 2.5-6.0 kHz)
    const finePost = getCachedMag(t0, nFine);
    const fastPost = getCachedMag(t0, nFast);
    const fastPre = getCachedMag(Math.max(0, t0 - fastWinSec), nFast);
    const hammerPost = getCachedMag(t0, nHammer);
    const hammerPre = getCachedMag(Math.max(0, t0 - hammerWinSec), nHammer);

    const fineA1 = parabolicBinAmp(finePost, sr, nFine, f0);
    const fineA2 = parabolicBinAmp(finePost, sr, nFine, f2);
    const fineAmp = Math.max(fineA1, 0.72 * fineA2);
    const fineFloor = localNoiseFloor(finePost, sr, nFine, f0);
    const fineSnr = fineAmp / fineFloor;

    const fastAmp = Math.max(
      parabolicBinAmp(fastPost, sr, nFast, f0),
      0.72 * parabolicBinAmp(fastPost, sr, nFast, f2)
    );
    const fastPreAmp = Math.max(
      parabolicBinAmp(fastPre, sr, nFast, f0),
      0.72 * parabolicBinAmp(fastPre, sr, nFast, f2)
    );
    const r1 = (fastAmp + 1e-6) / (fastPreAmp + 1e-6);

    const hammerRatio =
      (bandEnergy(hammerPost, sr, nHammer, 2500, 6000) + 1e-6) /
      (bandEnergy(hammerPre, sr, nHammer, 2500, 6000) + 1e-6);

    // Rule 1: Ghost note filter (always active)
    if (
      (vel < ghostVelCutoff && fineAmp < 0.005) ||
      (vel < ghostVelCutoff && fineSnr < 2.2 && r1 < 1.35 && hammerRatio < 1.45)
    ) {
      ghostNotesRemoved++;
      continue;
    }

    // Rule 2: Same-pitch sustain-tail re-trigger merger (external audio / AI MIDI de-reverb)
    if (isExternalAudio) {
      const prev = lastKeptByMidi.get(item.midi);
      if (prev) {
        const gapMs = item.startMs - prev.startMs;
        if (gapMs > 0 && gapMs < retriggerWindowMs && r1 < 1.45 && hammerRatio < 1.55) {
          const itemDur = Math.max(60, (item.endMs || (item.startMs + 120)) - item.startMs);
          const mergedEnd = Math.max(prev.endMs, item.startMs + Math.round(0.7 * itemDur));
          prev.endMs = mergedEnd;
          prev.durMs = mergedEnd - prev.startMs;
          sustainRetriggersMerged++;
          continue;
        }
      }

      // Rule 3: Zero-flux echo filter
      if (vel < 58 && r1 < 1.18 && hammerRatio < 1.30 && fineSnr < 3.0) {
        echoNotesRemoved++;
        continue;
      }
    }

    // Rule 5: Pedal-tail decay trim (always active)
    const durMs = item.endMs - item.startMs;
    const attackDb = 20 * Math.log10(fineAmp + 1e-12);
    if (durMs > minTrimCheckMs && attackDb > -58) {
      const decayWinSec = Math.max(0.05, Math.min(0.14, 5.0 / Math.max(20, f0)));
      const refAttackDb = Math.max(attackDb, harmonicEnergyDb(mono, sr, t0, Math.max(0.065, Math.min(0.16, 6.0 / Math.max(20, f0))), item.midi));
      const cutoffDb = refAttackDb - pedalDropDb;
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
    lastKeptByMidi.set(item.midi, item);
  }

  // Rule 4: Chord-Bleed Virtual Pedal Cutoff (external audio)
  if (isExternalAudio && auditedNotes.length >= 2) {
    const clusters = [];
    for (let i = 0; i < auditedNotes.length; i++) {
      const n = auditedNotes[i];
      if (n.channel === 9) continue;
      if (clusters.length === 0 || (n.startMs - clusters[clusters.length - 1].startMs) > 30) {
        clusters.push({ startMs: n.startMs, notes: [n], pcs: new Set([((n.midi % 12) + 12) % 12]), minMidi: n.midi });
      } else {
        const cl = clusters[clusters.length - 1];
        cl.notes.push(n);
        cl.pcs.add(((n.midi % 12) + 12) % 12);
        if (n.midi < cl.minMidi) cl.minMidi = n.midi;
      }
    }
    for (let ci = 0; ci < clusters.length - 1; ci++) {
      const cur = clusters[ci];
      const next = clusters[ci + 1];
      let shared = 0;
      for (const pc of cur.pcs) {
        if (next.pcs.has(pc)) shared++;
      }
      const bassChanged = (((cur.minMidi % 12) + 12) % 12) !== (((next.minMidi % 12) + 12) % 12);
      const harmonyChanged = bassChanged || (shared / Math.max(1, cur.pcs.size) < 0.5);
      if (!harmonyChanged) continue;
      const cutoffMs = next.startMs - virtualPedalCutoffMs;
      for (let j = 0; j < cur.notes.length; j++) {
        const n = cur.notes[j];
        if (n.endMs > next.startMs + 40 && cutoffMs >= n.startMs + 120) {
          n.endMs = cutoffMs;
          n.durMs = n.endMs - n.startMs;
          chordBleedTrimmed++;
        }
      }
    }
  }

  // Rule 6: Inharmonic-Comb (k=1..8, B=0.00025) Missed Melody Recovery with Bass Partial Masking
  if (isExternalAudio && recoverMissedMelody && audioDurSec >= 0.35) {
    if (onProgress) onProgress(82, 'Đang quét phục hồi giai điệu bị bỏ sót');
    const leadMeta = findLeadTrackMeta(auditedNotes.length > 0 ? auditedNotes : sortedInput);
    const existingPitched = auditedNotes.filter((n) => n.channel !== 9);
    const recoveredList = [];

    const scanStepSec = 0.05;
    const scanEndSec = Math.max(0.05, audioDurSec - fineWinSec - 0.05);
    let lastRecT = -1e9;

    for (let tScan = 0.05; tScan <= scanEndSec; tScan += scanStepSec) {
      if (tScan - lastRecT < 0.14) continue;
      const tMidiMs = (tScan - offsetSec) * 1000;
      if (tMidiMs < 0) continue;

      const preSec = Math.max(0, tScan - (fineWinSec + 0.02));
      const fineCur = getCachedMag(tScan, nFine);
      const finePrev = getCachedMag(preSec, nFine);
      const hammerCur = getCachedMag(tScan, nHammer);
      const hammerPrev = getCachedMag(Math.max(0, tScan - hammerWinSec), nHammer);

      const hRatio =
        (bandEnergy(hammerCur, sr, nHammer, 2500, 6000) + 1e-6) /
        (bandEnergy(hammerPrev, sr, nHammer, 2500, 6000) + 1e-6);
      const rmsJump = computeRmsDb(mono, sr, tScan, 0.05) - computeRmsDb(mono, sr, Math.max(0, tScan - 0.05), 0.05);

      // Build bass inharmonic partial mask for all bass notes (MIDI <= 60) active within last 1250ms
      const maskedMidis = new Set();
      const existingNearMidis = new Set();
      for (let i = 0; i < existingPitched.length; i++) {
        const en = existingPitched[i];
        const dt = tMidiMs - en.startMs;
        if (Math.abs(dt) <= 140) existingNearMidis.add(en.midi);
        if (en.midi <= 60 && dt >= -25 && dt <= 1250) {
          const bf0 = midiToHz(en.midi);
          for (let k = 2; k <= 8; k++) {
            const fp = bf0 * k * Math.sqrt(1 + INHARMONIC_B * k * k);
            const approxMidi = 69 + 12 * Math.log2(fp / 440);
            const rounded = Math.round(approxMidi);
            if (Math.abs(approxMidi - rounded) <= 0.42 && rounded >= 64 && rounded <= 84) {
              maskedMidis.add(rounded);
            }
          }
        }
      }
      for (let i = 0; i < recoveredList.length; i++) {
        if (Math.abs(tMidiMs - recoveredList[i].startMs) <= 180) {
          existingNearMidis.add(recoveredList[i].midi);
        }
      }

      // Compute raw amplitudes across MIDI 63..85 so we require a strict local spectral peak
      const candAmps = new Float64Array(86);
      for (let m = 63; m <= 85; m++) {
        candAmps[m] = parabolicBinAmp(fineCur, sr, nFine, midiToHz(m));
      }

      let bestCand = null;
      let bestScore = -1;
      for (let m = 64; m <= 84; m++) {
        if (maskedMidis.has(m) || existingNearMidis.has(m)) continue;
        const a1 = candAmps[m];
        if (a1 < 0.018) continue;
        if (a1 < candAmps[m - 1] * 1.15 || a1 < candAmps[m + 1] * 1.15) continue;

        const f0 = midiToHz(m);
        const a1Prev = parabolicBinAmp(finePrev, sr, nFine, f0);
        const jump = (a1 + 1e-6) / (a1Prev + 1e-6);
        const snr = a1 / localNoiseFloor(fineCur, sr, nFine, f0);
        if (snr < 4.0 || jump < 2.6) continue;
        if (hRatio < 1.25 && rmsJump < 1.5 && jump < 4.5) continue;

        // Inharmonic comb confirmation over k = 1..4
        let comb = a1;
        for (let k = 2; k <= 4; k++) {
          const fk = f0 * k * Math.sqrt(1 + INHARMONIC_B * k * k);
          if (fk >= sr * 0.46) break;
          comb += (1 / k) * parabolicBinAmp(fineCur, sr, nFine, fk);
        }
        const score = comb * Math.min(8, snr) * Math.min(6, jump);
        if (score > bestScore) {
          bestScore = score;
          bestCand = m;
        }
      }

      if (bestCand !== null) {
        const recNote = {
          startMs: Math.max(0, Math.round(tMidiMs)),
          endMs: Math.max(0, Math.round(tMidiMs)) + 320,
          durMs: 320,
          keyDurMs: 320,
          midi: bestCand,
          velocity: 92,
          channel: leadMeta.channel,
          program: leadMeta.program,
          trackId: leadMeta.tid,
          pedalExtended: false,
          recoveredByDsp: true
        };
        recoveredList.push(recNote);
        auditedNotes.push(recNote);
        missedMelodyRecovered++;
        lastRecT = tScan;
      }
    }

    if (recoveredList.length > 0) {
      auditedNotes.sort((a, b) => (a.startMs - b.startMs) || (a.midi - b.midi));
    }
  }

  if (onProgress) onProgress(100, 'Hoàn tất đối chiếu WAV');
  return {
    auditedNotes,
    stats: {
      ghostNotesRemoved,
      pedalTailsTrimmed,
      echoNotesRemoved,
      sustainRetriggersMerged,
      chordBleedTrimmed,
      missedMelodyRecovered,
      isExternalAudio,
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
    return auditNotesWithMonoPcm(parsedMidi.notes, mono, audioBuf.sampleRate, {
      isExternalAudio: true,
      recoverMissedMelody: true,
      ...opts
    });
  } finally {
    try { await ctx.close(); } catch (_) {}
  }
}
