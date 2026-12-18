import {
  Camera,
  LayoutGrid,
  MessageCircle,
  PictureInPicture2,
  RefreshCw,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocket } from "../lib/client-context.tsx";
import { formatRelativeTimeVi, sanitizeTrustedMediaUrl } from "../lib/media-utils.ts";
import { toggleDesktopWidget } from "../lib/runtime.ts";
import { KeepframeLogo } from "./KeepframeLogo.tsx";

export type AppTab = "feed" | "rollcall" | "studio" | "chat" | "friends" | "settings";

interface AppShellProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  children: ReactNode;
}

const NAV_ITEMS: { id: AppTab; label: string; icon: typeof LayoutGrid }[] = [
  { id: "feed", label: "Bảng tin", icon: LayoutGrid },
  { id: "rollcall", label: "Rollcall", icon: Sparkles },
  { id: "studio", label: "Đăng Locket", icon: Camera },
  { id: "chat", label: "Tin nhắn", icon: MessageCircle },
  { id: "friends", label: "Bạn bè", icon: Users },
  { id: "settings", label: "Cài đặt", icon: Settings },
];

export function AppShell({ activeTab, onSelectTab, children }: AppShellProps) {
  const { profile, friendRequests, lastSyncAt, feedLoading, syncAll } = useLocket();
  const safeAvatar = sanitizeTrustedMediaUrl(profile?.profilePictureUrl);
  const pendingCount = friendRequests.incoming.length;
  const [justSynced, setJustSynced] = useState(false);
  const syncBadgeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (syncBadgeTimerRef.current !== null) {
        window.clearTimeout(syncBadgeTimerRef.current);
      }
    };
  }, []);

  async function handleSyncClick() {
    await syncAll();
    setJustSynced(true);
    if (syncBadgeTimerRef.current !== null) {
      window.clearTimeout(syncBadgeTimerRef.current);
    }
    syncBadgeTimerRef.current = window.setTimeout(() => {
      setJustSynced(false);
      syncBadgeTimerRef.current = null;
    }, 2200);
  }

  return (
    <div className="flex h-screen w-full flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] md:flex-row">
      {/* Left Navigation Rail (Desktop) */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 md:flex">
        <div className="space-y-6">
          {/* Brand */}
          <div className="flex items-center gap-3 px-2 pt-1">
            <KeepframeLogo className="h-9 w-9 shrink-0 drop-shadow-sm" />
            <div>
              <div className="font-display text-base font-bold tracking-tight">Keepframe</div>
              <div className="text-[11px] text-[var(--text-muted)]">Native Desktop</div>
            </div>
          </div>

          {/* Nav items */}
          <nav className="space-y-1" aria-label="Điều hướng chính">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] border border-[var(--border-amber)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === "friends" && pendingCount > 0 ? (
                    <span className="rounded-full bg-[var(--accent-amber)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-ink)]">
                      {pendingCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom quick actions & profile */}
        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
          <button
            type="button"
            onClick={() => void toggleDesktopWidget()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-amber)] hover:text-[var(--accent-amber)]"
          >
            <PictureInPicture2 className="h-3.5 w-3.5" />
            <span>Mở Desktop Widget</span>
          </button>

          <div className="flex items-center gap-2.5 rounded-xl bg-[var(--bg-elevated)] px-2.5 py-2">
            {safeAvatar ? (
              <img
                src={safeAvatar}
                alt={profile?.displayName ?? "Keepframe User"}
                referrerPolicy="no-referrer"
                className="h-8 w-8 rounded-full object-cover border border-[var(--border-hairline)]"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-amber-soft)] text-xs font-bold text-[var(--accent-amber)]">
                {(profile?.displayName ?? "L").slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold">
                {profile?.displayName ?? "Keepframe User"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {profile?.username ? `@${profile.username}` : "Đã kết nối"}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Context Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <span className="font-display text-sm font-semibold md:text-base">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
            </span>
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition sm:inline-flex ${
                justSynced
                  ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  feedLoading ? "animate-pulse bg-[var(--accent-amber)]" : "bg-[var(--success)]"
                }`}
              />
              <span className="tabular-nums">
                {feedLoading
                  ? "Đang đồng bộ..."
                  : justSynced
                    ? "Đã đồng bộ mới nhất"
                    : lastSyncAt
                      ? `Đồng bộ ${formatRelativeTimeVi(lastSyncAt)}`
                      : "Sẵn sàng"}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSyncClick()}
              disabled={feedLoading}
              aria-label="Đồng bộ dữ liệu từ máy chủ Locket"
              title="Đồng bộ dữ liệu mới nhất từ máy chủ Locket (Bảng tin, Bạn bè, Widget)"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-amber)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:text-[var(--text-muted)]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${feedLoading ? "animate-spin text-[var(--accent-amber)]" : ""}`}
              />
              <span className="hidden sm:inline">
                {feedLoading ? "Đang đồng bộ..." : "Đồng bộ"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void toggleDesktopWidget()}
              aria-label="Hiện hoặc ẩn Floating Widget"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-amber)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition hover:bg-[var(--accent-amber-hover)] md:hidden"
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              <span>Widget</span>
            </button>
          </div>
        </header>

        {/* Active View */}
        <main
          className={`min-h-0 flex-1 ${
            activeTab === "chat"
              ? "overflow-hidden pb-16 md:pb-0"
              : activeTab === "feed"
                ? "overflow-y-auto overflow-x-hidden pb-20 md:overflow-hidden md:pb-0"
                : "overflow-y-auto overflow-x-hidden pb-20 md:pb-0"
          }`}
        >
          {children}
        </main>
      </div>

      {/* Bottom Mobile / Compact Nav */}
      <nav
        aria-label="Điều hướng nhỏ"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-2 py-2 backdrop-blur-md md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-label={item.label}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                active ? "text-[var(--accent-amber)]" : "text-[var(--text-muted)]"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
