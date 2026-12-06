"""Pure Python standard-library Standard MIDI File (SMF Format 0 & 1) binary parser.

Decodes multi-point tempo maps (0xFF 0x51), time signatures (0xFF 0x58), track names,
GM program changes, velocities, and physically simulates Sustain Pedal (CC64) with
anti-muddy re-strike cutoff and max extension clamping.
"""

from __future__ import annotations

import struct
from pathlib import Path
from typing import Any


def map_gm_program_to_sky(program: int, channel: int) -> str:
    """Map General MIDI program (0..127) and channel (0..15) to Sky built-in instrument ID."""
    if channel == 9:
        return "Drum"
    if program <= 3:
        return "GrandPiano"
    if program <= 5:
        return "WinterPiano"
    if program <= 7:
        return "Piano"
    if 8 <= program <= 11:
        return "Kalimba"
    if 12 <= program <= 13:
        return "Xylophone"
    if program in (14, 112):
        return "SmallBell"
    if program in (15, 107):
        return "Pipa"
    if 16 <= program <= 20:
        return "Aurora"
    if 21 <= program <= 23:
        return "Harmonica"
    if program == 24:
        return "ToyUkulele"
    if program == 25:
        return "Guitar"
    if 26 <= program <= 31:
        return "LightGuitar"
    if 32 <= program <= 39:
        return "Contrabass"
    if program in (40, 41, 110):
        return "Violin"
    if 42 <= program <= 43:
        return "Cello"
    if 44 <= program <= 46:
        return "Harp"
    if program == 47 or program >= 115:
        return "Drum"
    if 48 <= program <= 51:
        return "Violin"
    if 52 <= program <= 54:
        return "Aurora"
    if program in (56, 59):
        return "Trumpet"
    if program in (57, 58, 60, 61):
        return "Horn"
    if 64 <= program <= 67:
        return "Saxophone"
    if 68 <= program <= 71:
        return "Ocarina"
    if 72 <= program <= 73:
        return "TransverseFlute"
    if program == 74:
        return "Flute"
    if 75 <= program <= 76:
        return "Panflute"
    if 77 <= program <= 79:
        return "MantaOcarina"
    if 80 <= program <= 87:
        return "Flute"
    if 88 <= program <= 95:
        return "Aurora"
    if 104 <= program <= 106:
        return "Pipa"
    if 108 <= program <= 111 or program in (113, 114):
        return "HandPan"
    return "GrandPiano"


def _read_vlq(data: bytes, pos: int, end: int) -> tuple[int, int]:
    val = 0
    for _ in range(4):
        if pos >= end:
            break
        b = data[pos]
        pos += 1
        val = (val << 7) | (b & 0x7F)
        if (b & 0x80) == 0:
            break
    return val, pos


def parse_midi_bytes(
    data: bytes,
    file_name: str = "MIDI Song",
    use_pedal: bool = True,
    max_pedal_ms: float = 2500.0,
) -> dict[str, Any]:
    """Parse binary SMF (.mid/.midi) bytes into a normalized musical timeline dict."""
    if len(data) < 14 or data[:4] != b"MThd":
        raise ValueError("Invalid Standard MIDI File (.mid): missing MThd header.")

    header_len = struct.unpack(">I", data[4:8])[0]
    midi_format, num_tracks, division = struct.unpack(">HHH", data[8:14])
    is_smpte = bool(division & 0x8000)
    if is_smpte:
        fps_byte = (division >> 8) & 0xFF
        fps = -(fps_byte - 256) if fps_byte >= 128 else fps_byte
        if fps == 29:
            fps = 29.97
        sub_frames = division & 0xFF
        ticks_per_beat = max(1, int(round(fps * sub_frames * 0.5)))
    else:
        ticks_per_beat = max(1, division)

    offset = 8 + header_len
    tempo_events: list[tuple[int, int]] = [(0, 500000)]  # (tick, us_per_beat)
    time_signatures: list[dict[str, int]] = []
    key_signatures: list[dict[str, Any]] = []
    raw_buckets: dict[str, dict[str, Any]] = {}
    song_name = Path(file_name).stem.strip() or "MIDI Song"
    has_pedal_events = False
    max_tick_seen = 0

    for t_idx in range(num_tracks):
        if offset + 8 > len(data):
            break
        chunk_id = data[offset : offset + 4]
        chunk_len = struct.unpack(">I", data[offset + 4 : offset + 8])[0]
        pos = offset + 8
        end = min(len(data), pos + chunk_len)
        offset = end
        if chunk_id != b"MTrk":
            continue

        tick = 0
        running_status = 0
        track_title = ""
        channel_programs = [0] * 16
        pedal_down = [False] * 16
        active_notes: dict[tuple[int, int], list[dict[str, Any]]] = {}
        pedal_held: dict[int, list[dict[str, Any]]] = {ch: [] for ch in range(16)}

        def _emit_note(
            ch: int,
            midi: int,
            start_t: int,
            end_t: int,
            vel: int,
            prog: int,
            pedal_ext: bool,
            release_t: int | None = None,
        ) -> None:
            bucket_id = f"{t_idx}:{ch}"
            if bucket_id not in raw_buckets:
                raw_buckets[bucket_id] = {
                    "id": bucket_id,
                    "track_idx": t_idx,
                    "channel": ch,
                    "program": prog,
                    "name": track_title,
                    "notes": [],
                }
            elif track_title and not raw_buckets[bucket_id]["name"]:
                raw_buckets[bucket_id]["name"] = track_title
            raw_buckets[bucket_id]["notes"].append(
                {
                    "start_tick": start_t,
                    "end_tick": max(start_t + 1, end_t),
                    "release_tick": max(start_t + 1, release_t if release_t is not None else end_t),
                    "midi": midi,
                    "velocity": vel,
                    "channel": ch,
                    "track_id": bucket_id,
                    "pedal_extended": pedal_ext,
                }
            )

        def _close_pedal_for_key(ch: int, midi: int, close_tick: int) -> None:
            held = pedal_held[ch]
            if not held:
                return
            remaining = []
            for item in held:
                if item["midi"] == midi:
                    _emit_note(
                        ch,
                        midi,
                        item["start_tick"],
                        close_tick,
                        item["velocity"],
                        item["program"],
                        True,
                        item.get("release_tick"),
                    )
                else:
                    remaining.append(item)
            pedal_held[ch] = remaining

        def _release_all_pedal(ch: int, close_tick: int) -> None:
            for item in pedal_held[ch]:
                _emit_note(
                    ch,
                    item["midi"],
                    item["start_tick"],
                    close_tick,
                    item["velocity"],
                    item["program"],
                    True,
                    item.get("release_tick"),
                )
            pedal_held[ch].clear()

        while pos < end:
            delta, pos = _read_vlq(data, pos, end)
            tick += delta
            if tick > max_tick_seen:
                max_tick_seen = tick
            if pos >= end:
                break

            status = data[pos]
            if status < 0x80:
                status = running_status
            else:
                pos += 1
                if status < 0xF0:
                    running_status = status

            if status == 0xFF:
                if pos >= end:
                    break
                meta_type = data[pos]
                pos += 1
                meta_len, pos = _read_vlq(data, pos, end)
                data_end = min(end, pos + meta_len)
                if meta_type == 0x51 and meta_len == 3 and pos + 3 <= end:
                    us_per_beat = (data[pos] << 16) | (data[pos + 1] << 8) | data[pos + 2]
                    if us_per_beat > 0:
                        tempo_events.append((tick, us_per_beat))
                elif meta_type == 0x58 and meta_len >= 2 and pos + 2 <= end:
                    num = data[pos]
                    den_pow = data[pos + 1]
                    if num > 0 and den_pow <= 6:
                        time_signatures.append({"tick": tick, "num": num, "den": 1 << den_pow})
                elif meta_type == 0x59 and meta_len >= 2 and pos + 2 <= end:
                    sf_raw = data[pos]
                    sf = sf_raw - 256 if sf_raw >= 128 else sf_raw
                    is_minor = data[pos + 1] == 1
                    if -7 <= sf <= 7:
                        key_signatures.append(
                            {"tick": tick, "sf": sf, "is_minor": is_minor, "major_semi": (sf * 7) % 12}
                        )
                elif meta_type == 0x03 and meta_len > 0:
                    txt = data[pos:data_end].decode("utf-8", errors="ignore").replace("\x00", "").strip()
                    if txt:
                        if not track_title:
                            track_title = txt
                        if t_idx == 0 and len(txt) > 1:
                            song_name = txt
                pos = data_end
                continue

            if status in (0xF0, 0xF7):
                syx_len, pos = _read_vlq(data, pos, end)
                pos = min(end, pos + syx_len)
                continue

            ev_type = status & 0xF0
            ch = status & 0x0F

            if ev_type in (0xC0, 0xD0):
                if pos >= end:
                    break
                p1 = data[pos]
                pos += 1
                if ev_type == 0xC0:
                    channel_programs[ch] = p1
            elif ev_type in (0x80, 0x90, 0xA0, 0xB0, 0xE0):
                if pos + 1 >= end:
                    break
                d1 = data[pos]
                d2 = data[pos + 1]
                pos += 2

                if ev_type == 0xB0 and d1 == 64:
                    has_pedal_events = True
                    if use_pedal:
                        is_down = d2 >= 64
                        if pedal_down[ch] and not is_down:
                            _release_all_pedal(ch, tick)
                        pedal_down[ch] = is_down
                elif ev_type == 0x90 and d2 > 0:
                    key = (ch, d1)
                    # Anti-muddy re-strike cutoff for active or pedal-held same pitch
                    if use_pedal:
                        _close_pedal_for_key(ch, d1, tick)
                    prev_stack = active_notes.get(key)
                    if prev_stack:
                        prev = prev_stack.pop(0)
                        _emit_note(ch, d1, prev["start_tick"], tick, prev["velocity"], prev["program"], False)
                    active_notes.setdefault(key, []).append(
                        {"start_tick": tick, "velocity": d2, "program": channel_programs[ch]}
                    )
                elif ev_type == 0x80 or (ev_type == 0x90 and d2 == 0):
                    key = (ch, d1)
                    stack = active_notes.get(key)
                    if stack:
                        started = stack.pop(0)
                        if use_pedal and pedal_down[ch]:
                            pedal_held[ch].append(
                                {
                                    "midi": d1,
                                    "start_tick": started["start_tick"],
                                    "release_tick": tick,
                                    "velocity": started["velocity"],
                                    "program": started["program"],
                                }
                            )
                        else:
                            _emit_note(
                                ch, d1, started["start_tick"], tick, started["velocity"], started["program"], False
                            )
            else:
                break

        # Flush remaining notes at track end
        for (ch, midi), stack in active_notes.items():
            for started in stack:
                _emit_note(
                    ch,
                    midi,
                    started["start_tick"],
                    max(started["start_tick"] + ticks_per_beat, tick),
                    started["velocity"],
                    started["program"],
                    False,
                )
        for ch in range(16):
            _release_all_pedal(ch, tick)

    # Build deduplicated piecewise-linear tempo timeline
    tempo_events.sort(key=lambda item: item[0])
    dedup_tempos: list[tuple[int, int]] = []
    for tk, us in tempo_events:
        if dedup_tempos and dedup_tempos[-1][0] == tk:
            dedup_tempos[-1] = (tk, us)
        else:
            dedup_tempos.append((tk, us))

    tempo_timeline: list[tuple[int, float, int]] = []  # (tick, start_ms, us_per_beat)
    accum_ms = 0.0
    prev_tk = 0
    prev_us = dedup_tempos[0][1]
    for tk, us in dedup_tempos:
        if tk > prev_tk:
            accum_ms += ((tk - prev_tk) / ticks_per_beat) * (prev_us / 1000.0)
            prev_tk = tk
        prev_us = us
        tempo_timeline.append((tk, accum_ms, prev_us))

    def tick_to_ms(tk: int) -> float:
        lo, hi = 0, len(tempo_timeline) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if tempo_timeline[mid][0] <= tk:
                lo = mid
            else:
                hi = mid - 1
        seg_tk, seg_ms, seg_us = tempo_timeline[lo]
        return seg_ms + ((tk - seg_tk) / ticks_per_beat) * (seg_us / 1000.0)

    # Dominant BPM weighted by musical duration
    bpm_weights: dict[int, float] = {}
    for i, (seg_tk, seg_ms, seg_us) in enumerate(tempo_timeline):
        next_ms = tempo_timeline[i + 1][1] if i + 1 < len(tempo_timeline) else tick_to_ms(max(max_tick_seen, seg_tk + ticks_per_beat))
        dur = max(1.0, next_ms - seg_ms)
        bpm_int = max(30, min(480, int(round(60_000_000.0 / seg_us))))
        bpm_weights[bpm_int] = bpm_weights.get(bpm_int, 0.0) + dur
    dominant_bpm = max(bpm_weights.items(), key=lambda kv: kv[1])[0] if bpm_weights else 120

    # Convert note ticks -> ms and compute per-track stats
    tracks_out: list[dict[str, Any]] = []
    all_notes: list[dict[str, Any]] = []
    max_end_ms = 0.0

    for bucket in raw_buckets.values():
        if not bucket["notes"]:
            continue
        inst_guess = map_gm_program_to_sky(bucket["program"], bucket["channel"])
        converted_notes: list[dict[str, Any]] = []
        for n in bucket["notes"]:
            s_ms = tick_to_ms(n["start_tick"])
            e_ms = tick_to_ms(n["end_tick"])
            r_ms = tick_to_ms(n.get("release_tick", n["end_tick"]))
            raw_dur_ms = e_ms - s_ms
            key_dur_ms = max(1.0, r_ms - s_ms)
            # Drop DAW micro-glitches (<20ms with near-zero velocity)
            if raw_dur_ms < 20.0 and int(n["velocity"]) <= 6:
                continue
            if n["pedal_extended"] and raw_dur_ms > max_pedal_ms:
                e_ms = s_ms + max_pedal_ms
            if e_ms <= s_ms + 25.0:
                e_ms = s_ms + 60.0
            if e_ms > max_end_ms:
                max_end_ms = e_ms
            item = {
                "start_ms": s_ms,
                "end_ms": e_ms,
                "dur_ms": e_ms - s_ms,
                "key_dur_ms": key_dur_ms,
                "midi": int(n["midi"]),
                "velocity": int(n["velocity"]),
                "channel": int(n["channel"]),
                "track_id": bucket["id"],
                "pedal_extended": bool(n["pedal_extended"]),
            }
            converted_notes.append(item)
            all_notes.append(item)

        if not converted_notes:
            continue
        converted_notes.sort(key=lambda x: (x["start_ms"], x["midi"]))
        midis = [x["midi"] for x in converted_notes]
        tracks_out.append(
            {
                "id": bucket["id"],
                "track_idx": bucket["track_idx"],
                "channel": bucket["channel"],
                "program": bucket["program"],
                "name": bucket["name"] or f"Track {bucket['track_idx'] + 1} (Ch {bucket['channel'] + 1})",
                "suggested_sky_inst": inst_guess,
                "note_count": len(converted_notes),
                "min_midi": min(midis),
                "max_midi": max(midis),
                "notes": converted_notes,
            }
        )

    tracks_out.sort(key=lambda tr: (-tr["note_count"], tr["track_idx"], tr["channel"]))
    all_notes.sort(key=lambda x: (x["start_ms"], x["midi"]))

    if not time_signatures:
        time_signatures = [{"tick": 0, "num": 4, "den": 4}]
    else:
        time_signatures.sort(key=lambda ts: ts["tick"])
    key_signatures.sort(key=lambda ks: ks["tick"])

    return {
        "name": song_name,
        "format": midi_format,
        "ticks_per_beat": ticks_per_beat,
        "dominant_bpm": float(dominant_bpm),
        "tempo_change_count": len(dedup_tempos),
        "tempo_timeline": [
            {"tick": tk, "ms": ms, "us_per_beat": us} for tk, ms, us in tempo_timeline
        ],
        "time_signatures": time_signatures,
        "key_signatures": key_signatures,
        "has_pedal_events": has_pedal_events,
        "duration_ms": round(max_end_ms, 2),
        "tracks": tracks_out,
        "notes": all_notes,
    }


def parse_midi_file(
    midi_path: str | Path,
    use_pedal: bool = True,
    max_pedal_ms: float = 2500.0,
) -> dict[str, Any]:
    path = Path(midi_path)
    return parse_midi_bytes(path.read_bytes(), file_name=path.name, use_pedal=use_pedal, max_pedal_ms=max_pedal_ms)
