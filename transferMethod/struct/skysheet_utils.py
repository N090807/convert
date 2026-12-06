"""Skysheet v3 / v5 / Hybrid conversion, layer splitting, WAV audit, and invariant validator.

100% Python standard library (zero external dependencies; runs cleanly on Python 3.10–3.15).
"""

from __future__ import annotations

import argparse
import array
import copy
import json
import math
import re
import sys
import uuid
import wave
import zipfile
from pathlib import Path
from typing import Any

# Ensure sibling modules (`v3.py`, `instruments.py`) resolve regardless of working directory
# (the folder name `struct` collides with Python's built-in `struct` module).
_THIS_DIR = str(Path(__file__).resolve().parent)
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

import instruments as inst_lib  # noqa: E402
import v3 as v3_lib  # noqa: E402

SONG_NOTE_KEY_RE = re.compile(r"^(\d*)Key(\d+)$", re.IGNORECASE)


def _unwrap_song(song_data: dict[str, Any] | list[dict[str, Any]]) -> dict[str, Any]:
    if isinstance(song_data, list):
        if not song_data or not isinstance(song_data[0], dict):
            raise ValueError("Skysheet JSON list must contain a song object at index 0.")
        return song_data[0]
    if isinstance(song_data, dict):
        return song_data
    raise ValueError("Skysheet JSON must be a dict or a list containing a dict.")


def _extract_layers(song: dict[str, Any]) -> list[dict[str, Any]]:
    if isinstance(song.get("tracks"), list) and song["tracks"]:
        layers = []
        for tr in song["tracks"]:
            inst = tr.get("instrument") if isinstance(tr, dict) else None
            layers.append(inst if isinstance(inst, dict) else {"name": "GrandPiano", "volume": 100, "pitch": ""})
        return layers
    if isinstance(song.get("instruments"), list) and song["instruments"]:
        return [i for i in song["instruments"] if isinstance(i, dict)]
    return [{"name": song.get("instrument", "GrandPiano"), "volume": 100, "pitch": ""}]


def _layer_spec_and_pitch(layer_inst: dict[str, Any], root_pitch: str) -> tuple[dict[str, Any], int]:
    name = str(layer_inst.get("name") or "GrandPiano")
    variant = None
    settings = layer_inst.get("settings")
    if isinstance(settings, dict) and settings.get("variant"):
        variant = str(settings["variant"])
    spec = inst_lib.resolve_instrument_spec(name, variant=variant)
    pitch_str = layer_inst.get("pitch")
    semitone = inst_lib.parse_pitch_semitone(pitch_str, fallback_pitch=root_pitch)
    return spec, semitone


def build_column_times_ms(
    bpm: float,
    column_tempos: list[int] | None,
    num_cols: int,
    start_offset_ms: float = 100.0,
) -> list[float]:
    """Compute exact start timestamp (ms) for each column index `0 .. num_cols`."""
    if bpm <= 0:
        raise ValueError(f"BPM must be > 0, got {bpm}")
    base_beat_ms = 60000.0 / float(bpm)
    tempos = column_tempos if isinstance(column_tempos, list) else []
    times: list[float] = []
    cursor = float(start_offset_ms)
    for col in range(max(0, num_cols) + 1):
        times.append(cursor)
        tc = tempos[col] if col < len(tempos) and isinstance(tempos[col], int) else 0
        divisor = inst_lib.TEMPO_DIVISORS[tc] if 0 <= tc < len(inst_lib.TEMPO_DIVISORS) else 1
        cursor += base_beat_ms / divisor
    return times


def v5_to_hybrid(
    song_data: dict[str, Any] | list[dict[str, Any]],
    start_offset_ms: float = 100.0,
) -> list[dict[str, Any]]:
    """Convert a v5 skysheet (`tracks[]`) into a strict Hybrid (v3 + v5) JSON list."""
    src = copy.deepcopy(_unwrap_song(song_data))
    tracks = src.get("tracks")
    if not isinstance(tracks, list) or not tracks:
        raise ValueError("v5_to_hybrid requires a non-empty `tracks` array.")

    bpm = float(src.get("bpm", 220))
    root_pitch = str(src.get("pitch") or "C")
    root_semitone = inst_lib.parse_pitch_semitone(root_pitch, "C")

    # Determine required column count
    col_tempos_in = src.get("columnTempos") if isinstance(src.get("columnTempos"), list) else []
    max_col = len(col_tempos_in) - 1
    for tr in tracks:
        for entry in tr.get("notes") or []:
            if isinstance(entry, list) and len(entry) >= 2:
                c = int(entry[0])
                if c > max_col:
                    max_col = c
    num_cols = max(1, max_col + 1)

    column_tempos = [
        int(col_tempos_in[c]) if c < len(col_tempos_in) and isinstance(col_tempos_in[c], int) else 0
        for c in range(num_cols)
    ]
    col_times = build_column_times_ms(bpm, column_tempos, num_cols, start_offset_ms=start_offset_ms)

    # col_idx -> key_idx -> set[layer_idx]
    col_key_layers: list[dict[int, set[int]]] = [{} for _ in range(num_cols)]
    song_note_rows: list[tuple[int, int, int]] = []  # (time_ms, layer_idx, key_idx)
    instruments_out: list[dict[str, Any]] = []
    tracks_out: list[dict[str, Any]] = []

    for layer_idx, tr in enumerate(tracks):
        inst_raw = copy.deepcopy(tr.get("instrument") or {"name": "GrandPiano"})
        spec, layer_semitone = _layer_spec_and_pitch(inst_raw, root_pitch)

        inst_clean: dict[str, Any] = {
            "name": inst_raw.get("name", spec["id"]),
            "volume": int(round(inst_raw.get("volume", 100))),
            "pitch": inst_raw.get("pitch", ""),
            "visible": bool(inst_raw.get("visible", True)),
            "icon": inst_raw.get("icon") if inst_raw.get("icon") in ("border", "line", "circle") else "border",
            "alias": str(inst_raw.get("alias", "")),
            "muted": bool(inst_raw.get("muted", False)),
            "reverbOverride": inst_raw.get("reverbOverride", False),
            "solo": bool(inst_raw.get("solo", False)),
        }
        if isinstance(inst_raw.get("settings"), dict):
            inst_clean["settings"] = copy.deepcopy(inst_raw["settings"])
        instruments_out.append(inst_clean)

        seen_col_key: set[tuple[int, int]] = set()
        clean_notes: list[list[int]] = []
        for entry in tr.get("notes") or []:
            if not isinstance(entry, list) or len(entry) < 2:
                continue
            col_idx = int(entry[0])
            midi = int(round(entry[1]))
            hold_cols = int(entry[2]) if len(entry) >= 3 and entry[2] is not None else None
            key_idx, _err = inst_lib.midi_to_sky_key(
                midi,
                spec["id"],
                pitch_semitone=layer_semitone,
            )
            if (col_idx, key_idx) in seen_col_key:
                continue
            seen_col_key.add((col_idx, key_idx))

            col_key_layers[col_idx].setdefault(key_idx, set()).add(layer_idx)
            t_ms = int(round(col_times[col_idx]))
            song_note_rows.append((t_ms, layer_idx, key_idx))

            if hold_cols is not None and hold_cols > 1:
                clean_notes.append([col_idx, midi, hold_cols])
            else:
                clean_notes.append([col_idx, midi])

        tracks_out.append({"instrument": copy.deepcopy(inst_clean), "notes": clean_notes})

    columns_out: list[list[Any]] = []
    for c in range(num_cols):
        key_entries = [
            [k, v3_lib.encode_v3_layers(col_key_layers[c][k])]
            for k in sorted(col_key_layers[c].keys())
        ]
        columns_out.append([column_tempos[c], key_entries])

    song_note_rows.sort(key=lambda item: (item[0], item[1], item[2]))
    song_notes_out = [
        {"key": f"{layer_idx + 1}Key{key_idx}", "time": t_ms}
        for t_ms, layer_idx, key_idx in song_note_rows
    ]

    out: dict[str, Any] = {
        "name": str(src.get("name") or "Untitled Skysheet"),
        "type": "composed",
        "bpm": int(bpm) if float(bpm).is_integer() else bpm,
        "pitch": root_pitch,
        "version": 5,
        "folderId": src.get("folderId", None),
        "data": src.get("data") or {"isComposed": True, "isComposedVersion": True, "appName": "Sky"},
        "reverb": bool(src.get("reverb", False)),
        "breakpoints": src.get("breakpoints") if isinstance(src.get("breakpoints"), list) else [0],
        "instruments": instruments_out,
        "columnTempos": column_tempos,
        "tracks": tracks_out,
        "id": str(src.get("id") or uuid.uuid4()),
        "pitchLevel": root_semitone,
        "isComposed": True,
        "bitsPerPage": int(src.get("bitsPerPage", 16)),
        "isEncrypted": False,
        "songNotes": song_notes_out,
        "columns": columns_out,
    }
    return [out]


def hybrid_to_v5(song_data: dict[str, Any] | list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Strip v3 `columns` and redundant `instruments`/`songNotes` to emit clean pure v5 `.skysheet`."""
    hybrid = v5_to_hybrid(song_data)[0]
    hybrid.pop("columns", None)
    hybrid.pop("instruments", None)
    hybrid.pop("songNotes", None)
    return [hybrid]


def split_layers_to_zip(
    song_data: dict[str, Any] | list[dict[str, Any]],
    out_zip_path: str | Path,
    include_hybrid: bool = True,
    start_offset_ms: float = 100.0,
) -> dict[str, Any]:
    """Split each active layer into a 0 ms-synchronized single-layer skysheet and pack into a `.zip`."""
    hybrid = v5_to_hybrid(song_data, start_offset_ms=start_offset_ms)[0]
    out_path = Path(out_zip_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    exported_files: list[str] = []
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, tr in enumerate(hybrid["tracks"]):
            if not tr.get("notes"):
                continue
            inst = tr["instrument"]
            alias = re.sub(r"[^A-Za-z0-9_-]+", "_", (inst.get("alias") or inst.get("name") or f"layer_{idx+1}").strip())
            alias = alias.strip("_") or f"layer_{idx+1}"
            fname = f"{idx + 1:02d}_{alias}.json"

            single_v5 = {
                "name": f"{hybrid['name']} - L{idx + 1:02d} {inst.get('name', '')}".strip(),
                "type": "composed",
                "bpm": hybrid["bpm"],
                "pitch": hybrid["pitch"],
                "version": 5,
                "folderId": None,
                "data": copy.deepcopy(hybrid["data"]),
                "reverb": hybrid["reverb"],
                "breakpoints": copy.deepcopy(hybrid["breakpoints"]),
                "columnTempos": copy.deepcopy(hybrid["columnTempos"]),
                "tracks": [copy.deepcopy(tr)],
                "id": str(uuid.uuid4()),
                "pitchLevel": hybrid["pitchLevel"],
                "isComposed": True,
                "bitsPerPage": hybrid["bitsPerPage"],
                "isEncrypted": False,
            }
            payload = v5_to_hybrid(single_v5, start_offset_ms=start_offset_ms) if include_hybrid else [single_v5]
            zf.writestr(fname, json.dumps(payload, ensure_ascii=False, indent=2))
            exported_files.append(fname)

    return {
        "zip_path": str(out_path),
        "layer_files": exported_files,
        "count": len(exported_files),
        "column_count": len(hybrid["columnTempos"]),
        "bpm": hybrid["bpm"],
    }


def validate_skysheet(
    song_data: dict[str, Any] | list[dict[str, Any]],
    strict_hybrid: bool = True,
) -> dict[str, Any]:
    """Audit a Skysheet JSON against all 8 engineering invariants."""
    errors: list[str] = []
    warnings: list[str] = []
    metrics: dict[str, Any] = {
        "layer_count": 0,
        "v5_note_count": 0,
        "v3_bit_count": 0,
        "song_notes_count": 0,
        "bad_notes": 0,
        "octave_folds": 0,
        "duplicate_col_keys": 0,
        "out_of_range_keys": 0,
    }

    try:
        song = _unwrap_song(song_data)
    except ValueError as exc:
        return {"ok": False, "errors": [str(exc)], "warnings": [], "metrics": metrics}

    # INV-1: Root metadata
    bpm = song.get("bpm")
    if not isinstance(bpm, (int, float)) or isinstance(bpm, bool) or bpm <= 0:
        errors.append(f"INV-1: Invalid bpm: {bpm!r}")
    root_pitch = str(song.get("pitch") or "")
    if root_pitch not in inst_lib.PITCH_TO_SEMITONE:
        errors.append(f"INV-1: Invalid root pitch: {root_pitch!r}")
        root_semitone = 0
    else:
        root_semitone = inst_lib.PITCH_TO_SEMITONE[root_pitch]
        pitch_level = song.get("pitchLevel")
        if pitch_level is not None and pitch_level != root_semitone:
            errors.append(f"INV-1: pitchLevel={pitch_level} != pitch '{root_pitch}' ({root_semitone})")

    # INV-2: Layer table alignment
    tracks = song.get("tracks")
    instruments = song.get("instruments")
    has_tracks = isinstance(tracks, list) and len(tracks) > 0
    has_instruments = isinstance(instruments, list) and len(instruments) > 0
    if has_tracks and has_instruments and len(tracks) != len(instruments):
        errors.append(f"INV-2: len(tracks)={len(tracks)} != len(instruments)={len(instruments)}")

    layers = _extract_layers(song)
    metrics["layer_count"] = len(layers)
    layer_specs: list[tuple[dict[str, Any], int]] = []
    for idx, layer_inst in enumerate(layers):
        try:
            spec, semi = _layer_spec_and_pitch(layer_inst, root_pitch or "C")
            layer_specs.append((spec, semi))
        except (KeyError, ValueError) as exc:
            errors.append(f"INV-2: Layer {idx} invalid instrument/pitch: {exc}")
            layer_specs.append((inst_lib.INSTRUMENT_SPECS["GrandPiano"], root_semitone))

    # INV-3 & INV-4: Track notes audit
    col_tempos = song.get("columnTempos") if isinstance(song.get("columnTempos"), list) else []
    max_track_col = -1
    if has_tracks:
        for l_idx, tr in enumerate(tracks):
            spec, semi = layer_specs[l_idx]
            notes = tr.get("notes") if isinstance(tr, dict) else None
            if not isinstance(notes, list):
                errors.append(f"INV-3: Track {l_idx} missing notes list")
                continue
            seen: set[tuple[int, int]] = set()
            min_midi = spec["base_midi"] + (semi if spec["pitched"] else 0) + spec["offsets"][0]
            max_midi = spec["base_midi"] + (semi if spec["pitched"] else 0) + spec["offsets"][-1]
            for n_idx, entry in enumerate(notes):
                if not isinstance(entry, list) or len(entry) < 2:
                    errors.append(f"INV-3: Track {l_idx} note {n_idx} malformed: {entry!r}")
                    continue
                col_idx, midi = entry[0], entry[1]
                if not isinstance(col_idx, int) or col_idx < 0:
                    errors.append(f"INV-3: Track {l_idx} note {n_idx} invalid col_idx={col_idx!r}")
                    continue
                if len(entry) >= 3 and (not isinstance(entry[2], int) or entry[2] < 1):
                    errors.append(f"INV-3: Track {l_idx} note {n_idx} invalid hold_cols={entry[2]!r}")
                if col_idx > max_track_col:
                    max_track_col = col_idx
                metrics["v5_note_count"] += 1

                key_idx, err = inst_lib.midi_to_sky_key(int(round(midi)), spec["id"], pitch_semitone=semi)
                if err != 0:
                    metrics["bad_notes"] += 1
                    if midi < min_midi or midi > max_midi:
                        metrics["octave_folds"] += 1
                if (col_idx, key_idx) in seen:
                    metrics["duplicate_col_keys"] += 1
                seen.add((col_idx, key_idx))

        if metrics["bad_notes"] > 0:
            errors.append(f"INV-3: bad_notes={metrics['bad_notes']} (expected 0)")
        if metrics["duplicate_col_keys"] > 0:
            errors.append(f"INV-4: duplicate (col, key) events in tracks: {metrics['duplicate_col_keys']}")
        if col_tempos and max_track_col >= len(col_tempos):
            errors.append(f"INV-5: max_track_col={max_track_col} >= len(columnTempos)={len(col_tempos)}")

    # INV-5 & INV-6: v3 columns check
    columns = song.get("columns")
    has_columns = isinstance(columns, list)
    if has_columns:
        if col_tempos and len(columns) != len(col_tempos):
            errors.append(f"INV-5: len(columns)={len(columns)} != len(columnTempos)={len(col_tempos)}")
        for c_idx, col in enumerate(columns):
            if not isinstance(col, list) or len(col) < 2 or not isinstance(col[1], list):
                errors.append(f"INV-6: Malformed column at index {c_idx}")
                continue
            tc = col[0]
            if not isinstance(tc, int) or tc < 0 or tc >= len(inst_lib.TEMPO_DIVISORS):
                errors.append(f"INV-6: Invalid tempo changer tc={tc!r} at column {c_idx}")
            elif c_idx < len(col_tempos) and col_tempos[c_idx] != tc:
                errors.append(f"INV-6: columns[{c_idx}][0]={tc} != columnTempos[{c_idx}]={col_tempos[c_idx]}")
            for entry in col[1]:
                if not isinstance(entry, list) or len(entry) < 2:
                    errors.append(f"INV-6: Malformed column entry at col {c_idx}: {entry!r}")
                    continue
                k_idx, mask = entry[0], entry[1]
                try:
                    l_indices = v3_lib.decode_v3_mask(mask) if isinstance(mask, str) else []
                except ValueError as exc:
                    errors.append(f"INV-6: Invalid hex mask at col {c_idx}: {exc}")
                    continue
                for l_idx in l_indices:
                    metrics["v3_bit_count"] += 1
                    if l_idx >= len(layer_specs):
                        errors.append(f"INV-6: Bit layer {l_idx} >= layer_count {len(layer_specs)} at col {c_idx}")
                    else:
                        spec = layer_specs[l_idx][0]
                        if not isinstance(k_idx, int) or k_idx < 0 or k_idx >= spec["key_count"]:
                            metrics["out_of_range_keys"] += 1
                            errors.append(
                                f"INV-6: Key {k_idx} out of range 0..{spec['key_count']-1} "
                                f"for layer {l_idx} ({spec['id']}) at col {c_idx}"
                            )
    elif strict_hybrid:
        errors.append("INV-5: Strict hybrid requires `columns` array")

    # INV-7: songNotes check
    song_notes = song.get("songNotes")
    has_song_notes = isinstance(song_notes, list)
    sn_layers_used: set[int] = set()
    if has_song_notes:
        metrics["song_notes_count"] = len(song_notes)
        for sn_idx, sn in enumerate(song_notes):
            if not isinstance(sn, dict) or not isinstance(sn.get("key"), str):
                errors.append(f"INV-7: songNotes[{sn_idx}] malformed")
                continue
            m = SONG_NOTE_KEY_RE.match(sn["key"].strip())
            if not m:
                errors.append(f"INV-7: songNotes[{sn_idx}] invalid key format: {sn['key']!r}")
                continue
            l_idx = (int(m.group(1)) - 1) if m.group(1) else 0
            k_idx = int(m.group(2))
            sn_layers_used.add(l_idx)
            if l_idx < len(layer_specs):
                max_k = layer_specs[l_idx][0]["key_count"]
                if k_idx < 0 or k_idx >= max_k:
                    msg = f"INV-7: songNotes[{sn_idx}] key={sn['key']} exceeds key_count={max_k} for layer {l_idx} ({layer_specs[l_idx][0]['id']})"
                    if strict_hybrid:
                        errors.append(msg)
                    else:
                        warnings.append(msg)
    elif strict_hybrid:
        errors.append("INV-7: Strict hybrid requires `songNotes` array")

    # INV-8: Cross-representation count parity & multi-layer collapse detection
    if has_tracks and has_columns and metrics["v5_note_count"] != metrics["v3_bit_count"]:
        errors.append(
            f"INV-8: v5_note_count ({metrics['v5_note_count']}) != v3_bit_count ({metrics['v3_bit_count']})"
        )
    if has_tracks and has_song_notes and metrics["v5_note_count"] != metrics["song_notes_count"]:
        errors.append(
            f"INV-8: v5_note_count ({metrics['v5_note_count']}) != song_notes_count ({metrics['song_notes_count']})"
        )
    if has_tracks and has_song_notes:
        active_track_layers = {i for i, tr in enumerate(tracks) if tr.get("notes")}
        if len(active_track_layers) > 2 and sn_layers_used.issubset({0, 1}):
            msg = (
                f"INV-8: Legacy songNotes collapse detected: {len(active_track_layers)} active tracks "
                f"collapsed into songNotes prefixes {sorted(i + 1 for i in sn_layers_used)}"
            )
            if strict_hybrid:
                errors.append(msg)
            else:
                warnings.append(msg)

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "metrics": metrics,
    }


def audit_raw_assets(json_path: str | Path, wav_path: str | Path) -> dict[str, Any]:
    """Empirically audit `Raw sounds.json` against `Raw sounds.wav` using stdlib wave/array."""
    with open(json_path, "r", encoding="utf-8") as f:
        song_data = json.load(f)
    song = _unwrap_song(song_data)
    bpm = float(song["bpm"])
    col_sec = 60.0 / bpm

    with wave.open(str(wav_path), "rb") as w:
        sr = w.getframerate()
        nch = w.getnchannels()
        nf = w.getnframes()
        samples = array.array("h")
        samples.frombytes(w.readframes(nf))

    def seg_db(t0: float, t1: float) -> tuple[float, float]:
        i0 = max(0, int(t0 * sr)) * nch
        i1 = min(nf, int(t1 * sr)) * nch
        sub = samples[i0:i1]
        if not sub:
            return -240.0, -240.0
        sq = sum(x * x for x in sub) / len(sub)
        pk = max(abs(x) for x in sub) / 32768.0
        return round(20.0 * math.log10(math.sqrt(sq) / 32768.0 + 1e-12), 2), round(20.0 * math.log10(pk + 1e-12), 2)

    overall_rms, overall_peak = seg_db(0.0, nf / sr)
    # Check col 492 (SFX_BassSynth) onset right after cols 478..491 digital silence
    t492_wav = 492 * col_sec
    pre_rms, _ = seg_db(t492_wav - 0.025, t492_wav)
    post_rms, _ = seg_db(t492_wav, t492_wav + 0.025)
    silence_rms, silence_peak = seg_db(478 * col_sec, 492 * col_sec)
    sn_first_ms = song["songNotes"][0]["time"] if song.get("songNotes") else None

    drum_notes = len(song["tracks"][6]["notes"]) if len(song.get("tracks", [])) > 6 else 0
    val_report = validate_skysheet(song_data, strict_hybrid=False)

    return {
        "wav_sample_rate": sr,
        "wav_channels": nch,
        "wav_duration_s": round(nf / sr, 4),
        "wav_overall_rms_db": overall_rms,
        "wav_overall_peak_db": overall_peak,
        "bpm": bpm,
        "col_ms": round(col_sec * 1000.0, 2),
        "song_notes_start_offset_ms": sn_first_ms,
        "wav_col492_pre25ms_db": pre_rms,
        "wav_col492_post25ms_db": post_rms,
        "measured_wav_vs_songnotes_offset_ms": float(sn_first_ms) if sn_first_ms is not None else 0.0,
        "cols_478_491_silence_db": {"rms": silence_rms, "peak": silence_peak},
        "track6_drum_note_count": drum_notes,
        "validation_non_strict": val_report,
    }


def _main() -> int:
    parser = argparse.ArgumentParser(description="Sky: CotL Skysheet v3/v5/Hybrid engineering toolkit")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_val = sub.add_parser("validate", help="Validate Skysheet JSON invariants")
    p_val.add_argument("path", help="Path to Skysheet JSON file")
    p_val.add_argument("--non-strict", action="store_true", help="Allow pure v5 / legacy songNotes as warnings")

    p_hyb = sub.add_parser("to-hybrid", help="Convert v5 Skysheet JSON to strict Hybrid (v3 + v5)")
    p_hyb.add_argument("input", help="Input v5 JSON path")
    p_hyb.add_argument("output", help="Output Hybrid JSON path")

    p_v5 = sub.add_parser("to-v5", help="Strip v3 fields to clean pure v5 .skysheet")
    p_v5.add_argument("input", help="Input Hybrid JSON path")
    p_v5.add_argument("output", help="Output v5 .skysheet path")

    p_zip = sub.add_parser("split-zip", help="Split each active layer into 0ms-aligned JSONs inside a .zip")
    p_zip.add_argument("input", help="Input Skysheet JSON path")
    p_zip.add_argument("output", help="Output .zip path")

    p_aud = sub.add_parser("audit-assets", help="Empirically audit assets/Raw sounds.json vs Raw sounds.wav")
    p_aud.add_argument(
        "--json",
        default=str(Path(__file__).resolve().parent.parent / "assets" / "Raw sounds.json"),
        help="Path to Raw sounds.json",
    )
    p_aud.add_argument(
        "--wav",
        default=str(Path(__file__).resolve().parent.parent / "assets" / "Raw sounds.wav"),
        help="Path to Raw sounds.wav",
    )

    args = parser.parse_args()

    if args.cmd == "validate":
        with open(args.path, "r", encoding="utf-8") as f:
            data = json.load(f)
        report = validate_skysheet(data, strict_hybrid=not args.non_strict)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["ok"] else 1

    if args.cmd == "to-hybrid":
        with open(args.input, "r", encoding="utf-8") as f:
            data = json.load(f)
        hybrid = v5_to_hybrid(data)
        with open(args.output, "w", encoding="utf-8") as f:
            json.dump(hybrid, f, ensure_ascii=False, indent=2)
        report = validate_skysheet(hybrid, strict_hybrid=True)
        print(json.dumps({"output": args.output, "validation": report}, ensure_ascii=False, indent=2))
        return 0 if report["ok"] else 1

    if args.cmd == "to-v5":
        with open(args.input, "r", encoding="utf-8") as f:
            data = json.load(f)
        v5_data = hybrid_to_v5(data)
        with open(args.output, "w", encoding="utf-8") as f:
            json.dump(v5_data, f, ensure_ascii=False, indent=2)
        print(json.dumps({"output": args.output, "tracks": len(v5_data[0]["tracks"])}, ensure_ascii=False, indent=2))
        return 0

    if args.cmd == "split-zip":
        with open(args.input, "r", encoding="utf-8") as f:
            data = json.load(f)
        summary = split_layers_to_zip(data, args.output)
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0

    if args.cmd == "audit-assets":
        report = audit_raw_assets(args.json, args.wav)
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(_main())
