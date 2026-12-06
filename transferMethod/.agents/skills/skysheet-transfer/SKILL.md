---
name: skysheet-transfer
description: >-
  Chuyển đổi, kiểm định bất biến, đo kiểm DSP đối chiếu WAV gốc và hậu kỳ Skysheet
  (v3 / v5 / Hybrid) cho Sky: Children of the Light (Free Pitch, 1 Pitch, Solo 15 phím,
  tách layer .zip khớp 0 ms). Kích hoạt khi xử lý MIDI, WAV, hoặc Skysheet JSON.
---

# Skysheet Transfer & Empirical Audit Workflow

Tài liệu gốc đầy đủ nằm tại [SKILLS.md](../../../SKILLS.md). Bộ công cụ Python stdlib nằm tại `struct/`.

## 1. Chọn đúng dòng sản phẩm trước khi viết code

1. **Free Pitch (Full Chromatic):** Giữ 100% dấu hóa (`bad_notes == 0`, `octave_folds == 0`), phân rã pitch-class vào ít layer dịch giọng nhất, tách `Soft / Forte` theo velocity.
2. **1 Pitch (In-Game Multi-Layer):** Mọi track đặt `"pitch": ""`, chọn `song.pitch` tối ưu theo trọng số giai điệu/bass, xử lý dấu hóa có ngữ cảnh tránh quãng 2 thứ (`1 semitone`) va chạm bè trầm.
3. **Solo 1 Nhạc cụ (15 phím, 1 Pitch):** 1 track duy nhất, giữ Skyline Melody + Bass phách mạnh, tối đa `<= 3` phím đồng thời ở phách mạnh, lọc nốt lặp `< 60 ms`.
4. **Hậu kỳ & Tiện ích:** Chuyển đổi hai chiều `v5 ↔ Hybrid (v3 + v5)`, tách từng layer ra `.zip` đồng bộ `0 ms`, cắt lỗi dính pedal đối chiếu WAV gốc.

## 2. Dùng đúng module chuẩn trong `struct/`

Vì tên thư mục `struct` trùng với module chuẩn `struct` của Python, import theo mẫu:

```python
import sys
from pathlib import Path

sys.path.insert(0, str(Path("struct").resolve()))
import instruments as inst_lib
import skysheet_utils as sku
import v3 as v3_lib
```

- Tra cứu thang âm & tầm cử thực tế của 44 nhạc cụ: `inst_lib.resolve_instrument_spec(name, variant=...)`.
- Ánh xạ MIDI ↔ Sky Key chuẩn xác: `inst_lib.midi_to_sky_key(midi, inst_name, pitch_semitone, variant=...)`.
- Cân bằng âm lượng dựa trên RMS thực đo từ `Raw sounds.wav`: `inst_lib.recommend_volume(inst_name)`.
- Mã hóa/giải mã bitmask v3: `v3_lib.encode_v3_layers(...)`, `v3_lib.decode_v3_mask(...)`.

## 3. Lệnh CLI chuyển đổi, kiểm định & hậu kỳ

```powershell
# Chuyển đổi tự động MIDI -> Hybrid Skysheet (kèm tùy chọn WAV Goertzel DSP & recipe mỏng)
python -m sky_transfer inspect <input.mid>
python -m sky_transfer convert <input.mid> -o <out.json> --mode 1pitch
python -m sky_transfer convert <input.mid> -o <out.json> --mode free --soft-forte --zip <layers.zip>
python -m sky_transfer convert <input.mid> -o <out.json> --mode solo --solo-inst GrandPiano --wav <ref.wav> --recipe recipes/example_recipe.json

# Kiểm định đầy đủ 8 bất biến (strict Hybrid v3+v5)
python struct/skysheet_utils.py validate <path.json>

# Kiểm định file v5 gốc (cho phép cảnh báo thay vì lỗi ở songNotes legacy)
python struct/skysheet_utils.py validate <path.json> --non-strict

# Chuyển v5 -> Hybrid v3+v5 chuẩn xác 100%
python struct/skysheet_utils.py to-hybrid <in_v5.json> <out_hybrid.json>

# Rút gọn Hybrid -> v5 .skysheet sạch
python struct/skysheet_utils.py to-v5 <in_hybrid.json> <out.skysheet>

# Tách từng layer thành file đồng bộ 0 ms và đóng gói .zip
python struct/skysheet_utils.py split-zip <in.json> <out_layers.zip>

# Đo kiểm đối chứng bộ mẫu gốc assets/Raw sounds.*
python struct/skysheet_utils.py audit-assets
```

## 4. Checklist bàn giao (Gate)

- [ ] `bad_notes == 0`, `duplicate_col_keys == 0`, `out_of_range_keys == 0`.
- [ ] `v3_bit_count == song_notes_count == v5_note_count` (với xuất bản Hybrid).
- [ ] Báo cáo kèm số liệu thực tế (RMS dBFS, Peak dBFS, số layer, số nốt, tỷ lệ khớp giọng).
- [ ] Không chỉnh sửa `assets/Raw sounds.json` và `assets/Raw sounds.wav`.
