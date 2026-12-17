import {
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  NetworkError,
  type SessionData,
  SessionDataSchema,
  type SessionStore,
  createHttpResponse,
} from "@keepframe/core";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { open as openFileDialog, save } from "@tauri-apps/plugin-dialog";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Dual-mode HttpTransport: uses Tauri Rust reqwest in native builds,
 * or Vite dev-only NodeHttps bridge in browser preview.
 */
export class DesktopHttpTransport implements HttpTransport {
  public async request(req: HttpRequest): Promise<HttpResponse> {
    const bodyText = typeof req.body === "string" ? req.body : undefined;
    const bodyBase64 = req.body instanceof Uint8Array ? uint8ToBase64(req.body) : undefined;

    if (isTauriRuntime()) {
      try {
        const res = await invoke<{
          status: number;
          headers: Record<string, string>;
          text: string;
        }>("locket_http_request", {
          req: {
            method: req.method,
            url: req.url,
            headers: req.headers ?? null,
            bodyText: bodyText ?? null,
            bodyBase64: bodyBase64 ?? null,
            timeoutMs: req.timeoutMs ?? null,
          },
        });
        return createHttpResponse(res.status, res.headers, res.text);
      } catch (err) {
        throw new NetworkError(
          `Native HTTP failed: ${err instanceof Error ? err.message : String(err)}`,
          undefined,
          undefined,
          err,
        );
      }
    }

    try {
      const response = await fetch("/__keepframe_dev/http", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: req.method,
          url: req.url,
          ...(req.headers !== undefined ? { headers: req.headers } : {}),
          ...(bodyText !== undefined ? { bodyText } : {}),
          ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
          ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
        }),
      });
      const json = (await response.json()) as {
        status?: number;
        headers?: Record<string, string>;
        text?: string;
        error?: string;
      };
      if (json.error) {
        throw new NetworkError(json.error);
      }
      return createHttpResponse(json.status ?? 0, json.headers ?? {}, json.text ?? "");
    } catch (err) {
      if (err instanceof NetworkError) throw err;
      throw new NetworkError(
        `Dev HTTP bridge failed: ${err instanceof Error ? err.message : String(err)}`,
        undefined,
        undefined,
        err,
      );
    }
  }
}

const LOCAL_STORAGE_SESSION_KEY = "keepframe_session_fallback";
const LOCAL_STORAGE_API_KEY = "keepframe_firebase_api_key_fallback";

export class DesktopSessionStore implements SessionStore {
  public async load(): Promise<SessionData | null> {
    let raw: string | null = null;
    if (isTauriRuntime()) {
      raw = await invoke<string | null>("load_session_json");
    } else {
      try {
        const res = await fetch("/__keepframe_dev/session");
        if (res.ok) {
          raw = await res.text();
        }
      } catch {
        raw = localStorage.getItem(LOCAL_STORAGE_SESSION_KEY);
      }
    }

    if (!raw) return null;
    try {
      const parsed = SessionDataSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return null;
      const d = parsed.data;
      return {
        uid: d.uid,
        email: d.email,
        ...(d.phone !== undefined ? { phone: d.phone } : {}),
        idToken: d.idToken,
        refreshToken: d.refreshToken,
        expiresAtMs: d.expiresAtMs,
        device: d.device,
      };
    } catch {
      return null;
    }
  }

  public async save(data: SessionData): Promise<void> {
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    if (isTauriRuntime()) {
      await invoke("save_session_json", { json: serialized });
      return;
    }
    try {
      await fetch("/__keepframe_dev/session", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: serialized,
      });
    } catch {
      localStorage.setItem(LOCAL_STORAGE_SESSION_KEY, serialized);
    }
  }

  public async clear(): Promise<void> {
    if (isTauriRuntime()) {
      await invoke("clear_session_json");
      return;
    }
    try {
      await fetch("/__keepframe_dev/session", { method: "DELETE" });
    } catch {
      localStorage.removeItem(LOCAL_STORAGE_SESSION_KEY);
    }
  }
}

export interface DesktopFirebaseKeyConfig {
  apiKey: string;
  platform: "ios" | "android";
  androidCertSha1?: string;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 12) return "••••••••";
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

export async function resolveDesktopFirebaseKeyConfig(): Promise<
  DesktopFirebaseKeyConfig | undefined
> {
  if (isTauriRuntime()) {
    const cfg = await invoke<DesktopFirebaseKeyConfig | null>("get_firebase_key_config");
    if (cfg?.apiKey) return cfg;
  } else {
    const savedLocal = localStorage.getItem(LOCAL_STORAGE_API_KEY);
    if (savedLocal?.trim()) {
      return { apiKey: savedLocal.trim(), platform: "ios" };
    }
    try {
      const res = await fetch("/__keepframe_dev/env");
      if (res.ok) {
        const data = (await res.json()) as { firebaseApiKey?: string };
        if (data.firebaseApiKey) {
          return { apiKey: data.firebaseApiKey, platform: "ios" };
        }
      }
    } catch {
      // ignore
    }
  }
  const viteKey =
    import.meta.env.KEEPFRAME_FIREBASE_API_KEY ??
    import.meta.env.VITE_KEEPFRAME_FIREBASE_API_KEY ??
    import.meta.env.LOCKET_FIREBASE_API_KEY ??
    import.meta.env.VITE_LOCKET_FIREBASE_API_KEY;
  if (viteKey?.trim()) {
    return { apiKey: viteKey.trim(), platform: "ios" };
  }
  return undefined;
}

export async function saveDesktopFirebaseApiKey(apiKey: string): Promise<DesktopFirebaseKeyConfig> {
  const trimmed = apiKey.trim();
  if (!/^AIza[0-9A-Za-z_-]{26,60}$/.test(trimmed)) {
    throw new Error(
      "Firebase API Key không đúng định dạng (bắt đầu bằng 'AIza', thường gồm 39 ký tự).",
    );
  }
  if (isTauriRuntime()) {
    return invoke<DesktopFirebaseKeyConfig>("save_firebase_api_key", { apiKey: trimmed });
  }
  localStorage.setItem(LOCAL_STORAGE_API_KEY, trimmed);
  return { apiKey: trimmed, platform: "ios" };
}

export async function pickAndExtractFirebaseKeyFromApk(): Promise<DesktopFirebaseKeyConfig | null> {
  if (!isTauriRuntime()) {
    throw new Error(
      "Trích xuất trực tiếp từ gói cài đặt chỉ khả dụng trên ứng dụng Keepframe Desktop. Trên bản preview trình duyệt, vui lòng dán trực tiếp API Key.",
    );
  }
  const selected = await openFileDialog({
    multiple: false,
    title: "Chọn gói cài đặt Locket (.apk, .xapk, .ipa) hoặc GoogleService-Info.plist",
    filters: [
      {
        name: "Gói cài đặt & cấu hình Locket",
        extensions: ["apk", "xapk", "apkm", "ipa", "plist", "json"],
      },
    ],
  });
  if (!selected || typeof selected !== "string") {
    return null;
  }
  return invoke<DesktopFirebaseKeyConfig>("extract_firebase_key_from_apk", { apkPath: selected });
}

export interface PlatformInfo {
  os: string;
  displayServer: string;
  desktopEnvironment?: string | null;
  supportsDesktopPin: boolean;
  supportsWidgetPosition: boolean;
  isAppImage: boolean;
}

let cachedPlatformInfoPromise: Promise<PlatformInfo> | null = null;

function inferBrowserPlatformInfo(): PlatformInfo {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  if (ua.includes("linux")) {
    return {
      os: "linux",
      displayServer: "wayland",
      desktopEnvironment: null,
      supportsDesktopPin: false,
      supportsWidgetPosition: false,
      isAppImage: false,
    };
  }
  if (ua.includes("mac")) {
    return {
      os: "macos",
      displayServer: "cocoa",
      desktopEnvironment: "macOS",
      supportsDesktopPin: false,
      supportsWidgetPosition: true,
      isAppImage: false,
    };
  }
  return {
    os: "windows",
    displayServer: "win32",
    desktopEnvironment: "Windows",
    supportsDesktopPin: true,
    supportsWidgetPosition: true,
    isAppImage: false,
  };
}

export function getPlatformInfo(): Promise<PlatformInfo> {
  if (!cachedPlatformInfoPromise) {
    if (isTauriRuntime()) {
      cachedPlatformInfoPromise = invoke<PlatformInfo>("get_platform_info").catch(() =>
        inferBrowserPlatformInfo(),
      );
    } else {
      cachedPlatformInfoPromise = Promise.resolve(inferBrowserPlatformInfo());
    }
  }
  return cachedPlatformInfoPromise;
}

export async function encodeImageToWebpNative(
  imageBytes: Uint8Array,
  quality = 0.88,
): Promise<Uint8Array> {
  const q = Math.round(Math.min(1, Math.max(0.1, quality)) * 100);
  const webpBase64 = await invoke<string>("encode_image_to_webp", {
    imageBase64: uint8ToBase64(imageBytes),
    quality: q,
  });
  return base64ToUint8(webpBase64);
}

export async function toggleDesktopWidget(visible?: boolean): Promise<boolean> {
  if (!isTauriRuntime()) {
    window.open(`${window.location.pathname}#/widget`, "keepframe-widget", "width=356,height=384");
    return true;
  }
  return invoke<boolean>("toggle_widget_window", { visible: visible ?? null });
}

export async function setWidgetAlwaysOnTop(alwaysOnTop: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_widget_always_on_top", { alwaysOnTop });
}

export async function setWidgetMode(mode: "desktop" | "floating"): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_widget_mode", { mode });
}

export async function setWidgetLocked(locked: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_widget_locked", { locked });
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("get_autostart_enabled");
}

export async function setAutostartEnabled(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_autostart_enabled", { enabled });
}

export async function showMainAppWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    window.location.hash = "#/";
    return;
  }
  await invoke("show_main_window");
}

export async function hideMainAppWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_main_window");
}

export async function sendDesktopNotification(title: string, body: string): Promise<void> {
  if (isTauriRuntime()) {
    let granted = await isPermissionGranted();
    if (!granted) {
      const permission = await requestPermission();
      granted = permission === "granted";
    }
    if (granted) {
      sendNotification({ title, body });
    }
    return;
  }

  if ("Notification" in window) {
    if (Notification.permission === "granted") {
      new Notification(title, { body });
    } else if (Notification.permission !== "denied") {
      const perm = await Notification.requestPermission();
      if (perm === "granted") {
        new Notification(title, { body });
      }
    }
  }
}

export async function saveMediaToDisk(url: string, suggestedFilename: string): Promise<boolean> {
  if (isTauriRuntime()) {
    const dest = await save({
      defaultPath: suggestedFilename,
    });
    if (!dest) return false;
    await invoke("save_remote_media", { url, destPath: dest });
    return true;
  }

  const a = document.createElement("a");
  a.href = url;
  a.download = suggestedFilename;
  a.target = "_blank";
  a.rel = "noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

export interface CompressedVideoOutput {
  videoBytes: Uint8Array;
  thumbnailBytes: Uint8Array;
  durationSec: number;
  codec: string;
}

export async function compressVideoWithSidecar(
  filePath: string,
  priority: "balanced" | "video" | "audio",
): Promise<CompressedVideoOutput> {
  if (!isTauriRuntime()) {
    throw new Error(
      "Nén video FFmpeg chạy native trong ứng dụng Tauri desktop. Trong chế độ preview trình duyệt, vui lòng chọn video dưới 6 MB.",
    );
  }
  const res = await invoke<{
    videoBase64: string;
    thumbnailBase64: string;
    sizeBytes: number;
    durationSec: number;
    codec: string;
  }>("compress_video_for_locket", {
    inputPath: filePath,
    priority,
  });

  return {
    videoBytes: base64ToUint8(res.videoBase64),
    thumbnailBytes: res.thumbnailBase64 ? base64ToUint8(res.thumbnailBase64) : new Uint8Array(),
    durationSec: res.durationSec,
    codec: res.codec,
  };
}

export async function connectChatWs(url: string, headers: Record<string, string>): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("chat_ws_connect", { url, headers });
}

export async function disconnectChatWs(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("chat_ws_disconnect");
}

export async function broadcastAppEvent<T>(eventName: string, payload: T): Promise<void> {
  if (isTauriRuntime()) {
    await emit(eventName, payload);
  } else if ("BroadcastChannel" in window) {
    const ch = new BroadcastChannel("keepframe_events");
    ch.postMessage({ eventName, payload });
    ch.close();
  }
}

export async function subscribeAppEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (isTauriRuntime()) {
    return listen<T>(eventName, (event) => handler(event.payload));
  }
  if ("BroadcastChannel" in window) {
    const ch = new BroadcastChannel("keepframe_events");
    ch.onmessage = (ev) => {
      const msg = ev.data as { eventName?: string; payload?: T } | undefined;
      if (msg?.eventName === eventName && msg.payload !== undefined) {
        handler(msg.payload);
      }
    };
    return () => ch.close();
  }
  return () => undefined;
}
