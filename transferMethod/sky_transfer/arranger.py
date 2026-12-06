"""Harmonic Voice Analyzer & 3-Mode Optimal Skysheet Arranger (Free Pitch, 1 Pitch, Solo 15-Key).

100% Python standard library. Reuses physical specs & RMS gain staging from `struct/instruments.py`.
"""

from __future__ import annotations

import math
import re
import sys
from pathlib import Path
from typing import Any

_STRUCT_DIR = str(Path(__file__).resolve().parent.parent / "struct")
if _STRUCT_DIR not in sys.path:
    sys.path.insert(0, _STRUCT_DIR)

import instruments as inst_lib  # noqa: E402

ICONS = ("border", "line", "circle")
VITERBI_SHIFTS = (-36, -24, -12, 0, 12, 24, 36)

BOWED_FALLBACK_LADDER = ("Contrabass", "Cello", "Violin", "WinterPiano", "SFX_ChimeSynth", "SFX_BassSynth")
WIND_VOCAL_FALLBACK_LADDER = ("Contrabass", "Horn", "Saxophone", "Flute", "WinterPiano", "SFX_ChimeSynth", "SFX_BassSynth")
PLUCKED_KEY_FALLBACK_LADDER = ("Contrabass", "Harp", "GrandPiano", "WinterPiano", "SFX_ChimeSynth", "SFX_BassSynth")

BOWED_INST_SET = frozenset({"Violin", "Cello"})
WIND_VOCAL_INST_SET = frozenset(
    {
        "Flute",
        "TransverseFlute",
        "Panflute",
        "Ocarina",
        "MantaOcarina",
        "Aurora",
        "Aurora_Eh",
        "Aurora_Oo",
        "Aurora_Dyn",
        "Trumpet",
        "Horn",
        "Saxophone",
        "Harmonica",
        "KrillHorn",
        "LightGuitar",
    }
)

LEAD_NAME_RE = re.compile(r"melody|lead|vocal|voice|main|solo|right\s*hand|\brh\b|soprano|flute|violin", re.IGNORECASE)
ACCOMP_NAME_RE = re.compile(r"bass|left\s*hand|\blh\b|chord|accomp|pad|drum|perc", re.IGNORECASE)


def _get_timbre_family(inst_id: str) -> str:
    if inst_id in BOWED_INST_SET:
        return "bowed"
    if inst_id in WIND_VOCAL_INST_SET:
        return "wind"
    return "plucked"


def _get_fallback_ladder(inst_id: str) -> tuple[str, ...]:
    fam = _get_timbre_family(inst_id)
    if fam == "bowed":
        return BOWED_FALLBACK_LADDER
    if fam == "wind":
        return WIND_VOCAL_FALLBACK_LADDER
    return PLUCKED_KEY_FALLBACK_LADDER


def _choose_lower_hand_instrument(upper_inst_id: str, low_median_midi: int) -> str:
    fam = _get_timbre_family(upper_inst_id)
    if fam == "bowed":
        return "Contrabass" if low_median_midi < 42 else "Cello"
    if fam == "wind":
        if low_median_midi < 42:
            return "Contrabass"
        return "Horn" if low_median_midi < 54 else "Saxophone"
    if low_median_midi < 44:
        return "Contrabass"
    if upper_inst_id == "WinterPiano":
        return "GrandPiano"
    if upper_inst_id == "Harp" and low_median_midi < 50:
        return "Contrabass"
    return "Harp"


def map_gm_drum_to_sky_key(midi: int, key_count: int = 8) -> tuple[int, int]:
    """Semantic GM Channel 10 percussion mapper -> `(sky_key_idx, priority)`.

    Priority: Kick (4) > Snare/Crash/Ride (3) > Tom/Clap/Bongo (2) > Hi-Hat/Shaker (1).
    """
    m = int(round(midi))
    if m in (35, 36):
        k8, priority = 0, 4
    elif m in (41, 43, 45):
        k8, priority = 1, 2
    elif m in (38, 40):
        k8, priority = 2, 3
    elif m in (37, 39):
        k8, priority = 3, 2
    elif m in (47, 48):
        k8, priority = 4, 2
    elif m in (42, 44, 69, 70, 82):
        k8, priority = 5, 1
    elif m == 50 or 60 <= m <= 66:
        k8, priority = 6, 2
    elif m in (46, 49) or 51 <= m <= 59:
        k8, priority = 7, 3
    else:
        k8, priority = (1, 3, 4, 6)[m % 4], 1

    if key_count <= 4:
        key_idx = min(key_count - 1, k8 // 2)
    elif key_count == 6:
        key_idx = (0, 1, 2, 3, 4, 5, 4, 5)[k8]
    elif key_count < 8:
        key_idx = min(key_count - 1, (k8 * key_count) // 8)
    else:
        key_idx = min(key_count - 1, k8)
    return key_idx, priority


def _build_percussion_entries(tnotes: list[dict[str, Any]], spec: dict[str, Any]) -> list[list[int]]:
    by_col: dict[int, dict[int, tuple[int, int, int]]] = {}
    for n in tnotes:
        k_idx, prio = map_gm_drum_to_sky_key(n["midi"], spec["key_count"])
        vel = int(n.get("velocity", 80))
        col_map = by_col.setdefault(n["col"], {})
        prev = col_map.get(k_idx)
        if prev is None or prio > prev[1] or (prio == prev[1] and vel > prev[2]):
            col_map[k_idx] = (k_idx, prio, vel)

    raw_entries: list[tuple[int, int, int, bool]] = []
    for col, col_map in by_col.items():
        picked = sorted(col_map.values(), key=lambda item: (-item[1], -item[2], item[0]))[:2]
        for k_idx, _, _ in picked:
            raw_entries.append((col, inst_lib.sky_key_to_midi(k_idx, spec["id"], 0), 1, False))
    return _dedup_and_trim_overlaps(raw_entries, False)


def resolve_grace_note_collisions(
    q_notes: list[dict[str, Any]],
    col_times_ms: list[float],
) -> tuple[list[dict[str, Any]], int]:
    """Pillar 4a: Prevent short ornamental grace notes (<85ms, 12-65ms before principal 1-2 semi away)
    from collapsing onto the same column as the principal note."""
    if len(q_notes) < 2:
        return q_notes, 0

    by_track: dict[str, list[dict[str, Any]]] = {}
    for n in q_notes:
        by_track.setdefault(n["track_id"], []).append(n)

    dropped_ids: set[int] = set()
    resolved = 0

    for tnotes in by_track.values():
        if len(tnotes) < 2 or tnotes[0].get("channel") == 9:
            continue
        tnotes_sorted = sorted(tnotes, key=lambda x: (x["start_ms"], x["midi"]))
        occupied = {(n["col"], n["midi"]) for n in tnotes_sorted}

        for i, g in enumerate(tnotes_sorted):
            physical_dur = float(g.get("key_dur_ms", g.get("dur_ms", 100.0)))
            if physical_dur >= 85.0:
                continue
            collided = False
            for j in range(i + 1, len(tnotes_sorted)):
                p = tnotes_sorted[j]
                dt = p["start_ms"] - g["start_ms"]
                if dt > 65.0:
                    break
                if dt >= 12.0 and p["col"] == g["col"] and abs(p["midi"] - g["midi"]) in (1, 2):
                    collided = True
                    break
            if not collided:
                continue

            prev_col = g["col"] - 1
            can_nudge = (
                prev_col >= 0
                and g["col"] < len(col_times_ms)
                and (col_times_ms[g["col"]] - col_times_ms[prev_col]) <= 95.0
                and (prev_col, g["midi"]) not in occupied
            )
            if can_nudge:
                occupied.discard((g["col"], g["midi"]))
                g["col"] = prev_col
                g["hold_cols"] = 1
                g["quant_ms"] = col_times_ms[prev_col]
                occupied.add((prev_col, g["midi"]))
            else:
                dropped_ids.add(id(g))
            resolved += 1

    if not dropped_ids:
        return q_notes, resolved
    return [n for n in q_notes if id(n) not in dropped_ids], resolved


def _sign(x: float) -> int:
    if x > 0:
        return 1
    if x < 0:
        return -1
    return 0


def assign_voice_roles(
    q_notes: list[dict[str, Any]],
    track_meta: dict[str, dict[str, Any]] | None = None,
) -> tuple[dict[int, set[int]], dict[int, list[int]]]:
    """Tag each quantized note with `role` (`melody|bass|inner|percussion`) using lead-track contour priority."""
    pitched: list[dict[str, Any]] = []
    by_track: dict[str, list[dict[str, Any]]] = {}
    all_cols: set[int] = set()
    min_ms = float("inf")
    max_ms = 0.0

    for n in q_notes:
        all_cols.add(n["col"])
        qms = float(n.get("quant_ms", 0.0))
        if qms < min_ms:
            min_ms = qms
        if qms > max_ms:
            max_ms = qms
        if n.get("channel") != 9:
            pitched.append(n)
            by_track.setdefault(n["track_id"], []).append(n)

    if pitched:
        sorted_m = sorted(n["midi"] for n in pitched)
        median_midi = sorted_m[len(sorted_m) // 2]
    else:
        median_midi = 60

    song_span_ms = max(1.0, max_ms - (min_ms if min_ms < float("inf") else 0.0))
    total_song_cols = max(1, len(all_cols))

    # Pillar 3a: Lead-track scoring so melody follows the true vocal/lead contour
    primary_lead_tid: str | None = None
    if len(by_track) >= 2:
        scores: list[tuple[float, int, str]] = []
        for tid, tnotes in by_track.items():
            col_counts: dict[int, int] = {}
            midis: list[int] = []
            t_min = float("inf")
            t_max = 0.0
            for n in tnotes:
                col_counts[n["col"]] = col_counts.get(n["col"], 0) + 1
                midis.append(n["midi"])
                qms = float(n.get("quant_ms", 0.0))
                if qms < t_min:
                    t_min = qms
                if qms > t_max:
                    t_max = qms
            midis.sort()
            t_med = midis[len(midis) // 2]
            mono_cols = sum(1 for c in col_counts.values() if c == 1)
            mono_ratio = mono_cols / max(1, len(col_counts))
            span_ratio = min(1.0, (t_max - t_min) / song_span_ms)
            density_bonus = min(1.0, len(col_counts) / total_song_cols)
            if 55 <= t_med <= 86:
                reg_score = 1.2
            elif t_med > 88:
                reg_score = -0.8
            elif t_med < 50:
                reg_score = -1.0
            else:
                reg_score = 0.0

            name_bonus = 0.0
            gm_bonus = 0.0
            meta = track_meta.get(tid) if isinstance(track_meta, dict) else None
            if meta:
                tname = str(meta.get("name") or "")
                if LEAD_NAME_RE.search(tname):
                    name_bonus = 1.4
                elif ACCOMP_NAME_RE.search(tname):
                    name_bonus = -1.0
                prog = int(meta.get("program", 0))
                if (40 <= prog <= 41) or (52 <= prog <= 54) or prog == 56 or (64 <= prog <= 81):
                    gm_bonus = 0.6
                elif 32 <= prog <= 39:
                    gm_bonus = -1.2
            score = mono_ratio * 1.4 + span_ratio * 0.8 + density_bonus * 0.6 + reg_score + name_bonus + gm_bonus
            scores.append((score, len(tnotes), tid))
        scores.sort(key=lambda item: -item[0])
        if len(scores) >= 2 and scores[0][0] >= 1.5 and (scores[0][0] - scores[1][0]) >= 0.35 and scores[0][1] >= 8:
            primary_lead_tid = scores[0][2]

    by_col: dict[int, list[dict[str, Any]]] = {}
    for n in q_notes:
        by_col.setdefault(n["col"], []).append(n)

    chord_pcs_by_col: dict[int, set[int]] = {}
    ref_midis_by_col: dict[int, list[int]] = {}

    for col, bucket in by_col.items():
        p_notes = [n for n in bucket if n.get("channel") != 9]
        for n in bucket:
            if n.get("channel") == 9:
                n["role"] = "percussion"
            else:
                n["role"] = "inner"

        if not p_notes:
            continue

        top_note = max(p_notes, key=lambda x: (x["midi"], x.get("velocity", 80)))
        lead_top = None
        if primary_lead_tid is not None:
            lead_cands = [n for n in p_notes if n["track_id"] == primary_lead_tid]
            if lead_cands:
                lead_top = max(lead_cands, key=lambda x: (x["midi"], x.get("velocity", 80)))

        mel_note = lead_top if (lead_top is not None and (top_note["midi"] - lead_top["midi"] <= 19 or top_note["midi"] > 88)) else top_note
        mel_note["role"] = "melody"

        low_note = min(p_notes, key=lambda x: (x["midi"], -x.get("velocity", 80)))
        if low_note is not mel_note and low_note["midi"] <= median_midi + 2:
            low_note["role"] = "bass"

        pcs = {n["midi"] % 12 for n in p_notes}
        refs = [mel_note["midi"]]
        if low_note is not mel_note:
            refs.append(low_note["midi"])
        chord_pcs_by_col[col] = pcs
        ref_midis_by_col[col] = refs

    return chord_pcs_by_col, ref_midis_by_col


def select_weighted_root_pitch(
    q_notes: list[dict[str, Any]],
    key_signatures: list[dict[str, Any]] | None = None,
) -> tuple[str, int, float]:
    """Pillar 3b: Krumhansl–Cadence Key Finder with relative minor & harmonic minor awareness."""
    role_w = {"melody": 3.2, "bass": 2.2, "inner": 1.0}
    pitched = [n for n in q_notes if n.get("channel") != 9]
    if not pitched:
        return "C", 0, 100.0

    max_end_ms = max(float(n.get("quant_ms", 0.0)) + float(n.get("dur_ms", 120.0)) for n in pitched)
    cadence_start_ms = max_end_ms * 0.88

    weights: list[float] = []
    total_w = 0.0
    for n in pitched:
        dur_factor = math.sqrt(max(60.0, min(1600.0, float(n.get("dur_ms", 250.0)))) / 250.0)
        vel_factor = 0.5 + 0.5 * (float(n.get("velocity", 80)) / 127.0)
        w = role_w.get(n.get("role", "inner"), 1.0) * dur_factor * vel_factor
        weights.append(w)
        total_w += w

    ks_semi = key_signatures[0]["major_semi"] if key_signatures else None

    rel_minor_cadence = [False] * 12
    for n in pitched:
        if float(n.get("quant_ms", 0.0)) < cadence_start_ms:
            continue
        if n.get("role") not in ("bass", "melody"):
            continue
        rel_major_root = ((n["midi"] % 12) + 3) % 12
        rel_minor_cadence[rel_major_root] = True

    best_semi = 0
    best_music_score = -1.0
    best_in_scale_w = 0.0

    for p in range(12):
        in_scale_w = 0.0
        music_score = 0.0
        has_rel_cad = rel_minor_cadence[p]
        for n, w in zip(pitched, weights):
            deg = (n["midi"] - p) % 12
            if deg in inst_lib.DIATONIC_PCS:
                in_scale_w += w
                music_score += w
                if deg in (0, 9):
                    music_score += 0.16 * w
                elif deg in (7, 4):
                    music_score += 0.07 * w
                if float(n.get("quant_ms", 0.0)) >= cadence_start_ms and n.get("role") in ("bass", "melody"):
                    if deg in (0, 9):
                        music_score += 0.85 * w
            elif deg == 8 and has_rel_cad:
                music_score += 0.35 * w

        if ks_semi is not None and p == ks_semi:
            music_score *= 1.025

        if music_score > best_music_score:
            best_music_score = music_score
            best_semi = p
            best_in_scale_w = in_scale_w

    pct = round((best_in_scale_w / max(1e-9, total_w)) * 100.0, 1)
    return inst_lib.PITCH_NAMES[best_semi], best_semi, pct


def viterbi_phrase_octave_shifts(
    track_notes: list[dict[str, Any]],
    inst_low: int,
    inst_high: int,
    phrase_gap_ms: float = 250.0,
) -> tuple[dict[int, int], int]:
    """Compute smooth phrase-level octave shifts via Viterbi dynamic programming.

    Returns `(shift_by_note_id, num_phrases_shifted)`.
    """
    if not track_notes:
        return {}, 0

    ordered = sorted(enumerate(track_notes), key=lambda item: (item[1]["quant_ms"], item[1]["midi"]))
    phrases: list[list[tuple[int, dict[str, Any]]]] = []
    cur_phrase: list[tuple[int, dict[str, Any]]] = []
    prev_end_ms = -1e9

    for orig_idx, note in ordered:
        if cur_phrase and (note["quant_ms"] - prev_end_ms) >= phrase_gap_ms:
            phrases.append(cur_phrase)
            cur_phrase = []
        cur_phrase.append((orig_idx, note))
        note_end = note["quant_ms"] + note.get("dur_ms", 120.0)
        if note_end > prev_end_ms:
            prev_end_ms = note_end
    if cur_phrase:
        phrases.append(cur_phrase)

    center = 0.5 * (inst_low + inst_high)
    n_states = len(VITERBI_SHIFTS)
    n_phrases = len(phrases)
    dp = [[0.0] * n_states for _ in range(n_phrases)]
    back = [[0] * n_states for _ in range(n_phrases)]

    def phrase_cost(phrase: list[tuple[int, dict[str, Any]]], shift: int) -> float:
        cost = 2.5 * abs(shift) / 12.0
        for _, n in phrase:
            m = n["midi"] + shift
            role = n.get("role", "inner")
            w = 3.0 if role == "melody" else (2.0 if role == "bass" else 1.0)
            if m < inst_low:
                cost += w * (40.0 + 4.0 * (inst_low - m))
            elif m > inst_high:
                cost += w * (40.0 + 4.0 * (m - inst_high))
            cost += 0.12 * abs(m - center)
        return cost

    for si, sh in enumerate(VITERBI_SHIFTS):
        dp[0][si] = phrase_cost(phrases[0], sh)

    for pi in range(1, n_phrases):
        for si, sh in enumerate(VITERBI_SHIFTS):
            em = phrase_cost(phrases[pi], sh)
            best_prev_cost = float("inf")
            best_prev_idx = 0
            for psi, psh in enumerate(VITERBI_SHIFTS):
                trans = 25.0 * abs(sh - psh) / 12.0
                cand = dp[pi - 1][psi] + trans
                if cand < best_prev_cost:
                    best_prev_cost = cand
                    best_prev_idx = psi
            dp[pi][si] = em + best_prev_cost
            back[pi][si] = best_prev_idx

    best_last = min(range(n_states), key=lambda si: dp[-1][si])
    chosen_states = [0] * n_phrases
    chosen_states[-1] = best_last
    for pi in range(n_phrases - 1, 0, -1):
        chosen_states[pi - 1] = back[pi][chosen_states[pi]]

    shift_by_idx: dict[int, int] = {}
    shifted_phrases = 0
    for pi, phrase in enumerate(phrases):
        sh = VITERBI_SHIFTS[chosen_states[pi]]
        if sh != 0:
            shifted_phrases += 1
        for orig_idx, _ in phrase:
            shift_by_idx[orig_idx] = sh
    return shift_by_idx, shifted_phrases


def _resolve_accidental(
    shifted_midi: int,
    spec: dict[str, Any],
    pitch_semi: int,
    role: str,
    dur_ms: float,
    ref_midis: list[int],
    chord_pcs: set[int],
    prev_mel_orig: int | None,
    prev_mel_mapped: int | None,
    melody_ceiling: int | None = None,
) -> tuple[int, int, bool, bool] | None:
    """Resolve MIDI note to `(key_idx, actual_midi, was_accidental, clash_avoided)` or `None` if dropped."""
    best_k, err = inst_lib.midi_to_sky_key(shifted_midi, spec["id"], pitch_semitone=pitch_semi)
    eff_pitch = pitch_semi if spec["pitched"] else 0
    base = spec["base_midi"] + eff_pitch
    offsets = spec["offsets"]
    if err == 0 or not spec["pitched"]:
        return best_k, int(base + offsets[best_k]), False, False

    naive_midi = int(base + offsets[best_k])
    naive_clashes = any(abs(naive_midi - r) in (1, 13) for r in ref_midis if r != shifted_midi)

    candidates: list[int] = []
    for k, off in enumerate(offsets):
        actual = base + off
        if abs(actual - shifted_midi) <= 4 or k == best_k:
            candidates.append(k)

    best_choice = best_k
    best_cost = float("inf")
    for k in candidates:
        actual = int(base + offsets[k])
        cost = 18.0 * abs(actual - shifted_midi)
        if any(abs(actual - r) in (1, 13) for r in ref_midis if r != shifted_midi):
            cost += 1000.0
        if role == "inner":
            if any(abs(actual - r) == 11 for r in ref_midis):
                cost += 80.0
            if melody_ceiling is not None and actual > melody_ceiling:
                cost += 260.0
        if role == "melody" and prev_mel_orig is not None and prev_mel_mapped is not None:
            orig_dir = _sign(shifted_midi - prev_mel_orig)
            mapped_dir = _sign(actual - prev_mel_mapped)
            if orig_dir != 0 and mapped_dir != orig_dir:
                cost += 180.0
        if (actual % 12) in chord_pcs:
            cost -= 60.0
        if cost < best_cost:
            best_cost = cost
            best_choice = k

    # Drop short dissonant inner passing tones that still severely clash
    if role == "inner" and dur_ms < 120.0 and best_cost >= 500.0:
        return None

    chosen_midi = int(base + offsets[best_choice])
    chosen_clashes = any(abs(chosen_midi - r) in (1, 13) for r in ref_midis if r != shifted_midi)
    clash_avoided = bool(naive_clashes and not chosen_clashes)
    return best_choice, chosen_midi, True, clash_avoided


def _make_track_obj(
    inst_id: str,
    pitch_str: str,
    alias: str,
    icon: str,
    volume: int,
    notes: list[list[int]],
) -> dict[str, Any]:
    inst: dict[str, Any] = {
        "name": inst_id,
        "volume": int(max(25, min(100, volume))),
        "pitch": pitch_str,
        "visible": True,
        "icon": icon,
        "alias": alias,
        "muted": False,
        "reverbOverride": False,
        "solo": False,
    }
    if inst_id == "Aurora_Eh":
        inst["name"] = "Aurora"
        inst["settings"] = {"variant": "eh"}
    elif inst_id == "Aurora_Oo":
        inst["name"] = "Aurora"
        inst["settings"] = {"variant": "oo"}
    elif inst_id == "Aurora":
        inst["settings"] = {"variant": "ah"}
    return {"instrument": inst, "notes": notes}


def _dedup_and_trim_overlaps(
    raw_entries: list[tuple[int, int, int, bool]],
    sustainable: bool,
) -> list[list[int]]:
    """Deduplicate `(col, midi)` pairs, prevent same-key re-strike overlaps, and cap concurrent CC64 pedal holds."""
    by_col_key: dict[tuple[int, int], list[Any]] = {}
    for col, midi, hold, pedal_ext in raw_entries:
        key_id = (col, midi)
        prev = by_col_key.get(key_id)
        if prev is None or hold > prev[2]:
            by_col_key[key_id] = [col, midi, hold, bool(pedal_ext)]
        elif hold == prev[2] and not pedal_ext:
            prev[3] = False

    by_midi: dict[int, list[list[Any]]] = {}
    for item in by_col_key.values():
        by_midi.setdefault(item[1], []).append(item)

    trimmed: list[list[Any]] = []
    for midi, items in by_midi.items():
        items.sort(key=lambda x: x[0])
        for i, it in enumerate(items):
            col, _m, hold, pedal_ext = it
            eff_hold = hold if sustainable else 1
            if sustainable and i + 1 < len(items):
                next_col = items[i + 1][0]
                eff_hold = max(1, min(eff_hold, next_col - col))
            trimmed.append([col, midi, eff_hold, pedal_ext])

    # Pillar 5c: Cap concurrent pedal-extended holds on sustained instruments to <= 2
    if sustainable and len(trimmed) > 2:
        trimmed.sort(key=lambda x: (x[0], x[1]))
        active_pedal: list[list[Any]] = []
        idx = 0
        n_tr = len(trimmed)
        while idx < n_tr:
            col = trimmed[idx][0]
            col_start = idx
            while idx < n_tr and trimmed[idx][0] == col:
                idx += 1
            active_pedal = [ev for ev in active_pedal if ev[0] + ev[2] > col]
            new_pedal = [trimmed[j] for j in range(col_start, idx) if trimmed[j][3] and trimmed[j][2] > 1]
            if new_pedal or len(active_pedal) > 2:
                overflow = (len(active_pedal) + len(new_pedal)) - 2
                if overflow > 0 and active_pedal:
                    active_pedal.sort(key=lambda ev: ev[0])
                    to_cut = min(overflow, len(active_pedal))
                    for c in range(to_cut):
                        old_ev = active_pedal[c]
                        old_ev[2] = max(1, col - old_ev[0])
                    active_pedal = active_pedal[to_cut:]
                active_pedal.extend(new_pedal)
                if len(active_pedal) > 2:
                    active_pedal.sort(key=lambda ev: (-ev[2], -ev[1]))
                    for c in range(2, len(active_pedal)):
                        active_pedal[c][2] = 1
                    active_pedal = active_pedal[:2]

    out = [[ev[0], ev[1], ev[2]] if ev[2] > 1 else [ev[0], ev[1]] for ev in trimmed]
    out.sort(key=lambda x: (x[0], x[1]))
    return out


def _split_bimanual_track_if_needed(
    tid: str,
    tnotes: list[dict[str, Any]],
    spec: dict[str, Any],
    meta: dict[str, Any],
    alias_base: str,
    has_override: bool,
    slack: int | float,
    allow_arpeggio_split: bool = False,
) -> list[dict[str, Any]]:
    """Pillar 2: Split wide single-track Piano/keyboard MIDIs into RH + LH via inertia-smoothed pivot."""
    single = [{"tid": tid, "spec": spec, "notes": tnotes, "alias": alias_base, "split": False}]
    if has_override or slack <= 0 or not spec["pitched"] or meta.get("channel") == 9 or len(tnotes) < 24:
        return single

    sorted_midis = sorted(n["midi"] for n in tnotes)
    p05 = sorted_midis[int(len(sorted_midis) * 0.05)]
    p95 = sorted_midis[min(len(sorted_midis) - 1, int(len(sorted_midis) * 0.95))]
    if p95 - p05 < (25 if allow_arpeggio_split else 26):
        return single

    by_col: dict[int, list[dict[str, Any]]] = {}
    for n in tnotes:
        by_col.setdefault(n["col"], []).append(n)
    cols_sorted = sorted(by_col.keys())
    wide_clusters = 0
    for c in cols_sorted:
        cl = by_col[c]
        if len(cl) >= 2 and (max(n["midi"] for n in cl) - min(n["midi"] for n in cl)) >= 12:
            wide_clusters += 1
    if not allow_arpeggio_split and wide_clusters < max(3, int(math.ceil(len(cols_sorted) * 0.12))):
        return single

    median_midi = sorted_midis[len(sorted_midis) // 2]
    pivot = float(max(54, min(61, median_midi)))
    upper_notes: list[dict[str, Any]] = []
    lower_notes: list[dict[str, Any]] = []

    for c in cols_sorted:
        cl = sorted(by_col[c], key=lambda x: x["midi"])
        span = cl[-1]["midi"] - cl[0]["midi"]
        if len(cl) >= 2 and span >= 12:
            best_gap_idx = 0
            best_sc = -1e9
            best_mid = pivot
            for j in range(len(cl) - 1):
                gap = cl[j + 1]["midi"] - cl[j]["midi"]
                mid = 0.5 * (cl[j]["midi"] + cl[j + 1]["midi"])
                sc = gap - 0.35 * abs(mid - pivot)
                if sc > best_sc:
                    best_sc = sc
                    best_gap_idx = j
                    best_mid = mid
            lower_notes.extend(cl[: best_gap_idx + 1])
            upper_notes.extend(cl[best_gap_idx + 1 :])
            pivot = max(52.0, min(64.0, 0.82 * pivot + 0.18 * best_mid))
        else:
            cl_mid = 0.5 * (cl[0]["midi"] + cl[-1]["midi"])
            if cl_mid <= pivot:
                lower_notes.extend(cl)
            else:
                upper_notes.extend(cl)

    if len(upper_notes) < 6 or len(lower_notes) < 6:
        return single

    low_sorted = sorted(n["midi"] for n in lower_notes)
    low_med = low_sorted[len(low_sorted) // 2]
    lower_inst_id = _choose_lower_hand_instrument(spec["id"], low_med)
    lower_spec = inst_lib.resolve_instrument_spec(lower_inst_id)
    return [
        {"tid": f"{tid}:RH", "spec": spec, "notes": upper_notes, "alias": f"{alias_base} (RH)", "split": True},
        {"tid": f"{tid}:LH", "spec": lower_spec, "notes": lower_notes, "alias": f"{alias_base} (LH)", "split": True},
    ]


def _solve_free_pitch_for_group(
    group_notes: list[dict[str, Any]],
    preferred_inst: str,
    alias_base: str,
    vol_scale: float,
    auto_balance: bool,
    max_layers_budget: int | float,
    unlimited: bool = False,
) -> list[dict[str, Any]]:
    """Exact Chromatic Set-Cover assigning notes to minimal timbre-coherent `(inst_id, pitch_name)` layers."""
    pref_spec = inst_lib.resolve_instrument_spec(preferred_inst)
    cand_insts = [pref_spec["id"]]
    for reg_id in _get_fallback_ladder(pref_spec["id"]):
        if reg_id not in cand_insts:
            cand_insts.append(reg_id)

    normalized_notes: list[tuple[int, dict[str, Any]]] = []
    for n in group_notes:
        m = int(n["midi"])
        while m < 24:
            m += 12
        while m > 107:
            m -= 12
        normalized_notes.append((m, n))

    candidates: list[tuple[str, int, frozenset[int], bool]] = []
    for inst_id in cand_insts:
        sp = inst_lib.resolve_instrument_spec(inst_id)
        if not sp["pitched"]:
            continue
        is_pref = inst_id == pref_spec["id"]
        for p in range(12):
            mset = frozenset(sp["base_midi"] + p + off for off in sp["offsets"])
            candidates.append((inst_id, p, mset, is_pref))

    uncovered = list(range(len(normalized_notes)))
    chosen_layers: list[tuple[str, int, list[tuple[int, dict[str, Any]]]]] = []

    while uncovered and len(chosen_layers) < max(1, max_layers_budget):
        uncovered_midis: dict[int, int] = {}
        for idx in uncovered:
            m = normalized_notes[idx][0]
            uncovered_midis[m] = uncovered_midis.get(m, 0) + 1

        best_cand = None
        best_score = -1.0
        for inst_id, p, mset, is_pref in candidates:
            cov = sum(cnt for m, cnt in uncovered_midis.items() if m in mset)
            if cov == 0:
                continue
            # Pillar 5a: 2.6x preferred timbre preference keeps timbre cohesive across chromatic splits
            score = cov * (2.6 if is_pref else 1.0) + (0.05 if p == 0 else 0.0)
            if score > best_score:
                best_score = score
                best_cand = (inst_id, p, mset)

        if best_cand is None:
            break

        inst_id, p, mset = best_cand
        assigned: list[tuple[int, dict[str, Any]]] = []
        still_uncovered: list[int] = []
        for idx in uncovered:
            m, note = normalized_notes[idx]
            if m in mset:
                assigned.append((m, note))
            else:
                still_uncovered.append(idx)
        chosen_layers.append((inst_id, p, assigned))
        uncovered = still_uncovered

    # Prune 1-2 stray non-melody micro-layers on sizable tracks (skipped in unlimited mode)
    min_micro = max(2, int(len(normalized_notes) * 0.005))
    if not unlimited and len(chosen_layers) > 1 and len(normalized_notes) >= 40:
        pruned = [
            layer
            for idx, layer in enumerate(chosen_layers)
            if idx == 0 or len(layer[2]) > min_micro or any(n.get("role") == "melody" for _, n in layer[2])
        ]
        if pruned:
            chosen_layers = pruned

    tracks_built: list[dict[str, Any]] = []
    for li, (inst_id, p, assigned) in enumerate(chosen_layers):
        sp = inst_lib.resolve_instrument_spec(inst_id)
        pitch_name = inst_lib.PITCH_NAMES[p]
        base_vol = inst_lib.recommend_volume(inst_id) if auto_balance else 90
        has_mel = any(n.get("role") == "melody" for _, n in assigned)
        vol = int(round((base_vol + (6 if has_mel else 0)) * vol_scale))
        raw_entries = [
            (n["col"], m, n["hold_cols"], bool(n.get("pedal_extended", False)))
            for m, n in assigned
        ]
        clean_notes = _dedup_and_trim_overlaps(raw_entries, sp["sustain"])
        if not clean_notes:
            continue
        alias = f"{alias_base} [{pitch_name}]" if len(chosen_layers) > 1 else alias_base
        tracks_built.append(
            _make_track_obj(inst_id, pitch_name, alias, ICONS[li % len(ICONS)], vol, clean_notes)
        )
    return tracks_built


def arrange_quantized_midi(
    parsed_midi: dict[str, Any],
    grid: dict[str, Any],
    mode: str = "1pitch",
    root_pitch_override: str | None = None,
    solo_instrument: str = "GrandPiano",
    max_polyphony: int = 3,
    soft_forte: bool = False,
    velocity_split: int = 72,
    max_layers: int = 16,
    auto_balance: bool = True,
    enabled_track_ids: set[str] | None = None,
    track_inst_overrides: dict[str, str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Arrange quantized MIDI notes into a clean v5 song dict + empirical arrangement metrics."""
    mode = (mode or "1pitch").strip().lower()
    if mode not in ("1pitch", "free", "solo"):
        raise ValueError(f"Unsupported mode: {mode!r} (expected '1pitch', 'free', or 'solo')")

    overrides = track_inst_overrides or {}
    q_notes_raw = [
        dict(n)
        for n in grid["quantized_notes"]
        if enabled_track_ids is None or n["track_id"] in enabled_track_ids
    ]
    if not q_notes_raw:
        raise ValueError("No notes remain after track filtering.")

    q_notes, grace_notes_resolved = resolve_grace_note_collisions(q_notes_raw, grid["col_times_ms"])
    track_meta = {tr["id"]: tr for tr in parsed_midi["tracks"]}
    chord_pcs_by_col, _ref_midis_by_col = assign_voice_roles(q_notes, track_meta=track_meta)
    auto_pitch_name, auto_pitch_semi, in_scale_pct = select_weighted_root_pitch(
        q_notes,
        key_signatures=parsed_midi.get("key_signatures"),
    )

    if root_pitch_override and root_pitch_override.upper() != "AUTO":
        root_pitch = root_pitch_override.strip()
        root_semi = inst_lib.parse_pitch_semitone(root_pitch, "C")
    else:
        root_pitch = auto_pitch_name
        root_semi = auto_pitch_semi

    tracks_out: list[dict[str, Any]] = []
    phrase_shifts_total = 0
    accidentals_resolved = 0
    clashes_avoided = 0
    dropped_clashing_inner = 0
    bimanual_splits = 0

    if mode == "solo":
        spec = inst_lib.resolve_instrument_spec(solo_instrument)
        if spec["key_count"] < 15:
            spec = inst_lib.INSTRUMENT_SPECS["GrandPiano"]
        inst_low = spec["base_midi"] + root_semi + spec["offsets"][0]
        inst_high = spec["base_midi"] + root_semi + spec["offsets"][-1]

        pitched_notes = [n for n in q_notes if n.get("channel") != 9]
        mel_notes = [n for n in pitched_notes if n.get("role") == "melody"]
        shifts_map, phrase_shifts_total = viterbi_phrase_octave_shifts(mel_notes, inst_low, inst_high)

        # Map mel_note identity -> shift
        mel_shift_by_col: dict[int, int] = {}
        for idx, mn in enumerate(mel_notes):
            mel_shift_by_col[mn["col"]] = shifts_map.get(idx, 0)

        by_col: dict[int, list[dict[str, Any]]] = {}
        for n in pitched_notes:
            by_col.setdefault(n["col"], []).append(n)

        raw_entries: list[tuple[int, int, int, bool]] = []
        last_key_time_ms: dict[int, float] = {}
        last_bass_ms = -1e9
        prev_mel_orig: int | None = None
        prev_mel_mapped: int | None = None
        col_tempos = grid["column_tempos"]
        col_times = grid["col_times_ms"]

        for col in sorted(by_col.keys()):
            bucket = by_col[col]
            col_ms = col_times[col]
            tc = col_tempos[col] if col < len(col_tempos) else 0
            cap = max(1, min(max_polyphony, 2 if tc >= 2 else max_polyphony))

            mel_list = [n for n in bucket if n.get("role") == "melody"]
            bass_list = [n for n in bucket if n.get("role") == "bass"]
            inner_list = sorted(
                [n for n in bucket if n.get("role") == "inner"],
                key=lambda x: -x.get("velocity", 80),
            )

            chosen_midis_in_col: list[int] = []
            chosen_keys_in_col: set[int] = set()
            chord_pcs = chord_pcs_by_col.get(col, set())

            # 1. Melody skyline first
            if mel_list:
                mn = mel_list[0]
                sh = mel_shift_by_col.get(col, 0)
                shifted = mn["midi"] + sh
                while shifted < inst_low:
                    shifted += 12
                while shifted > inst_high:
                    shifted -= 12
                res = _resolve_accidental(
                    shifted, spec, root_semi, "melody", mn["dur_ms"], [], chord_pcs, prev_mel_orig, prev_mel_mapped
                )
                if res is not None:
                    k_idx, actual_m, was_acc, avoided = res
                    if col_ms - last_key_time_ms.get(k_idx, -1e9) >= 55.0:
                        raw_entries.append((col, actual_m, mn["hold_cols"], bool(mn.get("pedal_extended", False))))
                        chosen_midis_in_col.append(actual_m)
                        chosen_keys_in_col.add(k_idx)
                        last_key_time_ms[k_idx] = col_ms
                        prev_mel_orig = shifted
                        prev_mel_mapped = actual_m
                    if was_acc:
                        accidentals_resolved += 1
                    if avoided:
                        clashes_avoided += 1

            # 2. Bass root on strong beats, at least 3 semitones below melody
            if bass_list and len(chosen_keys_in_col) < cap and (col_ms - last_bass_ms >= 280.0 or not chosen_keys_in_col):
                bn = bass_list[0]
                bm = bn["midi"]
                ceiling = (min(chosen_midis_in_col) - 3) if chosen_midis_in_col else (inst_low + 12)
                while bm < inst_low:
                    bm += 12
                while bm > min(inst_high, ceiling) and bm - 12 >= inst_low:
                    bm -= 12
                if bm <= inst_high and (not chosen_midis_in_col or bm <= min(chosen_midis_in_col) - 3):
                    res = _resolve_accidental(
                        bm, spec, root_semi, "bass", bn["dur_ms"], chosen_midis_in_col, chord_pcs, None, None
                    )
                    if res is not None:
                        k_idx, actual_m, was_acc, avoided = res
                        if k_idx not in chosen_keys_in_col and col_ms - last_key_time_ms.get(k_idx, -1e9) >= 55.0:
                            raw_entries.append((col, actual_m, bn["hold_cols"], bool(bn.get("pedal_extended", False))))
                            chosen_midis_in_col.append(actual_m)
                            chosen_keys_in_col.add(k_idx)
                            last_key_time_ms[k_idx] = col_ms
                            last_bass_ms = col_ms
                        if was_acc:
                            accidentals_resolved += 1
                        if avoided:
                            clashes_avoided += 1

            # 3. Fill up to `cap` with consonant inner tones
            for inn in inner_list:
                if len(chosen_keys_in_col) >= cap:
                    break
                im = inn["midi"]
                while im < inst_low:
                    im += 12
                while im > inst_high:
                    im -= 12
                res = _resolve_accidental(
                    im,
                    spec,
                    root_semi,
                    "inner",
                    inn["dur_ms"],
                    chosen_midis_in_col,
                    chord_pcs,
                    None,
                    None,
                    melody_ceiling=chosen_midis_in_col[0] if chosen_midis_in_col else None,
                )
                if res is None:
                    dropped_clashing_inner += 1
                    continue
                k_idx, actual_m, was_acc, avoided = res
                if any(abs(actual_m - cm) in (1, 13) for cm in chosen_midis_in_col):
                    dropped_clashing_inner += 1
                    continue
                if k_idx not in chosen_keys_in_col and col_ms - last_key_time_ms.get(k_idx, -1e9) >= 55.0:
                    raw_entries.append((col, actual_m, inn["hold_cols"], bool(inn.get("pedal_extended", False))))
                    chosen_midis_in_col.append(actual_m)
                    chosen_keys_in_col.add(k_idx)
                    last_key_time_ms[k_idx] = col_ms
                if was_acc:
                    accidentals_resolved += 1
                if avoided:
                    clashes_avoided += 1

        clean_notes = _dedup_and_trim_overlaps(raw_entries, spec["sustain"])
        vol = inst_lib.recommend_volume(spec["id"]) if auto_balance else 95
        tracks_out.append(
            _make_track_obj(spec["id"], "", f"{spec['id']} Solo", "border", vol, clean_notes)
        )

    else:
        # Group quantized notes by source track_id
        grouped: dict[str, list[dict[str, Any]]] = {}
        for n in q_notes:
            grouped.setdefault(n["track_id"], []).append(n)

        ordered_tids = sorted(grouped.keys(), key=lambda tid: -len(grouped[tid]))

        if mode == "free":
            is_unlimited = max_layers <= 0
            remaining_budget: int | float = math.inf if is_unlimited else max(2, max_layers)
            bimanual_slack: int | float = math.inf if is_unlimited else max(0, max_layers - len(ordered_tids))
            for tid in ordered_tids:
                if remaining_budget <= 0:
                    break
                tnotes = grouped[tid]
                meta = track_meta.get(tid, {})
                inst_id = overrides.get(tid) or meta.get("suggested_sky_inst") or "GrandPiano"
                spec = inst_lib.resolve_instrument_spec(inst_id)
                alias_base = meta.get("name") or inst_id

                if not spec["pitched"] or meta.get("channel") == 9:
                    clean_notes = _build_percussion_entries(tnotes, spec)
                    if clean_notes:
                        vol = inst_lib.recommend_volume(spec["id"]) if auto_balance else 85
                        tracks_out.append(
                            _make_track_obj(spec["id"], "", alias_base, ICONS[len(tracks_out) % 3], vol, clean_notes)
                        )
                        remaining_budget -= 1
                    continue

                hands = _split_bimanual_track_if_needed(
                    tid, tnotes, spec, meta, alias_base, bool(overrides.get(tid)), bimanual_slack, is_unlimited
                )
                if len(hands) > 1:
                    bimanual_splits += 1
                    bimanual_slack = max(0, bimanual_slack - 1)

                for hand in hands:
                    if remaining_budget <= 0:
                        break
                    h_notes = hand["notes"]
                    h_alias = hand["alias"]
                    h_spec = hand["spec"]
                    if soft_forte:
                        forte = [n for n in h_notes if n.get("velocity", 80) >= velocity_split]
                        soft = [n for n in h_notes if n.get("velocity", 80) < velocity_split]
                        buckets = []
                        if forte:
                            buckets.append((f"{h_alias} (Forte)", forte, 1.0))
                        if soft:
                            buckets.append((f"{h_alias} (Soft)", soft, 0.72))
                    else:
                        buckets = [(h_alias, h_notes, 1.0)]

                    for b_alias, b_notes, v_scale in buckets:
                        if remaining_budget <= 0:
                            break
                        built = _solve_free_pitch_for_group(
                            b_notes,
                            h_spec["id"],
                            b_alias,
                            v_scale,
                            auto_balance,
                            remaining_budget,
                            is_unlimited,
                        )
                        tracks_out.extend(built)
                        remaining_budget -= len(built)

            first_pitched = next((t["instrument"]["pitch"] for t in tracks_out if t["instrument"]["pitch"]), root_pitch)
            root_pitch = first_pitched
            root_semi = inst_lib.parse_pitch_semitone(root_pitch, "C")

        else:
            # Mode == "1pitch" (Pillar 2 bimanual split + Pillar 4 two-pass mapped anti-clash)
            is_unlimited = max_layers <= 0
            selected_tids = ordered_tids if is_unlimited else ordered_tids[: max(1, max_layers)]
            bimanual_slack = math.inf if is_unlimited else max(0, max_layers - len(selected_tids))
            pitched_jobs: list[dict[str, Any]] = []
            perc_ordered: list[tuple[int, dict[str, Any]]] = []

            for idx_t, tid in enumerate(selected_tids):
                tnotes = grouped[tid]
                meta = track_meta.get(tid, {})
                inst_id = overrides.get(tid) or meta.get("suggested_sky_inst") or "GrandPiano"
                spec = inst_lib.resolve_instrument_spec(inst_id)
                alias_base = meta.get("name") or inst_id

                if not spec["pitched"] or meta.get("channel") == 9:
                    clean_notes = _build_percussion_entries(tnotes, spec)
                    if clean_notes:
                        vol = inst_lib.recommend_volume(spec["id"]) if auto_balance else 85
                        perc_ordered.append(
                            (idx_t, _make_track_obj(spec["id"], "", alias_base, ICONS[0], vol, clean_notes))
                        )
                    continue

                hands = _split_bimanual_track_if_needed(
                    tid, tnotes, spec, meta, alias_base, bool(overrides.get(tid)), bimanual_slack, is_unlimited
                )
                if len(hands) > 1:
                    bimanual_splits += 1
                    bimanual_slack = max(0, bimanual_slack - 1)

                for hand in hands:
                    h_spec = hand["spec"]
                    h_notes = hand["notes"]
                    h_alias = hand["alias"]
                    inst_low = h_spec["base_midi"] + root_semi + h_spec["offsets"][0]
                    inst_high = h_spec["base_midi"] + root_semi + h_spec["offsets"][-1]
                    shifts_map, p_shifts = viterbi_phrase_octave_shifts(h_notes, inst_low, inst_high)
                    phrase_shifts_total += p_shifts

                    indexed_all: list[tuple[int, dict[str, Any], int]] = []
                    for i, n in enumerate(h_notes):
                        shifted = n["midi"] + shifts_map.get(i, 0)
                        while shifted < inst_low:
                            shifted += 12
                        while shifted > inst_high:
                            shifted -= 12
                        indexed_all.append((i, n, shifted))

                    can_sf = soft_forte and (
                        is_unlimited
                        or (len(pitched_jobs) + len(perc_ordered) + (len(selected_tids) - idx_t) + 1 <= max_layers)
                    )
                    sub_buckets = []
                    if can_sf:
                        forte = [x for x in indexed_all if x[1].get("velocity", 80) >= velocity_split]
                        soft = [x for x in indexed_all if x[1].get("velocity", 80) < velocity_split]
                        if forte:
                            sub_buckets.append((f"{h_alias} (Forte)", forte, 1.0))
                        if soft:
                            sub_buckets.append((f"{h_alias} (Soft)", soft, 0.72))
                    else:
                        sub_buckets.append((h_alias, indexed_all, 1.0))

                    for b_alias, b_items, v_scale in sub_buckets:
                        pitched_jobs.append(
                            {
                                "order_idx": idx_t,
                                "spec": h_spec,
                                "alias": b_alias,
                                "scale": v_scale,
                                "items": b_items,
                                "raw_entries": [],
                                "has_mel": any(x[1].get("role") == "melody" for x in b_items),
                            }
                        )

            num_cols = len(grid["column_tempos"])
            mapped_anchors_by_col: dict[int, list[int]] = {}
            mapped_melody_by_col: dict[int, int] = {}

            def _record_anchor(col: int, actual_m: int, hold_cols: int, is_sustain: bool, is_melody: bool) -> None:
                span = min(6 if is_sustain else 2, max(1, hold_cols))
                end_c = min(num_cols - 1, col + span - 1)
                for c in range(col, end_c + 1):
                    mapped_anchors_by_col.setdefault(c, []).append(actual_m)
                    if is_melody:
                        prev_m = mapped_melody_by_col.get(c)
                        if prev_m is None or actual_m > prev_m:
                            mapped_melody_by_col[c] = actual_m

            # Pass 1a: Melody
            for job in pitched_jobs:
                prev_mel_orig = None
                prev_mel_mapped = None
                for _i, n, shifted in job["items"]:
                    if n.get("role") != "melody":
                        continue
                    col = n["col"]
                    res = _resolve_accidental(
                        shifted,
                        job["spec"],
                        root_semi,
                        "melody",
                        n["dur_ms"],
                        mapped_anchors_by_col.get(col, []),
                        chord_pcs_by_col.get(col, set()),
                        prev_mel_orig,
                        prev_mel_mapped,
                    )
                    if res is None:
                        continue
                    _k, actual_m, was_acc, avoided = res
                    job["raw_entries"].append((col, actual_m, n["hold_cols"], bool(n.get("pedal_extended", False))))
                    _record_anchor(col, actual_m, n["hold_cols"], job["spec"]["sustain"], True)
                    prev_mel_orig = shifted
                    prev_mel_mapped = actual_m
                    if was_acc:
                        accidentals_resolved += 1
                    if avoided:
                        clashes_avoided += 1

            # Pass 1b: Bass
            for job in pitched_jobs:
                for _i, n, shifted in job["items"]:
                    if n.get("role") != "bass":
                        continue
                    col = n["col"]
                    res = _resolve_accidental(
                        shifted,
                        job["spec"],
                        root_semi,
                        "bass",
                        n["dur_ms"],
                        mapped_anchors_by_col.get(col, []),
                        chord_pcs_by_col.get(col, set()),
                        None,
                        None,
                    )
                    if res is None:
                        continue
                    _k, actual_m, was_acc, avoided = res
                    job["raw_entries"].append((col, actual_m, n["hold_cols"], bool(n.get("pedal_extended", False))))
                    _record_anchor(col, actual_m, n["hold_cols"], job["spec"]["sustain"], False)
                    if was_acc:
                        accidentals_resolved += 1
                    if avoided:
                        clashes_avoided += 1

            # Pass 2: Inner voices scored strictly against actual mapped anchors & melody ceiling
            for job in pitched_jobs:
                for _i, n, shifted in job["items"]:
                    if n.get("role") in ("melody", "bass"):
                        continue
                    col = n["col"]
                    res = _resolve_accidental(
                        shifted,
                        job["spec"],
                        root_semi,
                        "inner",
                        n["dur_ms"],
                        mapped_anchors_by_col.get(col, []),
                        chord_pcs_by_col.get(col, set()),
                        None,
                        None,
                        melody_ceiling=mapped_melody_by_col.get(col),
                    )
                    if res is None:
                        dropped_clashing_inner += 1
                        continue
                    _k, actual_m, was_acc, avoided = res
                    job["raw_entries"].append((col, actual_m, n["hold_cols"], bool(n.get("pedal_extended", False))))
                    if was_acc:
                        accidentals_resolved += 1
                    if avoided:
                        clashes_avoided += 1

            merged_ordered: list[tuple[int, dict[str, Any]]] = list(perc_ordered)
            for job in pitched_jobs:
                clean_notes = _dedup_and_trim_overlaps(job["raw_entries"], job["spec"]["sustain"])
                if not clean_notes:
                    continue
                base_vol = inst_lib.recommend_volume(job["spec"]["id"]) if auto_balance else 90
                vol = int(round((base_vol + (6 if job["has_mel"] else 0)) * job["scale"]))
                merged_ordered.append(
                    (job["order_idx"], _make_track_obj(job["spec"]["id"], "", job["alias"], ICONS[0], vol, clean_notes))
                )
            merged_ordered.sort(key=lambda item: item[0])
            for _ord, tr in merged_ordered:
                tr["instrument"]["icon"] = ICONS[len(tracks_out) % 3]
                tracks_out.append(tr)

    v5_song = {
        "name": parsed_midi["name"],
        "type": "composed",
        "bpm": grid["bpm"],
        "pitch": root_pitch,
        "version": 5,
        "folderId": None,
        "data": {"isComposed": True, "isComposedVersion": True, "appName": "Sky"},
        "reverb": True,
        "breakpoints": [0],
        "columnTempos": grid["column_tempos"],
        "tracks": tracks_out,
        "pitchLevel": root_semi,
        "isComposed": True,
        "bitsPerPage": 16,
        "isEncrypted": False,
    }

    metrics = {
        "mode": mode,
        "root_pitch": root_pitch,
        "auto_root_pitch": auto_pitch_name,
        "in_scale_pct": in_scale_pct,
        "bpm": grid["bpm"],
        "column_count": len(grid["column_tempos"]),
        "median_quant_error_ms": grid["median_error_ms"],
        "p95_quant_error_ms": grid["p95_error_ms"],
        "layer_count": len(tracks_out),
        "note_count": sum(len(t["notes"]) for t in tracks_out),
        "held_note_count": sum(1 for t in tracks_out for n in t["notes"] if len(n) >= 3 and n[2] >= 2),
        "phrase_octave_shifts": phrase_shifts_total,
        "accidentals_resolved": accidentals_resolved,
        "clashes_avoided": clashes_avoided,
        "dropped_clashing_inner": dropped_clashing_inner,
        "grace_notes_resolved": grace_notes_resolved,
        "bimanual_splits": bimanual_splits,
        "is_triplet_grid": bool(grid.get("is_triplet_grid", False)),
    }
    return v5_song, metrics
