# SKY: CHILDREN OF THE LIGHT — AUDIO / MIDI / SKYSHEET MASTER ENGINEERING SPEC (v2.1)

> Tài liệu đặc tả kỹ thuật đầy đủ dành cho AI Coding Agent (Antigravity IDE / Frontier LLMs).
> Mọi script sinh ra bắt buộc tuân thủ các hằng số vật lý, lược đồ JSON, thuật toán DSP, luật hòa âm và bộ 8 bất biến (invariants) dưới đây.
> Triển khai tham chiếu thuần Python stdlib nằm tại `struct/` (`v3.py`, `instruments.py`, `skysheet_utils.py`, `examp.json`).

---

## 1. QUY TẮC TƯƠNG TÁC & PHONG CÁCH KỸ THUẬT

- **Ngôn ngữ giao tiếp:** Tiếng Việt, đi thẳng vào kỹ thuật, ưu tiên số liệu đo đạc thực tế (RMS dBFS, Peak dBFS, phổ tần số, số nốt, sai số ms, tỷ lệ khớp giọng, số va chạm hòa âm) thay vì mô tả cảm tính.
- **Triết lý kiểm chứng thực nghiệm (Empirical Audit):** Không bao giờ tin tưởng mù quáng vào file MIDI từ AI hay bộ chuyển tự động. Mọi quyết định sửa nốt, chọn âm lượng, chọn nhạc cụ đều phải dựa trên:
  1. Kiểm định bất biến bằng code Python (`struct/skysheet_utils.py validate`: `bad_notes == 0`, khớp tổng bit v3 == `len(songNotes)` == tổng nốt `tracks` v5).
  2. Đối chiếu trực tiếp với sóng âm WAV gốc (đo phổ dải tần, transient đập búa, SNR cục bộ, đường bao tắt dần pedal) và nghe/đo lại WAV xuất từ Skysheet.
- **Tổ chức mã nguồn & Môi trường thực thi:**
  - Ưu tiên cấu hình tập trung trong dict `CONFIG` ở đầu script để người dùng thay đổi nhanh trong 1 ô Google Colab hoặc CLI; khi sửa code dài đã có sẵn, chỉ gửi phần diff/module thay đổi nếu người dùng không yêu cầu in lại cả file.
  - **Môi trường cục bộ vs Colab:** Bộ codec/validator trong `struct/` bắt buộc chạy thuần **Python standard library** (`json`, `wave`, `array`, `math`, `zipfile`, `argparse`) để không gãy trên Python 3.15 cục bộ chưa cài `numpy`. Khi viết script phân tích FFT/STFT/MIDI nâng cao (dùng `numpy`, `scipy`, `librosa`, `mido`, `pretty_midi`), đặt rõ block cài đặt cho Colab hoặc tạo `.venv` riêng cho máy cục bộ.
  - **Lưu ý xung đột tên thư mục `struct`:** Tên thư mục `struct/` trùng với module chuẩn `struct` của Python. Khi import từ script ngoài, nạp qua `sys.path.insert(0, "struct")` rồi `import v3, instruments, skysheet_utils`.
- **4 dòng sản phẩm cốt lõi:**
  1. **Free Pitch (Full Chromatic):** Giữ nguyên 100% dấu hóa (`bad_notes == 0`), 0 nốt gập quãng tám (`octave_folds == 0`), hỗ trợ phân tầng sắc thái `Soft / Forte`.
  2. **1 Pitch (In-Game Sky Multi-Layer):** Toàn bộ layer dùng chung 1 `pitch` duy nhất (`pitch: ""` trên mọi track để tự thích ứng pitch môi trường trong game), xử lý dấu hóa bằng kỹ thuật "ăn gian" hòa âm có ngữ cảnh.
  3. **Solo 1 nhạc cụ (1 Layer, 15 phím, 1 Pitch):** Tách tầng rõ rệt, lọc đa âm và làm sạch âm tối đa để chơi sống hoặc auto solo trên đúng 1 cây đàn.
  4. **Hậu kỳ & Tiện ích:** Chuyển v5 thuần (`.skysheet`) ↔ Hybrid (v3 + v5), tách từng layer ra file độc lập + đóng gói `.zip` khớp `0 ms` để thu màn hình ghép video, sửa lỗi vang pedal của MIDI đối chiếu WAV gốc.

---

## 2. MÔ HÌNH VẬT LÝ 44 NHẠC CỤ SKY: CHILDREN OF THE LIGHT

### 2.1. Phân loại 7 Mẫu Bàn phím & Thang âm Nội tại (`SCALE_OFFSETS`)

**Cảnh báo quan trọng:** Không phải mọi nhạc cụ trong Sky đều có 15 phím theo thang âm trưởng! Đối chiếu thực nghiệm trên `assets/Raw sounds.json` (`45` tracks) và danh mục `sky-nightly-visualizer/src/config/instruments.js` cho thấy có **7 cấu hình thang âm nội tại** thuộc **4 bố cục phím (`3x5`, `2x4`, `2x3`, `2x2`)**:

```python
PITCH_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
PITCH_TO_SEMITONE = {
    "C": 0, "Db": 1, "C#": 1, "D": 2, "Eb": 3, "D#": 3, "E": 4, "F": 5,
    "Gb": 6, "F#": 6, "G": 7, "Ab": 8, "G#": 8, "A": 9, "Bb": 10, "A#": 10, "B": 11,
}
TEMPO_DIVISORS = (1, 2, 4, 8)

SCALE_OFFSETS = {
    "MAJOR_15":  (0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24),  # 3x5 chuẩn (31 đàn/biến thể)
    "MAJOR_8":   (0, 2, 4, 5, 7, 9, 11, 12),                              # 2x4 diatonic/bộ gõ (6 đàn)
    "BELLS_8":   (0, 2, 7, 9, 12, 14, 19, 21),                            # 2x4 Bells, SmallBell (C-D-G-A x2)
    "HANDPAN_8": (0, 7, 10, 12, 15, 17, 19, 22),                          # 2x4 HandPan, TriumphHandPan (base 50 = D3)
    "KRILL_8":   (0, 2, 4, 6, 7, 9, 11, 12),                              # 2x4 KrillHorn (base 53 = F3 Lydian, có #4=+6)
    "MAJOR_6":   (0, 2, 4, 5, 7, 9),                                      # 2x3 SFX_Dance
    "MAJOR_4":   (0, 2, 4, 5),                                            # 2x2 FortuneDrum, Cymbals
}
```

### 2.2. Công thức Ánh xạ Hai chiều `MIDI ↔ Sky Key`

Với nhạc cụ `inst` (có `base_midi`, `offsets`, `pitched`) và độ dịch giọng `pitch_semitone` (`0..11`, lấy từ `layer.pitch` nếu khác `""`, ngược lại kế thừa `song.pitch`):

- **Chiều thuận (`Key → MIDI`):**
  $$\text{effective\_pitch} = \begin{cases} \text{pitch\_semitone} & \text{nếu } \text{pitched} = \text{True} \\ 0 & \text{nếu } \text{pitched} = \text{False} \end{cases}$$
  $$\text{MIDI}_{\text{abs}} = \text{base\_midi} + \text{effective\_pitch} + \text{offsets}[\text{key\_idx}]$$
- **Chiều nghịch (`MIDI → Key`):** Chọn `key_idx` trong `0 .. len(offsets)-1` sao cho $|\text{MIDI} - \text{MIDI}_{\text{abs}}(\text{key\_idx})|$ nhỏ nhất. Một nốt đạt chuẩn **bất biến `bad_notes == 0`** khi và chỉ khi sai số bằng đúng `0` semitone.
- **Biến thể giọng hát `Aurora`:** Trong JSON v5 chuẩn của Sky Music Nightly, `Aurora` dùng chung `"name": "Aurora"` và phân biệt âm sắc qua `"settings": {"variant": "ah" | "eh" | "oo"}`. Trong `sky-nightly-visualizer`, chúng tương ứng với `Aurora`, `Aurora_Eh`, `Aurora_Oo` (và `Aurora_Dyn`).

### 2.3. Bảng Thông số Vật lý & Đo Kiểm Âm học Thực tế (`assets/Raw sounds.wav`)

Tất cả giá trị `RMS (dBFS)` và `Peak (dBFS)` dưới đây được đo trực tiếp từ `assets/Raw sounds.wav` (`44,100 Hz`, 16-bit Stereo, `98.0758 s`, Overall RMS `-16.38 dBFS`, Peak `-1.86 dBFS`) theo cửa sổ căn `0 ms` (`t = col * 0.150 s`). Chênh lệch tự nhiên giữa đàn kêu to nhất (`Cello`: `-11.16 dBFS`) và đàn nhỏ nhất (`Xylophone`: `-28.81 dBFS`) lên tới **17.65 dB**, do đó phải bù `volume` bằng `recommend_volume()` trong `struct/instruments.py`.

| Nhạc cụ (`id`) | Phím (Shape) | Base MIDI (C) | Thang âm | Pitched | Sustain | RMS (dBFS) | Peak (dBFS) | Vol gợi ý (`-18 dBFS`) |
| :--- | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| `Aurora` (`ah`) | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-12.74` | `-2.37` | `63` |
| `Aurora_Eh` (`eh`) | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-12.71` | `-2.37` | `62` |
| `Aurora_Oo` (`oo`) | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-12.61` | `-2.19` | `62` |
| `Bells` | 8 (`2x4`) | `60` (C4) | `BELLS_8` | Có | Không | `-27.45` | `-10.86` | `100` |
| `Cello` | 15 (`3x5`) | `36` (C2) | `MAJOR_15` | Có | Có (Loop) | `-11.16` | `-2.43` | `56` |
| `Contrabass` | 15 (`3x5`) | `24` (C1) | `MAJOR_15` | Có | Không | `-16.51` | `-3.85` | `81` |
| `Cymbals` | 4 (`2x2`) | `60` | `MAJOR_4` | Không | Không | `N/A` (*) | `N/A` (*) | `90` |
| `Drum` | 8 (`2x4`) | `60` | `MAJOR_8` | Không | Không | `-29.93` | `-11.39` | `100` |
| `DunDun` | 8 (`2x4`) | `60` | `MAJOR_8` | Không | Không | `-25.18` | `-10.63` | `100` |
| `Flute` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-23.08` | `-10.51` | `100` |
| `FortuneDrum` | 4 (`2x2`) | `60` | `MAJOR_4` | Không | Không | `-12.16` | `-2.70` | `60` |
| `GrandPiano` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Không | `-19.02` | `-5.01` | `97` |
| `Guitar` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-20.22` | `-7.56` | `100` |
| `HandPan` | 8 (`2x4`) | `50` (D3) | `HANDPAN_8` | Có | Không | `-22.34` | `-12.87` | `100` |
| `Harmonica` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-12.27` | `-2.54` | `61` |
| `Harp` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-19.72` | `-5.82` | `100` |
| `Horn` | 15 (`3x5`) | `36` (C2) | `MAJOR_15` | Có | Có | `-23.74` | `-11.20` | `100` |
| `Kalimba` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Không | `-12.21` | `-2.58` | `60` |
| `KrillHorn` | 8 (`2x4`) | `53` (F3) | `KRILL_8` | Có | Có | `-14.08` | `-2.83` | `69` |
| `LightGuitar` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Có | `-13.31` | `-2.74` | `65` |
| `MantaOcarina` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-13.50` | `-2.98` | `66` |
| `Ocarina` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-15.74` | `-4.99` | `77` |
| `Panflute` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-17.86` | `-6.25` | `89` |
| `Piano` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Không | `-19.29` | `-5.64` | `98` |
| `Pipa` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-25.57` | `-10.53` | `100` |
| `Saxophone` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Có | `-11.83` | `-2.49` | `59` |
| `SmallBell` | 8 (`2x4`) | `60` (C4) | `BELLS_8` | Có | Không | `-15.05` | `-2.90` | `73` |
| `ToyUkulele` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-21.60` | `-7.63` | `100` |
| `TransverseFlute` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-12.72` | `-2.50` | `63` |
| `TriumphHandPan` | 8 (`2x4`) | `50` (D3) | `HANDPAN_8` | Có | Không | `-13.13` | `-2.68` | `64` |
| `Trumpet` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-23.58` | `-9.73` | `100` |
| `Violin` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Có | `-17.42` | `-4.29` | `86` |
| `WinterPiano` | 15 (`3x5`) | `72` (C5) | `MAJOR_15` | Có | Không | `-24.51` | `-11.01` | `100` |
| `Xylophone` | 15 (`3x5`) | `72` (C5) | `MAJOR_15` | Có | Không | `-28.81` | `-14.05` | `100` |
| `SFX_BassSynth` | 8 (`2x4`) | `36` (C2) | `MAJOR_8` | Có | Không | `-16.36` | `-5.78` | `80` |
| `SFX_BirdCall` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Không | `-22.62` | `-8.35` | `100` |
| `SFX_ChimeSynth` | 8 (`2x4`) | `84` (C6) | `MAJOR_8` | Có | Không | `-24.89` | `-9.43` | `100` |
| `SFX_CrabCall` | 15 (`3x5`) | `60` (C4) | `MAJOR_15` | Có | Không | `-12.65` | `-1.94` | `62` |
| `SFX_Dance` | 6 (`2x3`) | `60` | `MAJOR_6` | Không | Không | `-14.82` | `-1.86` | `72` |
| `SFX_FishCall` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-24.45` | `-10.08` | `100` |
| `SFX_JellyCall` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-19.06` | `-6.23` | `97` |
| `SFX_MantaCall` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-20.76` | `-5.94` | `100` |
| `SFX_MothCall` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-19.82` | `-6.84` | `100` |
| `SFX_SineSynth` | 8 (`2x4`) | `72` (C5) | `MAJOR_8` | Có | Không | `-14.14` | `-4.72` | `69` |
| `SFX_SpiritMantaCall` | 15 (`3x5`) | `48` (C3) | `MAJOR_15` | Có | Không | `-23.01` | `-10.07` | `100` |
| `SFX_TR-909` | 8 (`2x4`) | `60` | `MAJOR_8` | Không | Không | `-16.66` | `-2.48` | `82` |

`(*)` `Cymbals` không có trong `assets/Raw sounds.wav`; bộ mẫu MP3 gốc `0.mp3..3.mp3` nằm tại `../sky-nightly-visualizer/public/instruments/Cymbals/`.

### 2.4. 3 Dị thường Đã Kiểm chứng của Tài sản Gốc `assets/Raw sounds.*`

Không sửa đè `assets/Raw sounds.json` và `assets/Raw sounds.wav` (giữ làm cặp đối chứng nguyên bản). Mọi script DSP đọc bộ mẫu này bắt buộc xử lý 3 dị thường sau:
1. **Lệch mốc thời gian hệ thống đúng `100.0 ms`:** `Raw sounds.wav` phát `col 0` tại `0.000 s` và `col 492` (`SFX_BassSynth`) tại `73.800 s` (`t_wav = col * 60 / bpm`), trong khi `songNotes[].time` trong JSON cộng bù `+100 ms` (`100 + col * 150`). Bắt buộc trừ `100 ms` khi căn theo `songNotes`.
2. **Track 6 (`Drum`) bị gộp 4 nốt của `Cymbals`:** `cols 89..92` (`[60, 62, 64, 65]`) nằm đúng vị trí bảng chữ cái của `Cymbals` nhưng bị gán nhầm vào track `Drum` (tổng 12 nốt: `89..92` + `94..101`).
3. **Sập kênh `songNotes` legacy & khoảng lặng số:** File v5 gốc từ Sky Music Nightly chỉ xuất `songNotes` với tiền tố `'1Key*'` (`544` nốt) và `'2Key*'` (`38` nốt) dù có `45` tracks. Giữa `Xylophone` (`col 472`) và `SFX_BassSynth` (`col 492`) có vùng im lặng số tuyệt đối `-240.0 dBFS` ở `cols 478..491` (`71.70 s → 73.80 s`).

---

## 3. ĐẶC TẢ LƯỢC ĐỒ JSON SKYSHEET (v3 / v5 / HYBRID v3 + v5)

Tệp chuẩn mẫu hợp lệ 100% nằm tại `struct/examp.json`. Mọi tệp Skysheet đều là mảng JSON 1 phần tử `[{ ... }]`:

- **Lưới nhịp cột biến thiên (`columnTempos`):**
  - Mỗi cột `c` có mã chia nhịp `tc ∈ {0, 1, 2, 3}` ứng với `TEMPO_DIVISORS[tc] ∈ {1, 2, 4, 8}`.
  - Bước thời gian của cột `c`:
    $$\Delta t_c = \frac{60000}{\text{bpm} \cdot \text{TEMPO\_DIVISORS}[tc]} \text{ (ms)}$$
  - Mốc khởi điểm chuẩn của `songNotes`: `start_offset_ms = 100.0`, `t[0] = 100.0`, `t[c+1] = t[c] + dt_c`.
- **Đồng bộ 3 lớp biểu diễn trong Hybrid (v3 + v5):**
  1. `tracks[layer_idx]`: `{ "instrument": {...}, "notes": [[col, abs_midi], [col, abs_midi, hold_cols]] }`. Đây là nguồn chuẩn duy nhất lưu **độ ngân (`hold_cols >= 2`)** cho nhạc cụ sustain (`Violin`, `Cello`, `Flute`, `Aurora`, `Saxophone`, `LightGuitar`, ...).
  2. `columns[c]`: `[tc, [[key_idx, hex_mask], ...]]`. Mỗi `hex_mask` mã hóa tập `layer_idx` bật cùng `(col, key)` bằng **little-endian hex nibble 4-bit** (`struct/v3.py`):
     - Ký tự `ci` đại diện cho 4 layer `[4*ci .. 4*ci + 3]`.
     - Bit `b = layer_idx % 4` tương ứng `1 << b`.
  3. `songNotes`: `[{"key": f"{layer_idx + 1}Key{key_idx}", "time": round(t[col])}]`, sắp xếp theo `(time, layer_idx, key_idx)`.
     - *Lưu ý tương thích:* SkyVisualizer hỗ trợ đầy đủ `1Key* .. NKey*` cho Hybrid, đồng thời đã vá tự động fallback sang `tracks[]` nếu mở file v5 gốc từ Sky Music Nightly bị sập `songNotes` về `1Key`/`2Key`.
- **Quy tắc kế thừa giọng (`pitch`):**
  - `song.pitch` là giọng gốc toàn bài, bắt buộc khớp `song.pitchLevel == PITCH_TO_SEMITONE[song.pitch]`.
  - Track để `"pitch": ""` kế thừa `song.pitch` (dùng cho **1 Pitch In-Game** và **Solo**); track ghi rõ `"pitch": "Db"` v.v. để dịch giọng độc lập (dùng cho **Free Pitch Full Chromatic**).

---

## 4. QUY TRÌNH DSP & ĐỐI CHIẾU SÓNG ÂM WAV GỐC (EMPIRICAL AUDIO AUDIT)

Khi chuyển đổi từ Audio/MIDI (đặc biệt MIDI tách bằng AI như Basic Pitch, ByteDance Piano Transcription, Demucs + AMT) bắt buộc qua 4 bước đo đạc:

1. **Căn mốc thời gian (`0 ms` vs `+100 ms`):**
   - Đo chênh lệch khởi âm (onset cross-correlation) giữa WAV gốc và WAV render từ Skysheet. Nếu dùng `assets/Raw sounds.wav`, luôn nhớ `t_wav = t_songNotes - 0.100 s`.
2. **Lọc nốt ma & transient yếu (SNR / Energy Gate):**
   - Với các nốt MIDI AI có velocity thấp (`< 25`) hoặc nằm trong vùng nhiễu nền, đối chiếu năng lượng RMS cục bộ trong cửa sổ `[t_onset, t_onset + 60 ms]` trên WAV gốc; loại bỏ nếu mức năng lượng thấp hơn nền xung quanh hoặc không có đỉnh phổ gần `f0 = 440 * 2^((midi - 69)/12)` và hài bậc 2/3.
3. **Cắt lỗi dính Pedal (`hold_cols` / Sustain Tail Audit):**
   - MIDI tự động thường kéo dài `note_off` theo pedal sustain khiến nhạc cụ ngân (`Violin`, `Cello`, `Flute`, `Aurora`) bị ù hòa âm chồng chéo.
   - Đo đường bao năng lượng (envelope decay) trên WAV gốc tại vùng tần số của nốt: cắt `hold_cols` ngay khi biên độ giảm quá `-30 dB` đến `-40 dB` so với đỉnh attack hoặc khi xuất hiện transient đánh lại cùng cao độ / chuyển hợp âm mới.
4. **Cân bằng âm lượng liên nhạc cụ (`Volume` Mixing):**
   - Khởi tạo `volume` từng layer bằng `recommend_volume(inst_name, target_rms_db=-18.0)` từ `struct/instruments.py`, sau đó tinh chỉnh phân cấp: Lead `+0..+3 dB`, Hợp âm đệm `-3..-5 dB`, Bass `-1..-3 dB`, rồi đo lại WAV xuất cuối đảm bảo Peak `< -1.0 dBFS` (không clipping).

---

## 5. LUẬT HÒA ÂM & THUẬT TOÁN CHO 4 DÒNG SẢN PHẨM CỐT LÕI

### 5.1. Dòng 1 — Free Pitch (Full Chromatic, 0 lỗi dấu hóa)
- **Mục tiêu:** `bad_notes == 0`, `octave_folds == 0`, bảo toàn 100% nguyên bản hòa thanh.
- **Phân bổ layer dịch giọng:**
  - Phân nhóm các nốt theo tầm cử (`base_midi` nhạc cụ) và tập pitch-class `PC = midi % 12`.
  - Dùng thuật toán phủ tập tham lam (greedy set cover) trên 12 thang trưởng `{ (p + off) % 12 }` để chọn số lượng layer ít nhất phủ trọn 100% pitch-class của từng nhạc cụ (thông thường chỉ cần `2` đến `3` layer dịch giọng là phủ đủ cả 12 bán cung chromatic, tối ưu nhất thường là cụm dịch `+0, +1` hoặc `+0, +3, +6`).
- **Tách tầng sắc thái `Soft / Forte`:**
  - Khi nguồn MIDI có dải động velocity rộng (ví dụ piano cổ điển), chia thành tầng `Soft` (`vel < V_split`, `volume` thấp hơn ~30–40%) và tầng `Forte` (`vel >= V_split`, `volume` cao hơn hoặc phối `GrandPiano` + `Piano`).

### 5.2. Dòng 2 — 1 Pitch (In-Game Sky Multi-Layer)
- **Mục tiêu:** Toàn bộ tracks bắt buộc đặt `"pitch": ""` (dùng chung 1 `song.pitch` duy nhất để tương thích 100% khi vào game Sky ở mọi map).
- **Chọn `song.pitch` tối ưu:** Quét cả 12 giá trị `p ∈ 0..11`, tính điểm có trọng số: giai điệu chính (`w = 3.0`), bass gốc hợp âm (`w = 2.0`), bè đệm (`w = 1.0`); chọn `p*` cực đại hóa tỷ lệ nốt rơi đúng vào thang âm trưởng `DIATONIC_PCS`.
- **Luật "ăn gian" dấu hóa có ngữ cảnh (Context-Aware Accidental Resolution):**
  - Không bao giờ làm tròn mù quáng lên/xuống 1 bán cung!
  - Với mỗi nốt ngoại thang (`midi_pc ∉ diatonic`), đánh giá 2 ứng viên diatonic gần nhất (`midi - 1`, `midi + 1`) cùng phương án thay bằng âm hợp âm gần nhất (bậc 3/5 trong hợp âm đang ngân) hoặc bỏ qua (nếu là nốt lướt chromatic nhanh `< 120 ms` ở bè đệm):
    - **Phạt nặng (`-100`)** nếu tạo quãng 2 thứ (`1 semitone`) hoặc quãng 9 thứ (`13 semitones`) chói gắt với bất kỳ nốt nào đang ngân ở bè Bass hoặc Giai điệu.
    - **Ưu tiên** giữ hướng đường nét giai điệu (contour preservation) và giữ nguyên bậc chủ/bậc 5 của hợp âm hiện hành.

### 5.3. Dòng 3 — Solo 1 Nhạc cụ (1 Layer, 15 phím, 1 Pitch)
- **Mục tiêu:** 1 track duy nhất (`len(tracks) == 1`), `pitch: ""`, chơi mượt trên bàn phím `3x5` (15 phím) cả khi chơi tay lẫn auto.
- **Thuật toán tách tầng & khử đa âm:**
  1. Giữ trọn vẹn đường biên giai điệu trên cùng (**Skyline Melody**).
  2. Giữ nốt gốc Bass tại phách mạnh (đầu ô nhịp / chuyển hợp âm), đẩy quãng tám vừa đúng dải `[base_midi + p, base_midi + p + 24]` sao cho cách giai điệu ít nhất 1 quãng 3 để không nuốt giai điệu.
  3. Giới hạn đa âm đồng thời: tối đa **3 phím** ở phách mạnh, **1–2 phím** ở phách nhẹ/lướt.
  4. Khử láy rền: gộp hoặc lọc các nốt trùng phím cách nhau `< 60 ms`.

### 5.4. Dòng 4 — Hậu kỳ & Tiện ích
- **Chuyển đổi hai chiều `v5 ↔ Hybrid (v3 + v5)`:** Dùng `v5_to_hybrid()` và `hybrid_to_v5()` trong `struct/skysheet_utils.py`.
- **Tách layer xuất `.zip` khớp `0 ms`:** Dùng `split_layers_to_zip()`. Mọi tệp con đều giữ nguyên `bpm`, `pitch`, `columnTempos` (toàn bộ chiều dài cột của bài gốc) và `start_offset_ms = 100.0` để khi thu video từng nhạc cụ riêng lẻ rồi ghép chồng hình/tiếng đạt sai số `0.0 ms`.

---

## 6. BỘ 8 BẤT BIẾN KIỂM ĐỊNH BẮT BUỘC (INVARIANTS GATE)

Mọi tệp Skysheet đầu ra **bắt buộc** vượt qua `python struct/skysheet_utils.py validate <file.json>` với `ok == true` (`0 errors`):

- **`INV-1` (Metadata gốc):** `bpm > 0`, `pitch ∈ PITCH_TO_SEMITONE`, `pitchLevel == PITCH_TO_SEMITONE[pitch]`.
- **`INV-2` (Bảng nhạc cụ):** `len(tracks) == len(instruments)` (khi cùng tồn tại) và mọi tên nhạc cụ/biến thể đều nằm trong `INSTRUMENT_SPECS` hoặc `INSTRUMENT_ALIASES`.
- **`INV-3` (Khớp cao độ tuyệt đối):** `bad_notes == 0` — mọi nốt `[col, midi]` trên từng track đều ánh xạ khít `0 semitone error` vào 1 phím hợp lệ của chính nhạc cụ đó (tôn trọng thang âm đặc biệt `BELLS_8`, `HANDPAN_8`, `KRILL_8`, v.v.) và `hold_cols >= 1`.
- **`INV-4` (Không trùng phím cùng cột):** Không có 2 nốt trùng `(col_idx, key_idx)` trong cùng một layer.
- **`INV-5` (Khớp lưới cột):** `len(columns) == len(columnTempos)` và `max(col_idx) < len(columnTempos)`.
- **`INV-6` (Bitmask v3 hợp lệ):** Mọi mã nhịp `columns[c][0] == columnTempos[c] ∈ {0,1,2,3}`, mọi hex mask hợp lệ (`0-9a-f`), mọi `layer_idx < len(layers)` và mọi `key_idx < spec[layer].key_count`.
- **`INV-7` (`songNotes` hợp lệ):** Đúng cú pháp `"{layer_1based}Key{key_idx}"` và `0 <= key_idx < spec[layer].key_count`.
- **`INV-8` (Bất biến đồng bộ 3 cấu trúc):**
  $$\text{count\_v3\_bits}(\text{columns}) \equiv \text{len}(\text{songNotes}) \equiv \sum_{t \in \text{tracks}} \text{len}(t.\text{notes})$$
  và không tồn tại lỗi sập kênh legacy `1Key`/`2Key` khi bài có `> 2` tracks hoạt động.

### Lệnh CLI nhanh (`d:\SkyVisualizer\transferMethod`)

```powershell
# Kiểm định & hậu kỳ trên file Skysheet có sẵn
python struct/skysheet_utils.py validate struct/examp.json
python struct/skysheet_utils.py to-hybrid input_v5.json output_hybrid.json
python struct/skysheet_utils.py to-v5 input_hybrid.json output.skysheet
python struct/skysheet_utils.py split-zip input_hybrid.json layers_bundle.zip
python struct/skysheet_utils.py audit-assets

# Chuyển đổi MIDI (+ tùy chọn WAV đối chiếu DSP Goertzel & recipe.json) trực tiếp bằng Engine chuẩn stdlib
python -m sky_transfer inspect song.mid
python -m sky_transfer convert song.mid -o out_1pitch.json --mode 1pitch
python -m sky_transfer convert song.mid -o out_free.json --mode free --soft-forte --zip layers_0ms.zip
python -m sky_transfer convert song.mid -o out_solo.json --mode solo --solo-inst GrandPiano --wav ref.wav --recipe recipes/example_recipe.json

# Chạy bộ kiểm thử tự động
python -m unittest discover -s tests -v
```

> **Tích hợp Web UI (`../sky-nightly-visualizer`):** Trình phát Web đã tích hợp đồng bộ **MIDI Transfer Studio** (nút `🎹 Chuyển MIDI` trên thanh công cụ, hoặc kéo-thả trực tiếp tệp `.mid` kèm `.wav`/`.mp3` gốc) chạy cùng thuật toán CC64 Pedal, lưới nhịp động `1/2/4/8`, Viterbi dịch quãng tám, khử va chạm hòa âm, Goertzel DSP và xuất trực tiếp Hybrid `.json` / `.skysheet` / `.zip` tách tầng khớp `0 ms`.
