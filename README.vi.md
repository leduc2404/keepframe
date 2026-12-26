<p align="center">
  <img src="./apps/desktop/src-tauri/icons/icon.png" alt="Keepframe" width="88" height="88" />
</p>

<h1 align="center">Keepframe</h1>

<p align="center">
  <strong>Ứng dụng desktop native &amp; Widget ghim màn hình cho Windows, Ubuntu &amp; macOS, tương thích với Locket Camera.</strong>
</p>

<p align="center">
  <a href="https://lduc.tech/download/keepframe"><img src="https://img.shields.io/github/v/release/leduc2404/keepframe?style=flat-square&color=F5B700&label=Release" alt="Latest Release" /></a>
  <a href="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml"><img src="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F5B700.svg?style=flat-square" alt="MIT License" /></a>
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-Native-DEA584.svg?style=flat-square&logo=rust&logoColor=black" alt="Rust" /></a>
  <a href="#tải-về"><img src="https://img.shields.io/badge/Windows-3.9_MB-0078D6.svg?style=flat-square&logo=windows&logoColor=white" alt="Windows" /></a>
  <a href="#tải-về"><img src="https://img.shields.io/badge/Ubuntu-22.04%2B-E95420.svg?style=flat-square&logo=ubuntu&logoColor=white" alt="Ubuntu" /></a>
  <a href="#tải-về"><img src="https://img.shields.io/badge/macOS-13.3%2B-000000.svg?style=flat-square&logo=apple&logoColor=white" alt="macOS" /></a>
  <a href="https://lduc.tech/sponsor"><img src="https://img.shields.io/badge/Ủng_hộ-Mời_cà_phê-FF9E1B?style=flat-square&logo=buymeacoffee&logoColor=white" alt="Ủng hộ Keepframe" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.vi.md">Tiếng Việt</a> ·
  <a href="./docs/ARCHITECTURE.md">Kiến trúc</a> ·
  <a href="./docs/PROTOCOL.md">Giao thức</a> ·
  <a href="./docs/SETUP_API_KEY.md">Hướng dẫn API Key</a> ·
  <a href="./SECURITY.md">Bảo mật</a> ·
  <a href="https://lduc.tech/download/keepframe"><strong>Trang tải về</strong></a> ·
  <a href="https://github.com/leduc2404/keepframe/releases/latest">GitHub Releases</a>
</p>

<br />

<p align="center">
  <a href="https://lduc.tech/download/keepframe" title="Trải nghiệm Keepframe trực tiếp trên lduc.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/feed-preview-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/feed-preview-light.png" />
      <img src="./docs/assets/feed-preview-dark.png" alt="Giao diện bảng tin Keepframe" width="92%" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://lduc.tech/download/keepframe" title="Dùng thử Desktop Widget 2.0 trên lduc.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/widget-preview-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/widget-preview-light.png" />
      <img src="./docs/assets/widget-preview-dark.png" alt="Keepframe Desktop Widget 2.0" width="360" />
    </picture>
  </a>
</p>

<p align="center">
  <sub>Bảng tin chính (trên) &amp; Desktop Widget 2.0 (dưới) — <a href="https://lduc.tech/download/keepframe"><strong>bấm dùng thử tương tác trực tiếp tại lduc.tech ↗</strong></a></sub>
</p>

---

## Tính năng chính

- **Widget ghim màn hình:** Ghim xuống dưới cửa sổ ứng dụng trên Windows (`HWND_BOTTOM`), Ubuntu X11/XWayland và macOS (`NSWindow` `Normal-1` + `Stationary` + `CanJoinAllSpaces`). Tuỳ chỉnh cỡ `S / M / L`, 3 khung `Obsidian` / `Polaroid` / `Ambient`, ghim bạn thân, thả cảm xúc và trả lời nhanh.
- **Trải nghiệm Desktop đầy đủ:** Bảng tin nhóm theo ngày, dải avatar bạn bè kiểu Story, Rollcall tổng kết tuần, Studio cắt khung 1:1, Lightbox xem ảnh, tìm kiếm `Ctrl+K`, và tạo thẻ QR mời bạn ngoại tuyến.
- **Chat thời gian thực & Đa tài khoản:** Nhắn tin qua WebSocket, thông báo native có ảnh (Windows Toast / Linux `notify-rust` / macOS `UNUserNotificationCenter`), chuyển đổi nhanh nhiều tài khoản.
- **Riêng tư & BYOK:** Kết nối trực tiếp HTTPS/WSS từ máy bạn — không proxy trung gian, không telemetry, không nhúng sẵn API key. Hỗ trợ trích xuất và xác thực key cục bộ từ file `.apk` / `.xapk` / `.apkm` / `.ipa` gốc.
- **Gọn nhẹ & Local-First:** Xây dựng trên Tauri v2, Rust và React 19 (bộ cài Windows chỉ `3.9 MB`). Mã hoá token cục bộ (DPAPI / Secret Service / macOS device-bound AES-256-GCM) và lưu đệm cục bộ.
- **Tự động cập nhật & Theme:** Cập nhật ngay trong ứng dụng với xác thực `SHA256SUMS.txt`, đi kèm giao diện `Obsidian Darkroom` và theme mùa lễ `Noel`.

---

## Tải về

> **Trang tải nhanh &amp; hướng dẫn từng bước cho MacBook / Windows:** **[lduc.tech/download/keepframe](https://lduc.tech/download/keepframe)**

### Windows 10 / 11 (x64)

Tải tại **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:

- `Keepframe_2.2.0_x64-setup.exe` (`3.9 MB` — khuyên dùng)
- `Keepframe_2.2.0_x64_en-US.msi` (`5.1 MB`)

> **Lưu ý SmartScreen:** Bộ cài Windows hiện chưa ký chữ ký số. Nếu Windows hiện *"Windows protected your PC"*, bấm **More info → Run anyway**. Bạn có thể đối chiếu mã băm với `SHA256SUMS.txt`:
>
> ```powershell
> Get-FileHash .\Keepframe_2.2.0_x64-setup.exe -Algorithm SHA256
> ```

### Ubuntu 22.04 / 24.04+ (x64)

```bash
# Khuyên dùng (.deb)
sudo apt install ./Keepframe_2.2.0_amd64.deb

# Hoặc AppImage (Ubuntu 24.04+ cần cài thêm libfuse2t64)
chmod +x Keepframe_2.2.0_amd64.AppImage && ./Keepframe_2.2.0_amd64.AppImage
```

Trên GNOME Wayland, chạy `KEEPFRAME_FORCE_X11=1 keepframe-desktop` hoặc đăng nhập phiên **Ubuntu on Xorg** để ghim cố định toạ độ Widget.

### macOS 13.3+ (Apple Silicon & Intel)

Tải tại **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:

- `Keepframe_2.2.0_aarch64.dmg` (Apple Silicon — M1/M2/M3/M4)
- `Keepframe_2.2.0_x64.dmg` (Intel Mac)

Mở file `.dmg`, kéo **Keepframe.app** vào thư mục **Applications**. Kiểm tra mã băm với `SHA256SUMS.txt` nếu cần:

```bash
shasum -a 256 ~/Downloads/Keepframe_*.dmg
```

> **Lưu ý Gatekeeper (ký ad-hoc miễn phí):** Do Keepframe chưa đăng ký chứng chỉ Apple Developer ID notarization trả phí, trên macOS Sequoia (15+) bạn chỉ cần duyệt mở 1 lần duy nhất:
>
> - **Giao diện:** Mở Keepframe → bấm **Done** → vào **System Settings → Privacy & Security → Security → Open Anyway**.
> - **Hoặc Terminal (1 dòng):**
>
> ```bash
> xattr -cr /Applications/Keepframe.app
> ```
>
> Các bản cập nhật tải trực tiếp trong app (có xác thực `SHA256SUMS.txt`) sẽ không bị gắn cờ quarantine. Để nén video `> 6 MB` trong Studio, cài thêm FFmpeg qua `brew install ffmpeg`.

### Thiết lập lần đầu

1. Chọn gói cài đặt Locket gốc (`.apk`, `.xapk`, `.apkm`, `.ipa`) hoặc dán chuỗi `AIza...` một lần duy nhất — key được giữ nguyên khi cập nhật Keepframe.
2. Đăng nhập bằng SĐT (OTP / mật khẩu) hoặc email, sau đó bật Desktop Widget.

Xem chi tiết tại [`docs/SETUP_API_KEY.md`](./docs/SETUP_API_KEY.md).

---

## Kiến trúc

```mermaid
flowchart LR
    UI["React 19 UI<br/>(App chính + Widget)"] <-->|"Tauri IPC"| Rust["Rust Host<br/>(Ghim · Vault · Cache · WS)"]
    UI --> SDK["@keepframe/core<br/>(Auth · Feed · Chat · Rollcall)"]
    SDK -->|"HTTPS/WSS trực tiếp"| Cloud["Firebase / Locket APIs"]
    Rust -->|"HTTPS/WSS trực tiếp"| Cloud
```

Tài liệu kỹ thuật: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) · [`docs/PROTOCOL.md`](./docs/PROTOCOL.md) · Công cụ dòng lệnh: `@keepframe/cli`.

---

## Build từ mã nguồn

Yêu cầu [Bun](https://bun.sh) 1.2+, [Rust](https://rustup.rs) stable, và MSVC Build Tools (Windows) hoặc thư viện WebKitGTK/GTK3 (Ubuntu).

```bash
git clone https://github.com/leduc2404/keepframe.git
cd keepframe
bun install
bun run verify                                                 # Lint, typecheck, test & Vite build
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml   # Unit test Rust
bun run desktop:tauri                                          # Chạy bản dev
bun run --cwd apps/desktop tauri:build                         # Đóng gói bộ cài
```

---

## Ghi nhận & Miễn trừ trách nhiệm

- `packages/core/src/data/caption-presets.json` và một số ghi chú kỹ thuật ban đầu được tham khảo từ [`leanhminh2104/locketlam`](https://github.com/leanhminh2104/locketlam) (MIT — xem [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)). Phần còn lại được thiết kế và viết mới hoàn toàn trong Keepframe.
- **Keepframe** là dự án mã nguồn mở độc lập, không chính thức và **không liên kết hay được xác nhận bởi Locket Labs, Inc.** Dự án không phân phối file độc quyền, không nhúng API key bên thứ ba và không vượt rào các cơ chế bảo mật phía máy chủ (như Firebase App Check).

---

## Giấy phép

[MIT](./LICENSE) © [Lê Đức](https://lduc.tech) — Nếu thấy hữu ích, tặng dự án một ⭐ hoặc **[mời mình ly cà phê ☕](https://lduc.tech/sponsor)** (VietQR / Crypto BEP20) nhé.
