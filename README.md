# Sky Composer — Sky: Children of the Light Visualizer & Studio

Ứng dụng web thuần ES Modules + Vite 6 xử lý 100% cục bộ trên trình duyệt dành cho **Sky: Children of the Light**: phát Skysheet đa tầng, chuyển đổi MIDI chuẩn nhạc lý (2 phong cách phối), sáng tác trực quan (Sheet Studio v5), luyện tập đàn, đánh tự do và quay video khung dọc/ngang.

## Tính năng chính

- **44 bộ nhạc cụ Sky gốc**: đóng gói đầy đủ thang âm chuẩn 15 phím, 8 phím (`Bells`, `HandPan`, `KrillHorn`), 6 phím (`SFX_Dance`), 4 phím bộ gõ và biến thể nguyên âm `Aurora`, hỗ trợ Equal-Power Crossfade cho nốt ngân và Reverb 5 không gian Sky.
- **Chuyển đổi MIDI sang Skysheet (Dual-Style)**:
  - **Solo 15 phím (`solo`)**: ưu tiên giai điệu Skyline + bass nhịp mạnh, giới hạn đa âm tối đa 2–4 phím và lọc lặp `<55ms`.
  - **Đồng bộ 1 tông (`1pitch`)** & **Đa tông giữ nguyên gốc (`free`)**: hỗ trợ hai phong cách *Phối tách bè* (tách tay trái/phải, chống chói) và *Giữ nguyên bè*, kèm đối chiếu WAV DSP ngoài luồng Web Worker.
- **Sheet Studio v5 (Composer)**: soạn thảo chế độ *Đàn Sky* & *Lưới thác*, kéo độ ngân (`holdCols`), đổi nhịp theo cột (`1x`, `1/2`, `1/4`, `1/8`), Mute/Solo từng tầng, Undo/Redo 60 bước và biên dịch Hybrid v3+v5.
- **Luyện tập đàn (Practice Studio)**: chế độ *Chờ bấm* đồng bộ hợp âm đệm, *Theo nhịp* chấm điểm chính xác, lặp đoạn A–B và tốc độ `0.25x–2.5x`.
- **Xuất tệp đa định dạng & Studio quay video**: xuất `.json`, `.skysheet` (v5), `.zip` tách từng đàn khớp `0 ms`, `.mid`, `.mp3` / `.wav` / `.flac` và video `.webm` (480p–2K, 30/60fps).

## Cấu trúc thư mục

```text
SkyVisualizer/
├── .github/workflows/deploy-pages.yml   # CI/CD kiểm tra, chạy test & deploy GitHub Pages
├── package.json                         # Script điều phối tại thư mục gốc
├── sky-nightly-visualizer/
│   ├── index.html                       # Giao diện ứng dụng (CSP, SEO, A11y)
│   ├── vite.config.js                   # Cấu hình build Vite 6 + Rollup chunking
│   ├── public/                          # Tài sản tĩnh: 44 nhạc cụ, 15 ảnh nền, PWA/SEO
│   ├── scripts/verify-production.mjs    # Cổng kiểm định chất lượng tự động (13 kiểm tra)
│   ├── tests/core.test.mjs              # Bộ test hồi quy chạy bằng node:test (0 dependency)
│   └── src/
│       ├── audio/                       # Web Audio Engine, SampleLoader, bộ mã hóa WAV/MP3/FLAC/MIDI
│       ├── composer/                    # Sheet Studio v5 model, history, renderer & controller
│       ├── config/                      # Hằng số Sky, 44 nhạc cụ, ảnh nền & bảng màu
│       ├── parser/                      # Bộ đọc/xuất Skysheet & chuyển đổi MIDI (Enhanced + Classic)
│       ├── practice/                    # Phiên luyện tập & điều khiển Practice Studio
│       ├── renderer/                    # SkyBoard 2D, WaterfallFx, Starfield & Timeline Canvas
│       ├── state/                       # Reactive store & lưu trữ localStorage / IndexedDB
│       ├── studio/                      # Phone Video Studio, VideoRecorder, SheetRecorder & HUD
│       ├── styles/                      # 13 tệp CSS theo mô-đun
│       ├── ui/                          # Các bộ điều khiển giao diện & khuôn nốt Stage Strip
│       ├── utils/                       # Error boundary, asyncYield, safeFetch
│       └── workers/                     # Web Worker xử lý nền & fallback client
```

## Yêu cầu & Lệnh phát triển

Yêu cầu **Node.js >= 20.0.0**. Có thể chạy lệnh trực tiếp từ thư mục gốc `SkyVisualizer/` hoặc bên trong `sky-nightly-visualizer/`:

```bash
# Cài đặt phụ thuộc (chỉ chạy trong sky-nightly-visualizer)
npm --prefix sky-nightly-visualizer ci

# Chạy môi trường phát triển cục bộ
npm run dev

# Chạy cổng kiểm định chất lượng (DOM ID, Import/Export, Method parity, A11y, CSP, Assets)
npm run check

# Chạy bộ unit & integration tests (node:test)
npm test

# Build bản production sạch vào sky-nightly-visualizer/dist/
npm run build

# Chạy trọn bộ kiểm định: check + test + build
npm run verify

# Xem trước bản build production
npm run preview
```

## CI/CD (GitHub Pages)

Workflow `.github/workflows/deploy-pages.yml` tự động chạy trên nhánh `main`:
1. `npm ci`
2. `npm run check` (13 kiểm tra tĩnh & tài nguyên phân biệt chữ hoa/thường cho Linux)
3. `npm test` (unit & integration tests)
4. `npm run build` & xuất bản thư mục `sky-nightly-visualizer/dist` lên GitHub Pages.
