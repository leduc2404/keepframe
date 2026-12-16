<p align="center">
  <img src="./apps/desktop/src-tauri/icons/icon.png" alt="Keepframe" width="92" height="92" />
</p>

<h1 align="center">Keepframe</h1>

<p align="center">
  <strong>An unofficial, open-source native Windows desktop client &amp; desktop-pinned widget compatible with Locket Camera.</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F5B700.svg?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml"><img src="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/leduc2404/keepframe/releases/latest"><img src="https://img.shields.io/github/v/release/leduc2404/keepframe?style=flat-square&color=F5B700" alt="Latest Release" /></a>
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-Native_Win32-DEA584.svg?style=flat-square&logo=rust&logoColor=black" alt="Rust" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61DAFB.svg?style=flat-square&logo=react&logoColor=black" alt="React 19" /></a>
  <a href="#download--quick-start"><img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6.svg?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.vi.md">Tiếng Việt</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="./docs/PROTOCOL.md">Protocol</a> ·
  <a href="./docs/SETUP_API_KEY.md">API Key Setup</a> ·
  <a href="https://github.com/leduc2404/keepframe/releases/latest">Download v1.0.0</a>
</p>

---

## Why Keepframe?

Locket Camera was designed as a mobile-first home screen widget. Keepframe brings that exact lightweight, always-on ambient photo experience to Windows 10/11 without Electron's memory overhead, browser tabs, or unverified third-party relay servers.

Built as a clean-room **Tauri v2 + Rust (Win32) + React 19 + TypeScript** monorepo, Keepframe communicates directly with Firebase / Google Cloud endpoints from your own machine and follows a strict **Bring Your Own Key (BYOK)** model — zero bundled third-party keys, zero telemetry, zero remote proxy.

---

## Engineering Highlights

- **Native Win32 Desktop-Pinned Widget (`356×384`)** — Pins directly behind open application windows (`HWND_BOTTOM` / `WorkerW` / `GWLP_HWNDPARENT` with DWM frameless styling), so it behaves like an Android home screen widget on your Windows desktop with corner author avatar, instant hover controls, quick emoji reactions, and system-tray persistence.
- **Ultra-Lightweight Native Footprint** — Route-level code splitting keeps the main entry chunk around **`82 kB`** and the standalone desktop widget chunk at **`8.58 kB`** (`2.79 kB` gzip), paired with `React.memo` feed cards, async lazy image decoding, and Tauri's native WebView2 runtime.
- **Win32 Single-Instance Mutex** — Prevents duplicate background instances via a named Win32 mutex (`Local\Keepframe_SingleInstance_v1`), automatically restoring and focusing the existing window on relaunch.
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

    subgraph Rust["Tauri v2 Native Host (Rust + Win32)"]
        Win32["Win32 Pinning & Single-Instance Mutex"]
        Tray["System Tray & Autostart Registry"]
        KeyStore["Local Config + Rust APK/XAPK Key Extractor"]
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

1. Download the latest Windows installer from **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
   - `Keepframe_1.0.0_x64-setup.exe` (NSIS installer — recommended, ~4.1 MB)
   - `Keepframe_1.0.0_x64_en-US.msi` (Windows Installer MSI, ~5.7 MB)
2. Launch **Keepframe**.
3. On the first-run screen, configure your Firebase client API key (**one-time setup**):
   - **Automatic Extraction:** Click **"Trích xuất tự động từ file cài đặt"** and select an unmodified official Locket package (`.apk`, `.xapk`, `.apkm`, `.ipa`) or `GoogleService-Info.plist`. Keepframe scans locally and verifies the key live against `locket-4252a` before saving.
   - **Manual:** Paste a valid `AIza...` key and click **"Kiểm tra & Lưu"**.
4. Sign in with your phone number (OTP) or email/password, then pin the **Keepframe Widget** to your desktop.

See [`docs/SETUP_API_KEY.md`](./docs/SETUP_API_KEY.md) for a step-by-step guide and troubleshooting.

---

## Developer Quick Start

### Prerequisites

- **Windows 10/11 (x64)**
- **[Bun](https://bun.sh) 1.2+**
- **[Rust](https://rustup.rs) (stable)** + Visual Studio Build Tools (MSVC C++ x64) for building the Tauri v2 desktop binary
- **FFmpeg** (optional, on `PATH`) for automatic video compression (`< 6 MB`)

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

## License & Author

Licensed under the **[MIT License](./LICENSE)**.

Built and maintained by **[Lê Đức](https://leducisme.cv)** (`https://leducisme.cv`).
