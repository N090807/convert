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


def _lookup_local_bpm(tempo_timeline: list[dict[str, Any]], abs_ms: float, fallback_bpm: float) -> float:
    if not tempo_timeline:
        return fallback_bpm
    lo, hi = 0, len(tempo_timeline) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if tempo_timeline[mid]["ms"] <= abs_ms:
            lo = mid
        else:
            hi = mid - 1
    us = float(tempo_timeline[lo].get("us_per_beat", 500000))
    return max(30.0, min(480.0, 60_000_000.0 / max(1.0, us)))


def build_adaptive_grid(
    notes: list[dict[str, Any]],
    dominant_bpm: float,
    tol_ms: float = 18.0,
    min_substep_ms: float = 45.0,
    tempo_timeline: list[dict[str, Any]] | None = None,
    time_signatures: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build `bpm`, `column_tempos`, `col_times_ms` (0-based musical time), and quantize all notes.

    Supports compound/triplet 1.5x BPM scaling and local-tempo aware subdivisions while strictly
    preserving Skysheet INV-4 (`col_times_ms[c+1] == col_times_ms[c] + (60000 / bpm) / div[c]`).
    """
    raw_base_bpm = normalize_base_bpm(dominant_bpm)
    tl = list(tempo_timeline or [])
    ts_list = list(time_signatures or [])

    if not notes:
        beat_ms = 60000.0 / float(raw_base_bpm)
        return {
            "bpm": raw_base_bpm,
            "column_tempos": [0],
            "col_times_ms": [0.0, beat_ms],
            "leading_trim_ms": 0.0,
            "quantized_notes": [],
            "median_error_ms": 0.0,
            "p95_error_ms": 0.0,
            "is_triplet_grid": False,
        }

    min_start = min(n["start_ms"] for n in notes)
    shift_ms = min_start if min_start > 500.0 else 0.0  # trim huge dead leading silence >0.5s
    shifted_starts = [max(0.0, n["start_ms"] - shift_ms) for n in notes]
    max_start = max(shifted_starts)

    # Detect compound meter (6/8, 9/8, 12/8) or predominant triplet onsets
    is_compound_ts = any(ts.get("num", 4) >= 6 and ts.get("num", 4) % 3 == 0 and ts.get("den", 4) == 8 for ts in ts_list)
    raw_beat_ms = 60000.0 / float(raw_base_bpm)
    unique_onsets: list[float] = []
    for t in sorted(shifted_starts):
        if not unique_onsets or t - unique_onsets[-1] >= 10.0:
            unique_onsets.append(t)

    triplet_hits = 0
    sixteenth_hits = 0
    for t in unique_onsets:
        frac = (t / raw_beat_ms) % 1.0
        if abs(frac - 1.0 / 3.0) < 0.055 or abs(frac - 2.0 / 3.0) < 0.055:
            triplet_hits += 1
        elif abs(frac - 0.25) < 0.055 or abs(frac - 0.75) < 0.055:
            sixteenth_hits += 1
    has_triplet_feel = triplet_hits >= 6 and triplet_hits > sixteenth_hits * 1.35

    candidate_bpms: list[int] = [raw_base_bpm]
    seen_bpms: set[int] = {raw_base_bpm}

    def _add_candidate(b: int) -> None:
        if b not in seen_bpms:
            seen_bpms.add(b)
            candidate_bpms.append(b)

    def _add_triplet_variant(b: int) -> None:
        scaled = int(round(b * 1.5)) if b * 1.5 <= 330 else int(round(b * 0.75))
        _add_candidate(max(84, min(330, scaled)))

    if is_compound_ts or has_triplet_feel:
        _add_triplet_variant(raw_base_bpm)

    if len(tl) > 1:
        seg_weights: dict[int, float] = {}
        for i, seg in enumerate(tl):
            next_ms = tl[i + 1]["ms"] if i + 1 < len(tl) else (max_start + shift_ms + 500.0)
            dur = max(1.0, next_ms - seg["ms"])
            nb = normalize_base_bpm(60_000_000.0 / max(1.0, float(seg["us_per_beat"])))
            seg_weights[nb] = seg_weights.get(nb, 0.0) + dur
        for nb, _ in sorted(seg_weights.items(), key=lambda kv: -kv[1])[:3]:
            _add_candidate(nb)
            _add_triplet_variant(nb)

    is_multi_tempo = len(tl) > 1

    def _build_candidate(cand_bpm: int) -> dict[str, Any]:
        beat_ms = 60000.0 / float(cand_bpm)
        total_beats = max(1, int(math.ceil((max_start + beat_ms * 0.5) / beat_ms)) + 1)
        onsets_by_beat: list[list[float]] = [[] for _ in range(total_beats)]
        for t in shifted_starts:
            b_idx = min(total_beats - 1, int(t // beat_ms))
            onsets_by_beat[b_idx].append(t - b_idx * beat_ms)

        column_tempos: list[int] = []
        col_times_ms: list[float] = []
        cursor_ms = 0.0

        for b_idx in range(total_beats):
            local_onsets = onsets_by_beat[b_idx]
            chosen_tc = 0
            if local_onsets:
                local_tol = tol_ms
                local_min_sub = min_substep_ms
                if is_multi_tempo:
                    local_bpm = _lookup_local_bpm(tl, cursor_ms + shift_ms, float(cand_bpm))
                    local_beat_ms = 60000.0 / local_bpm
                    if abs(local_bpm - cand_bpm) / float(cand_bpm) > 0.05:
                        local_tol = min(tol_ms, max(8.0, local_beat_ms * 0.045))
                        local_min_sub = min(min_substep_ms, 30.0)

                best_tc = 0
                best_max_err = float("inf")
                for tc, div in enumerate(TEMPO_DIVISORS):
                    step = beat_ms / div
                    if tc > 0 and step < local_min_sub:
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
                    if max_err <= local_tol:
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

        col_times_ms.append(cursor_ms)
        num_cols = len(column_tempos)

        errors_ms: list[float] = []
        for t_start in shifted_starts:
            pos = bisect.bisect_left(col_times_ms, t_start, 0, num_cols)
            if pos <= 0:
                col = 0
            elif pos >= num_cols:
                col = num_cols - 1
            else:
                col = pos - 1 if abs(t_start - col_times_ms[pos - 1]) <= abs(col_times_ms[pos] - t_start) else pos
            errors_ms.append(abs(t_start - col_times_ms[col]))

        errors_ms.sort()
        mean_err = sum(errors_ms) / max(1, len(errors_ms))
        median_err = errors_ms[len(errors_ms) // 2] if errors_ms else 0.0
        p95_err = errors_ms[min(len(errors_ms) - 1, int(len(errors_ms) * 0.95))] if errors_ms else 0.0
        score = mean_err + 0.35 * p95_err + 0.0004 * num_cols
        return {
            "bpm": cand_bpm,
            "column_tempos": column_tempos,
            "col_times_ms": col_times_ms,
            "num_cols": num_cols,
            "median_err": median_err,
            "p95_err": p95_err,
            "score": score,
        }

    best = _build_candidate(raw_base_bpm)
    if len(candidate_bpms) > 1:
        margin = 0.3 if has_triplet_feel else 1.0
        for cand_bpm in candidate_bpms[1:]:
            cand = _build_candidate(cand_bpm)
            if cand["score"] + margin < best["score"]:
                best = cand

    base_bpm = best["bpm"]
    column_tempos = best["column_tempos"]
    col_times_ms = best["col_times_ms"]
    num_cols = best["num_cols"]

    quantized_notes: list[dict[str, Any]] = []
    for i, n in enumerate(notes):
        t_start = shifted_starts[i]
        t_end = max(t_start + 40.0, n["end_ms"] - shift_ms)

        pos = bisect.bisect_left(col_times_ms, t_start, 0, num_cols)
        if pos <= 0:
            col = 0
        elif pos >= num_cols:
            col = num_cols - 1
        else:
            col = pos - 1 if abs(t_start - col_times_ms[pos - 1]) <= abs(col_times_ms[pos] - t_start) else pos

        err = abs(t_start - col_times_ms[col])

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

    return {
        "bpm": base_bpm,
        "column_tempos": column_tempos,
        "col_times_ms": col_times_ms,
        "leading_trim_ms": round(shift_ms, 2),
        "quantized_notes": quantized_notes,
        "median_error_ms": round(best["median_err"], 2),
        "p95_error_ms": round(best["p95_err"], 2),
        "is_triplet_grid": bool(base_bpm != raw_base_bpm and (is_compound_ts or has_triplet_feel)),
    }
