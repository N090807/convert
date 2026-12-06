"""CLI entrypoint for `python -m sky_transfer`."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

_STRUCT_DIR = str(Path(__file__).resolve().parent.parent / "struct")
if _STRUCT_DIR not in sys.path:
    sys.path.insert(0, _STRUCT_DIR)

import skysheet_utils as sku  # noqa: E402

from .arranger import assign_voice_roles, select_weighted_root_pitch
from .pipeline import convert_midi_to_skysheet
from .quantizer import build_adaptive_grid
from .smf_parser import parse_midi_file


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="python -m sky_transfer",
        description="Sky: CotL MIDI/WAV -> Skysheet Transfer Engine (Pure Python Stdlib)",
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ins = sub.add_parser("inspect", help="Inspect a .mid file's tracks, BPM, pedal, and optimal root pitch")
    p_ins.add_argument("midi", help="Path to input .mid/.midi file")

    p_conv = sub.add_parser("convert", help="Convert a .mid file into a validated Hybrid/v5 Skysheet")
    p_conv.add_argument("midi", help="Path to input .mid/.midi file")
    p_conv.add_argument("-o", "--output", required=True, help="Output .json / .skysheet path")
    p_conv.add_argument("--mode", choices=("1pitch", "free", "solo"), default="1pitch")
    p_conv.add_argument("--pitch", default="AUTO", help="Root pitch override (AUTO or C..B)")
    p_conv.add_argument("--solo-inst", default="GrandPiano", help="15-key instrument for solo mode")
    p_conv.add_argument("--max-polyphony", type=int, default=3, help="Max simultaneous keys in solo mode")
    p_conv.add_argument("--soft-forte", action="store_true", help="Enable Soft/Forte velocity layer split")
    p_conv.add_argument("--max-layers", type=int, default=16, help="Maximum number of output layers")
    p_conv.add_argument("--no-pedal", action="store_true", help="Disable CC64 sustain pedal simulation")
    p_conv.add_argument("--no-rms-balance", action="store_true", help="Disable RMS-based volume balancing")
    p_conv.add_argument("--wav", default=None, help="Optional reference .wav file for Goertzel DSP audit")
    p_conv.add_argument("--recipe", default=None, help="Optional per-song JSON recipe overrides")
    p_conv.add_argument("--v5-only", action="store_true", help="Emit clean pure v5 .skysheet instead of Hybrid")
    p_conv.add_argument("--zip", dest="zip_out", default=None, help="Also export 0ms-aligned per-layer .zip")

    args = parser.parse_args()

    if args.cmd == "inspect":
        parsed = parse_midi_file(args.midi)
        grid = build_adaptive_grid(parsed["notes"], parsed["dominant_bpm"])
        assign_voice_roles(grid["quantized_notes"])
        pitch_name, _, pct = select_weighted_root_pitch(grid["quantized_notes"])
        summary = {
            "name": parsed["name"],
            "dominant_bpm": parsed["dominant_bpm"],
            "tempo_change_count": parsed["tempo_change_count"],
            "has_pedal_events": parsed["has_pedal_events"],
            "duration_ms": parsed["duration_ms"],
            "total_notes": len(parsed["notes"]),
            "recommended_root_pitch": pitch_name,
            "in_scale_pct": pct,
            "tracks": [
                {
                    "id": tr["id"],
                    "name": tr["name"],
                    "channel": tr["channel"],
                    "program": tr["program"],
                    "suggested_sky_inst": tr["suggested_sky_inst"],
                    "note_count": tr["note_count"],
                    "midi_range": [tr["min_midi"], tr["max_midi"]],
                }
                for tr in parsed["tracks"]
            ],
        }
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0

    if args.cmd == "convert":
        recipe_cfg: dict = {}
        if args.recipe:
            recipe_cfg = json.loads(Path(args.recipe).read_text(encoding="utf-8"))
        recipe_cfg.setdefault("mode", args.mode)
        if args.pitch and args.pitch.upper() != "AUTO":
            recipe_cfg["root_pitch"] = args.pitch
        recipe_cfg.setdefault("solo_instrument", args.solo_inst)
        recipe_cfg.setdefault("max_polyphony", args.max_polyphony)
        if args.soft_forte:
            recipe_cfg["soft_forte"] = True
        recipe_cfg.setdefault("max_layers", args.max_layers)
        if args.no_pedal:
            recipe_cfg["use_pedal"] = False
        if args.no_rms_balance:
            recipe_cfg["auto_balance_volume"] = False

        hybrid_list, report = convert_midi_to_skysheet(
            args.midi,
            mode=recipe_cfg["mode"],
            wav_path=args.wav,
            recipe=recipe_cfg,
        )
        out_payload = sku.hybrid_to_v5(hybrid_list) if args.v5_only else hybrid_list
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(out_payload, ensure_ascii=False, indent=2), encoding="utf-8")

        if args.zip_out:
            report["zip_export"] = sku.split_layers_to_zip(hybrid_list, args.zip_out)

        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["validation"]["ok"] else 1

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
