# Keepframe Architecture

Keepframe is structured as a Bun workspace monorepo combining a strict TypeScript protocol SDK, a headless CLI, a React 19 desktop frontend, and a native Rust/Tauri v2 Windows host.

## 1. Repository Layout

```text
keepframe/
├── packages/
│   └── core/                     # @keepframe/core — Platform-agnostic TypeScript SDK
│       ├── src/
│       │   ├── config/           # Endpoints, BYOK API key resolution, error taxonomy
│       │   ├── http/             # Resilient fetch client, retry & token refresh middleware
│       │   ├── modules/          # auth, feed, firestore, media, chat, friends, rollcall
│       │   ├── data/             # Overlay caption presets (MIT-attributed)
│       │   └── storage/          # Pluggable session storage adapters
│       └── tests/                # Deterministic Bun unit tests
├── apps/
│   ├── cli/                      # @keepframe/cli — Headless CLI for diagnostics & scripting
│   └── desktop/                  # @keepframe/desktop — Tauri v2 + React 19 desktop app
│       ├── src/
│       │   ├── components/       # AppShell, AppErrorBoundary, OverlayPill, Avatar, Icons
│       │   ├── lib/              # client-context, cache-db (Dexie), runtime bridge, media-utils
│       │   ├── views/            # LoginView, FeedView, StudioView, ChatView, FriendsView,
│       │   │                     # RollcallView, SettingsView, WidgetView
│       │   └── styles/           # Semantic CSS tokens & commercial dark UI styles
│       └── src-tauri/            # Native Rust host (Win32 pinning, Mutex, Tray, APK extractor)
├── docs/                         # Technical documentation (Architecture, Protocol, Setup)
└── .github/                      # CI verification & automated Windows release workflows
```

## 2. Multi-Window & Win32 Desktop Widget Model

Keepframe runs two distinct WebView2 windows managed by a single native Rust host:

1. **Main Window (`main`)**: Full desktop client (`Feed`, `Rollcall`, `Studio`, `Chat`, `Friends`, `Settings`). Closing the window hides it to the system tray when background mode is active so the desktop widget remains alive.
2. **Desktop Widget (`widget`, `356×384`)**: Frameless, rounded-corner full-bleed photo frame with a subtle corner author avatar and hover-only interaction bar.

### Native Win32 Integration (`apps/desktop/src-tauri/src/windows.rs`)

- **Desktop Pinning Mode**: Uses Windows Win32 APIs (`FindWindowW` / `EnumWindows` for `SHELLDLL_DefView` & `WorkerW`, `SetWindowLongPtrW(GWLP_HWNDPARENT)`, `SetWindowPos(HWND_BOTTOM)`, and DWM styling) so the widget stays anchored on the desktop wallpaper layer behind regular windows and survives `Win+D` / `Show Desktop` transitions.
- **Floating Always-on-Top Mode**: Optional toggle in Settings for users who want the widget pinned above active apps.
- **Single-Instance Mutex**: Acquires `Local\Keepframe_SingleInstance_v1` at startup. Launching a second instance locates the running `"Keepframe"` window, restores it, and exits immediately without spawning duplicate WebViews.
- **Windows Autostart**: Writes/removes the `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Keepframe` registry key cleanly via Rust.

## 3. Performance & Bundle Engineering

- **Route-Level Code Splitting (`apps/desktop/vite.config.ts`)**:
  - `index.html` routes `main` vs `widget` cleanly through lazy dynamic imports so the widget window never downloads Studio, Chat, Rollcall, or Friends bundles.
  - Main entry chunk stays around **~79 kB**, and the widget chunk stays around **~9 kB**.
- **Render Optimization**:
  - Feed grid cards are wrapped in `React.memo` with stable callbacks so scrolling through 30-item pages or opening the Lightbox never re-renders unaffected cards.
  - `toValidDate` and `hydrateMomentDates` guarantee safe date hydration when restoring cached JSON from IndexedDB or cross-window messages, eliminating blank-screen runtime crashes.
- **Anti-Echo Multi-Window Sync**:
  - Each WebView generates a unique `WINDOW_ID` and broadcasts state changes over `BroadcastChannel("keepframe_sync_v1")`. Receiving windows ignore messages matching their own `WINDOW_ID` to prevent feedback loops during refresh.

## 4. Local-First Data Layer

- **Dexie IndexedDB (`keepframe_cache_v1`)**: Stores cached moments, friend directory entries, and chat rooms locally in the WebView profile.
- **Stale-While-Revalidate UX**: On launch, cached moments appear immediately while background sync pulls fresh pages from Firestore `locket/history` and merges updates deterministically.
- **Safe Error Recovery**: `AppErrorBoundary` wraps the entire React tree to catch unexpected render errors gracefully and provide a 1-click recovery action without taking down the tray host.

## 5. Clean-Room BYOK & Local APK Key Extractor

Keepframe never bundles third-party Firebase API keys in Git or release installers:

1. **Resolution Order**:
   - Desktop app: `%APPDATA%\com.keepframe.desktop\config.json` → `KEEPFRAME_FIREBASE_API_KEY` env → `LOCKET_FIREBASE_API_KEY` fallback.
   - CLI / Core SDK: Explicit constructor option → `KEEPFRAME_FIREBASE_API_KEY` → `LOCKET_FIREBASE_API_KEY`.
2. **Pure-Rust APK/XAPK/APKM Scanner (`apps/desktop/src-tauri/src/storage.rs`)**:
   - Opens the user-selected package locally using the `zip` crate with strict file-size and nesting-depth caps (zip-bomb safe).
   - Scans in priority order: `resources.arsc` / `assets/*.json` → `classes*.dex` → nested `*.apk` archives inside split bundles (`.xapk`, `.apkm`).
   - Matches exact 39-character Firebase client API key boundaries (`AIza[A-Za-z0-9_-]{35}`), persists atomically to `config.json`, and hot-rebuilds `LocketClient` in React context with zero app restart.
