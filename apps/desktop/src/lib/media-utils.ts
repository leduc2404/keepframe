import { encodeImageToWebpNative, isTauriRuntime } from "./runtime.ts";

export { sanitizeSafeCssColor, sanitizeTrustedMediaUrl } from "./security-sanitize.ts";

function isWebpMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  );
}

/**
 * Encodes a Canvas to true lossy WebP bytes.
 * Chromium/WebView2 encodes WebP natively; WebKit (WebKitGTK on Ubuntu & WKWebView on macOS)
 * silently falls back to PNG, which is transcoded cleanly via Rust libwebp in Tauri runtime.
 */
async function canvasToWebpBytes(
  canvas: HTMLCanvasElement,
  quality: number,
  errorLabel: string,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(errorLabel))), "image/webp", quality);
  });
  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  if (blob.type === "image/webp" && isWebpMagic(rawBytes)) {
    return rawBytes;
  }
  if (isTauriRuntime()) {
    return encodeImageToWebpNative(rawBytes, quality);
  }
  const jpegBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", quality),
  );
  return jpegBlob ? new Uint8Array(await jpegBlob.arrayBuffer()) : rawBytes;
}

/**
 * Center-crops any image Blob/File to a 1:1 square and encodes it as WebP bytes.
 */
export async function convertImageBlobToSquareWebp(
  blob: Blob,
  size = 1080,
  quality = 0.88,
): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = Math.floor((bitmap.width - side) / 2);
    const sy = Math.floor((bitmap.height - side) / 2);
    const targetSize = Math.min(size, side);

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable.");
    }
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, targetSize, targetSize);

    return await canvasToWebpBytes(canvas, quality, "Failed encoding WebP thumbnail.");
  } finally {
    bitmap.close();
  }
}

/**
 * Extracts a 1:1 square WebP thumbnail frame from a video Blob/File in the browser/WebView.
 */
export async function extractVideoThumbnailWebp(videoBlob: Blob, size = 720): Promise<Uint8Array> {
  const objectUrl = URL.createObjectURL(videoBlob);
  try {
    const video = document.createElement("video");
    video.src = objectUrl;
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Không thể đọc khung hình video."));
    });

    const seekTime = Number.isFinite(video.duration) && video.duration > 0.6 ? 0.5 : 0;
    if (seekTime > 0) {
      video.currentTime = seekTime;
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
      });
    }

    const side = Math.min(video.videoWidth || 720, video.videoHeight || 720);
    const sx = Math.floor(((video.videoWidth || side) - side) / 2);
    const sy = Math.floor(((video.videoHeight || side) - side) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = Math.min(size, side);
    canvas.height = Math.min(size, side);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable.");

    ctx.drawImage(video, sx, sy, side, side, 0, 0, canvas.width, canvas.height);

    return await canvasToWebpBytes(canvas, 0.85, "Không thể xuất ảnh thumbnail WebP.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export type DateLike = Date | string | number | null | undefined;

/**
 * Safely normalizes a Date, ISO string, Unix timestamp, or Firestore timestamp object into a valid `Date`.
 */
export function toValidDate(input: unknown): Date | null {
  if (input === null || input === undefined) return null;
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === "string" || typeof input === "number") {
    if (typeof input === "string" && !input.trim()) return null;
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === "object") {
    const rec = input as { _seconds?: unknown; seconds?: unknown };
    const sec =
      typeof rec._seconds === "number"
        ? rec._seconds
        : typeof rec.seconds === "number"
          ? rec.seconds
          : null;
    if (sec !== null && Number.isFinite(sec)) {
      const d = new Date(sec * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

export function formatRelativeTimeVi(dateInput: DateLike): string {
  const date = toValidDate(dateInput);
  if (!date) return "Vừa xong";
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return "Vừa xong";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} phút`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ngày`;
  return `${date.getDate().toString().padStart(2, "0")}/${(date.getMonth() + 1).toString().padStart(2, "0")}`;
}

export function formatDateTimeFull(dateInput: DateLike): string {
  const date = toValidDate(dateInput);
  if (!date) return "--";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
