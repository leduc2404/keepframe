import {
  Bell,
  Camera,
  Columns2,
  EyeOff,
  FileArchive,
  Info,
  KeyRound,
  LayoutGrid,
  Lock,
  LogOut,
  Monitor,
  PictureInPicture2,
  Power,
  Save,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  MAX_CACHED_MOMENTS_PER_USER,
  type OfflineCacheStats,
  getOfflineCacheStats,
} from "../lib/cache-db.ts";
import { type WidgetPinMode, useLocket } from "../lib/client-context.tsx";
import { convertImageBlobToSquareWebp, sanitizeTrustedMediaUrl } from "../lib/media-utils.ts";
import {
  type PlatformInfo,
  getAutostartEnabled,
  getPlatformInfo,
  pickAndExtractFirebaseKeyFromApk,
  setAutostartEnabled,
  setWidgetLocked,
  setWidgetMode,
  toggleDesktopWidget,
} from "../lib/runtime.ts";

export function SettingsView() {
  const {
    client,
    apiKeyMasked,
    configureApiKey,
    profile,
    uid,
    settings,
    updateSettings,
    clearCache,
    logout,
    refreshFeed,
    refreshProfile,
  } = useLocket();
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [newApiKey, setNewApiKey] = useState("");
  const [updatingKey, setUpdatingKey] = useState(false);

  const [firstName, setFirstName] = useState(profile?.firstName ?? "");
  const [lastName, setLastName] = useState(profile?.lastName ?? "");
  const [birthday, setBirthday] = useState(profile?.birthday ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [autostart, setAutostart] = useState(false);
  const [cacheStats, setCacheStats] = useState<OfflineCacheStats | null>(null);
  const [platform, setPlatform] = useState<PlatformInfo>({
    os: "windows",
    displayServer: "win32",
    desktopEnvironment: "Windows",
    supportsDesktopPin: true,
    supportsWidgetPosition: true,
    isAppImage: false,
  });
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const isLinux = platform.os === "linux";
  const isLinuxWayland = isLinux && platform.displayServer === "wayland";
  const osLabel = isLinux ? "Ubuntu / Linux" : platform.os === "macos" ? "macOS" : "Windows";
  const safeAvatar = sanitizeTrustedMediaUrl(profile?.profilePictureUrl);

  useEffect(() => {
    setFirstName(profile?.firstName ?? "");
    setLastName(profile?.lastName ?? "");
    setBirthday(profile?.birthday ?? "");
  }, [profile?.firstName, profile?.lastName, profile?.birthday]);

  useEffect(() => {
    void getAutostartEnabled()
      .then(setAutostart)
      .catch(() => undefined);
    void getPlatformInfo()
      .then(setPlatform)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!uid) {
      setCacheStats(null);
      return;
    }
    void getOfflineCacheStats(uid)
      .then(setCacheStats)
      .catch(() => undefined);
  }, [uid]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!client) return;
    setErrorMsg(null);
    setNotice(null);
    setSavingProfile(true);
    try {
      await client.user.updateProfile({
        firstName,
        lastName,
        ...(birthday.trim() ? { birthday: birthday.trim() } : {}),
      });
      await refreshProfile();
      setNotice("Đã cập nhật hồ sơ thành công!");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleAvatarChange(file: File) {
    if (!client) return;
    setErrorMsg(null);
    setNotice(null);
    setUploadingAvatar(true);
    try {
      const webpBytes = await convertImageBlobToSquareWebp(file, 512, 0.9);
      await client.user.updateAvatar(webpBytes);
      await refreshProfile();
      setNotice("Đã cập nhật ảnh đại diện!");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleWidgetModeChange(mode: WidgetPinMode) {
    updateSettings({ widgetMode: mode });
    await setWidgetMode(mode);
  }

  async function handleToggleLock(locked: boolean) {
    updateSettings({ widgetLocked: locked });
    await setWidgetLocked(locked);
  }

  async function handleToggleAutostart(next: boolean) {
    setErrorMsg(null);
    try {
      await setAutostartEnabled(next);
      setAutostart(next);
      setNotice(
        next
          ? `Đã bật tự khởi động Keepframe (chế độ nền + Widget) cùng ${osLabel}!`
          : `Đã tắt tự khởi động cùng ${osLabel}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleClearCache() {
    await clearCache();
    setCacheStats({ momentCount: 0, friendCount: 0, conversationCount: 0, estimatedKb: 0 });
    setNotice("Đã xóa cache offline (IndexedDB). Đang đồng bộ lại...");
    await refreshFeed();
    if (uid) {
      void getOfflineCacheStats(uid)
        .then(setCacheStats)
        .catch(() => undefined);
    }
  }

  async function handleUpdateKeyManual() {
    if (!newApiKey.trim()) return;
    setErrorMsg(null);
    setNotice(null);
    setUpdatingKey(true);
    try {
      await configureApiKey(newApiKey.trim(), false);
      setNewApiKey("");
      setNotice("Đã xác thực và cập nhật Firebase API Key.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingKey(false);
    }
  }

  async function handleExtractKeyApk() {
    setErrorMsg(null);
    setNotice(null);
    setUpdatingKey(true);
    try {
      const extracted = await pickAndExtractFirebaseKeyFromApk();
      if (!extracted) return;
      await configureApiKey(extracted, true);
      setNotice("Đã trích xuất và cập nhật Firebase API Key từ gói APK!");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingKey(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      {/* Account Summary & Profile Editor */}
      <section className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="relative">
              {safeAvatar ? (
                <img
                  src={safeAvatar}
                  alt={profile?.displayName ?? "Tài khoản Locket"}
                  referrerPolicy="no-referrer"
                  className="h-14 w-14 rounded-full border border-[var(--border-strong)] object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent-amber-soft)] text-lg font-bold text-[var(--accent-amber)]">
                  {(profile?.displayName ?? "L").slice(0, 1).toUpperCase()}
                </div>
              )}
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAvatarChange(f);
                }}
              />
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => avatarInputRef.current?.click()}
                aria-label="Đổi ảnh đại diện"
                title="Đổi ảnh đại diện"
                className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--accent-amber)] shadow transition hover:border-[var(--border-amber)] disabled:opacity-50"
              >
                <Camera className="h-3 w-3" />
              </button>
            </div>
            <div>
              <div className="font-display text-base font-bold">
                {profile?.displayName ?? "Tài khoản Locket"}
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                {profile?.username ? `@${profile.username}` : ""} ·{" "}
                <span className="font-mono-code text-[var(--text-muted)]">{uid}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 rounded-xl border border-red-500/30 bg-[var(--danger-soft)] px-4 py-2 text-xs font-bold text-[var(--danger)] transition hover:bg-red-500/20"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Đăng xuất</span>
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSaveProfile(e)}
          className="grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-4"
        >
          <div>
            <label
              htmlFor="settings-first-name"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Tên
            </label>
            <input
              id="settings-first-name"
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="Tên"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="settings-last-name"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Họ
            </label>
            <input
              id="settings-last-name"
              type="text"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              placeholder="Họ"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="settings-birthday"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Sinh nhật
            </label>
            <input
              id="settings-birthday"
              type="date"
              value={birthday}
              onChange={(e) => setBirthday(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent-amber)] focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingProfile || !client}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-amber)] px-3 py-2 text-xs font-bold text-[var(--accent-ink)] transition hover:bg-[var(--accent-amber-hover)] disabled:cursor-not-allowed disabled:bg-[var(--bg-elevated)] disabled:text-[var(--text-muted)]"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingProfile ? "Đang lưu..." : "Lưu hồ sơ"}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Feed Layout Switcher */}
      <section className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div>
          <h2 className="font-display text-sm font-bold text-[var(--accent-amber)]">
            Bố cục Bảng tin
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Chọn kiểu hiển thị phù hợp với không gian làm việc của bạn.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => updateSettings({ feedLayout: "split" })}
            aria-pressed={settings.feedLayout === "split"}
            className={`flex flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition ${
              settings.feedLayout === "split"
                ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              <Columns2 className="h-4 w-4 text-[var(--accent-amber)]" />
              <span>Chia đôi (Split View)</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Danh sách ảnh bên trái, khung xem chi tiết và tương tác cố định bên phải.
            </p>
          </button>

          <button
            type="button"
            onClick={() => updateSettings({ feedLayout: "gallery" })}
            aria-pressed={settings.feedLayout === "gallery"}
            className={`flex flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition ${
              settings.feedLayout === "gallery"
                ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              <LayoutGrid className="h-4 w-4 text-[var(--accent-amber)]" />
              <span>Lưới ảnh (Gallery)</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Lưới ảnh toàn màn hình nhóm theo ngày, nhấn vào ảnh để xem phóng to.
            </p>
          </button>
        </div>
      </section>

      {/* Desktop Widget & Background Settings */}
      <section className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="font-display text-sm font-bold text-[var(--accent-amber)]">
          Desktop Widget & Chạy nền
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <div className="text-sm font-semibold">Desktop Widget</div>
            <div className="text-xs text-[var(--text-secondary)]">
              Cửa sổ mini bo tròn hiển thị Locket mới nhất ngay trên màn hình làm việc.
            </div>
          </div>
          <button
            type="button"
            onClick={() => void toggleDesktopWidget()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-amber)] px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)]"
          >
            <PictureInPicture2 className="h-3.5 w-3.5" />
            <span>Bật / Tắt Widget</span>
          </button>
        </div>

        {/* Widget Mode: Desktop Pin vs Floating Always On Top */}
        <div className="space-y-2.5 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Monitor className="h-4 w-4 text-[var(--accent-amber)]" />
              <span>Chế độ ghim Widget</span>
            </div>
            {isLinux ? (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono-code text-[11px] ${
                  isLinuxWayland
                    ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                }`}
              >
                <span>{platform.displayServer.toUpperCase()}</span>
                {platform.desktopEnvironment ? (
                  <span className="opacity-75">· {platform.desktopEnvironment}</span>
                ) : null}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleWidgetModeChange("desktop")}
              className={`rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                settings.widgetMode === "desktop"
                  ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
              }`}
            >
              <div className="font-bold">Ghim trên Desktop</div>
              <div className="mt-0.5 text-[var(--text-muted)]">
                {isLinux
                  ? isLinuxWayland
                    ? "Gửi gợi ý hạ xuống lớp nền (phụ thuộc compositor Wayland; hoạt động đầy đủ trên X11/XWayland)."
                    : "Ghim dưới các cửa sổ ứng dụng trên mọi workspace (X11/EWMH), ẩn khỏi thanh tác vụ."
                  : "Cố định trên màn hình nền, không che cửa sổ làm việc và không ẩn khi nhấn Win + D."}
              </div>
            </button>

            <button
              type="button"
              onClick={() => void handleWidgetModeChange("floating")}
              className={`rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                settings.widgetMode === "floating"
                  ? "border-[var(--border-amber)] bg-[var(--accent-amber-soft)] text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
              }`}
            >
              <div className="font-bold">Luôn nổi trên cùng (Floating)</div>
              <div className="mt-0.5 text-[var(--text-muted)]">
                Hiển thị nổi phía trên mọi cửa sổ ứng dụng khác.
              </div>
            </button>
          </div>

          {isLinuxWayland ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-amber)]/60 bg-[var(--accent-amber-soft)]/70 px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-amber)]" />
              <div className="space-y-1 leading-relaxed">
                <div className="font-semibold text-[var(--text-primary)]">
                  Giới hạn bảo mật của phiên Wayland trên Ubuntu
                </div>
                <p>
                  GNOME Wayland không cho phép ứng dụng tự ghi nhớ tọa độ{" "}
                  <span className="font-mono-code">(x, y)</span> hoặc ghim cố định xuống lớp hình
                  nền. Bạn vẫn có thể kéo đặt Widget trực tiếp; nếu muốn ghim cố định như trên
                  Windows, hãy khởi chạy bằng{" "}
                  <span className="font-mono-code text-[var(--accent-amber)]">
                    KEEPFRAME_FORCE_X11=1 keepframe-desktop
                  </span>{" "}
                  hoặc chọn phiên <span className="font-semibold">Ubuntu on Xorg</span> lúc đăng
                  nhập.
                </p>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <div className="text-sm font-semibold">Khóa vị trí & chống đóng nhầm Widget</div>
              <div className="text-xs text-[var(--text-secondary)]">
                {isLinux
                  ? "Khóa kéo thả vị trí, ẩn nút đóng × và chặn thao tác đóng cửa sổ trên Widget."
                  : "Khóa kéo thả tọa độ, ẩn nút đóng × và chặn Alt+F4 trên Widget."}
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Khóa vị trí Widget"
            checked={settings.widgetLocked}
            onChange={(e) => void handleToggleLock(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-amber)]"
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <Power className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <div className="text-sm font-semibold">Tự khởi động cùng {osLabel} (chế độ nền)</div>
              <div className="text-xs text-[var(--text-secondary)]">
                {isLinux
                  ? "Tự động tạo mục ~/.config/autostart/keepframe.desktop (hỗ trợ cả bản .deb và AppImage) để chạy nền."
                  : "Bật máy lên là Widget tự xuất hiện trên Desktop & đồng bộ ngầm trong Tray."}
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={`Tự khởi động cùng ${osLabel}`}
            checked={autostart}
            onChange={(e) => void handleToggleAutostart(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-amber)]"
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <PictureInPicture2 className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <div className="text-sm font-semibold">Tự mở Widget khi mở Keepframe</div>
              <div className="text-xs text-[var(--text-secondary)]">
                Tự động hiện Widget ngay khi bạn mở cửa sổ chính Keepframe.
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Tự mở Widget khi mở Keepframe"
            checked={settings.openWidgetOnStart}
            onChange={(e) => updateSettings({ openWidgetOnStart: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent-amber)]"
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <EyeOff className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <div className="text-sm font-semibold">Chế độ ẩn danh (Ghost Mode)</div>
              <div className="text-xs text-[var(--text-secondary)]">
                Ẩn trạng thái Đã xem trên cả Tin nhắn và Locket của bạn bè.
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Chế độ ẩn danh Ghost Mode"
            checked={settings.ghostMode}
            onChange={(e) => updateSettings({ ghostMode: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent-amber)]"
          />
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <div className="text-sm font-semibold">Thông báo {osLabel} khi có Locket mới</div>
              <div className="text-xs text-[var(--text-secondary)]">
                Tự động kiểm tra ảnh mới khi ứng dụng chạy nền trong khay hệ thống.
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={`Thông báo ${osLabel}`}
            checked={settings.notificationsEnabled}
            onChange={(e) => updateSettings({ notificationsEnabled: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent-amber)]"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold">Chu kỳ đồng bộ nền</div>
            <div className="text-xs text-[var(--text-secondary)]">
              Tần suất cập nhật tự động ảnh mới cho Widget & Thông báo.
            </div>
          </div>
          <select
            aria-label="Chu kỳ đồng bộ nền"
            value={settings.pollIntervalSec}
            onChange={(e) => updateSettings({ pollIntervalSec: Number(e.target.value) })}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium"
          >
            <option value={30}>Mỗi 30 giây</option>
            <option value={45}>Mỗi 45 giây (Khuyên dùng)</option>
            <option value={60}>Mỗi 60 giây</option>
            <option value={0}>Tắt tự động</option>
          </select>
        </div>
      </section>

      {/* BYOK Firebase API Key Management */}
      <section className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--accent-amber)]" />
            <div>
              <div className="text-sm font-semibold">Cấu hình kết nối (Firebase API Key)</div>
              <div className="text-xs text-[var(--text-secondary)]">
                Key hiện tại:{" "}
                <span className="font-mono-code text-[var(--text-primary)]">
                  {apiKeyMasked ?? "Chưa thiết lập"}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={updatingKey}
            onClick={() => void handleExtractKeyApk()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-amber)] bg-[var(--accent-amber-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-amber)] transition hover:bg-[var(--accent-amber)] hover:text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileArchive className="h-3.5 w-3.5" />
            <span>{updatingKey ? "Đang xác thực..." : "Trích từ file cài đặt"}</span>
          </button>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={newApiKey}
            onChange={(e) => setNewApiKey(e.target.value)}
            placeholder="Dán Firebase API Key mới (AIzaSy...)"
            className="font-mono-code min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-amber)] focus:outline-none"
          />
          <button
            type="button"
            disabled={!newApiKey.trim() || updatingKey}
            onClick={() => void handleUpdateKeyManual()}
            className="shrink-0 rounded-xl bg-[var(--accent-amber)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent-ink)] transition hover:bg-[var(--accent-amber-hover)] disabled:cursor-not-allowed disabled:bg-[var(--bg-elevated)] disabled:text-[var(--text-muted)]"
          >
            {updatingKey ? "Đang kiểm tra..." : "Kiểm tra & Lưu"}
          </button>
        </div>
      </section>

      {/* Cache Management */}
      <section className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div>
          <div className="text-sm font-semibold">Bộ nhớ đệm Offline (IndexedDB)</div>
          <div className="text-xs text-[var(--text-secondary)]">
            Tự động giới hạn tối đa {MAX_CACHED_MOMENTS_PER_USER} tin gần nhất (chỉ lưu metadata,
            không lưu file media nặng).
            {cacheStats ? (
              <span className="mt-1 block font-mono-code text-[11px] text-[var(--text-muted)]">
                Đang lưu: {cacheStats.momentCount} tin · {cacheStats.friendCount} bạn bè · ~
                {cacheStats.estimatedKb} KB
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleClearCache()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold hover:border-[var(--border-amber)]"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Xóa Cache</span>
        </button>
      </section>

      {notice ? (
        <div className="rounded-xl border border-[var(--border-amber)] bg-[var(--accent-amber-soft)] px-4 py-2.5 text-xs text-[var(--accent-amber)]">
          {notice}
        </div>
      ) : null}

      {errorMsg ? (
        <div className="rounded-xl border border-red-500/30 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">
          {errorMsg}
        </div>
      ) : null}
    </div>
  );
}
