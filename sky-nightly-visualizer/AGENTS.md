# AGENTS.md — Sky Nightly Visualizer (Web App)

> **Tài liệu đặc tả đầy đủ** cho toàn bộ tính năng, kiến trúc mô-đun, quy ước kỹ thuật và bảng phím tắt nằm tại tệp gốc: [`../AGENTS.md`](../AGENTS.md).
> Đặc tả codec/validator Skysheet Python nằm tại [`../transferMethod/AGENTS.md`](../transferMethod/AGENTS.md).

## Tóm tắt nhanh khi làm việc trong thư mục này

- **Ngăn xếp:** Vite 6 + Vanilla JavaScript (ES Modules) + Web Audio API + Canvas 2D 60fps + CSS mô-đun.
- **Lệnh PowerShell 5.1 (dùng `;` và `npm.cmd`):**
  - Dev: `npm.cmd run dev`
  - Build: `npm.cmd run build` (bắt buộc ra `dist/instruments/` đủ **44 thư mục** và **570 `.mp3`**)
- **Các bất biến không được phá vỡ:**
  1. Không xóa/sửa 44 bộ âm thanh mặc định trong `public/instruments/` (khớp chính xác chữ hoa/thường cho Linux/GitHub Pages).
  2. Mọi `byId(...)` trong `src/main.js` (`gatherElements()`) phải có mặt trong `index.html`.
  3. **Bố cục phím gõ mặc định:** `yuiophjkl;nm,./` (`Y U I O P` / `H J K L ;` / `N M , . /`), phím tắt bật/tắt `F2` hoặc `` ` ``.
  4. **Luyện tập (`Practice Studio`) & Phím chuẩn Sky:** vào là bắt đầu ngay không cần bấm Phát; hợp âm đệm đồng thời (`±22ms`) chờ và phát cùng lúc khi bấm (`pendingAccompanimentNotes`); `practiceMode: true` cấm timeline tự nháy flash/vòng giữ lên phím đang chờ; 15 phím dùng đúng hình tròn / thoi / hình thoi lồng tròn (`0, 7, 14`) kèm hiệu ứng lật trục dọc 180° khi bấm.
  5. **Đổi Pitch từng tầng & Đặt tên JSON (`Tên bài - Nhạc cụ`):** mỗi tầng có bộ chọn đổi tông `C..B` đồng bộ 2 chiều và giữ chuẩn khi xuất `.json`/`.skysheet`; Track 0 chứa nốt hoặc tên nhạc cụ chung (`Piano`…) không ghi đè tên bài hát.
  6. **Tự chuyển WAV so sánh (Bật/Tắt):** `synthesizeMidiToMonoPcm` + `autoSynthesizeAndAuditMidi` tạo WAV trực tiếp từ MIDI (không cần thêm WAV ngoài) cho cả MIDI Studio lẫn nút bật/tắt `So sánh WAV` A/B thời gian thực.
  7. **Giao diện sạch & Hiệu ứng phím Sky:** toàn bộ nút dùng SVG từ `src/ui/icons.js` (`.btn-text`, không dùng `.btn-label` trong `<button>`, 0 emoji, 0 watermark), tự ẩn thanh điều khiển/nút ở chỗ không có tác dụng, và sóng cộng hưởng đồng dạng + dây nối chòm sao khi đánh hợp âm.
  8. **Reverb, Ghi Sheet tự do & Chỉnh sửa (Sheet Studio v5):** cụm điều khiển Reverb (`reverbToggleChk`, `reverbPresetSelect`, `reverbWetSlider`) nằm trực tiếp trong `Cài đặt → Cơ bản` và giữ nguyên tùy chọn người dùng khi nạp bài mới; `SheetRecorder` ghi mọi nguồn đánh tự do thành Hybrid Skysheet v3+v5 (`1/2/4/8`, tự cắt khoảng lặng đầu); `ComposerStudioController` (`src/composer/*`) hỗ trợ 2 chế độ `Lưới nhịp` & `Đàn Sky` (Sky Nightly visual strip), thanh phát cố định kéo vị trí được (`playheadAnchorRatio`) với nốt trôi kiểu thác piano, chuẩn `INV-1..INV-8`, Undo/Redo 60 bước, nghe thử khôi phục snapshot khi hủy.
  9. **Xử lý nền không đơ trang & Form controls hiện đại:** mọi tác vụ CPU nặng chạy trong Web Worker (`src/workers/processingWorker.js` qua `workerClient.js`, có fallback bất đồng bộ cho Node/`file://`), vòng lặp WebAudio/Canvas/Sample đều nhường luồng (`asyncYield.js`) và báo tiến độ qua `taskProgress.js` + thanh nội tuyến MIDI Studio (`#midiProgressWrap`); toàn bộ slider (2 màu / pan đối xứng), toggle switch, checkbox, select, input dùng hệ giao diện thống nhất trong `src/styles/controls.css` + `src/ui/formControls.js`.
  10. **Sidebar Studio, Tên Nhạc cụ Chuẩn + Layer Info, Thác Sống động & Nightly Composer:** thanh điều hướng trái thu gọn (`sidebarController.js`, `Ctrl+B`, Icon Rail `58px` ↔ `220px`, drawer di động) giúp thanh đỉnh siêu gọn; giữ nguyên tên tiếng Anh nhạc cụ Sky (`getInstrumentDisplayName`), đặt tên layer theo nhạc cụ đã chọn kèm popover Thông tin Layer (`layerInfoPopover.js`); bỏ gợi ý/toast thừa; động cơ thác 60fps (`waterfallFx.js`) cho cả `Chỉnh sửa` (mặc định `Đàn Sky` 3 cụm chuẩn Sky Nightly + dải nối ngân + nhân đôi/dịch phím + ghi nhịp) và `Practice Studio` (dải khuôn nốt trôi mượt + lặp A–B + xem trước hợp âm kế); bộ icon web & `og-preview.png` (`1200×630`) tối giản, khái quát rõ tính năng.
