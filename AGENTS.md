# AGENTS.md — Sky Nightly Multi-Layer Visualizer (Sustain Edition)

Tài liệu đặc tả toàn diện về kiến trúc, tính năng, yêu cầu nghiệp vụ, quy ước kỹ thuật và quy trình kiểm thử/triển khai cho toàn bộ kho lưu trữ **SkyVisualizer** (`https://github.com/N090807/convert`, triển khai trực tuyến tại `https://n090807.github.io/convert/`).

---

## 1. Tổng quan Hệ sinh thái & Cấu trúc Kho lưu trữ

Dự án là hệ sinh thái trực quan hóa, phát nhạc đa tầng, luyện tập đàn, quay video sáng tạo và chuyển đổi MIDI/Audio ↔ Skysheet chuẩn **Sky: Children of the Light**, kế thừa 100% nhạc lý, bố cục phím và mẫu âm thanh mã nguồn mở của **Sky Music Nightly** (`Specy/genshin-music`).

```text
d:\SkyVisualizer\
├── AGENTS.md                           # Đặc tả & quy tắc gốc toàn dự án (tệp này)
├── .gitignore                          # Loại trừ node_modules/, dist/, log
├── .github/
│   └── workflows/
│       └── deploy-pages.yml            # CI/CD tự động build & deploy lên GitHub Pages từ nhánh main
├── sky-nightly-visualizer/             # Ứng dụng Web chính (Vite 6 + Vanilla JS ES Modules + CSS mô-đun)
│   ├── AGENTS.md                       # Tóm tắt nhanh & trỏ về ../AGENTS.md
│   ├── index.html                      # Khung HTML đầy đủ modal/drawer/HUD
│   ├── package.json                    # Vite dev / build / preview
│   ├── vite.config.js                  # base: './', publicDir: 'public'
│   ├── public/
│   │   ├── instruments/                # 44 thư mục nhạc cụ Sky mặc định (570 .mp3 + 44 meta.json, ~24.8 MB)
│   │   ├── favicon.svg / *.png         # Bộ icon web & PWA (favicon-32, apple-touch-icon, icon-192, icon-512)
│   │   ├── og-preview.png              # Ảnh xem trước chia sẻ liên kết Open Graph / Twitter Card (1200×630)
│   │   └── site.webmanifest            # Web App Manifest (PWA)
│   └── src/                            # Các mô-đun JS & CSS tách theo Single Responsibility Principle
└── transferMethod/                     # Bộ đặc tả thuật toán, validator & codec Python (xem transferMethod/AGENTS.md)
```

---

## 2. Quy tắc Bắt buộc cho AI Agent & Môi trường Phát triển

1. **Ngôn ngữ & Giao tiếp:**
   - Trả lời người dùng bằng **tiếng Việt**, ngắn gọn, đi thẳng vào kỹ thuật, dẫn chứng số liệu và kết quả thực tế.
   - Mọi tệp được nhắc tới phải gắn liên kết clickable chuẩn `file:///d:/...` (dùng dấu gạch chéo `/`).
2. **Bảo toàn Tài sản & Mã nguồn:**
   - **Tuyệt đối không xóa hoặc ghi đè** 44 bộ mẫu trong `sky-nightly-visualizer/public/instruments/` (570 `.mp3`, 44 `meta.json`).
   - Nếu tồn tại `legacy_reference.html` hoặc tài sản gốc trong `transferMethod/assets/`, không được chỉnh sửa.
   - Không gộp mã về 1 tệp đơn khối; giữ nguyên kiến trúc mô-đun ES Modules (Single Responsibility Principle) của `sky-nightly-visualizer/src/`.
   - Giữ nguyên 100% tính năng nâng cao khi đơn giản hóa giao diện (áp dụng **Progressive Disclosure** — thu gọn có chủ đích chứ không xóa tính năng).
3. **Môi trường Windows PowerShell 5.1 & Linux/GitHub Pages:**
   - Shell mặc định trên máy là **Windows PowerShell 5.1**: **không** dùng `&&` hay `||` (dùng `;` và kiểm tra `$LASTEXITCODE`).
   - Do Execution Policy trên máy chặn tệp `.ps1`, luôn gọi **`npm.cmd`** và **`npx.cmd`** thay vì `npm` / `npx`.
   - GitHub Pages chạy máy chủ **Linux phân biệt chữ hoa/thường**: mọi tên thư mục & tệp nhạc cụ tham chiếu trong `src/config/instruments.js` phải khớp **chính xác từng ký tự hoa/thường** với đĩa tại `public/instruments/`.
4. **Hiệu năng 60fps & Khả năng Kiểm thử Node:**
   - **Cấm gọi `getBoundingClientRect()`** hoặc parse chuỗi màu hex trong vòng lặp 60fps (`requestAnimationFrame`). Mọi canvas bắt buộc đăng ký qua `canvasManager` (`ResizeObserver` + DPR cache) và dùng RGB tuples dựng sẵn trong `src/config/palette.js`.
   - Hiệu ứng hạt nền (`starfieldRenderer.js`) phải dùng **pool cố định**, không cấp phát mảng mới mỗi khung hình.
   - Khi vừa lưu vừa giải mã `ArrayBuffer` bằng `AudioContext.decodeAudioData()`, luôn truyền `arr.slice(0)` để tránh lỗi detached `ArrayBuffer`.
   - Giữ guard `typeof window !== 'undefined'` / `typeof localStorage !== 'undefined'` / `typeof indexedDB !== 'undefined'` trong các module lõi (`canvasManager.js`, `persistence.js`, `audioEngine.js`, `practiceSession.js`) để chạy được unit test trực tiếp bằng Node.
5. **Khớp Tuyệt đối DOM ID & Hệ biểu tượng SVG:**
   - Mọi ID được lấy bằng `byId(...)` trong `gatherElements()` của `src/main.js` **bắt buộc phải tồn tại trong `sky-nightly-visualizer/index.html`** (0 ID thiếu).
   - Toàn bộ nút/nhãn giao diện dùng chung bộ biểu tượng SVG tối giản trong `src/ui/icons.js` (`20×20`, `stroke-width="1.65"`, **0 emoji**).
   - Không có Watermark hay thanh footer thừa trong ứng dụng hoặc video xuất `.webm`.

---

## 3. Kiến trúc Mô-đun `sky-nightly-visualizer/src/`

| Nhóm | Tệp | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Entry** | `src/main.js` | Bootstrap ứng dụng, gom DOM refs, kết nối Store/Controllers, vòng lặp `requestAnimationFrame` 60fps, drag-and-drop đa tệp |
| **Config** | `src/config/skyConstants.js` | `PITCH_OFFSETS`, `KEY_SEMITONES`, `KEY_SHAPES`, `TEMPO_DIVISORS`, `KEYBOARD_LAYOUTS` (mặc định `yuiophjkl;nm,./`), `DEFAULT_LIVE_HOLD_MS = 1200`, `REVERB_PRESETS`, `SKY_THEMES`, `BG_EFFECT_MODES`, `VIDEO_RESOLUTIONS`, `createDemoSkysheet()`, `createFreePlaySkysheet()` |
| | `src/config/instruments.js` | Danh mục 44 nhạc cụ Sky mặc định (`BUILTIN_INSTRUMENTS`), giữ nguyên tên tiếng Anh chuẩn (`getInstrumentDisplayName`), tính âm vực (`getLayerPitchRangeLabel`), thang âm phi chuẩn, `SUSTAINABLE_INSTRUMENTS`, `CELLO_NOTE_LOOPS`, `computeAutoStagePan()`, alias resolver (`ElectricGuitar` → `LightGuitar`, `Aurora` variants) |
| | `src/config/palette.js` | Bảng màu đa tầng + pre-parsed RGB tuples & helper `rgba()` cho 60fps |
| **State** | `src/state/store.js` | Reactive State Store + EventBus trung tâm (song, playback, audio studio, A-B loop, view/focus/practice, keymap, appearance, phone studio, playlist, recorder) |
| | `src/state/persistence.js` | Lưu cài đặt vào `localStorage`; cache Audio Samples (`sky-nightly-audio-cache`), Thư viện Playlist tối đa 25 bài (`sky-nightly-song-library`), và Ảnh/GIF nền tùy chỉnh (`sky-nightly-ui-assets`) vào IndexedDB |
| **Parser** | `src/parser/skysheetParser.js` | Parse Hybrid v5 (`songNotes` + `tracks[]` duration), v5 `tracks[]` thuần, v3 `columns` bitmask; luôn đặt `alias`/`displayName` theo nhạc cụ Sky đã chọn (`getInstrumentDisplayName`), lưu `sourceAlias`/`midiSource` và tính thống kê từng tầng (`noteCount`, `heldCount`, `firstNoteMs`, `lastNoteMs`, `maxKeyUsed`) |
| | `src/parser/midiParser.js` | Giải mã `.mid`/`.midi` nhị phân (Format 0/1, CC64 Sustain Pedal, lưới nhịp động `1/2/4/8`), đặt tên layer theo nhạc cụ Sky đã chọn và lưu metadata track MIDI gốc vào `midiSource`, chế độ `1pitch`/`free`/`solo`, đọc lời `.lrc` |
| | `src/parser/skysheetExporter.js` | Đặt tên trường `"name"` trong JSON và tên tệp xuất theo chuẩn `Tên bài - Nhạc cụ` (`composeSongTitleWithInstruments`), giới hạn an toàn độ dài tên tệp (`sanitizeExportBaseName` ≤ 100 ký tự), xuất Hybrid `.json`, `.skysheet` v5 thuần, và `.zip` tách từng tầng khớp 0ms |
| **Audio** | `src/audio/audioEngine.js` | Lookahead scheduler, playback rate, seek, mid-sustain resume, A-B loop, mixer Gain + StereoPanner, Reverb Convolver 5 vùng đất, Transpose `±12`, FFT AnalyserNode, MediaStream tap, Practice Wait-for-Note kèm giữ hợp âm đệm đồng bộ (`pendingAccompanimentNotes`), `autoPlayMutedLayer`, `resolveExpectedHoldDurationMs()` |
| | `src/audio/sampleLoader.js` | Auto-fetch 44 gói nhạc cụ từ `./instruments/<Folder>/<File>`, đọc thư mục sample ngoài (`0..20`), cache IndexedDB, luân phiên không lặp nguyên âm cho `Aurora_Dyn` |
| | `src/audio/sampleLooper.js` | Phân tích RMS & tạo Equal-Power Crossfade Loopable AudioBuffer tự cắt phần đuôi không bao giờ phát sau `loopEndSample` (tiết kiệm ~40% RAM mẫu kéo nốt, hỗ trợ điểm lặp riêng cho `Cello`) |
| | `src/audio/synthVoice.js` | Bộ tổng hợp dự phòng ADSR + delayed Vibrato (kéo nốt) và Plucked/Percussive |
| | `src/audio/wavExporter.js` | Kết xuất `OfflineAudioContext` tái sử dụng (`renderSongToStereoPcm`, `renderSongToAudioBlob`), tự nạp mẫu còn thiếu, đóng gói `.wav` 16-bit PCM và điều phối nén `.mp3`/`.flac` |
| | `src/audio/midiExporter.js` | Bộ mã hóa nhị phân Standard MIDI File Format 1 (`.mid`) đa track thuần JS: bảo toàn 44 thang âm Sky (cả phi chuẩn), GM Program Change, kênh 10 Percussion, CC7/CC10, độ ngân sustain và chống chồng nốt |
| | `src/audio/audioFormatEncoders.js` | Bộ nén âm thanh Worker/Node-safe: MP3 192 kbps Stereo (`@breezystack/lamejs` nạp lười không tăng gói đầu) và FLAC Lossless 16-bit chuẩn RFC 9639 thuần JS (`CONSTANT`/`FIXED LPC 0..4`/Rice/Left-Side stereo/CRC-8/CRC-16) |
| | `src/audio/midiWavAudit.js` | Tự tổng hợp MIDI 12 bán cung sang WAV PCM trong trình duyệt (`synthesizeMidiToMonoPcm`, `autoSynthesizeAndAuditMidi`) để đối chiếu Goertzel DSP & nghe A/B không cần nạp WAV ngoài |
| | `src/audio/webMidiInput.js` | Hỗ trợ kết nối đàn MIDI USB/Bluetooth trực tiếp qua Web MIDI API (tự tương thích cả Practice Studio & Sustain duration) |
| **Practice** | `src/practice/practiceSession.js` | Logic thuần không phụ thuộc DOM: `buildChordFrames()`, `findFrameIndexAtOrAfter()`, lớp `PracticeSession` chấm điểm chế độ `wait` & `rhythm`, quét nốt bỏ lỡ (`sweepMisses`), tính độ chính xác & chuỗi |
| | `src/practice/practiceStudioController.js` | Điều phối Practice Studio gọn thoáng 4 tầng trên nền trong suốt: tự bắt đầu ngay, thanh chọn/lướt chuyển đàn nhanh (`Alt+←/→` + vuốt nền) + nút Thông tin Layer, dải khuôn nốt chảy mượt liên tục có vạch mốc & hạt sáng (`waterfallFx`), lặp đoạn A–B cho cả 2 chế độ, xem trước hợp âm kế tiếp, công tắc ẩn gợi ý, tạm dừng Theo nhịp, thanh tua mốc thời gian |
| **Composer** | `src/composer/composerModel.js` | Lõi thuần Node-testable chuẩn Sky Music Nightly v5 (`INV-1..INV-8`): `ComposerHistory` (Undo/Redo 60 bước, `duplicateRange`, `transposeRangeKeys`), `importSkysheetToComposerDoc`, `compileComposerDocToHybrid`, và bộ lượng tử hóa `quantizeLiveRecordingToHybrid` (`1/2/4/8`, tự cắt khoảng lặng đầu) |
| | `src/composer/composerGridRenderer.js` | Bộ vẽ lưới sequencer thác nốt 60fps: thanh phát cố định sống động kéo vị trí được (`playheadAnchorRatio`), nốt chạy từ phải sang trái kèm tiêu hao năng lượng ngân & hạt tia sáng (`waterfallFx`), bừng sáng chú giải phím bên trái khi chạm vạch |
| | `src/composer/composerSkyStripRenderer.js` | Bộ vẽ dải thẻ hợp âm `3×5` chuẩn Sky Nightly (chế độ mặc định `Đàn Sky`): vạch chia ô nhịp mỗi 4 cột, dải nối ngân ngang xuyên qua các thẻ, chấm màu đa tầng, thanh phát sống động + hạt sáng, thẻ `+8 cột` cuối dải |
| | `src/composer/composerStudioController.js` | Điều phối chế độ `Chỉnh sửa` (mặc định `Đàn Sky` Nightly 3 cụm Trái–Đàn 3×5–Phải, chuyển tức thì với `Lưới thác`): camera lướt mượt `dampScroll`, lớp phủ bền vững đa tầng trên 15 phím (`composerOverlay`), `Shift+Click` đổi độ ngân, nhân đôi/dịch phím ±1, tự thêm cột khi bước tiếp ở cuối bài, `Ghi nhịp` trực tiếp khi nghe thử, Thông tin Layer, Undo/Redo 60 bước |
| **Renderer** | `src/renderer/canvasManager.js` | Quản lý kích thước canvas theo CSS px & DPR qua `ResizeObserver` (hỗ trợ `maxDpr` riêng từng canvas và cờ `resized` cho dirty-check) |
| | `src/renderer/waterfallFx.js` | Bộ hiệu ứng thác nốt 60fps không cấp phát rác: pool hạt cố định `WaterfallFxPool` (`56` tia + `12` sóng), nội suy camera lướt mượt `dampScroll` và thanh vạch phát chuyển động `drawLivingStrikeBar` |
| | `src/renderer/skyBoardRenderer.js` | Vẽ bàn phím thích ứng (`3×5`/`2×4`/`2×3`/`2×2`) zero-GC (pool tĩnh + bỏ qua vẽ lại mặt đàn nghỉ tĩnh + cache `dataset` + không dùng `shadowBlur`), hình học chuẩn Sky (tròn / thoi / hình thoi lồng tròn ở 3 phím gốc 0, 7, 14) kèm lật trục dọc 180° + ánh sáng lướt 3D, `composerOverlay`, `nextWaitingKeys`, tách bạch `practiceMode` |
| | `src/renderer/practiceStripRenderer.js` | Vẽ dải khuôn nốt highway chảy mượt có vạch mốc sống động + hạt sáng (`waterfallFx`), hiển thị vùng lặp A–B, thanh độ ngân trên thẻ, cuộn kéo ngang + quán tính, ẩn gợi ý (`hideHints`) và hit-test nhảy tới khung |
| | `src/renderer/timelineRenderer.js` | Vẽ bản đồ mật độ nốt + dải sustain ribbons + vùng lặp A-B + playhead (dirty-skip khi tạm dừng, zero `shadowBlur`) |
| | `src/renderer/starfieldRenderer.js` | Bộ vẽ nền động toàn web 60fps (`maxDpr: 1.25`, ngưng xóa khung khi tắt hiệu ứng): 7 hiệu ứng (`stars`, `aurora`, `sakura`, `meteor`, `rain`, `snow`, `orbs`, `none`), mật độ/tốc độ, Audio Reactive, và vẽ cover-fit ảnh nền riêng cho xuất video `.webm` |
| | `src/renderer/effectsRenderer.js` | Vẽ thanh sóng âm (Audio Spectrum) dùng trong Phone Studio và xuất video |
| **UI** | `src/ui/icons.js` | Bộ biểu tượng SVG nét mảnh đồng bộ (`20×20`, `stroke 1.65`, bao gồm icon `home` và bánh răng `settings` 8 răng đối xứng) cho toàn bộ nút và icon dẫn dòng `.row-icon` (`14×14`) & helper `svgIcon()`, `setButtonIconText()` (0 emoji) |
| | `src/ui/webPlatformIntegration.js` | Đồng bộ động `document.title` theo bài đang phát, `<meta name="theme-color">` theo chủ đề/màu nhấn, và tích hợp `navigator.mediaSession` cho phím điều khiển media hệ thống |
| | `src/ui/sidebarController.js` | Điều phối Sidebar Studio hiện đại bên trái (`Trang chủ` + `Trình phát` + các chế độ, mở rộng `220px` ↔ Icon Rail `58px` có tooltip CSS, phím `Ctrl+B`, drawer di động `<= 860px`, định vị flyout root-body `#playlistPopover`/`#fileMenuDropdown`/`#settingsPopover` không bao giờ bị khung giao diện che khuất) |
| | `src/ui/layerInfoPopover.js` | Bảng nổi `Thông tin layer` (desktop neo cạnh nút `i`, di động dạng bottom sheet): nhạc cụ Sky, bố cục, tông & âm vực, hỗ trợ Sustain, số nốt/ngân, thời gian hoạt động, Mix, và metadata track MIDI gốc |
| | `src/ui/headerController.js` | Thanh đỉnh tối giản (tên bài, badge gọn, đổi góc nhìn Nhiều đàn/Gộp) và điều phối các menu popover neo trên Sidebar (`Lưu & Xuất`, `Cài đặt` 2 tab, Modal Hướng dẫn `?`) |
| | `src/ui/multiGridView.js` | Lưới đa tầng: đổi nhạc cụ & **đổi tông (Pitch) riêng từng tầng**, nút loa, `Solo` (tự ẩn khi chỉ có 1 tầng), bộ trộn thu gọn mặc định khi nhiều tầng, nút Xem riêng & Luyện tập (toàn bộ SVG), bấm toàn bộ thẻ đàn để mở xem riêng khi chưa phóng to |
| | `src/ui/mergedBoardView.js` | Chế độ Gộp 1 đàn + chip chú thích thu gọn có chọn nhạc cụ & đổi Pitch riêng từng tầng đồng bộ 2 chiều, bấm tên đàn để mở Xem riêng |
| | `src/ui/layerFocusController.js` | Thanh điều khiển `#focusBar` phóng to 1 đàn (trước/sau, Nghe riêng, Luyện tập, Xem tất cả) |
| | `src/ui/transportDock.js` | Thanh điều khiển thông minh (tự ẩn ở màn hình chào & Practice Studio, gom 1 dòng gọn ở Đánh tự do), tua timeline có tooltip, phát/tua ±5s, Lặp A-B, **nút bật/tắt `So sánh WAV` gốc từ MIDI**, tốc độ, âm lượng |
| | `src/ui/boardInteraction.js` | Nhấn giữ & vuốt Glissando trên canvas, gõ bàn phím máy tính theo keymap động (`yuiophjkl;nm,./` mặc định), tan sáng mượt khi nhả phím ngân, ủy quyền click mở xem riêng |
| | `src/ui/shortcutsManager.js` | Quản lý phím tắt tập trung, chống xung đột khi nhập liệu hoặc gõ đàn |
| | `src/ui/midiStudioModal.js` | Hộp thoại Chuyển MIDI sang Sky gọn gàng (chọn file + công tắc bật/tắt **Tự chuyển WAV đối chiếu & nghe thử WAV gốc** + 3 chế độ `1 Pitch` / `Free Pitch` / `Solo 15 phím`, tùy chỉnh nâng cao thu gọn) |
| | `src/ui/appearanceModal.js` | Ngăn trượt kính mờ `Giao diện` chỉnh trực tiếp nền, ảnh/GIF, 7 hiệu ứng động, màu nhấn, độ trong suốt, kính mờ, bo góc |
| | `src/ui/playlistController.js` | Thư viện & Danh sách phát lưu IndexedDB, tự chuyển bài |
| | `src/ui/toast.js` | Hệ thống thông báo Toast (`info`/`success`/`warn`/`error`) |
| | `src/ui/taskProgress.js` | Bộ điều phối thanh tiến trình toàn cục (hairline đỉnh trang GPU `scaleX` + thẻ nổi không chặn thao tác, hỗ trợ nhiều tác vụ đồng thời, tự ẩn khi quay video) |
| | `src/ui/formControls.js` | Đồng bộ biến CSS `--slider-pct` và `--pan-start`/`--pan-end` theo sự kiện cho mọi `input[type="range"]` (không poll trong vòng 60fps) |
| **Workers** | `src/workers/processingWorker.js` | Web Worker ES Module xử lý nền không làm đơ trang: đọc/chuyển MIDI, tổng hợp WAV 12 bán cung, lọc Goertzel DSP, cache phiên MIDI Studio trong worker, xuất MIDI `.mid`, mã hóa WAV 16-bit / MP3 192 kbps / FLAC Lossless, tách tầng `.zip`, parse JSON lớn, import/compile Sheet Studio & quantize bản thu tự do |
| | `src/workers/workerClient.js` | Client gọi Web Worker qua `transfer` kèm fallback bất đồng bộ (`yieldToMain`) khi chạy trong Node hoặc `file://` |
| **Utils** | `src/utils/asyncYield.js` | Tiện ích nhường luồng sự kiện (`yieldToMain` qua `MessageChannel`, `waitNextPaint`, `createFrameBudgetYielder`) giữ khung hình 60fps mượt mà |
| **Studio** | `src/studio/sheetRecorder.js` | Ghi phần Đánh tự do (chuột, vuốt, phím máy tính, Web MIDI USB qua `onLiveNoteStart`/`onLiveNoteEnd`) thành Hybrid Skysheet v3+v5 (`1/2/4/8`), chờ nốt đầu tiên, máy đánh nhịp Web Audio + BPM |
| | `src/studio/phoneStudioController.js` | Studio quay video ĐT: tỷ lệ `9:16`/`4:5`/`16:9`/`Fill`, chia cột tự động, Solo nhanh, Safe Zone TikTok/Reels, `.lrc`, hỗ trợ biểu diễn trực tiếp Đánh tự do (không Watermark) |
| | `src/studio/videoRecorder.js` | Kết xuất Canvas + WebAudio 60fps ra `.webm` (`720p`/`1080p`/`1440p 2K`), hỗ trợ đầy đủ cả phát bài lẫn **Quay Đánh tự do (`● LIVE`)**, ảnh nền & hiệu ứng động |
| | `src/studio/youtubeHudController.js` | Chế độ Toàn màn hình kiểu YouTube & Clean Mode, tự ẩn HUD/con trỏ sau 2.4s, biểu tượng flash giữa màn hình |
| | `src/studio/countdownOverlay.js` | Màn hình đếm ngược `0s / 3s / 5s` có thể hủy bằng `Esc` |
| **Styles** | `src/styles/*.css` | `tokens.css`, `base.css`, `sidebar.css`, `layout.css`, `components.css`, `phone-studio.css`, `fullscreen-hud.css`, `midi-studio.css`, `practice.css`, `composer.css`, `controls.css`, `transitions.css` (chuyển tiếp GPU 60fps bằng `opacity` + `transform`) |

---

## 4. Đặc tả Chi tiết Các Tính năng & Yêu cầu Nghiệp vụ Cốt lõi

### 4.1. Âm thanh 44 Nhạc cụ Sky Mặc định & Nhạc lý
- Toàn bộ 44 nhạc cụ Sky được đóng gói sẵn trong `sky-nightly-visualizer/public/instruments/` (`570 .mp3` + `44 meta.json`) và tự động nạp theo yêu cầu qua `./instruments/...` (hoạt động trực tiếp trên Vite dev, build `dist/`, và GitHub Pages).
- Hỗ trợ chính xác các nhạc cụ có thang âm & bố cục phím phi chuẩn (xem thêm `transferMethod/AGENTS.md`):
  - `Bells` / `SmallBell` (8 phím `2×4`), `HandPan` / `TriumphHandPan` (8 phím `2×4`), `KrillHorn` (8 phím `2×4`), `SFX_Dance` (6 phím `2×3`), `FortuneDrum` / `Cymbals` (4 phím `2×2`), `Drum` / `DunDun` / `Xylophone`...
  - `Aurora_Dyn` tự luân phiên 3 nguyên âm `ah`/`eh`/`oo` không lặp liên tiếp.
  - Nhạc cụ kéo nốt (`Violin`, `Cello`, `Flute`, `Horn`, `Aurora*`, `LightGuitar`, `Panflute`, `Ocarina`, ...) dùng Equal-Power Crossfade Loop và hỗ trợ bật/tắt kéo nốt toàn cục hoặc theo từng tầng.

### 4.2. Chế độ Luyện tập từng đàn (`Practice Studio`) — Các Yêu cầu Bất biến
1. **Bắt đầu ngay không cần ấn Phát:** Khi mở `🎯 Luyện tập` (từ Header, nút `🎯` trên thẻ đàn, hoặc thanh Xem riêng), đổi đàn, hoặc bấm chọn một khung hợp âm trên dải xem trước, phiên luyện tập **tự động khởi chạy ngay**:
   - Nếu chế độ `⏸ Chờ bấm đúng` và đầu bài không có nốt đệm của tầng khác trước hợp âm đầu tiên (`frames[0].time - 22`), hệ thống tự seek tới ngay hợp âm đầu để người dùng gõ được lập tức ở mili-giây 0.
   - Nếu người dùng tạm dừng giữa chừng, chỉ cần bấm phím tiếp theo trên bàn đàn là phiên tự tiếp tục ngay.
2. **Đồng bộ hợp âm đệm (không phát trước):**
   - Trong `src/audio/audioEngine.js`, khi `practiceWaitMode` đang bật, `schedulerTick()` quét trước cửa sổ hợp âm `[waitAt - 22ms, waitAt + 22ms]` của nốt tập sắp tới.
   - Mọi nốt của các tầng khác nằm trong cửa sổ đồng thời này **được giữ vào `pendingAccompanimentNotes` (tuyệt đối không phát trước)**; ngay khi người dùng bấm đủ `waitingKeys` trong `satisfyPracticeKey()`, toàn bộ `pendingAccompanimentNotes` mới được phát ra tại cùng mốc `ctx.currentTime + 0.004`.
3. **Hiệu ứng UI khi Luyện tập (`practiceMode: true`) & Biểu tượng phím chuẩn Sky:**
   - **Tách bạch hiệu ứng phím luyện tập:** Trong `PracticeStudioController` (và tầng đang bật chế độ chờ bấm), `renderSkyBoard` nhận `practiceMode: true` để timeline (`dtMs <= 0`) **không tự kích hoạt** flash đánh trúng, sóng lan, hay vòng cung kéo nốt lên các phím đang chờ hoặc bỏ lỡ. Chỉ thao tác bấm thật của người chơi (`manualFlashes` / `liveHolds`) mới tạo sáng phím, hiệu ứng lật trục dọc và vòng cung giữ nốt; phím đang chờ hiển thị viền vàng nhịp thở dịu (+ vòng nét đứt mảnh nếu là nốt cần giữ ngân).
   - **Ký hiệu phím chuẩn Sky: Children of the Light + Lật trục dọc 180°:** `KEY_SHAPES` tuân đúng cột trong game (cột `0, 2, 4` = hình tròn đơn; cột `1, 3` = hình thoi đơn; 3 phím gốc đường chéo `0, 7, 14` = hình thoi lồng hình tròn tiếp xúc 4 cạnh, `circleR = halfDiag / √2`), chữ phím căn chính giữa ô, và mỗi lần đánh kích hoạt hiệu ứng lật quanh trục dọc (`scaleX = max(0.08, |cos(π·eased)|)` trong 280ms). Không dùng chấm sao xoay vòng gây rối mắt quanh phím.
   - **Vòng cung giữ nốt đồng bộ thời gian kéo:** Khi giữ phím sống (`liveHolds`), vẽ vòng cung tiến trình chạy theo chiều kim đồng hồ từ đỉnh 12h (`-π/2`) theo đúng `targetDurationMs` tra từ `engine.resolveExpectedHoldDurationMs(layerIdx, keyIdx)` (hoặc mặc định `DEFAULT_LIVE_HOLD_MS = 1200ms`).
4. **2 Chế độ tập, Chấm điểm & Điều khiển nâng cao:**
   - **Chờ bấm đúng:** Dừng chờ đúng hợp âm, viền vàng nhịp thở gợi ý phím cần bấm.
   - **Theo nhịp:** Chạy liên tục, có nút **Tạm dừng / Tiếp tục** (`#practicePlayPauseBtn` hoặc phím `Space`) và **Từ đầu** (`#practiceRestartBtn`), cửa sổ chấm `±180ms` báo `Đúng nhịp` / `Sớm Xms` / `Trễ Xms`, tự quét nốt bỏ lỡ (`missed`), tùy chọn `Tự đánh phần này` (dùng `autoPlayMutedLayer` tắt tiếng tự phát riêng đàn đang tập).
   - **Bố cục thoáng trên nền động & Chuyển đàn nhanh:** Gỡ bỏ thanh bên thô, tổ chức thành 4 hàng nổi trong suốt; có dải nút chọn nhanh từng tầng (`#practiceLayerPills`), nút trước/sau, phím tắt `Alt + ←` / `Alt + →`, và cử chỉ **lướt ngang trên vùng nền hoặc thanh HUD** để sang đàn kế tiếp (giữ nguyên vuốt glissando trên 15 phím đàn).
   - **Lướt dải khuôn nốt, Ẩn gợi ý & Thanh tua 2 chế độ:** Dải `#practiceStripCanvas` hỗ trợ dùng tay/chuột kéo lướt trái-phải liên tục kèm quán tính; công tắc `Hiện gợi ý` (`#practiceHintChk`, mặc định bật) cho phép ẩn toàn bộ gợi ý trên bàn đàn & dải khuôn nốt để luyện trí nhớ; thanh slider `#practiceTimeSlider` chỉnh trực tiếp mốc thời gian cho cả chế độ `Chờ bấm đúng` lẫn `Theo nhịp`.

### 4.2b. Đặt tên Bài hát trong JSON & Tệp Xuất (`Tên bài - Nhạc cụ`) & Đổi Pitch từng tầng
- `parseMidiBinary` không để tên track nhạc cụ chung chung (như `"Piano"`, `"Acoustic Grand Piano"`, `"Track 1"`) trên Track 0 ghi đè tên bài hát từ tên tệp `.mid`. Chỉ nhận `FF 03` ở Track 0 nếu Track 0 có 0 nốt (conductor track) và không phải tên nhạc cụ chung chung.
- Khi nạp `.json` cũ có trường `"name"` chung chung (ví dụ `"Piano"`), `loadSkysheetData` tự khôi phục tên bài từ tên tệp nguồn.
- Khi xuất `.json` / `.skysheet` (`buildModifiedSkysheetJson`, `buildPureV5SkysheetJson`), trường `"name"` bên trong tệp JSON và tên tệp tải về đều được đặt theo dạng **`Tên bài - Nhạc cụ`** (ví dụ `Thang dien - GrandPiano`, `Test MIDI - Violin, Drum`), và tự động cập nhật lại hậu tố nhạc cụ khi người dùng đổi đàn trước khi xuất lại.
- **Đổi tông (Pitch) riêng từng tầng (`setLayerPitch`):** mỗi tầng có `<select>` chọn 12 tông (`C..B`) trên cả chế độ Nhiều đàn & Gộp 1 đàn (tự ẩn với bộ gõ không cao độ), phát nóng ngay lập tức, có nút `↺` đặt lại về tông gốc, và lưu chính xác `inst.pitch` + dịch chuẩn cao độ MIDI trong `tracks[].notes` khi xuất `.json`/`.skysheet`.

### 4.2c. Tự chuyển WAV để Đối chiếu & So sánh A/B (Bật/Tắt, không cần nạp WAV ngoài)
- `synthesizeMidiToMonoPcm()` trong `src/audio/midiWavAudit.js` tổng hợp trực tiếp bản MIDI 12 bán cung thành WAV PCM `24kHz` ngay trên trình duyệt (~20ms/bài, chạy được cả Node).
- Trong **MIDI Studio**, công tắc **Bật/Tắt `So sánh WAV`** tự động tổng hợp WAV, chạy lọc Goertzel DSP (cắt đuôi pedal/nốt chìm) và mở nút **`Nghe WAV gốc`** ngay trong modal mà không cần tải thêm tệp WAV ngoài.
- Khi mở tệp `.mid` vào trình phát chính, nút **`So sánh WAV`** trên thanh điều khiển cho phép bật/tắt nghe đối chiếu A/B thời gian thực giữa âm thanh Sky và WAV gốc từ MIDI tại đúng mốc thời gian & tốc độ hiện tại (`setCompareWavEnabled`).

### 4.2d. Ẩn Thanh Điều khiển & Nút Không Có Tác dụng theo Ngữ cảnh
- `#controlsDock` tự ẩn ở màn hình chào (`!song`) và trong Practice Studio (`body.practice-active`), gom gọn 1 dòng ở Đánh tự do (`free-play-mode`).
- Practice Studio chỉ hiện chọn `Tốc độ` & `Tự đánh phần này` khi ở chế độ `Theo nhịp` (ẩn hoàn toàn ở `Chờ bấm đúng`).
- Tự ẩn nút `Nhiều đàn / Gộp 1 đàn`, `Solo`, tùy chọn nhiều tầng trong Phone Studio khi bài chỉ có 1 tầng (`body.single-layer-song`), và ẩn timeline/phát trong Fullscreen HUD khi đang ở Đánh tự do (`body.free-play-active`).

### 4.3. Phím gán mặc định `yuiophjkl;nm,./` & Tương tác Phím
- Bố cục 3 hàng × 5 cột mặc định (15 phím Sky, chỉ số `0..14`):
  - Hàng trên: `Y` `U` `I` `O` `P` (`KeyY`, `KeyU`, `KeyI`, `KeyO`, `KeyP`)
  - Hàng giữa: `H` `J` `K` `L` `;` (`KeyH`, `KeyJ`, `KeyK`, `KeyL`, `Semicolon`)
  - Hàng dưới: `N` `M` `,` `.` `/` (`KeyN`, `KeyM`, `Comma`, `Period`, `Slash`)
- Người dùng vẫn có thể đổi sang `Q W E R T / A S D F G / Z X C V B` trong `⚙ Cài đặt → Cơ bản → Bố cục phím gõ`.
- Phím tắt bật/tắt gõ phím máy tính không xung đột với `yuiophjkl;nm,./`: **`F2`** hoặc **`` ` ``** (`Backquote`). Phím `Shift + /` (`?`) vẫn ưu tiên mở bảng Hướng dẫn nhanh.

### 4.4. Xem riêng từng Layer (`Layer Focus`)
- **Mở rộng vùng bấm:** Khi đang xem lưới nhiều đàn (`viewMode === 'multi'`, `layers.length > 1`, `focusLayer < 0`, không ở chế độ quay), bấm vào **bất kỳ vùng nào trên thẻ đàn (bao gồm toàn bộ canvas mặt phím)** — chỉ trừ `button`, `select`, `input`, `label` — sẽ lập tức phóng to riêng đàn đó mà **không** phát nhầm nốt. Khi đã phóng to (`focusLayer === idx`), toàn bộ mặt phím lớn đánh đàn bình thường.
- Có thể mở thêm bằng nút `⤢`, bấm tên đàn trên chip ở chế độ Gộp, hoặc nhấn phím số `1–9` (`0` / `Esc` để thoát).
- **Không đổi âm thanh mix mặc định** (cung cấp nút `🎧 Nghe riêng` nếu muốn Solo), tự trỏ phím gõ vào đàn đang xem, và **tự chặn/thoát khi bật Studio Quay ĐT hoặc đang ghi hình**.

### 4.5. Đánh đàn tự do (`Free Play`), Ghi Sheet & Quay Biểu diễn
- Mở bằng nút `Đánh tự do` trên Header hoặc thẻ chào mừng: nạp Skysheet 1 tầng `isFreePlay: true` (mặc định `GrandPiano`, đổi nóng toàn bộ 44 nhạc cụ), tự bật gõ phím & nhãn phím `Y–P · H–; · N–/`.
- **Ghi thành Skysheet (`SheetRecorder`):** trên `#freePlayBar` có máy đánh nhịp (`#freePlayMetroBtn`), ô nhập BPM (`#freePlayBpmInput`), và nút `Ghi sheet` (`#freePlaySheetRecBtn`). Chế độ chờ nốt đầu tiên (`armed`) tự cắt khoảng lặng đầu về `0ms`, thu mọi nguồn nhập (chuột, vuốt glissando, bàn phím, Web MIDI USB) kèm độ dài giữ nốt ngân (`holdCols >= 2`), lượng tử hóa thích ứng `1/2/4/8` (`tolMs = 18ms`) thành Hybrid Skysheet v3+v5 và tự nạp vào trình phát.
- Thanh Đánh tự do cung cấp chỉnh tông nhanh (`− / +`), nút `Quay video (.webm)` và `Khung quay ĐT`:
  - `VideoRecorder.start()` gọi `engine.initContext()` trước khi lấy luồng âm thanh ghi hình, **không** gọi `engine.play()` khi `song.isFreePlay === true` (tránh tự dừng sau 2 giây), giữ khung phím sáng `alpha = 1` và hiển thị `● LIVE · m:ss` trên video `.webm`.

### 4.5b. Chế độ `Chỉnh sửa` (Sheet Studio v5) & Khôi phục Cài đặt Reverb
- **Chỉnh sửa (`src/composer/*`):** mở từ nút `Chỉnh sửa` trên Header, `Tạo sheet trống (Studio v5)` trong `Mở & Lưu`, hoặc `Tạo / Chỉnh sửa` ở màn hình chào. Tuân thủ chuẩn Hybrid v3+v5 (`INV-1..INV-8`, `Specy/genshin-music` v5):
  - **Thanh phát cố định kiểu thác piano:** Khi phát nghe thử, thanh phát giữ cố định tại vị trí `playheadAnchorRatio` (mặc định `26%`, có thể nắm tay kéo đặt sang trái/phải theo ý muốn) trong khi các nốt / thẻ hợp âm chạy từ phải sang trái đi qua thanh phát kèm ánh sáng bùng nhẹ khi chạm vạch.
  - **2 Chế độ chỉnh sửa chuyển đổi tức thì (`#composerViewToggleGroup`):**
    1. **`Lưới nhịp`:** lưới sequencer đa tầng, kéo ngang tạo/chỉnh dải ngân `holdCols`, chia nhịp từng cột (`1x / 1/2 / 1/4 / 1/8`), ngắt trang (`breakpoints`), công cụ Vẽ/Xóa/Chọn, Chép/Dán/Dọn nốt, Chèn/+16/Xóa cột, Undo/Redo 60 bước.
    2. **`Đàn Sky`:** giao diện trực quan kiểu Sky Nightly gồm dải thẻ hợp âm mini `3×5` trôi ngang ở trên + bàn đàn Sky lớn nổi thoáng không khung ở trung tâm + bộ chỉnh nhanh độ dài ngân (`Ngân − / +` cột), bấm trực tiếp phím đàn hoặc gõ phím máy tính (`Y..P / H..; / N../`) để nhập hợp âm vào cột đang chọn.
  - Đổi nhạc cụ & tông riêng từng tầng (hỗ trợ cả nhạc cụ 4/6/8 phím và biến thể `Aurora`), nghe thử khôi phục snapshot gốc nếu bấm `Thoát`, nút `Áp dụng` và `Xuất .json`.
- **Cài đặt Reverb (`Cài đặt → Cơ bản`):** hiển thị đầy đủ công tắc `Bật Reverb` (`#reverbToggleChk`), chọn không gian (`#reverbPresetSelect`: `Tắt`, `Prairie`, `Hidden Forest`, `Valley Temple`, `Vault`) và thanh `Độ vang` (`#reverbWetSlider`, `0–100%`). Khi nạp bài mới có `"reverb": false`, ứng dụng giữ nguyên tùy chọn Reverb đang bật của người dùng thay vì tự tắt ngầm.

### 4.6. Nền Trong suốt, Icon Dẫn dòng, Tối ưu Di động & Hoàn thiện Web
- **Nền trong suốt thoáng đãng:** Giảm độ mờ đục thẻ mặc định `uiCardOpacity` xuống `48%` (`--bg-card`, `--bg-surface-soft`), bỏ khung viền/nền nặng ở chế độ Gộp 1 đàn, Xem riêng 1 tầng, Đánh tự do, Practice Studio và chế độ `Đàn Sky` để luôn nhìn rõ nền động Sky phía sau (vẫn tùy chỉnh tự do từ `8%–95%` trong `Giao diện`).
- **Nút MIDI & Ngăn `Giao diện` (`#appearanceDrawer`):** Nút `Chuyển MIDI` (`#openMidiStudioBtn`) đặt ngay trên Header; ngăn trượt kính mờ chỉnh 10 chủ đề nền, 2 màu Gradient, ảnh/GIF nền (IndexedDB), 7 hiệu ứng động 60fps + Audio Reactive, màu nhấn, độ trong suốt, kính mờ và bo góc.
- **Icon dẫn dòng trực quan:** Toàn bộ dòng cài đặt, thuộc tính, toggle trong `Cài đặt` (Cơ bản & Nâng cao), `Giao diện` và `Studio Quay ĐT` đều có icon SVG mảnh đồng bộ `.row-icon` (`14×14`) phía trước để dễ quét mắt.
- **Tối ưu Di động & Đổi kích thước cửa sổ:** Dùng `100dvh`, `viewport-fit=cover`, `env(safe-area-inset-*)`, `overscroll-behavior: none`, `tabular-nums`; tự thu gọn nút Header thành icon trên màn nhỏ (`<= 560px`) và chuyển menu/popover sang dạng sheet cố định vừa màn hình trên `<= 680px`.
- **Icon web, PWA, Xem trước link & Media Session:** Bộ icon web phẳng tối giản (`public/favicon.svg`, `favicon-32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`), ảnh chia sẻ link kỹ thuật 2 cột khái quát rõ tính năng (`public/og-preview.png` `1200×630`, nền đá phiến tối, không màu mè), `site.webmanifest`, thẻ Open Graph/Twitter Card, đồng bộ động `document.title` + `theme-color` và `navigator.mediaSession` (`src/ui/webPlatformIntegration.js`).
- **Sidebar Studio & Tinh giản thông báo:** Chuyển điều hướng không gian (`Trình phát`, `Đánh tự do`, `Luyện tập`, `Chỉnh sửa`), tệp/MIDI/danh sách/xuất, trình chiếu (`Quay ĐT`, `Sạch`, `Toàn màn hình`) và cài đặt/giao diện/hướng dẫn sang Sidebar thu gọn bên trái (`Ctrl+B`, Icon Rail `58px` ↔ `220px`, mobile slide-over drawer), giữ thanh đỉnh tối giản 1 dòng; loại bỏ toàn bộ toast và câu gợi ý lặp thừa, chỉ giữ thông báo quan trọng/lỗi/xuất tệp.
- **Tên nhạc cụ tiếng Anh nguyên bản & Thông tin Layer:** Không dịch tên nhạc cụ Sky (`Grand Piano`, `Violin`, `Light Guitar`, `Aurora (Dynamic)`…), luôn đặt tên layer theo nhạc cụ Sky đã chọn (không lấy tên track MIDI thô), đồng thời lưu metadata gốc và hiển thị chi tiết qua nút `i` (`layerInfoPopover.js`).

---

## 5. Bảng Phím tắt Chuẩn

| Phím tắt | Tác dụng |
| :--- | :--- |
| `Space` | Phát / Tạm dừng bài nhạc (hoặc Tạm dừng / Tiếp tục chế độ `Theo nhịp` trong Practice Studio) |
| `←` / `→` | Tua lùi / tới 5 giây |
| `Shift + ←` / `Shift + →` | Nhảy hợp âm trước / sau (trong Practice Studio) |
| `Alt + ←` / `Alt + →` | Chuyển nhanh sang đàn trước / sau (trong Practice Studio) |
| `1`–`9` / `0` | Xem riêng (hoặc chuyển) đàn số `1–9` / Quay lại xem tất cả |
| `F2` hoặc `` ` `` | Bật / tắt chế độ gõ đàn bằng phím máy tính (`Y..P / H..; / N../`) |
| `K` | Bật nhanh chế độ gõ đàn (khi đang tắt) |
| `V` | Đổi chế độ xem: Nhiều đàn / Gộp 1 đàn |
| `[` / `]` / `L` | Đặt điểm đầu A / điểm cuối B / Bật-tắt lặp đoạn |
| `R` | Phát lại từ đầu bài |
| `H` | Bật / tắt kéo nốt toàn cục (khi không gõ phím máy tính) |
| `A` | Bật / tắt vòng tròn báo nốt sắp tới Approach |
| `P` | Bật / tắt Studio Quay Điện thoại |
| `C` | Bật / tắt Chế độ Sạch (Clean Mode) |
| `F` | Bật / tắt Toàn màn hình kiểu YouTube |
| `Ctrl + B` | Thu gọn / Mở rộng thanh điều hướng Sidebar Studio |
| `?` hoặc `F1` | Mở / đóng Hướng dẫn nhanh 30 giây |
| `Esc` | Đóng theo thứ tự ưu tiên: Hướng dẫn → MIDI Studio → Đếm ngược → Giao diện → Menu → Sheet Studio (bỏ chọn vùng trước) → Practice Studio → Xem riêng → Quay ĐT → Clean Mode |
| `Ctrl+Z` / `Ctrl+Y` / `Ctrl+C` / `Ctrl+V` / `Del` | Hoàn tác / Làm lại / Chép / Dán / Dọn nốt trong Sheet Studio v5 |

---

## 6. Lệnh Phát triển, Kiểm thử & Triển khai (GitHub Pages)

### Chạy cục bộ & Build (Windows PowerShell 5.1)
```powershell
Set-Location d:\SkyVisualizer\sky-nightly-visualizer; npm.cmd run dev
Set-Location d:\SkyVisualizer\sky-nightly-visualizer; npm.cmd run build
Set-Location d:\SkyVisualizer\sky-nightly-visualizer; npm.cmd run preview
```

### Checklist Xác minh Bắt buộc sau Mọi Chỉnh sửa
1. **Build production sạch (`exit code 0`):** `Set-Location d:\SkyVisualizer\sky-nightly-visualizer; npm.cmd run build`.
2. **Toàn vẹn 44 bộ âm thanh trong `dist/instruments`:**
   ```powershell
   $dirs = (Get-ChildItem -Directory d:\SkyVisualizer\sky-nightly-visualizer\dist\instruments).Count
   $mp3s = (Get-ChildItem -Recurse -Filter *.mp3 d:\SkyVisualizer\sky-nightly-visualizer\dist\instruments).Count
   Write-Output "folders=$dirs mp3s=$mp3s" # Yêu cầu: folders=44 mp3s=570
   ```
3. **Kiểm tra khớp DOM ID & Phân biệt hoa/thường Linux:** Mọi `byId('...')` trong `src/main.js` phải tồn tại trong `index.html`, và tên thư mục/tệp trong `src/config/instruments.js` phải khớp chính xác hoa/thường trên `public/instruments/`.
4. **Kiểm tra logic lõi:** `parseSkysheet`, `createFreePlaySkysheet`, `parseMidiToSkysheet`, `PracticeSession`, `SkyAudioEngine` chờ hợp âm đồng bộ (`pendingAccompanimentNotes`) & `resolveExpectedHoldDurationMs`, và keymap mặc định `yuiophjkl;nm,./`.

### Triển khai Trực tuyến (GitHub Pages)
- Workflow: `.github/workflows/deploy-pages.yml` (kích hoạt tự động khi push lên nhánh `main` hoặc chạy tay qua `workflow_dispatch`).
- Cấu hình GitHub: *Settings → Pages → Build and deployment → Source* chọn **GitHub Actions** (kho ở chế độ Public cho tài khoản miễn phí).
- URL trực tuyến: `https://n090807.github.io/convert/`.
