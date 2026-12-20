<p align="center">
  <img src="./apps/desktop/src-tauri/icons/icon.png" alt="Keepframe" width="92" height="92" />
</p>

<h1 align="center">Keepframe</h1>

<p align="center">
  <strong>Ứng dụng desktop native cho Windows &amp; Ubuntu/Linux và Widget ghim màn hình mã nguồn mở, tương thích với Locket Camera.</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F5B700.svg?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml"><img src="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/leduc2404/keepframe/releases/latest"><img src="https://img.shields.io/github/v/release/leduc2404/keepframe?style=flat-square&color=F5B700" alt="Latest Release" /></a>
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-Native_Host-DEA584.svg?style=flat-square&logo=rust&logoColor=black" alt="Rust" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61DAFB.svg?style=flat-square&logo=react&logoColor=black" alt="React 19" /></a>
  <a href="#tải-về--bắt-đầu-nhanh-người-dùng-cuối"><img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6.svg?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11" /></a>
  <a href="#tải-về--bắt-đầu-nhanh-người-dùng-cuối"><img src="https://img.shields.io/badge/Ubuntu-22.04%20%7C%2024.04%2B-E95420.svg?style=flat-square&logo=ubuntu&logoColor=white" alt="Ubuntu 22.04/24.04+" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.vi.md">Tiếng Việt</a> ·
  <a href="./docs/ARCHITECTURE.md">Kiến trúc</a> ·
  <a href="./docs/PROTOCOL.md">Giao thức</a> ·
  <a href="./docs/SETUP_API_KEY.md">Hướng dẫn lấy API Key</a> ·
  <a href="https://github.com/leduc2404/keepframe/releases/latest">Tải bản v2.0.1</a>
</p>

---

## Tại sao xây dựng Keepframe?

Locket Camera vốn được thiết kế làm widget cho màn hình chính điện thoại. **Keepframe** mang trải nghiệm xem ảnh bạn bè tức thì đó lên **Windows 10/11** và **Ubuntu 22.04 / 24.04+ (Linux x64)** với độ nhẹ tối đa — không nặng RAM như Electron, không cần mở tab trình duyệt và **không đi qua bất kỳ máy chủ trung gian nào**.

Được xây dựng theo kiến trúc **Tauri v2 + Rust (Win32 & GTK/XDG) + React 19 + TypeScript**, Keepframe kết nối trực tiếp từ máy của bạn đến các dịch vụ đám mây theo mô hình **BYOK (Bring Your Own Key)** — tuyệt đối không nhúng sẵn API key bên thứ ba trong mã nguồn hay bộ cài.

---

## Điểm nhấn kỹ thuật

- **Widget ghim màn hình (`356×384`)** — Trên Windows can thiệp trực tiếp Win32 (`HWND_BOTTOM` / `WorkerW` / `GWLP_HWNDPARENT` + DWM frameless); trên Ubuntu/Linux hỗ trợ ghim nền qua GTK3/EWMH (`keep_below`, hiển thị mọi workspace, ẩn taskbar) trên phiên X11/XWayland và tự nhận diện giới hạn bảo mật của GNOME Wayland để hiển thị hướng dẫn rõ ràng.
- **Nén ảnh WebP gốc bằng Rust (`libwebp`)** — Tự động chuyển sang bộ mã hóa `libwebp` trong Rust khi WebKitGTK (Ubuntu) rơi về PNG ở `canvas.toBlob("image/webp")`, đảm bảo ảnh và avatar tải lên Locket luôn đạt chuẩn WebP nhẹ (`~80–150 kB`) như trên Windows.
- **Chống chạy trùng & Tự khởi động nền đa nền tảng** — Dùng Win32 named mutex + Registry trên Windows, và Unix socket riêng tư trong `$XDG_RUNTIME_DIR` (`0700`/`0600`) + `~/.config/autostart/keepframe.desktop` (hỗ trợ cả `.deb` lẫn `.AppImage`) trên Ubuntu/Linux.
- **Bộ đệm Local-First thông minh (Dexie IndexedDB)** — Truy vấn trực tiếp bằng compound index `[ownerUid+createdAtMs]`, tự cắt tỉa LRU giữ tối đa **300 tin mới nhất/tài khoản (`< 1 MB`)**, tự dọn cache khi đăng xuất và tối ưu payload IPC sang Widget (20 tin gần nhất).
- **SDK 5 tầng tách bạch (`@keepframe/core`)** — Hỗ trợ đầy đủ đăng nhập SĐT (Mật khẩu / OTP) & Email, header Auth tương thích cả iOS lẫn Android SHA-1, phân trang lịch sử từ Named Firestore `locket/history`, tải ảnh/video GCS resumable tự nén FFmpeg `< 6 MB` bất đồng bộ (`tokio::fs`), nhắn tin thời gian thực, Rollcall tổng kết tuần (single-flight + retry backoff + khóa chặt giới hạn tuần ISO) và quản lý bạn bè.
- **BYOK sạch & Tự trích xuất + xác thực trực tiếp bằng Rust** — Quét toàn bộ ứng viên `AIza...` cùng chữ ký X.509 SHA-1 (v1/v2/v3) từ `.apk`, `.xapk`, `.apkm`, `.ipa` hoặc `GoogleService-Info.plist`, kiểm tra trực tiếp với Firebase Auth (`locket-4252a`) trước khi lưu vào `%APPDATA%\com.keepframe.desktop\config.json`.
- **Đi kèm CLI (`@keepframe/cli`)** — Công cụ dòng lệnh phục vụ kiểm thử đăng nhập, đọc feed và tự động hóa.

---

## Tải về & Bắt đầu nhanh (Người dùng cuối)

### Windows 10 / 11 (x64)

1. Tải bộ cài mới nhất tại trang **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
   - `Keepframe_*_x64-setup.exe` (Bộ cài NSIS — khuyên dùng)
   - `Keepframe_*_x64_en-US.msi` (Bộ cài Windows MSI)
2. **Lưu ý Windows SmartScreen:** Do bộ cài Windows hiện chưa được ký chữ ký số (đang chờ **SignPath Foundation** xét duyệt cấp chứng chỉ miễn phí), Windows có thể hiện cảnh báo *"Windows protected your PC"*. Hãy bấm **More info → Run anyway** để tiếp tục cài đặt; bạn có thể tự đối chiếu mã băm với `SHA256SUMS.txt` trên trang phát hành:
   ```powershell
   Get-FileHash .\Keepframe_2.0.1_x64-setup.exe -Algorithm SHA256
   ```
3. Mở **Keepframe** và hoàn tất thiết lập BYOK API Key một lần duy nhất bên dưới.

### Ubuntu 22.04 / 24.04+ (x64)

1. Tải gói cài đặt Ubuntu mới nhất tại **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
   - `Keepframe_*_amd64.deb` (**khuyên dùng** — `apt` tự động kéo đủ bộ giải mã video GStreamer, AppIndicator tray và FFmpeg):
     ```bash
     sudo apt install ./Keepframe_*_amd64.deb
     ```
   - `Keepframe_*_amd64.AppImage` (bản chạy ngay không cần cài đặt, đã đóng gói kèm GStreamer):
     ```bash
     chmod +x Keepframe_*_amd64.AppImage
     ./Keepframe_*_amd64.AppImage
     ```
     *(Trên Ubuntu 24.04+, chạy AppImage cần cài thêm `sudo apt install libfuse2t64`.)*
2. **Lưu ý Widget trên Wayland vs. X11:** Phiên đồ họa GNOME Wayland mặc định của Ubuntu chặn ứng dụng tự đặt tọa độ `(x, y)` hoặc ghim xuống nền Desktop. Ứng dụng chính và Widget không viền vẫn chạy mượt trên Wayland; nếu bạn muốn ghim cố định trên Desktop như Windows, hãy khởi chạy bằng `KEEPFRAME_FORCE_X11=1 keepframe-desktop` hoặc chọn phiên **Ubuntu on Xorg** lúc đăng nhập.

### Thiết lập lần đầu (chung cho mọi hệ điều hành)

1. Thiết lập Firebase API Key lần đầu (**chỉ làm 1 lần**):
   - **Tự động:** Bấm **"Trích xuất tự động từ file cài đặt"** và chọn gói cài đặt Locket gốc chưa chỉnh sửa (`.apk`, `.xapk`, `.apkm`, `.ipa`) hoặc `GoogleService-Info.plist`. Keepframe quét cục bộ và tự xác thực với `locket-4252a` trước khi lưu.
   - **Thủ công:** Dán trực tiếp chuỗi `AIza...` và bấm **"Kiểm tra & Lưu"**.
2. Đăng nhập bằng Số điện thoại (OTP) hoặc Email/Mật khẩu, sau đó bật **Keepframe Widget**.

Xem hướng dẫn chi tiết từng bước tại [`docs/SETUP_API_KEY.md`](./docs/SETUP_API_KEY.md).

---

## Hướng dẫn cho Lập trình viên

### Yêu cầu môi trường

- **Windows 10/11 (x64)** (Visual Studio Build Tools MSVC C++ x64) **hoặc** **Ubuntu 22.04 / 24.04+ (x64)**
- **[Bun](https://bun.sh) 1.2+** & **[Rust](https://rustup.rs) (stable)**
- **FFmpeg** (tuỳ chọn, trong `PATH`) để tự động nén video `< 6 MB`
- **Thư viện hệ thống trên Ubuntu (khi build từ mã nguồn):**
  ```bash
  sudo apt-get update && sudo apt-get install -y \
    libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
    libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf pkg-config \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav
  ```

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

## Chính sách Chữ ký số (Code Signing Policy)

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) *(hồ sơ đang chờ xét duyệt)*.

### Vai trò đội ngũ (Team Roles)

- **Committers and reviewers:** [Lê Đức](https://github.com/leduc2404) (`@leduc2404`)
- **Approvers:** [Lê Đức](https://github.com/leduc2404) (`@leduc2404`)

### Cam kết bản build & quyền riêng tư

- **Build công khai qua CI/CD:** Mọi bộ cài Windows (`.exe`, `.msi`) và Ubuntu/Linux (`.deb`, `.AppImage`) chỉ được đóng gói công khai từ mã nguồn trên GitHub thông qua **GitHub Actions** và đính kèm mã băm **`SHA256SUMS.txt`**, không build thủ công trên máy cá nhân.
- **Bảo mật & Quyền riêng tư:** Keepframe là phần mềm mã nguồn mở 100% (MIT), không thu thập dữ liệu, không telemetry, không relay server trung gian và mã hóa token cục bộ bằng cơ chế bảo mật gốc của hệ điều hành. Xem chi tiết tại [`SECURITY.md`](./SECURITY.md).

---

## Giấy phép & Tác giả

Phát hành theo **[Giấy phép MIT](./LICENSE)**.

Phát triển và duy trì bởi **[Lê Đức](https://leducisme.cv)** (`https://leducisme.cv`).
