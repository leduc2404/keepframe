# Changelog

All notable changes to **Keepframe** will be documented in this file.

## [2.2.0] - 2026-12-25

### Added
- **macOS Native-Grade Free (`$0`) Desktop Widget Upgrades:**
  - **True 3-Tier macOS Window Depth (`windows.rs`):** Added `wallpaper` mode (*Below Desktop Icons* via dynamic `CGWindowLevelForKey(kCGDesktopIconWindowLevelKey) - 1` + `setIgnoresMouseEvents(true)` so Finder desktop icons/folders stay on top and clickable), alongside `desktop` (`NSNormalWindowLevel - 1`, full hover/video/react/reply interaction) and `floating` (`NSFloatingWindowLevel`).
  - **One-Click Reposition / Interact Mode (`edit_mode`):** Temporarily elevates the Widget above desktop icons and unlocks movement with a sleek amber capsule (`Kéo ảnh để di chuyển | Xong`, exits cleanly with `Esc` or `Xong`) and flushes exact coordinates before returning beneath Finder icons.
  - **5-Spot Corner Anchor Presets (`set_widget_corner`):** Instant `top-left`, `top-right`, `center`, `bottom-left`, and `bottom-right` placement respecting Retina `scale_factor()` and `Monitor::work_area()`, available in Widget 2.0 Control Center, Settings, and Menu Bar/Tray.
  - **Upgraded Native Menu Bar / Tray Control Hub (`tray.rs`):** Added submenus for *Tầng ghim Widget*, *Vị trí nhanh Widget*, *Kích thước Widget*, plus *Chỉnh vị trí / Tương tác Widget*, syncing mode/size/lock/edit-mode state cleanly back to React over IPC.
  - **Native `NSAppearanceNameDarkAqua`** on macOS so system menus, dialogs, and tooltips harmonize cleanly with Keepframe's Obsidian Darkroom theme.

### Fixed
- **Full-Surface Smooth Widget Dragging (`WidgetView.tsx`, `runtime.ts`, `global.css`):** Replaced the narrow top-bar-only `data-tauri-drag-region` with a `4px`-threshold `onMouseDown` handler across the entire card surface calling synchronous `getCurrentWindow().startDragging()`, disabled `-webkit-user-drag` on widget images/videos, and preserved clicks, double-clicks, reactions, and inline replies.
- **Monitor Bounds Clamping on Resize (`windows.rs`):** Fixed `set_widget_size` to actually clamp resized widget coordinates inside the current monitor's `work_area()`.

## [2.1.0] - 2026-12-25

### Added
- **macOS 13.3+ Desktop Support (Apple Silicon & Intel, zero-cost ad-hoc signed `.dmg`):**
  - Native desktop-pinned Widget (`windows.rs`): `NSWindow` configured on the main thread with `NSNormalWindowLevel - 1` (`NSFloatingWindowLevel` when floating), `CanJoinAllSpaces | Stationary | IgnoresCycle`, transparent shadowless frame, `setHidesOnDeactivate(false)`, `setMovable(!locked)`, and Retina/notch-safe positioning via `Monitor::work_area()`.
  - Native Dock reopen (`RunEvent::Reopen`), macOS Application Menu with `PredefinedMenuItem` `Edit` actions (`Cmd+C/V/X/A/Z` in `WKWebView`), monochrome Menu Bar template tray icon (`tray-template@2x.png`), Unix single-instance socket, and `LaunchAgent` autostart (`~/Library/LaunchAgents/com.keepframe.desktop.plist` with DMG `/Volumes/` guard).
  - Rich native macOS notifications (`UNUserNotificationCenter` + `UNNotificationAttachment` preview + retained `KeepframeNotificationDelegate` click routing) with safe fallback when unbundled.
  - Zero-prompt session vault encryption (`macos-device-aes256gcm` via `ring::hkdf` from `IOPlatformUUID` + `geteuid()`) to avoid repeated Keychain prompts across ad-hoc signed updates.
  - Verified macOS Auto-Updater (`updater.rs`): matches `aarch64.dmg` / `x64.dmg` (fallback `universal.dmg`), verifies `SHA256SUMS.txt`, atomically swaps `Keepframe.app` via `hdiutil` + `ditto` with `.bak` rollback & quarantine clearing (falling back to `open <dmg>` when non-writable).
  - macOS icons (`icon.icns`, `tray-template.png` / `@2x`), `Info.plist` (Camera/Mic TCC descriptions), `Entitlements.plist`, frontend `⌘K` / `⌘1…6` / `Option+1…6` (`e.code`) shortcuts, and GitHub Actions CI/Release jobs (`macos-latest` + `macos-15-intel`).

### Performance & UX
- **Instant-Swap Widget Avatar Cache (`SmartAvatar` + `warmAvatarCache`):**
  - Eliminated the >1s avatar lag behind photo transitions in Desktop Widget 2.0 by adding a bounded 64-entry pre-decoded avatar LRU (`media-cache.ts`), separating avatar cache warming from moment photo batches (so 30 feed photos never truncate friend avatars), prefetching avatars across `activeIndex - 2 .. activeIndex + 3`, warming avatars on cross-window IPC updates, and rendering `SmartAvatar` with synchronous `kfmedia://` lookup + `key={effectiveSrc}` so the previous person's avatar never lingers on screen.
  - Separated `data-tauri-drag-region` from the clickable Widget author pill button so clicks open Widget 2.0 controls reliably on macOS `WKWebView`.

## [2.0.1] - 2026-12-20

### Performance & Battery Optimization
- **Slashed Idle GPU (~70.9% → ~0–2%) & CPU (~19.2% → ~0–2%) across WebView2 Main + Widget:**
  - Replaced continuous 60–144 FPS animated SVG `<g>` fairy lights (`NoelStringLights`, `NoelWidgetLights`) with crisp static warm radial-bokeh SVG accents.
  - Removed falling snow from Desktop Widget 2.0 (`NoelWidgetSnow`) so the transparent DWM-composited widget draws **0 frames/sec** when idle while keeping frost corners, snowdrift cap, Santa hat, and warm fairy lights.
  - Switched Desktop Widget video moments to a **static cached poster + Play badge** by default, playing `<video>` smoothly only on hover and pausing/returning to static poster when the cursor leaves or display locks.
  - Eliminated expensive `backdrop-filter: blur(...)` readbacks over transparent DWM Widget overlays, 120–240 `FeedView` grid card overlays, `MomentMediaFrame` video controls, `RollcallView` cards, `StudioView` preview badges, and `ChatView` header/controls.
  - Stripped `filter: blur()`, `box-shadow`, and `will-change` from Main window Noel snowflakes, trimmed flake density cleanly, and removed duplicate `@keyframes kfWidgetSnowFall` CSS.
  - Converted `.kf-shimmer` skeleton loading from CPU-painted `background-position` to compositor-only `transform: translate3d(...)`.
- **Background Power Saving & Window/Tab Lifecycle Throttling:**
  - Added Rust `app:main-visibility` events across startup `--background`, System Tray hide, Tray/Notification/Single-instance restore, plus `visibilitychange` & `blur`/`focus` listeners to freeze all CSS animations (`html.kf-anim-paused`) and pause Feed `<video>` decoding whenever the window is hidden, minimized, or unfocused.
  - Suspended `ChatView` per-conversation WebSocket & fallback polling while the Chat tab is inactive (background delta sync continues delivering unread badges and native desktop notifications).
  - Fingerprinted conversation delta sync in `client-context.tsx` to avoid redundant IndexedDB writes when nothing changed.
  - Added `content-visibility: auto` (`kf-grid-card`) offscreen virtualization on Feed grid cards, `React.memo` on `SmartMediaImage`, and a `1,200`-entry FIFO cap on in-memory URL caches (`media-cache.ts`) for flat RAM across multi-day tray sessions.
  - Added `[profile.release]` (`opt-level = "s"`, `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`) to `apps/desktop/src-tauri/Cargo.toml` for smaller, leaner Windows & Ubuntu native binaries.

## [2.0.0] - 2026-12-19

### Added
- **In-App Verified Auto-Updater (`updater.rs` + `UpdateModal.tsx`):** Checks GitHub Releases over a strict HTTPS allowlist, validates `SHA256SUMS.txt` before applying (`NSIS` / `MSI` on Windows, atomic `AppImage` replacement on Linux, guided `apt` command for `.deb`), and exposes a safe cache-folder opener.
- **Multi-Account Encrypted Vault & Real-Time Supervisor:** Seamless switching across multiple saved Locket accounts (`AccountSwitcher.tsx`, `storage.rs`), persistent native WebSocket supervisor with auto-reconnect/token refresh (`ws.rs`), and rich native desktop notifications (`notifications.rs` — Windows Toast XML & Linux `notify-rust` via pure-Rust `zbus`).
- **Desktop Widget 2.0 (`WidgetView.tsx` + `widget-helpers.ts`):** `S / M / L` size presets, `Obsidian` / `Polaroid` / `Ambient` frames, searchable VIP friend pinning with automatic history fetching, Zen auto-hide mode, auto-slideshow, and inline quick reply.
- **Smart Cache 2.0 (3-Layer Local-First):** Content-addressed Rust `kfmedia://` disk LRU image cache (`media_cache.rs`, 200 MB default, 50–1024 MB configurable) with SSRF allowlist & magic-byte validation, Dexie v2 tables for chat threads & weekly Rollcall, and predictive adjacent-frame prefetching (`SmartMediaImage.tsx`).
- **Obsidian Darkroom Redesign:** Borderless Story-avatar friend rail with edge fades & centered scroll arrows, date-grouped contact sheet, Leica Lightbox 2.0 + Filmstrip scrubber, interactive 1:1 Studio pan/zoom crop, `Ctrl+K` Command Palette & `?` Shortcuts modal, offline QR invite cards (`uqr`), and a 2-column Settings Control Center.
- **Seasonal `Noel Ấm Áp` Theme (`NoelDecorations.tsx`):** Evergreen pine dark palette, organic procedural non-repeating snowdrifts (seeded Fritsch–Carlson monotone cubic Bézier measured via `ResizeObserver`), aspect-ratio-safe `1:1` crystalline corner frost, velvet-shaded curved Santa hat, two-layer parallax micro-snowfall, Snowglobe Widget accents, and 3 one-click holiday caption gradients in Studio.
- **FFmpeg Status Probe (`check_ffmpeg_status`):** Silently adapts Studio UI when FFmpeg is installed while keeping direct uploads simple for photos & videos `<= 6 MB`.

### Fixed
- Suppressed raw hex color tokens (`#6F7968`) leaking into moment captions and deduplicated review overlay star ratings (`parseReviewOverlay`).
- Fixed Studio caption preset switching so replacing one preset with another updates both gradient color and text cleanly.
- Removed `.slice(0, 14)` cap in Widget VIP pinning so all friends remain searchable and selectable.
- Fixed rounded pill focus outline on Widget inline reply, hid intrusive right scrollbars globally, and removed duplicate desktop `Bảng tin` topbar heading.
- Updated `README.md` / `README.vi.md` download links from `v1.0.0` to `v2.0.0`.

## [1.1.0] - 2026-12-18

### Added
- **Ubuntu 22.04 / 24.04+ (x64) Desktop Support:** Linux GTK/AppIndicator tray, XDG autostart entry, native libwebp fallback, session-type detection (X11/XWayland vs GNOME Wayland), and dual-OS GitHub Actions release pipeline publishing `.deb`, `.AppImage`, `.exe`, `.msi`, and `SHA256SUMS.txt`.

### Security
- **P0-1:** Enforced strict HTTPS & WSS allowlists, redirect validation, `Host` header stripping, and payload caps in Rust HTTP/WS bridges.
- **P0-2:** Enabled strict production CSP and Vite-HMR-safe `devCsp` in `tauri.conf.json`.
- **P0-3:** Replaced arbitrary-path IPC commands with Rust-dialog-bound pickers and removed frontend dialog capability.
- **P0-4:** Encrypted `session.json` at rest using Windows DPAPI and Linux Secret Service + AES-256-GCM with seamless legacy migration.
- **P1-1:** Sanitized untrusted overlay CSS colors and remote media URLs with `referrerPolicy="no-referrer"` across views.
- **P1-2:** Gated CWD `.env`/`.keepframe-session.json` fallback to debug builds only (`CWE-426`).
- **P1-3:** Validated Firestore IDs/paths and callable endpoints against traversal & query injection.
- **P1-4:** Migrated Dexie cache to `keepframe_cache_v2` with composite `[ownerUid+*]` keys and instant peer purge on remove/block.
- **P2:** Added bounded ZIP reader (250 MB scan budget) and hardened Vite dev bridge.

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