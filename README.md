<p align="center">
  <img src="./apps/desktop/src-tauri/icons/icon.png" alt="Keepframe" width="92" height="92" />
</p>

<h1 align="center">Keepframe</h1>

<p align="center">
  <strong>An unofficial, open-source native desktop client &amp; desktop-pinned widget for Windows &amp; Ubuntu/Linux, compatible with Locket Camera.</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F5B700.svg?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml"><img src="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/leduc2404/keepframe/releases/latest"><img src="https://img.shields.io/github/v/release/leduc2404/keepframe?style=flat-square&color=F5B700" alt="Latest Release" /></a>
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-Native_Host-DEA584.svg?style=flat-square&logo=rust&logoColor=black" alt="Rust" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61DAFB.svg?style=flat-square&logo=react&logoColor=black" alt="React 19" /></a>
  <a href="#download--quick-start"><img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6.svg?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11" /></a>
  <a href="#download--quick-start"><img src="https://img.shields.io/badge/Ubuntu-22.04%20%7C%2024.04%2B-E95420.svg?style=flat-square&logo=ubuntu&logoColor=white" alt="Ubuntu 22.04/24.04+" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.vi.md">Tiếng Việt</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="./docs/PROTOCOL.md">Protocol</a> ·
  <a href="./docs/SETUP_API_KEY.md">API Key Setup</a> ·
  <a href="https://github.com/leduc2404/keepframe/releases/latest">Download v2.0.1</a>
</p>

---

## Why Keepframe?

Locket Camera was designed as a mobile-first home screen widget. Keepframe brings that exact lightweight, always-on ambient photo experience to **Windows 10/11** and **Ubuntu 22.04 / 24.04+ (Linux x64)** without Electron's memory overhead, browser tabs, or unverified third-party relay servers.

Built as a clean-room **Tauri v2 + Rust (Win32 & GTK/XDG) + React 19 + TypeScript** monorepo, Keepframe communicates directly with Firebase / Google Cloud endpoints from your own machine and follows a strict **Bring Your Own Key (BYOK)** model — zero bundled third-party keys, zero telemetry, zero remote proxy.

---

## Engineering Highlights

- **Native Desktop-Pinned Widget (`356×384`)** — On Windows, pins directly behind open application windows (`HWND_BOTTOM` / `WorkerW` / `GWLP_HWNDPARENT` with DWM frameless styling). On Ubuntu/Linux, pins via GTK3/EWMH (`keep_below` + all workspaces + skip taskbar) on X11/XWayland sessions, and gracefully adapts with clear guidance on GNOME Wayland sessions.
- **Cross-Platform Native WebP Encoding (`libwebp`)** — Automatically uses native Rust `libwebp` encoding whenever a WebKit runtime (WebKitGTK on Ubuntu) silently falls back from `canvas.toBlob("image/webp")` to PNG, keeping every uploaded Locket moment and avatar crisp and lightweight (`~80–150 kB`).
- **Single-Instance & Background Autostart** — Uses a named Win32 mutex + `HKCU\...\Run` on Windows, and a private `$XDG_RUNTIME_DIR` Unix socket (`0700`/`0600`) + `~/.config/autostart/keepframe.desktop` (AppImage-aware) on Ubuntu/Linux.
- **Smart Local-First Cache (Dexie / IndexedDB)** — Queries moments directly via compound index `[ownerUid+createdAtMs]` with **LRU auto-pruning (300 moments cap, `< 1 MB`)**, automatic per-user cache cleanup on logout, and slimmed 20-item Tauri IPC broadcasts to the widget.
- **5-Layer Resilient Protocol SDK (`@keepframe/core`)** — Clean TypeScript modules covering Auth (Phone OTP, Email/Password, iOS/Android-restricted Firebase Auth headers, auto-refreshing ID tokens), Named Firestore `locket/history` cursor pagination, GCS resumable uploads with async FFmpeg `< 6 MB` video compression, WebSocket real-time chat, Rollcall weekly recap with single-flight deduplication + exponential backoff + strict ISO week bounds, and friend management.
- **Clean-Room BYOK + Local Multi-Key & Cert Verifier** — Zero hardcoded Firebase API keys in source or installers. Keepframe's pure-Rust scanner extracts all `AIza...` candidates and APK signing certificate SHA-1 fingerprints (Signature Scheme v1/v2/v3) from `.apk`, `.xapk`, `.apkm`, `.ipa`, or `GoogleService-Info.plist`, then live-verifies the authorized `locket-4252a` key before saving to `%APPDATA%\com.keepframe.desktop\config.json`.
- **Full CLI Companion (`@keepframe/cli`)** — Headless command-line tool for testing authentication, fetching paginated feeds, inspecting Rollcall, or scripting uploads.

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph UI["Frontend (React 19 + TypeScript + Vite)"]
        MainApp["Main Desktop Window (82 kB entry)"]
        Widget["Desktop Widget Window (8.6 kB chunk)"]
        Dexie["Dexie IndexedDB (keepframe_cache_v1)"]
        MainApp <-->|"BroadcastChannel (anti-echo WINDOW_ID)"| Widget
        MainApp <--> Dexie
    end

    subgraph Rust["Tauri v2 Native Host (Rust: Win32 & Linux/GTK)"]
        NativeHost["Desktop Pinning & Single-Instance (Win32 Mutex / Unix Socket)"]
        Tray["System Tray, XDG/Registry Autostart & libwebp Encoder"]
        KeyStore["Local Config (0600 on Unix) + Rust APK/XAPK/IPA Key Extractor"]
    end

    subgraph SDK["@keepframe/core (5-Layer TypeScript SDK)"]
        Auth["Auth & Token Refresh"]
        Feed["Feed & Firestore locket/history"]
        Media["GCS Resumable Upload & FFmpeg"]
        Chat["Real-Time Chat & Reactions"]
        Rollcall["Rollcall (Single-Flight + Backoff)"]
    end

    UI <-->|"Tauri IPC"| Rust
    UI --> SDK
    SDK -->|"Direct HTTPS / WSS (No Proxy)"| Cloud["Firebase / Locket Cloud APIs"]
```

Read the full deep dive in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## Download & Quick Start (End-Users)

### Windows 10 / 11 (x64)

1. Download the latest Windows installer from **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
   - `Keepframe_*_x64-setup.exe` (NSIS installer — recommended)
   - `Keepframe_*_x64_en-US.msi` (Windows Installer MSI)
2. **Windows SmartScreen Notice:** Because Keepframe installers are currently unsigned (free code signing application pending with **SignPath Foundation**), Windows may show *"Windows protected your PC"*. Click **More info → Run anyway** to install, and optionally verify integrity against `SHA256SUMS.txt` on the release page:
   ```powershell
   Get-FileHash .\Keepframe_2.0.1_x64-setup.exe -Algorithm SHA256
   ```
3. Launch **Keepframe** and complete the one-time BYOK Firebase API key setup below.

### Ubuntu 22.04 / 24.04+ (x64)

1. Download the latest Linux package from **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
   - `Keepframe_*_amd64.deb` (**recommended** — automatically installs GStreamer video codecs, tray AppIndicator, and FFmpeg via `apt`):
     ```bash
     sudo apt install ./Keepframe_*_amd64.deb
     ```
   - `Keepframe_*_amd64.AppImage` (portable single-file package — bundles GStreamer media framework):
     ```bash
     chmod +x Keepframe_*_amd64.AppImage
     ./Keepframe_*_amd64.AppImage
     ```
     *(On Ubuntu 24.04+, running AppImages requires `sudo apt install libfuse2t64`.)*
2. **Wayland vs. X11 Widget Note:** Ubuntu's default GNOME Wayland compositor restricts apps from positioning themselves or pinning below desktop windows. The main app and frameless widget work natively on Wayland; if you want full desktop-pinned widget coordinates like Windows, launch via `KEEPFRAME_FORCE_X11=1 keepframe-desktop` or log into an **Ubuntu on Xorg** session.

### First-Run Setup (All Platforms)

1. On the first-run screen, configure your Firebase client API key (**one-time setup**):
   - **Automatic Extraction:** Click **"Trích xuất tự động từ file cài đặt"** and select an unmodified official Locket package (`.apk`, `.xapk`, `.apkm`, `.ipa`) or `GoogleService-Info.plist`. Keepframe scans locally and verifies the key live against `locket-4252a` before saving.
   - **Manual:** Paste a valid `AIza...` key and click **"Kiểm tra & Lưu"**.
2. Sign in with your phone number (OTP) or email/password, then open **Keepframe Widget**.

See [`docs/SETUP_API_KEY.md`](./docs/SETUP_API_KEY.md) for a step-by-step guide and troubleshooting.

---

## Developer Quick Start

### Prerequisites

- **Windows 10/11 (x64)** with Visual Studio Build Tools (MSVC C++ x64) **or** **Ubuntu 22.04 / 24.04+ (x64)**
- **[Bun](https://bun.sh) 1.2+** & **[Rust](https://rustup.rs) (stable)**
- **FFmpeg** (optional, on `PATH`) for automatic video compression (`< 6 MB`)
- **Ubuntu system libraries (for building from source):**
  ```bash
  sudo apt-get update && sudo apt-get install -y \
    libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
    libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf pkg-config \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav
  ```

### Clone & Run

```powershell
git clone https://github.com/leduc2404/keepframe.git
cd keepframe
bun install
```

### Verification Suite

```powershell
# Lint (Biome), typecheck (root + desktop), unit tests, and production Vite bundle
bun run verify

# Rust / Tauri unit tests and compiler check (0 warnings)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Development & Production Build

```powershell
# Launch Tauri v2 desktop app + hot reload
bun run desktop:tauri

# Build standalone Windows installers (.exe NSIS + .msi)
bun run --cwd apps/desktop tauri:build

# Optional: run CLI commands (set KEEPFRAME_FIREBASE_API_KEY in .env first)
bun run cli --help
```

---

## Attribution & Engineering Boundary

Transparency matters in open-source engineering. Keepframe explicitly separates third-party inspirations from independent original work:

| Component | Source / Ownership |
| --- | --- |
| `packages/core/src/data/caption-presets.json` & runtime quirk notes (auth header format, overlay structure) | Inspired by / adapted from [`leanhminh2104/locketlam`](https://github.com/leanhminh2104/locketlam) (MIT License — see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)) |
| Monorepo architecture (`@keepframe/core`, `@keepframe/cli`, `@keepframe/desktop`) | 100% original engineering in Keepframe |
| Native Rust / Tauri v2 host, Win32 desktop widget pinning (`HWND_BOTTOM` / `GWLP_HWNDPARENT`), Single-Instance Mutex, tray & autostart | 100% original engineering in Keepframe |
| Pure-Rust local `.apk` / `.xapk` / `.apkm` Firebase key extractor & BYOK config flow | 100% original engineering in Keepframe |
| Named Firestore `locket/history` cursor pagination, Dexie IndexedDB local-first cache, BroadcastChannel anti-echo sync | 100% original engineering in Keepframe |
| Rollcall weekly recap (single-flight deduplication, backoff retry, strict ISO week bounds) | 100% original engineering in Keepframe |
| React 19 desktop UI, Split/Grid settings switcher, Lightbox, Studio, Chat scroll pinning, & `356×384` full-bleed widget | 100% original engineering in Keepframe |

---

## Legal Disclaimer

- **Keepframe** is an independent, unofficial open-source project built for educational and personal use.
- It is **not affiliated with, endorsed by, sponsored by, or officially connected with Locket Labs, Inc.** or the official Locket Camera application.
- All trademarks, service names, and product names belong to their respective owners.
- Keepframe does **not** distribute proprietary binaries, third-party API keys, user credentials, or bypass server-side protections such as Firebase App Check.
- Use responsibly and in accordance with the terms of service of any services you interact with.

---

## Code Signing Policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) *(application currently under review)*.

### Team Roles

- **Committers and reviewers:** [Lê Đức](https://github.com/leduc2404) (`@leduc2404`)
- **Approvers:** [Lê Đức](https://github.com/leduc2404) (`@leduc2404`)

### Build & Privacy Guarantees

- **Transparent CI/CD builds:** All official Windows (`.exe`, `.msi`) and Ubuntu/Linux (`.deb`, `.AppImage`) release artifacts are built publicly from this repository via GitHub Actions and published with unified `SHA256SUMS.txt` checksums — never compiled manually on personal machines.
- **Privacy & Security:** Keepframe is 100% open-source under the MIT License, collects no telemetry or personal data, uses no third-party relay servers, and protects local credentials with OS-native encryption. See [`SECURITY.md`](./SECURITY.md) for details.

---

## License & Author

Licensed under the **[MIT License](./LICENSE)**.

Built and maintained by **[Lê Đức](https://leducisme.cv)** (`https://leducisme.cv`).
