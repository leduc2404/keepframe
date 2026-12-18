import { DEFAULT_QUICK_REACTIONS } from "@keepframe/core";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Lock,
  Monitor,
  Pin,
  RefreshCw,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { type WheelEvent, useEffect, useRef, useState } from "react";
import { KeepframeLogo } from "../components/KeepframeLogo.tsx";
import { OverlayPill } from "../components/OverlayPill.tsx";
import { useLocket } from "../lib/client-context.tsx";
import { formatRelativeTimeVi, sanitizeTrustedMediaUrl } from "../lib/media-utils.ts";
import {
  type PlatformInfo,
  broadcastAppEvent,
  getPlatformInfo,
  setWidgetLocked,
  setWidgetMode,
  showMainAppWindow,
  toggleDesktopWidget,
} from "../lib/runtime.ts";

export function WidgetView() {
  const { client, authStatus, moments, settings, updateSettings, refreshFeed, feedLoading } =
    useLocket();

  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [reactFeedback, setReactFeedback] = useState<string | null>(null);
  const [platform, setPlatform] = useState<PlatformInfo | null>(null);
  const reactTimerRef = useRef<number | null>(null);
  const wheelCooldownRef = useRef(0);

  useEffect(() => {
    void getPlatformInfo()
      .then(setPlatform)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void setWidgetMode(settings.widgetMode);
  }, [settings.widgetMode]);

  useEffect(() => {
    void setWidgetLocked(settings.widgetLocked);
  }, [settings.widgetLocked]);

  useEffect(() => {
    if (moments.length > 0 && index >= moments.length) {
      setIndex(moments.length - 1);
    }
  }, [moments.length, index]);

  useEffect(() => {
    return () => {
      if (reactTimerRef.current !== null) {
        window.clearTimeout(reactTimerRef.current);
      }
    };
  }, []);

  const active = moments[index] ?? moments[0] ?? null;
  const authorName = active?.author?.displayName ?? "Keepframe Widget";
  const authorAvatar = sanitizeTrustedMediaUrl(active?.author?.profilePictureUrl);
  const safeVideoUrl = sanitizeTrustedMediaUrl(active?.videoUrl);
  const safePosterUrl = sanitizeTrustedMediaUrl(active?.thumbnailUrl);
  const safeImageUrl = sanitizeTrustedMediaUrl(active?.imageUrl ?? active?.thumbnailUrl);

  async function handleQuickReact(emoji: string) {
    if (!client || !active) return;
    setReactFeedback(emoji);
    if (reactTimerRef.current !== null) {
      window.clearTimeout(reactTimerRef.current);
    }
    reactTimerRef.current = window.setTimeout(() => {
      setReactFeedback(null);
      reactTimerRef.current = null;
    }, 1100);
    try {
      await client.moments.reactToMoment(active.momentUid, emoji);
    } catch {
      // ignore widget react errors silently
    }
  }

  async function handleToggleMode() {
    const nextMode = settings.widgetMode === "desktop" ? "floating" : "desktop";
    updateSettings({ widgetMode: nextMode });
    await setWidgetMode(nextMode);
  }

  async function handleToggleLock() {
    const nextLocked = !settings.widgetLocked;
    updateSettings({ widgetLocked: nextLocked });
    await setWidgetLocked(nextLocked);
  }

  async function handleOpenStudio() {
    await showMainAppWindow();
    await broadcastAppEvent("locket:navigate-tab", { tab: "studio" });
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    if (moments.length <= 1) return;
    const now = Date.now();
    if (now - wheelCooldownRef.current < 180) return;
    if (Math.abs(e.deltaY) < 8) return;
    wheelCooldownRef.current = now;
    if (e.deltaY > 0) {
      setIndex((i) => Math.min(moments.length - 1, i + 1));
    } else {
      setIndex((i) => Math.max(0, i - 1));
    }
  }

  const dragProps = settings.widgetLocked ? {} : { "data-tauri-drag-region": true };

  return (
    <div
      onWheel={handleWheel}
      className="flex h-screen w-screen items-center justify-center bg-transparent p-1.5 select-none"
    >
      <div className="group relative flex h-full w-full flex-col overflow-hidden rounded-[var(--radius-widget)] border border-white/20 bg-[#0c0c10] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
        {/* Full-Bleed Media Canvas */}
        <div className="relative h-full w-full flex-1 overflow-hidden bg-[#0a0a0e]">
          {authStatus === "unauthenticated" ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <KeepframeLogo className="h-12 w-12 drop-shadow-md" />
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Chưa đăng nhập Keepframe
              </p>
              <button
                type="button"
                onClick={() => void showMainAppWindow()}
                className="rounded-full bg-[var(--accent-amber)] px-4 py-1.5 text-xs font-bold text-[var(--accent-ink)] transition hover:bg-[var(--accent-amber-hover)]"
              >
                Đăng nhập ngay
              </button>
            </div>
          ) : active ? (
            <>
              {safeVideoUrl ? (
                <video
                  key={active.momentUid}
                  src={safeVideoUrl}
                  poster={safePosterUrl ?? undefined}
                  autoPlay
                  loop
                  muted={muted}
                  playsInline
                  className="h-full w-full object-cover"
                />
              ) : safeImageUrl ? (
                <img
                  src={safeImageUrl}
                  alt={active.caption || "Locket widget"}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : null}

              {/* Subtle Top & Bottom Protective Vignettes for Legibility */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/75 via-black/25 to-transparent"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
              />
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <KeepframeLogo className="h-9 w-9 animate-pulse" />
              <span>Đang tải Locket...</span>
            </div>
          )}

          {/* Top Floating Overlay Bar: Corner Author Avatar Pill + Compact Glass Controls */}
          <div
            {...dragProps}
            className="absolute inset-x-2.5 top-2.5 z-20 flex items-center justify-between gap-2"
          >
            {/* Author Avatar + Name + Relative Time Pill */}
            <div
              {...dragProps}
              className="flex min-w-0 items-center gap-2 rounded-full border border-white/15 bg-black/55 py-1 pl-1 pr-2.5 backdrop-blur-md shadow-md"
            >
              <div {...dragProps} className="relative shrink-0">
                {authorAvatar ? (
                  <img
                    src={authorAvatar}
                    alt={authorName}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 rounded-full object-cover ring-2 ring-white/80"
                  />
                ) : (
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-amber)] text-xs font-bold text-[var(--accent-ink)] ring-2 ring-white/75">
                    {active ? (
                      authorName.slice(0, 1).toUpperCase()
                    ) : (
                      <KeepframeLogo className="h-5 w-5" />
                    )}
                  </div>
                )}
              </div>

              <div {...dragProps} className="min-w-0 leading-tight">
                <div {...dragProps} className="truncate text-xs font-bold text-white">
                  {authorName}
                </div>
                {active ? (
                  <div
                    {...dragProps}
                    className="text-[10px] font-medium text-white/80 tabular-nums"
                  >
                    {formatRelativeTimeVi(active.createdAt)}
                    {moments.length > 1 ? ` · ${index + 1}/${moments.length}` : ""}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Compact Floating Action Controls */}
            <div className="flex shrink-0 items-center gap-0.5 rounded-full border border-white/15 bg-black/50 p-1 backdrop-blur-md opacity-80 transition-opacity duration-200 group-hover:opacity-100">
              {safeVideoUrl ? (
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? "Bật âm thanh video" : "Tắt âm thanh video"}
                  title={muted ? "Bật âm thanh" : "Tắt âm thanh"}
                  className="rounded-full p-1 text-white/85 transition hover:bg-white/15 hover:text-white"
                >
                  {muted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleOpenStudio()}
                aria-label="Đăng Locket nhanh"
                title="Đăng Locket mới"
                className="rounded-full p-1 text-white/85 transition hover:bg-white/15 hover:text-white"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleToggleLock()}
                aria-label={settings.widgetLocked ? "Mở khóa vị trí Widget" : "Khóa vị trí Widget"}
                title={
                  settings.widgetLocked
                    ? "Đang khóa vị trí (nhấn để mở khóa)"
                    : "Khóa vị trí cố định"
                }
                className={`rounded-full p-1 transition ${
                  settings.widgetLocked
                    ? "bg-[var(--accent-amber)] text-[var(--accent-ink)]"
                    : "text-white/85 hover:bg-white/15 hover:text-white"
                }`}
              >
                {settings.widgetLocked ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleMode()}
                aria-label="Đổi chế độ ghim Desktop hoặc nổi trên cùng"
                title={
                  platform?.os === "linux" && platform.displayServer === "wayland"
                    ? settings.widgetMode === "desktop"
                      ? "Chế độ nền Desktop (giới hạn trên GNOME Wayland — nhấn để thử nổi trên cùng)"
                      : "Chế độ nổi trên cùng (giới hạn trên GNOME Wayland — nhấn để chuyển về nền Desktop)"
                    : settings.widgetMode === "desktop"
                      ? "Đang dán trên Desktop (nhấn để nổi trên cùng)"
                      : "Đang nổi trên cùng (nhấn để dán lên Desktop)"
                }
                className={`rounded-full p-1 transition ${
                  settings.widgetMode === "floating"
                    ? "bg-[var(--accent-amber)] text-[var(--accent-ink)]"
                    : "text-white/85 hover:bg-white/15 hover:text-white"
                }`}
              >
                {settings.widgetMode === "floating" ? (
                  <Pin className="h-3.5 w-3.5" />
                ) : (
                  <Monitor className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void refreshFeed()}
                aria-label="Làm mới widget"
                title="Đồng bộ ảnh mới nhất"
                className="rounded-full p-1 text-white/85 transition hover:bg-white/15 hover:text-white"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${feedLoading ? "animate-spin text-[var(--accent-amber)]" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={() => void showMainAppWindow()}
                aria-label="Mở cửa sổ chính"
                title="Mở Keepframe"
                className="rounded-full p-1 text-white/85 transition hover:bg-white/15 hover:text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
              {!settings.widgetLocked ? (
                <button
                  type="button"
                  onClick={() => void toggleDesktopWidget(false)}
                  aria-label="Ẩn widget"
                  title="Ẩn Widget"
                  className="rounded-full p-1 text-white/85 transition hover:bg-white/15 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          {/* Caption Pill & Bottom Reaction Dock */}
          {active ? (
            <>
              <div className="pointer-events-none absolute inset-x-3 bottom-13 z-10 flex justify-center">
                <OverlayPill overlays={active.overlays} caption={active.caption} compact />
              </div>

              <div className="absolute inset-x-2.5 bottom-2.5 z-20 flex items-center justify-between gap-1 rounded-full border border-white/15 bg-black/60 px-2 py-1.5 backdrop-blur-md shadow-lg">
                <button
                  type="button"
                  aria-label="Ảnh mới hơn"
                  disabled={index <= 0}
                  onClick={() => setIndex((i) => Math.max(0, i - 1))}
                  className="rounded-full p-1 text-white/90 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-25"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <div className="flex items-center gap-2">
                  {DEFAULT_QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => void handleQuickReact(emoji)}
                      aria-label={`Thả cảm xúc ${emoji}`}
                      className="text-base leading-none transition hover:scale-125 active:scale-95"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  aria-label="Ảnh cũ hơn"
                  disabled={index >= moments.length - 1}
                  onClick={() => setIndex((i) => Math.min(moments.length - 1, i + 1))}
                  className="rounded-full p-1 text-white/90 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-25"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {reactFeedback ? (
                <div className="locket-modal-in pointer-events-none absolute inset-0 z-30 flex items-center justify-center text-6xl drop-shadow-[0_10px_28px_rgba(0,0,0,0.75)]">
                  {reactFeedback}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
