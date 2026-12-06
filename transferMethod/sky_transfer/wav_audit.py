"""Pure Python standard-library WAV Reference DSP Auditor using Goertzel narrowband analysis.

Supports 8/16/24/32-bit PCM `.wav` files with zero external dependencies (Python 3.10–3.15):
- Estimates global onset alignment offset (`offset_s`) between MIDI notes and reference WAV.
- Filters AI transcription ghost notes lacking fundamental/2nd-harmonic spectral energy.
- Trims muddy MIDI sustain pedal tails when narrowband energy decays past `pedal_drop_db`.
"""

from __future__ import annotations

import array
import math
import struct
import wave
from pathlib import Path
from typing import Any


def read_wav_mono(wav_path: str | Path) -> tuple[array.array, int]:
    """Read PCM WAV file into a normalized mono float array (`'f'`) in `[-1.0, 1.0]`."""
    with wave.open(str(wav_path), "rb") as w:
        nch = w.getnchannels()
        sampwidth = w.getsampwidth()
        sr = w.getframerate()
        nframes = w.getnframes()
        raw = w.readframes(nframes)

    mono = array.array("f")
    if sampwidth == 2:
        ints = array.array("h")
        ints.frombytes(raw)
        scale = 1.0 / 32768.0
        if nch == 1:
            mono.extend(x * scale for x in ints)
        else:
            inv_ch = scale / nch
            for i in range(0, len(ints), nch):
                mono.append(sum(ints[i : i + nch]) * inv_ch)
    elif sampwidth == 1:
        scale = 1.0 / 128.0
        inv_ch = scale / nch
        for i in range(0, len(raw), nch):
            mono.append(sum((b - 128) for b in raw[i : i + nch]) * inv_ch)
    elif sampwidth == 3:
        scale = 1.0 / 8388608.0
        step = 3 * nch
        inv_ch = scale / nch
        for i in range(0, len(raw), step):
            acc = 0
            for c in range(nch):
                o = i + c * 3
                val = raw[o] | (raw[o + 1] << 8) | (raw[o + 2] << 16)
                if val & 0x800000:
                    val -= 0x1000000
                acc += val
            mono.append(acc * inv_ch)
    elif sampwidth == 4:
        ints = array.array("i")
        ints.frombytes(raw)
        scale = 1.0 / 2147483648.0
        inv_ch = scale / nch
        for i in range(0, len(ints), nch):
            mono.append(sum(ints[i : i + nch]) * inv_ch)
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")
    return mono, sr


def rms_db(samples: array.array, sr: int, start_s: float, dur_s: float) -> float:
    """Compute broadband RMS energy in dBFS over `[start_s, start_s + dur_s]`."""
    i0 = max(0, int(start_s * sr))
    i1 = min(len(samples), int((start_s + dur_s) * sr))
    n = i1 - i0
    if n <= 0:
        return -120.0
    sq = 0.0
    for i in range(i0, i1):
        v = samples[i]
        sq += v * v
    return 20.0 * math.log10(math.sqrt(sq / n) + 1e-12)


def goertzel_db(samples: array.array, sr: int, start_s: float, dur_s: float, freq_hz: float) -> float:
    """Compute Hann-windowed narrowband tone amplitude in dBFS at `freq_hz` via Goertzel."""
    if freq_hz <= 0.0 or freq_hz >= sr * 0.48:
        return -120.0
    i0 = max(0, int(start_s * sr))
    i1 = min(len(samples), int((start_s + dur_s) * sr))
    n = i1 - i0
    if n < 16:
        return -120.0

    omega = 2.0 * math.pi * freq_hz / sr
    coeff = 2.0 * math.cos(omega)
    s_prev = 0.0
    s_prev2 = 0.0
    inv_nm1 = 2.0 * math.pi / (n - 1)

    for k in range(n):
        w = 0.5 * (1.0 - math.cos(inv_nm1 * k))
        s = samples[i0 + k] * w + coeff * s_prev - s_prev2
        s_prev2 = s_prev
        s_prev = s

    power = s_prev2 * s_prev2 + s_prev * s_prev - coeff * s_prev * s_prev2
    # Normalize for Hann window coherent gain (0.5 * N / 2)
    amp = math.sqrt(max(0.0, power)) / (0.25 * n)
    return 20.0 * math.log10(amp + 1e-12)


def midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def _harmonic_energy_db(samples: array.array, sr: int, start_s: float, dur_s: float, midi: int) -> float:
    f0 = midi_to_hz(midi)
    e1 = goertzel_db(samples, sr, start_s, dur_s, f0)
    e2 = goertzel_db(samples, sr, start_s, dur_s, 2.0 * f0)
    return max(e1, e2)


def _estimate_onset_offset_s(notes: list[dict[str, Any]], samples: array.array, sr: int) -> float:
    """Estimate global time offset `offset_s` (`t_wav = t_midi + offset_s`) in `[-0.12, +0.12] s`."""
    probe_notes = [n for n in notes if n.get("channel") != 9][:60]
    if not probe_notes:
        return 0.0
    best_off = 0.0
    best_score = -1e18
    for step in range(-12, 13):
        off = step * 0.01
        score = 0.0
        for n in probe_notes:
            t0 = n["start_ms"] / 1000.0 + off
            if t0 < 0.02:
                continue
            pre = rms_db(samples, sr, t0 - 0.025, 0.025)
            post = rms_db(samples, sr, t0, 0.04)
            score += (post - pre)
        if score > best_score:
            best_score = score
            best_off = off
    return round(best_off, 3)


def audit_notes_with_wav(
    notes: list[dict[str, Any]],
    wav_path: str | Path,
    ghost_db_threshold: float = -45.0,
    ghost_vel_cutoff: int = 38,
    pedal_drop_db: float = 32.0,
    min_trim_check_ms: float = 450.0,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Audit MIDI note list against reference WAV using Goertzel narrowband energy."""
    samples, sr = read_wav_mono(wav_path)
    wav_dur_s = len(samples) / float(sr)
    offset_s = _estimate_onset_offset_s(notes, samples, sr)

    audited: list[dict[str, Any]] = []
    ghost_removed = 0
    pedal_trimmed = 0

    for n in notes:
        item = dict(n)
        if item.get("channel") == 9:
            audited.append(item)
            continue

        t0 = item["start_ms"] / 1000.0 + offset_s
        t1 = item["end_ms"] / 1000.0 + offset_s
        if t0 < 0.0 or t0 >= wav_dur_s:
            audited.append(item)
            continue

        midi = int(item["midi"])
        f0 = midi_to_hz(midi)
        attack_win_s = max(0.065, min(0.16, 6.0 / max(20.0, f0)))
        decay_win_s = max(0.05, min(0.14, 5.0 / max(20.0, f0)))

        attack_db = _harmonic_energy_db(samples, sr, t0, attack_win_s, midi)
        local_rms = rms_db(samples, sr, max(0.0, t0 - 0.05), 0.15)

        # 1. Ghost-note filter for weak AI notes absent in real WAV spectrum
        if item.get("velocity", 80) < ghost_vel_cutoff:
            if attack_db < ghost_db_threshold and attack_db < local_rms - 18.0:
                ghost_removed += 1
                continue

        # 2. Pedal-tail trimmer when narrowband energy decays past pedal_drop_db
        dur_ms = item["end_ms"] - item["start_ms"]
        if dur_ms > min_trim_check_ms and attack_db > -60.0:
            cutoff_db = attack_db - pedal_drop_db
            hop_s = 0.05
            cursor_s = t0 + 0.12
            low_streak = 0
            trimmed_t1 = t1
            while cursor_s < min(t1, wav_dur_s - 0.04):
                cur_db = _harmonic_energy_db(samples, sr, cursor_s, decay_win_s, midi)
                if cur_db < cutoff_db:
                    low_streak += 1
                    if low_streak >= 2:
                        trimmed_t1 = cursor_s - hop_s
                        break
                else:
                    low_streak = 0
                cursor_s += hop_s

            new_end_ms = max(item["start_ms"] + 120.0, (trimmed_t1 - offset_s) * 1000.0)
            if new_end_ms < item["end_ms"] - 80.0:
                item["end_ms"] = new_end_ms
                item["dur_ms"] = new_end_ms - item["start_ms"]
                pedal_trimmed += 1

        audited.append(item)

    stats = {
        "wav_sample_rate": sr,
        "wav_duration_s": round(wav_dur_s, 3),
        "estimated_offset_ms": round(offset_s * 1000.0, 1),
        "ghost_notes_removed": ghost_removed,
        "pedal_tails_trimmed": pedal_trimmed,
        "notes_in": len(notes),
        "notes_out": len(audited),
    }
    return audited, stats
