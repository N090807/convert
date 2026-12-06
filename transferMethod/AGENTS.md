# Workspace Rules — Sky: Children of the Light Transfer Method

Thư mục này là trung tâm đặc tả kỹ thuật, bộ mẫu âm thanh đối chứng và thư viện codec/validator Skysheet cho hệ sinh thái *Sky: Children of the Light* và `../sky-nightly-visualizer`.

## Quy tắc bắt buộc cho mọi phiên làm việc

1. **Ngôn ngữ & Phong cách:** Trả lời bằng tiếng Việt, ngắn gọn, đi thẳng vào kỹ thuật và ưu tiên số liệu đo đạc thực tế (RMS dBFS, Peak dBFS, sai số ms, `bad_notes`, tổng bit v3/v5) thay vì mô tả cảm tính.
2. **Đọc đặc tả đầy đủ trước khi viết thuật toán:** Luôn tuân thủ [SKILLS.md](./SKILLS.md) (v2.1) và kích hoạt skill `.agents/skills/skysheet-transfer/SKILL.md` khi xử lý chuyển đổi Audio/MIDI ↔ Skysheet.
3. **Không giả định mọi đàn đều 15 phím Major:** Luôn tra cứu `struct/instruments.py` (`resolve_instrument_spec`, `midi_to_sky_key`, `sky_key_to_midi`). Đặc biệt lưu ý các thang âm phi chuẩn:
   - `Bells` / `SmallBell`: 8 phím `[0, 2, 7, 9, 12, 14, 19, 21]`
   - `HandPan` / `TriumphHandPan`: 8 phím `[0, 7, 10, 12, 15, 17, 19, 22]` (`base_midi = 50`)
   - `KrillHorn`: 8 phím `[0, 2, 4, 6, 7, 9, 11, 12]` (`base_midi = 53`)
   - `SFX_Dance` (6 phím), `FortuneDrum` / `Cymbals` (4 phím), và nhóm `Aurora` phân biệt bằng `settings.variant` (`ah` / `eh` / `oo`).
4. **Cổng kiểm định bất biến (Invariant Gate) & Engine chuyển đổi chuẩn:**
   - Ưu tiên dùng Engine chuẩn `python -m sky_transfer convert <in.mid> -o <out.json> --mode {1pitch,free,solo}` kèm file cấu hình mỏng `recipes/*.json` (và tùy chọn `--wav` lọc Goertzel DSP) thay vì viết lại từ đầu cho mỗi bài MIDI.
   - Mọi tệp Skysheet sinh ra hoặc chỉnh sửa bắt buộc phải chạy qua:
     ```powershell
     python struct/skysheet_utils.py validate <file.json>
     ```
     và đạt `ok == true`, `bad_notes == 0`, khớp tuyệt đối `v3_bit_count == song_notes_count == v5_note_count`.
5. **Tôn trọng tài sản đối chứng gốc & môi trường Python:**
   - **Không bao giờ ghi đè** `assets/Raw sounds.json` và `assets/Raw sounds.wav`.
   - Khi phân tích `assets/Raw sounds.wav`, luôn nhớ độ lệch hệ thống **`100.0 ms`** (`t_wav = col * 0.150 s = (songNotes.time - 100) / 1000`), track 6 (`Drum`) bị gộp 4 nốt `Cymbals` ở `cols 89..92`, và khoảng lặng `-240 dBFS` ở `cols 478..491`.
   - Mọi tiện ích trong `struct/` phải giữ tương thích thuần **Python standard library** (không phụ thuộc `numpy` trên máy cục bộ). Lưu ý tên thư mục `struct` trùng stdlib `struct` — nạp qua `sys.path.insert(0, "struct")`.
