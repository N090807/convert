"""Harmonic Voice Analyzer & 3-Mode Optimal Skysheet Arranger (Free Pitch, 1 Pitch, Solo 15-Key).

100% Python standard library. Reuses physical specs & RMS gain staging from `struct/instruments.py`.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

_STRUCT_DIR = str(Path(__file__).resolve().parent.parent / "struct")
if _STRUCT_DIR not in sys.path:
    sys.path.insert(0, _STRUCT_DIR)

import instruments as inst_lib  # noqa: E402

ICONS = ("border", "line", "circle")
VITERBI_SHIFTS = (-36, -24, -12, 0, 12, 24, 36)

REGISTER_FALLBACK_LADDER = (
    (24, "Contrabass"),
    (36, "Cello"),
    (48, "Harp"),
    (60, "GrandPiano"),
    (72, "WinterPiano"),
    (84, "SFX_ChimeSynth"),
)


def _sign(x: float) -> int:
    if x > 0:
        return 1
    if x < 0:
        return -1
    return 0


def assign_voice_roles(q_notes: list[dict[str, Any]]) -> tuple[dict[int, set[int]], dict[int, list[int]]]:
    """Tag each quantized note with `role` (`melody|bass|inner|percussion`) and compute per-col harmony context."""
    pitched = [n for n in q_notes if n.get("channel") != 9]
    if pitched:
        sorted_m = sorted(n["midi"] for n in pitched)
        median_midi = sorted_m[len(sorted_m) // 2]
    else:
        median_midi = 60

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
        top_note["role"] = "melody"

        low_note = min(p_notes, key=lambda x: (x["midi"], -x.get("velocity", 80)))
        if low_note is not top_note and low_note["midi"] <= median_midi + 2:
            low_note["role"] = "bass"

        pcs = {n["midi"] % 12 for n in p_notes}
        refs = [top_note["midi"]]
        if low_note is not top_note:
            refs.append(low_note["midi"])
        chord_pcs_by_col[col] = pcs
        ref_midis_by_col[col] = refs

    return chord_pcs_by_col, ref_midis_by_col


def select_weighted_root_pitch(q_notes: list[dict[str, Any]]) -> tuple[str, int, float]:
    """Scan all 12 keys weighting melody > bass > inner harmony; return `(pitch_name, semi, pct)`."""
    role_w = {"melody": 3.2, "bass": 2.2, "inner": 1.0}
    pitched = [n for n in q_notes if n.get("channel") != 9]
    if not pitched:
        return "C", 0, 100.0

    total_w = sum(role_w.get(n.get("role", "inner"), 1.0) for n in pitched)
    best_semi = 0
    best_score = -1.0

    for p in range(12):
        score = 0.0
        for n in pitched:
            deg = (n["midi"] - p) % 12
            if deg in inst_lib.DIATONIC_PCS:
                score += role_w.get(n.get("role", "inner"), 1.0)
        if score > best_score:
            best_score = score
            best_semi = p

    pct = round((best_score / max(1e-9, total_w)) * 100.0, 1)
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
        if role == "inner" and any(abs(actual - r) == 11 for r in ref_midis):
            cost += 80.0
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


def _dedup_and_trim_overlaps(raw_entries: list[tuple[int, int, int, bool]], sustainable: bool) -> list[list[int]]:
    """Deduplicate `(col, key)` pairs and prevent same-key sustain overlap before re-strikes."""
    by_col_key: dict[tuple[int, int], tuple[int, int]] = {}
    for col, midi, hold, _is_mel in raw_entries:
        key_id = (col, midi)
        prev = by_col_key.get(key_id)
        if prev is None or hold > prev[1]:
            by_col_key[key_id] = (midi, hold)

    # Trim sustain so same MIDI note never overlaps its next onset on the same track
    by_midi: dict[int, list[tuple[int, int]]] = {}
    for (col, midi), (_, hold) in by_col_key.items():
        by_midi.setdefault(midi, []).append((col, hold))

    out: list[list[int]] = []
    for midi, items in by_midi.items():
        items.sort(key=lambda x: x[0])
        for i, (col, hold) in enumerate(items):
            eff_hold = hold if sustainable else 1
            if sustainable and i + 1 < len(items):
                next_col = items[i + 1][0]
                eff_hold = max(1, min(eff_hold, next_col - col))
            if eff_hold > 1:
                out.append([col, midi, eff_hold])
            else:
                out.append([col, midi])

    out.sort(key=lambda x: (x[0], x[1]))
    return out


def _solve_free_pitch_for_group(
    group_notes: list[dict[str, Any]],
    preferred_inst: str,
    alias_base: str,
    vol_scale: float,
    auto_balance: bool,
    max_layers_budget: int,
) -> list[dict[str, Any]]:
    """Exact Chromatic Set-Cover assigning notes to minimal `(inst_id, pitch_name)` layers with `0` pitch error."""
    pref_spec = inst_lib.resolve_instrument_spec(preferred_inst)
    # Build candidate (inst_id, pitch_semi) specs covering full register [24..107]
    cand_insts = [pref_spec["id"]]
    for _, reg_id in REGISTER_FALLBACK_LADDER:
        if reg_id not in cand_insts:
            cand_insts.append(reg_id)

    # Clamp extreme piano notes (<24 or >107) cleanly by octaves into Sky's physical envelope [24..107]
    normalized_notes: list[tuple[int, dict[str, Any]]] = []
    for n in group_notes:
        m = int(n["midi"])
        while m < 24:
            m += 12
        while m > 107:
            m -= 12
        normalized_notes.append((m, n))

    # Precompute playable MIDI sets for every (inst_id, pitch_semi)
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
            # Prefer the track's chosen instrument & C/common keys when tied
            score = cov * (1.25 if is_pref else 1.0) + (0.05 if p == 0 else 0.0)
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

    tracks_built: list[dict[str, Any]] = []
    for li, (inst_id, p, assigned) in enumerate(chosen_layers):
        sp = inst_lib.resolve_instrument_spec(inst_id)
        pitch_name = inst_lib.PITCH_NAMES[p]
        base_vol = inst_lib.recommend_volume(inst_id) if auto_balance else 90
        has_mel = any(n.get("role") == "melody" for _, n in assigned)
        vol = int(round((base_vol + (6 if has_mel else 0)) * vol_scale))
        raw_entries = [(n["col"], m, n["hold_cols"], n.get("role") == "melody") for m, n in assigned]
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
    q_notes = [
        n
        for n in grid["quantized_notes"]
        if enabled_track_ids is None or n["track_id"] in enabled_track_ids
    ]
    if not q_notes:
        raise ValueError("No notes remain after track filtering.")

    chord_pcs_by_col, ref_midis_by_col = assign_voice_roles(q_notes)
    auto_pitch_name, auto_pitch_semi, in_scale_pct = select_weighted_root_pitch(q_notes)

    if root_pitch_override and root_pitch_override.upper() != "AUTO":
        root_pitch = root_pitch_override.strip()
        root_semi = inst_lib.parse_pitch_semitone(root_pitch, "C")
    else:
        root_pitch = auto_pitch_name
        root_semi = auto_pitch_semi

    track_meta = {tr["id"]: tr for tr in parsed_midi["tracks"]}
    tracks_out: list[dict[str, Any]] = []
    phrase_shifts_total = 0
    accidentals_resolved = 0
    clashes_avoided = 0
    dropped_clashing_inner = 0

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
                        raw_entries.append((col, actual_m, mn["hold_cols"], True))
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
                            raw_entries.append((col, actual_m, bn["hold_cols"], False))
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
                    im, spec, root_semi, "inner", inn["dur_ms"], chosen_midis_in_col, chord_pcs, None, None
                )
                if res is None:
                    dropped_clashing_inner += 1
                    continue
                k_idx, actual_m, was_acc, avoided = res
                if any(abs(actual_m - cm) in (1, 13) for cm in chosen_midis_in_col):
                    dropped_clashing_inner += 1
                    continue
                if k_idx not in chosen_keys_in_col and col_ms - last_key_time_ms.get(k_idx, -1e9) >= 55.0:
                    raw_entries.append((col, actual_m, inn["hold_cols"], False))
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
            remaining_budget = max(2, max_layers)
            for tid in ordered_tids:
                if remaining_budget <= 0:
                    break
                tnotes = grouped[tid]
                meta = track_meta.get(tid, {})
                inst_id = overrides.get(tid) or meta.get("suggested_sky_inst") or "GrandPiano"
                spec = inst_lib.resolve_instrument_spec(inst_id)
                alias_base = meta.get("name") or inst_id

                if not spec["pitched"] or meta.get("channel") == 9:
                    raw_entries = [
                        (
                            n["col"],
                            inst_lib.sky_key_to_midi(n["midi"] % spec["key_count"], spec["id"], 0),
                            1,
                            False,
                        )
                        for n in tnotes
                    ]
                    clean_notes = _dedup_and_trim_overlaps(raw_entries, False)
                    vol = inst_lib.recommend_volume(spec["id"]) if auto_balance else 85
                    tracks_out.append(
                        _make_track_obj(spec["id"], "", alias_base, ICONS[len(tracks_out) % 3], vol, clean_notes)
                    )
                    remaining_budget -= 1
                    continue

                if soft_forte:
                    forte = [n for n in tnotes if n.get("velocity", 80) >= velocity_split]
                    soft = [n for n in tnotes if n.get("velocity", 80) < velocity_split]
                    buckets = []
                    if forte:
                        buckets.append((f"{alias_base} (Forte)", forte, 1.0))
                    if soft:
                        buckets.append((f"{alias_base} (Soft)", soft, 0.72))
                else:
                    buckets = [(alias_base, tnotes, 1.0)]

                for b_alias, b_notes, v_scale in buckets:
                    if remaining_budget <= 0:
                        break
                    built = _solve_free_pitch_for_group(
                        b_notes,
                        spec["id"],
                        b_alias,
                        v_scale,
                        auto_balance,
                        remaining_budget,
                    )
                    tracks_out.extend(built)
                    remaining_budget -= len(built)

            # Set root_pitch to the pitch of the first pitched track (or weighted root)
            first_pitched = next((t["instrument"]["pitch"] for t in tracks_out if t["instrument"]["pitch"]), root_pitch)
            root_pitch = first_pitched
            root_semi = inst_lib.parse_pitch_semitone(root_pitch, "C")

        else:
            # Mode == "1pitch" (In-Game Sky Multi-Layer: pitch == "" on all tracks)
            selected_tids = ordered_tids[: max(1, max_layers)]
            for idx_t, tid in enumerate(selected_tids):
                tnotes = grouped[tid]
                meta = track_meta.get(tid, {})
                inst_id = overrides.get(tid) or meta.get("suggested_sky_inst") or "GrandPiano"
                spec = inst_lib.resolve_instrument_spec(inst_id)
                alias_base = meta.get("name") or inst_id

                if not spec["pitched"] or meta.get("channel") == 9:
                    raw_entries = [
                        (
                            n["col"],
                            inst_lib.sky_key_to_midi(n["midi"] % spec["key_count"], spec["id"], 0),
                            1,
                            False,
                        )
                        for n in tnotes
                    ]
                    clean_notes = _dedup_and_trim_overlaps(raw_entries, False)
                    vol = inst_lib.recommend_volume(spec["id"]) if auto_balance else 85
                    tracks_out.append(
                        _make_track_obj(spec["id"], "", alias_base, ICONS[len(tracks_out) % 3], vol, clean_notes)
                    )
                    continue

                inst_low = spec["base_midi"] + root_semi + spec["offsets"][0]
                inst_high = spec["base_midi"] + root_semi + spec["offsets"][-1]
                shifts_map, p_shifts = viterbi_phrase_octave_shifts(tnotes, inst_low, inst_high)
                phrase_shifts_total += p_shifts

                sub_buckets = []
                if soft_forte and len(selected_tids) * 2 <= max_layers:
                    forte = [(i, n) for i, n in enumerate(tnotes) if n.get("velocity", 80) >= velocity_split]
                    soft = [(i, n) for i, n in enumerate(tnotes) if n.get("velocity", 80) < velocity_split]
                    if forte:
                        sub_buckets.append((f"{alias_base} (Forte)", forte, 1.0))
                    if soft:
                        sub_buckets.append((f"{alias_base} (Soft)", soft, 0.72))
                else:
                    sub_buckets.append((alias_base, list(enumerate(tnotes)), 1.0))

                for b_alias, indexed_notes, v_scale in sub_buckets:
                    raw_entries = []
                    prev_mel_orig = None
                    prev_mel_mapped = None
                    has_mel = False
                    for orig_i, n in indexed_notes:
                        sh = shifts_map.get(orig_i, 0)
                        shifted = n["midi"] + sh
                        while shifted < inst_low:
                            shifted += 12
                        while shifted > inst_high:
                            shifted -= 12
                        role = n.get("role", "inner")
                        if role == "melody":
                            has_mel = True
                        col = n["col"]
                        res = _resolve_accidental(
                            shifted,
                            spec,
                            root_semi,
                            role,
                            n["dur_ms"],
                            ref_midis_by_col.get(col, []),
                            chord_pcs_by_col.get(col, set()),
                            prev_mel_orig if role == "melody" else None,
                            prev_mel_mapped if role == "melody" else None,
                        )
                        if res is None:
                            dropped_clashing_inner += 1
                            continue
                        _k, actual_m, was_acc, avoided = res
                        raw_entries.append((col, actual_m, n["hold_cols"], role == "melody"))
                        if role == "melody":
                            prev_mel_orig = shifted
                            prev_mel_mapped = actual_m
                        if was_acc:
                            accidentals_resolved += 1
                        if avoided:
                            clashes_avoided += 1

                    clean_notes = _dedup_and_trim_overlaps(raw_entries, spec["sustain"])
                    if not clean_notes:
                        continue
                    base_vol = inst_lib.recommend_volume(spec["id"]) if auto_balance else 90
                    vol = int(round((base_vol + (6 if has_mel else 0)) * v_scale))
                    tracks_out.append(
                        _make_track_obj(spec["id"], "", b_alias, ICONS[len(tracks_out) % 3], vol, clean_notes)
                    )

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
    }
    return v5_song, metrics
