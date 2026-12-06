"""Sky: Children of the Light — Professional MIDI/WAV -> Skysheet Transfer Engine (Pure Python Stdlib)."""

from __future__ import annotations

import sys
from pathlib import Path

_STRUCT_DIR = str(Path(__file__).resolve().parent.parent / "struct")
if _STRUCT_DIR not in sys.path:
    sys.path.insert(0, _STRUCT_DIR)

from .arranger import arrange_quantized_midi, assign_voice_roles, select_weighted_root_pitch
from .pipeline import convert_midi_bytes_to_skysheet, convert_midi_to_skysheet
from .quantizer import build_adaptive_grid
from .smf_parser import map_gm_program_to_sky, parse_midi_bytes, parse_midi_file
from .wav_audit import audit_notes_with_wav, goertzel_db

__all__ = [
    "arrange_quantized_midi",
    "assign_voice_roles",
    "audit_notes_with_wav",
    "build_adaptive_grid",
    "convert_midi_bytes_to_skysheet",
    "convert_midi_to_skysheet",
    "goertzel_db",
    "map_gm_program_to_sky",
    "parse_midi_bytes",
    "parse_midi_file",
    "select_weighted_root_pitch",
]
