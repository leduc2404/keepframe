<p align="center">
  <img src="./apps/desktop/src-tauri/icons/icon.png" alt="Keepframe" width="92" height="92" />
</p>

<h1 align="center">Keepframe</h1>

<p align="center">
  <strong>Ứng dụng desktop native cho Windows và Widget ghim màn hình mã nguồn mở, tương thích với Locket Camera.</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F5B700.svg?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml"><img src="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/leduc2404/keepframe/releases/latest"><img src="https://img.shields.io/github/v/release/leduc2404/keepframe?style=flat-square&color=F5B700" alt="Latest Release" /></a>
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-Native_Win32-DEA584.svg?style=flat-square&logo=rust&logoColor=black" alt="Rust" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61DAFB.svg?style=flat-square&logo=react&logoColor=black" alt="React 19" /></a>
  <a href="#tải-về--bắt-đầu-nhanh"><img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6.svg?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.vi.md">Tiếng Việt</a> ·
  <a href="./docs/ARCHITECTURE.md">Kiến trúc</a> ·
  <a href="./docs/PROTOCOL.md">Giao thức</a> ·
  <a href="./docs/SETUP_API_KEY.md">Hướng dẫn lấy API Key</a> ·
  <a href="https://github.com/leduc2404/keepframe/releases/latest">Tải bản v1.0.0</a>
</p>

---

## Tại sao xây dựng Keepframe?

Locket Camera vốn được thiết kế làm widget cho màn hình chính điện thoại. **Keepframe** mang trải nghiệm xem ảnh bạn bè tức thì đó lên Windows 10/11 với độ nhẹ tối đa — không nặng RAM như Electron, không cần mở tab trình duyệt và **không đi qua bất kỳ máy chủ trung gian nào**.

Được xây dựng theo kiến trúc **Tauri v2 + Rust (Win32) + React 19 + TypeScript**, Keepframe kết nối trực tiếp từ máy của bạn đến các dịch vụ đám mây theo mô hình **BYOK (Bring Your Own Key)** — tuyệt đối không nhúng sẵn API key bên thứ ba trong mã nguồn hay bộ cài.

---

## Điểm nhấn kỹ thuật

- **Widget ghim màn hình kiểu Android (`356×384`)** — Can thiệp trực tiếp Win32 (`HWND_BOTTOM` / `WorkerW` / `GWLP_HWNDPARENT` + DWM frameless), bám gọn trên nền Desktop phía sau các cửa sổ đang làm việc, hiển thị ảnh full-bleed kèm avatar góc nhỏ, thả cảm xúc nhanh và chạy nền qua khay hệ thống.
- **Siêu nhẹ & tối ưu đóng gói** — Tách mã theo route giúp bundle khởi chạy chính chỉ khoảng **`82 kB`**, widget độc lập chỉ **`8.58 kB`** (`2.79 kB` gzip), kết hợp `React.memo`, giải mã ảnh bất đồng bộ (`loading="lazy" decoding="async"`) và runtime WebView2 gốc của Windows.
- **Chống chạy trùng tiến trình (Win32 Mutex)** — Dùng Win32 named mutex (`Local\Keepframe_SingleInstance_v1`) để tự động gọi lại cửa sổ đang mở thay vì mở nhiều bản song song.
- **Bộ đệm Local-First thông minh (Dexie IndexedDB)** — Truy vấn trực tiếp bằng compound index `[ownerUid+createdAtMs]`, tự cắt tỉa LRU giữ tối đa **300 tin mới nhất/tài khoản (`< 1 MB`)**, tự dọn cache khi đăng xuất và tối ưu payload IPC sang Widget (20 tin gần nhất).
- **SDK 5 tầng tách bạch (`@keepframe/core`)** — Hỗ trợ đầy đủ đăng nhập SĐT (Mật khẩu / OTP) & Email, header Auth tương thích cả iOS lẫn Android SHA-1, phân trang lịch sử từ Named Firestore `locket/history`, tải ảnh/video GCS resumable tự nén FFmpeg `< 6 MB` bất đồng bộ (`tokio::fs`), nhắn tin thời gian thực, Rollcall tổng kết tuần (single-flight + retry backoff + khóa chặt giới hạn tuần ISO) và quản lý bạn bè.
- **BYOK sạch & Tự trích xuất + xác thực trực tiếp bằng Rust** — Quét toàn bộ ứng viên `AIza...` cùng chữ ký X.509 SHA-1 (v1/v2/v3) từ `.apk`, `.xapk`, `.apkm`, `.ipa` hoặc `GoogleService-Info.plist`, kiểm tra trực tiếp với Firebase Auth (`locket-4252a`) trước khi lưu vào `%APPDATA%\com.keepframe.desktop\config.json`.
- **Đi kèm CLI (`@keepframe/cli`)** — Công cụ dòng lệnh phục vụ kiểm thử đăng nhập, đọc feed và tự động hóa.

---

## Tải về & Bắt đầu nhanh (Người dùng cuối)

1. Tải bộ cài mới nhất tại trang **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
   - `Keepframe_1.0.0_x64-setup.exe` (Bộ cài NSIS — khuyên dùng, ~4.1 MB)
   - `Keepframe_1.0.0_x64_en-US.msi` (Bộ cài Windows MSI, ~5.7 MB)
2. Mở **Keepframe**.
3. Thiết lập Firebase API Key lần đầu (**chỉ làm 1 lần**):
   - **Tự động:** Bấm **"Trích xuất tự động từ file cài đặt"** và chọn gói cài đặt Locket gốc chưa chỉnh sửa (`.apk`, `.xapk`, `.apkm`, `.ipa`) hoặc `GoogleService-Info.plist`. Keepframe quét cục bộ và tự xác thực với `locket-4252a` trước khi lưu.
   - **Thủ công:** Dán trực tiếp chuỗi `AIza...` và bấm **"Kiểm tra & Lưu"**.
4. Đăng nhập bằng Số điện thoại (OTP) hoặc Email/Mật khẩu, sau đó bật **Keepframe Widget** ghim lên màn hình chính.

Xem hướng dẫn chi tiết từng bước tại [`docs/SETUP_API_KEY.md`](./docs/SETUP_API_KEY.md).

---

## Hướng dẫn cho Lập trình viên

### Yêu cầu môi trường

- **Windows 10/11 (x64)**
- **[Bun](https://bun.sh) 1.2+**
- **[Rust](https://rustup.rs) (stable)** + Visual Studio Build Tools (MSVC C++ x64)
- **FFmpeg** (tuỳ chọn, trong `PATH`) để tự động nén video `< 6 MB`

### Cài đặt, kiểm thử & đóng gói

```powershell
git clone https://github.com/leduc2404/keepframe.git
cd keepframe
bun install

# Chạy bộ kiểm tra đầy đủ (Biome lint + TypeScript + Unit tests + Vite build)
bun run verify

# Kiểm tra Rust & unit test bộ trích xuất APK (0 cảnh báo)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml

# Chạy bản dev Tauri v2
bun run desktop:tauri

# Đóng gói bộ cài Windows (.exe NSIS + .msi)
bun run --cwd apps/desktop tauri:build
```

---

## Ghi nhận nguồn cảm hứng & Ranh giới công sức

Keepframe minh bạch tuyệt đối giữa phần tham khảo cộng đồng và phần kỹ thuật tự phát triển độc lập:

| Thành phần | Nguồn / Tác giả |
| --- | --- |
| Bộ dữ liệu `caption-presets.json` & ghi chú quirk runtime ban đầu (header/overlay) | Tham khảo & ghi nhận theo giấy phép MIT từ [`leanhminh2104/locketlam`](https://github.com/leanhminh2104/locketlam) (chi tiết tại [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)) |
| Kiến trúc Monorepo TypeScript (`@keepframe/core`, `@keepframe/cli`, `@keepframe/desktop`) | Tự thiết kế và viết mới hoàn toàn |
| Tauri v2 + Rust host, Win32 ghim Desktop Widget, Single-Instance Mutex, khay hệ thống & tự khởi động | Tự thiết kế và viết mới hoàn toàn |
| Bộ trích xuất API Key thuần Rust từ `.apk` / `.xapk` / `.apkm` & luồng cấu hình BYOK | Tự thiết kế và viết mới hoàn toàn |
| Phân trang lịch sử Firestore `locket/history`, bộ đệm Dexie IndexedDB, đồng bộ `BroadcastChannel` chống echo | Tự thiết kế và viết mới hoàn toàn |
| Rollcall tổng kết tuần (single-flight, retry backoff, giới hạn tuần ISO chặt chẽ) | Tự thiết kế và viết mới hoàn toàn |
| Giao diện React 19 thương mại (Split/Grid, Lightbox, Studio, Chat, Widget `356×384`) | Tự thiết kế và viết mới hoàn toàn |

---

## Miễn trừ trách nhiệm pháp lý

- **Keepframe** là dự án mã nguồn mở độc lập, không chính thức, phục vụ mục đích học tập và sử dụng cá nhân.
- Dự án **không liên kết, không được tài trợ hay xác nhận bởi Locket Labs, Inc.** hoặc ứng dụng Locket Camera chính thức.
- Keepframe **không** phân phối tệp nhị phân độc quyền, không nhúng sẵn khóa API của bên thứ ba và không vượt rào các cơ chế bảo mật phía máy chủ (như Firebase App Check).

---

## Giấy phép & Tác giả

Phát hành theo **[Giấy phép MIT](./LICENSE)**.

Phát triển và duy trì bởi **[Lê Đức](https://leducisme.cv)** (`https://leducisme.cv`).
