"""Automated end-to-end test suite for `sky_transfer` (SMF parser, quantizer, 3-mode arranger, WAV Goertzel audit, CLI)."""

from __future__ import annotations

import array
import json
import math
import struct
import subprocess
import sys
import tempfile
import unittest
import wave
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))
if str(ROOT_DIR / "struct") not in sys.path:
    sys.path.insert(0, str(ROOT_DIR / "struct"))

import skysheet_utils as sku  # noqa: E402
from sky_transfer import (  # noqa: E402
    audit_notes_with_wav,
    convert_midi_bytes_to_skysheet,
    parse_midi_bytes,
)


def _vlq(val: int) -> bytes:
    buf = [val & 0x7F]
    val >>= 7
    while val:
        buf.append((val & 0x7F) | 0x80)
        val >>= 7
    return bytes(reversed(buf))


def _make_track(events: list[tuple[int, bytes]]) -> bytes:
    """Build an MTrk chunk from absolute-tick `(tick, raw_event_bytes)` tuples."""
    ordered = sorted(events, key=lambda e: e[0])
    body = bytearray()
    prev = 0
    for tk, raw in ordered:
        delta = max(0, tk - prev)
        body.extend(_vlq(delta))
        body.extend(raw)
        prev = tk
    body.extend(b"\x00\xff\x2f\x00")  # End of Track
    return b"MTrk" + struct.pack(">I", len(body)) + bytes(body)


def _make_smf(tracks_bytes: list[bytes], ppqn: int = 480) -> bytes:
    hdr = b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks_bytes), ppqn)
    return hdr + b"".join(tracks_bytes)


def _make_chromatic_midi() -> bytes:
    """Synthesize a 2-track MIDI spanning all 12 chromatic pitch classes, wide octaves, CC64 pedal, and tempo shift."""
    # Track 0: tempo 120 BPM at tick 0, tempo 150 BPM at tick 2880
    t0 = _make_track(
        [
            (0, b"\xff\x03\x0dChromaticTest"),
            (0, b"\xff\x51\x03" + (500000).to_bytes(3, "big")),
            (2880, b"\xff\x51\x03" + (400000).to_bytes(3, "big")),
        ]
    )
    # Track 1: Piano (prog 0) playing all 12 chromatic notes C4..B4 + C5 with CC64 pedal + bass notes C2, G2
    ev1: list[tuple[int, bytes]] = [(0, b"\xc0\x00"), (0, b"\xb0\x40\x7f")]  # CC64 pedal down
    for i, midi in enumerate(range(60, 73)):
        st = i * 240
        ev1.append((st, bytes([0x90, midi, 95 if i % 2 == 0 else 55])))
        ev1.append((st + 120, bytes([0x80, midi, 0])))
    # Release pedal at tick 3200
    ev1.append((3200, b"\xb0\x40\x00"))
    # Add bass chords + simultaneous accidental F#4 against G4 to test anti-clash
    ev1.extend(
        [
            (0, bytes([0x90, 48, 85])),
            (960, bytes([0x80, 48, 0])),
            (960, bytes([0x90, 43, 85])),
            (1920, bytes([0x80, 43, 0])),
            # Dense 5-note chord at tick 1920 to test Solo polyphony cap
            (1920, bytes([0x90, 60, 90])),
            (1920, bytes([0x90, 64, 82])),
            (1920, bytes([0x90, 66, 70])),  # F#4 accidental clashing with G4
            (1920, bytes([0x90, 67, 88])),
            (1920, bytes([0x90, 72, 100])),
            (2400, bytes([0x80, 60, 0])),
            (2400, bytes([0x80, 64, 0])),
            (2400, bytes([0x80, 66, 0])),
            (2400, bytes([0x80, 67, 0])),
            (2400, bytes([0x80, 72, 0])),
        ]
    )
    t1 = _make_track(ev1)

    # Track 2: Violin (prog 40) sustained lead phrase
    ev2: list[tuple[int, bytes]] = [
        (0, b"\xc1\x28"),
        (0, bytes([0x91, 72, 100])),
        (960, bytes([0x81, 72, 0])),
        (1440, bytes([0x91, 76, 98])),
        (2400, bytes([0x81, 76, 0])),
    ]
    t2 = _make_track(ev2)
    return _make_smf([t0, t1, t2])


def _write_test_wav(path: Path, sr: int = 22050) -> None:
    """Create a 2.0s WAV containing A4 (440 Hz) from 0.0..0.35s, then silence (tests pedal trim & ghost note)."""
    n_samples = int(sr * 2.0)
    pcm = array.array("h", [0] * n_samples)
    for i in range(int(sr * 0.35)):
        t = i / sr
        env = 1.0 if t < 0.25 else max(0.0, 1.0 - (t - 0.25) / 0.10)
        val = int(20000 * env * math.sin(2.0 * math.pi * 440.0 * t))
        pcm[i] = val
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())


class TestSkyTransferPipeline(unittest.TestCase):
    def test_smf_cc64_pedal_and_tempo_map(self) -> None:
        raw = _make_chromatic_midi()
        parsed = parse_midi_bytes(raw, "test.mid", use_pedal=True)
        self.assertTrue(parsed["has_pedal_events"])
        self.assertEqual(parsed["tempo_change_count"], 2)
        self.assertGreaterEqual(len(parsed["tracks"]), 2)
        self.assertGreater(len(parsed["notes"]), 15)

    def test_free_pitch_mode_preserves_all_12_chromatic_pcs(self) -> None:
        raw = _make_chromatic_midi()
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "chromatic.mid", mode="free", recipe={"soft_forte": True})
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertEqual(rep["validation"]["metrics"]["bad_notes"], 0)
        self.assertEqual(rep["validation"]["metrics"]["octave_folds"], 0)
        # Verify all 12 chromatic pitch classes exist in emitted tracks
        emitted_pcs = {
            entry[1] % 12
            for tr in hyb[0]["tracks"]
            for entry in tr["notes"]
        }
        self.assertEqual(emitted_pcs, set(range(12)))

    def test_one_pitch_mode_invariants_and_pitch_inheritance(self) -> None:
        raw = _make_chromatic_midi()
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "onepitch.mid", mode="1pitch")
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertEqual(rep["validation"]["metrics"]["bad_notes"], 0)
        for tr in hyb[0]["tracks"]:
            self.assertEqual(tr["instrument"]["pitch"], "")

    def test_solo_mode_single_layer_and_polyphony_cap(self) -> None:
        raw = _make_chromatic_midi()
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "solo.mid", mode="solo", recipe={"max_polyphony": 3})
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertEqual(len(hyb[0]["tracks"]), 1)
        self.assertEqual(rep["validation"]["metrics"]["bad_notes"], 0)
        # Ensure no column exceeds 3 simultaneous keys
        col_counts: dict[int, int] = {}
        for entry in hyb[0]["tracks"][0]["notes"]:
            col_counts[entry[0]] = col_counts.get(entry[0], 0) + 1
        self.assertLessEqual(max(col_counts.values()), 3)

    def test_wav_goertzel_ghost_filter_and_pedal_trim(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "ref.wav"
            _write_test_wav(wav_p)
            notes = [
                # Real A4 note (MIDI 69) with overly long 1.8s MIDI pedal tail -> should trim near ~0.35s
                {"start_ms": 0.0, "end_ms": 1800.0, "dur_ms": 1800.0, "midi": 69, "velocity": 95, "channel": 0, "track_id": "1:0"},
                # Weak ghost C5 (MIDI 72) at 0.05s while WAV only has 440Hz -> should be filtered out
                {"start_ms": 50.0, "end_ms": 200.0, "dur_ms": 150.0, "midi": 72, "velocity": 20, "channel": 0, "track_id": "1:0"},
            ]
            audited, stats = audit_notes_with_wav(notes, wav_p)
            self.assertEqual(stats["ghost_notes_removed"], 1)
            self.assertEqual(stats["pedal_tails_trimmed"], 1)
            self.assertEqual(len(audited), 1)
            self.assertLess(audited[0]["end_ms"], 700.0)

    def test_cli_convert_and_zip_export(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            mid_p = Path(td) / "demo.mid"
            out_p = Path(td) / "out.json"
            zip_p = Path(td) / "layers.zip"
            mid_p.write_bytes(_make_chromatic_midi())

            proc = subprocess.run(
                [sys.executable, "-m", "sky_transfer", "convert", str(mid_p), "-o", str(out_p), "--mode", "1pitch", "--zip", str(zip_p)],
                cwd=str(ROOT_DIR),
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            out_data = json.loads(out_p.read_text(encoding="utf-8"))
            vrep = sku.validate_skysheet(out_data, strict_hybrid=True)
            self.assertTrue(vrep["ok"], vrep)
            with zipfile.ZipFile(zip_p) as zf:
                self.assertGreaterEqual(len(zf.namelist()), 2)

    def test_pillar1_triplet_6_8_and_multi_tempo_grid(self) -> None:
        # 1a) Continuous triplet melody at 120 BPM (1/3 beat = 160 ticks at 480 ppqn) in 6/8
        t0 = _make_track(
            [
                (0, b"\xff\x51\x03" + (500000).to_bytes(3, "big")),  # 120 BPM
                (0, b"\xff\x58\x04\x06\x03\x18\x08"),  # 6/8 time signature
            ]
        )
        ev1: list[tuple[int, bytes]] = [(0, b"\xc0\x00")]
        pitches = [60, 62, 64, 65, 67, 69, 71, 72]
        for i in range(18):
            st = i * 160  # exact 1/3 beat triplets
            m = pitches[i % len(pitches)]
            ev1.append((st, bytes([0x90, m, 90])))
            ev1.append((st + 130, bytes([0x80, m, 0])))
        raw_triplet = _make_smf([t0, _make_track(ev1)], ppqn=480)
        hyb, rep = convert_midi_bytes_to_skysheet(raw_triplet, "triplet68.mid", mode="1pitch")
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertEqual(rep["arrangement"]["bpm"], 180)
        self.assertTrue(rep["arrangement"]["is_triplet_grid"])
        self.assertLessEqual(rep["arrangement"]["median_quant_error_ms"], 1.5)

        # 1b) Multi-tempo 100 BPM -> 150 BPM shares clean 200ms subdivision at 150 BPM
        t0_mt = _make_track(
            [
                (0, b"\xff\x51\x03" + (600000).to_bytes(3, "big")),  # 100 BPM (600ms/beat)
                (480 * 8, b"\xff\x51\x03" + (400000).to_bytes(3, "big")),  # 150 BPM (400ms/beat)
            ]
        )
        ev_mt: list[tuple[int, bytes]] = [(0, b"\xc0\x00")]
        for i in range(16):
            st = i * 480
            ev_mt.append((st, bytes([0x90, 60 + (i % 5) * 2, 88])))
            ev_mt.append((st + 360, bytes([0x80, 60 + (i % 5) * 2, 0])))
        raw_mt = _make_smf([t0_mt, _make_track(ev_mt)], ppqn=480)
        hyb_mt, rep_mt = convert_midi_bytes_to_skysheet(raw_mt, "multitempo.mid", mode="1pitch")
        self.assertTrue(rep_mt["validation"]["ok"], rep_mt["validation"])
        self.assertLessEqual(rep_mt["arrangement"]["median_quant_error_ms"], 2.0)

    def test_pillar2_bimanual_single_track_piano_split(self) -> None:
        # Single Piano track spanning C2 (36) to G5 (79) with simultaneous LH + RH chords
        t0 = _make_track([(0, b"\xff\x51\x03" + (500000).to_bytes(3, "big"))])
        ev: list[tuple[int, bytes]] = [(0, b"\xc0\x00")]
        lh_notes = [36, 43, 48, 41, 45, 48, 43, 47, 50, 36, 43, 48]
        rh_notes = [72, 74, 76, 77, 79, 76, 74, 71, 74, 72, 76, 79]
        for i in range(16):
            st = i * 480
            lh = lh_notes[i % len(lh_notes)]
            rh = rh_notes[i % len(rh_notes)]
            ev.append((st, bytes([0x90, lh, 82])))
            ev.append((st, bytes([0x90, rh, 96])))
            ev.append((st + 400, bytes([0x80, lh, 0])))
            ev.append((st + 400, bytes([0x80, rh, 0])))
        raw = _make_smf([t0, _make_track(ev)], ppqn=480)
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "bimanual_piano.mid", mode="1pitch")
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertEqual(rep["arrangement"]["bimanual_splits"], 1)
        self.assertEqual(len(hyb[0]["tracks"]), 2)
        inst_names = [tr["instrument"]["name"] for tr in hyb[0]["tracks"]]
        self.assertIn("GrandPiano", inst_names)
        self.assertTrue(any(name in ("Harp", "Contrabass") for name in inst_names), inst_names)

    def test_pillar3_harmonic_minor_e7_to_am_selects_c_root(self) -> None:
        # Piece in A harmonic minor (A, B, C, D, E, F, G#) with E7 -> Am final cadence
        t0 = _make_track(
            [
                (0, b"\xff\x51\x03" + (500000).to_bytes(3, "big")),
                (0, b"\xff\x59\x02\x00\x01"),  # Key signature: 0 sharps, Minor (A minor)
            ]
        )
        ev: list[tuple[int, bytes]] = [(0, b"\xc0\x00")]
        # Bars 1-2: Am -> Dm -> E7 (with G#!) -> Am -> E7 -> Am cadence
        chords = [
            (45, [60, 64, 69]),  # Am
            (50, [62, 65, 69]),  # Dm
            (52, [64, 68, 71, 74]),  # E7 (G#4 = 68)
            (45, [60, 64, 69]),  # Am
            (52, [64, 68, 71, 74]),  # E7 (G#4 = 68)
            (52, [64, 68, 71]),  # E major (G#4 = 68)
            (45, [60, 64, 69]),  # Am cadence
            (45, [57, 64, 69]),  # Final A minor tonic
        ]
        for idx, (bass, upper) in enumerate(chords):
            st = idx * 480
            ev.append((st, bytes([0x90, bass, 95])))
            ev.append((st + 440, bytes([0x80, bass, 0])))
            for u in upper:
                ev.append((st, bytes([0x90, u, 92])))
                ev.append((st + 440, bytes([0x80, u, 0])))
        raw = _make_smf([t0, _make_track(ev)], ppqn=480)
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "a_harmonic_minor.mid", mode="1pitch")
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertEqual(hyb[0]["pitch"], "C")

    def test_pillar4_grace_note_decollision(self) -> None:
        # Short grace note F#4 (66, 35ms) 30ms before G4 (67, 450ms) at beat 1 (480 ticks = 500ms)
        t0 = _make_track([(0, b"\xff\x51\x03" + (500000).to_bytes(3, "big"))])
        ev: list[tuple[int, bytes]] = [
            (0, b"\xc0\x00"),
            (0, bytes([0x90, 60, 90])),
            (400, bytes([0x80, 60, 0])),
            # Grace note at tick 450 (~468.75ms, dur ~31ms) before principal at tick 480 (500ms)
            (450, bytes([0x90, 66, 75])),
            (480, bytes([0x80, 66, 0])),
            (480, bytes([0x90, 67, 98])),
            (920, bytes([0x80, 67, 0])),
            (960, bytes([0x90, 72, 95])),
            (1400, bytes([0x80, 72, 0])),
        ]
        raw = _make_smf([t0, _make_track(ev)], ppqn=480)
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "grace_test.mid", mode="1pitch")
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        self.assertGreaterEqual(rep["arrangement"]["grace_notes_resolved"], 1)
        # Ensure no column has a minor-2nd clash
        by_col: dict[int, list[int]] = {}
        for entry in hyb[0]["tracks"][0]["notes"]:
            by_col.setdefault(entry[0], []).append(entry[1])
        for midis in by_col.values():
            for a in midis:
                for b in midis:
                    self.assertNotEqual(abs(a - b), 1)

    def test_pillar5_semantic_gm_drums_and_cap(self) -> None:
        from sky_transfer.arranger import map_gm_drum_to_sky_key

        self.assertEqual(map_gm_drum_to_sky_key(35, 8)[0], 0)
        self.assertEqual(map_gm_drum_to_sky_key(36, 8)[0], 0)
        self.assertEqual(map_gm_drum_to_sky_key(38, 8)[0], 2)
        self.assertEqual(map_gm_drum_to_sky_key(42, 8)[0], 5)
        self.assertEqual(map_gm_drum_to_sky_key(46, 8)[0], 7)

        # Simultaneous 4-drum hit (Kick 36 + Snare 38 + Closed Hat 42 + Mid Tom 47) -> capped at 2 (Kick + Snare)
        t0 = _make_track([(0, b"\xff\x51\x03" + (500000).to_bytes(3, "big"))])
        ev: list[tuple[int, bytes]] = []
        for beat in range(4):
            st = beat * 480
            for dm in (36, 38, 42, 47):
                ev.append((st, bytes([0x99, dm, 95])))
                ev.append((st + 120, bytes([0x89, dm, 0])))
        raw = _make_smf([t0, _make_track(ev)], ppqn=480)
        hyb, rep = convert_midi_bytes_to_skysheet(raw, "drums_ch10.mid", mode="1pitch")
        self.assertTrue(rep["validation"]["ok"], rep["validation"])
        drum_notes = hyb[0]["tracks"][0]["notes"]
        by_col: dict[int, list[int]] = {}
        for entry in drum_notes:
            by_col.setdefault(entry[0], []).append(entry[1])
        self.assertTrue(all(len(v) <= 2 for v in by_col.values()), by_col)
        # Kick (key 0 -> MIDI 60) and Snare (key 2 -> MIDI 64) should win over Tom & Closed Hat
        first_col_midis = set(next(iter(by_col.values())))
        self.assertEqual(first_col_midis, {60, 64})


if __name__ == "__main__":
    unittest.main()
