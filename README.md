<p align="center">
  <img src="./apps/desktop/src-tauri/icons/icon.png" alt="Keepframe" width="88" height="88" />
</p>

<h1 align="center">Keepframe</h1>

<p align="center">
  <strong>Native desktop client &amp; desktop-pinned widget for Windows, Ubuntu &amp; macOS, compatible with Locket Camera.</strong>
</p>

<p align="center">
  <a href="https://github.com/leduc2404/keepframe/releases/latest"><img src="https://img.shields.io/github/v/release/leduc2404/keepframe?style=flat-square&color=F5B700&label=Release" alt="Latest Release" /></a>
  <a href="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml"><img src="https://github.com/leduc2404/keepframe/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-F5B700.svg?style=flat-square" alt="MIT License" /></a>
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-Native-DEA584.svg?style=flat-square&logo=rust&logoColor=black" alt="Rust" /></a>
  <a href="#download"><img src="https://img.shields.io/badge/Windows-3.9_MB-0078D6.svg?style=flat-square&logo=windows&logoColor=white" alt="Windows" /></a>
  <a href="#download"><img src="https://img.shields.io/badge/Ubuntu-22.04%2B-E95420.svg?style=flat-square&logo=ubuntu&logoColor=white" alt="Ubuntu" /></a>
  <a href="#download"><img src="https://img.shields.io/badge/macOS-13.3%2B-000000.svg?style=flat-square&logo=apple&logoColor=white" alt="macOS" /></a>
  <a href="https://lduc.tech/sponsor"><img src="https://img.shields.io/badge/Sponsor-Buy_me_a_coffee-FF9E1B?style=flat-square&logo=buymeacoffee&logoColor=white" alt="Sponsor Keepframe" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.vi.md">Tiếng Việt</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="./docs/PROTOCOL.md">Protocol</a> ·
  <a href="./docs/SETUP_API_KEY.md">API Key Setup</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="https://lduc.tech/download/keepframe"><strong>Website &amp; Download</strong></a> ·
  <a href="https://github.com/leduc2404/keepframe/releases/latest">GitHub Releases</a>
</p>

<br />

<p align="center">
  <a href="https://lduc.tech/download/keepframe" title="Try Keepframe interactively on lduc.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/feed-preview-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/feed-preview-light.png" />
      <img src="./docs/assets/feed-preview-dark.png" alt="Keepframe main desktop feed" width="92%" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://lduc.tech/download/keepframe" title="Try Desktop Widget 2.0 interactively on lduc.tech">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/widget-preview-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/widget-preview-light.png" />
      <img src="./docs/assets/widget-preview-dark.png" alt="Keepframe Desktop Widget 2.0" width="360" />
    </picture>
  </a>
</p>

<p align="center">
  <sub>Main desktop feed (top) &amp; Desktop Widget 2.0 (bottom) — <a href="https://lduc.tech/download/keepframe"><strong>try the interactive preview live on lduc.tech ↗</strong></a></sub>
</p>

---

## Features

- **Desktop-Pinned Widget:** Pins behind app windows on Windows (`HWND_BOTTOM`), Ubuntu X11/XWayland, and macOS (`NSWindow` `Normal-1` + `Stationary` + `CanJoinAllSpaces`). Supports `S / M / L` sizes, `Obsidian` / `Polaroid` / `Ambient` frames, friend pinning, quick reactions, and inline replies.
- **Full Desktop Experience:** Date-grouped feed, Story-style friend rail, Rollcall weekly recap, 1:1 Studio photo/video composer, Leica-style Lightbox, `Ctrl+K` Command Palette, and offline QR invite cards.
- **Real-Time Chat & Multi-Account:** Native WebSocket chat with rich desktop notifications (Windows Toast / Linux `notify-rust` / macOS `UNUserNotificationCenter`) and seamless switching across multiple accounts.
- **Privacy-First & BYOK:** Direct HTTPS/WSS connections from your machine — zero relay servers, zero telemetry, zero bundled API keys. Built-in local extractor verifies keys from official `.apk` / `.xapk` / `.apkm` / `.ipa` packages without uploading them.
- **Lightweight & Local-First:** Built with Tauri v2, Rust, and React 19 (`3.9 MB` Windows installer). Encrypted credential storage (DPAPI / Secret Service / macOS device-bound AES-256-GCM) and local disk/IndexedDB caching.
- **Verified Auto-Updater & Themes:** In-app GitHub Releases updater with `SHA256SUMS.txt` verification, `Obsidian Darkroom` default theme, and seasonal `Noel` theme.

---

## Download

> **Easy download &amp; step-by-step macOS / Windows guides:** **[lduc.tech/download/keepframe](https://lduc.tech/download/keepframe)**

### Windows 10 / 11 (x64)

Download from **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
- `Keepframe_2.2.0_x64-setup.exe` (`3.9 MB` — recommended)
- `Keepframe_2.2.0_x64_en-US.msi` (`5.1 MB`)

> **SmartScreen note:** Windows installers are currently unsigned. If prompted with *"Windows protected your PC"*, click **More info → Run anyway**. You can verify integrity against `SHA256SUMS.txt`:
> ```powershell
> Get-FileHash .\Keepframe_2.2.0_x64-setup.exe -Algorithm SHA256
> ```

### Ubuntu 22.04 / 24.04+ (x64)

```bash
# Recommended (.deb)
sudo apt install ./Keepframe_2.2.0_amd64.deb

# Or portable AppImage (requires libfuse2t64 on Ubuntu 24.04+)
chmod +x Keepframe_2.2.0_amd64.AppImage && ./Keepframe_2.2.0_amd64.AppImage
```

On GNOME Wayland, use `KEEPFRAME_FORCE_X11=1 keepframe-desktop` or an **Ubuntu on Xorg** session for desktop-pinned coordinates.

### macOS 13.3+ (Apple Silicon & Intel)

Download from **[GitHub Releases](https://github.com/leduc2404/keepframe/releases/latest)**:
- `Keepframe_2.2.0_aarch64.dmg` (Apple Silicon — M1/M2/M3/M4)
- `Keepframe_2.2.0_x64.dmg` (Intel Macs)

Open the `.dmg`, drag **Keepframe.app** into **Applications**, and verify integrity against `SHA256SUMS.txt` if desired:
```bash
shasum -a 256 ~/Downloads/Keepframe_*.dmg
```

> **Gatekeeper note (ad-hoc signed, \$0 release):** Because Keepframe is currently ad-hoc signed without a paid Apple Developer ID notarization, macOS Sequoia (15+) requires a one-time approval on first launch:
> - **GUI:** Try opening Keepframe → click **Done** → **System Settings → Privacy & Security → Security → Open Anyway**.
> - **Or Terminal (1 line):**
> ```bash
> xattr -cr /Applications/Keepframe.app
> ```
> Subsequent in-app updates downloaded by Keepframe's SHA-256 updater do not trigger quarantine prompts. Optional video compression (`> 6 MB`) uses Homebrew FFmpeg (`brew install ffmpeg`).

### First-Run Setup

1. Pick an unmodified official Locket package (`.apk`, `.xapk`, `.apkm`, `.ipa`) or paste your Firebase `AIza...` key once — preserved across app updates.
2. Sign in with phone (OTP / password) or email, then launch the Desktop Widget.

See [`docs/SETUP_API_KEY.md`](./docs/SETUP_API_KEY.md) for details.

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 UI<br/>(Main + Widget)"] <-->|"Tauri IPC"| Rust["Rust Host<br/>(Pinning · Vault · Cache · WS)"]
    UI --> SDK["@keepframe/core<br/>(Auth · Feed · Chat · Rollcall)"]
    SDK -->|"Direct HTTPS/WSS"| Cloud["Firebase / Locket APIs"]
    Rust -->|"Direct HTTPS/WSS"| Cloud
```

Full documentation: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) · [`docs/PROTOCOL.md`](./docs/PROTOCOL.md) · Companion CLI: `@keepframe/cli`.

---

## Build from Source

Requires [Bun](https://bun.sh) 1.2+, [Rust](https://rustup.rs) stable, and MSVC Build Tools (Windows) or WebKitGTK/GTK3 dev packages (Ubuntu).

```bash
git clone https://github.com/leduc2404/keepframe.git
cd keepframe
bun install
bun run verify                                                 # Lint, typecheck, tests & Vite build
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml   # Rust unit tests
bun run desktop:tauri                                          # Run dev app
bun run --cwd apps/desktop tauri:build                         # Build installers
```

---

## Attribution & Disclaimer

- `packages/core/src/data/caption-presets.json` and initial runtime quirk notes are adapted from [`leanhminh2104/locketlam`](https://github.com/leanhminh2104/locketlam) (MIT — see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)). Everything else is original work in Keepframe.
- **Keepframe** is an independent, unofficial open-source project. It is **not affiliated with, endorsed by, or connected with Locket Labs, Inc.** It does not distribute proprietary binaries, third-party API keys, or bypass server-side checks such as Firebase App Check.

---

## License

[MIT](./LICENSE) © [Lê Đức](https://lduc.tech) — If you find Keepframe useful, consider leaving a ⭐ or **[buying me a coffee ☕](https://lduc.tech/sponsor)** (VietQR / Crypto BEP20).
