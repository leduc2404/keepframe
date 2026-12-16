# Changelog

All notable changes to **Keepframe** will be documented in this file.

## [1.0.0] - 2026-12-16

### Added
- **Universal TypeScript SDK (`@keepframe/core`):** 5-layer client covering Firebase Auth (Email+Password, Phone+Password, Phone+SMS OTP with single-flight JWT refresh), Named Firestore DB (`locket/history`) cursor pagination, Storage 2-step Resumable Upload, Direct Chat + WebSocket config, Friends/Requests/Blocks, and Rollcall with single-flight deduplication, TTL cache, and 5xx backoff.
- **Native Windows Desktop App (`@keepframe/desktop` — Tauri v2 + Rust + React 19):**
  - Dual PC Feed layouts switchable in Settings (**Split Inspector** & **Date-Grouped Gallery + Ambient Lightbox**), infinite 30+30 lazy loading, and dedicated **`Của tôi` (My Moments)** filter with viewer/reaction drawer and 2-step delete confirmation.
  - **Android-Style Desktop Widget (`356×384`):** Full-bleed rounded frame with corner author avatar, Win32 `GWLP_HWNDPARENT` + `HWND_BOTTOM` desktop pinning surviving `Win+D`, DWM frameless rendering (`DWMWCP_DONOTROUND` + `DWMWA_COLOR_NONE`), drag lock, position persistence, mouse-wheel browsing, and quick reactions.
  - **Clean-Room BYOK Setup:** 1-click local Firebase client API key extractor supporting official `.apk`, `.xapk`, and `.apkm` packages plus manual key entry saved to `%APPDATA%\com.keepframe.desktop\config.json`.
  - **Real-Time 1-1 Chat:** Native Rust WebSocket (`tokio-tungstenite`), smart scroll focus lock while reading history, message recall, reactions, and Ghost Mode.
  - **Studio Composer:** Webcam capture, image/video upload with FFmpeg `< 6 MB` H.265/H.264 compression, and 158+ caption presets + custom gradients.
  - **Weekly Rollcall:** Week-bounded navigation (preventing future-week queries), date range labels, comments, comment likes, reactions, and own-post deletion.
  - **Performance & Reliability:** Win32 Single-Instance Mutex, Dexie IndexedDB local-first cache, route code-splitting (`73 kB` entry / `9 kB` widget), `React.memo` feed cards, `AppErrorBoundary`, and Apple SF Symbol to SVG vector mapping.
- **Verification CLI (`@keepframe/cli`)** and **29 automated unit tests**.
- **CI/CD Pipelines:** GitHub Actions CI (`ci.yml`) and automated tagged Windows installer releases (`release.yml`).
