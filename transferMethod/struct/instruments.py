"""Physical & empirically measured acoustic specifications for Sky: Children of the Light instruments.

Pure Python standard library module (Python 3.10+ / 3.15 compatible, zero external deps).
RMS and Peak dBFS values were measured directly from `assets/Raw sounds.wav`
(44.1 kHz, 16-bit stereo, 0 ms aligned to `col * 0.150 s`).
"""

from __future__ import annotations

import math
import re
from typing import Any

PITCH_NAMES: list[str] = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

PITCH_TO_SEMITONE: dict[str, int] = {
    "C": 0,
    "Db": 1,
    "C#": 1,
    "D": 2,
    "Eb": 3,
    "D#": 3,
    "E": 4,
    "F": 5,
    "Gb": 6,
    "F#": 6,
    "G": 7,
    "Ab": 8,
    "G#": 8,
    "A": 9,
    "Bb": 10,
    "A#": 10,
    "B": 11,
}

TEMPO_DIVISORS: tuple[int, ...] = (1, 2, 4, 8)

MAJOR_SCALE_OFFSETS: tuple[int, ...] = (0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24)
OFFSET_TO_KEY: dict[int, int] = {off: idx for idx, off in enumerate(MAJOR_SCALE_OFFSETS)}
DIATONIC_PCS: frozenset[int] = frozenset({0, 2, 4, 5, 7, 9, 11})

SCALE_OFFSETS: dict[str, tuple[int, ...]] = {
    "MAJOR_15": MAJOR_SCALE_OFFSETS,
    "MAJOR_8": (0, 2, 4, 5, 7, 9, 11, 12),
    "BELLS_8": (0, 2, 7, 9, 12, 14, 19, 21),
    "HANDPAN_8": (0, 7, 10, 12, 15, 17, 19, 22),
    "KRILL_8": (0, 2, 4, 6, 7, 9, 11, 12),
    "MAJOR_6": (0, 2, 4, 5, 7, 9),
    "MAJOR_4": (0, 2, 4, 5),
}


def _spec(
    inst_id: str,
    key_count: int,
    shape: str,
    base_midi: int,
    pitched: bool,
    sustain: bool,
    scale_key: str,
    rms_db: float | None,
    peak_db: float | None,
    note: str = "",
) -> dict[str, Any]:
    offsets = SCALE_OFFSETS[scale_key]
    assert len(offsets) == key_count, f"{inst_id}: offset length mismatch"
    return {
        "id": inst_id,
        "key_count": key_count,
        "shape": shape,
        "base_midi": base_midi,
        "pitched": pitched,
        "sustain": sustain,
        "scale": scale_key,
        "offsets": offsets,
        "rms_db": rms_db,
        "peak_db": peak_db,
        "note": note,
    }


INSTRUMENT_SPECS: dict[str, dict[str, Any]] = {
    # Keyboards & Plucked Strings
    "GrandPiano": _spec("GrandPiano", 15, "3x5", 60, True, False, "MAJOR_15", -19.02, -5.01),
    "Piano": _spec("Piano", 15, "3x5", 60, True, False, "MAJOR_15", -19.29, -5.64),
    "WinterPiano": _spec("WinterPiano", 15, "3x5", 72, True, False, "MAJOR_15", -24.51, -11.01),
    "Harp": _spec("Harp", 15, "3x5", 48, True, False, "MAJOR_15", -19.72, -5.82),
    "Guitar": _spec("Guitar", 15, "3x5", 48, True, False, "MAJOR_15", -20.22, -7.56),
    "LightGuitar": _spec("LightGuitar", 15, "3x5", 48, True, True, "MAJOR_15", -13.31, -2.74),
    "ToyUkulele": _spec("ToyUkulele", 15, "3x5", 48, True, False, "MAJOR_15", -21.60, -7.63),
    "Contrabass": _spec("Contrabass", 15, "3x5", 24, True, False, "MAJOR_15", -16.51, -3.85),
    "Kalimba": _spec("Kalimba", 15, "3x5", 60, True, False, "MAJOR_15", -12.21, -2.58),
    "Pipa": _spec("Pipa", 15, "3x5", 48, True, False, "MAJOR_15", -25.57, -10.53),
    "Xylophone": _spec("Xylophone", 15, "3x5", 72, True, False, "MAJOR_15", -28.81, -14.05),
    # Bowed Strings
    "Violin": _spec("Violin", 15, "3x5", 60, True, True, "MAJOR_15", -17.42, -4.29),
    "Cello": _spec("Cello", 15, "3x5", 36, True, True, "MAJOR_15", -11.16, -2.43),
    # Woodwinds, Brass & Voice
    "Flute": _spec("Flute", 15, "3x5", 60, True, True, "MAJOR_15", -23.08, -10.51),
    "TransverseFlute": _spec("TransverseFlute", 15, "3x5", 60, True, True, "MAJOR_15", -12.72, -2.50),
    "Panflute": _spec("Panflute", 15, "3x5", 60, True, True, "MAJOR_15", -17.86, -6.25),
    "Ocarina": _spec("Ocarina", 15, "3x5", 60, True, True, "MAJOR_15", -15.74, -4.99),
    "MantaOcarina": _spec("MantaOcarina", 15, "3x5", 60, True, True, "MAJOR_15", -13.50, -2.98),
    "Horn": _spec("Horn", 15, "3x5", 36, True, True, "MAJOR_15", -23.74, -11.20),
    "Trumpet": _spec("Trumpet", 15, "3x5", 60, True, True, "MAJOR_15", -23.58, -9.73),
    "KrillHorn": _spec("KrillHorn", 8, "2x4", 53, True, True, "KRILL_8", -14.08, -2.83, "F3 Lydian scale"),
    "Saxophone": _spec("Saxophone", 15, "3x5", 48, True, True, "MAJOR_15", -11.83, -2.49),
    "Harmonica": _spec("Harmonica", 15, "3x5", 60, True, True, "MAJOR_15", -12.27, -2.54),
    "Aurora": _spec("Aurora", 15, "3x5", 60, True, True, "MAJOR_15", -12.74, -2.37, "variant=ah"),
    "Aurora_Eh": _spec("Aurora_Eh", 15, "3x5", 60, True, True, "MAJOR_15", -12.71, -2.37, "variant=eh"),
    "Aurora_Oo": _spec("Aurora_Oo", 15, "3x5", 60, True, True, "MAJOR_15", -12.61, -2.19, "variant=oo"),
    "Aurora_Dyn": _spec("Aurora_Dyn", 15, "3x5", 60, True, True, "MAJOR_15", -12.69, -2.19, "dynamic ah/eh/oo"),
    # Non-15-key Pitched Percussion & Bells
    "Bells": _spec("Bells", 8, "2x4", 60, True, False, "BELLS_8", -27.45, -10.86, "C-D-G-A x2"),
    "SmallBell": _spec("SmallBell", 8, "2x4", 60, True, False, "BELLS_8", -15.05, -2.90, "C-D-G-A x2"),
    "HandPan": _spec("HandPan", 8, "2x4", 50, True, False, "HANDPAN_8", -22.34, -12.87, "D3 minor/pentatonic"),
    "TriumphHandPan": _spec("TriumphHandPan", 8, "2x4", 50, True, False, "HANDPAN_8", -13.13, -2.68, "D3 minor/pentatonic"),
    # Unpitched Percussion
    "Drum": _spec("Drum", 8, "2x4", 60, False, False, "MAJOR_8", -29.93, -11.39, "cols 89..92 in Raw sounds merged Cymbals"),
    "DunDun": _spec("DunDun", 8, "2x4", 60, False, False, "MAJOR_8", -25.18, -10.63),
    "Cymbals": _spec("Cymbals", 4, "2x2", 60, False, False, "MAJOR_4", None, None, "Absent from Raw sounds.wav; samples in sky-nightly-visualizer/public/instruments/Cymbals"),
    "FortuneDrum": _spec("FortuneDrum", 4, "2x2", 60, False, False, "MAJOR_4", -12.16, -2.70),
    # SFX Synths & Calls
    "SFX_BassSynth": _spec("SFX_BassSynth", 8, "2x4", 36, True, False, "MAJOR_8", -16.36, -5.78),
    "SFX_ChimeSynth": _spec("SFX_ChimeSynth", 8, "2x4", 84, True, False, "MAJOR_8", -24.89, -9.43),
    "SFX_SineSynth": _spec("SFX_SineSynth", 8, "2x4", 72, True, False, "MAJOR_8", -14.14, -4.72),
    "SFX_Dance": _spec("SFX_Dance", 6, "2x3", 60, False, False, "MAJOR_6", -14.82, -1.86),
    "SFX_TR-909": _spec("SFX_TR-909", 8, "2x4", 60, False, False, "MAJOR_8", -16.66, -2.48),
    "SFX_BirdCall": _spec("SFX_BirdCall", 15, "3x5", 60, True, False, "MAJOR_15", -22.62, -8.35),
    "SFX_CrabCall": _spec("SFX_CrabCall", 15, "3x5", 60, True, False, "MAJOR_15", -12.65, -1.94),
    "SFX_FishCall": _spec("SFX_FishCall", 15, "3x5", 48, True, False, "MAJOR_15", -24.45, -10.08),
    "SFX_JellyCall": _spec("SFX_JellyCall", 15, "3x5", 48, True, False, "MAJOR_15", -19.06, -6.23),
    "SFX_MantaCall": _spec("SFX_MantaCall", 15, "3x5", 48, True, False, "MAJOR_15", -20.76, -5.94),
    "SFX_MothCall": _spec("SFX_MothCall", 15, "3x5", 48, True, False, "MAJOR_15", -19.82, -6.84),
    "SFX_SpiritMantaCall": _spec("SFX_SpiritMantaCall", 15, "3x5", 48, True, False, "MAJOR_15", -23.01, -10.07),
}


def _norm_key(name: str) -> str:
    return re.sub(r"[\s_-]+", "", str(name or "").strip().lower())


INSTRUMENT_ALIASES: dict[str, str] = {
    "electricguitar": "LightGuitar",
    "triumphviolin": "Violin",
    "voice": "Aurora",
    "auroraah": "Aurora",
    "auroraeh": "Aurora_Eh",
    "auroraoo": "Aurora_Oo",
    "auroradyn": "Aurora_Dyn",
    "auroradynamic": "Aurora_Dyn",
    "ukulele": "ToyUkulele",
    "bugle": "Horn",
    "tunedkrillhorn": "KrillHorn",
    "sfxkrillhorn": "KrillHorn",
    "tr909": "SFX_TR-909",
    "sfxtr909": "SFX_TR-909",
    "basssynth": "SFX_BassSynth",
    "chimesynth": "SFX_ChimeSynth",
    "sinesynth": "SFX_SineSynth",
    "birdcall": "SFX_BirdCall",
    "crabcall": "SFX_CrabCall",
    "dance": "SFX_Dance",
    "fishcall": "SFX_FishCall",
    "jellycall": "SFX_JellyCall",
    "mantacall": "SFX_MantaCall",
    "mothcall": "SFX_MothCall",
    "spiritmantacall": "SFX_SpiritMantaCall",
    # Legacy synth aliases (mapped to closest 15-key spec when validated)
    "lyre": "Piano",
    "zither": "Piano",
    "oldzither": "Piano",
    "musicbox": "WinterPiano",
}

_SPEC_BY_NORM: dict[str, dict[str, Any]] = {
    _norm_key(k): v for k, v in INSTRUMENT_SPECS.items()
}


def resolve_instrument_spec(name: str, variant: str | None = None) -> dict[str, Any]:
    """Resolve an instrument name (plus optional Aurora variant) to its physical spec."""
    norm = _norm_key(name)
    if norm in ("aurora", "voice") and variant:
        v = str(variant).strip().lower()
        if v == "eh":
            return INSTRUMENT_SPECS["Aurora_Eh"]
        if v == "oo":
            return INSTRUMENT_SPECS["Aurora_Oo"]
        if v in ("dyn", "dynamic"):
            return INSTRUMENT_SPECS["Aurora_Dyn"]
        return INSTRUMENT_SPECS["Aurora"]
    if norm in _SPEC_BY_NORM:
        return _SPEC_BY_NORM[norm]
    if norm in INSTRUMENT_ALIASES:
        return INSTRUMENT_SPECS[INSTRUMENT_ALIASES[norm]]
    raise KeyError(f"Unknown Sky instrument: {name!r}")


def parse_pitch_semitone(pitch: str | None, fallback_pitch: str = "C") -> int:
    """Resolve layer or song pitch string into semitone offset 0..11."""
    key = (pitch or "").strip() or (fallback_pitch or "C").strip()
    if key not in PITCH_TO_SEMITONE:
        raise ValueError(f"Invalid pitch string: {key!r}")
    return PITCH_TO_SEMITONE[key]


def sky_key_to_midi(
    key_idx: int,
    inst_name: str,
    pitch_semitone: int = 0,
    variant: str | None = None,
) -> int:
    """Map 0-based Sky key index to absolute MIDI note number for a given instrument & pitch."""
    spec = resolve_instrument_spec(inst_name, variant=variant)
    offsets = spec["offsets"]
    if key_idx < 0 or key_idx >= len(offsets):
        raise ValueError(
            f"Key index {key_idx} out of range 0..{len(offsets) - 1} for {spec['id']}"
        )
    eff_pitch = pitch_semitone if spec["pitched"] else 0
    return int(spec["base_midi"] + eff_pitch + offsets[key_idx])


def midi_to_sky_key(
    midi: int,
    inst_name: str,
    pitch_semitone: int = 0,
    variant: str | None = None,
) -> tuple[int, int]:
    """Map absolute MIDI note to `(best_key_idx, signed_semitone_error)`.

    `signed_semitone_error = midi - actual_midi` (0 means exact physical match).
    """
    spec = resolve_instrument_spec(inst_name, variant=variant)
    eff_pitch = pitch_semitone if spec["pitched"] else 0
    base = spec["base_midi"] + eff_pitch
    offsets = spec["offsets"]

    best_idx = 0
    best_err = midi - (base + offsets[0])
    for idx, off in enumerate(offsets[1:], start=1):
        err = midi - (base + off)
        if abs(err) < abs(best_err):
            best_idx = idx
            best_err = err
    return best_idx, int(best_err)


def recommend_volume(
    inst_name: str,
    target_rms_db: float = -18.0,
    base_volume: int = 90,
    variant: str | None = None,
) -> int:
    """Suggest a Sky track volume (35..100) compensating for measured natural RMS differences."""
    spec = resolve_instrument_spec(inst_name, variant=variant)
    rms_db = spec["rms_db"]
    if rms_db is None:
        return max(35, min(100, int(base_volume)))
    gain_db = target_rms_db - rms_db
    # Apply gentle 60% compensation so dynamic character is preserved while preventing masking
    scaled = base_volume * math.pow(10.0, (gain_db * 0.6) / 20.0)
    return max(35, min(100, int(round(scaled))))


if __name__ == "__main__":
    assert midi_to_sky_key(67, "Bells", 0) == (2, 0)
    assert midi_to_sky_key(57, "HandPan", 0) == (1, 0)
    assert midi_to_sky_key(59, "KrillHorn", 0) == (3, 0)
    assert midi_to_sky_key(60, "Aurora", 0, variant="eh") == (0, 0)
    print(f"instruments.py self-test OK ({len(INSTRUMENT_SPECS)} specs loaded)")
