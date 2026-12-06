/**
 * In-Browser Reference Audio DSP Auditor (Goertzel Narrowband + RMS Envelope).
 * Decodes .wav / .mp3 / .ogg / .flac via Web Audio API and filters AI ghost notes
 * & trims muddy MIDI sustain pedal tails against the real audio waveform.
 */

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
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

  const audioDurSec = mono.length / sr;
  const offsetSec = estimateOnsetOffsetSec(notes, mono, sr);

  const auditedNotes = [];
  let ghostNotesRemoved = 0;
  let pedalTailsTrimmed = 0;

  for (let i = 0; i < notes.length; i++) {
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

    const attackDb = harmonicEnergyDb(mono, sr, t0, 0.065, item.midi);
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
        const curDb = harmonicEnergyDb(mono, sr, cursor, 0.05, item.midi);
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
