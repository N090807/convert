"""Adaptive multi-divisor column grid quantizer (`TEMPO_DIVISORS = (1, 2, 4, 8)`).

Fits a base BPM and per-beat `columnTempos` codes (`0, 1, 2, 3`) so onset timing error
stays under `tol_ms` (default 18 ms) without exploding column count on sparse passages.
"""

from __future__ import annotations

import bisect
import math
from typing import Any

TEMPO_DIVISORS = (1, 2, 4, 8)


def normalize_base_bpm(raw_bpm: float) -> int:
    bpm = float(raw_bpm) if raw_bpm > 0 else 120.0
    while bpm < 80.0:
        bpm *= 2.0
    while bpm > 300.0:
        bpm *= 0.5
    return max(60, min(320, int(round(bpm))))


def build_adaptive_grid(
    notes: list[dict[str, Any]],
    dominant_bpm: float,
    tol_ms: float = 18.0,
    min_substep_ms: float = 45.0,
) -> dict[str, Any]:
    """Build `bpm`, `column_tempos`, `col_times_ms` (0-based musical time), and quantize all notes."""
    base_bpm = normalize_base_bpm(dominant_bpm)
    beat_ms = 60000.0 / float(base_bpm)

    if not notes:
        return {
            "bpm": base_bpm,
            "column_tempos": [0],
            "col_times_ms": [0.0, beat_ms],
            "quantized_notes": [],
            "median_error_ms": 0.0,
            "p95_error_ms": 0.0,
        }

    min_start = min(n["start_ms"] for n in notes)
    shift_ms = min_start if min_start > 500.0 else 0.0  # trim huge dead leading silence >0.5s
    max_start = max(n["start_ms"] - shift_ms for n in notes)
    total_beats = max(1, int(math.ceil((max_start + beat_ms * 0.5) / beat_ms)) + 1)

    # Group normalized note onsets into beat buckets
    onsets_by_beat: list[list[float]] = [[] for _ in range(total_beats)]
    for n in notes:
        t = max(0.0, n["start_ms"] - shift_ms)
        b_idx = min(total_beats - 1, int(t // beat_ms))
        onsets_by_beat[b_idx].append(t - b_idx * beat_ms)

    column_tempos: list[int] = []
    col_times_ms: list[float] = []
    cursor_ms = 0.0

    for b_idx in range(total_beats):
        local_onsets = onsets_by_beat[b_idx]
        chosen_tc = 0
        if local_onsets:
            best_tc = 0
            best_max_err = float("inf")
            for tc, div in enumerate(TEMPO_DIVISORS):
                step = beat_ms / div
                if tc > 0 and step < min_substep_ms:
                    break
                max_err = 0.0
                for rel_t in local_onsets:
                    nearest = round(rel_t / step) * step
                    err = abs(rel_t - nearest)
                    if err > max_err:
                        max_err = err
                if max_err < best_max_err:
                    best_max_err = max_err
                    best_tc = tc
                if max_err <= tol_ms:
                    chosen_tc = tc
                    break
            else:
                chosen_tc = best_tc

        div = TEMPO_DIVISORS[chosen_tc]
        step = beat_ms / div
        for _ in range(div):
            col_times_ms.append(cursor_ms)
            column_tempos.append(chosen_tc)
            cursor_ms += step

    # Sentinel end timestamp for duration calculation
    col_times_ms.append(cursor_ms)
    num_cols = len(column_tempos)

    quantized_notes: list[dict[str, Any]] = []
    errors_ms: list[float] = []

    for n in notes:
        t_start = max(0.0, n["start_ms"] - shift_ms)
        t_end = max(t_start + 40.0, n["end_ms"] - shift_ms)

        pos = bisect.bisect_left(col_times_ms, t_start, 0, num_cols)
        if pos <= 0:
            col = 0
        elif pos >= num_cols:
            col = num_cols - 1
        else:
            col = pos - 1 if abs(t_start - col_times_ms[pos - 1]) <= abs(col_times_ms[pos] - t_start) else pos

        err = abs(t_start - col_times_ms[col])
        errors_ms.append(err)

        # Compute hold_cols from col_times_ms
        end_pos = bisect.bisect_left(col_times_ms, t_end, col + 1, num_cols + 1)
        if end_pos > col + 1 and abs(t_end - col_times_ms[end_pos - 1]) < abs(col_times_ms[min(end_pos, num_cols)] - t_end):
            end_col = end_pos - 1
        else:
            end_col = min(num_cols, end_pos)
        hold_cols = max(1, end_col - col)

        q = dict(n)
        q["col"] = col
        q["hold_cols"] = hold_cols
        q["quant_ms"] = col_times_ms[col]
        q["quant_error_ms"] = err
        quantized_notes.append(q)

    errors_ms.sort()
    median_err = errors_ms[len(errors_ms) // 2] if errors_ms else 0.0
    p95_err = errors_ms[min(len(errors_ms) - 1, int(len(errors_ms) * 0.95))] if errors_ms else 0.0

    return {
        "bpm": base_bpm,
        "column_tempos": column_tempos,
        "col_times_ms": col_times_ms,
        "leading_trim_ms": round(shift_ms, 2),
        "quantized_notes": quantized_notes,
        "median_error_ms": round(median_err, 2),
        "p95_error_ms": round(p95_err, 2),
    }
