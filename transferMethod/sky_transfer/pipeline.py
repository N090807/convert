"""End-to-end MIDI (+ optional WAV reference & Recipe override) -> Validated Hybrid Skysheet pipeline."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

_STRUCT_DIR = str(Path(__file__).resolve().parent.parent / "struct")
if _STRUCT_DIR not in sys.path:
    sys.path.insert(0, _STRUCT_DIR)

import skysheet_utils as sku  # noqa: E402

from .arranger import arrange_quantized_midi
from .quantizer import build_adaptive_grid
from .smf_parser import parse_midi_bytes
from .wav_audit import audit_notes_with_wav


def convert_midi_bytes_to_skysheet(
    midi_bytes: bytes,
    file_name: str = "MIDI Song",
    mode: str = "1pitch",
    wav_path: str | Path | None = None,
    recipe: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Convert raw `.mid` bytes into a strictly validated Hybrid (v3+v5) Skysheet list + audit report."""
    cfg = dict(recipe or {})
    eff_mode = str(cfg.get("mode") or mode or "1pitch").lower()
    use_pedal = bool(cfg.get("use_pedal", True))
    max_pedal_ms = float(cfg.get("max_pedal_ms", 2500.0))
    tol_ms = float(cfg.get("quant_tol_ms", 18.0))

    parsed = parse_midi_bytes(midi_bytes, file_name=file_name, use_pedal=use_pedal, max_pedal_ms=max_pedal_ms)
    notes = parsed["notes"]
    wav_stats = None

    if wav_path is not None:
        notes, wav_stats = audit_notes_with_wav(
            notes,
            wav_path,
            ghost_db_threshold=float(cfg.get("wav_ghost_db_threshold", -45.0)),
            pedal_drop_db=float(cfg.get("wav_pedal_drop_db", 32.0)),
        )

    grid = build_adaptive_grid(
        notes,
        parsed["dominant_bpm"],
        tol_ms=tol_ms,
        tempo_timeline=parsed.get("tempo_timeline"),
        time_signatures=parsed.get("time_signatures"),
    )

    enabled_ids = set(cfg["enabled_track_ids"]) if isinstance(cfg.get("enabled_track_ids"), list) else None
    track_overrides = cfg.get("track_instrument_overrides") if isinstance(cfg.get("track_instrument_overrides"), dict) else {}

    v5_song, arr_metrics = arrange_quantized_midi(
        parsed,
        grid,
        mode=eff_mode,
        root_pitch_override=cfg.get("root_pitch"),
        solo_instrument=str(cfg.get("solo_instrument", "GrandPiano")),
        max_polyphony=int(cfg.get("max_polyphony", 3)),
        soft_forte=bool(cfg.get("soft_forte", False)),
        velocity_split=int(cfg.get("velocity_split", 72)),
        max_layers=int(cfg.get("max_layers", 16 if eff_mode == "free" else 12)),
        auto_balance=bool(cfg.get("auto_balance_volume", True)),
        enabled_track_ids=enabled_ids,
        track_inst_overrides=track_overrides,
    )

    if cfg.get("song_name"):
        v5_song["name"] = str(cfg["song_name"])

    hybrid_list = sku.v5_to_hybrid(v5_song, start_offset_ms=100.0)
    validation = sku.validate_skysheet(hybrid_list, strict_hybrid=True)

    report = {
        "source_name": parsed["name"],
        "source_tracks": len(parsed["tracks"]),
        "source_notes": len(parsed["notes"]),
        "has_pedal_events": parsed["has_pedal_events"],
        "tempo_change_count": parsed["tempo_change_count"],
        "arrangement": arr_metrics,
        "wav_audit": wav_stats,
        "validation": validation,
    }
    return hybrid_list, report


def convert_midi_to_skysheet(
    midi_path: str | Path,
    mode: str = "1pitch",
    wav_path: str | Path | None = None,
    recipe: dict[str, Any] | str | Path | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Load `.mid` (and optional JSON recipe file) from disk and convert to validated Hybrid Skysheet."""
    mpath = Path(midi_path)
    recipe_dict: dict[str, Any] | None = None
    if isinstance(recipe, (str, Path)):
        recipe_dict = json.loads(Path(recipe).read_text(encoding="utf-8"))
    elif isinstance(recipe, dict):
        recipe_dict = recipe
    return convert_midi_bytes_to_skysheet(
        mpath.read_bytes(),
        file_name=mpath.name,
        mode=mode,
        wav_path=wav_path,
        recipe=recipe_dict,
    )
